import { prisma } from "@leadflow/database";
import { env } from "../../../config/env.js";
import { decryptSecret } from "../../crypto.service.js";
import { MetaCloudWhatsAppProvider } from "./meta-cloud.provider.js";
import { MockWhatsAppProvider } from "./mock.provider.js";
import type { WhatsAppProvider } from "./provider.interface.js";

export type { SendWhatsAppInput, SendWhatsAppResult, WhatsAppProvider } from "./provider.interface.js";
export { MockWhatsAppProvider } from "./mock.provider.js";
export { MetaCloudWhatsAppProvider } from "./meta-cloud.provider.js";

export function getWhatsAppProvider(): WhatsAppProvider {
  return new MockWhatsAppProvider();
}

export async function resolveWhatsAppProvider(): Promise<{
  provider: WhatsAppProvider;
  isMock: boolean;
}> {
  if (!env.WHATSAPP_MOCK_MODE) {
    const conn = await prisma.whatsAppConnection.findFirst({
      where: { status: "CONNECTED" },
      orderBy: { updatedAt: "desc" }
    });
    if (conn) {
      return {
        provider: new MetaCloudWhatsAppProvider({
          phoneNumberId: conn.phoneNumberId,
          accessToken: decryptSecret(conn.encryptedAccessToken)
        }),
        isMock: false
      };
    }
  }

  return { provider: new MockWhatsAppProvider(), isMock: true };
}
