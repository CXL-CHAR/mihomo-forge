#!/usr/bin/env node
// ============================================================
// Mihomo Forge 路由器专版构建 + gzip -9 预压缩 + 体积门禁检查
// 产出：dist-router/www/ (仅保留 .gz 预压缩产物，供 uhttpd-mod-ucode 零压缩直出)
// ============================================================

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "dist-router");
const WWW_DIR = path.join(OUT_DIR, "www");

// 硬件闪存与首屏传输硬门禁：
// - 全前端 6 页总预压缩体积 <= 265 KB（连同 ucode 后端与 LuCI 元数据总计 <= 280 KB 闪存占用）
// - 首屏关键路径 (index.html + style.css + app.js) <= 185 KB gz
const MAX_TOTAL_GZ_BYTES = 265 * 1024;
const MAX_INITIAL_GZ_BYTES = 185 * 1024;

function walk(dir, base = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(full, base));
    } else if (entry.isFile()) {
      results.push({
        full,
        rel: path.relative(base, full).replace(/\\/g, "/")
      });
    }
  }
  return results;
}

console.log("[build-router] Running Vite router production build...");
const viteBin = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
execFileSync(process.execPath, [viteBin, "build", "--config", "vite.router.config.ts"], {
  cwd: ROOT,
  stdio: "inherit"
});

// Rename router.html -> index.html
const routerHtml = path.join(OUT_DIR, "router.html");
const indexHtml = path.join(OUT_DIR, "index.html");
if (fs.existsSync(routerHtml)) {
  fs.renameSync(routerHtml, indexHtml);
}

if (fs.existsSync(WWW_DIR)) {
  fs.rmSync(WWW_DIR, { recursive: true, force: true });
}
fs.mkdirSync(WWW_DIR, { recursive: true });

const files = walk(OUT_DIR).filter((f) => !f.rel.startsWith("www/") && f.rel !== "manifest.json");
let totalRaw = 0;
let totalGz = 0;
const manifest = {
  generatedAt: new Date().toISOString(),
  files: {}
};

for (const file of files) {
  const raw = fs.readFileSync(file.full);
  const gz = zlib.gzipSync(raw, { level: 9 });
  const etag = '"' + crypto.createHash("sha256").update(gz).digest("hex").slice(0, 16) + '"';
  const targetGz = path.join(WWW_DIR, `${file.rel}.gz`);
  fs.mkdirSync(path.dirname(targetGz), { recursive: true });
  fs.writeFileSync(targetGz, gz);

  totalRaw += raw.length;
  totalGz += gz.length;
  manifest.files[file.rel] = {
    rawBytes: raw.length,
    gzBytes: gz.length,
    etag
  };
  console.log(
    `  ${file.rel.padEnd(42)} raw=${(raw.length / 1024).toFixed(1).padStart(6)} KB  gz=${(gz.length / 1024).toFixed(1).padStart(6)} KB`
  );
}

fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

// Measure true initial load by reading entry script + modulepreload + stylesheet refs from index.html
const indexContent = fs.readFileSync(indexHtml, "utf8");
const initialRefs = new Set(["index.html"]);
for (const m of indexContent.matchAll(/(?:src|href)="\/mihomo-forge\/([^"]+)"/g)) {
  initialRefs.add(m[1]);
}
let initialGz = 0;
for (const rel of initialRefs) {
  if (manifest.files[rel]) {
    initialGz += manifest.files[rel].gzBytes;
  }
}

console.log("------------------------------------------------------------------");
console.log(
  `[build-router] INITIAL: gzip-9=${(initialGz / 1024).toFixed(1)} KB (limit ${(MAX_INITIAL_GZ_BYTES / 1024).toFixed(0)} KB)`
);
console.log(
  `[build-router] TOTAL:   raw=${(totalRaw / 1024).toFixed(1)} KB, gzip-9=${(totalGz / 1024).toFixed(1)} KB (limit ${(MAX_TOTAL_GZ_BYTES / 1024).toFixed(0)} KB)`
);

// Verify zero forbidden desktop strings slipped in
const allJsText = files
  .filter((f) => f.rel.endsWith(".js"))
  .map((f) => fs.readFileSync(f.full, "utf8"))
  .join("\n");

for (const forbidden of ["@codemirror/view", "forge-override.js", "Renci.SshNet", "radix-ui"]) {
  if (allJsText.includes(forbidden)) {
    console.error(`[build-router] FAIL: Forbidden desktop artifact found in router bundle: ${forbidden}`);
    process.exit(1);
  }
}

if (initialGz > MAX_INITIAL_GZ_BYTES) {
  console.error(
    `[build-router] FAIL: Initial gzip-9 size ${(initialGz / 1024).toFixed(1)} KB exceeds budget ${(MAX_INITIAL_GZ_BYTES / 1024).toFixed(0)} KB`
  );
  process.exit(1);
}

if (totalGz > MAX_TOTAL_GZ_BYTES) {
  console.error(
    `[build-router] FAIL: Total gzip-9 size ${(totalGz / 1024).toFixed(1)} KB exceeds budget ${(MAX_TOTAL_GZ_BYTES / 1024).toFixed(0)} KB`
  );
  process.exit(1);
}

console.log("[build-router] PASS: Router bundle & pre-compressed .gz assets ready in dist-router/www/");
