import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Smartphone, QrCode, PlugZap, Unplug, Loader2, X, RefreshCw, AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export interface WhatsAppAccountStatus {
  id: string;
  label: string;
  status: string;
  qrCodeText: string | null;
  qrExpiresAt?: string | null;
  deviceJid?: string | null;
  displayName?: string | null;
  lastError: string | null;
}

function formatPhoneFromJid(jid?: string | null): string | null {
  if (!jid) return null;
  const digits = jid.split(":")[0]?.split("@")[0];
  return digits ? `+${digits}` : null;
}

interface WhatsAppConnectionPanelProps {
  account: WhatsAppAccountStatus | null;
  onRefresh: () => Promise<void>;
}

export function WhatsAppConnectionPanel({ account, onRefresh }: WhatsAppConnectionPanelProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrPendingSince, setQrPendingSince] = useState<number | null>(null);
  const [qrTimedOut, setQrTimedOut] = useState(false);

  useEffect(() => {
    if (account?.status === "QR_PENDING") {
      setQrPendingSince((prev) => prev ?? Date.now());
    } else {
      setQrPendingSince(null);
      setQrTimedOut(false);
    }
  }, [account?.status]);

  useEffect(() => {
    if (!qrPendingSince) return;
    const check = () => {
      if (Date.now() - qrPendingSince > 2 * 60 * 1000) {
        setQrTimedOut(true);
      }
    };
    check();
    const timer = setInterval(check, 5000);
    return () => clearInterval(timer);
  }, [qrPendingSince]);

  useEffect(() => {
    if (account?.status === "QR_PENDING" && account.qrCodeText) {
      QRCode.toDataURL(account.qrCodeText, { width: 220, margin: 1 })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(null));
    } else {
      setQrDataUrl(null);
    }
  }, [account?.status, account?.qrCodeText]);

  async function handleLinkNew() {
    setLoading(true);
    setError(null);
    try {
      const createRes = await api.post("/self-hosted-whatsapp/accounts", { label: "Primary WhatsApp" });
      const createdId = createRes.data?.account?.id;
      if (createdId) {
        await api.post(`/self-hosted-whatsapp/accounts/${createdId}/connect`);
      }
      await onRefresh();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to link WhatsApp"
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleConnect(id: string) {
    setLoading(true);
    setError(null);
    setQrTimedOut(false);
    setQrPendingSince(Date.now());
    try {
      await api.post(`/self-hosted-whatsapp/accounts/${id}/connect`);
      await onRefresh();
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
      await onRefresh();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to disconnect"
      );
    } finally {
      setLoading(false);
    }
  }

  const connectedPhone = formatPhoneFromJid(account?.deviceJid);

  if (!account) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          No WhatsApp account is linked yet. Click below to generate a QR code and link your device.
        </p>
        {error && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </div>
        )}
        <Button onClick={handleLinkNew} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <PlugZap className="h-4 w-4 mr-2" />}
          Link WhatsApp
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4">
        <div>
          <div className="text-sm font-medium text-slate-900 flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-slate-500" />
            {account.label}
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <Badge variant={account.status === "CONNECTED" ? "success" : account.status === "QR_PENDING" ? "warning" : "danger"}>
              {account.status}
            </Badge>
            {account.status === "CONNECTED" && connectedPhone && (
              <span className="text-xs font-medium text-slate-700">{connectedPhone}</span>
            )}
            {account.lastError && <span className="text-xs text-rose-600">{account.lastError}</span>}
          </div>
        </div>
        <div className="flex gap-2">
          {account.status === "CONNECTED" ? (
            <Button variant="outline" size="sm" disabled={loading} onClick={() => handleDisconnect(account.id)}>
              <Unplug className="h-4 w-4 mr-1.5" /> Disconnect
            </Button>
          ) : (
            <Button size="sm" disabled={loading} onClick={() => handleConnect(account.id)}>
              {loading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <PlugZap className="h-4 w-4 mr-1.5" />}
              {account.status === "QR_PENDING" ? "Refresh QR" : "Link WhatsApp"}
            </Button>
          )}
        </div>
      </div>

      {account.status === "QR_PENDING" && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-col items-center gap-2.5 text-center">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <QrCode className="h-4 w-4" /> WhatsApp &gt; Linked devices &gt; Link a device
          </div>
          {qrTimedOut ? (
            <div className="space-y-2 py-2">
              <div className="flex items-center justify-center gap-1.5 text-sm text-rose-700 font-medium">
                <AlertTriangle className="h-4 w-4" />
                Worker not responding. Check that the worker is running
              </div>
              <Button size="sm" variant="outline" onClick={() => handleConnect(account.id)} disabled={loading}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
              </Button>
            </div>
          ) : qrDataUrl ? (
            <img src={qrDataUrl} alt="WhatsApp QR Code" className="rounded border bg-white p-2" />
          ) : (
            <div className="text-xs text-slate-500 py-6">Generating QR code...</div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </div>
      )}
    </div>
  );
}

interface WhatsAppLinkModalProps {
  open: boolean;
  onClose: () => void;
  account: WhatsAppAccountStatus | null;
  onRefresh: () => Promise<void>;
}

export function WhatsAppLinkModal({ open, onClose, account, onRefresh }: WhatsAppLinkModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-lg space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">WhatsApp Connection</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <WhatsAppConnectionPanel account={account} onRefresh={onRefresh} />
      </div>
    </div>
  );
}
