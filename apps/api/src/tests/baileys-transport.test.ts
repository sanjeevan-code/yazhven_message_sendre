import EventEmitter from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DisconnectReason } from "@whiskeysockets/baileys";
import { prisma } from "@leadflow/database";
import { usePostgresBaileysAuthState } from "../services/messaging/whatsapp/baileys-auth-state.js";
import {
  BaileysLinkedTransport,
  type MakeWASocketFn
} from "../services/messaging/whatsapp/baileys-linked.transport.js";
import { decryptSecret } from "../services/crypto.service.js";

function createMockSocket() {
  const ev = new EventEmitter();
  const sock = {
    ev,
    user: { id: "919876543210:1@s.whatsapp.net", name: "Yazhven Test" },
    sendMessage: vi.fn().mockResolvedValue({ key: { id: "baileys-msg-1" } }),
    end: vi.fn()
  };
  return sock;
}

describe("BaileysLinkedTransport & Encrypted AuthState", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. encrypts Baileys creds and Signal keys in PostgreSQL", async () => {
    const updateSpy = vi
      .spyOn(prisma.selfHostedWhatsAppAccount, "update")
      .mockResolvedValue({} as never);

    const { state, saveCreds } = await usePostgresBaileysAuthState("acct-1", null);
    await saveCreds();

    expect(updateSpy).toHaveBeenCalledTimes(1);
    const cipherText = (updateSpy.mock.calls[0][0].data as { encryptedSessionData: string })
      .encryptedSessionData;
    expect(cipherText).not.toContain("noiseKey");

    const plain = decryptSecret(cipherText);
    const restored = await usePostgresBaileysAuthState("acct-1", plain);
    expect(restored.state.creds.registrationId).toBe(state.creds.registrationId);

    await restored.state.keys.set({
      session: { "919876543210@s.whatsapp.net": { dummy: true } as never }
    });
    const fetched = await restored.state.keys.get("session", ["919876543210@s.whatsapp.net"]);
    expect(fetched["919876543210@s.whatsapp.net"]).toBeDefined();
  });

  it("2. emits QR_PENDING on qr event and transitions to CONNECTED on open", async () => {
    const mockSock = createMockSocket();
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "update").mockResolvedValue({} as never);

    const transport = new BaileysLinkedTransport({
      socketFactory: (() => mockSock) as unknown as MakeWASocketFn
    });

    const initPromise = transport.initiateSession("acct-qr", null);
    setTimeout(() => {
      mockSock.ev.emit("connection.update", { qr: "2@mock-qr-payload" });
    }, 10);

    const res = await initPromise;
    expect(res.status).toBe("QR_PENDING");
    expect(res.qrCodeText).toBe("2@mock-qr-payload");

    // Simulate user scanning QR
    mockSock.ev.emit("connection.update", { connection: "open" });
    await new Promise((r) => setTimeout(r, 20));
    expect(prisma.selfHostedWhatsAppAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "CONNECTED",
          deviceJid: "919876543210:1@s.whatsapp.net"
        })
      })
    );
  });

  it("3. sends text, image, video, and PDF document via Baileys socket", async () => {
    const mockSock = createMockSocket();
    vi.spyOn(prisma.selfHostedWhatsAppAccount, "update").mockResolvedValue({} as never);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "leadflow-baileys-"));
    const imgPath = path.join(tmpDir, "poster.png");
    const vidPath = path.join(tmpDir, "demo.mp4");
    const pdfPath = path.join(tmpDir, "brochure.pdf");
    await fs.writeFile(imgPath, Buffer.from("png"));
    await fs.writeFile(vidPath, Buffer.from("mp4"));
    await fs.writeFile(pdfPath, Buffer.from("pdf"));

    const transport = new BaileysLinkedTransport({
      socketFactory: (() => mockSock) as unknown as MakeWASocketFn
    });

    const p = transport.initiateSession("acct-send", null);
    setTimeout(() => mockSock.ev.emit("connection.update", { connection: "open" }), 10);
    await p;

    const r1 = await transport.dispatch({
      accountId: "acct-send",
      sessionJson: "{}",
      to: "+919876543210",
      type: "text",
      text: "Hello"
    });
    const r2 = await transport.dispatch({
      accountId: "acct-send",
      sessionJson: "{}",
      to: "+919876543210",
      type: "image",
      filePath: imgPath,
      caption: "Poster"
    });
    const r3 = await transport.dispatch({
      accountId: "acct-send",
      sessionJson: "{}",
      to: "+919876543210",
      type: "video",
      filePath: vidPath,
      caption: "Video"
    });
    const r4 = await transport.dispatch({
      accountId: "acct-send",
      sessionJson: "{}",
      to: "+919876543210",
      type: "document",
      filePath: pdfPath,
      fileName: "brochure.pdf"
    });

    expect(r1.success && r2.success && r3.success && r4.success).toBe(true);
    expect(mockSock.sendMessage).toHaveBeenCalledTimes(4);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("4. flags AMBIGUOUS_TIMEOUT without auto-retry and marks UNLINKED on loggedOut", async () => {
    const mockSock = createMockSocket();
    mockSock.sendMessage.mockImplementation(() => new Promise(() => {})); // never resolves
    const updateSpy = vi
      .spyOn(prisma.selfHostedWhatsAppAccount, "update")
      .mockResolvedValue({} as never);

    const transport = new BaileysLinkedTransport({
      socketFactory: (() => mockSock) as unknown as MakeWASocketFn,
      sendTimeoutMs: 30
    });

    const p = transport.initiateSession("acct-timeout", null);
    setTimeout(() => mockSock.ev.emit("connection.update", { connection: "open" }), 10);
    await p;

    const res = await transport.dispatch({
      accountId: "acct-timeout",
      sessionJson: "{}",
      to: "+919876543210",
      type: "text",
      text: "Test"
    });
    expect(res.success).toBe(false);
    expect(res.ambiguous).toBe(true);
    expect(res.errorCode).toBe("AMBIGUOUS_TIMEOUT");

    mockSock.ev.emit("connection.update", {
      connection: "close",
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut } } }
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "UNLINKED", encryptedSessionData: null })
      })
    );
  });
});
