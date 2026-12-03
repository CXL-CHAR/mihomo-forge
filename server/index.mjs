#!/usr/bin/env node
// ============================================================
// Mihomo Forge Server — 服务端入口
// 用法:
//   node server/index.mjs          启动定时更新 + HTTP 订阅分发服务
//   node server/index.mjs --once   仅执行一次全量拉取与构建后退出（适合外部 cron）
// ============================================================
import { loadServerConfig, ensureDataDirs } from "./config.mjs";
import { runBuildPipeline, readPublishedMeta } from "./pipeline.mjs";
import { createSubscriptionServer } from "./http.mjs";
import { startDailyScheduler } from "./scheduler.mjs";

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
    const ok = await triggerBuild("cli --once");
    process.exit(ok ? 0 : 1);
  }

  if (!config.subToken) {
    console.warn("[forge-server] 警告: 未设置 SUB_TOKEN，/sub/ 拉取接口将拒绝所有请求！");
  }

  // 启动预热：若尚无已发布产物，立即触发一次构建
  if (!readPublishedMeta(config.outDir)) {
    await triggerBuild("startup warmup");
  }

  const stopScheduler = startDailyScheduler({
    scheduleTime: config.scheduleTime,
    tz: config.tz,
    onTrigger: (dateKey) => triggerBuild(`daily schedule ${dateKey} ${config.scheduleTime} ${config.tz}`)
  });

  const server = createSubscriptionServer(config);
  server.listen(config.port, config.host, () => {
    console.log(
      `[forge-server] 已启动 http://${config.host}:${config.port} | 每日 ${config.scheduleTime} (${config.tz}) 自动更新 | 目标: ${config.targets.join(",")}`
    );
  });

  const shutdown = (signal) => {
    console.log(`[forge-server] 收到 ${signal}，正在优雅退出...`);
    stopScheduler();
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
