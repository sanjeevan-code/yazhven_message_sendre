import { prisma } from "@leadflow/database";
import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { mediaFileExists } from "./services/storage/local-storage.service.js";

async function start(): Promise<void> {
  const app = await buildApp();

  try {
    await app.listen({ port: env.PORT, host: "0.0.0.0" });
    app.log.info(`LeadFlow API listening on http://localhost:${env.PORT}/api/v1`);

    const assets = await prisma.mediaAsset.findMany({
      where: { isActive: true },
      select: { id: true, title: true, storageKey: true }
    });
    const missing = assets.filter((a) => !mediaFileExists(a.storageKey));
    if (missing.length > 0) {
      app.log.warn(
        { missingMedia: missing.map((m) => ({ id: m.id, title: m.title, storageKey: m.storageKey })) },
        `${missing.length} MediaAsset record(s) have missing files on disk`
      );
    }
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
