export type SelfHostedConnectionState =
  | "DISCONNECTED"
  | "QR_PENDING"
  | "CONNECTED"
  | "UNLINKED"
  | "DISABLED";

export interface SelfHostedConnectResult {
  status: SelfHostedConnectionState;
  qrCodeText?: string;
  qrExpiresAt?: string;
  deviceJid?: string;
  displayName?: string;
}

export interface SelfHostedConnectionInfo {
  accountId: string;
  status: SelfHostedConnectionState;
  deviceJid: string | null;
  displayName: string | null;
  lastConnectedAt: string | null;
  experimentalWarning: string;
}

export interface SelfHostedSendResult {
  success: boolean;
  skipped?: boolean;
  providerMessageId?: string;
  ambiguous?: boolean;
  errorCode?:
    | "KILL_SWITCH_DISABLED"
    | "NOT_CONNECTED"
    | "DEVICE_UNLINKED"
    | "AMBIGUOUS_TIMEOUT"
    | "TRANSIENT_FAILURE"
    | "UNSUPPORTED_MEDIA"
    | "INVALID_RECIPIENT"
    | "NOT_ON_WHATSAPP"
    | "MEDIA_TOO_LARGE"
    | "MEDIA_UNAVAILABLE"
    | "SEND_FAILED";
  errorMessage?: string;
}

export interface SelfHostedWhatsAppProvider {
  connect(accountId: string): Promise<SelfHostedConnectResult>;
  disconnect(accountId: string): Promise<void>;
  getConnectionStatus(accountId: string): Promise<SelfHostedConnectionState>;
  sendText(accountId: string, to: string, text: string): Promise<SelfHostedSendResult>;
  sendImage(
    accountId: string,
    to: string,
    filePath: string,
    caption?: string
  ): Promise<SelfHostedSendResult>;
  sendVideo(
    accountId: string,
    to: string,
    filePath: string,
    caption?: string
  ): Promise<SelfHostedSendResult>;
  sendDocument(
    accountId: string,
    to: string,
    filePath: string,
    fileName?: string,
    caption?: string
  ): Promise<SelfHostedSendResult>;
  getConnectionInfo(accountId: string): Promise<SelfHostedConnectionInfo>;
}
