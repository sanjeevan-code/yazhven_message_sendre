import { useEffect, useState } from "react";
import { FileText, Plus, Paperclip } from "lucide-react";
import { api } from "@/lib/api";
import { resolveMediaUrl, type MediaAssetRecord } from "@/pages/MediaLibraryPage";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

interface TemplateRecord {
  id: string;
  name: string;
  channel: "WHATSAPP" | "EMAIL";
  language: string;
  body: string;
  mediaCaption: string | null;
  mediaAsset: MediaAssetRecord | null;
  variables: string[];
  updatedAt: string;
}

const AVAILABLE_VARS = [
  "{{name}}",
  "{{business_name}}",
  "{{category}}",
  "{{city}}",
  "{{state}}",
  "{{website}}",
  "{{services}}"
];

const SAMPLE_DATA: Record<string, string> = {
  name: "Sri Sai Motors",
  business_name: "Sri Sai Motors",
  category: "Automotive & Repair",
  city: "Hosur",
  state: "Tamil Nadu",
  website: "No website",
  services: "Website Design & Local SEO"
};

function renderPreviewText(text: string): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (_, key) => SAMPLE_DATA[key] ?? `[${key}]`);
}

export function MessageTemplatesPage() {
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRecord[]>([]);

  const [name, setName] = useState("");
  const [channel, setChannel] = useState<"WHATSAPP" | "EMAIL">("WHATSAPP");
  const [language, setLanguage] = useState("en");
  const [body, setBody] = useState(
    "Hello {{business_name}}, we noticed your {{category}} business in {{city}}, {{state}} does not have a dedicated website yet. We can help with {{services}}."
  );
  const [selectedMediaId, setSelectedMediaId] = useState<string>("");
  const [mediaCaption, setMediaCaption] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [tplRes, mediaRes] = await Promise.all([api.get("/templates"), api.get("/media")]);
      setTemplates(tplRes.data.templates ?? []);
      setMediaAssets(mediaRes.data.assets ?? []);
    } catch {
      setTemplates([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !body.trim()) return;
    setSaving(true);
    try {
      await api.post("/templates", {
        name: name.trim(),
        channel,
        language,
        body,
        mediaAssetId: selectedMediaId || null,
        mediaCaption: mediaCaption || null
      });
      setName("");
      setMediaCaption("");
      setSelectedMediaId("");
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  const selectedMedia = mediaAssets.find((m) => m.id === selectedMediaId) ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          WhatsApp Message Composer &amp; Templates
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Create reusable templates with posters, images, videos, or PDFs and preview live
          variable replacements.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-sky-500" />
              Compose Template
            </CardTitle>
            <CardDescription>Click any variable chip to insert it into your message</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Template name (e.g., Hosur Poster Intro)"
                />
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as "WHATSAPP" | "EMAIL")}
                  className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="EMAIL">Email</option>
                </select>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="en">English (en)</option>
                  <option value="ta">Tamil (ta)</option>
                </select>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {AVAILABLE_VARS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setBody((prev) => `${prev} ${v}`)}
                    className="text-xs px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100"
                  >
                    {v}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full rounded-md border border-slate-200 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={selectedMediaId}
                  onChange={(e) => setSelectedMediaId(e.target.value)}
                  className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="">No Media Attachment</option>
                  {mediaAssets.map((m) => (
                    <option key={m.id} value={m.id}>
                      [{m.type}] {m.title}
                    </option>
                  ))}
                </select>

                <Input
                  value={mediaCaption}
                  onChange={(e) => setMediaCaption(e.target.value)}
                  placeholder="Optional media caption..."
                  disabled={!selectedMediaId}
                />
              </div>

              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? "Saving..." : "Save Template"}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* WhatsApp Live Preview */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">WhatsApp Live Preview</CardTitle>
            <CardDescription>Sample lead: Sri Sai Motors (Hosur)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-lg bg-[#efeae2] p-4 min-h-[260px] flex flex-col justify-end border border-slate-200">
              <div className="bg-[#d9fdd3] text-slate-900 rounded-lg p-3 shadow-sm max-w-[92%] ml-auto space-y-2 text-xs">
                {selectedMedia && (
                  <div className="rounded overflow-hidden border border-emerald-200 bg-white">
                    {selectedMedia.type === "IMAGE" || selectedMedia.type === "POSTER" ? (
                      <img
                        src={resolveMediaUrl(selectedMedia.url)}
                        alt={selectedMedia.title}
                        className="w-full h-32 object-cover"
                      />
                    ) : selectedMedia.type === "VIDEO" ? (
                      <video
                        src={resolveMediaUrl(selectedMedia.url)}
                        controls
                        className="w-full h-32 object-cover"
                      />
                    ) : (
                      <div className="p-2.5 flex items-center gap-2 text-slate-700">
                        <Paperclip className="h-4 w-4 text-sky-600" />
                        <span className="truncate font-medium">
                          {selectedMedia.fileName || selectedMedia.title}
                        </span>
                      </div>
                    )}
                  </div>
                )}
                <p className="whitespace-pre-wrap leading-relaxed">
                  {renderPreviewText(
                    selectedMedia && mediaCaption ? `${mediaCaption}\n\n${body}` : body
                  )}
                </p>
                <div className="text-[10px] text-slate-500 text-right">12:30 PM ✓✓</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-sky-500" />
            Saved Templates
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-24 w-full" />
          ) : templates.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
              No templates saved yet.
            </div>
          ) : (
            <div className="space-y-3">
              {templates.map((tpl) => (
                <div key={tpl.id} className="p-4 rounded-md border border-slate-200 bg-slate-50/50">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-medium text-slate-900">{tpl.name}</span>
                    <div className="flex gap-2">
                      {tpl.mediaAsset && (
                        <Badge variant="secondary">Media: {tpl.mediaAsset.title}</Badge>
                      )}
                      <Badge variant="default">{tpl.channel}</Badge>
                      <Badge variant="secondary">{tpl.language.toUpperCase()}</Badge>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600">{tpl.body}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
