// ============================================================
// Mihomo Forge Server — 并发订阅拉取与单源 Last-Known-Good 快照降级
// ============================================================
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { DEFAULT_UA } from "../src/engine.mjs";

const MAX_REDIRECTS = 5;

export function sanitizeUrlForLog(rawUrl) {
  try {
    const u = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl || ""));
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return "[invalid-url]";
    }
    return `${u.protocol}//${u.host}`;
  } catch {
    return "[invalid-url]";
  }
}

function isPrivateIpv4Octets(o0, o1) {
  if (o0 === 0) return true; // 0.0.0.0/8
  if (o0 === 10) return true; // 10.0.0.0/8
  if (o0 === 100 && o1 >= 64 && o1 <= 127) return true; // 100.64.0.0/10 CGNAT
  if (o0 === 127) return true; // 127.0.0.0/8 loopback
  if (o0 === 169 && o1 === 254) return true; // 169.254.0.0/16 link-local / IMDS
  if (o0 === 172 && o1 >= 16 && o1 <= 31) return true; // 172.16.0.0/12
  if (o0 === 192 && o1 === 168) return true; // 192.168.0.0/16
  if (o0 >= 224) return true; // multicast & reserved
  return false;
}

function parseIpv4Octets(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const out = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function expandIpv6Groups(rawIp) {
  let ip = String(rawIp || "").trim().toLowerCase();
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);

  // Convert embedded IPv4 suffix (e.g. ::ffff:127.0.0.1) into two hex groups
  const lastColon = ip.lastIndexOf(":");
  if (lastColon >= 0 && ip.slice(lastColon + 1).includes(".")) {
    const octets = parseIpv4Octets(ip.slice(lastColon + 1));
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;

  const full = [...left, ...Array(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  const groups = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

export function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || "").trim().replace(/^\[|\]$/g, "");
  const clean = ip.includes("%") ? ip.slice(0, ip.indexOf("%")) : ip;
  const kind = net.isIP(clean);
  if (kind === 4) {
    const octets = parseIpv4Octets(clean);
    return !octets || isPrivateIpv4Octets(octets[0], octets[1]);
  }
  if (kind === 6) {
    const g = expandIpv6Groups(clean);
    if (!g) return true;
    const isZeroPrefix6 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    // :: (unspecified) and ::1 (loopback)
    if (isZeroPrefix6 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
    // ::ffff:0:0/96 (IPv4-mapped IPv6)
    if (isZeroPrefix6 && g[5] === 0xffff) {
      return isPrivateIpv4Octets(g[6] >> 8, g[6] & 0xff);
    }
    // ::/96 (IPv4-compatible IPv6)
    if (isZeroPrefix6 && g[5] === 0 && (g[6] !== 0 || g[7] > 1)) {
      return isPrivateIpv4Octets(g[6] >> 8, g[6] & 0xff);
    }
    // 64:ff9b::/96 (NAT64 well-known prefix)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateIpv4Octets(g[6] >> 8, g[6] & 0xff);
    }
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function makePinnedLookup(entries) {
  return (hostname, opts, cb) => {
    const callback = typeof opts === "function" ? opts : cb;
    const all = Boolean(opts && typeof opts === "object" && opts.all);
    if (all) {
      return callback(null, entries.map((e) => ({ address: e.address, family: e.family })));
    }
    return callback(null, entries[0].address, entries[0].family);
  };
}

async function resolveSafeLookup(parsed) {
  const host = String(parsed.hostname || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) {
    throw new Error(`拒绝访问内网/回环地址: ${sanitizeUrlForLog(parsed)}`);
  }

  const ipKind = net.isIP(host);
  if (ipKind === 4 || ipKind === 6) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error(`拒绝访问内网/回环地址: ${sanitizeUrlForLog(parsed)}`);
    }
    return makePinnedLookup([{ address: host, family: ipKind }]);
  }

  const entries = await dns.promises.lookup(host, { all: true, verbatim: true });
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error(`无法解析目标主机: ${sanitizeUrlForLog(parsed)}`);
  }
  for (const entry of entries) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error(`拒绝访问解析至内网/回环的地址: ${sanitizeUrlForLog(parsed)}`);
    }
  }
  return makePinnedLookup(entries);
}

