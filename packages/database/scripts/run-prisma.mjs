import { config } from "dotenv";
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "../../../.env");
config({ path: rootEnvPath });

const args = process.argv.slice(2);
const prismaEntry = path.resolve(__dirname, "../../../node_modules/prisma/build/index.js");

const result = spawnSync(process.execPath, [prismaEntry, ...args], {
  stdio: "inherit",
  env: process.env
});

process.exit(result.status ?? 1);
