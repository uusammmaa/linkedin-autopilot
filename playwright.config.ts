import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against a real server and a real browser, but never
 * against the real model: `/api/drafts` and `/api/critique` are intercepted
 * per test. Those are the only two routes that cost money and the only two
 * that are non-deterministic, and neither is what these tests are checking.
 * Everything below them — SQLite, the scheduler, scoring, the playbook — is
 * the genuine article.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // On CI, `line` alone writes no playwright-report/ directory, so the
  // artifact upload would collect nothing. The html reporter produces it; the
  // traces from `trace` land in test-results/, which CI uploads too.
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],

  webServer: [
    {
      // A throwaway database per run, and no API key: the app must be fully
      // usable without one, and these tests prove it stays that way.
      command: "pnpm --filter @autopilot/server start",
      env: {
        DATABASE_PATH: ":memory:",
        ANTHROPIC_API_KEY: "",
        PORT: "8788",
        CORS_ORIGIN: "http://localhost:4173",
        SCHEDULER_INTERVAL_MS: "1000",
      },
      url: "http://localhost:8788/api/health",
      reuseExistingServer: false,
      stdout: "ignore",
    },
    {
      command: "pnpm --filter @autopilot/client build && pnpm --filter @autopilot/client preview",
      env: { API_TARGET: "http://localhost:8788" },
      url: "http://localhost:4173",
      reuseExistingServer: false,
      stdout: "ignore",
      timeout: 120_000,
    },
  ],
});
