import { Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { prisma, type DiscoveryStatus } from "@leadflow/database";
import {
  AI_ANALYSIS_QUEUE_NAME,
  CAMPAIGN_SEND_QUEUE_NAME,
  DISCOVERY_QUEUE_NAME,
  ENRICHMENT_QUEUE_NAME,
  FOLLOWUP_QUEUE_NAME,
  OUTREACH_DRAFT_QUEUE_NAME,
  SELF_HOSTED_WA_QUEUE_NAME,
  WEBSITE_AUDIT_QUEUE_NAME,
  SMART_ENRICHMENT_QUEUE_NAME,
  type DiscoveryJobPayload,
  type GeocodedPlace,
  type RawDiscoveredBusiness
} from "@leadflow/shared";
import { geocodePlace } from "@leadflow/api/services/geocoding.service";
import {
  runAndPersistEnrichment
} from "@leadflow/api/services/smart-enrichment.service";
import {
  persistWebsiteAudit,
  runWebsiteAudit,
  validatePublicUrl
} from "@leadflow/api/services/website-audit.service";
import {
  OVERPASS_CATEGORY_GROUPS,
  queryOverpassCategoryGroup,
  type OverpassElement
} from "@leadflow/api/services/overpass.service";
import {
  discoverGooglePlacesBusinesses,
  enrichMissingBusinessContact,
  isGooglePlacesConfigured
} from "@leadflow/api/services/google-places.service";
import {
  isCommercialBusiness,
  normalizeCategory
} from "@leadflow/api/services/business-normalization.service";
import { runCleaningPipeline } from "@leadflow/api/services/cleaning-pipeline.service";
import { analyzeWebsite } from "@leadflow/api/services/intelligence/website-intelligence.service";
import { detectBuyingSignals } from "@leadflow/api/services/intelligence/buying-signals.service";
import { LLMService } from "@leadflow/api/services/llm/llm.service";
import { resolveWhatsAppProvider } from "@leadflow/api/services/messaging/whatsapp/index";
import { ExperimentalLinkedDeviceAdapter } from "@leadflow/api/services/messaging/whatsapp/experimental-linked.adapter";
import {
  executeSelfHostedWaJob,
  restoreConnectedWhatsAppAccounts,
  type SelfHostedWaJobData
} from "@leadflow/api/services/messaging/whatsapp/self-hosted-processor";
import { env } from "./config/env.js";

const connection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  retryStrategy(times) {
    return Math.min(times * 1000, 10000);
  }
});

let lastWorkerRedisError = 0;
connection.on("error", (err: Error) => {
  const now = Date.now();
  if (now - lastWorkerRedisError > 15000) {
    lastWorkerRedisError = now;
    console.warn(`[Worker Redis] Unavailable (${err.message || "connection refused"}). Retrying...`);
  }
});

const enrichmentQueue = new Queue<{ businessId: string; searchId?: string }>(ENRICHMENT_QUEUE_NAME, {
  connection
});
const aiAnalysisQueue = new Queue<{ businessId: string }>(AI_ANALYSIS_QUEUE_NAME, { connection });
const outreachDraftQueue = new Queue<{ businessId: string }>(OUTREACH_DRAFT_QUEUE_NAME, {
  connection
});

function mapElement(element: OverpassElement, place: GeocodedPlace): RawDiscoveredBusiness | null {
  const tags = element.tags;
  if (!tags?.name?.trim()) return null;

  const categoryRaw =
    tags.shop || tags.amenity || tags.office || tags.craft || tags.healthcare || tags.tourism;
  const addrParts = [
    tags["addr:housenumber"],
    tags["addr:street"],
    tags["addr:suburb"] || tags["addr:neighbourhood"],
    tags["addr:city"] || tags["addr:town"] || tags["addr:village"],
    tags["addr:postcode"]
  ].filter(Boolean);

  return {
    source: "OVERPASS",
    sourceId: `${element.type}/${element.id}`,
    name: tags.name.trim(),
    categoryRaw,
    phone: tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags.mobile,
    email: tags.email || tags["contact:email"],
    website: tags.website || tags["contact:website"] || tags.url || tags["contact:url"],
    address: tags["addr:full"] || (addrParts.length ? addrParts.join(", ") : undefined),
    city: tags["addr:city"] || tags["addr:town"] || tags["addr:village"] || place.city,
    state: tags["addr:state"] || place.state,
    country: tags["addr:country"] || place.country,
    latitude: element.lat ?? element.center?.lat,
    longitude: element.lon ?? element.center?.lon,
    rawPayload: { osmType: element.type, osmId: element.id, tags }
  };
}

