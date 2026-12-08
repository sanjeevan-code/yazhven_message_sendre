import fs from "node:fs/promises";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { env } from "../config/env.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";
import {
  aiAnalysisQueue,
  campaignSendQueue,
  discoveryQueue,
  enrichmentQueue,
  followupQueue,
  outreachDraftQueue,
  selfHostedWaQueue
} from "../lib/queue.js";

describe("Admin Delete All Database Data", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. returns record counts from GET /api/v1/admin/data-preview", async () => {
    vi.spyOn(prisma.business, "count").mockResolvedValueOnce(12).mockResolvedValueOnce(3);
    vi.spyOn(prisma.businessCategory, "count").mockResolvedValue(4);
    vi.spyOn(prisma.discoverySearch, "count").mockResolvedValue(2);
    vi.spyOn(prisma.discoveryJob, "count").mockResolvedValue(5);
    vi.spyOn(prisma.discoveryResult, "count").mockResolvedValue(12);
    vi.spyOn(prisma.rawDiscoveryRecord, "count").mockResolvedValue(15);
    vi.spyOn(prisma.campaign, "count").mockResolvedValue(1);
    vi.spyOn(prisma.campaignLead, "count").mockResolvedValue(3);
    vi.spyOn(prisma.message, "count").mockResolvedValue(6);
    vi.spyOn(prisma.messageTemplate, "count").mockResolvedValue(2);
    vi.spyOn(prisma.mediaAsset, "count").mockResolvedValue(1);
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "count").mockResolvedValue(1);
    vi.spyOn(prisma.whatsAppConnection, "count").mockResolvedValue(0);
    vi.spyOn(prisma.cRMActivity, "count").mockResolvedValue(4);
    vi.spyOn(prisma.suppression, "count").mockResolvedValue(1);
    vi.spyOn(prisma.outreachDraft, "count").mockResolvedValue(0);
    vi.spyOn(prisma.followUpTask, "count").mockResolvedValue(0);
    vi.spyOn(prisma.followUpSequence, "count").mockResolvedValue(0);
    vi.spyOn(prisma.webhookEvent, "count").mockResolvedValue(0);
    vi.spyOn(prisma.activityLog, "count").mockResolvedValue(0);
    vi.spyOn(prisma.aIGenerationLog, "count").mockResolvedValue(0);
    vi.spyOn(prisma.businessContact, "count").mockResolvedValue(0);
    vi.spyOn(prisma.leadSource, "count").mockResolvedValue(12);
    vi.spyOn(prisma.activityLog, "findMany").mockResolvedValue([]);

    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/data-preview",
      headers: createTestAuthHeader("ADMIN")
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.counts.businesses).toBe(12);
    expect(body.counts.consentRecords).toBe(4);
    expect(body.totalRecords).toBeGreaterThan(0);
    await app.close();
  });

  it("2. enforces administrator authorization and exact confirmation text", async () => {
    const app = await buildApp();

    const unauth = await app.inject({
      method: "POST",
      url: "/api/v1/admin/delete-all-data",
      payload: { confirmationText: "DELETE ALL DATA", createBackup: false }
    });
    expect(unauth.statusCode).toBe(401);

    const prevToken = env.ADMIN_ACTION_TOKEN;
    env.ADMIN_ACTION_TOKEN = "secret-admin-token";
    try {
      const badToken = await app.inject({
        method: "POST",
        url: "/api/v1/admin/delete-all-data",
        headers: { ...createTestAuthHeader("ADMIN"), "x-admin-token": "wrong" },
        payload: { confirmationText: "DELETE ALL DATA", createBackup: false }
      });
      expect(badToken.statusCode).toBe(403);

      const badConfirm = await app.inject({
        method: "POST",
        url: "/api/v1/admin/delete-all-data",
        headers: { ...createTestAuthHeader("ADMIN"), "x-admin-token": "secret-admin-token" },
        payload: { confirmationText: "delete", createBackup: false }
      });
      expect(badConfirm.statusCode).toBe(400);
    } finally {
      env.ADMIN_ACTION_TOKEN = prevToken;
    }

    await app.close();
  });

  it("3. aborts deletion if pre-deletion backup fails", async () => {
    vi.spyOn(fs, "mkdir").mockRejectedValueOnce(new Error("Disk full"));
    const txSpy = vi.spyOn(prisma, "$transaction");

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/admin/delete-all-data",
      headers: createTestAuthHeader("ADMIN"),
      payload: { confirmationText: "DELETE ALL DATA", createBackup: true }
    });

    expect(res.statusCode).toBe(500);
    expect(txSpy).not.toHaveBeenCalled();
    await app.close();
  });

  it("4. creates backup, deletes all records in FK-safe transaction, and clears BullMQ queues", async () => {
    vi.spyOn(fs, "mkdir").mockResolvedValue(undefined);
    vi.spyOn(fs, "writeFile").mockResolvedValue(undefined);
    vi.spyOn(fs, "stat").mockResolvedValue({ size: 2048 } as never);

    for (const model of [
      prisma.businessCategory,
      prisma.business,
      prisma.businessContact,
      prisma.leadSource,
      prisma.discoverySearch,
      prisma.discoveryJob,
      prisma.discoveryResult,
      prisma.rawDiscoveryRecord,
      prisma.messageTemplate,
      prisma.campaign,
      prisma.campaignLead,
      prisma.message,
      prisma.followUpSequence,
      prisma.followUpTask,
      prisma.mediaAsset,
      prisma.cRMActivity,
      prisma.suppression,
      prisma.webhookEvent,
      prisma.activityLog,
      prisma.outreachDraft,
      prisma.aIGenerationLog
    ]) {
      vi.spyOn(model, "findMany").mockResolvedValue([]);
    }

    const deleteOrder: string[] = [];
    const makeTxModel = (name: string, count = 1) => ({
      deleteMany: vi.fn().mockImplementation(async () => {
        deleteOrder.push(name);
        return { count };
      })
    });

    vi.spyOn(prisma, "$transaction").mockImplementation((async (
      fn: (client: unknown) => Promise<unknown>
    ) => {
      const tx = {
        aIGenerationLog: makeTxModel("aIGenerationLog"),
        activityLog: makeTxModel("activityLog"),
        webhookEvent: makeTxModel("webhookEvent"),
        cRMActivity: makeTxModel("cRMActivity"),
        outreachDraft: makeTxModel("outreachDraft"),
        followUpTask: makeTxModel("followUpTask"),
        followUpSequence: makeTxModel("followUpSequence"),
        message: makeTxModel("message"),
        campaignLead: makeTxModel("campaignLead"),
        campaign: makeTxModel("campaign"),
        messageTemplate: makeTxModel("messageTemplate"),
        mediaAsset: makeTxModel("mediaAsset"),
        discoveryResult: makeTxModel("discoveryResult"),
        discoveryJob: makeTxModel("discoveryJob"),
        rawDiscoveryRecord: makeTxModel("rawDiscoveryRecord"),
        discoverySearch: makeTxModel("discoverySearch"),
        leadSource: makeTxModel("leadSource"),
        businessContact: makeTxModel("businessContact"),
        business: makeTxModel("business", 5),
        businessCategory: makeTxModel("businessCategory", 2),
        suppression: makeTxModel("suppression"),
        selfHostedWhatsAppAccount: makeTxModel("selfHostedWhatsAppAccount"),
        whatsAppConnection: makeTxModel("whatsAppConnection")
      };
      return fn(tx);
    }) as never);

    for (const q of [
      discoveryQueue,
      enrichmentQueue,
      aiAnalysisQueue,
      outreachDraftQueue,
      followupQueue,
      campaignSendQueue,
      selfHostedWaQueue
    ]) {
      vi.spyOn(q, "drain").mockResolvedValue(undefined);
      vi.spyOn(q, "clean").mockResolvedValue([]);
    }

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/admin/delete-all-data",
      headers: createTestAuthHeader("ADMIN"),
      payload: { confirmationText: "DELETE ALL DATA", createBackup: true }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.deleted).toBe(true);
    expect(body.backup.sizeBytes).toBe(2048);
    expect(body.deletedCounts.businesses).toBe(5);
    expect(deleteOrder.indexOf("campaignLead")).toBeLessThan(deleteOrder.indexOf("campaign"));
    expect(deleteOrder.indexOf("business")).toBeLessThan(deleteOrder.indexOf("businessCategory"));
    expect(discoveryQueue.drain).toHaveBeenCalled();
    expect(selfHostedWaQueue.drain).toHaveBeenCalled();
    await app.close();
  });
});
