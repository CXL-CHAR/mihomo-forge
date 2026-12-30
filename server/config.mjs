// ============================================================
// Mihomo Forge Server — 运行时配置加载与校验（1G 内存低占用预设）
// ============================================================
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";

const VALID_LOG_LEVELS = ["silent", "error", "warning", "info", "debug"];

function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseBool(raw, fallback) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === "1" || s === "true" || s === "yes" || s === "on") return true;
  if (s === "0" || s === "false" || s === "no" || s === "off") return false;
  return fallback;
}

function parseLogLevel(raw, fallback = "error") {
  const s = String(raw == null ? "" : raw).trim().toLowerCase();
  return VALID_LOG_LEVELS.includes(s) ? s : fallback;
}

export function loadServerConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || "./data");
  const projectPath = path.resolve(env.PROJECT_PATH || path.join(dataDir, "project.json"));
  const nikkiProjectPath = path.resolve(env.NIKKI_PROJECT_PATH || path.join(dataDir, "nikki-project.json"));
  const cacheDir = path.join(dataDir, "cache");
  const outDir = path.join(dataDir, "published");
  const tmpDir = path.join(dataDir, "tmp");

  const subToken = String(env.SUB_TOKEN || "").trim();
  const adminToken = String(env.ADMIN_TOKEN || "").trim();

  const userinfoModeRaw = String(env.USERINFO_MODE || "sum").trim().toLowerCase();
  const userinfoMode = ["sum", "primary", "off"].includes(userinfoModeRaw) ? userinfoModeRaw : "sum";

  const targetsRaw = String(env.BUILD_TARGETS || "mihomo,nikki").trim();
  const targets = Array.from(new Set(
    targetsRaw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => ["mihomo", "nikki"].includes(s))
  ));

  const nikkiTopProxyDomains = Array.from(new Set(
    String(env.NIKKI_TOP_PROXY_DOMAINS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  ));

  return {
    host: String(env.HOST || "0.0.0.0").trim(),
    port: parsePositiveInt(env.PORT, 8080),
    subToken,
    adminToken,
    dataDir,
    projectPath,
    nikkiProjectPath,
    cacheDir,
    outDir,
    tmpDir,
    scheduleTime: String(env.SCHEDULE_TIME || "04:00").trim(),
    tz: String(env.TZ || "Asia/Shanghai").trim(),
    updateIntervalHours: parsePositiveInt(env.UPDATE_INTERVAL_HOURS, 24),
    // 低内存默认串行拉取与逐源解析（1），避免多份原始订阅同时常驻 V8 堆
    fetchConcurrency: parsePositiveInt(env.FETCH_CONCURRENCY, 1),
    fetchTimeoutMs: parsePositiveInt(env.FETCH_TIMEOUT_MS, 15000),
    fetchRetries: parsePositiveInt(env.FETCH_RETRIES, 2),
    maxPayloadBytes: parsePositiveInt(env.MAX_PAYLOAD_BYTES, 4 * 1024 * 1024),
    allowPrivateFetch: parseBool(env.ALLOW_PRIVATE_FETCH, false),
    proxyUrl: String(env.PROXY_URL || "").trim(),
    mihomoBin: String(env.MIHOMO_BIN || "mihomo").trim(),
    // 限制 mihomo -t 子进程 Go 运行时内存上限，防止 1G 机器 OOM
    mihomoMemLimit: String(env.MIHOMO_MEM_LIMIT || "256MiB").trim(),
    mihomoGogc: String(env.MIHOMO_GOGC || "50").trim(),
    skipMihomoVerify: parseBool(env.SKIP_MIHOMO_VERIFY, false),
    logLevel: parseLogLevel(env.LOG_LEVEL, "error"),
    userinfoMode,
    primaryProviderId: String(env.PRIMARY_PROVIDER_ID || "").trim(),
    webhookUrl: String(env.WEBHOOK_URL || "").trim(),
    subFileName: String(env.SUB_FILENAME || "mihomo-forge.yaml").trim(),
    nikkiSubFileName: String(env.NIKKI_SUB_FILENAME || "mihomo-forge-nikki.yaml").trim(),
    subPublicOrigin: String(env.SUB_PUBLIC_ORIGIN || "").trim().replace(/\/+$/, ""),
    nikkiTopProxyDomains,
    targets: targets.length > 0 ? targets : ["mihomo", "nikki"]
  };
}

export function ensureDataDirs(config) {
  for (const dir of [config.dataDir, config.cacheDir, config.outDir, config.tmpDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function safeTokenEqual(actual, expected) {
  if (!actual || !expected) return false;
  const a = crypto.createHash("sha256").update(String(actual), "utf8").digest();
  const b = crypto.createHash("sha256").update(String(expected), "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}
