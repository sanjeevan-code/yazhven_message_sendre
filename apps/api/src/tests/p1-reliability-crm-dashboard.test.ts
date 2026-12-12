import { describe, it, expect, vi, beforeEach } from "vitest";
import { DelayedError } from "bullmq";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { executeSelfHostedWaJob } from "../services/messaging/whatsapp/self-hosted-processor.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";

describe("P1 – WhatsApp Worker Reliability, Unified Campaigns, CRM & Dashboard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(prisma.message, "findFirst").mockResolvedValue(null);
  });

  it("1. delays job via DelayedError on Redis account lock contention without consuming retries", async () => {
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({
      id: "b1",
      whatsappOptIn: true
    } as never);
    vi.spyOn(prisma.suppression, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acct-1",
      status: "CONNECTED"
    } as never);

    const moveToDelayed = vi.fn().mockResolvedValue(undefined);
    const sendText = vi.fn();

    await expect(
      executeSelfHostedWaJob(
        {
          id: "job-1",
          data: {
            accountId: "acct-1",
            businessId: "b1",
            to: "+919876543210",
            type: "text",
            text: "Hi",
            idempotencyKey: "idem-1"
          },
          moveToDelayed
        },
        {
          redis: {
            set: vi.fn().mockResolvedValue(null),
            del: vi.fn().mockResolvedValue(1)
          },
          adapter: {
            sendText,
            sendImage: vi.fn(),
            sendVideo: vi.fn(),
            sendDocument: vi.fn()
          }
        }
      )
    ).rejects.toBeInstanceOf(DelayedError);

    expect(moveToDelayed).toHaveBeenCalledTimes(1);
    expect(sendText).not.toHaveBeenCalled();
  });

  it("2. blocks disconnected account and never retries AMBIGUOUS_TIMEOUT", async () => {
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({
      id: "b1",
      whatsappOptIn: true
    } as never);
    vi.spyOn(prisma.suppression, "findUnique").mockResolvedValue(null);
    const upsertSpy = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    const sendText = vi.fn();

    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValueOnce({
      id: "acct-1",
      status: "DISCONNECTED"
    } as never);

    await executeSelfHostedWaJob(
      {
        id: "job-disconn",
        data: {
          accountId: "acct-1",
          businessId: "b1",
          to: "+919876543210",
          type: "text",
          text: "Hi",
          idempotencyKey: "idem-disconn"
        },
        moveToDelayed: vi.fn()
      },
      {
        redis: { set: vi.fn().mockResolvedValue("OK"), del: vi.fn().mockResolvedValue(1) },
        adapter: { sendText, sendImage: vi.fn(), sendVideo: vi.fn(), sendDocument: vi.fn() }
      }
    );
    expect(sendText).not.toHaveBeenCalled();
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "FAILED" })
      })
    );

    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValueOnce({
      id: "acct-1",
      status: "CONNECTED"
    } as never);
    sendText.mockResolvedValueOnce({
      success: false,
      errorCode: "AMBIGUOUS_TIMEOUT",
      errorMessage: "Timed out waiting for ack"
    });

    await expect(
      executeSelfHostedWaJob(
        {
          id: "job-ambig",
          data: {
            accountId: "acct-1",
            businessId: "b1",
            to: "+919876543210",
            type: "text",
            text: "Hi",
            idempotencyKey: "idem-ambig"
          },
          moveToDelayed: vi.fn()
        },
        {
          redis: { set: vi.fn().mockResolvedValue("OK"), del: vi.fn().mockResolvedValue(1) },
          adapter: { sendText, sendImage: vi.fn(), sendVideo: vi.fn(), sendDocument: vi.fn() }
        }
      )
    ).resolves.toBeUndefined();
  });

  it("3. enforces campaign PAUSED and CANCELLED state inside worker", async () => {
    vi.spyOn(prisma.message, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.campaign, "findUnique").mockResolvedValueOnce({ status: "PAUSED" } as never);
    const moveToDelayed = vi.fn().mockResolvedValue(undefined);

    await expect(
      executeSelfHostedWaJob(
        {
          id: "job-paused",
          data: {
            accountId: "acct-1",
            businessId: "b1",
            to: "+919876543210",
            type: "text",
            text: "Hi",
            idempotencyKey: "idem-paused",
            campaignId: "camp-1",
            campaignLeadId: "lead-1"
          },
          moveToDelayed
        },
        {
          redis: { set: vi.fn().mockResolvedValue("OK"), del: vi.fn().mockResolvedValue(1) },
          adapter: {
            sendText: vi.fn(),
            sendImage: vi.fn(),
            sendVideo: vi.fn(),
            sendDocument: vi.fn()
          }
        }
      )
    ).rejects.toBeInstanceOf(DelayedError);

    vi.spyOn(prisma.campaign, "findUnique").mockResolvedValueOnce({ status: "CANCELLED" } as never);
    const upsertSpy = vi.spyOn(prisma.message, "upsert").mockResolvedValue({} as never);
    const leadUpdateSpy = vi.spyOn(prisma.campaignLead, "update").mockResolvedValue({} as never);

    await executeSelfHostedWaJob(
      {
        id: "job-cancel",
        data: {
          accountId: "acct-1",
          businessId: "b1",
          to: "+919876543210",
          type: "text",
          text: "Hi",
          idempotencyKey: "idem-cancel",
          campaignId: "camp-1",
          campaignLeadId: "lead-1"
        },
        moveToDelayed
      },
      {
        redis: { set: vi.fn().mockResolvedValue("OK"), del: vi.fn().mockResolvedValue(1) },
        adapter: {
          sendText: vi.fn(),
          sendImage: vi.fn(),
          sendVideo: vi.fn(),
          sendDocument: vi.fn()
        }
      }
    );

    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: "CANCELLED" }) })
    );
    expect(leadUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "CANCELLED" }) })
    );
  });

  it("4. supports CRM stage updates, assignment, notes, and follow-ups with audit history", async () => {
    vi.spyOn(prisma.business, "findUnique").mockResolvedValue({
      id: "biz-crm-1",
      pipelineStage: "NEW",
      assignedToId: null
    } as never);

    const activityCreate = vi.fn().mockResolvedValue({ id: "act-1" });
    const bizUpdate = vi.fn().mockResolvedValue({
      id: "biz-crm-1",
      pipelineStage: "QUALIFIED",
      assignedToId: "tm-1"
    });
    const followUpCreate = vi.fn().mockResolvedValue({
      id: "fu-1",
      title: "Call owner",
      status: "PENDING"
    });

    vi.spyOn(prisma, "$transaction").mockImplementation((async (
      fn: (tx: unknown) => Promise<unknown>
    ) =>
      fn({
        business: { update: bizUpdate },
        cRMActivity: { create: activityCreate },
        followUpTask: { create: followUpCreate }
      })) as never);
    vi.spyOn(prisma.cRMActivity, "create").mockResolvedValue({
      id: "note-1",
      type: "NOTE",
      summary: "Interested in redesign"
    } as never);

    const app = await buildApp();
    const unauth = await app.inject({
      method: "PATCH",
      url: "/api/v1/businesses/biz-crm-1/crm",
      payload: { pipelineStage: "QUALIFIED" }
    });
    expect(unauth.statusCode).toBe(401);

    const crmRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/businesses/biz-crm-1/crm",
      headers: createTestAuthHeader("USER"),
      payload: { pipelineStage: "QUALIFIED", assignedToId: "tm-1" }
    });
    expect(crmRes.statusCode).toBe(200);
    expect(activityCreate).toHaveBeenCalledTimes(2);

    const noteRes = await app.inject({
      method: "POST",
      url: "/api/v1/businesses/biz-crm-1/notes",
      headers: createTestAuthHeader("USER"),
      payload: { note: "Interested in redesign" }
    });
    expect(noteRes.statusCode).toBe(201);

    const fuRes = await app.inject({
      method: "POST",
      url: "/api/v1/businesses/biz-crm-1/follow-ups",
      headers: createTestAuthHeader("USER"),
      payload: { title: "Call owner", dueAt: "2026-12-10T10:00:00Z" }
    });
    expect(fuRes.statusCode).toBe(201);
    expect(followUpCreate).toHaveBeenCalledTimes(1);

    await app.close();
  });

  it("5. returns aggregated real DB stats from GET /api/v1/dashboard/summary", async () => {
    vi.spyOn(prisma.business, "count")
      .mockResolvedValueOnce(100)
      .mockResolvedValueOnce(90)
      .mockResolvedValueOnce(60);
    vi.spyOn(prisma.business, "aggregate").mockResolvedValue({
      _avg: { leadScore: 68, dataQualityScore: 84 }
    } as never);
    vi.spyOn(prisma.rawDiscoveryRecord, "count")
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(4);
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "b1", phone: "+919876543210" },
      { id: "b2", phone: "+919876543211" }
    ] as never);
    vi.spyOn(prisma.suppression, "findMany").mockResolvedValue([
      { value: "+919876543211" }
    ] as never);
    vi.spyOn(prisma.campaign, "count").mockResolvedValue(2);
    vi.spyOn(prisma.message, "count")
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(15)
      .mockResolvedValueOnce(1);
    vi.spyOn(prisma.business, "groupBy").mockResolvedValue([
      { pipelineStage: "NEW", _count: { id: 50 } },
      { pipelineStage: "WON", _count: { id: 10 } }
    ] as never);
    vi.spyOn(prisma.followUpTask, "count").mockResolvedValue(3);

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/dashboard/summary" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.businessStats.totalBusinesses).toBe(100);
    expect(body.businessStats.averageDataQualityScore).toBe(84);
    expect(body.whatsappStats.eligibleRecipients).toBe(1);
    expect(body.crmStats.wonLeads).toBe(10);
    expect(body.crmStats.conversionRate).toBe(10);
    await app.close();
  });
});
