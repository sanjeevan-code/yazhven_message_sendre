import { prisma } from "@leadflow/database";
import { env } from "../../../config/env.js";
import { AppError } from "../../../lib/error-handler.js";
import { decryptSecret, encryptSecret } from "../../crypto.service.js";
import { BaileysLinkedTransport } from "./baileys-linked.transport.js";
import type {
  SelfHostedConnectionInfo,
  SelfHostedConnectionState,
  SelfHostedConnectResult,
  SelfHostedSendResult,
  SelfHostedWhatsAppProvider
} from "./self-hosted.interface.js";

export interface LinkedDeviceTransport {
  readonly supportsQr: boolean;
  readonly supportsMedia: boolean;
  initiateSession(accountId: string, existingSessionJson: string | null): Promise<{
    status: SelfHostedConnectionState;
    qrCodeText?: string;
    sessionJson?: string;
    deviceJid?: string;
    displayName?: string;
  }>;
  closeSession(accountId: string): Promise<void>;
  dispatch(params: {
    accountId: string;
    sessionJson: string;
    to: string;
    type: "text" | "image" | "video" | "document";
    text?: string;
    filePath?: string;
    fileName?: string;
    caption?: string;
  }): Promise<SelfHostedSendResult>;
}

export class ExperimentalLinkedDeviceAdapter implements SelfHostedWhatsAppProvider {
  private readonly transport: LinkedDeviceTransport;
  private readonly isEnabled: () => boolean;

  constructor(options?: {
    transport?: LinkedDeviceTransport;
    isEnabled?: () => boolean;
  }) {
    this.transport = options?.transport ?? new BaileysLinkedTransport();
    this.isEnabled = options?.isEnabled ?? (() => env.EXPERIMENTAL_WA_ENABLED);
  }

  private assertKillSwitch(): void {
    if (!this.isEnabled()) {
      throw new AppError(
        "Experimental self-hosted WhatsApp provider is disabled by kill switch (EXPERIMENTAL_WA_ENABLED=false).",
        403,
        "PROVIDER_DISABLED_KILL_SWITCH"
      );
    }
  }

  public async connect(accountId: string): Promise<SelfHostedConnectResult> {
    this.assertKillSwitch();

    const account = await prisma.selfHostedWhatsAppAccount.findUnique({
      where: { id: accountId }
    });
    if (!account) {
      throw new AppError("Self-hosted WhatsApp account not found", 404, "NOT_FOUND");
    }

    const existingSession = account.encryptedSessionData
      ? decryptSecret(account.encryptedSessionData)
      : null;

    const init = await this.transport.initiateSession(accountId, existingSession);
    const qrExpiresAt =
      init.status === "QR_PENDING" ? new Date(Date.now() + 2 * 60 * 1000) : null;

    await prisma.selfHostedWhatsAppAccount.update({
      where: { id: accountId },
      data: {
        status: init.status,
        qrCodeText: init.qrCodeText ?? null,
        qrExpiresAt,
        deviceJid: init.deviceJid ?? account.deviceJid,
        displayName: init.displayName ?? account.displayName,
        encryptedSessionData: init.sessionJson
          ? encryptSecret(init.sessionJson)
          : account.encryptedSessionData,
        lastConnectedAt: init.status === "CONNECTED" ? new Date() : account.lastConnectedAt,
        lastError: null
      }
    });

    return {
      status: init.status,
      qrCodeText: init.qrCodeText,
      qrExpiresAt: qrExpiresAt?.toISOString(),
      deviceJid: init.deviceJid,
      displayName: init.displayName
    };
  }

  public async disconnect(accountId: string): Promise<void> {
    await this.transport.closeSession(accountId);
    await prisma.selfHostedWhatsAppAccount.update({
      where: { id: accountId },
      data: {
        status: "DISCONNECTED",
        qrCodeText: null,
        qrExpiresAt: null,
        encryptedSessionData: null
      }
    });
  }

