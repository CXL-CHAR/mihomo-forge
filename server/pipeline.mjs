// ============================================================
// Mihomo Forge Server — 订阅全量构建流水线（客户端 mihomo + Nikki 专用工程独立构建）
// 逐源低内存拉取（跨目标 URL 去重）→ 扁平化渲染 → 异步 mihomo -t 真机预检 → 预压缩 → 原子发布
// ============================================================
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import {
  VERSION,
  normalizeProject,
  validateProject,
  buildFlattenedFullConfig,
  buildFlattenedNikkiConfig
} from "../src/engine.mjs";
import { ensureDataDirs } from "./config.mjs";
import { formatSubscriptionUserinfo } from "./fetcher.mjs";
import { fetchAndAssembleBundle, fetchAndAssembleNikkiBundle } from "./bundle.mjs";
import { parseImportedNikkiProject, summarizeNikkiProject } from "./nikki-project.mjs";
import { verifyWithMihomo, writeTempYaml } from "./verifier.mjs";

const WEBHOOK_TIMEOUT_MS = 10000;

let activeBuildPromise = null;
let pendingBuild = null;

async function sendWebhookNotification(webhookUrl, payload) {
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS)
    });
  } catch (err) {
    console.error(`[webhook] 发送通知失败: ${err && err.message ? err.message : err}`);
  }
}

