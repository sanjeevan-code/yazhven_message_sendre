import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { prisma } from "@leadflow/database";
import { env } from "../config/env.js";
import { buildApp } from "../app.js";
import { signAuthToken } from "../services/auth.service.js";
import { LocalMediaStorage } from "../services/storage/local-storage.service.js";

describe("Media existence checks & upload verification", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "leadflow-upload-verify-"));
  const token = signAuthToken({
    id: "admin-1",
    email: "admin@leadflow.local",
    name: "Admin",
    role: "ADMIN"
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    env.UPLOAD_DIR = tmpDir;
  });

  it("returns fileExists=true when file exists and fileExists=false when missing on GET /api/v1/media", async () => {
    fs.writeFileSync(path.join(tmpDir, "present.jpg"), Buffer.from("img"));
    vi.spyOn(prisma.mediaAsset, "findMany").mockResolvedValue([
      { id: "m1", title: "Present", storageKey: "present.jpg", type: "IMAGE", isActive: true },
      { id: "m2", title: "Missing", storageKey: "missing.jpg", type: "IMAGE", isActive: true }
    ] as never);

    const app = await buildApp();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/media",
        headers: { authorization: `Bearer ${token}` }
      });
      expect(res.statusCode).toBe(200);
      const { assets } = res.json();
      expect(assets[0].fileExists).toBe(true);
      expect(assets[1].fileExists).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("blocks POST /api/v1/campaigns when template media file is missing on disk", async () => {
    vi.spyOn(prisma.business, "findMany").mockResolvedValue([
      { id: "biz-1", name: "Test Biz", category: "Cafe", phone: "+919876543210" }
    ] as never);
    vi.spyOn(prisma.messageTemplate, "findUnique").mockResolvedValue({
      id: "tpl-1",
      mediaAsset: { storageKey: "missing-on-disk.jpg" }
    } as never);

    const app = await buildApp();
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/campaigns",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          name: "Cafe - missing media",
          channel: "WHATSAPP",
          templateId: "tpl-1",
          templateBody: "Hello {{business_name}}",
          businessIds: ["biz-1"],
          consentConfirmed: true
        }
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toContain("missing on disk");
    } finally {
      await app.close();
    }
  });

  it("verifies uploaded file is written to disk in LocalMediaStorage.saveFile", async () => {
    const storage = new LocalMediaStorage(tmpDir);
    // Minimal valid JPEG header (FF D8 FF)
    const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const saved = await storage.saveFile({
      buffer: jpegBuf,
      mimeType: "image/jpeg",
      originalFileName: "photo.jpg"
    });
    const writtenPath = path.join(tmpDir, saved.storageKey);
    expect(fs.existsSync(writtenPath)).toBe(true);
    expect(fs.statSync(writtenPath).size).toBe(jpegBuf.length);
  });
});