  public async getConnectionStatus(accountId: string): Promise<SelfHostedConnectionState> {
    if (!this.isEnabled()) return "DISABLED";
    const account = await prisma.selfHostedWhatsAppAccount.findUnique({
      where: { id: accountId },
      select: { status: true }
    });
    return account?.status ?? "DISCONNECTED";
  }

  public async getConnectionInfo(accountId: string): Promise<SelfHostedConnectionInfo> {
    const account = await prisma.selfHostedWhatsAppAccount.findUnique({
      where: { id: accountId }
    });
    if (!account) {
      throw new AppError("Self-hosted WhatsApp account not found", 404, "NOT_FOUND");
    }

    return {
      accountId: account.id,
      status: this.isEnabled() ? account.status : "DISABLED",
      deviceJid: account.deviceJid,
      displayName: account.displayName,
      lastConnectedAt: account.lastConnectedAt?.toISOString() ?? null,
      experimentalWarning:
        "EXPERIMENTAL: Unofficial linked-device protocol may violate WhatsApp ToS and risk account restrictions."
    };
  }

  private async dispatchWithAccount(params: {
    accountId: string;
    to: string;
    type: "text" | "image" | "video" | "document";
    text?: string;
    filePath?: string;
    fileName?: string;
    caption?: string;
  }): Promise<SelfHostedSendResult> {
    if (!this.isEnabled()) {
      return {
        success: false,
        errorCode: "KILL_SWITCH_DISABLED",
        errorMessage: "Experimental self-hosted WhatsApp provider is disabled (EXPERIMENTAL_WA_ENABLED=false)."
      };
    }

    if (params.type !== "text" && !this.transport.supportsMedia) {
      return {
        success: false,
        errorCode: "UNSUPPORTED_MEDIA",
        errorMessage: "Underlying transport does not support media sending."
      };
    }

    const account = await prisma.selfHostedWhatsAppAccount.findUnique({
      where: { id: params.accountId }
    });
    if (!account || account.status !== "CONNECTED" || !account.encryptedSessionData) {
      return {
        success: false,
        errorCode: "NOT_CONNECTED",
        errorMessage: "WhatsApp account is not connected."
      };
    }

    const sessionJson = decryptSecret(account.encryptedSessionData);
    const result = await this.transport.dispatch({
      accountId: params.accountId,
      sessionJson,
      to: params.to,
      type: params.type,
      text: params.text,
      filePath: params.filePath,
      fileName: params.fileName,
      caption: params.caption
    });

    if (result.errorCode === "DEVICE_UNLINKED") {
      await prisma.selfHostedWhatsAppAccount.update({
        where: { id: params.accountId },
        data: { status: "UNLINKED", lastError: result.errorMessage ?? "Device unlinked" }
      });
    } else if (!result.success && result.errorMessage) {
      await prisma.selfHostedWhatsAppAccount.update({
        where: { id: params.accountId },
        data: { lastError: result.errorMessage }
      });
    }

    return result;
  }

  public async sendText(
    accountId: string,
    to: string,
    text: string
  ): Promise<SelfHostedSendResult> {
    return this.dispatchWithAccount({ accountId, to, type: "text", text });
  }

  public async sendImage(
    accountId: string,
    to: string,
    filePath: string,
    caption?: string
  ): Promise<SelfHostedSendResult> {
    return this.dispatchWithAccount({ accountId, to, type: "image", filePath, caption });
  }

  public async sendVideo(
    accountId: string,
    to: string,
    filePath: string,
    caption?: string
  ): Promise<SelfHostedSendResult> {
    return this.dispatchWithAccount({ accountId, to, type: "video", filePath, caption });
  }

  public async sendDocument(
    accountId: string,
    to: string,
    filePath: string,
    fileName?: string,
    caption?: string
  ): Promise<SelfHostedSendResult> {
    return this.dispatchWithAccount({
      accountId,
      to,
      type: "document",
      filePath,
      fileName,
      caption
    });
  }
}
