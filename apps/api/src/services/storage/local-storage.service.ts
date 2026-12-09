import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../../config/env.js";
import { AppError } from "../../lib/error-handler.js";
import type { MediaStorageProvider, StoredFileResult } from "./storage.interface.js";

export const ALLOWED_MEDIA_MIME_TYPES = new Map<
  string,
  { ext: string; allowedExts: string[]; assetType: "IMAGE" | "VIDEO" | "DOCUMENT" }
>([
  ["image/jpeg", { ext: ".jpg", allowedExts: [".jpg", ".jpeg"], assetType: "IMAGE" }],
  ["image/jpg", { ext: ".jpg", allowedExts: [".jpg", ".jpeg"], assetType: "IMAGE" }],
  ["image/png", { ext: ".png", allowedExts: [".png"], assetType: "IMAGE" }],
  ["image/webp", { ext: ".webp", allowedExts: [".webp"], assetType: "IMAGE" }],
  ["video/mp4", { ext: ".mp4", allowedExts: [".mp4"], assetType: "VIDEO" }],
  ["application/pdf", { ext: ".pdf", allowedExts: [".pdf"], assetType: "DOCUMENT" }]
]);

export const MAX_MEDIA_SIZE_BYTES = 16 * 1024 * 1024; // 16 MB

function matchesMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  const mime = mimeType.toLowerCase();
  if (mime === "image/jpeg" || mime === "image/jpg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === "image/png") {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mime === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mime === "application/pdf") {
    return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  if (mime === "video/mp4") {
    return buffer.length >= 8 && buffer.subarray(4, 8).toString("ascii") === "ftyp";
  }
  return false;
}

export class LocalMediaStorage implements MediaStorageProvider {
  public readonly name = "local";
  private readonly uploadDir: string;

  constructor(uploadDir?: string) {
    this.uploadDir = path.resolve(process.cwd(), uploadDir ?? env.UPLOAD_DIR);
  }

  public async saveFile(params: {
    buffer: Buffer;
    originalFileName: string;
    mimeType: string;
  }): Promise<StoredFileResult> {
    const mime = params.mimeType.toLowerCase();
    const allowed = ALLOWED_MEDIA_MIME_TYPES.get(mime);
    if (!allowed) {
      throw new AppError(
        `Unsupported media format (${params.mimeType}). Allowed: JPG, JPEG, PNG, WEBP, MP4, PDF.`,
        400,
        "UNSUPPORTED_MEDIA_TYPE"
      );
    }

    const rawExt = path.extname(params.originalFileName).toLowerCase();
    if (rawExt && !allowed.allowedExts.includes(rawExt)) {
      throw new AppError(
        `File extension (${rawExt}) does not match MIME type (${params.mimeType}).`,
        400,
        "INVALID_FILE_EXTENSION"
      );
    }

    if (params.buffer.length === 0 || params.buffer.length > MAX_MEDIA_SIZE_BYTES) {
      throw new AppError(
        "Media file size must be between 1 byte and 16 MB.",
        400,
        "INVALID_FILE_SIZE"
      );
    }

    if (!matchesMagicBytes(params.buffer, mime)) {
      throw new AppError(
        `File content does not match declared media type (${params.mimeType}).`,
        400,
        "INVALID_FILE_CONTENT"
      );
    }

    await fs.mkdir(this.uploadDir, { recursive: true });
    const safeBase = params.originalFileName
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .slice(0, 48);
    const storageKey = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeBase || "media"}${allowed.ext}`;
    const fullPath = path.join(this.uploadDir, storageKey);

    await fs.writeFile(fullPath, params.buffer);
    const stat = await fs.stat(fullPath);
    if (!stat.isFile() || stat.size !== params.buffer.length) {
      throw new AppError("Failed to verify uploaded media file on disk", 500, "UPLOAD_VERIFY_FAILED");
    }

    return {
      storageKey,
      url: `/uploads/${storageKey}`,
      sizeBytes: params.buffer.length,
      mimeType: params.mimeType.toLowerCase(),
      fileName: params.originalFileName
    };
  }

  public async deleteFile(storageKey: string): Promise<void> {
    if (!storageKey) return;
    const fullPath = path.join(this.uploadDir, path.basename(storageKey));
    try {
      await fs.unlink(fullPath);
    } catch {
      // Ignore if already deleted on disk
    }
  }
}

export function mediaFileExists(storageKey: string | null | undefined): boolean {
  if (!storageKey) return false;
  try {
    const uploadDir = new LocalStorageService().uploadDir;
    const fullPath = path.join(uploadDir, path.basename(storageKey));
    const stat = fsSync.statSync(fullPath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}
