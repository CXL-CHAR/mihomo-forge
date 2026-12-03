import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const ROOT = import.meta.dirname;

export default defineConfig({
  root: path.resolve(ROOT, "web"),
  plugins: [
    react(),
    tailwindcss(),
    viteSingleFile({ removeViteModuleLoader: true })
  ],
  define: {
    __ROUTER_EDITION__: JSON.stringify(false)
  },
  resolve: {
    alias: {
      "@": path.resolve(ROOT, "web/src"),
      "@engine": path.resolve(ROOT, "src/engine.mjs")
    }
  },
  build: {
    outDir: path.resolve(ROOT, "dist"),
    emptyOutDir: false,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(ROOT, "web/index.html")
    }
  }
});
