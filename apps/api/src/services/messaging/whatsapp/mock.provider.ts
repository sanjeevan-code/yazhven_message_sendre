import type {
  SendWhatsAppInput,
  SendWhatsAppResult,
  WhatsAppProvider
} from "./provider.interface.js";

/**
 * Ported from ColdPulse: clearly separated Mock WhatsApp Provider for development/testing.
 */
export class MockWhatsAppProvider implements WhatsAppProvider {
  public readonly name = "mock-whatsapp";

  public async checkStatus(): Promise<{ isConfigured: boolean; message: string }> {
    return {
      isConfigured: true,
      message: "Mock WhatsApp provider active (no external messages sent)"
    };
  }

  public async sendMessage(input: SendWhatsAppInput): Promise<SendWhatsAppResult> {
    await new Promise((resolve) => setTimeout(resolve, 50));

    if (input.phone.includes("0000000000") || input.message.includes("[TEST_FAIL]")) {
      return {
        success: false,
        provider: this.name,
        status: "failed",
        error: {
          code: "SIMULATED_PROVIDER_ERROR",
          message: "Simulated recipient failure for test phone number"
        },
        httpStatus: 400
      };
    }

    return {
      success: true,
      provider: this.name,
      status: "sent",
      providerMessageId: `mock-wa-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      httpStatus: 200
    };
  }
}