async function getSearchControlStatus(searchId: string): Promise<DiscoveryStatus | null> {
  const current = await prisma.discoverySearch.findUnique({
    where: { id: searchId },
    select: { status: true }
  });
  return current?.status ?? null;
}

async function updateSearchProgress(
  searchId: string,
  status: DiscoveryStatus,
  progress: number,
  stageMessage: string,
  job: Job<DiscoveryJobPayload>
): Promise<void> {
  await Promise.all([
    prisma.discoverySearch.update({
      where: { id: searchId },
      data: { status, progress, stageMessage }
    }),
    job.updateProgress(progress)
  ]);
}

// 1. Discovery Orchestration Worker (incremental category-by-category saving)
async function processDiscoveryJob(job: Job<DiscoveryJobPayload>): Promise<void> {
  const { searchId, placeName, categoryNames } = job.data;
  const selectedCategorySet =
    categoryNames && categoryNames.length > 0
      ? new Set(categoryNames.map((n) => n.toLowerCase()))
      : null;

  try {
    const initialStatus = await getSearchControlStatus(searchId);
    if (initialStatus === "CANCELLED" || initialStatus === "PAUSED") return;

    await updateSearchProgress(
      searchId,
      "GEOCODING",
      10,
      `Resolving geographic boundaries for ${placeName}...`,
      job
    );
    const place = await geocodePlace(placeName);

    await prisma.discoverySearch.update({
      where: { id: searchId },
      data: {
        displayName: place.displayName,
        city: place.city,
        state: place.state,
        country: place.country,
        latitude: place.latitude,
        longitude: place.longitude,
        boundingBox: place.boundingBox as unknown as object
      }
    });

    let totalFound = 0;
    let totalNewSaved = 0;
    let totalDuplicatesSkipped = 0;
    let totalWithoutWebsite = 0;

    for (let gIdx = 0; gIdx < OVERPASS_CATEGORY_GROUPS.length; gIdx += 1) {
      const group = OVERPASS_CATEGORY_GROUPS[gIdx];
      const control = await getSearchControlStatus(searchId);
      if (control === "CANCELLED" || control === "PAUSED") return;

      const basePct = 15 + Math.round((gIdx / OVERPASS_CATEGORY_GROUPS.length) * 75);
      await updateSearchProgress(
        searchId,
        "DISCOVERING",
        basePct,
        `Discovering "${group}" businesses in ${place.city ?? placeName}...`,
        job
      );

      const groupJob = await prisma.discoveryJob.create({
        data: {
          searchId,
          connector: `OVERPASS_${group.toUpperCase()}`,
          queueJobId: job.id ? `${job.id}:${group}` : `${searchId}:${group}`,
          status: "DISCOVERING",
          startedAt: new Date()
        }
      });

      try {
        const elements = await queryOverpassCategoryGroup(place.boundingBox, group);
        const rawBatch = elements
          .map((el) => mapElement(el, place))
          .filter((b): b is RawDiscoveredBusiness => {
            if (!b || !isCommercialBusiness(b)) return false;
            if (!selectedCategorySet) return true;
            return selectedCategorySet.has(normalizeCategory(b.categoryRaw).toLowerCase());
          });

        const cleanedResult = await runCleaningPipeline(rawBatch, searchId);
        totalWithoutWebsite += cleanedResult.withoutWebsiteCount;

        for (const businessId of cleanedResult.savedIds) {
          const savedBiz = await prisma.business.findUnique({
            where: { id: businessId },
            select: { id: true, name: true, city: true, phone: true, website: true }
          });
          if (savedBiz && (!savedBiz.phone || !savedBiz.website)) {
            const enriched = await enrichMissingBusinessContact({
              name: savedBiz.name,
              location: savedBiz.city || placeName,
              redis: connection as never
            });
            if (enriched.phone || enriched.website) {
              await prisma.business.update({
                where: { id: savedBiz.id },
                data: {
                  phone: savedBiz.phone || enriched.phone || null,
                  website: savedBiz.website || enriched.website || null
                }
              });
            }
          }
          await enrichmentQueue.add(
            "enrich-business",
            { businessId, searchId },
            { jobId: `enrich-${businessId}` }
          );
        }

        const allSearchBusinessIds = Array.from(
          new Set([...cleanedResult.savedIds, ...cleanedResult.matchedExistingIds])
        );
        for (const businessId of allSearchBusinessIds) {
          const matchedExisting = cleanedResult.matchedExistingIds.includes(businessId);
          await prisma.discoveryResult.upsert({
            where: { searchId_businessId: { searchId, businessId } },
            update: {},
            create: {
              searchId,
              businessId,
              isNewRecord: !matchedExisting,
              matchedExisting
            }
          });
        }

        totalFound += cleanedResult.totalRaw;
        totalNewSaved += cleanedResult.newSavedCount;
        totalDuplicatesSkipped += cleanedResult.duplicatesCount;

        await Promise.all([
          prisma.discoveryJob.update({
            where: { id: groupJob.id },
            data: {
              status: "COMPLETED",
              progress: 100,
              recordsFound: rawBatch.length,
              completedAt: new Date()
            }
          }),
          prisma.discoverySearch.update({
            where: { id: searchId },
            data: {
              totalFound,
              newSaved: totalNewSaved,
              duplicatesSkipped: totalDuplicatesSkipped,
              withoutWebsiteCount: totalWithoutWebsite
            }
          })
        ]);
      } catch (groupErr) {
        const msg = groupErr instanceof Error ? groupErr.message : "Category query failed";
        await prisma.discoveryJob.update({
          where: { id: groupJob.id },
          data: { status: "FAILED", errorMessage: msg, completedAt: new Date() }
        });
        // Continue to next category group without losing saved results
      }
    }

    // Optional official Google Places API discovery (when GOOGLE_PLACES_API_KEY is set)
    if (isGooglePlacesConfigured()) {
      const control = await getSearchControlStatus(searchId);
      if (control !== "CANCELLED" && control !== "PAUSED") {
        await updateSearchProgress(
          searchId,
          "DISCOVERING",
          92,
          `Querying Google Places API for ${place.city ?? placeName}...`,
          job
        );
        const gpJob = await prisma.discoveryJob.create({
          data: {
            searchId,
            connector: "GOOGLE_PLACES",
            queueJobId: job.id ? `${job.id}:google_places` : `${searchId}:google_places`,
            status: "DISCOVERING",
            startedAt: new Date()
          }
        });

        try {
          const gpRawAll = await discoverGooglePlacesBusinesses(place);
          const gpRaw = selectedCategorySet
            ? gpRawAll.filter((b) =>
                selectedCategorySet.has(normalizeCategory(b.categoryRaw).toLowerCase())
              )
            : gpRawAll;
          const cleanedGp = await runCleaningPipeline(gpRaw, searchId);
          totalWithoutWebsite += cleanedGp.withoutWebsiteCount;

          for (const businessId of cleanedGp.savedIds) {
            await enrichmentQueue.add(
              "enrich-business",
              { businessId, searchId },
              { jobId: `enrich-${businessId}` }
            );
          }

          const allGpIds = Array.from(
            new Set([...cleanedGp.savedIds, ...cleanedGp.matchedExistingIds])
          );
          for (const businessId of allGpIds) {
            const matchedExisting = cleanedGp.matchedExistingIds.includes(businessId);
            await prisma.discoveryResult.upsert({
              where: { searchId_businessId: { searchId, businessId } },
              update: {},
              create: {
                searchId,
                businessId,
                isNewRecord: !matchedExisting,
                matchedExisting
              }
            });
          }

          totalFound += cleanedGp.totalRaw;
          totalNewSaved += cleanedGp.newSavedCount;
          totalDuplicatesSkipped += cleanedGp.duplicatesCount;

          await prisma.discoveryJob.update({
            where: { id: gpJob.id },
            data: {
              status: "COMPLETED",
              progress: 100,
              recordsFound: gpRaw.length,
              completedAt: new Date()
            }
          });
        } catch (gpErr) {
          const msg = gpErr instanceof Error ? gpErr.message : "Google Places query failed";
          await prisma.discoveryJob.update({
            where: { id: gpJob.id },
            data: { status: "FAILED", errorMessage: msg, completedAt: new Date() }
          });
        }
      }
    }

    await prisma.discoverySearch.update({
      where: { id: searchId },
      data: {
        status: "COMPLETED",
        progress: 100,
        stageMessage: "Discovery completed",
        totalFound,
        newSaved: totalNewSaved,
        duplicatesSkipped: totalDuplicatesSkipped,
        withoutWebsiteCount: totalWithoutWebsite,
        completedAt: new Date()
      }
    });

    await job.updateProgress(100);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown worker error";
    await prisma.discoverySearch.update({
      where: { id: searchId },
      data: {
        status: "FAILED",
        progress: 100,
        stageMessage: "Discovery failed",
        errorMessage: message
      }
    });
    throw error;
  }
}

