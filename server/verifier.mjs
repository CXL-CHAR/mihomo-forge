// ============================================================
// Mihomo Forge Server — 真机内核预检门禁 (mihomo -t，带 Go 内存硬限制)
// ============================================================
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function verifyWithMihomo(yamlPath, options = {}) {
  if (options.skipMihomoVerify) {
    return {
      ok: true,
      skipped: true,
      exitCode: 0,
      output: "SKIP_MIHOMO_VERIFY=true，已跳过内核预检"
    };
  }

  const bin = String(options.mihomoBin || "mihomo").trim() || "mihomo";
  const workDir = path.dirname(yamlPath);
  const childEnv = Object.assign({}, process.env, {
    GOMEMLIMIT: String(options.mihomoMemLimit || "256MiB"),
    GOGC: String(options.mihomoGogc || "50")
  });

  const res = spawnSync(bin, ["-t", "-d", workDir, "-f", yamlPath], {
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 1024 * 1024,
    env: childEnv
  });

  if (res.error) {
    return {
      ok: false,
      skipped: false,
      exitCode: -1,
      output: `无法执行 ${bin}: ${res.error.message}`
    };
  }

  const combined = [res.stdout || "", res.stderr || ""].filter(Boolean).join("\n").trim();
  return {
    ok: res.status === 0,
    skipped: false,
    exitCode: typeof res.status === "number" ? res.status : -1,
    output: combined
  };
}

export function writeTempYaml(tmpDir, fileName, content) {
  fs.mkdirSync(tmpDir, { recursive: true });
  const target = path.join(tmpDir, `${fileName}.tmp.${Date.now()}`);
  fs.writeFileSync(target, content, "utf8");
  return target;
}
