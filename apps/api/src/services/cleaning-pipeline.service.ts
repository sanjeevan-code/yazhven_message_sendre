import type { RawDiscoveredBusiness } from "@leadflow/shared";
import { prisma, type CleaningStatus } from "@leadflow/database";
import { cleanAndValidateBusiness } from "./data-cleaning.service.js";
import {
  detectDuplicatesWithConfidence,
  type DuplicateMatchResult
} from "./deduplication.service.js";

export interface CleaningPipelineSummary {
  totalRaw: number;
  savedIds: string[];
  matchedExistingIds: string[];
  newSavedCount: number;
  duplicatesCount: number;
  invalidCount: number;
  needsReviewCount: number;
  withoutWebsiteCount: number;
}

const BATCH_SIZE = 25;

async function persistRawRecord(
  match: DuplicateMatchResult,
  status: CleaningStatus,
  searchId?: string,
  persistedBusinessId?: string | null
) {
  const { record } = match;
  const { raw, normalized } = record;
  const resolvedMatchedId =
    match.matchedBusinessId && !match.matchedBusinessId.startsWith("batch:")
      ? match.matchedBusinessId
      : null;

  await prisma.rawDiscoveryRecord.upsert({
    where: { source_sourceId: { source: raw.source, sourceId: raw.sourceId } },
    update: {
      searchId: searchId ?? null,
      businessId: persistedBusinessId ?? resolvedMatchedId ?? null,
      rawName: raw.name,
      rawPhone: raw.phone ?? null,
      rawEmail: raw.email ?? null,
      rawWebsite: raw.website ?? null,
      rawAddress: raw.address ?? null,
      rawPayload: raw.rawPayload as object,
      cleaningStatus: status,
      dataQualityScore: record.dataQualityScore,
      validationErrors: record.validationErrors,
      matchedBusinessId: resolvedMatchedId,
      duplicateConfidence: match.confidence || null,
      duplicateReason: match.reason,
      cleanedAt: record.cleanedAt
    },
    create: {
      searchId: searchId ?? null,
      businessId: persistedBusinessId ?? resolvedMatchedId ?? null,
      source: raw.source,
      sourceId: raw.sourceId,
      rawName: raw.name,
      rawPhone: raw.phone ?? null,
      rawEmail: raw.email ?? null,
      rawWebsite: raw.website ?? null,
      rawAddress: raw.address ?? null,
      rawPayload: raw.rawPayload as object,
      cleaningStatus: status,
      dataQualityScore: record.dataQualityScore,
      validationErrors: record.validationErrors,
      matchedBusinessId: resolvedMatchedId,
      duplicateConfidence: match.confidence || null,
      duplicateReason: match.reason,
      cleanedAt: record.cleanedAt
    }
  });

  // Preserve multiple source references when a duplicate matches an existing Business
  if (status === "DUPLICATE" && resolvedMatchedId) {
    await prisma.leadSource.upsert({
      where: { source_sourceId: { source: raw.source, sourceId: raw.sourceId } },
      update: {
        businessId: resolvedMatchedId,
        rawPayload: raw.rawPayload as object
      },
      create: {
        businessId: resolvedMatchedId,
        source: raw.source,
        sourceId: raw.sourceId,
        rawPayload: raw.rawPayload as object
      }
    });
  }

  // Never overwrite existing verified fields with lower-quality data; only fill missing fields
  if (status === "DUPLICATE" && resolvedMatchedId) {
    const existing = await prisma.business.findUnique({
      where: { id: resolvedMatchedId },
      select: {
        id: true,
        phone: true,
        email: true,
        website: true,
        address: true,
        dataQualityScore: true
      }
    });
    if (existing && record.dataQualityScore > existing.dataQualityScore) {
      await prisma.business.update({
        where: { id: existing.id },
        data: {
          phone: existing.phone ?? normalized.phone,
          email: existing.email ?? normalized.email,
          website: existing.website ?? normalized.website,
          address: existing.address ?? normalized.address,
          dataQualityScore: record.dataQualityScore,
          cleanedAt: record.cleanedAt
        }
      });
    }
  }
}

/**
 * Executes the complete discovery data-cleaning pipeline in bounded batches:
 * clean -> normalize -> score quality -> deduplicate -> persist raw & clean records.
 * Idempotent: never duplicates businesses, never modifies whatsappOptIn or suppressions.
 */
