import { useEffect, useState } from "react";
import { Smartphone, ChevronDown } from "lucide-react";
import { api, getStoredAuthUser } from "@/lib/api";
import { DataManagementSection } from "@/components/DataManagementSection";
import { WhatsAppSettingsPage } from "@/pages/WhatsAppSettingsPage";
import {
  WhatsAppConnectionPanel,
  type WhatsAppAccountStatus
} from "@/components/WhatsAppLinkModal";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function SettingsPage() {
  const authUser = getStoredAuthUser();
  const isAdmin = authUser?.role === "ADMIN";
  const [account, setAccount] = useState<WhatsAppAccountStatus | null>(null);

  async function loadAccount() {
    try {
      const res = await api.get("/self-hosted-whatsapp/accounts");
      setAccount(res.data?.accounts?.[0] ?? null);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    loadAccount();
  }, []);

  useEffect(() => {
    if (account?.status !== "QR_PENDING") return;
    const timer = setInterval(loadAccount, 2500);
    return () => clearInterval(timer);
  }, [account?.status]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500">
          Connect your WhatsApp account, manage data, and configure advanced options.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-sky-600" />
            WhatsApp Connection
          </CardTitle>
          <CardDescription>
            Link a WhatsApp device via QR code to send campaign messages.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WhatsAppConnectionPanel account={account} onRefresh={loadAccount} />
        </CardContent>
      </Card>

      {isAdmin && <DataManagementSection />}

      <details className="rounded-lg border border-slate-200 bg-white">
        <summary className="flex cursor-pointer items-center justify-between px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
          <span>Advanced: WhatsApp Cloud API</span>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </summary>
        <div className="border-t border-slate-200 p-4">
          <WhatsAppSettingsPage />
        </div>
      </details>
    </div>
  );
}
