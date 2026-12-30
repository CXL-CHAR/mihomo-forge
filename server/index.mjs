#!/usr/bin/env node
// ============================================================
// Mihomo Forge Server — 服务端入口
// 用法:
//   node server/index.mjs          启动定时更新 + HTTP 订阅分发服务
//   node server/index.mjs --once   仅执行一次全量拉取与构建后退出（适合外部 cron）
// ============================================================
import { loadServerConfig, ensureDataDirs } from "./config.mjs";
import { runBuildPipeline, readPublishedMeta, waitForActiveBuild } from "./pipeline.mjs";
import { createSubscriptionServer } from "./http.mjs";
import { startDailyScheduler } from "./scheduler.mjs";

const SHUTDOWN_FORCE_MS = 8000;
const onceMode = process.argv.includes("--once");
const config = loadServerConfig(process.env);
ensureDataDirs(config);

async function triggerBuild(reason) {
  console.log(`[forge-server] 开始构建订阅 (${reason})...`);
  try {
    const meta = await runBuildPipeline(config);
    const nikkiPart = meta.targets && meta.targets.nikki && !meta.targets.nikki.skipped
      ? `，Nikki=${meta.nikkiTotalNodes} 节点`
      : "";
    console.log(
      `[forge-server] 构建成功：客户端 ${meta.totalNodes} 个节点${nikkiPart}，hosts=${meta.hostsCount}，proxyDns=${meta.proxyDnsCount}，耗时 ${meta.elapsedMs}ms`
    );
    if (meta.warnings.length > 0) {
      for (const w of meta.warnings) console.warn(`[forge-server] warning: ${w}`);
    }
    return true;
  } catch (err) {
    console.error(`[forge-server] 构建失败: ${err && err.message ? err.message : err}`);
    return false;
  }
}

async function main() {
  if (onceMode) {
    const abortOnce = (signal) => {
      console.log(`[forge-server] 收到 ${signal}，正在退出...`);
      process.exit(128 + (signal === "SIGINT" ? 2 : 15));
    };
    process.on("SIGTERM", () => abortOnce("SIGTERM"));
    process.on("SIGINT", () => abortOnce("SIGINT"));
    const ok = await triggerBuild("cli --once");
    process.exit(ok ? 0 : 1);
  }

  if (!config.subToken) {
    console.warn("[forge-server] 警告: 未设置 SUB_TOKEN，/sub/ 拉取接口将拒绝所有请求！");
  }

  const stopScheduler = startDailyScheduler({
    scheduleTime: config.scheduleTime,
    tz: config.tz,
    onTrigger: (dateKey) => triggerBuild(`daily schedule ${dateKey} ${config.scheduleTime} ${config.tz}`)
  });

  const server = createSubscriptionServer(config);
  let shuttingDown = false;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[forge-server] 收到 ${signal}，正在优雅退出...`);
    stopScheduler();

    const forceTimer = setTimeout(() => {
      console.warn("[forge-server] 优雅退出超时，强制结束进程");
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      process.exit(0);
    }, SHUTDOWN_FORCE_MS);
    if (typeof forceTimer.unref === "function") forceTimer.unref();

    const serverClosed = new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
    });

    Promise.allSettled([serverClosed, waitForActiveBuild()]).finally(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.removeListener("error", reject);
      console.log(
        `[forge-server] 已启动 http://${config.host}:${config.port} | 每日 ${config.scheduleTime} (${config.tz}) 自动更新 | 目标: ${config.targets.join(",")}`
      );
      resolve();
    });
  });

  // 启动预热在 HTTP 服务就绪后异步触发，避免阻塞 /healthz 与 /admin 可用性及信号处理
  if (!readPublishedMeta(config.outDir)) {
    void triggerBuild("startup warmup");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