export async function runCleaningPipeline(
  rawBatch: RawDiscoveredBusiness[],
  searchId?: string
): Promise<CleaningPipelineSummary> {
  if (rawBatch.length === 0) {
    return {
      totalRaw: 0,
      savedIds: [],
      matchedExistingIds: [],
      newSavedCount: 0,
      duplicatesCount: 0,
      invalidCount: 0,
      needsReviewCount: 0,
      withoutWebsiteCount: 0
    };
  }

  const savedIds: string[] = [];
  const matchedExistingIds = new Set<string>();
  let newSavedCount = 0;
  let duplicatesCount = 0;
  let invalidCount = 0;
  let needsReviewCount = 0;
  let withoutWebsiteCount = 0;

  for (let i = 0; i < rawBatch.length; i += BATCH_SIZE) {
    const slice = rawBatch.slice(i, i + BATCH_SIZE);
    const cleaned = slice.map(cleanAndValidateBusiness);

    const existingRecords = await prisma.business.findMany({
      select: {
        id: true,
        source: true,
        sourceId: true,
        normalizedName: true,
        phone: true,
        city: true,
        website: true,
        address: true,
        latitude: true,
        longitude: true,
        dataQualityScore: true
      }
    });

    const deduped = detectDuplicatesWithConfidence(cleaned, existingRecords);

    for (const id of deduped.matchedExistingIds) {
      matchedExistingIds.add(id);
    }

    for (const item of deduped.uniqueNew) {
      const { record } = item;
      const biz = record.normalized;
      if (!biz.hasWebsite) withoutWebsiteCount += 1;

      const categorySlug = biz.category.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const categoryRecord = await prisma.businessCategory.upsert({
        where: { slug: categorySlug },
        update: {},
        create: { name: biz.category, slug: categorySlug }
      });

      const existingSameSource = await prisma.business.findUnique({
        where: { source_sourceId: { source: biz.source, sourceId: biz.sourceId } },
        select: { id: true, dataQualityScore: true, phone: true, email: true, website: true, address: true }
      });

      let persistedId: string;
      if (existingSameSource) {
        persistedId = existingSameSource.id;
        if (record.dataQualityScore >= existingSameSource.dataQualityScore) {
          await prisma.business.update({
            where: { id: existingSameSource.id },
            data: {
              name: biz.name,
              normalizedName: biz.normalizedName,
              category: biz.category,
              categoryId: categoryRecord.id,
              phone: existingSameSource.phone ?? biz.phone,
              email: existingSameSource.email ?? biz.email,
              website: existingSameSource.website ?? biz.website,
              address: existingSameSource.address ?? biz.address,
              city: biz.city,
              state: biz.state,
              country: biz.country,
              latitude: biz.latitude,
              longitude: biz.longitude,
              hasWebsite: biz.hasWebsite,
              leadScore: biz.leadScore,
              qualifiedLead: !biz.hasWebsite || biz.leadScore >= 60,
              dataQualityScore: record.dataQualityScore,
              cleaningStatus: record.cleaningStatus,
              validationErrors: record.validationErrors,
              cleanedAt: record.cleanedAt,
              originalName: record.originalName,
              originalAddress: record.originalAddress
            }
          });
        }
      } else if (biz.phone && biz.phone.trim().length > 0) {
        const created = await prisma.business.create({
          data: {
            name: biz.name,
            normalizedName: biz.normalizedName,
            category: biz.category,
            categoryId: categoryRecord.id,
            phone: biz.phone,
            email: biz.email,
            website: biz.website,
            address: biz.address,
            city: biz.city,
            state: biz.state,
            country: biz.country,
            latitude: biz.latitude,
            longitude: biz.longitude,
            source: biz.source,
            sourceId: biz.sourceId,
            hasWebsite: biz.hasWebsite,
            leadScore: biz.leadScore,
            qualifiedLead: !biz.hasWebsite || biz.leadScore >= 60,
            dataQualityScore: record.dataQualityScore,
            cleaningStatus: record.cleaningStatus,
            validationErrors: record.validationErrors,
            cleanedAt: record.cleanedAt,
            originalName: record.originalName,
            originalAddress: record.originalAddress
          }
        });
        persistedId = created.id;
        newSavedCount += 1;
      } else {
        continue;
      }

      await prisma.leadSource.upsert({
        where: { source_sourceId: { source: biz.source, sourceId: biz.sourceId } },
        update: { businessId: persistedId, rawPayload: biz.rawPayload as object },
        create: {
          businessId: persistedId,
          source: biz.source,
          sourceId: biz.sourceId,
          rawPayload: biz.rawPayload as object
        }
      });

      await persistRawRecord(item, record.cleaningStatus, searchId, persistedId);
      savedIds.push(persistedId);
    }

    for (const dup of deduped.duplicates) {
      await persistRawRecord(dup, "DUPLICATE", searchId);
      duplicatesCount += 1;
    }

    for (const inv of deduped.invalid) {
      await persistRawRecord(inv, "INVALID", searchId);
      invalidCount += 1;
    }

    for (const rev of deduped.needsReview) {
      await persistRawRecord(rev, "NEEDS_REVIEW", searchId);
      needsReviewCount += 1;
    }
  }

  return {
    totalRaw: rawBatch.length,
    savedIds,
    matchedExistingIds: Array.from(matchedExistingIds),
    newSavedCount,
    duplicatesCount,
    invalidCount,
    needsReviewCount,
    withoutWebsiteCount
  };
}
