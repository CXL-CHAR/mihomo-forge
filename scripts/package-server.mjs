#!/usr/bin/env node
// ============================================================
// Mihomo Forge Server 独立部署包构建脚本
// 产出：dist-server/mihomo-forge-server-v<ver>.tar.gz
// 内含精简服务端代码、engine、Docker 配置与预打包唯一运行时依赖 node_modules/yaml，
// 解压后可直接裸机运行（npm run server），也支持 docker compose up -d --build。
// ============================================================

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const ROOT_PKG = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const ROOT_LOCK = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));

function parseArgs(argv) {
  let version = ROOT_PKG.version;
  let outDir = path.join(ROOT, "dist-server");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--version" || arg === "-v") && argv[i + 1]) {
      version = argv[++i];
    } else if ((arg === "--out-dir" || arg === "-o") && argv[i + 1]) {
      outDir = path.resolve(ROOT, argv[++i]);
    }
  }
  version = String(version || "").trim().replace(/^v/i, "");
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid version: "${version}"`);
  }
  return { version, outDir };
}

const TEXT_EXT_RE = /\.(mjs|js|json|md|yml|yaml|html|css|txt|sh|example)$/i;
const TEXT_NAME_SET = new Set(["Dockerfile", "LICENSE", ".env.example", ".dockerignore"]);

function isTextFile(filePath) {
  const name = path.basename(filePath);
  return TEXT_NAME_SET.has(name) || TEXT_EXT_RE.test(name);
}

function copyFileClean(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (isTextFile(src)) {
    const content = fs.readFileSync(src, "utf8").replace(/\r\n/g, "\n");
    fs.writeFileSync(dst, content, "utf8");
  } else {
    fs.copyFileSync(src, dst);
  }
}

function copyDirClean(src, dst, skipNames = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const sPath = path.join(src, entry.name);
    const dPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(sPath, dPath, skipNames);
    } else if (entry.isFile()) {
      copyFileClean(sPath, dPath);
    }
  }
}

function detectGnuTar() {
  try {
    const out = execFileSync("tar", ["--version"], { encoding: "utf8" });
    return /GNU tar/i.test(out);
  } catch {
    return false;
  }
}

async function main() {
  const { version, outDir } = parseArgs(process.argv.slice(2));
  const folderName = `mihomo-forge-server-v${version}`;
  const stageParent = path.join(outDir, ".stage");
  const stageDir = path.join(stageParent, folderName);
  const archiveName = `${folderName}.tar.gz`;
  const archivePath = path.join(outDir, archiveName);

  const yamlRange = ROOT_PKG.dependencies?.yaml;
  const yamlLock = ROOT_LOCK.packages?.["node_modules/yaml"];
  const yamlSrcDir = path.join(ROOT, "node_modules", "yaml");
  if (!yamlRange || !yamlLock || !fs.existsSync(yamlSrcDir)) {
    throw new Error("Missing runtime dependency 'yaml' in package.json / package-lock.json / node_modules");
  }
  if (yamlLock.dependencies && Object.keys(yamlLock.dependencies).length > 0) {
    throw new Error("Unexpected transitive dependencies in 'yaml'; update package-server.mjs lockfile builder");
  }

  fs.rmSync(stageParent, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  // 1. Copy runtime directories & standalone deployment files
  copyDirClean(path.join(ROOT, "server"), path.join(stageDir, "server"));
  copyDirClean(path.join(ROOT, "src"), path.join(stageDir, "src"));
  copyDirClean(path.join(ROOT, "examples"), path.join(stageDir, "examples"));
  copyFileClean(
    path.join(ROOT, "scripts", "sync-fetch-proxy.mjs"),
    path.join(stageDir, "scripts", "sync-fetch-proxy.mjs")
  );

  for (const rel of [
    ".env.example",
    "Dockerfile",
    "docker-compose.yml",
    "LICENSE",
    path.join("docs", "SERVER_DEPLOY.md")
  ]) {
    copyFileClean(path.join(ROOT, rel), path.join(stageDir, rel));
  }

  // 2. Write lean .dockerignore for clean Docker builds from the extracted bundle
  fs.writeFileSync(
    path.join(stageDir, ".dockerignore"),
    ["node_modules", "data", ".env", "*.log", ".git"].join("\n") + "\n",
    "utf8"
  );

  // 3. Generate lean server-only package.json & matching package-lock.json (yaml only)
  const serverPkg = {
    name: "mihomo-forge-server",
    version,
    private: true,
    type: "module",
    description: "Mihomo Forge Server — 低内存全量扁平化聚合服务端（mihomo.yaml + nikki.yaml）",
    engines: {
      node: ">=20"
    },
    scripts: {
      server: "node --max-old-space-size=256 server/index.mjs",
      "server:once": "node --max-old-space-size=256 server/index.mjs --once",
      gen: "node src/cli.mjs gen --sample -o out"
    },
    license: ROOT_PKG.license || "MIT",
    dependencies: {
      yaml: yamlRange
    }
  };
  fs.writeFileSync(path.join(stageDir, "package.json"), JSON.stringify(serverPkg, null, 2) + "\n", "utf8");

  const normalizedYamlLock = {
    ...yamlLock,
    resolved: `https://registry.npmjs.org/yaml/-/yaml-${yamlLock.version}.tgz`
  };
  const serverLock = {
    name: serverPkg.name,
    version,
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": {
        name: serverPkg.name,
        version,
        license: serverPkg.license,
        dependencies: serverPkg.dependencies,
        engines: serverPkg.engines
      },
      "node_modules/yaml": normalizedYamlLock
    }
  };
  fs.writeFileSync(
    path.join(stageDir, "package-lock.json"),
    JSON.stringify(serverLock, null, 2) + "\n",
    "utf8"
  );

  // 4. Pre-bundle pure-JS node_modules/yaml so bare-metal Node.js works offline out of the box
  copyDirClean(yamlSrcDir, path.join(stageDir, "node_modules", "yaml"));

  // 5. Smoke-check staged server modules (syntax + ESM import + yaml dependency resolution)
  execFileSync(process.execPath, ["--check", path.join(stageDir, "server", "index.mjs")], {
    stdio: "inherit"
  });
  const stagedBundleUrl = pathToFileURL(path.join(stageDir, "server", "bundle.mjs")).href;
  const stagedMod = await import(stagedBundleUrl);
  if (typeof stagedMod.fetchAndAssembleBundle !== "function") {
    throw new Error("Staged server/bundle.mjs failed export verification");
  }

  // 6. Pack clean tar.gz archive
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(archivePath, { force: true });

  const tarArgs = detectGnuTar()
    ? ["--numeric-owner", "--owner=0", "--group=0", "-czf", archivePath, "-C", stageParent, folderName]
    : ["-czf", archivePath, "-C", stageParent, folderName];
  execFileSync("tar", tarArgs, { stdio: "inherit" });

  // 7. Inspect archive contents and enforce hygiene (no .env / data / node_modules bloat)
  const listing = execFileSync("tar", ["-tzf", archivePath], { encoding: "utf8" })
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^\.\//, ""))
    .filter(Boolean);

  const requiredEntries = [
    `${folderName}/package.json`,
    `${folderName}/package-lock.json`,
    `${folderName}/node_modules/yaml/package.json`,
    `${folderName}/server/index.mjs`,
    `${folderName}/server/public/admin.html`,
    `${folderName}/src/engine.mjs`,
    `${folderName}/Dockerfile`,
    `${folderName}/docker-compose.yml`,
    `${folderName}/.env.example`,
    `${folderName}/docs/SERVER_DEPLOY.md`
  ];
  const entrySet = new Set(listing);
  for (const req of requiredEntries) {
    if (!entrySet.has(req)) {
      throw new Error(`Archive missing required entry: ${req}`);
    }
  }
  for (const entry of listing) {
    if (/(?:^|\/)\.env$/.test(entry) || /(?:^|\/)data(?:\/|$)/.test(entry)) {
      throw new Error(`Forbidden runtime secret/data entry found in archive: ${entry}`);
    }
  }

  // Clean staging dir after verification
  fs.rmSync(stageParent, { recursive: true, force: true });

  const buf = fs.readFileSync(archivePath);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex").toUpperCase();
  console.log(
    `[package-server] PASS: ${archiveName} (${(buf.length / 1024).toFixed(1)} KB, ${buf.length} B, ${listing.length} entries)`
  );
  console.log(`[package-server] SHA256: ${sha256}`);
}

main().catch((err) => {
  console.error(`[package-server] FAIL: ${err.message}`);
  process.exit(1);
});
