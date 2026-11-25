import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const ROOT = import.meta.dirname;

function renameToMihomoForgeHtml() {
  return {
    name: "rename-to-mihomo-forge-html",
    closeBundle() {
      const distDir = path.resolve(ROOT, "dist");
      const srcHtml = path.join(distDir, "index.html");
      const outHtml = path.join(distDir, "mihomo-forge.html");
      if (fs.existsSync(srcHtml)) {
        fs.mkdirSync(distDir, { recursive: true });
        if (fs.existsSync(outHtml)) fs.unlinkSync(outHtml);
        fs.renameSync(srcHtml, outHtml);
      }
    }
  };
}

export default defineConfig({
  root: path.resolve(ROOT, "web"),
  plugins: [
    react(),
    tailwindcss(),
    viteSingleFile({ removeViteModuleLoader: true }),
    renameToMihomoForgeHtml()
  ],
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