// 2. Website Intelligence & Buying Signal Enrichment Worker
async function processEnrichmentJob(job: Job<{ businessId: string }>): Promise<void> {
  const biz = await prisma.business.findUnique({ where: { id: job.data.businessId } });
  if (!biz) return;

  const websiteIntel = await analyzeWebsite(biz.website);
  const signals = websiteIntel.signals.length
    ? websiteIntel.signals
    : detectBuyingSignals({ hasWebsite: biz.hasWebsite });
  const qualifiedLead = !biz.hasWebsite || biz.leadScore >= 60 || signals.some((s) => s.severity === "high");

  await prisma.business.update({
    where: { id: biz.id },
    data: {
      websiteDetails: websiteIntel as unknown as object,
      buyingSignals: signals as unknown as object,
      qualifiedLead
    }
  });

  if (qualifiedLead) {
    await aiAnalysisQueue.add("ai-analyze", { businessId: biz.id }, { jobId: `ai-${biz.id}` });
  }
}

// 3. Local AI Analysis Worker (gracefully marks PENDING_AI if llama.cpp is offline)
async function processAiAnalysisJob(job: Job<{ businessId: string }>): Promise<void> {
  const biz = await prisma.business.findUnique({ where: { id: job.data.businessId } });
  if (!biz) return;

  const llm = new LLMService();
  try {
    const result = await llm.analyzeLead({
      businessId: biz.id,
      businessName: biz.name,
      category: biz.category,
      location: [biz.city, biz.state, biz.country].filter(Boolean).join(", ") || "Local area",
      hasWebsite: biz.hasWebsite,
      website: biz.website,
      hasPhone: Boolean(biz.phone),
      hasEmail: Boolean(biz.email)
    });

    await prisma.business.update({
      where: { id: biz.id },
      data: { aiAnalysis: result.analysis as unknown as object }
    });

    await outreachDraftQueue.add(
      "draft-outreach",
      { businessId: biz.id },
      { jobId: `draft-${biz.id}` }
    );
  } catch {
    // Local AI unavailable: never fail discovery; queue a PENDING_AI draft marker
    await prisma.outreachDraft.create({
      data: {
        businessId: biz.id,
        channel: "WHATSAPP",
        language: "English",
        message: "",
        status: "PENDING_AI"
      }
    });
  }
}