function loadClientProjectFromDisk(projectPath) {
  if (!fs.existsSync(projectPath)) {
    throw new Error(`找不到客户端工程配置文件: ${projectPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(projectPath, "utf8"));
  const report = validateProject(raw) || {};
  const errors = Array.isArray(report.errors) ? report.errors : [];
  if (errors.length > 0) {
    throw new Error(`project.json 校验失败 (${errors.length} 个错误): ${errors.join("; ")}`);
  }
  const project = normalizeProject(raw);
  return { project, projectWarnings: Array.isArray(report.warnings) ? report.warnings : [] };
}

function loadNikkiProjectFromDisk(nikkiProjectPath, fallbackClientProject) {
  if (!nikkiProjectPath || !fs.existsSync(nikkiProjectPath)) {
    return null;
  }
  const raw = JSON.parse(fs.readFileSync(nikkiProjectPath, "utf8"));
  const parsed = parseImportedNikkiProject(raw, fallbackClientProject);
  const report = validateProject(parsed.rawForValidation || parsed.project) || {};
  const errors = Array.isArray(report.errors) ? report.errors : [];
  if (errors.length > 0) {
    throw new Error(`nikki-project.json 校验失败 (${errors.length} 个错误): ${errors.join("; ")}`);
  }
  return {
    project: parsed.project,
    projectWarnings: Array.isArray(report.warnings) ? report.warnings : [],
    summary: summarizeNikkiProject(parsed.project)
  };
}

function countNikkiCustomNodes(nikkiProject) {
  const members = nikkiProject && nikkiProject.nikki && Array.isArray(nikkiProject.nikki.members)
    ? nikkiProject.nikki.members
    : [];
  const enabledMembers = members.filter((m) => m && m.enabled === true);
  const anyImportedEnabled = enabledMembers.some(
    (m) => Boolean(m.importedProject && typeof m.importedProject === "object" && !Array.isArray(m.importedProject))
  );
  const anyNonImportedEnabled = enabledMembers.some(
    (m) => !(m.importedProject && typeof m.importedProject === "object" && !Array.isArray(m.importedProject))
  );
  // 与 src/engine/08-nikki.mjs buildFlattenedNikkiConfig 保持完全一致
  const emitRootProviders = !anyImportedEnabled || anyNonImportedEnabled;

  let count = emitRootProviders && Array.isArray(nikkiProject.customNodes)
    ? nikkiProject.customNodes.length
    : 0;
  for (const m of enabledMembers) {
    if (m.importedProject && Array.isArray(m.importedProject.customNodes)) {
      count += m.importedProject.customNodes.length;
    }
  }
  return count;
}

async function gzipFileStreaming(srcPath, destPath) {
  await pipeline(
    fs.createReadStream(srcPath, { highWaterMark: 32 * 1024 }),
    zlib.createGzip({ level: 6 }),
    fs.createWriteStream(destPath, { mode: 0o600 })
  );
}

function cleanupTempFiles(tempPaths) {
  for (const p of tempPaths) {
    if (p) fs.rmSync(p, { force: true });
  }
}

function removePublishedTarget(outDir, target) {
  fs.rmSync(path.join(outDir, `${target}.yaml`), { force: true });
  fs.rmSync(path.join(outDir, `${target}.yaml.gz`), { force: true });
}

function writeMetaAtomic(outDir, tmpDir, meta) {
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const metaTmp = path.join(
    tmpDir,
    `meta.json.tmp.${Date.now()}.${process.pid}.${crypto.randomBytes(4).toString("hex")}`
  );
  fs.writeFileSync(metaTmp, JSON.stringify(meta), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(metaTmp, path.join(outDir, "meta.json"));
}

export function readPublishedMeta(outDir) {
  const metaPath = path.join(outDir, "meta.json");
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch {
    return null;
  }
}

export function clearNikkiFromPublishedMeta(outDir, tmpDir) {
  const meta = readPublishedMeta(outDir);
  if (!meta || typeof meta !== "object") return null;
  const nextMeta = Object.assign({}, meta, {
    nikkiTotalNodes: 0,
    nikkiProviders: [],
    nikkiUserinfo: null,
    nikkiUserinfoHeader: "",
    nikkiSummary: null,
    targets: Object.assign({}, meta.targets || {}, {
      nikki: {
        skipped: true,
        reason: "nikki_project_missing"
      }
    })
  });
  writeMetaAtomic(outDir, tmpDir, nextMeta);
  return nextMeta;
}

async function executeBuildOnce(config, hooks = {}) {
  ensureDataDirs(config);
  const startedAt = Date.now();
  const now = hooks.now instanceof Date ? hooks.now : new Date();

  const wantsMihomo = config.targets.includes("mihomo");
  const wantsNikki = config.targets.includes("nikki");

  const sharedFetchCache = new Map();
  const stagedFiles = [];
  const tempFilesToClean = new Set();
  const targetsMeta = {};
  const allWarnings = [];
  const verifyFn = typeof hooks.verifyFn === "function" ? hooks.verifyFn : verifyWithMihomo;

  let clientLoaded = null;
  let clientAssembled = null;
  let clientTotalNodes = 0;

  let nikkiLoaded = null;
  let nikkiAssembled = null;
  let nikkiTotalNodes = 0;
  let removeStaleNikki = false;

  try {
    // 1) 构建客户端 mihomo.yaml（若启用）
    if (wantsMihomo) {
      clientLoaded = loadClientProjectFromDisk(config.projectPath);
      allWarnings.push(...clientLoaded.projectWarnings);

      clientAssembled = await fetchAndAssembleBundle(clientLoaded.project, {
        cacheDir: config.cacheDir,
        now,
        concurrency: config.fetchConcurrency,
        timeoutMs: config.fetchTimeoutMs,
        maxPayloadBytes: config.maxPayloadBytes,
        retries: config.fetchRetries,
        proxyUrl: config.proxyUrl,
        allowPrivateFetch: config.allowPrivateFetch,
        userinfoMode: config.userinfoMode,
        primaryProviderId: config.primaryProviderId,
        fetchFn: hooks.fetchFn,
        sharedFetchCache
      });
      allWarnings.push(...clientAssembled.warnings);

      const customCount = Array.isArray(clientLoaded.project.customNodes) ? clientLoaded.project.customNodes.length : 0;
      clientTotalNodes = clientAssembled.bundle.nodes.length + customCount;
      if (clientTotalNodes === 0) {
        const errMsg = "熔断中止：客户端工程所有订阅均未解析到可用节点且无自建节点，已保留线上旧版配置";
        await sendWebhookNotification(config.webhookUrl, {
          event: "build_aborted",
          message: errMsg,
          warnings: allWarnings,
          timestamp: now.toISOString()
        });
        const abortErr = new Error(errMsg);
        abortErr.webhookNotified = true;
        throw abortErr;
      }

      let yamlText = buildFlattenedFullConfig(clientLoaded.project, clientAssembled.bundle, {
        base: "mihomo",
        tun: false,
        logLevel: config.logLevel,
        now
      });
      const bytes = Buffer.byteLength(yamlText, "utf8");
      const etag = '"' + crypto.createHash("sha256").update(yamlText).digest("hex").slice(0, 16) + '"';
      const tmpPath = writeTempYaml(config.tmpDir, "mihomo", yamlText);
      const tmpGzPath = `${tmpPath}.gz`;
      tempFilesToClean.add(tmpPath);
      tempFilesToClean.add(tmpGzPath);
      yamlText = ""; // 立即释放大字符串

      const verifyRes = await verifyFn(tmpPath, {
        mihomoBin: config.mihomoBin,
        mihomoMemLimit: config.mihomoMemLimit,
        mihomoGogc: config.mihomoGogc,
        proxyUrl: config.proxyUrl,
        skipMihomoVerify: config.skipMihomoVerify
      });
      if (!verifyRes.ok) {
        throw new Error(`目标 [mihomo] 未通过 mihomo -t 校验 (exit ${verifyRes.exitCode}): ${verifyRes.output}`);
      }

      await gzipFileStreaming(tmpPath, tmpGzPath);

      stagedFiles.push({
        target: "mihomo",
        tmpPath,
        tmpGzPath,
        finalPath: path.join(config.outDir, "mihomo.yaml"),
        finalGzPath: path.join(config.outDir, "mihomo.yaml.gz")
      });
      targetsMeta.mihomo = {
        file: "mihomo.yaml",
        bytes,
        etag,
        verified: !verifyRes.skipped,
        nodeCount: clientTotalNodes
      };
    }

    // 2) 构建 Nikki 专用工程 nikki.yaml（若启用）
    if (wantsNikki) {
      let fallbackClient = clientLoaded ? clientLoaded.project : null;
      if (!fallbackClient && fs.existsSync(config.projectPath)) {
        try {
          fallbackClient = normalizeProject(JSON.parse(fs.readFileSync(config.projectPath, "utf8")));
        } catch {
          fallbackClient = null;
        }
      }

      nikkiLoaded = loadNikkiProjectFromDisk(config.nikkiProjectPath, fallbackClient);
      if (!nikkiLoaded) {
        if (!wantsMihomo) {
          throw new Error(`找不到 Nikki 专用工程文件: ${config.nikkiProjectPath}，请先在控制台「Nikki 路由器工程」导入 mihomo-forge-nikki.json`);
        }
        allWarnings.push("尚未导入 Nikki 专用工程文件 (nikki-project.json)，本次已跳过 nikki.yaml 构建");
        targetsMeta.nikki = {
          skipped: true,
          reason: "nikki_project_missing"
        };
        removeStaleNikki = true;
      } else {
        allWarnings.push(...nikkiLoaded.projectWarnings.map((w) => `[nikki] ${w}`));

        nikkiAssembled = await fetchAndAssembleNikkiBundle(nikkiLoaded.project, {
          cacheDir: config.cacheDir,
          now,
          concurrency: config.fetchConcurrency,
          timeoutMs: config.fetchTimeoutMs,
          maxPayloadBytes: config.maxPayloadBytes,
          retries: config.fetchRetries,
          proxyUrl: config.proxyUrl,
          allowPrivateFetch: config.allowPrivateFetch,
          userinfoMode: config.userinfoMode,
          primaryProviderId: config.primaryProviderId,
          fetchFn: hooks.fetchFn,
          sharedFetchCache
        });
        allWarnings.push(...nikkiAssembled.warnings.map((w) => `[nikki] ${w}`));

        const nikkiCustomCount = countNikkiCustomNodes(nikkiLoaded.project);
        nikkiTotalNodes = nikkiAssembled.bundle.nodes.length + nikkiCustomCount;
        if (nikkiTotalNodes === 0) {
          const errMsg = "熔断中止：Nikki 专用工程所有订阅均未解析到可用节点且无自建节点，已保留线上旧版配置";
          await sendWebhookNotification(config.webhookUrl, {
            event: "build_aborted",
            message: errMsg,
            warnings: allWarnings,
            timestamp: now.toISOString()
          });
          const abortErr = new Error(errMsg);
          abortErr.webhookNotified = true;
          throw abortErr;
        }

        let nikkiYaml = buildFlattenedNikkiConfig(nikkiLoaded.project, nikkiAssembled.bundle, {
          logLevel: config.logLevel,
          topProxyDomains: config.nikkiTopProxyDomains,
          now
        });
        const bytes = Buffer.byteLength(nikkiYaml, "utf8");
        const etag = '"' + crypto.createHash("sha256").update(nikkiYaml).digest("hex").slice(0, 16) + '"';
        const tmpPath = writeTempYaml(config.tmpDir, "nikki", nikkiYaml);
        const tmpGzPath = `${tmpPath}.gz`;
        tempFilesToClean.add(tmpPath);
        tempFilesToClean.add(tmpGzPath);
        nikkiYaml = "";

        const verifyRes = await verifyFn(tmpPath, {
          mihomoBin: config.mihomoBin,
          mihomoMemLimit: config.mihomoMemLimit,
          mihomoGogc: config.mihomoGogc,
          proxyUrl: config.proxyUrl,
          skipMihomoVerify: config.skipMihomoVerify
        });
        if (!verifyRes.ok) {
          throw new Error(`目标 [nikki] 未通过 mihomo -t 校验 (exit ${verifyRes.exitCode}): ${verifyRes.output}`);
        }

        await gzipFileStreaming(tmpPath, tmpGzPath);

        stagedFiles.push({
          target: "nikki",
          tmpPath,
          tmpGzPath,
          finalPath: path.join(config.outDir, "nikki.yaml"),
          finalGzPath: path.join(config.outDir, "nikki.yaml.gz")
        });
        targetsMeta.nikki = {
          file: "nikki.yaml",
          bytes,
          etag,
          verified: !verifyRes.skipped,
          nodeCount: nikkiTotalNodes
        };
      }
    }

    if (stagedFiles.length === 0) {
      throw new Error("未构建任何目标配置文件，请检查 BUILD_TARGETS 与工程文件");
    }

    // 3) 全部校验通过后再原子替换上线（含预压缩 .gz）
    for (const item of stagedFiles) {
      fs.renameSync(item.tmpPath, item.finalPath);
      tempFilesToClean.delete(item.tmpPath);
      fs.renameSync(item.tmpGzPath, item.finalGzPath);
      tempFilesToClean.delete(item.tmpGzPath);
    }
    if (removeStaleNikki) {
      removePublishedTarget(config.outDir, "nikki");
    }

    const primaryAssembled = clientAssembled || nikkiAssembled;
    const primaryTotalNodes = clientAssembled ? clientTotalNodes : nikkiTotalNodes;
    const primaryCustomCount = clientLoaded
      ? (Array.isArray(clientLoaded.project.customNodes) ? clientLoaded.project.customNodes.length : 0)
      : (nikkiLoaded ? countNikkiCustomNodes(nikkiLoaded.project) : 0);

    const meta = {
      version: VERSION,
      builtAt: now.toISOString(),
      elapsedMs: Date.now() - startedAt,
      logLevel: config.logLevel,
      totalNodes: primaryTotalNodes,
      customNodeCount: primaryCustomCount,
      hostsCount: Object.keys((primaryAssembled && primaryAssembled.bundle && primaryAssembled.bundle.extraHosts) || {}).length,
      proxyDnsCount: Object.keys((primaryAssembled && primaryAssembled.bundle && primaryAssembled.bundle.extraProxyDns) || {}).length,
      userinfo: primaryAssembled ? primaryAssembled.userinfo : null,
      userinfoHeader: formatSubscriptionUserinfo(primaryAssembled ? primaryAssembled.userinfo : null),
      providers: primaryAssembled ? primaryAssembled.providerStatuses : [],
      nikkiTotalNodes: nikkiAssembled ? nikkiTotalNodes : 0,
      nikkiProviders: nikkiAssembled ? nikkiAssembled.providerStatuses : [],
      nikkiUserinfo: nikkiAssembled ? nikkiAssembled.userinfo : null,
      nikkiUserinfoHeader: formatSubscriptionUserinfo(nikkiAssembled ? nikkiAssembled.userinfo : null),
      nikkiSummary: nikkiLoaded ? nikkiLoaded.summary : null,
      targets: targetsMeta,
      warnings: allWarnings
    };

    writeMetaAtomic(config.outDir, config.tmpDir, meta);

    const allProviderStatuses = []
      .concat(clientAssembled ? clientAssembled.providerStatuses : [])
      .concat(nikkiAssembled ? nikkiAssembled.providerStatuses : []);
    const hasStaleOrFailed = allProviderStatuses.some((p) => p.status !== "fresh");
    if (hasStaleOrFailed) {
      await sendWebhookNotification(config.webhookUrl, {
        event: "build_degraded",
        message: `订阅构建完成（存在降级或失败源），客户端 ${clientTotalNodes} 节点 / Nikki ${nikkiTotalNodes} 节点`,
        warnings: allWarnings,
        timestamp: now.toISOString()
      });
    }

    return meta;
  } catch (err) {
    cleanupTempFiles(tempFilesToClean);
    if (!(err && err.webhookNotified)) {
      await sendWebhookNotification(config.webhookUrl, {
        event: "build_failed",
        message: String(err && err.message ? err.message : err),
        warnings: allWarnings,
        timestamp: now.toISOString()
      });
    }
    throw err;
  } finally {
    sharedFetchCache.clear();
  }
}

function startBuild(config, hooks) {
  const runPromise = executeBuildOnce(config, hooks).finally(() => {
    activeBuildPromise = null;
    if (pendingBuild) {
      const next = pendingBuild;
      pendingBuild = null;
      startBuild(next.config, next.hooks).then(next.resolve, next.reject);
    }
  });
  activeBuildPromise = runPromise;
  return runPromise;
}

/**
 * 串行单飞 + 尾随重跑调度：
 * - 无在途构建：立即执行；
 * - forceNew=true（配置保存/删除后的刷新）：若当前有在途构建，排队在当前轮结束后基于最新磁盘配置再跑一轮并返回新一轮 Promise；
 * - forceNew=false（普通定时/手动刷新）：复用在途或待执行的最新构建 Promise。
 */
export function runBuildPipeline(config, hooks = {}, runOptions = {}) {
  const forceNew = Boolean(runOptions && runOptions.forceNew);
  if (!activeBuildPromise) {
    return startBuild(config, hooks);
  }
  if (!forceNew) {
    return pendingBuild ? pendingBuild.promise : activeBuildPromise;
  }
  if (pendingBuild) {
    pendingBuild.config = config;
    pendingBuild.hooks = hooks;
    return pendingBuild.promise;
  }
  let resolvePending;
  let rejectPending;
  const promise = new Promise((resolve, reject) => {
    resolvePending = resolve;
    rejectPending = reject;
  });
  pendingBuild = {
    config,
    hooks,
    promise,
    resolve: resolvePending,
    reject: rejectPending
  };
  return promise;
}

export async function waitForActiveBuild() {
  while (activeBuildPromise || pendingBuild) {
    const target = pendingBuild ? pendingBuild.promise : activeBuildPromise;
    if (!target) break;
    try {
      await target;
    } catch {
      // 调用方仅等待锁释放，不吞原构建调用方的异常
    }
  }
}

export function isBuildRunning() {
  return activeBuildPromise !== null || pendingBuild !== null;
}
