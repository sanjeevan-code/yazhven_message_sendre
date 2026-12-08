export interface SendWhatsAppInput {
  phone: string;
  message: string;
  mediaUrl?: string;
  mediaType?: "IMAGE" | "VIDEO" | "DOCUMENT" | "POSTER";
  mediaCaption?: string;
  fileName?: string;
  templateName?: string;
  templateLanguage?: string;
}

export interface SendWhatsAppResult {
  success: boolean;
  provider: string;
  providerMessageId?: string;
  status: "sent" | "failed" | "pending";
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  httpStatus?: number;
}

export interface WhatsAppProvider {
  readonly name: string;
  sendMessage(input: SendWhatsAppInput): Promise<SendWhatsAppResult>;
  checkStatus(): Promise<{ isConfigured: boolean; message: string }>;
}
