import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { decryptSecret, encryptSecret } from "../services/crypto.service.js";
import { LocalMediaStorage } from "../services/storage/local-storage.service.js";
import { MetaCloudWhatsAppProvider } from "../services/messaging/whatsapp/meta-cloud.provider.js";
import { renderTemplate } from "../utils/template.js";

describe("WhatsApp Media Campaign Manager", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. encrypts and decrypts WhatsApp access tokens at rest (AES-256-GCM)", () => {
    const rawToken = "EAAGm0PX4ZCpsBA_test_secret_token";
    const encrypted = encryptSecret(rawToken);
    expect(encrypted).not.toContain(rawToken);
    expect(decryptSecret(encrypted)).toBe(rawToken);
  });

  it("2. saves and deletes valid media files and rejects unsupported types", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "leadflow-media-"));
    const storage = new LocalMediaStorage(tmpDir);

    const saved = await storage.saveFile({
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      originalFileName: "poster.png",
      mimeType: "image/png"
    });
    expect(saved.url).toMatch(/^\/uploads\/.+\.png$/);

    await storage.deleteFile(saved.storageKey);

    await expect(
      storage.saveFile({
        buffer: Buffer.from("bad"),
        originalFileName: "script.exe",
        mimeType: "application/x-msdownload"
      })
    ).rejects.toMatchObject({ statusCode: 400, code: "UNSUPPORTED_MEDIA_TYPE" });

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("3. formats Meta WhatsApp Cloud API payloads for image, video, PDF, and text", () => {
    const provider = new MetaCloudWhatsAppProvider({
      phoneNumberId: "1234567890",
      accessToken: "test-token"
    });

    const imgPayload = provider.buildPayload({
      phone: "+919876543210",
      message: "Hello",
      mediaUrl: "https://example.com/poster.png",
      mediaType: "IMAGE",
      mediaCaption: "Poster Caption"
    });
    expect(imgPayload.type).toBe("image");
    expect((imgPayload.image as { caption: string }).caption).toBe("Poster Caption");

    const vidPayload = provider.buildPayload({
      phone: "+919876543210",
      message: "Video intro",
      mediaUrl: "https://example.com/demo.mp4",
      mediaType: "VIDEO"
    });
    expect(vidPayload.type).toBe("video");

    const pdfPayload = provider.buildPayload({
      phone: "+919876543210",
      message: "Brochure",
      mediaUrl: "https://example.com/brochure.pdf",
      mediaType: "DOCUMENT",
      fileName: "brochure.pdf"
    });
    expect(pdfPayload.type).toBe("document");
    expect((pdfPayload.document as { filename: string }).filename).toBe("brochure.pdf");
  });

  it("4. replaces all 7 dynamic business variables cleanly", () => {
    const rendered = renderTemplate(
      "Hi {{name}} ({{business_name}}) in {{city}}, {{state}} - {{category}} | {{website}} | {{services}}",
      {
        name: "Sri Sai Motors",
        business_name: "Sri Sai Motors",
        category: "Automotive",
        city: "Hosur",
        state: "Tamil Nadu",
        website: "No website",
        services: "Website & SEO"
      }
    );
    expect(rendered.missingVariables).toHaveLength(0);
    expect(rendered.rendered).toContain("Sri Sai Motors");
    expect(rendered.rendered).toContain("Hosur, Tamil Nadu");
    expect(rendered.rendered).toContain("Website & SEO");
  });

  it("5. verifies Meta webhook challenge and rejects invalid verify tokens", async () => {
    vi.spyOn(prisma.whatsAppConnection, "findFirst").mockResolvedValue({
      id: "conn-1",
      phoneNumberId: "123456",
      wabaId: "654321",
      encryptedAccessToken: "enc",
      webhookVerifyToken: "my_verify_secret",
      displayPhoneNumber: null,
      status: "CONNECTED",
      lastVerifiedAt: null,
      createdAt: new Date(),
      updatedAt: new Date()
    });

    const app = await buildApp();
    const okRes = await app.inject({
      method: "GET",
      url: "/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=my_verify_secret&hub.challenge=CHALLENGE_123"
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.body).toBe("CHALLENGE_123");

    const badRes = await app.inject({
      method: "GET",
      url: "/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CHALLENGE_123"
    });
    expect(badRes.statusCode).toBe(403);
    await app.close();
  });

  it("6. processes delivery status webhooks and opt-out replies into Suppression", async () => {
    vi.spyOn(prisma.webhookEvent, "create").mockResolvedValue({} as never);
    vi.spyOn(prisma.message, "findFirst").mockResolvedValue({
      id: "msg-1",
      campaignLeadId: "cl-1"
    } as never);
    const msgUpdate = vi.spyOn(prisma.message, "update").mockResolvedValue({} as never);
    const clUpdate = vi
      .spyOn(prisma.campaignLead, "update")
      .mockResolvedValue({ id: "cl-1", campaignId: "camp-1" } as never);
    const campUpdate = vi.spyOn(prisma.campaign, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.business, "findFirst").mockResolvedValue(null);
    const suppUpsert = vi.spyOn(prisma.suppression, "upsert").mockResolvedValue({} as never);

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/whatsapp/webhook",
      payload: {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [{ id: "wamid.123", status: "delivered" }],
                  messages: [{ from: "919876543210", text: { body: "STOP messaging me" } }]
                }
              }
            ]
          }
        ]
      }
    });

    expect(res.statusCode).toBe(200);
    expect(msgUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "DELIVERED" }) })
    );
    expect(clUpdate).toHaveBeenCalled();
    expect(campUpdate).toHaveBeenCalled();
    expect(suppUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { channel_value: { channel: "WHATSAPP", value: "+919876543210" } }
      })
    );
    await app.close();
  });
});
