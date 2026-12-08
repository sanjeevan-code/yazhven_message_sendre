import { prisma, type AIGenerationStatus, type AIGenerationType } from "@leadflow/database";
import type { z } from "zod";
import { AppError } from "../../lib/error-handler.js";
import { createActiveLLMProvider } from "./provider.factory.js";
import { LLMProviderError, type LLMMessage, type LLMProvider, type ProviderStatus, type ProviderUsageStats } from "./llm.types.js";
import { buildLeadAnalysisPrompt, type LeadAnalysisInput } from "./prompts/lead-analysis.prompt.js";
import { buildOutreachPrompt, type OutreachPromptInput } from "./prompts/outreach.prompt.js";
import { buildFollowupPrompt, type FollowupPromptInput } from "./prompts/followup.prompt.js";
import {
  buildDemoRecommendationPrompt,
  buildPrioritizeLeadsPrompt,
  type DemoCatalogItem
} from "./prompts/demo-recommendation.prompt.js";
import {
  LeadAnalysisOutputSchema,
  type LeadAnalysisOutput
} from "./schemas/lead-analysis.schema.js";
import {
  DemoRecommendationOutputSchema,
  FollowupOutputSchema,
  OutreachOutputSchema,
  PrioritizeLeadsOutputSchema,
  type FollowupOutput,
  type OutreachOutput,
  type PrioritizeLeadsOutput
} from "./schemas/outreach.schema.js";

function mapErrorCodeToLogStatus(code: string): AIGenerationStatus {
  if (code === "RATE_LIMITED") return "RATE_LIMITED";
  if (code === "TIMEOUT") return "TIMEOUT";
  if (code === "LLM_DISABLED" || code === "MISSING_TOKEN") return "DISABLED";
  return "FAILED";
}

export class LLMService {
  private readonly provider: LLMProvider;

  constructor(provider?: LLMProvider) {
    this.provider = provider ?? createActiveLLMProvider();
  }

  public getActiveProvider(): LLMProvider {
    return this.provider;
  }

  private async logGeneration(params: {
    generationType: AIGenerationType;
    model: string;
    businessId?: string;
    userId?: string;
    status: AIGenerationStatus;
    promptTokens?: number | null;
    completionTokens?: number | null;
    totalTokens?: number | null;
    durationMs: number;
    errorCode?: string;
    errorMessage?: string;
  }): Promise<void> {
    try {
      await prisma.aIGenerationLog.create({
        data: {
          generationType: params.generationType,
          provider: this.provider.name,
          model: params.model,
          businessId: params.businessId,
          userId: params.userId,
          status: params.status,
          promptTokens: params.promptTokens ?? null,
          completionTokens: params.completionTokens ?? null,
          totalTokens: params.totalTokens ?? null,
          durationMs: params.durationMs,
          errorCode: params.errorCode,
          errorMessage: params.errorMessage
        }
      });
    } catch {
      // Never crash inference flow if observability logging fails
    }
  }

  private async runStructured<T>(params: {
    generationType: AIGenerationType;
    businessId?: string;
    userId?: string;
    messages: LLMMessage[];
    schema: z.ZodType<T>;
  }): Promise<{ data: T; model: string }> {
    const providerStatus = this.provider.getStatus();
    const startedAt = Date.now();

    try {
      const { data, response } = await this.provider.generateStructured(
        {
          messages: params.messages,
          model: providerStatus.model
        },
        params.schema
      );

      await this.logGeneration({
        generationType: params.generationType,
        model: response.model,
        businessId: params.businessId,
        userId: params.userId,
        status: "SUCCESS",
        promptTokens: response.usage.promptTokens,
        completionTokens: response.usage.completionTokens,
        totalTokens: response.usage.totalTokens,
        durationMs: Date.now() - startedAt
      });

      return { data, model: response.model };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const llmErr =
        err instanceof LLMProviderError
          ? err
          : new LLMProviderError(
              err instanceof Error ? err.message : "Unknown AI error",
              "PROVIDER_ERROR",
              502,
              false
            );

      await this.logGeneration({
        generationType: params.generationType,
        model: providerStatus.model,
        businessId: params.businessId,
        userId: params.userId,
        status: mapErrorCodeToLogStatus(llmErr.code),
        durationMs,
        errorCode: llmErr.code,
        errorMessage: llmErr.message
      });

      throw llmErr;
    }
  }

  public async analyzeLead(
    input: LeadAnalysisInput & { businessId?: string; userId?: string }
  ): Promise<{ analysis: LeadAnalysisOutput; model: string }> {
    const messages = buildLeadAnalysisPrompt(input);
    const result = await this.runStructured({
      generationType: "LEAD_ANALYSIS",
      businessId: input.businessId,
      userId: input.userId,
      messages,
      schema: LeadAnalysisOutputSchema
    });
    return { analysis: result.data, model: result.model };
  }

  public async generateOutreach(
    input: OutreachPromptInput & { businessId?: string; userId?: string }
  ): Promise<{ outreach: OutreachOutput; model: string }> {
    const messages = buildOutreachPrompt(input);
    const result = await this.runStructured({
      generationType: "OUTREACH_MESSAGE",
      businessId: input.businessId,
      userId: input.userId,
      messages,
      schema: OutreachOutputSchema
    });

    return {
      outreach: {
        ...result.data,
        requires_human_approval: true
      },
      model: result.model
    };
  }

