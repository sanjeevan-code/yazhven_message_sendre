import { useEffect, useState } from "react";
import { Upload, Image as ImageIcon, Film, FileText, Trash2, Pencil, Search } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

export interface MediaAssetRecord {
  id: string;
  title: string;
  type: "IMAGE" | "VIDEO" | "DOCUMENT" | "POSTER" | "DEMO_WEBSITE";
  url: string;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  fileExists?: boolean;
  createdAt: string;
}

const API_ORIGIN = (import.meta.env.VITE_API_URL || "http://localhost:4000/api/v1").replace(
  /\/api\/v1\/?$/,
  ""
);

export function resolveMediaUrl(url: string): string {
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return `${API_ORIGIN}${url}`;
}

export function MediaLibraryPage() {
  const [loading, setLoading] = useState(true);
  const [assets, setAssets] = useState<MediaAssetRecord[]>([]);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadAssets() {
    setLoading(true);
    try {
      const res = await api.get("/media", {
        params: {
          search: search || undefined,
          type: typeFilter !== "ALL" ? typeFilter : undefined
        }
      });
      setAssets(res.data.assets ?? []);
    } catch {
      setAssets([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAssets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, typeFilter]);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      for (const file of Array.from(fileList)) {
        formData.append("file", file);
      }
      await api.post("/media/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      await loadAssets();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : "Upload failed");
      setError(msg);
    } finally {
      setUploading(false);
    }
  }

  async function handleRename(asset: MediaAssetRecord) {
    const nextTitle = window.prompt("Rename media asset:", asset.title);
    if (!nextTitle || !nextTitle.trim()) return;
    await api.patch(`/media/${asset.id}`, { title: nextTitle.trim() });
    await loadAssets();
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Delete this media asset?")) return;
    await api.delete(`/media/${id}`);
    await loadAssets();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Media Library</h1>
        <p className="text-sm text-slate-500 mt-1">
          Upload posters, promotional images, videos, and PDF brochures (JPG, PNG, WEBP, MP4, PDF).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-sky-500" />
            Upload Media Files
          </CardTitle>
          <CardDescription>Drag and drop multiple files or browse (max 16 MB per file)</CardDescription>
        </CardHeader>
        <CardContent>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`flex flex-col items-center justify-center border-2 border-dashed rounded-lg p-8 cursor-pointer transition-colors ${
              dragActive ? "border-sky-500 bg-sky-50" : "border-slate-200 hover:bg-slate-50"
            }`}
          >
            <Upload className="h-7 w-7 text-sky-500 mb-2" />
            <span className="text-sm font-medium text-slate-700">
              {uploading ? "Uploading..." : "Drop JPG, PNG, WEBP, MP4, or PDF files here"}
            </span>
            <span className="text-xs text-slate-500 mt-1">or click to select files</span>
            <input
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.webp,.mp4,.pdf"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
              disabled={uploading}
            />
          </label>
          {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
        </CardContent>
      </Card>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search media by title or filename..."
            className="pl-9"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm"
        >
          <option value="ALL">All Types</option>
          <option value="IMAGE">Images</option>
          <option value="VIDEO">Videos</option>
          <option value="DOCUMENT">PDF Documents</option>
          <option value="POSTER">Posters</option>
        </select>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : assets.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-slate-500">
            No media assets uploaded yet.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {assets.map((asset) => {
            const fullUrl = resolveMediaUrl(asset.url);
            return (
              <Card key={asset.id} className="overflow-hidden">
                <div className="h-40 bg-slate-100 flex items-center justify-center overflow-hidden">
                  {asset.type === "IMAGE" || asset.type === "POSTER" ? (
                    <img src={fullUrl} alt={asset.title} className="h-full w-full object-cover" />
                  ) : asset.type === "VIDEO" ? (
                    <video src={fullUrl} controls className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex flex-col items-center text-slate-500">
                      <FileText className="h-10 w-10 mb-1" />
                      <span className="text-xs">PDF Document</span>
                    </div>
                  )}
                </div>
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{asset.title}</p>
                      <p className="text-xs text-slate-500">
                        {asset.sizeBytes ? `${Math.round(asset.sizeBytes / 1024)} KB` : "External"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {asset.fileExists === false && (
                        <Badge className="bg-red-100 text-red-700 border-red-200">File missing</Badge>
                      )}
                      <Badge variant="secondary">
                        {asset.type === "IMAGE" ? (
                          <ImageIcon className="h-3 w-3 mr-1" />
                        ) : asset.type === "VIDEO" ? (
                          <Film className="h-3 w-3 mr-1" />
                        ) : (
                          <FileText className="h-3 w-3 mr-1" />
                        )}
                        {asset.type}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <Button variant="outline" size="sm" onClick={() => handleRename(asset)}>
                      <Pencil className="h-3.5 w-3.5" />
                      Rename
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleDelete(asset.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
