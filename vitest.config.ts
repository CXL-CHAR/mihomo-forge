import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const ROOT = import.meta.dirname;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(ROOT, "web/src"),
      "@engine": path.resolve(ROOT, "src/engine.mjs")
    }
  },
  test: {
    environment: "happy-dom",
    globals: true,
    setupFiles: [path.resolve(ROOT, "web/src/__tests__/setup.ts")],
    include: ["web/src/**/*.test.{ts,tsx}"],
    server: {
      deps: {
        inline: [/@material\/material-color-utilities/]
      }
    }
  }
});
