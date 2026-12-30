import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const ROOT = import.meta.dirname;
const LIGHT_CODE_VIEWER = path.resolve(ROOT, "web/src/router/shims/LightCodeViewer.tsx");
const LIGHT_MOTION = path.resolve(ROOT, "web/src/router/shims/motion.tsx");
const LIGHT_UI = path.resolve(ROOT, "web/src/router/shims/ui.tsx");
const LIGHT_UTILS = path.resolve(ROOT, "web/src/router/shims/utils.ts");
const LIGHT_FLAG = path.resolve(ROOT, "web/src/router/shims/LightFlagIcon.tsx");

const UI_DIR = path.resolve(ROOT, "web/src/components/ui").replace(/\\/g, "/");

function routerSlimPlugin(): Plugin {
  return {
    name: "mihomo-forge-router-slim",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "motion/react" || source === "framer-motion") {
        return LIGHT_MOTION;
      }
      if (
        /^@?codemirror/.test(source) ||
        /^@lezer\//.test(source) ||
        /^@radix-ui\//.test(source) ||
        source === "tailwind-merge"
      ) {
        throw new Error(
          `[router-slim] Forbidden heavy desktop dependency leaked into router bundle: ${source}`
        );
      }
      let resolved: string | null = null;
      if (source.startsWith("@/")) {
        resolved = path
          .resolve(ROOT, "web/src", source.slice(2))
          .replace(/\\/g, "/")
          .replace(/\.(tsx?|mjs|js)$/, "");
      } else if (importer && source.startsWith(".")) {
        resolved = path
          .resolve(path.dirname(importer), source)
          .replace(/\\/g, "/")
          .replace(/\.(tsx?|mjs|js)$/, "");
      }
      if (resolved) {
        if (resolved === `${UI_DIR}/CodeViewer`) return LIGHT_CODE_VIEWER;
        if (resolved === `${UI_DIR}/utils`) return LIGHT_UTILS;
        if (resolved === `${UI_DIR}/FlagIcon`) return LIGHT_FLAG;
        if (
          resolved === `${UI_DIR}/Switch` ||
          resolved === `${UI_DIR}/Select` ||
          resolved === `${UI_DIR}/Dialog` ||
          resolved === `${UI_DIR}/Sheet` ||
          resolved === `${UI_DIR}/Popover` ||
          resolved === `${UI_DIR}/DropdownMenu`
        ) {
          return LIGHT_UI;
        }
      }
      return null;
    }
  };
}

export default defineConfig({
  root: path.resolve(ROOT, "web"),
  base: "/mihomo-forge/",
  define: {
    __ROUTER_EDITION__: JSON.stringify(true)
  },
  plugins: [routerSlimPlugin(), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(ROOT, "web/src"),
      "@engine": path.resolve(ROOT, "src/engine-router.mjs")
    }
  },
  build: {
    outDir: path.resolve(ROOT, "dist-router"),
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    target: "es2022",
    rollupOptions: {
      input: path.resolve(ROOT, "web/router.html"),
      output: {
        entryFileNames: "assets/app-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
});
