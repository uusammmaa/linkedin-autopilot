import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "core",
          environment: "node",
          include: ["packages/*/src/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "server",
          environment: "node",
          include: ["server/src/**/*.test.ts"],
        },
      },
      {
        // Extends the app's own config so plugins and aliases stay in sync
        // between `vite dev` and the test run.
        extends: "./client/vite.config.ts",
        test: {
          name: "client",
          environment: "jsdom",
          include: ["client/src/**/*.test.{ts,tsx}"],
          setupFiles: ["./client/src/test-setup.ts"],
        },
      },
    ],
    coverage: {
      reporter: ["text", "lcov"],
      include: ["packages/*/src/**", "server/src/**", "client/src/**"],
    },
  },
});
