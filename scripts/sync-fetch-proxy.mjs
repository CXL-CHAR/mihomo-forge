#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import YAML from "yaml";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const PROVIDER_ID = String(process.env.FETCH_PROXY_PROVIDER_ID || "01_main").trim();
const SAFE_PROVIDER_ID = PROVIDER_ID.replace(/[^a-zA-Z0-9_-]/g, "_") || "01_main";
const CACHE_FILE = path.resolve(process.env.FETCH_PROXY_CACHE_FILE || path.join(DATA_DIR, "cache", `${SAFE_PROVIDER_ID}.json`));
const OUT_DIR = path.resolve(process.env.FETCH_PROXY_OUT_DIR || path.join(DATA_DIR, "fetch-proxy"));
const OUT_FILE = path.join(OUT_DIR, "config.yaml");

function parseValidPort(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

const RAW_PORT = process.env.FETCH_PROXY_PORT;
const PORT = RAW_PORT === undefined || String(RAW_PORT).trim() === ""
  ? 17890
  : parseValidPort(RAW_PORT);
if (PORT === null) {
  throw new Error(`Invalid FETCH_PROXY_PORT: ${RAW_PORT}`);
}

function buildCaseInsensitiveHosts(hosts) {
  const map = new Map();
  if (!hosts || typeof hosts !== "object") return map;
  for (const [k, v] of Object.entries(hosts)) {
    const key = String(k || "").trim().toLowerCase();
    if (!key) continue;
    const val = Array.isArray(v) ? String(v[0] || "").trim() : String(v || "").trim();
    if (val) map.set(key, val);
  }
  return map;
}

function resolveHost(hostsMap, server) {
  let cur = String(server || "").trim();
  const seen = new Set();
  for (let hop = 0; hop < 4; hop += 1) {
    const key = cur.toLowerCase();
    if (seen.has(key)) break;
    seen.add(key);
    const mapped = hostsMap.get(key);
    if (!mapped || mapped.toLowerCase() === key) break;
    cur = mapped;
  }
  return cur;
}

function tcpTest(host, port, timeoutMs = 2500) {
  const validPort = parseValidPort(port);
  if (!host || validPort === null) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok, sock) => {
      if (settled) return;
      settled = true;
      try { if (sock) sock.destroy(); } catch { /* ignore */ }
      resolve(ok);
    };
    let s;
    try {
      s = net.connect({ host, port: validPort });
    } catch {
      return done(false, null);
    }
    s.setTimeout(timeoutMs);
    s.on("connect", () => done(true, s));
    s.on("timeout", () => done(false, s));
    s.on("error", () => done(false, s));
  });
}

async function main() {
  if (!fs.existsSync(CACHE_FILE)) {
    if (fs.existsSync(OUT_FILE)) {
      console.log("[sync-fetch-proxy] cache missing, keeping existing config.yaml");
      return;
    }
    throw new Error("Missing cache file: " + CACHE_FILE);
  }

  const doc = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
  const rawProxies = Array.isArray(doc.proxies) ? doc.proxies : [];
  const hostsMap = buildCaseInsensitiveHosts(doc.hosts);

  const proxies = rawProxies
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const server = String(p.server || "").trim();
      const port = parseValidPort(p.port);
      const name = String(p.name || "").trim();
      if (!server || port === null || !name) return null;
      return Object.assign({}, p, { name, server, port });
    })
    .filter(Boolean);

  if (proxies.length === 0) throw new Error("No valid proxies in cache: " + CACHE_FILE);

  // 按 (server, port) 组合去重探测，避免同域名首个端口不可达误杀其他健康端口节点
  const endpointSample = new Map();
  for (const p of proxies) {
    const key = `${p.server.toLowerCase()}\0${p.port}`;
    if (!endpointSample.has(key)) {
      endpointSample.set(key, { mapped: resolveHost(hostsMap, p.server), port: p.port });
    }
  }

  const reachableEndpoints = new Set();
  await Promise.all(
    [...endpointSample.entries()].map(async ([key, info]) => {
      if (await tcpTest(info.mapped, info.port, 2500)) {
        reachableEndpoints.add(key);
      }
    })
  );

  let pool = proxies.filter((p) => reachableEndpoints.has(`${p.server.toLowerCase()}\0${p.port}`));
  if (pool.length === 0) {
    console.warn("[sync-fetch-proxy] no entry endpoint passed TCP probe, falling back to full list");
    pool = proxies;
  }

  // Prefer 1x HK/TW/SG/JP nodes, then any 1x nodes, then any reachable nodes
  const tier1 = pool.filter((p) => /1x\s*(HK|TW|SG|JP)/i.test(String(p.name || "")));
  const tier2 = pool.filter((p) => /\b1x\b/i.test(String(p.name || "")) && !tier1.includes(p));
  const tier3 = pool.filter((p) => !tier1.includes(p) && !tier2.includes(p));

  const usedNames = new Set();
  const chosen = [...tier1, ...tier2, ...tier3].slice(0, 12).map((p) => {
    const baseName = String(p.name || "").trim() || "node";
    let finalName = baseName;
    let seq = 2;
    while (usedNames.has(finalName)) {
      finalName = `${baseName} #${seq}`;
      seq += 1;
    }
    usedNames.add(finalName);
    return {
      ...p,
      name: finalName,
      server: resolveHost(hostsMap, p.server)
    };
  });

  const cfg = {
    "mixed-port": PORT,
    "bind-address": "127.0.0.1",
    "allow-lan": false,
    "mode": "rule",
    "log-level": "warning",
    "ipv6": false,
    "proxies": chosen,
    "proxy-groups": [
      {
        "name": "UPSTREAM_FETCH",
        "type": "fallback",
        "url": "http://www.gstatic.com/generate_204",
        "interval": 300,
        "lazy": true,
        "proxies": chosen.map((p) => p.name)
      }
    ],
    "rules": ["MATCH,UPSTREAM_FETCH"]
  };

  const nextText = YAML.stringify(cfg);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const prevText = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, "utf8") : "";
  if (prevText === nextText) {
    console.log(`[sync-fetch-proxy] unchanged (${chosen.length} nodes)`);
    process.exit(0);
  }
  const tmpFile = `${OUT_FILE}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmpFile, nextText, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmpFile, OUT_FILE);
  console.log(`[sync-fetch-proxy] updated (${chosen.length} nodes from ${reachableEndpoints.size} reachable entry endpoints)`);
  if (process.argv.includes("--exit-changed")) {
    process.exit(10);
  }
}

main().catch((err) => {
  console.error("[sync-fetch-proxy] error:", err && err.message ? err.message : err);
  process.exit(1);
});