export function parseSubscriptionUserinfo(headerValue) {
  if (!headerValue || typeof headerValue !== "string") return null;
  const out = {};
  for (const part of headerValue.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const rawVal = part.slice(eq + 1).trim();
    if (!rawVal) continue;
    const val = Number(rawVal);
    if (!Number.isFinite(val) || val < 0) continue;
    if (key === "upload" || key === "download" || key === "total" || key === "expire") {
      out[key] = Math.trunc(val);
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function formatSubscriptionUserinfo(info) {
  if (!info || typeof info !== "object") return "";
  const parts = [];
  for (const key of ["upload", "download", "total", "expire"]) {
    if (typeof info[key] === "number" && Number.isFinite(info[key])) {
      parts.push(`${key}=${Math.trunc(info[key])}`);
    }
  }
  return parts.join("; ");
}

function isMaxOutputLimitError(err) {
  return Boolean(
    err &&
    (err.code === "ERR_BUFFER_TOO_LARGE" ||
      /maxOutputLength|Cannot create a Buffer larger/i.test(String(err.message || "")))
  );
}

function decompressBody(buffer, encoding, maxBytes) {
  const encodings = String(encoding || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (encodings.length === 0) return buffer;

  let cur = buffer;
  const zlibOpts = { maxOutputLength: maxBytes };
  try {
    for (let i = encodings.length - 1; i >= 0; i -= 1) {
      const enc = encodings[i];
      if (enc === "identity") continue;
      if (enc === "gzip" || enc === "x-gzip") {
        cur = zlib.gunzipSync(cur, zlibOpts);
      } else if (enc === "deflate") {
        try {
          cur = zlib.inflateSync(cur, zlibOpts);
        } catch (inflateErr) {
          if (isMaxOutputLimitError(inflateErr)) throw inflateErr;
          cur = zlib.inflateRawSync(cur, zlibOpts);
        }
      } else if (enc === "br") {
        cur = zlib.brotliDecompressSync(cur, zlibOpts);
      }
    }
  } catch (err) {
    if (isMaxOutputLimitError(err)) {
      throw new Error(`订阅解压后体积超过安全上限 (${maxBytes} 字节)`);
    }
    throw err;
  }
  return cur;
}

function buildProxyAuthHeader(proxy) {
  if (!proxy.username && !proxy.password) return "";
  const auth = Buffer.from(
    `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
  ).toString("base64");
  return `Basic ${auth}`;
}

async function httpGetOnce(targetUrl, options, redirectCount = 0) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error(`非法订阅 URL: ${sanitizeUrlForLog(targetUrl)}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`不支持的协议: ${parsed.protocol}`);
  }

  const ua = String(options.ua || DEFAULT_UA).trim() || DEFAULT_UA;
  const totalTimeoutMs = Math.max(100, Number(options.timeoutMs || 15000));
  const deadlineAt = options._deadlineAt || (Date.now() + totalTimeoutMs);
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) {
    throw new Error(`请求超时 (${totalTimeoutMs}ms)`);
  }

  const maxBytes = options.maxPayloadBytes || 4 * 1024 * 1024;
  const proxyUrl = String(options.proxyUrl || "").trim();
  const allowPrivateFetch = Boolean(options.allowPrivateFetch);

  let proxy = null;
  if (proxyUrl) {
    try {
      proxy = new URL(proxyUrl);
    } catch {
      throw new Error(`无效的代理地址: ${sanitizeUrlForLog(proxyUrl)}`);
    }
    if (proxy.protocol !== "http:") {
      throw new Error(`不支持的代理协议: ${proxy.protocol}（仅支持 http:// 代理）`);
    }
  }

  // 直连模式（无 PROXY_URL）默认执行 SSRF IP/DNS 校验；允许 PROXY_URL 指向回环/本地代理
  const safeLookup = !proxy && !allowPrivateFetch ? await resolveSafeLookup(parsed) : undefined;

  const headers = {
    "User-Agent": ua,
    Accept: "*/*",
    "Accept-Encoding": "gzip, deflate, br"
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeReq = null;
    let activeRes = null;
    let activeConnectReq = null;
    let activeSocket = null;

    const cleanupTimer = () => {
      clearTimeout(deadlineTimer);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      try { if (activeRes) activeRes.destroy(); } catch { /* ignore */ }
      try { if (activeReq) activeReq.destroy(); } catch { /* ignore */ }
      try { if (activeConnectReq) activeConnectReq.destroy(); } catch { /* ignore */ }
      try { if (activeSocket) activeSocket.destroy(); } catch { /* ignore */ }
      reject(err);
    };

    const succeed = (val) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      resolve(val);
    };

    const deadlineTimer = setTimeout(() => {
      fail(new Error(`请求总耗时超时 (${totalTimeoutMs}ms)`));
    }, Math.max(1, deadlineAt - Date.now()));

    const handleResponse = (res) => {
      activeRes = res;
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        res.resume();
        if (redirectCount >= MAX_REDIRECTS) {
          return fail(new Error(`重定向次数超过上限 (${MAX_REDIRECTS})`));
        }
        let nextParsed;
        try {
          nextParsed = new URL(location, parsed);
        } catch {
          return fail(new Error("非法重定向地址"));
        }
        if (nextParsed.protocol !== "http:" && nextParsed.protocol !== "https:") {
          return fail(new Error(`不支持的重定向协议: ${nextParsed.protocol}`));
        }
        if (parsed.protocol === "https:" && nextParsed.protocol === "http:" && !allowPrivateFetch) {
          return fail(new Error("拒绝从 HTTPS 重定向降级至明文 HTTP"));
        }
        cleanupTimer();
        httpGetOnce(
          nextParsed.toString(),
          Object.assign({}, options, { _deadlineAt: deadlineAt }),
          redirectCount + 1
        ).then(succeed, fail);
        return;
      }

      const contentLength = Number(res.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        return fail(new Error(`订阅响应体过大 (${contentLength} 字节，上限 ${maxBytes})`));
      }

      const chunks = [];
      let totalBytes = 0;
      res.on("data", (chunk) => {
        if (settled) return;
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          fail(new Error(`订阅响应体超过安全上限 (${maxBytes} 字节)`));
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", fail);
      res.on("end", () => {
        if (settled) return;
        try {
          const rawBuf = Buffer.concat(chunks);
          const decoded = decompressBody(rawBuf, res.headers["content-encoding"], maxBytes);
          const content = decoded.toString("utf8");
          const rawUserinfo = Array.isArray(res.headers["subscription-userinfo"])
            ? res.headers["subscription-userinfo"][0]
            : res.headers["subscription-userinfo"];
          succeed({
            status,
            content,
            userinfo: parseSubscriptionUserinfo(rawUserinfo)
          });
        } catch (err) {
          fail(err);
        }
      });
    };

    const reqRemaining = Math.max(1, deadlineAt - Date.now());

    if (proxy) {
      const proxyPort = proxy.port ? Number(proxy.port) : 80;
      const proxyAuth = buildProxyAuthHeader(proxy);

      if (parsed.protocol === "http:") {
        const proxyReqHeaders = Object.assign({}, headers, { Host: parsed.host });
        if (proxyAuth) proxyReqHeaders["Proxy-Authorization"] = proxyAuth;
        const req = http.request(
          {
            agent: false,
            hostname: proxy.hostname,
            port: proxyPort,
            method: "GET",
            path: parsed.toString(),
            headers: proxyReqHeaders,
            timeout: reqRemaining
          },
          handleResponse
        );
        activeReq = req;
        req.on("timeout", () => fail(new Error(`请求超时 (${totalTimeoutMs}ms)`)));
        req.on("error", fail);
        req.end();
        return;
      }

      // HTTPS via HTTP CONNECT tunnel
      const connectHeaders = { Host: `${parsed.hostname}:${parsed.port || 443}` };
      if (proxyAuth) connectHeaders["Proxy-Authorization"] = proxyAuth;

      const connectReq = http.request({
        agent: false,
        hostname: proxy.hostname,
        port: proxyPort,
        method: "CONNECT",
        path: `${parsed.hostname}:${parsed.port || 443}`,
        headers: connectHeaders,
        timeout: reqRemaining
      });
      activeConnectReq = connectReq;
      connectReq.on("connect", (res, socket, head) => {
        activeSocket = socket;
        if (settled) {
          socket.destroy();
          return;
        }
        if (res.statusCode !== 200) {
          return fail(new Error(`代理 CONNECT 失败: HTTP ${res.statusCode}`));
        }
        if (head && head.length > 0) {
          socket.unshift(head);
        }
        const tlsReqRemaining = Math.max(1, deadlineAt - Date.now());
        const req = https.request(
          {
            agent: false,
            socket,
            servername: parsed.hostname,
            hostname: parsed.hostname,
            port: parsed.port || 443,
            path: parsed.pathname + parsed.search,
            method: "GET",
            headers,
            timeout: tlsReqRemaining
          },
          handleResponse
        );
        activeReq = req;
        req.on("timeout", () => fail(new Error(`请求超时 (${totalTimeoutMs}ms)`)));
        req.on("error", fail);
        req.end();
      });
      connectReq.on("timeout", () => fail(new Error(`代理连接超时 (${totalTimeoutMs}ms)`)));
      connectReq.on("error", fail);
      connectReq.end();
      return;
    }

    const client = parsed.protocol === "https:" ? https : http;
    const reqOpts = {
      method: "GET",
      headers,
      timeout: reqRemaining
    };
    if (safeLookup) reqOpts.lookup = safeLookup;

    const req = client.request(parsed, reqOpts, handleResponse);
    activeReq = req;
    req.on("timeout", () => fail(new Error(`请求超时 (${totalTimeoutMs}ms)`)));
    req.on("error", fail);
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchSubscriptionText(url, options = {}) {
  const retries = Math.max(0, Number(options.retries ?? 2));
  let lastError = null;
  const startedAt = Date.now();

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await httpGetOnce(url, options);
      if (res.status >= 200 && res.status < 300) {
        return {
          ok: true,
          httpStatus: res.status,
          elapsedMs: Date.now() - startedAt,
          content: res.content,
          userinfo: res.userinfo,
          error: ""
        };
      }
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < retries) {
      await sleep(500 * (attempt + 1));
    }
  }

  return {
    ok: false,
    httpStatus: 0,
    elapsedMs: Date.now() - startedAt,
    content: "",
    userinfo: null,
    error: String(lastError && lastError.message ? lastError.message : lastError || "拉取失败")
  };
}

function cacheFilePath(cacheDir, providerId) {
  const safeId = String(providerId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(cacheDir, `${safeId}.json`);
}

export function readProviderSnapshot(cacheDir, providerId) {
  const file = cacheFilePath(cacheDir, providerId);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function writeProviderSnapshot(cacheDir, providerId, snapshot) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = cacheFilePath(cacheDir, providerId);
  const tmp = `${file}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(snapshot), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

export async function fetchAllProviders(providers, options = {}) {
  const list = Array.isArray(providers) ? providers : [];
  const concurrency = Math.max(1, Number(options.concurrency || 3));
  const customFetch = typeof options.fetchFn === "function" ? options.fetchFn : fetchSubscriptionText;

  const results = new Array(list.length);
  let cursor = 0;

  async function worker() {
    while (cursor < list.length) {
      const idx = cursor;
      cursor += 1;
      const prov = list[idx];
      const res = await customFetch(prov.url, {
        ua: prov.ua || DEFAULT_UA,
        timeoutMs: options.timeoutMs,
        maxPayloadBytes: options.maxPayloadBytes,
        retries: options.retries,
        proxyUrl: options.proxyUrl,
        allowPrivateFetch: options.allowPrivateFetch
      });
      results[idx] = { provider: prov, fetchResult: res };
    }
  }

  const workerCount = Math.min(concurrency, Math.max(1, list.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
