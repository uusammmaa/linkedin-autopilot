import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

/**
 * The repo root, derived from this file rather than from `process.cwd()`, so
 * relative paths in `.env` mean the same thing whether the server is started
 * from the root or from `server/`.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "../..");

dotenv.config({ path: resolve(REPO_ROOT, ".env"), quiet: true });

export interface Config {
  port: number;
  corsOrigin: string;
  databasePath: string;
  model: string;
  apiKey: string | undefined;
  /** How often the scheduler looks for posts that are due. */
  schedulerIntervalMs: number;
}

function int(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databasePath = env.DATABASE_PATH ?? "./data/autopilot.db";
  return {
    port: int(env.PORT, 8787),
    corsOrigin: env.CORS_ORIGIN ?? "http://localhost:5173",
    // ":memory:" is a sqlite keyword, not a path — resolving it would break it.
    databasePath: databasePath === ":memory:" ? databasePath : resolve(REPO_ROOT, databasePath),
    // See scripts/model-eval.ts for why this is the default.
    model: env.AUTOPILOT_MODEL ?? "claude-haiku-4-5",
    apiKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
    schedulerIntervalMs: int(env.SCHEDULER_INTERVAL_MS, 30_000),
  };
}

/**
 * Whether a real model can be reached. The app still starts without a key —
 * everything except drafting and critique works offline, and saying so at
 * startup is friendlier than failing on the first request.
 */
export function hasApiKey(config: Config): boolean {
  return config.apiKey !== undefined && config.apiKey.length > 0;
}

export function envFileExists(): boolean {
  return existsSync(resolve(REPO_ROOT, ".env"));
}