// 4. Outreach Draft Worker (never auto-sends; always PENDING_APPROVAL)
async function processOutreachDraftJob(job: Job<{ businessId: string }>): Promise<void> {
  const biz = await prisma.business.findUnique({ where: { id: job.data.businessId } });
  if (!biz) return;

  const llm = new LLMService();
  try {
    const res = await llm.generateOutreach({
      businessId: biz.id,
      businessName: biz.name,
      category: biz.category,
      location: [biz.city, biz.state].filter(Boolean).join(", ") || "Local area",
      hasWebsite: biz.hasWebsite,
      website: biz.website,
      language: "English",
      tone: "professional",
      channel: "whatsapp"
    });

    await prisma.outreachDraft.create({
      data: {
        businessId: biz.id,
        channel: "WHATSAPP",
        language: res.outreach.language,
        subject: res.outreach.subject,
        message: res.outreach.message,
        personalizationReasons: res.outreach.personalization_reasons,
        usedFacts: res.outreach.used_business_facts,
        status: "PENDING_APPROVAL"
      }
    });
  } catch {
    // Gracefully skip if local AI is offline
  }
}

// 5. Follow-up Worker (stops on reply or suppression)
async function processFollowupJob(job: Job<{ taskId: string }>): Promise<void> {
  const task = await prisma.followUpTask.findUnique({
    where: { id: job.data.taskId },
    include: { business: true }
  });
  if (!task || task.status !== "PENDING") return;

  const replied = await prisma.campaignLead.findFirst({
    where: { businessId: task.businessId, repliedAt: { not: null } }
  });
  if (replied) {
    await prisma.followUpTask.update({
      where: { id: task.id },
      data: { status: "SKIPPED_REPLIED", executedAt: new Date() }
    });
    return;
  }

  const values = [task.business.phone, task.business.email].filter((v): v is string => Boolean(v));
  if (values.length > 0) {
    const suppressed = await prisma.suppression.findFirst({ where: { value: { in: values } } });
    if (suppressed) {
      await prisma.followUpTask.update({
        where: { id: task.id },
        data: { status: "SKIPPED_OPT_OUT", executedAt: new Date() }
      });
    }
  }
}