  public async generateFollowup(
    input: FollowupPromptInput & {
      businessId?: string;
      phone?: string | null;
      email?: string | null;
      userId?: string;
    }
  ): Promise<{ followup: FollowupOutput; model: string }> {
    if (input.businessId) {
      const replied = await prisma.campaignLead.findFirst({
        where: { businessId: input.businessId, repliedAt: { not: null } },
        select: { id: true }
      });
      if (replied) {
        throw new AppError(
          "Follow-up blocked: this business has already replied.",
          409,
          "FOLLOWUP_BLOCKED_REPLIED"
        );
      }
    }

    const suppressionValues = [input.phone, input.email].filter((v): v is string => Boolean(v));
    if (suppressionValues.length > 0) {
      const suppressed = await prisma.suppression.findFirst({
        where: { value: { in: suppressionValues } }
      });
      if (suppressed) {
        throw new AppError(
          "Follow-up blocked: contact is on the suppression / opt-out list.",
          409,
          "FOLLOWUP_BLOCKED_SUPPRESSED"
        );
      }
    }

    const messages = buildFollowupPrompt(input);
    const result = await this.runStructured({
      generationType: "FOLLOWUP_MESSAGE",
      businessId: input.businessId,
      userId: input.userId,
      messages,
      schema: FollowupOutputSchema
    });

    return {
      followup: {
        ...result.data,
        requires_human_approval: result.data.requires_human_approval ?? true
      },
      model: result.model
    };
  }

  public async recommendDemos(params: {
    businessId?: string;
    businessName: string;
    category: string;
    location: string;
    hasWebsite: boolean;
    userId?: string;
  }): Promise<{
    recommendations: Array<{
      id: string;
      title: string;
      type: string;
      url: string;
      description: string | null;
      reason: string;
    }>;
    model: string;
  }> {
    const assets = await prisma.mediaAsset.findMany({
      where: { isActive: true },
      include: { category: { select: { name: true } } },
      take: 30
    });

    if (assets.length === 0) {
      return { recommendations: [], model: this.provider.getStatus().model };
    }

    const catalog: DemoCatalogItem[] = assets.map((a) => ({
      id: a.id,
      title: a.title,
      type: a.type,
      categoryName: a.category?.name ?? null,
      description: a.description,
      tags: a.tags
    }));

    const messages = buildDemoRecommendationPrompt(
      {
        name: params.businessName,
        category: params.category,
        location: params.location,
        hasWebsite: params.hasWebsite
      },
      catalog
    );

    const result = await this.runStructured({
      generationType: "DEMO_RECOMMENDATION",
      businessId: params.businessId,
      userId: params.userId,
      messages,
      schema: DemoRecommendationOutputSchema
    });

    const assetById = new Map(assets.map((a) => [a.id, a]));
    const reasonById = new Map(result.data.reasoning.map((r) => [r.asset_id, r.reason]));

    const verified = result.data.recommended_asset_ids
      .map((id) => assetById.get(id))
      .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset))
      .map((asset) => ({
        id: asset.id,
        title: asset.title,
        type: asset.type,
        url: asset.url,
        description: asset.description,
        reason: reasonById.get(asset.id) ?? "Matches business category"
      }));

    return { recommendations: verified, model: result.model };
  }

  public async prioritizeLeads(params: {
    leads: Array<{
      id: string;
      name: string;
      category: string;
      city: string | null;
      hasWebsite: boolean;
      hasPhone: boolean;
      hasEmail: boolean;
      deterministicScore: number;
    }>;
    userId?: string;
  }): Promise<{ prioritization: PrioritizeLeadsOutput; model: string }> {
    const messages = buildPrioritizeLeadsPrompt(params.leads);
    const result = await this.runStructured({
      generationType: "LEAD_PRIORITIZATION",
      userId: params.userId,
      messages,
      schema: PrioritizeLeadsOutputSchema
    });

    return { prioritization: result.data, model: result.model };
  }

  public async testConnection(): Promise<{
    ok: boolean;
    provider: string;
    model: string;
    latencyMs: number;
    errorCode?: string;
    errorMessage?: string;
  }> {
    const status = this.provider.getStatus();
    const startedAt = Date.now();
    try {
      const res = await this.provider.generateText({
        messages: [{ role: "user", content: "Reply with OK." }],
        maxTokens: 10,
        temperature: 0
      });
      return {
        ok: true,
        provider: this.provider.name,
        model: res.model,
        latencyMs: Date.now() - startedAt
      };
    } catch (err) {
      const llmErr =
        err instanceof LLMProviderError
          ? err
          : new LLMProviderError(err instanceof Error ? err.message : "Connection failed", "PROVIDER_ERROR");
      return {
        ok: false,
        provider: this.provider.name,
        model: status.model,
        latencyMs: Date.now() - startedAt,
        errorCode: llmErr.code,
        errorMessage: llmErr.message
      };
    }
  }

  public async getStatus(): Promise<
    ProviderStatus & {
      usage: ProviderUsageStats;
      recentLogs: Array<{
        id: string;
        generationType: string;
        model: string;
        status: string;
        totalTokens: number | null;
        durationMs: number | null;
        errorCode: string | null;
        createdAt: Date;
      }>;
    }
  > {
    const status = this.provider.getStatus();
    const usage = this.provider.getUsage();

    let recentLogs: Array<{
      id: string;
      generationType: string;
      model: string;
      status: string;
      totalTokens: number | null;
      durationMs: number | null;
      errorCode: string | null;
      createdAt: Date;
    }> = [];

    try {
      recentLogs = await prisma.aIGenerationLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 15,
        select: {
          id: true,
          generationType: true,
          model: true,
          status: true,
          totalTokens: true,
          durationMs: true,
          errorCode: true,
          createdAt: true
        }
      });
    } catch {
      recentLogs = [];
    }

    return {
      ...status,
      usage,
      recentLogs
    };
  }
}
