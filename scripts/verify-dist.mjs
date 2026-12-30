import fs from "node:fs";
import path from "node:path";
import { VERSION } from "../src/engine/01-constants.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const distPath = path.join(ROOT, "dist", "index.html");
const csprojPath = path.join(ROOT, "desktop", "MihomoForge.Desktop.csproj");
const openwrtMakefilePath = path.join(ROOT, "openwrt", "luci-app-mihomo-forge", "Makefile");

const errors = [];
const check = (cond, msg) => {
  if (!cond) errors.push(msg);
};

check(VERSION === pkg.version, `引擎 VERSION (${VERSION}) 必须与 package.json (${pkg.version}) 一致`);

if (fs.existsSync(csprojPath)) {
  const csproj = fs.readFileSync(csprojPath, "utf8");
  const csVer = csproj.match(/<Version>([^<]+)<\/Version>/)?.[1]?.trim() || "";
  const csInfoVer = csproj.match(/<InformationalVersion>([^<]+)<\/InformationalVersion>/)?.[1]?.trim() || "";
  check(
    csVer === pkg.version,
    `desktop/MihomoForge.Desktop.csproj <Version> (${csVer}) 必须与 package.json (${pkg.version}) 一致`
  );
  check(
    csInfoVer === pkg.version,
    `desktop/MihomoForge.Desktop.csproj <InformationalVersion> (${csInfoVer}) 必须与 package.json (${pkg.version}) 一致`
  );
} else {
  errors.push(`未找到桌面端项目文件: ${csprojPath}`);
}

if (fs.existsSync(openwrtMakefilePath)) {
  const mk = fs.readFileSync(openwrtMakefilePath, "utf8");
  const mkVer = mk.match(/^PKG_VERSION:=([^\r\n]+)/m)?.[1]?.trim() || "";
  check(
    mkVer === pkg.version,
    `openwrt/luci-app-mihomo-forge/Makefile PKG_VERSION (${mkVer}) 必须与 package.json (${pkg.version}) 一致`
  );
} else {
  errors.push(`未找到 OpenWrt 包 Makefile: ${openwrtMakefilePath}`);
}

check(fs.existsSync(distPath), `未找到构建产物: ${distPath}`);

if (fs.existsSync(distPath)) {
  const html = fs.readFileSync(distPath, "utf8");
  const bytes = Buffer.byteLength(html, "utf8");
  check(bytes > 100_000, `产物尺寸过小 (${bytes} B <= 100 KB)`);
  check(/^<!doctype html>/i.test(html.trimStart()), "产物必须以 <!doctype html> 开头");
  check(/<\/html>\s*$/i.test(html), "产物必须以 </html> 结尾");
  check(!/<script[^>]+src=["']https?:/i.test(html), "产物不得包含外链 <script src=http...>");
  check(!/<link[^>]+href=["']https?:/i.test(html), "产物不得包含外链 <link href=http...>");
  check(html.includes("app-version"), "产物缺少 #app-version 版本挂载节点");
  check(html.includes(`v${pkg.version}`), `产物缺少当前版本号 v${pkg.version}`);

  if (errors.length === 0) {
    console.log("");
    console.log("Mihomo Forge 桌面版内嵌前端资源验收通过");
    console.log("------------------------------------------------------------");
    console.log(`  版本   v${pkg.version} (引擎 VERSION=${VERSION})`);
    console.log(`  产物   dist/index.html  ${(bytes / 1024).toFixed(1)} KB (${bytes} B)`);
    console.log("------------------------------------------------------------");
    console.log("");
  }
}

if (errors.length > 0) {
  console.error("\n[verify-dist] ✗ 检查失败:");
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