// 6. WhatsApp Campaign Sending Worker (enforces approval, opt-in, suppression, duplicate-send prevention)
async function processCampaignSendJob(job: Job<{ campaignLeadId: string }>): Promise<void> {
  const lead = await prisma.campaignLead.findUnique({
    where: { id: job.data.campaignLeadId },
    include: {
      campaign: {
        include: {
          mediaAsset: true,
          template: { include: { mediaAsset: true } }
        }
      },
      business: true
    }
  });

  if (!lead) return;
  if (lead.campaign.status === "PAUSED" || lead.campaign.status === "CANCELLED") return;
  if (lead.approvalStatus !== "APPROVED") return;

  // Duplicate-send prevention
  if (["SENT", "DELIVERED", "READ"].includes(lead.status)) return;
  const existingSent = await prisma.message.findFirst({
    where: { campaignLeadId: lead.id, status: { in: ["SENT", "DELIVERED", "READ"] } }
  });
  if (existingSent) return;

  const phone = lead.business.phone;
  if (!phone || !lead.business.whatsappOptIn) {
    await prisma.campaignLead.update({
      where: { id: lead.id },
      data: {
        status: "FAILED",
        error: !phone ? "Missing phone number" : "Missing WhatsApp opt-in consent"
      }
    });
    await prisma.campaign.update({
      where: { id: lead.campaignId },
      data: { failedCount: { increment: 1 } }
    });
    return;
  }

  const suppressed = await prisma.suppression.findUnique({
    where: { channel_value: { channel: "WHATSAPP", value: phone } }
  });
  if (suppressed) {
    await prisma.campaignLead.update({
      where: { id: lead.id },
      data: { status: "CANCELLED", error: "Recipient on WhatsApp suppression list" }
    });
    return;
  }

  const cooldownDays = Number(process.env.CROSS_CAMPAIGN_COOLDOWN_DAYS || "30");
  const cooldownCutoff = new Date(Date.now() - cooldownDays * 24 * 60 * 60 * 1000);
  const recentlyContacted = await prisma.message.findFirst({
    where: {
      recipientAddress: phone,
      status: { in: ["SENT", "DELIVERED", "READ"] },
      createdAt: { gte: cooldownCutoff },
      campaignLeadId: { not: lead.id }
    },
    select: { id: true }
  });
  if (recentlyContacted) {
    await prisma.campaignLead.update({
      where: { id: lead.id },
      data: { status: "SKIPPED", error: "ALREADY_CONTACTED" }
    });
    return;
  }

  await prisma.campaignLead.update({
    where: { id: lead.id },
    data: { status: "SENDING" }
  });

  if (!/^\+[1-9]\d{7,14}$/.test(phone) || (phone.startsWith("+91") && !/^\+91[6-9]\d{9}$/.test(phone))) {
    await prisma.campaignLead.update({
      where: { id: lead.id },
      data: { status: "SKIPPED", error: "NOT_WHATSAPP_CAPABLE" }
    });
    return;
  }

  const connectedAccount = await prisma.selfHostedWhatsAppAccount.findFirst({
    where: { status: "CONNECTED" },
    orderBy: { lastConnectedAt: "desc" }
  });

  if (!connectedAccount) {
    await prisma.message.create({
      data: {
        campaignLeadId: lead.id,
        businessId: lead.businessId,
        channel: "WHATSAPP",
        recipientAddress: phone,
        body: lead.renderedMessage,
        status: "FAILED",
        provider: "experimental-linked-device",
        error: "WHATSAPP_NOT_CONNECTED"
      }
    });
    await prisma.campaignLead.update({
      where: { id: lead.id },
      data: {
        status: "FAILED",
        error: "WHATSAPP_NOT_CONNECTED",
        retryCount: { increment: 1 }
      }
    });
    await prisma.campaign.update({
      where: { id: lead.campaignId },
      data: { failedCount: { increment: 1 } }
    });
    return;
  }

  const media = lead.campaign.mediaAsset ?? lead.campaign.template?.mediaAsset ?? null;
  const mediaType =
    media?.type === "IMAGE"
      ? "image"
      : media?.type === "VIDEO"
        ? "video"
        : media?.type === "DOCUMENT"
          ? "document"
          : "text";

  const renderedText = (lead.renderedMessage || "").replace(
    /\{\{\s*business_name\s*\}\}/gi,
    lead.business.name
  );

  await executeSelfHostedWaJob(
    {
      id: `campaign-${lead.id}`,
      data: {
        action: "send",
        accountId: connectedAccount.id,
        businessId: lead.businessId,
        to: phone,
        type: mediaType,
        text: renderedText,
        mediaAssetId: media?.id,
        campaignId: lead.campaignId,
        campaignLeadId: lead.id,
        idempotencyKey: `campaign-lead-${lead.id}`
      },
      moveToDelayed: async () => {}
    } as unknown as Job<SelfHostedWaJobData>,
    {
      redis: connection as never,
      adapter: selfHostedAdapter
    }
  );
}

