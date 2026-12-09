-- CreateEnum
CREATE TYPE "WhatsAppConnectionStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "SelfHostedWAStatus" AS ENUM ('DISCONNECTED', 'QR_PENDING', 'CONNECTED', 'UNLINKED', 'DISABLED');

-- CreateEnum
CREATE TYPE "CleaningStatus" AS ENUM ('CLEAN_VALID', 'VALID_INCOMPLETE', 'DUPLICATE', 'INVALID', 'NEEDS_REVIEW');

-- CreateEnum
CREATE TYPE "OutreachDraftStatus" AS ENUM ('PENDING_AI', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SENT');

-- CreateEnum
CREATE TYPE "WebsiteAuditStatus" AS ENUM ('PENDING', 'PROCESSING', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "WebsiteAuditSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO');

-- CreateEnum
CREATE TYPE "EnrichmentJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "EnrichmentSuggestionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'AUTO_APPLIED');

-- AlterEnum
ALTER TYPE "DiscoveryStatus" ADD VALUE 'PAUSED';

-- AlterEnum
ALTER TYPE "FollowUpStatus" ADD VALUE 'COMPLETED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LeadPipelineStage" ADD VALUE 'ANALYZED';
ALTER TYPE "LeadPipelineStage" ADD VALUE 'INTERESTED';
ALTER TYPE "LeadPipelineStage" ADD VALUE 'FOLLOW_UP';
ALTER TYPE "LeadPipelineStage" ADD VALUE 'PROPOSAL';
ALTER TYPE "LeadPipelineStage" ADD VALUE 'WON';

-- AlterEnum
ALTER TYPE "MediaAssetType" ADD VALUE 'VIDEO';

-- AlterEnum
ALTER TYPE "SourceType" ADD VALUE 'GOOGLE_PLACES';

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "aiAnalysis" JSONB,
ADD COLUMN     "buyingSignals" JSONB,
ADD COLUMN     "cleanedAt" TIMESTAMP(3),
ADD COLUMN     "cleaningStatus" "CleaningStatus" NOT NULL DEFAULT 'CLEAN_VALID',
ADD COLUMN     "consentEvidence" TEXT,
ADD COLUMN     "consentMethod" TEXT,
ADD COLUMN     "consentRecordedBy" TEXT,
ADD COLUMN     "consentSource" TEXT,
ADD COLUMN     "consentTimestamp" TIMESTAMP(3),
ADD COLUMN     "dataQualityScore" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "originalAddress" TEXT,
ADD COLUMN     "originalName" TEXT,
ADD COLUMN     "qualifiedLead" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "validationErrors" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "websiteDetails" JSONB;

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "deliveredCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "mediaAssetId" TEXT,
ADD COLUMN     "readCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replyCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sendingRatePerMin" INTEGER NOT NULL DEFAULT 20;

-- AlterTable
ALTER TABLE "CampaignLead" ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "readAt" TIMESTAMP(3),
ADD COLUMN     "replyIntent" TEXT,
ADD COLUMN     "replyText" TEXT;

-- AlterTable
ALTER TABLE "FollowUpTask" ADD COLUMN     "title" TEXT,
ALTER COLUMN "sequenceId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "MediaAsset" ADD COLUMN     "fileName" TEXT,
ADD COLUMN     "mimeType" TEXT,
ADD COLUMN     "sizeBytes" INTEGER,
ADD COLUMN     "storageKey" TEXT,
ADD COLUMN     "storageProvider" TEXT NOT NULL DEFAULT 'local';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "MessageTemplate" ADD COLUMN     "mediaAssetId" TEXT,
ADD COLUMN     "mediaCaption" TEXT;

-- CreateTable
CREATE TABLE "RawDiscoveryRecord" (
    "id" TEXT NOT NULL,
    "searchId" TEXT,
    "businessId" TEXT,
    "source" "SourceType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "rawName" TEXT NOT NULL,
    "rawPhone" TEXT,
    "rawEmail" TEXT,
    "rawWebsite" TEXT,
    "rawAddress" TEXT,
    "rawPayload" JSONB NOT NULL,
    "cleaningStatus" "CleaningStatus" NOT NULL DEFAULT 'CLEAN_VALID',
    "dataQualityScore" INTEGER NOT NULL DEFAULT 0,
    "validationErrors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "matchedBusinessId" TEXT,
    "duplicateConfidence" DOUBLE PRECISION,
    "duplicateReason" TEXT,
    "cleanedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RawDiscoveryRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppConnection" (
    "id" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "wabaId" TEXT NOT NULL,
    "encryptedAccessToken" TEXT NOT NULL,
    "webhookVerifyToken" TEXT NOT NULL,
    "displayPhoneNumber" TEXT,
    "status" "WhatsAppConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfHostedWhatsAppAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "label" TEXT NOT NULL,
    "status" "SelfHostedWAStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "encryptedSessionData" TEXT,
    "qrCodeText" TEXT,
    "qrExpiresAt" TIMESTAMP(3),
    "deviceJid" TEXT,
    "displayName" TEXT,
    "lastConnectedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SelfHostedWhatsAppAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutreachDraft" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "channel" "OutreachChannel" NOT NULL DEFAULT 'WHATSAPP',
    "language" TEXT NOT NULL DEFAULT 'English',
    "subject" TEXT,
    "message" TEXT NOT NULL,
    "personalizationReasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "usedFacts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "OutreachDraftStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutreachDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteAudit" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "status" "WebsiteAuditStatus" NOT NULL DEFAULT 'PENDING',
    "jobId" TEXT,
    "overallScore" INTEGER NOT NULL DEFAULT 0,
    "seoScore" INTEGER NOT NULL DEFAULT 0,
    "performanceScore" INTEGER NOT NULL DEFAULT 0,
    "mobileScore" INTEGER NOT NULL DEFAULT 0,
    "accessibilityScore" INTEGER NOT NULL DEFAULT 0,
    "conversionScore" INTEGER NOT NULL DEFAULT 0,
    "scoreBreakdown" JSONB,
    "aiSummary" TEXT,
    "aiOpportunityTier" TEXT,
    "proposalDraft" TEXT,
    "pagesAnalyzed" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsiteAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteAuditIssue" (
    "id" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" "WebsiteAuditSeverity" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "evidence" TEXT,
    "affectedPage" TEXT NOT NULL,
    "recommendedFix" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteAuditIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteAuditRecommendation" (
    "id" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "effort" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteAuditRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadEnrichmentJob" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "status" "EnrichmentJobStatus" NOT NULL DEFAULT 'PENDING',
    "jobId" TEXT,
    "missingFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourcesChecked" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadEnrichmentJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadEnrichmentSuggestion" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "fieldName" TEXT NOT NULL,
    "currentValue" TEXT,
    "suggestedValue" TEXT NOT NULL,
    "confidence" INTEGER NOT NULL,
    "sourceName" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "evidence" TEXT,
    "status" "EnrichmentSuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadEnrichmentSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RawDiscoveryRecord_searchId_cleaningStatus_idx" ON "RawDiscoveryRecord"("searchId", "cleaningStatus");

-- CreateIndex
CREATE INDEX "RawDiscoveryRecord_matchedBusinessId_idx" ON "RawDiscoveryRecord"("matchedBusinessId");

-- CreateIndex
CREATE UNIQUE INDEX "RawDiscoveryRecord_source_sourceId_key" ON "RawDiscoveryRecord"("source", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConnection_phoneNumberId_key" ON "WhatsAppConnection"("phoneNumberId");

-- CreateIndex
CREATE INDEX "SelfHostedWhatsAppAccount_userId_status_idx" ON "SelfHostedWhatsAppAccount"("userId", "status");

-- CreateIndex
CREATE INDEX "OutreachDraft_businessId_status_idx" ON "OutreachDraft"("businessId", "status");

-- CreateIndex
CREATE INDEX "OutreachDraft_status_createdAt_idx" ON "OutreachDraft"("status", "createdAt");

-- CreateIndex
CREATE INDEX "WebsiteAudit_businessId_createdAt_idx" ON "WebsiteAudit"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "WebsiteAudit_status_idx" ON "WebsiteAudit"("status");

-- CreateIndex
CREATE INDEX "WebsiteAuditIssue_auditId_severity_idx" ON "WebsiteAuditIssue"("auditId", "severity");

-- CreateIndex
CREATE INDEX "WebsiteAuditRecommendation_auditId_idx" ON "WebsiteAuditRecommendation"("auditId");

-- CreateIndex
CREATE INDEX "LeadEnrichmentJob_businessId_createdAt_idx" ON "LeadEnrichmentJob"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "LeadEnrichmentJob_status_idx" ON "LeadEnrichmentJob"("status");

-- CreateIndex
CREATE INDEX "LeadEnrichmentSuggestion_businessId_status_idx" ON "LeadEnrichmentSuggestion"("businessId", "status");

-- CreateIndex
CREATE INDEX "LeadEnrichmentSuggestion_jobId_idx" ON "LeadEnrichmentSuggestion"("jobId");

-- CreateIndex
CREATE INDEX "Business_whatsappOptIn_idx" ON "Business"("whatsappOptIn");

-- CreateIndex
CREATE INDEX "Business_dataQualityScore_idx" ON "Business"("dataQualityScore");

-- CreateIndex
CREATE INDEX "Business_cleaningStatus_idx" ON "Business"("cleaningStatus");

-- CreateIndex
CREATE UNIQUE INDEX "Message_idempotencyKey_key" ON "Message"("idempotencyKey");

-- AddForeignKey
ALTER TABLE "RawDiscoveryRecord" ADD CONSTRAINT "RawDiscoveryRecord_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "DiscoverySearch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RawDiscoveryRecord" ADD CONSTRAINT "RawDiscoveryRecord_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageTemplate" ADD CONSTRAINT "MessageTemplate_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutreachDraft" ADD CONSTRAINT "OutreachDraft_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteAudit" ADD CONSTRAINT "WebsiteAudit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteAuditIssue" ADD CONSTRAINT "WebsiteAuditIssue_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "WebsiteAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteAuditRecommendation" ADD CONSTRAINT "WebsiteAuditRecommendation_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "WebsiteAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEnrichmentJob" ADD CONSTRAINT "LeadEnrichmentJob_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEnrichmentSuggestion" ADD CONSTRAINT "LeadEnrichmentSuggestion_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "LeadEnrichmentJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEnrichmentSuggestion" ADD CONSTRAINT "LeadEnrichmentSuggestion_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

