import { fileURLToPath, URL } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

const webRoot = fileURLToPath(new URL(".", import.meta.url));
const workspaceNodeModules = fileURLToPath(new URL("../../node_modules", import.meta.url));

export default defineConfig({
  root: webRoot,
  plugins: [vue()],
  server: {
    host: "127.0.0.1",
    port: 4391,
    fs: {
      strict: true,
      // The validation site may serve its own UI sources and runtime
      // dependencies. It must never turn Vite's /@fs endpoint into a reader
      // for the private baselines, evaluator, backend, or other workspace data.
      allow: [webRoot, workspaceNodeModules],
      deny: [
        "**/.git/**",
        "**/.env*",
        "**/validation/private/**",
        "**/packages/evaluator/**",
        "**/apps/server/**"
      ]
    },
    proxy: {
      "/api": "http://127.0.0.1:4390"
    }
  },
  build: {
    outDir: fileURLToPath(new URL("../../dist/web", import.meta.url)),
    emptyOutDir: true
  }
});
