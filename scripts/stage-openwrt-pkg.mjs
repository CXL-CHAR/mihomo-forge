#!/usr/bin/env node
// ============================================================
// 构建并归集 OpenWrt luci-app-mihomo-forge 包内静态资源与 ucode 后端
// 保证所有脚本文本均以纯 LF 写入，无 CRLF 污染。
// ============================================================

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_WWW = path.join(ROOT, "dist-router", "www");
const UCODE_SRC = path.join(ROOT, "router", "ucode");
const PKG_ROOT = path.join(ROOT, "openwrt", "luci-app-mihomo-forge");
const STAGE_TARGET = path.join(PKG_ROOT, "root", "usr", "share", "mihomo-forge");

function copyDirClean(src, dst, opts = {}) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (opts.skip && opts.skip.has(entry.name)) continue;
    const sPath = path.join(src, entry.name);
    const dPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(sPath, dPath, opts);
    } else if (entry.isFile()) {
      if (opts.normalizeLf && /\.(uc|sh|json|js)$/.test(entry.name)) {
        const text = fs.readFileSync(sPath, "utf8").replace(/\r\n/g, "\n");
        fs.writeFileSync(dPath, text, "utf8");
      } else {
        fs.copyFileSync(sPath, dPath);
      }
    }
  }
}

function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

if (!process.argv.includes("--skip-build")) {
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "build-router.mjs")], {
    cwd: ROOT,
    stdio: "inherit"
  });
}

if (!fs.existsSync(DIST_WWW)) {
  console.error("[stage-openwrt] dist-router/www not found. Run npm run build:router first.");
  process.exit(1);
}

if (fs.existsSync(STAGE_TARGET)) {
  fs.rmSync(STAGE_TARGET, { recursive: true, force: true });
}
fs.mkdirSync(STAGE_TARGET, { recursive: true });

// 1. Copy ucode handler & lib/*.uc (skip test/)
copyDirClean(UCODE_SRC, STAGE_TARGET, {
  skip: new Set(["test"]),
  normalizeLf: true
});

// 2. Copy pre-compressed .gz frontend assets into www/
copyDirClean(DIST_WWW, path.join(STAGE_TARGET, "www"));

// 3. Ensure uci-defaults & Makefile use pure LF (only rewrite if CRLF is present)
for (const rel of [
  "Makefile",
  "root/etc/uci-defaults/40_luci-app-mihomo-forge",
  "root/usr/share/luci/menu.d/luci-app-mihomo-forge.json",
  "root/usr/share/rpcd/acl.d/luci-app-mihomo-forge.json",
  "htdocs/luci-static/resources/view/mihomo-forge/index.js"
]) {
  const full = path.join(PKG_ROOT, rel);
  if (fs.existsSync(full)) {
    const raw = fs.readFileSync(full, "utf8");
    if (raw.includes("\r\n")) {
      fs.writeFileSync(full, raw.replace(/\r\n/g, "\n"), "utf8");
    }
  }
}

const totalBytes = dirSize(PKG_ROOT);
console.log(
  `[stage-openwrt] Staged openwrt/luci-app-mihomo-forge cleanly: ${(totalBytes / 1024).toFixed(1)} KB total on disk`
);
