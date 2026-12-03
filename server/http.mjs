// ============================================================
// Mihomo Forge Server — 极简鉴权 HTTP 订阅分发与 Web 控制台服务（零框架依赖）
// ============================================================
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  defaultProject,
  normalizeProject,
  validateProject
} from "../src/engine.mjs";
import { safeTokenEqual, ensureDataDirs } from "./config.mjs";
import { readPublishedMeta, runBuildPipeline, isBuildRunning } from "./pipeline.mjs";
import { parseImportedNikkiProject, summarizeNikkiProject } from "./nikki-project.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_HTML_PATH = path.join(HERE, "public", "admin.html");
const MAX_ADMIN_BODY_BYTES = 4 * 1024 * 1024;

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload)
  });
  res.end(payload);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text)
  });
  res.end(text);
}

function extractBearerToken(req) {
  const auth = String(req.headers.authorization || "").trim();
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  return String(req.headers["x-admin-token"] || "").trim();
}

function readJsonBody(req, maxBytes = MAX_ADMIN_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error(`请求体超过安全上限 (${maxBytes} 字节)`));
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(JSON.parse(text));
      } catch (err) {
        reject(new Error(`JSON 解析失败: ${err && err.message ? err.message : err}`));
      }
    });
  });
}

function loadOrCreateProject(projectPath) {
  if (!fs.existsSync(projectPath)) {
    return { exists: false, project: normalizeProject(defaultProject()) };
  }
  const raw = JSON.parse(fs.readFileSync(projectPath, "utf8"));
  return { exists: true, project: normalizeProject(raw) };
}

function loadNikkiProjectIfExists(nikkiProjectPath, fallbackClientProject) {
  if (!nikkiProjectPath || !fs.existsSync(nikkiProjectPath)) {
    return { exists: false, project: null, summary: null };
  }
  const raw = JSON.parse(fs.readFileSync(nikkiProjectPath, "utf8"));
  const parsed = parseImportedNikkiProject(raw, fallbackClientProject);
  return {
    exists: true,
    project: parsed.project,
    summary: summarizeNikkiProject(parsed.project)
  };
}

