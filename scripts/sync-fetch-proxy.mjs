#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import YAML from "yaml";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const PROVIDER_ID = String(process.env.FETCH_PROXY_PROVIDER_ID || "01_main").trim();
const CACHE_FILE = path.resolve(process.env.FETCH_PROXY_CACHE_FILE || path.join(DATA_DIR, "cache", `${PROVIDER_ID}.json`));
const OUT_DIR = path.resolve(process.env.FETCH_PROXY_OUT_DIR || path.join(DATA_DIR, "fetch-proxy"));
const OUT_FILE = path.join(OUT_DIR, "config.yaml");
const PORT = Number(process.env.FETCH_PROXY_PORT || 17890);

function resolveHost(hosts, server) {
  const mapped = hosts && hosts[server];
  if (!mapped) return server;
  if (Array.isArray(mapped)) return String(mapped[0] || server);
  return String(mapped);
}

function tcpTest(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    s.setTimeout(timeoutMs);
    s.on("connect", () => { s.destroy(); resolve(true); });
    s.on("timeout", () => { s.destroy(); resolve(false); });
    s.on("error", () => { s.destroy(); resolve(false); });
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
  const proxies = Array.isArray(doc.proxies) ? doc.proxies : [];
  const hosts = (doc.hosts && typeof doc.hosts === "object") ? doc.hosts : {};
  if (proxies.length === 0) throw new Error("No proxies in cache: " + CACHE_FILE);

  // Group by unique server domain and TCP-probe each resolved entry server
  const serverSample = new Map();
  for (const p of proxies) {
    if (!p || !p.server || !p.port) continue;
    if (!serverSample.has(p.server)) {
      serverSample.set(p.server, { mapped: resolveHost(hosts, p.server), port: Number(p.port) });
    }
  }

  const reachableServers = new Set();
  await Promise.all(
    [...serverSample.entries()].map(async ([srv, info]) => {
      if (await tcpTest(info.mapped, info.port, 2500)) {
        reachableServers.add(srv);
      }
    })
  );

  let pool = proxies.filter((p) => reachableServers.has(p.server));
  if (pool.length === 0) {
    console.warn("[sync-fetch-proxy] no entry server passed TCP probe, falling back to full list");
    pool = proxies;
  }

  // Prefer 1x HK/TW/SG/JP nodes, then any 1x nodes, then any reachable nodes
  const tier1 = pool.filter((p) => /1x\s*(HK|TW|SG|JP)/i.test(String(p.name || "")));
  const tier2 = pool.filter((p) => /\b1x\b/i.test(String(p.name || "")) && !tier1.includes(p));
  const tier3 = pool.filter((p) => !tier1.includes(p) && !tier2.includes(p));
  const chosen = [...tier1, ...tier2, ...tier3].slice(0, 12).map((p) => ({
    ...p,
    server: resolveHost(hosts, p.server)
  }));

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
  fs.writeFileSync(OUT_FILE, nextText, { mode: 0o600 });
  console.log(`[sync-fetch-proxy] updated (${chosen.length} nodes from ${reachableServers.size} reachable entry hosts)`);
  if (process.argv.includes("--exit-changed")) {
    process.exit(10);
  }
}

main().catch((err) => {
  console.error("[sync-fetch-proxy] error:", err && err.message ? err.message : err);
  process.exit(1);
});