// 7. Self-Hosted Experimental WhatsApp Worker (per-account sequential lock, idempotency, no retry on ambiguous timeout)
const selfHostedAdapter = new ExperimentalLinkedDeviceAdapter();
restoreConnectedWhatsAppAccounts(selfHostedAdapter).catch((err: unknown) => {
  console.warn("[LeadFlow Worker] Failed to restore connected WhatsApp accounts:", err);
});

async function processSelfHostedWaJob(
  job: Job<SelfHostedWaJobData>,
  token?: string
): Promise<void> {
  await executeSelfHostedWaJob(job, {
    redis: connection as never,
    adapter: selfHostedAdapter,
    token
  });
}

const discoveryWorker = new Worker(DISCOVERY_QUEUE_NAME, processDiscoveryJob, {
  connection,
  concurrency: 2
});
const enrichmentWorker = new Worker(ENRICHMENT_QUEUE_NAME, processEnrichmentJob, {
  connection,
  concurrency: 2
});
const aiWorker = new Worker(AI_ANALYSIS_QUEUE_NAME, processAiAnalysisJob, {
  connection,
  concurrency: 1
});
const draftWorker = new Worker(OUTREACH_DRAFT_QUEUE_NAME, processOutreachDraftJob, {
  connection,
  concurrency: 1
});
const followupWorker = new Worker(FOLLOWUP_QUEUE_NAME, processFollowupJob, {
  connection,
  concurrency: 1
});
const campaignSendWorker = new Worker(CAMPAIGN_SEND_QUEUE_NAME, processCampaignSendJob, {
  connection,
  concurrency: 1
});
// 8. Website Audit Worker (SSRF-safe, idempotent, controlled retries)
async function processWebsiteAuditJob(
  job: Job<{ auditId: string; businessId: string; url: string; businessName?: string; category?: string }>
) {
  const { auditId, url, businessName, category } = job.data;

  const existing = await prisma.websiteAudit.findUnique({ where: { id: auditId } });
  if (!existing || existing.status === "COMPLETED") {
    return;
  }

  try {
    await validatePublicUrl(url);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Invalid website URL";
    await prisma.websiteAudit.update({
      where: { id: auditId },
      data: { status: "FAILED", errorMessage: msg, completedAt: new Date() }
    });
    throw new UnrecoverableError(msg);
  }

  await prisma.websiteAudit.update({
    where: { id: auditId },
    data: { status: "PROCESSING", startedAt: existing.startedAt ?? new Date() }
  });

  try {
    const result = await runWebsiteAudit(url, { businessName, category });
    await persistWebsiteAudit(auditId, result);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Website audit failed";
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade + 1 >= maxAttempts) {
      await prisma.websiteAudit.update({
        where: { id: auditId },
        data: { status: "FAILED", errorMessage: msg, completedAt: new Date() }
      });
    }
    throw error;
  }
}

