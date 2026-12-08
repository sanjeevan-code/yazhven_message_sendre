import type { FastifyInstance } from "fastify";
import { prisma } from "@leadflow/database";
import { z } from "zod";
import { AppError } from "../lib/error-handler.js";
import { requireAuth } from "../services/auth.service.js";
import { normalizeToE164 } from "../utils/phone.js";
import {
  isValidPhoneNumber,
  normalizePhoneForComparison
} from "../utils/whatsapp-filter.js";

const ListConsentQuerySchema = z.object({
  search: z.string().trim().optional().default(""),
  category: z.string().trim().optional().default(""),
  consentStatus: z
    .enum(["all", "opted_in", "without_consent", "suppressed"])
    .optional()
    .default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const BulkConsentSchema = z.object({
  businessIds: z.array(z.string().min(1)).min(1, "Select at least one business"),
  consentSource: z.string().trim().min(3, "Consent source is required").max(160),
  consentDate: z.string().trim().min(1, "Consent date is required"),
  consentEvidence: z.string().trim().max(300).optional(),
  consentRecordedBy: z.string().trim().max(120).optional(),
  confirmed: z.boolean()
});

const CsvPreviewSchema = z.object({
  csvText: z.string().trim().min(1, "CSV content is required")
});

const CsvImportSchema = z.object({
  csvText: z.string().trim().min(1, "CSV content is required"),
  consentRecordedBy: z.string().trim().max(120).optional(),
  confirmed: z.boolean()
});

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvRows(csvText: string) {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new AppError("CSV must include a header row and at least one data row", 400, "INVALID_CSV");
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const phoneIdx = headers.indexOf("phone");
  const sourceIdx = headers.indexOf("consentsource");
  const dateIdx = headers.indexOf("consentdate");
  const nameIdx = headers.indexOf("businessname");
  const evidenceIdx = headers.indexOf("consentevidence");

  if (phoneIdx === -1 || sourceIdx === -1 || dateIdx === -1) {
    throw new AppError(
      "CSV must include required columns: phone, consentSource, consentDate",
      400,
      "MISSING_CSV_COLUMNS"
    );
  }

  return lines.slice(1).map((line, index) => {
    const cols = parseCsvLine(line);
    return {
      rowNumber: index + 2,
      rawPhone: cols[phoneIdx] ?? "",
      consentSource: cols[sourceIdx] ?? "",
      consentDate: cols[dateIdx] ?? "",
      businessName: nameIdx >= 0 ? cols[nameIdx] ?? "" : "",
      consentEvidence: evidenceIdx >= 0 ? cols[evidenceIdx] ?? "" : ""
    };
  });
}

async function getSuppressionSets() {
  const suppressions = await prisma.suppression.findMany({
    where: { channel: "WHATSAPP" },
    select: { value: true }
  });
  const rawSet = new Set(suppressions.map((s) => s.value));
  const normSet = new Set(
    suppressions.map((s) => normalizePhoneForComparison(s.value)).filter(Boolean)
  );
  return { rawSet, normSet };
}

function isPhoneSuppressed(
  phone: string | null | undefined,
  sets: { rawSet: Set<string>; normSet: Set<string> }
): boolean {
  if (!phone) return false;
  const norm = normalizePhoneForComparison(phone);
  return sets.rawSet.has(phone) || Boolean(norm && sets.normSet.has(norm));
}

async function evaluateCsvRecords(csvText: string) {
  const parsedRows = parseCsvRows(csvText);
  const [businesses, suppressionSets] = await Promise.all([
    prisma.business.findMany({
      select: {
        id: true,
        name: true,
        phone: true,
        category: true,
        whatsappOptIn: true
      }
    }),
    getSuppressionSets()
  ]);

  const businessByNormPhone = new Map<
    string,
    { id: string; name: string; phone: string | null; category: string; whatsappOptIn: boolean }
  >();
  for (const b of businesses) {
    const norm = normalizePhoneForComparison(b.phone);
    if (norm && !businessByNormPhone.has(norm)) {
      businessByNormPhone.set(norm, b);
    }
  }

  const evaluated = parsedRows.map((row) => {
    const e164 = normalizeToE164(row.rawPhone);
    const norm = normalizePhoneForComparison(e164 ?? row.rawPhone);
    const parsedDate = row.consentDate ? new Date(row.consentDate) : null;
    const validDate = Boolean(parsedDate && !Number.isNaN(parsedDate.getTime()));

    if (!e164) {
      return {
        ...row,
        normalizedPhone: null,
        matchedBusinessId: null,
        matchedBusinessName: null,
        status: "INVALID" as const,
        reason: "Invalid phone number"
      };
    }

    if (!row.consentSource || row.consentSource.trim().length < 3) {
      return {
        ...row,
        normalizedPhone: e164,
        matchedBusinessId: null,
        matchedBusinessName: null,
        status: "INVALID" as const,
        reason: "Missing consentSource"
      };
    }

    if (!validDate || !parsedDate) {
      return {
        ...row,
        normalizedPhone: e164,
        matchedBusinessId: null,
        matchedBusinessName: null,
        status: "INVALID" as const,
        reason: "Invalid consentDate"
      };
    }

    if (isPhoneSuppressed(e164, suppressionSets)) {
      return {
        ...row,
        normalizedPhone: e164,
        matchedBusinessId: null,
        matchedBusinessName: null,
        status: "SUPPRESSED" as const,
        reason: "Phone number is on WhatsApp suppression / opt-out list"
      };
    }

    const match = businessByNormPhone.get(norm);
    if (!match) {
      return {
        ...row,
        normalizedPhone: e164,
        matchedBusinessId: null,
        matchedBusinessName: null,
        status: "UNMATCHED" as const,
        reason: "No matching business found in database"
      };
    }

    return {
      ...row,
      normalizedPhone: e164,
      matchedBusinessId: match.id,
      matchedBusinessName: match.name,
      parsedDate: parsedDate.toISOString(),
      status: "VALID" as const,
      reason: null
    };
  });

  const summary = {
    totalRows: evaluated.length,
    validMatches: evaluated.filter((r) => r.status === "VALID").length,
    invalidOrRejected: evaluated.filter((r) => r.status === "INVALID").length,
    suppressed: evaluated.filter((r) => r.status === "SUPPRESSED").length,
    unmatched: evaluated.filter((r) => r.status === "UNMATCHED").length
  };

  return { summary, rows: evaluated };
}

export async function consentRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  app.get("/consent/summary", async (_request, reply) => {
    const [businesses, suppressionSets] = await Promise.all([
      prisma.business.findMany({
        select: { id: true, phone: true, whatsappOptIn: true }
      }),
      getSuppressionSets()
    ]);

    let optedInBusinesses = 0;
    let withoutConsent = 0;
    let suppressedBusinesses = 0;
    let invalidPhones = 0;
    let eligibleRecipients = 0;

    for (const b of businesses) {
      const validPhone = isValidPhoneNumber(b.phone);
      const suppressed = isPhoneSuppressed(b.phone, suppressionSets);

      if (!validPhone) invalidPhones += 1;
      if (suppressed) suppressedBusinesses += 1;
      if (b.whatsappOptIn) optedInBusinesses += 1;
      else withoutConsent += 1;

      if (validPhone && b.whatsappOptIn && !suppressed) {
        eligibleRecipients += 1;
      }
    }

    return reply.status(200).send({
      totalBusinesses: businesses.length,
      optedInBusinesses,
      withoutConsent,
      suppressedBusinesses,
      invalidPhones,
      eligibleRecipients
    });
  });

  app.get("/consent/businesses", async (request, reply) => {
    const query = ListConsentQuerySchema.parse(request.query ?? {});
    const where: Record<string, unknown> = {};

    if (query.category) {
      where.category = query.category;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: "insensitive" } },
        { phone: { contains: query.search, mode: "insensitive" } },
        { category: { contains: query.search, mode: "insensitive" } }
      ];
    }

    if (query.consentStatus === "opted_in") {
      where.whatsappOptIn = true;
    } else if (query.consentStatus === "without_consent") {
      where.whatsappOptIn = false;
    }

    const skip = (query.page - 1) * query.limit;
    const [businesses, total, suppressionSets, categoryRows] = await Promise.all([
      prisma.business.findMany({
        where: where as never,
        select: {
          id: true,
          name: true,
          phone: true,
          category: true,
          leadScore: true,
          whatsappOptIn: true,
          consentSource: true,
          consentTimestamp: true,
          consentEvidence: true,
          consentRecordedBy: true,
          consentMethod: true
        },
        orderBy: [{ whatsappOptIn: "desc" }, { leadScore: "desc" }, { name: "asc" }],
        skip: query.consentStatus === "suppressed" ? undefined : skip,
        take: query.consentStatus === "suppressed" ? undefined : query.limit
      }),
      prisma.business.count({ where: where as never }),
      getSuppressionSets(),
      prisma.business.findMany({
        distinct: ["category"],
        select: { category: true },
        orderBy: { category: "asc" }
      })
    ]);

    const enriched = businesses.map((b) => {
      const suppressed = isPhoneSuppressed(b.phone, suppressionSets);
      const validPhone = isValidPhoneNumber(b.phone);
      const eligible = validPhone && b.whatsappOptIn && !suppressed;
      return {
        ...b,
        suppressed,
        validPhone,
        eligible
      };
    });

    const filtered =
      query.consentStatus === "suppressed" ? enriched.filter((b) => b.suppressed) : enriched;
    const finalTotal = query.consentStatus === "suppressed" ? filtered.length : total;
    const totalPages = Math.max(1, Math.ceil(finalTotal / query.limit));
    const items =
      query.consentStatus === "suppressed"
        ? filtered.slice(skip, skip + query.limit)
        : filtered;

    return reply.status(200).send({
      items,
      categories: categoryRows.map((c) => c.category),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: finalTotal,
        totalPages
      }
    });
  });

  app.post("/consent/bulk", async (request, reply) => {
    const body = BulkConsentSchema.parse(request.body);
    if (!body.confirmed) {
      throw new AppError(
        "Explicit confirmation is required before recording bulk consent",
        400,
        "CONFIRMATION_REQUIRED"
      );
    }

    const consentDate = new Date(body.consentDate);
    if (Number.isNaN(consentDate.getTime())) {
      throw new AppError("Invalid consent date", 400, "INVALID_CONSENT_DATE");
    }

    const [businesses, suppressionSets] = await Promise.all([
      prisma.business.findMany({
        where: { id: { in: body.businessIds } },
        select: { id: true, name: true, phone: true }
      }),
      getSuppressionSets()
    ]);

    let updatedCount = 0;
    let skippedCount = 0;
    const skippedReasons: Array<{ businessId: string; name: string; reason: string }> = [];

    for (const biz of businesses) {
      if (!isValidPhoneNumber(biz.phone)) {
        skippedCount += 1;
        skippedReasons.push({
          businessId: biz.id,
          name: biz.name,
          reason: "Missing or invalid phone number"
        });
        continue;
      }

      if (isPhoneSuppressed(biz.phone, suppressionSets)) {
        skippedCount += 1;
        skippedReasons.push({
          businessId: biz.id,
          name: biz.name,
          reason: "On WhatsApp suppression / opt-out list"
        });
        continue;
      }

      await prisma.business.update({
        where: { id: biz.id },
        data: {
          whatsappOptIn: true,
          consentSource: body.consentSource,
          consentTimestamp: consentDate,
          consentEvidence: body.consentEvidence || null,
          consentRecordedBy: body.consentRecordedBy || "Operator",
          consentMethod: "BULK_MANUAL"
        }
      });

      await prisma.cRMActivity.create({
        data: {
          businessId: biz.id,
          type: "WHATSAPP_CONSENT",
          summary: `Bulk WhatsApp opt-in recorded (${body.consentSource})`,
          metadata: {
            optedIn: true,
            consentSource: body.consentSource,
            consentDate: consentDate.toISOString(),
            consentEvidence: body.consentEvidence || null,
            consentRecordedBy: body.consentRecordedBy || "Operator",
            consentMethod: "BULK_MANUAL"
          }
        }
      });

      updatedCount += 1;
    }

    return reply.status(200).send({
      updatedCount,
      skippedCount,
      skippedReasons
    });
  });

  app.post("/consent/csv-preview", async (request, reply) => {
    const body = CsvPreviewSchema.parse(request.body);
    const preview = await evaluateCsvRecords(body.csvText);
    return reply.status(200).send(preview);
  });

  app.post("/consent/csv-import", async (request, reply) => {
    const body = CsvImportSchema.parse(request.body);
    if (!body.confirmed) {
      throw new AppError(
        "Explicit confirmation is required before importing consent CSV",
        400,
        "CONFIRMATION_REQUIRED"
      );
    }

    const { summary, rows } = await evaluateCsvRecords(body.csvText);
    let importedCount = 0;

    for (const row of rows) {
      if (row.status !== "VALID" || !row.matchedBusinessId || !("parsedDate" in row)) {
        continue;
      }

      const consentTimestamp = new Date(row.parsedDate as string);
      await prisma.business.update({
        where: { id: row.matchedBusinessId },
        data: {
          whatsappOptIn: true,
          consentSource: row.consentSource.trim(),
          consentTimestamp,
          consentEvidence: row.consentEvidence?.trim() || null,
          consentRecordedBy: body.consentRecordedBy || "CSV Import",
          consentMethod: "CSV_IMPORT"
        }
      });

      await prisma.cRMActivity.create({
        data: {
          businessId: row.matchedBusinessId,
          type: "WHATSAPP_CONSENT",
          summary: `CSV WhatsApp opt-in imported (${row.consentSource.trim()})`,
          metadata: {
            optedIn: true,
            consentSource: row.consentSource.trim(),
            consentDate: consentTimestamp.toISOString(),
            consentEvidence: row.consentEvidence?.trim() || null,
            consentRecordedBy: body.consentRecordedBy || "CSV Import",
            consentMethod: "CSV_IMPORT",
            csvRowNumber: row.rowNumber
          }
        }
      });

      importedCount += 1;
    }

    return reply.status(200).send({
      importedCount,
      rejectedCount: summary.invalidOrRejected,
      skippedSuppressedCount: summary.suppressed,
      unmatchedCount: summary.unmatched,
      summary,
      rows
    });
  });
}
