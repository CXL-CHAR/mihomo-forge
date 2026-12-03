// ============================================================
// Mihomo Forge Server — 并发订阅拉取与单源 Last-Known-Good 快照降级
// ============================================================
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import { DEFAULT_UA } from "../src/engine.mjs";

const MAX_REDIRECTS = 5;

export function parseSubscriptionUserinfo(headerValue) {
  if (!headerValue || typeof headerValue !== "string") return null;
  const out = {};
  for (const part of headerValue.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = Number(part.slice(eq + 1).trim());
    if (!Number.isFinite(val)) continue;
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

function decompressBody(buffer, encoding) {
  const enc = String(encoding || "").trim().toLowerCase();
  if (!enc || enc === "identity") return buffer;
  if (enc === "gzip") return zlib.gunzipSync(buffer);
  if (enc === "deflate") return zlib.inflateSync(buffer);
  if (enc === "br") return zlib.brotliDecompressSync(buffer);
  return buffer;
}

function httpGetOnce(targetUrl, options, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return reject(new Error(`非法订阅 URL: ${targetUrl}`));
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return reject(new Error(`不支持的协议: ${parsed.protocol}`));
    }

    const ua = String(options.ua || DEFAULT_UA).trim() || DEFAULT_UA;
    const timeoutMs = options.timeoutMs || 15000;
    const maxBytes = options.maxPayloadBytes || 4 * 1024 * 1024;
    const proxyUrl = String(options.proxyUrl || "").trim();

    const headers = {
      "User-Agent": ua,
      Accept: "*/*",
      "Accept-Encoding": "gzip, deflate, br"
    };

    const handleResponse = (res) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        res.resume();
        if (redirectCount >= MAX_REDIRECTS) {
          return reject(new Error(`重定向次数超过上限 (${MAX_REDIRECTS})`));
        }
        const nextUrl = new URL(location, parsed).toString();
        return httpGetOnce(nextUrl, options, redirectCount + 1).then(resolve, reject);
      }

      const contentLength = Number(res.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        res.destroy();
        return reject(new Error(`订阅响应体过大 (${contentLength} 字节，上限 ${maxBytes})`));
      }

      const chunks = [];
      let totalBytes = 0;
      res.on("data", (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          res.destroy();
          reject(new Error(`订阅响应体超过安全上限 (${maxBytes} 字节)`));
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const rawBuf = Buffer.concat(chunks);
          const decoded = decompressBody(rawBuf, res.headers["content-encoding"]);
          const content = decoded.toString("utf8");
          const rawUserinfo = Array.isArray(res.headers["subscription-userinfo"])
            ? res.headers["subscription-userinfo"][0]
            : res.headers["subscription-userinfo"];
          resolve({
            status,
            content,
            userinfo: parseSubscriptionUserinfo(rawUserinfo)
          });
        } catch (err) {
          reject(err);
        }
      });
    };

    if (proxyUrl) {
      let proxy;
      try {
        proxy = new URL(proxyUrl);
      } catch {
        return reject(new Error(`无效的代理地址: ${proxyUrl}`));
      }
      if (parsed.protocol === "http:") {
        const req = http.request(
          {
            hostname: proxy.hostname,
            port: proxy.port || 80,
            method: "GET",
            path: parsed.toString(),
            headers: Object.assign({}, headers, { Host: parsed.host }),
            timeout: timeoutMs
          },
          handleResponse
        );
        req.on("timeout", () => req.destroy(new Error(`请求超时 (${timeoutMs}ms)`)));
        req.on("error", reject);
        req.end();
        return;
      }

      // HTTPS via HTTP CONNECT tunnel
      const connectHeaders = { Host: `${parsed.hostname}:${parsed.port || 443}` };
      if (proxy.username || proxy.password) {
        const auth = Buffer.from(
          `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
        ).toString("base64");
        connectHeaders["Proxy-Authorization"] = `Basic ${auth}`;
      }
      const connectReq = http.request({
        hostname: proxy.hostname,
        port: proxy.port || 8080,
        method: "CONNECT",
        path: `${parsed.hostname}:${parsed.port || 443}`,
        headers: connectHeaders,
        timeout: timeoutMs
      });
      connectReq.on("connect", (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          return reject(new Error(`代理 CONNECT 失败: HTTP ${res.statusCode}`));
        }
        const req = https.request(
          {
            socket,
            servername: parsed.hostname,
            hostname: parsed.hostname,
            port: parsed.port || 443,
            path: parsed.pathname + parsed.search,
            method: "GET",
            headers,
            timeout: timeoutMs
          },
          handleResponse
        );
        req.on("timeout", () => req.destroy(new Error(`请求超时 (${timeoutMs}ms)`)));
        req.on("error", reject);
        req.end();
      });
      connectReq.on("timeout", () => connectReq.destroy(new Error(`代理连接超时 (${timeoutMs}ms)`)));
      connectReq.on("error", reject);
      connectReq.end();
      return;
    }

    const client = parsed.protocol === "https:" ? https : http;
    const req = client.request(
      parsed,
      { method: "GET", headers, timeout: timeoutMs },
      handleResponse
    );
    req.on("timeout", () => req.destroy(new Error(`请求超时 (${timeoutMs}ms)`)));
    req.on("error", reject);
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
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(snapshot), "utf8");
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
        proxyUrl: options.proxyUrl
      });
      results[idx] = { provider: prov, fetchResult: res };
    }
  }

  const workerCount = Math.min(concurrency, Math.max(1, list.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