const selfHostedWaWorker = new Worker(SELF_HOSTED_WA_QUEUE_NAME, processSelfHostedWaJob, {
  connection,
  concurrency: 2
});
const websiteAuditWorker = new Worker(WEBSITE_AUDIT_QUEUE_NAME, processWebsiteAuditJob, {
  connection,
  concurrency: 2,
  lockDuration: 60_000
});

// 9. Smart Lead Enrichment Worker
async function processSmartEnrichmentJob(
  job: Job<{ enrichmentJobId: string; businessId: string }>
) {
  const { enrichmentJobId, businessId } = job.data;
  try {
    await runAndPersistEnrichment(enrichmentJobId, businessId);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Enrichment failed";
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade + 1 >= maxAttempts) {
      await prisma.leadEnrichmentJob.update({
        where: { id: enrichmentJobId },
        data: { status: "FAILED", errorMessage: msg, completedAt: new Date() }
      });
    }
    throw error;
  }
}

const smartEnrichmentWorker = new Worker(SMART_ENRICHMENT_QUEUE_NAME, processSmartEnrichmentJob, {
  connection,
  concurrency: 2,
  lockDuration: 60_000
});

discoveryWorker.on("ready", () => {
  console.log(`[LeadFlow Worker] Listening on queues: ${DISCOVERY_QUEUE_NAME}, ${ENRICHMENT_QUEUE_NAME}, ${AI_ANALYSIS_QUEUE_NAME}, ${OUTREACH_DRAFT_QUEUE_NAME}, ${FOLLOWUP_QUEUE_NAME}`);
});

async function shutdown(): Promise<void> {
  await Promise.all([
    discoveryWorker.close(),
    enrichmentWorker.close(),
    aiWorker.close(),
    draftWorker.close(),
    followupWorker.close(),
    campaignSendWorker.close(),
    selfHostedWaWorker.close(),
    websiteAuditWorker.close(),
    smartEnrichmentWorker.close(),
    enrichmentQueue.close(),
    aiAnalysisQueue.close(),
    outreachDraftQueue.close()
  ]);
  await connection.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
