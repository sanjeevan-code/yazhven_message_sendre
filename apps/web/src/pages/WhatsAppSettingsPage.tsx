import { useEffect, useState } from "react";
import { MessageSquare, ShieldCheck, RefreshCw, Unplug } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export function WhatsAppSettingsPage() {
  const [statusData, setStatusData] = useState<{
    mockMode: boolean;
    connected: boolean;
    connection: {
      phoneNumberId: string;
      wabaId: string;
      displayPhoneNumber: string | null;
      status: string;
      lastVerifiedAt: string | null;
    } | null;
  } | null>(null);

  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [webhookVerifyToken, setWebhookVerifyToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [testMessage, setTestMessage] = useState<string | null>(null);

  async function loadStatus() {
    const res = await api.get("/whatsapp/status");
    setStatusData(res.data);
  }

  useEffect(() => {
    loadStatus();
  }, []);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setTestMessage(null);
    try {
      await api.post("/whatsapp/connect", {
        phoneNumberId,
        wabaId,
        accessToken,
        webhookVerifyToken
      });
      setAccessToken("");
      await loadStatus();
      setTestMessage("Credentials encrypted and saved server-side.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTestMessage("Testing Meta Cloud API...");
    const res = await api.post("/whatsapp/test");
    setTestMessage(res.data.message);
    await loadStatus();
  }

  async function handleDisconnect() {
    await api.post("/whatsapp/disconnect");
    setTestMessage("Disconnected WhatsApp Business Cloud API.");
    await loadStatus();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          WhatsApp Business Cloud API
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Configure official Meta WhatsApp Cloud API credentials (encrypted at rest; never exposed
          to the browser).
        </p>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-sky-500" />
              Connection Status
            </CardTitle>
            <CardDescription>
              Mode: {statusData?.mockMode ? "Mock Mode (WHATSAPP_MOCK_MODE=true)" : "Live Meta Cloud API"}
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleTest}>
              <RefreshCw className="h-3.5 w-3.5" />
              Test Connection
            </Button>
            {statusData?.connected && (
              <Button variant="outline" size="sm" onClick={handleDisconnect}>
                <Unplug className="h-3.5 w-3.5" />
                Disconnect
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex items-center gap-2">
            <Badge variant={statusData?.connected ? "success" : "secondary"}>
              {statusData?.connected ? "CONNECTED" : "DISCONNECTED"}
            </Badge>
            {statusData?.mockMode && (
              <Badge variant="warning">Mock Mode Active (No Real Messages Sent)</Badge>
            )}
          </div>
          {statusData?.connection && (
            <div className="text-xs text-slate-600 space-y-1">
              <div>
                <strong>Phone Number ID:</strong> {statusData.connection.phoneNumberId}
              </div>
              <div>
                <strong>WABA ID:</strong> {statusData.connection.wabaId}
              </div>
              <div>
                <strong>Webhook Callback URL:</strong>{" "}
                <code>http://localhost:4000/api/v1/whatsapp/webhook</code>
              </div>
            </div>
          )}
          {testMessage && <p className="text-xs text-sky-700 font-medium">{testMessage}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-sky-500" />
            Connect WhatsApp Business Account
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleConnect} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                placeholder="Meta Phone Number ID"
                required
              />
              <Input
                value={wabaId}
                onChange={(e) => setWabaId(e.target.value)}
                placeholder="WhatsApp Business Account ID (WABA ID)"
                required
              />
              <Input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Permanent System User Access Token"
                required
              />
              <Input
                value={webhookVerifyToken}
                onChange={(e) => setWebhookVerifyToken(e.target.value)}
                placeholder="Webhook Verify Token"
                required
              />
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? "Encrypting & Saving..." : "Save & Connect"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
