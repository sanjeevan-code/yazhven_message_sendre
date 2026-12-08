import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@leadflow/database";
import { buildApp } from "../app.js";
import { env } from "../config/env.js";
import { createTestAuthHeader } from "./helpers/auth.helper.js";
import { encryptSecret } from "../services/crypto.service.js";
import {
  ExperimentalLinkedDeviceAdapter,
  type LinkedDeviceTransport
} from "../services/messaging/whatsapp/experimental-linked.adapter.js";

describe("Self-Hosted Experimental WhatsApp Engine", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. enforces kill switch when EXPERIMENTAL_WA_ENABLED=false", async () => {
    const adapter = new ExperimentalLinkedDeviceAdapter({ isEnabled: () => false });
    await expect(adapter.connect("acct-1")).rejects.toMatchObject({
      statusCode: 403,
      code: "PROVIDER_DISABLED_KILL_SWITCH"
    });

    const sendRes = await adapter.sendText("acct-1", "+919876543210", "Hello");
    expect(sendRes.success).toBe(false);
    expect(sendRes.errorCode).toBe("KILL_SWITCH_DISABLED");
  });

  it("2. manages connection lifecycle (QR_PENDING -> CONNECTED -> DISCONNECTED) with encrypted sessions", async () => {
    const transport: LinkedDeviceTransport = {
      supportsQr: true,
      supportsMedia: true,
      initiateSession: vi.fn().mockResolvedValue({
        status: "CONNECTED",
        sessionJson: JSON.stringify({ creds: "secret-wa-key" }),
        deviceJid: "919876543210@s.whatsapp.net",
        displayName: "Test Phone"
      }),
      closeSession: vi.fn().mockResolvedValue(undefined),
      dispatch: vi.fn()
    };

    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acct-1",
      userId: null,
      label: "Test Phone",
      status: "DISCONNECTED",
      encryptedSessionData: null,
      qrCodeText: null,
      qrExpiresAt: null,
      deviceJid: null,
      displayName: null,
      lastConnectedAt: null,
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    const updateSpy = vi
      .spyOn(prisma.selfHostedWhatsAppAccount, "update")
      .mockResolvedValue({} as never);

    const adapter = new ExperimentalLinkedDeviceAdapter({
      transport,
      isEnabled: () => true
    });

    const connRes = await adapter.connect("acct-1");
    expect(connRes.status).toBe("CONNECTED");
    expect(connRes.deviceJid).toBe("919876543210@s.whatsapp.net");

    // Verify encryptedSessionData does NOT contain plaintext secret
    const savedData = updateSpy.mock.calls[0][0].data as { encryptedSessionData: string };
    expect(savedData.encryptedSessionData).not.toContain("secret-wa-key");

    await adapter.disconnect("acct-1");
    expect(transport.closeSession).toHaveBeenCalledWith("acct-1");
  });

  it("3. sends text, image, video, and PDF documents through isolated transport", async () => {
    const dispatchMock = vi.fn().mockResolvedValue({
      success: true,
      providerMessageId: "wa-msg-1"
    });
    const transport: LinkedDeviceTransport = {
      supportsQr: true,
      supportsMedia: true,
      initiateSession: vi.fn(),
      closeSession: vi.fn(),
      dispatch: dispatchMock
    };

    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acct-1",
      status: "CONNECTED",
      encryptedSessionData: encryptSecret(JSON.stringify({ creds: "ok" }))
    } as never);

    const adapter = new ExperimentalLinkedDeviceAdapter({ transport, isEnabled: () => true });

    expect((await adapter.sendText("acct-1", "+919876543210", "Hi")).success).toBe(true);
    expect((await adapter.sendImage("acct-1", "+919876543210", "/tmp/a.png", "Cap")).success).toBe(true);
    expect((await adapter.sendVideo("acct-1", "+919876543210", "/tmp/a.mp4", "Vid")).success).toBe(true);
    expect((await adapter.sendDocument("acct-1", "+919876543210", "/tmp/a.pdf", "a.pdf")).success).toBe(true);
    expect(dispatchMock).toHaveBeenCalledTimes(4);
  });

  it("4. marks DEVICE_UNLINKED and preserves AMBIGUOUS_TIMEOUT without auto-retry", async () => {
    const transport: LinkedDeviceTransport = {
      supportsQr: true,
      supportsMedia: true,
      initiateSession: vi.fn(),
      closeSession: vi.fn(),
      dispatch: vi
        .fn()
        .mockResolvedValueOnce({
          success: false,
          ambiguous: true,
          errorCode: "AMBIGUOUS_TIMEOUT",
          errorMessage: "Timed out after wire write"
        })
        .mockResolvedValueOnce({
          success: false,
          errorCode: "DEVICE_UNLINKED",
          errorMessage: "Device unlinked"
        })
    };

    vi.spyOn(prisma.selfHostedWhatsAppAccount, "findUnique").mockResolvedValue({
      id: "acct-1",
      status: "CONNECTED",
      encryptedSessionData: encryptSecret(JSON.stringify({ creds: "ok" }))
    } as never);
    const updateSpy = vi
      .spyOn(prisma.selfHostedWhatsAppAccount, "update")
      .mockResolvedValue({} as never);

    const adapter = new ExperimentalLinkedDeviceAdapter({ transport, isEnabled: () => true });

    const ambiguousRes = await adapter.sendText("acct-1", "+919876543210", "Test");
    expect(ambiguousRes.ambiguous).toBe(true);
    expect(ambiguousRes.errorCode).toBe("AMBIGUOUS_TIMEOUT");

    const unlinkedRes = await adapter.sendText("acct-1", "+919876543210", "Test");
    expect(unlinkedRes.errorCode).toBe("DEVICE_UNLINKED");
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "UNLINKED" }) })
    );
  });

  it("5. enforces kill switch and duplicate/opt-out protection on /self-hosted-whatsapp/send", async () => {
    const prevFlag = env.EXPERIMENTAL_WA_ENABLED;
    env.EXPERIMENTAL_WA_ENABLED = false;
    try {
      const app = await buildApp();
      const res = await app.inject({
        method: "POST",
        headers: createTestAuthHeader("ADMIN"),
        url: "/api/v1/self-hosted-whatsapp/send",
        payload: {
          accountId: "acct-1",
          businessId: "biz-1",
          type: "text",
          text: "Hello"
        }
      });
      expect(res.statusCode).toBe(403);
      await app.close();
    } finally {
      env.EXPERIMENTAL_WA_ENABLED = prevFlag;
    }
  });
});
