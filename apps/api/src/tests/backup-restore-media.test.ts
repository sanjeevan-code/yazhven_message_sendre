import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { prisma } from "@leadflow/database";
import { env } from "../config/env.js";
import { restoreDatabaseBackup } from "../routes/admin-data.routes.js";

describe("Backup & restore media round-trip", () => {
  const tmpUploads = fs.mkdtempSync(path.join(os.tmpdir(), "leadflow-restore-uploads-"));

  beforeEach(() => {
    vi.restoreAllMocks();
    env.UPLOAD_DIR = tmpUploads;
  });

  it("restores media files from backup uploads folder and verifies file existence", async () => {
    const backupId = `test-${Date.now()}`;
    const backupDir = path.resolve(process.cwd(), "apps/api/backups");
    const uploadsBackupDir = path.join(backupDir, `${backupId}-uploads`);
    fs.mkdirSync(uploadsBackupDir, { recursive: true });

    const storageKey = "roundtrip-image.jpg";
    fs.writeFileSync(path.join(uploadsBackupDir, storageKey), Buffer.from("fake-jpg"));
    fs.writeFileSync(
      path.join(backupDir, `leadflow-${backupId}.json`),
      JSON.stringify({
        data: {
          mediaAssets: [
            {
              id: "asset-rt-1",
              title: "Roundtrip",
              type: "IMAGE",
              url: `/uploads/${storageKey}`,
              storageKey,
              fileName: "roundtrip.jpg",
              mimeType: "image/jpeg",
              sizeBytes: 8
            }
          ]
        }
      })
    );

    const upsertSpy = vi.spyOn(prisma.mediaAsset, "upsert").mockResolvedValue({} as never);

    try {
      const result = await restoreDatabaseBackup(backupId);
      expect(result.restoredMediaCount).toBe(1);
      expect(result.missingMediaKeys).toEqual([]);
      expect(upsertSpy).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(path.join(tmpUploads, storageKey))).toBe(true);
    } finally {
      fs.rmSync(uploadsBackupDir, { recursive: true, force: true });
      fs.rmSync(path.join(backupDir, `leadflow-${backupId}.json`), { force: true });
    }
  });
});
