import { useEffect, useState } from "react";
import { Plus, Trash2, Edit2, Upload, FileText, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface MediaAsset {
  id: string;
  fileName: string;
  mimeType: string;
  url?: string;
  fileExists?: boolean;
}

interface TemplateItem {
  id: string;
  name: string;
  body: string;
  language: string;
  mediaAssetId?: string | null;
  mediaAsset?: MediaAsset | null;
}

export function TemplatesPage() {
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en");
  const [body, setBody] = useState("Hi {{business_name}}, ");
  const [mediaAssetId, setMediaAssetId] = useState<string>("");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    try {
      const [tplRes, mediaRes] = await Promise.all([
        api.get("/templates"),
        api.get("/media").catch(() => ({ data: { media: [] } }))
      ]);
      setTemplates(tplRes.data?.templates ?? tplRes.data ?? []);
      setMediaAssets(mediaRes.data?.media ?? mediaRes.data?.assets ?? []);
    } catch {
      setError("Failed to load templates");
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function resetForm() {
    setEditingId(null);
    setName("");
    setLanguage("en");
    setBody("Hi {{business_name}}, ");
    setMediaAssetId("");
    setError(null);
  }

  function startEdit(t: TemplateItem) {
    setEditingId(t.id);
    setName(t.name);
    setLanguage(t.language || "en");
    setBody(t.body);
    setMediaAssetId(t.mediaAssetId || "");
    setError(null);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await api.post("/media/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      const created: MediaAsset = res.data?.asset ?? res.data?.media ?? res.data;
      if (created?.id) {
        setMediaAssets((prev) => [created, ...prev]);
        setMediaAssetId(created.id);
      }
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Upload failed (check file type and size)"
      );
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !body.trim()) {
      setError("Template name and message text are required.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        language: language.trim() || "en",
        body,
        mediaAssetId: mediaAssetId || null
      };
      if (editingId) {
        await api.patch(`/templates/${editingId}`, payload);
      } else {
        await api.post("/templates", payload);
      }
      resetForm();
      await loadAll();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Failed to save template"
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await api.delete(`/templates/${id}`);
      if (editingId === id) resetForm();
      await loadAll();
    } catch {
      setError("Failed to delete template");
    }
  }

  const selectedMedia = mediaAssets.find((m) => m.id === mediaAssetId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Templates</h1>
        <p className="text-sm text-slate-500">
          Create and manage WhatsApp message templates with placeholders and optional media attachments.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{editingId ? "Edit Template" : "New Template"}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Template Name</label>
                <Input
                  placeholder="e.g. Intro Offer"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Language</label>
                <Input
                  placeholder="en"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">Message Text</label>
                <button
                  type="button"
                  onClick={() => setBody((prev) => `${prev}{{business_name}}`)}
                  className="text-xs text-sky-600 hover:underline"
                >
                  + Insert {"{{business_name}}"}
                </button>
              </div>
              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Hi {{business_name}}, ..."
                className="w-full rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Attachment (Image, Video, or PDF)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Attached media"
                  value={mediaAssetId}
                  onChange={(e) => setMediaAssetId(e.target.value)}
                  className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700"
                >
                  <option value="">No attachment</option>
                  {mediaAssets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fileName} ({m.mimeType})
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  Upload file
                  <input
                    type="file"
                    accept="image/*,video/mp4,application/pdf"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {selectedMedia && (
                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3 flex items-center gap-3 text-xs text-slate-700">
                  <FileText className="h-4 w-4 text-slate-500 shrink-0" />
                  <span>
                    Attached: <strong>{selectedMedia.fileName}</strong> ({selectedMedia.mimeType})
                  </span>
                </div>
              )}
            </div>

            {error && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {error}
              </div>
            )}

            <div className="flex gap-2">
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
                {editingId ? "Update Template" : "Create Template"}
              </Button>
              {editingId && (
                <Button type="button" variant="outline" onClick={resetForm}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Saved Templates ({templates.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {templates.length === 0 ? (
            <p className="text-sm text-slate-500 py-4 text-center">No templates yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {templates.map((t) => (
                <div key={t.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-900">{t.name}</span>
                      <Badge variant="secondary">{t.language || "en"}</Badge>
                      {t.mediaAsset && <Badge variant="secondary">{t.mediaAsset.fileName}</Badge>}
                      {t.mediaAsset?.fileExists === false && (
                        <Badge className="bg-red-100 text-red-700 border-red-200">File missing</Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 whitespace-pre-wrap">{t.body}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => startEdit(t)} aria-label="Edit template">
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDelete(t.id)}
                      aria-label="Delete template"
                    >
                      <Trash2 className="h-4 w-4 text-rose-600" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