function saveProjectAtomic(filePath, projectObj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, `${filePath}.bak`);
  }
  const tmp = `${filePath}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(projectObj, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

export function createSubscriptionServer(config, hooks = {}) {
  return http.createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = urlObj.pathname;

    // 1) 容器健康检查（无敏感信息）
    if (method === "GET" && pathname === "/healthz") {
      const meta = readPublishedMeta(config.outDir);
      return sendJson(res, 200, {
        ok: true,
        ready: Boolean(meta),
        building: isBuildRunning(),
        builtAt: meta ? meta.builtAt : null
      });
    }

    // 2) Web 控制台静态外壳：GET /admin 或 /admin/（不含任何敏感数据，所有数据均走 Bearer 鉴权 API）
    if ((method === "GET" || method === "HEAD") && (pathname === "/admin" || pathname === "/admin/")) {
      if (!fs.existsSync(ADMIN_HTML_PATH)) {
        return sendText(res, 404, "Admin UI not found");
      }
      const stat = fs.statSync(ADMIN_HTML_PATH);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(stat.size)
      });
      if (method === "HEAD") return res.end();
      const stream = fs.createReadStream(ADMIN_HTML_PATH, { highWaterMark: 32 * 1024 });
      stream.on("error", () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      stream.pipe(res);
      return;
    }

    // 3) 订阅拉取路由：GET /sub/:token/:target.yaml（流式直出预压缩 .gz 或原文件）
    const subMatch = pathname.match(/^\/sub\/([^/]+)\/([a-z0-9_-]+)\.yaml$/i);
    if ((method === "GET" || method === "HEAD") && subMatch) {
      const reqToken = decodeURIComponent(subMatch[1]);
      const target = subMatch[2].toLowerCase();

      if (!config.subToken || !safeTokenEqual(reqToken, config.subToken)) {
        return sendText(res, 403, "Forbidden");
      }
      if (!config.targets.includes(target)) {
        return sendText(res, 404, `Unknown target: ${target}`);
      }

      const filePath = path.join(config.outDir, `${target}.yaml`);
      if (!fs.existsSync(filePath)) {
        if (target === "nikki" && !fs.existsSync(config.nikkiProjectPath)) {
          return sendText(res, 503, "Nikki project not configured yet");
        }
        return sendText(res, 503, "Subscription not built yet");
      }

      const meta = readPublishedMeta(config.outDir);
      const targetMeta = meta && meta.targets ? meta.targets[target] : null;
      const etag = targetMeta && targetMeta.etag ? targetMeta.etag : "";

      if (etag && req.headers["if-none-match"] === etag) {
        res.writeHead(304, { ETag: etag });
        return res.end();
      }

      const acceptEncoding = String(req.headers["accept-encoding"] || "");
      const gzPath = `${filePath}.gz`;
      const usePrecompressedGz = /\bgzip\b/i.test(acceptEncoding) && fs.existsSync(gzPath);
      const servePath = usePrecompressedGz ? gzPath : filePath;
      const stat = fs.statSync(servePath);

      const downloadName = target === "nikki"
        ? (config.nikkiSubFileName || "mihomo-forge-nikki.yaml")
        : (config.subFileName || "mihomo-forge.yaml");

      const headers = {
        "Content-Type": "text/yaml; charset=utf-8",
        "Cache-Control": "no-cache",
        "Profile-Update-Interval": String(config.updateIntervalHours),
        "Content-Disposition": `attachment; filename="${downloadName}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(stat.size)
      };
      if (etag) headers.ETag = etag;
      const userinfoHeader = target === "nikki"
        ? ((meta && meta.nikkiUserinfoHeader) || (meta && meta.userinfoHeader) || "")
        : ((meta && meta.userinfoHeader) || "");
      if (userinfoHeader) {
        headers["Subscription-Userinfo"] = userinfoHeader;
      }
      if (usePrecompressedGz) {
        headers["Content-Encoding"] = "gzip";
        headers.Vary = "Accept-Encoding";
      }

      res.writeHead(200, headers);
      if (method === "HEAD") return res.end();

      const stream = fs.createReadStream(servePath, { highWaterMark: 32 * 1024 });
      stream.on("error", () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      stream.pipe(res);
      return;
    }

    // 4) 管理 API：均需 ADMIN_TOKEN 鉴权
    const isAdminApi =
      pathname === "/admin/status" ||
      pathname === "/admin/refresh" ||
      pathname === "/admin/project" ||
      pathname === "/admin/nikki-project";

    if (isAdminApi) {
      const adminToken = extractBearerToken(req);
      if (!config.adminToken || !safeTokenEqual(adminToken, config.adminToken)) {
        return sendJson(res, 401, { ok: false, error: "Unauthorized" });
      }

      if (method === "GET" && pathname === "/admin/status") {
        const meta = readPublishedMeta(config.outDir);
        const mem = process.memoryUsage();
        const subPaths = config.subToken
          ? Object.fromEntries(config.targets.map((t) => [t, `/sub/${encodeURIComponent(config.subToken)}/${t}.yaml`]))
          : {};
        let nikkiInfo = { exists: false, summary: null };
        try {
          const clientLoaded = fs.existsSync(config.projectPath)
            ? loadOrCreateProject(config.projectPath).project
            : null;
          const loaded = loadNikkiProjectIfExists(config.nikkiProjectPath, clientLoaded);
          nikkiInfo = { exists: loaded.exists, summary: loaded.summary };
        } catch {
          nikkiInfo = { exists: fs.existsSync(config.nikkiProjectPath), summary: null };
        }
        return sendJson(res, 200, {
          ok: true,
          building: isBuildRunning(),
          scheduleTime: config.scheduleTime,
          tz: config.tz,
          logLevel: config.logLevel,
          targets: config.targets,
          subOrigin: config.subPublicOrigin || "",
          subPaths,
          nikkiProject: nikkiInfo,
          memoryMb: {
            rss: Math.round(mem.rss / 1024 / 1024),
            heapUsed: Math.round(mem.heapUsed / 1024 / 1024)
          },
          meta
        });
      }

      if (method === "GET" && pathname === "/admin/project") {
        try {
          const loaded = loadOrCreateProject(config.projectPath);
          const report = validateProject(loaded.project) || {};
          return sendJson(res, 200, {
            ok: true,
            exists: loaded.exists,
            project: loaded.project,
            errors: Array.isArray(report.errors) ? report.errors : [],
            warnings: Array.isArray(report.warnings) ? report.warnings : []
          });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: String(err && err.message ? err.message : err)
          });
        }
      }

      if (method === "PUT" && pathname === "/admin/project") {
        try {
          ensureDataDirs(config);
          const body = await readJsonBody(req);
          const rawProject = body && typeof body === "object" && body.project ? body.project : body;
          if (!rawProject || typeof rawProject !== "object" || Array.isArray(rawProject)) {
            return sendJson(res, 400, { ok: false, error: "请求体必须是合法的 project JSON 对象" });
          }
          const normalized = normalizeProject(rawProject);
          const report = validateProject(normalized) || {};
          const errors = Array.isArray(report.errors) ? report.errors : [];
          const warnings = Array.isArray(report.warnings) ? report.warnings : [];
          if (errors.length > 0) {
            return sendJson(res, 400, {
              ok: false,
              error: `配置校验未通过 (${errors.length} 个错误)`,
              errors,
              warnings
            });
          }

          saveProjectAtomic(config.projectPath, normalized);

          const shouldRefresh = urlObj.searchParams.get("refresh") === "1" || urlObj.searchParams.get("refresh") === "true";
          let meta = null;
          if (shouldRefresh) {
            meta = await runBuildPipeline(config, hooks);
          }

          return sendJson(res, 200, {
            ok: true,
            saved: true,
            refreshed: shouldRefresh,
            project: normalized,
            warnings,
            meta
          });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: String(err && err.message ? err.message : err)
          });
        }
      }

      if (method === "GET" && pathname === "/admin/nikki-project") {
        try {
          const clientLoaded = fs.existsSync(config.projectPath)
            ? loadOrCreateProject(config.projectPath).project
            : null;
          const loaded = loadNikkiProjectIfExists(config.nikkiProjectPath, clientLoaded);
          if (!loaded.exists) {
            return sendJson(res, 200, {
              ok: true,
              exists: false,
              project: null,
              summary: null,
              errors: [],
              warnings: []
            });
          }
          const report = validateProject(loaded.project) || {};
          return sendJson(res, 200, {
            ok: true,
            exists: true,
            project: loaded.project,
            summary: loaded.summary,
            errors: Array.isArray(report.errors) ? report.errors : [],
            warnings: Array.isArray(report.warnings) ? report.warnings : []
          });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: String(err && err.message ? err.message : err)
          });
        }
      }

      if (method === "PUT" && pathname === "/admin/nikki-project") {
        try {
          ensureDataDirs(config);
          const body = await readJsonBody(req);
          const rawProject = body && typeof body === "object" && body.project ? body.project : body;
          const clientLoaded = fs.existsSync(config.projectPath)
            ? loadOrCreateProject(config.projectPath).project
            : null;

          let parsed;
          try {
            parsed = parseImportedNikkiProject(rawProject, clientLoaded);
          } catch (parseErr) {
            return sendJson(res, 400, {
              ok: false,
              error: String(parseErr && parseErr.message ? parseErr.message : parseErr)
            });
          }

          const report = validateProject(parsed.project) || {};
          const errors = Array.isArray(report.errors) ? report.errors : [];
          const warnings = Array.isArray(report.warnings) ? report.warnings : [];
          if (errors.length > 0) {
            return sendJson(res, 400, {
              ok: false,
              error: `Nikki 工程校验未通过 (${errors.length} 个错误)`,
              errors,
              warnings
            });
          }

          saveProjectAtomic(config.nikkiProjectPath, parsed.project);

          const shouldRefresh = urlObj.searchParams.get("refresh") === "1" || urlObj.searchParams.get("refresh") === "true";
          let meta = null;
          if (shouldRefresh) {
            meta = await runBuildPipeline(config, hooks);
          }

          return sendJson(res, 200, {
            ok: true,
            saved: true,
            importKind: parsed.kind,
            refreshed: shouldRefresh,
            project: parsed.project,
            summary: summarizeNikkiProject(parsed.project),
            warnings,
            meta
          });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: String(err && err.message ? err.message : err)
          });
        }
      }

      if (method === "DELETE" && pathname === "/admin/nikki-project") {
        try {
          ensureDataDirs(config);
          const existed = fs.existsSync(config.nikkiProjectPath);
          if (existed) {
            fs.copyFileSync(config.nikkiProjectPath, `${config.nikkiProjectPath}.bak`);
            fs.rmSync(config.nikkiProjectPath, { force: true });
          }
          fs.rmSync(path.join(config.outDir, "nikki.yaml"), { force: true });
          fs.rmSync(path.join(config.outDir, "nikki.yaml.gz"), { force: true });

          const shouldRefresh = urlObj.searchParams.get("refresh") === "1" || urlObj.searchParams.get("refresh") === "true";
          let meta = null;
          if (shouldRefresh && config.targets.includes("mihomo") && fs.existsSync(config.projectPath)) {
            meta = await runBuildPipeline(config, hooks);
          }

          return sendJson(res, 200, {
            ok: true,
            deleted: existed,
            refreshed: Boolean(meta),
            meta
          });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: String(err && err.message ? err.message : err)
          });
        }
      }

      if (method === "POST" && pathname === "/admin/refresh") {
        try {
          const meta = await runBuildPipeline(config, hooks);
          return sendJson(res, 200, { ok: true, meta });
        } catch (err) {
          return sendJson(res, 500, {
            ok: false,
            error: String(err && err.message ? err.message : err)
          });
        }
      }
    }

    return sendText(res, 404, "Not Found");
  });
}
