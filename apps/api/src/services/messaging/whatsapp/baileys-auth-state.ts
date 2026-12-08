import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataTypeMap
} from "@whiskeysockets/baileys";
import { prisma } from "@leadflow/database";
import { encryptSecret } from "../../crypto.service.js";

interface SerializedSession {
  creds: AuthenticationCreds;
  keys: Record<string, Record<string, unknown>>;
}

export async function usePostgresBaileysAuthState(
  accountId: string,
  existingSessionJson: string | null
): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  exportSessionJson: () => string;
}> {
  let session: SerializedSession;

  if (existingSessionJson) {
    try {
      const parsed = JSON.parse(existingSessionJson, BufferJSON.reviver) as SerializedSession;
      session = {
        creds: parsed.creds ?? initAuthCreds(),
        keys: parsed.keys ?? {}
      };
    } catch {
      session = { creds: initAuthCreds(), keys: {} };
    }
  } else {
    session = { creds: initAuthCreds(), keys: {} };
  }

  const exportSessionJson = (): string => JSON.stringify(session, BufferJSON.replacer);

  const saveCreds = async (): Promise<void> => {
    const encrypted = encryptSecret(exportSessionJson());
    await prisma.selfHostedWhatsAppAccount.update({
      where: { id: accountId },
      data: { encryptedSessionData: encrypted }
    });
  };

  const state: AuthenticationState = {
    creds: session.creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const result: { [id: string]: SignalDataTypeMap[T] } = {};
        const category = session.keys[type] ?? {};
        for (const id of ids) {
          let value = category[id];
          if (type === "app-state-sync-key" && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(
              value as Record<string, unknown>
            );
          }
          if (value !== undefined) {
            result[id] = value as SignalDataTypeMap[T];
          }
        }
        return result;
      },
      set: async (data) => {
        for (const [category, entries] of Object.entries(data)) {
          if (!session.keys[category]) {
            session.keys[category] = {};
          }
          for (const [id, value] of Object.entries(entries ?? {})) {
            if (value === null || value === undefined) {
              delete session.keys[category][id];
            } else {
              session.keys[category][id] = value;
            }
          }
        }
        await saveCreds();
      }
    }
  };

  return { state, saveCreds, exportSessionJson };
}
