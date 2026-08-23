import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** The e2e run starts its own API on a different port. */
const apiTarget = process.env.API_TARGET ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The client only ever calls same-origin /api, so both the dev server and
  // the preview server proxy it through to the API. E2E runs against preview,
  // which is the production bundle rather than the dev one.
  server: {
    port: 5173,
    proxy: { "/api": { target: apiTarget, changeOrigin: true } },
  },
  preview: {
    port: 4173,
    proxy: { "/api": { target: apiTarget, changeOrigin: true } },
  },
});
