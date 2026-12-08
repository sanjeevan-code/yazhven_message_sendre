import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Smartphone, QrCode, PlugZap, Unplug, ChevronDown, Loader2 } from "lucide-react";
import { api, getStoredAuthUser } from "@/lib/api";
import { DataManagementSection } from "@/components/DataManagementSection";
import { WhatsAppSettingsPage } from "@/pages/WhatsAppSettingsPage";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface WhatsAppAccount {
  id: string;
  label: string;
  status: string;
  qrCodeText: string | null;
  lastError: string | null;
}

export function SettingsPage() {
  const authUser = getStoredAuthUser();
  const isAdmin = authUser?.role === "ADMIN";

  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeAccount = accounts[0] ?? null;

  async function loadAccounts() {
    try {
      const res = await api.get("/self-hosted-whatsapp/accounts");
      setAccounts(res.data?.accounts ?? []);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    loadAccounts();
  }, []);

  useEffect(() => {
    if (activeAccount?.status === "QR_PENDING" && activeAccount.qrCodeText) {
      QRCode.toDataURL(activeAccount.qrCodeText, { width: 220, margin: 1 })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(null));
    } else {
      setQrDataUrl(null);
    }
  }, [activeAccount?.status, activeAccount?.qrCodeText]);

  useEffect(() => {
    if (activeAccount?.status !== "QR_PENDING") return;
    const timer = setInterval(loadAccounts, 2500);
    return () => clearInterval(timer);
  }, [activeAccount?.status]);

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await api.post("/self-hosted-whatsapp/accounts", { label: newLabel.trim() });
      setNewLabel("");
      await loadAccounts();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to create account"
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleConnect(id: string) {
    setLoading(true);
    setError(null);
    try {
      await api.post(`/self-hosted-whatsapp/accounts/${id}/connect`);
      await loadAccounts();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to start connection"
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDisconnect(id: string) {
    setLoading(true);
    setError(null);
    try {
      await api.post(`/self-hosted-whatsapp/accounts/${id}/disconnect`);
      await loadAccounts();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to disconnect"
      );
    } finally {
      setLoading(false);
    }
  }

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
        <CardContent className="space-y-4">
          {!activeAccount ? (
            <form onSubmit={handleCreateAccount} className="flex gap-2 max-w-md">
              <Input
                placeholder="Account label (e.g. Sales Phone)"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
              />
              <Button type="submit" disabled={loading || !newLabel.trim()}>
                {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Add Account
              </Button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4">
                <div>
                  <div className="text-sm font-medium text-slate-900">{activeAccount.label}</div>
                  <div className="flex items-center gap-2 mt-1">
                    <Badge
                      variant={activeAccount.status === "CONNECTED" ? "default" : "secondary"}
                    >
                      {activeAccount.status}
                    </Badge>
                    {activeAccount.lastError && (
                      <span className="text-xs text-rose-600">{activeAccount.lastError}</span>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  {activeAccount.status === "CONNECTED" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={loading}
                      onClick={() => handleDisconnect(activeAccount.id)}
                    >
                      <Unplug className="h-4 w-4 mr-1.5" /> Disconnect
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={loading}
                      onClick={() => handleConnect(activeAccount.id)}
                    >
                      <PlugZap className="h-4 w-4 mr-1.5" /> Connect via QR
                    </Button>
                  )}
                </div>
              </div>

              {activeAccount.status === "QR_PENDING" && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-col items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <QrCode className="h-4 w-4" /> Scan with WhatsApp &rarr; Linked Devices
                  </div>
                  {qrDataUrl ? (
                    <img src={qrDataUrl} alt="WhatsApp QR Code" className="rounded border bg-white p-2" />
                  ) : (
                    <div className="text-xs text-slate-500 py-6">Generating QR code...</div>
                  )}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}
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
