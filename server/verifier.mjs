// ============================================================
// Mihomo Forge Server — 异步真机内核预检门禁 (mihomo -t，带 Go 内存硬限制)
// ============================================================
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 30000;
const KILL_GRACE_MS = 3000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

function buildMinimalChildEnv(options) {
  const env = {
    PATH: process.env.PATH || "",
    HOME: process.env.HOME || process.env.USERPROFILE || "",
    GOMEMLIMIT: String(options.mihomoMemLimit || "256MiB"),
    GOGC: String(options.mihomoGogc || "50")
  };
  if (process.env.TZ) env.TZ = process.env.TZ;
  if (process.platform === "win32") {
    if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
    if (process.env.COMSPEC) env.COMSPEC = process.env.COMSPEC;
    if (process.env.TEMP) env.TEMP = process.env.TEMP;
    if (process.env.TMP) env.TMP = process.env.TMP;
  }
  const proxyUrl = String(options.proxyUrl || "").trim();
  if (proxyUrl) {
    env.HTTP_PROXY = proxyUrl;
    env.HTTPS_PROXY = proxyUrl;
    env.http_proxy = proxyUrl;
    env.https_proxy = proxyUrl;
  }
  return env;
}

export function verifyWithMihomo(yamlPath, options = {}) {
  if (options.skipMihomoVerify) {
    return Promise.resolve({
      ok: true,
      skipped: true,
      exitCode: 0,
      signal: null,
      output: "SKIP_MIHOMO_VERIFY=true，已跳过内核预检"
    });
  }

  const bin = String(options.mihomoBin || "mihomo").trim() || "mihomo";
  const workDir = path.dirname(yamlPath);
  const timeoutMs = Math.max(500, Number(options.timeoutMs || DEFAULT_TIMEOUT_MS));
  const childEnv = buildMinimalChildEnv(options);

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let killTimer = null;
    let capturedBytes = 0;
    let truncated = false;
    const stdoutChunks = [];
    const stderrChunks = [];

    const child = spawn(bin, ["-t", "-d", workDir, "-f", yamlPath], {
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"]
    });

    const appendChunk = (target, chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (capturedBytes >= MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - capturedBytes;
      if (buf.length > remaining) {
        target.push(buf.subarray(0, remaining));
        capturedBytes += remaining;
        truncated = true;
      } else {
        target.push(buf);
        capturedBytes += buf.length;
      }
    };

    if (child.stdout) child.stdout.on("data", (c) => appendChunk(stdoutChunks, c));
    if (child.stderr) child.stderr.on("data", (c) => appendChunk(stderrChunks, c));

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolve(result);
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, KILL_GRACE_MS);
      if (typeof killTimer.unref === "function") killTimer.unref();
    }, timeoutMs);
    if (typeof timeoutTimer.unref === "function") timeoutTimer.unref();

    child.on("error", (err) => {
      finish({
        ok: false,
        skipped: false,
        exitCode: -1,
        signal: null,
        output: `无法执行 ${bin}: ${err.message}`
      });
    });

    child.on("close", (code, signal) => {
      const stdoutText = Buffer.concat(stdoutChunks).toString("utf8").trim();
      const stderrText = Buffer.concat(stderrChunks).toString("utf8").trim();
      const parts = [stdoutText, stderrText].filter(Boolean);
      if (truncated) parts.push("[输出已截断]");
      if (timedOut) {
        parts.push(`[执行超时 ${timeoutMs}ms，已终止进程${signal ? ` (${signal})` : ""}]`);
      } else if (signal) {
        parts.push(`[进程被信号终止: ${signal}]`);
      }
      finish({
        ok: !timedOut && code === 0 && !signal,
        skipped: false,
        exitCode: typeof code === "number" ? code : -1,
        signal: signal || null,
        output: parts.join("\n").trim()
      });
    });
  });
}

export function writeTempYaml(tmpDir, fileName, content) {
  fs.mkdirSync(tmpDir, { recursive: true });
  const target = path.join(
    tmpDir,
    `${fileName}.tmp.${Date.now()}.${process.pid}.${crypto.randomBytes(4).toString("hex")}`
  );
  fs.writeFileSync(target, content, { encoding: "utf8", mode: 0o600 });
  return target;
}
