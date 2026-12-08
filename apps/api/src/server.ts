import { buildApp } from "./app.js";
import { env } from "./config/env.js";

async function start(): Promise<void> {
  const app = await buildApp();

  try {
    await app.listen({ port: env.PORT, host: "0.0.0.0" });
    app.log.info(`LeadFlow API listening on http://localhost:${env.PORT}/api/v1`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
