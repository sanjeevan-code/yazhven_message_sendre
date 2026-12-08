import type {
  SendWhatsAppInput,
  SendWhatsAppResult,
  WhatsAppProvider
} from "./provider.interface.js";

export interface MetaCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  graphVersion?: string;
}

/**
 * Official Meta WhatsApp Business Cloud API Provider.
 */
export class MetaCloudWhatsAppProvider implements WhatsAppProvider {
  public readonly name = "meta-cloud-api";
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly graphVersion: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: MetaCloudConfig, fetchImpl: typeof fetch = fetch) {
    this.phoneNumberId = config.phoneNumberId;
    this.accessToken = config.accessToken;
    this.graphVersion = config.graphVersion ?? "v21.0";
    this.fetchImpl = fetchImpl;
  }

  public async checkStatus(): Promise<{
    isConfigured: boolean;
    message: string;
    displayPhoneNumber?: string;
  }> {
    if (!this.phoneNumberId || !this.accessToken) {
      return { isConfigured: false, message: "Meta Phone Number ID or Access Token missing" };
    }

    try {
      const url = `https://graph.facebook.com/${this.graphVersion}/${this.phoneNumberId}?fields=display_phone_number,verified_name`;
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.accessToken}` }
      });

      if (!res.ok) {
        return {
          isConfigured: false,
          message: `Meta Graph API returned HTTP ${res.status}`
        };
      }

      const data = (await res.json()) as {
        display_phone_number?: string;
        verified_name?: string;
      };
      return {
        isConfigured: true,
        displayPhoneNumber: data.display_phone_number,
        message: `Connected (${data.verified_name ?? data.display_phone_number ?? this.phoneNumberId})`
      };
    } catch (err) {
      return {
        isConfigured: false,
        message: err instanceof Error ? err.message : "Failed to reach Meta Graph API"
      };
    }
  }

  public buildPayload(input: SendWhatsAppInput): Record<string, unknown> {
    const to = input.phone.replace(/[^\d]/g, "");

    if (input.templateName) {
      return {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: input.templateName,
          language: { code: input.templateLanguage ?? "en" }
        }
      };
    }

    if (input.mediaUrl && input.mediaType === "VIDEO") {
      return {
        messaging_product: "whatsapp",
        to,
        type: "video",
        video: {
          link: input.mediaUrl,
          caption: input.mediaCaption ?? input.message
        }
      };
    }

    if (input.mediaUrl && input.mediaType === "DOCUMENT") {
      return {
        messaging_product: "whatsapp",
        to,
        type: "document",
        document: {
          link: input.mediaUrl,
          caption: input.mediaCaption ?? input.message,
          filename: input.fileName ?? "attachment.pdf"
        }
      };
    }

    if (input.mediaUrl) {
      return {
        messaging_product: "whatsapp",
        to,
        type: "image",
        image: {
          link: input.mediaUrl,
          caption: input.mediaCaption ?? input.message
        }
      };
    }

    return {
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: input.message }
    };
  }

  public async sendMessage(input: SendWhatsAppInput): Promise<SendWhatsAppResult> {
    const url = `https://graph.facebook.com/${this.graphVersion}/${this.phoneNumberId}/messages`;
    const payload = this.buildPayload(input);

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const data = (await response.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number; message?: string };
    };

    if (!response.ok) {
      return {
        success: false,
        provider: this.name,
        status: "failed",
        httpStatus: response.status,
        error: {
          code: String(data.error?.code ?? response.status),
          message: data.error?.message ?? `Meta Cloud API error (${response.status})`,
          details: data.error
        }
      };
    }

    return {
      success: true,
      provider: this.name,
      status: "sent",
      providerMessageId: data.messages?.[0]?.id,
      httpStatus: response.status
    };
  }
}
