import fs from "node:fs/promises";
import path from "node:path";
import makeWASocket, {
  DisconnectReason,
  type AnyMessageContent,
  type WASocket
} from "@whiskeysockets/baileys";
import pino from "pino";
import { prisma } from "@leadflow/database";
import { usePostgresBaileysAuthState } from "./baileys-auth-state.js";
import type { LinkedDeviceTransport } from "./experimental-linked.adapter.js";
import type { SelfHostedConnectionState, SelfHostedSendResult } from "./self-hosted.interface.js";
import { toWhatsAppJid } from "../../../utils/phone.js";

const silentLogger = pino({ level: "silent" });

export type MakeWASocketFn = typeof makeWASocket;

export class BaileysLinkedTransport implements LinkedDeviceTransport {
  public readonly supportsQr = true;
  public readonly supportsMedia = true;
  private readonly sockets = new Map<string, WASocket>();
  private readonly socketFactory: MakeWASocketFn;
  private readonly sendTimeoutMs: number;

  constructor(options?: { socketFactory?: MakeWASocketFn; sendTimeoutMs?: number }) {
    this.socketFactory = options?.socketFactory ?? makeWASocket;
    this.sendTimeoutMs = options?.sendTimeoutMs ?? 30000;
  }

  public async initiateSession(
    accountId: string,
    existingSessionJson: string | null
  ): Promise<{
    status: SelfHostedConnectionState;
    qrCodeText?: string;
    sessionJson?: string;
    deviceJid?: string;
    displayName?: string;
  }> {
    await this.closeSession(accountId);

    const { state, saveCreds, exportSessionJson } = await usePostgresBaileysAuthState(
      accountId,
      existingSessionJson
    );

    const sock = this.socketFactory({
      auth: state,
      logger: silentLogger,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      browser: ["LeadFlow", "Chrome", "120.0.0"]
    });

    this.sockets.set(accountId, sock);

    sock.ev.on("creds.update", () => {
      saveCreds().catch(() => {});
    });

    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ status: "DISCONNECTED" });
        }
      }, 25000);

      sock.ev.on("messages.update", async (updates) => {
        for (const u of updates) {
          const msgId = u.key?.id;
          const rawStatus = u.update?.status;
          if (!msgId || typeof rawStatus !== "number") continue;
          // Baileys WAMessageStatus: 3 = DELIVERY_ACK, 4 = READ, 5 = PLAYED
          const nextStatus = rawStatus >= 4 ? "READ" : rawStatus === 3 ? "DELIVERED" : null;
          if (!nextStatus) continue;
          await this.applyReceiptStatus(msgId, nextStatus).catch(() => {});
        }
      });

      sock.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          await prisma.selfHostedWhatsAppAccount
            .update({
              where: { id: accountId },
              data: {
                status: "QR_PENDING",
                qrCodeText: qr,
                qrExpiresAt: new Date(Date.now() + 2 * 60 * 1000)
              }
            })
            .catch(() => {});

          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({
              status: "QR_PENDING",
              qrCodeText: qr
            });
          }
        }

        if (connection === "open") {
          await saveCreds().catch(() => {});
          const deviceJid = sock.user?.id ?? undefined;
          const displayName = sock.user?.name ?? undefined;

          await prisma.selfHostedWhatsAppAccount
            .update({
              where: { id: accountId },
              data: {
                status: "CONNECTED",
                qrCodeText: null,
                qrExpiresAt: null,
                deviceJid: deviceJid ?? null,
                displayName: displayName ?? null,
                lastConnectedAt: new Date(),
                lastError: null
              }
            })
            .catch(() => {});

          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({
              status: "CONNECTED",
              sessionJson: exportSessionJson(),
              deviceJid,
              displayName
            });
          }
        }

        if (connection === "close") {
          const statusCode = (
            lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
          )?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          const shouldRestart =
            statusCode === DisconnectReason.restartRequired ||
            (!isLoggedOut && Boolean(state.creds.me?.id));

          this.sockets.delete(accountId);

          if (isLoggedOut) {
            await prisma.selfHostedWhatsAppAccount
              .update({
                where: { id: accountId },
                data: {
                  status: "UNLINKED",
                  encryptedSessionData: null,
                  qrCodeText: null,
                  lastError: "Device unlinked from WhatsApp"
                }
              })
              .catch(() => {});
          } else if (shouldRestart) {
            await saveCreds().catch(() => {});
            // WhatsApp closes with 515 (restartRequired) right after QR scan; reconnect with saved creds
            this.initiateSession(accountId, exportSessionJson()).catch(() => {});
          }

          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ status: isLoggedOut ? "UNLINKED" : "DISCONNECTED" });
          }
        }
      });
    });
  }

  public async closeSession(accountId: string): Promise<void> {
    const existing = this.sockets.get(accountId);
    if (existing) {
      try {
        existing.end(undefined);
      } catch {
        // Ignore socket close errors
      }
      this.sockets.delete(accountId);
    }
  }

  private toJid(phone: string): string {
    return toWhatsAppJid(phone);
  }

  public async dispatch(params: {
    accountId: string;
    sessionJson: string;
    to: string;
    type: "text" | "image" | "video" | "document";
    text?: string;
    filePath?: string;
    fileName?: string;
    caption?: string;
  }): Promise<SelfHostedSendResult> {
    return this.withAccountSession(params.accountId, () => this.dispatchInternal(params));
  }

  private accountQueues = new Map<string, Promise<unknown>>();

  private withAccountSession<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.accountQueues.get(accountId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.accountQueues.set(accountId, next);
    next.finally(() => {
      if (this.accountQueues.get(accountId) === next) {
        this.accountQueues.delete(accountId);
      }
    });
    return next;
  }

  private async dispatchInternal(params: {
    accountId: string;
    sessionJson: string;
    to: string;
    type: "text" | "image" | "video" | "document";
    text?: string;
    filePath?: string;
    fileName?: string;
    caption?: string;
  }): Promise<SelfHostedSendResult> {
    const jid = this.toJid(params.to);
    if (!jid || !/^\d{7,15}@s\.whatsapp\.net$/.test(jid)) {
      return {
        success: false,
        errorCode: "INVALID_RECIPIENT",
        errorMessage: "Recipient phone number is invalid"
      };
    }
    let sock = this.sockets.get(params.accountId);
    if (!sock) {
      const init = await this.initiateSession(params.accountId, params.sessionJson);
      if (init.status !== "CONNECTED") {
        return {
          success: false,
          errorCode: init.status === "UNLINKED" ? "DEVICE_UNLINKED" : "NOT_CONNECTED",
          errorMessage: `Account is ${init.status}`
        };
      }
      sock = this.sockets.get(params.accountId);
    }

    if (!sock) {
      return {
        success: false,
        errorCode: "NOT_CONNECTED",
        errorMessage: "No active WhatsApp socket"
      };
    }

    if (typeof (sock as unknown as { onWhatsApp?: (j: string) => Promise<Array<{ exists?: boolean }>> }).onWhatsApp === "function") {
      try {
        const check = await (sock as unknown as { onWhatsApp: (j: string) => Promise<Array<{ exists?: boolean }>> }).onWhatsApp(jid);
        if (!check || check.length === 0 || check[0]?.exists === false) {
          return {
            success: false,
            skipped: true,
            errorCode: "NOT_ON_WHATSAPP",
            errorMessage: "Recipient phone number is not registered on WhatsApp"
          };
        }
      } catch {
        // If onWhatsApp lookup fails transiently, proceed to sendMessage
      }
    }

    let content: AnyMessageContent;
    if (params.type === "text") {
      content = { text: params.text ?? "" };
    } else {
      if (!params.filePath) {
        return {
          success: false,
          errorCode: "SEND_FAILED",
          errorMessage: "Media file path missing"
        };
      }
      let buffer: Buffer;
      try {
        const stat = await fs.stat(params.filePath);
        if (stat.size > 16 * 1024 * 1024) {
          return {
            success: false,
            errorCode: "MEDIA_TOO_LARGE",
            errorMessage: "Media file exceeds 16 MB WhatsApp limit"
          };
        }
        buffer = await fs.readFile(params.filePath);
      } catch {
        return {
          success: false,
          errorCode: "MEDIA_UNAVAILABLE",
          errorMessage: "Media file unavailable"
        };
      }
      const ext = path.extname(params.filePath).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".mp4": "video/mp4",
        ".pdf": "application/pdf"
      };
      const mimetype = mimeMap[ext];
      if (!mimetype) {
        return {
          success: false,
          errorCode: "UNSUPPORTED_MEDIA",
          errorMessage: `Unsupported media extension: ${ext}`
        };
      }

      if (params.type === "image") {
        content = { image: buffer, mimetype, caption: params.caption ?? params.text };
      } else if (params.type === "video") {
        content = { video: buffer, mimetype, caption: params.caption ?? params.text };
      } else {
        content = {
          document: buffer,
          fileName: params.fileName ?? path.basename(params.filePath),
          mimetype,
          caption: params.caption ?? params.text
        };
      }
    }

    try {
      const sent = await Promise.race([
        sock.sendMessage(jid, content),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("AMBIGUOUS_SEND_TIMEOUT")), this.sendTimeoutMs)
        )
      ]);

      return {
        success: true,
        providerMessageId: sent?.key?.id ?? undefined
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Send failed";
      if (msg === "AMBIGUOUS_SEND_TIMEOUT") {
        // Never auto-retry after wire write timeout
        return {
          success: false,
          ambiguous: true,
          errorCode: "AMBIGUOUS_TIMEOUT",
          errorMessage:
            "Send timed out after dispatch; delivery status is ambiguous and will not be auto-retried."
        };
      }
      return {
        success: false,
        errorCode: "TRANSIENT_FAILURE",
        errorMessage: msg
      };
    }
  }

  public async applyReceiptStatus(
    providerMessageId: string,
    nextStatus: "DELIVERED" | "READ"
  ): Promise<{ updated: boolean; status?: string }> {
    const existing = await prisma.message.findFirst({
      where: { providerMessageId },
      select: { id: true, status: true }
    });
    if (!existing) return { updated: false };

    // Never downgrade: READ > DELIVERED > SENT
    if (existing.status === "READ") return { updated: false, status: "READ" };
    if (existing.status === "DELIVERED" && nextStatus === "DELIVERED") {
      return { updated: false, status: "DELIVERED" };
    }

    await prisma.message.update({
      where: { id: existing.id },
      data: {
        status: nextStatus
      }
    });
    return { updated: true, status: nextStatus };
  }
}
