import React, { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Cpu,
  HardDrive,
  Loader2,
  MonitorOff,
  RotateCcw,
  Router,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { resolveOutputFileName } from "../../store/formatters";
import type { RouterPushStage } from "../../bridge/desktop";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import { M3_EMPHASIZED } from "../../theme/motion";

interface RouterPushDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const PUSH_STAGE_META: Array<{ id: RouterPushStage; label: string; hint: string }> = [
  { id: "backup", label: "1. 远端备份", hint: "备份当前配置与 UCI 至 /tmp/mihomo-forge-backup/" },
  { id: "upload", label: "2. 传输校验", hint: "Base64 + SHA256 安全上传暂存文件" },
  { id: "precheck", label: "3. 远端 mihomo -t 预检", hint: "路由器本机校验配置，失败立即中止" },
  { id: "apply", label: "4. 原子应用与重载", hint: "原子替换配置、写入白名单 UCI 与重启 Nikki" },
  { id: "verify", label: "5. 实机回验", hint: "检查 Nikki 状态、nftables 白名单、内存与日志" }
];

export const RouterPushDialog: React.FC<RouterPushDialogProps> = ({ open, onOpenChange }) => {
  const {
    hasBridge,
    ui,
    validation,
    nikkiCarrierYaml,
    routerConfig,
    routerHealth,
    routerPushState,
    pushRouterDeploy,
    rollbackRouterDeploy,
    setRouterConnectOpen
  } = useForge();

  const [applyUci, setApplyUci] = useState(true);
  const [applyStaticDhcp, setApplyStaticDhcp] = useState(true);
  const [disableFlowOffload, setDisableFlowOffload] = useState(ui.nikki.disableFlowOffload);
  const [restartNikki, setRestartNikki] = useState(true);

  useEffect(() => {
    if (open) {
      setDisableFlowOffload(ui.nikki.disableFlowOffload);
    }
  }, [open, ui.nikki.disableFlowOffload]);

  const summary = useMemo(() => {
    const enabledMembers = ui.nikki.members.filter((m) => m.enabled);
    const whitelistIps = enabledMembers.reduce(
      (acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length,
      0
    );
    const staticDhcpCount = enabledMembers.reduce(
      (acc, m) => acc + m.devices.filter((d) => d.staticDhcp && d.mac.trim() && d.ip.trim()).length,
      0
    );
    const fileName = resolveOutputFileName("nikki", ui.nikki);
    const targetPath =
      ui.nikki.profileMode === "mixin"
        ? "/etc/nikki/mixin.yaml"
        : `/etc/nikki/profiles/${fileName}`;
    return {
      enabledMembers: enabledMembers.length,
      whitelistIps,
      staticDhcpCount,
      fileName,
      targetPath
    };
  }, [ui.nikki]);

  const handleStartPush = () => {
    pushRouterDeploy({
      applyUci,
      applyStaticDhcp,
      disableFlowOffload,
      restartNikki
    });
  };

  const hasProgressOrResult =
    routerPushState.inFlight ||
    routerPushState.result !== null ||
    PUSH_STAGE_META.some((s) => routerPushState.stages[s.id].status !== "idle");

  const activeBackupId = routerPushState.result?.backupId || routerPushState.lastBackupId;

  const stageProgress = useMemo(() => {
    let doneCount = 0;
    let hasError = false;
    let hasRunning = false;
    for (const s of PUSH_STAGE_META) {
      const st = routerPushState.stages[s.id].status;
      if (st === "done") doneCount++;
      else if (st === "error") hasError = true;
      else if (st === "running") hasRunning = true;
    }
    const pct = Math.min(
      100,
      Math.round(((doneCount + (hasRunning ? 0.45 : 0)) / PUSH_STAGE_META.length) * 100)
    );
    return { doneCount, hasError, hasRunning, pct };
  }, [routerPushState.stages]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={__ROUTER_EDITION__ ? "一键备份并应用到本机路由器" : "一键推送并安全应用到路由器"}
      description={
        __ROUTER_EDITION__
          ? "全程 5 阶段声明式原子应用：本机压缩快照 → 写入校验 → GOGC=20 低内存 mihomo -t 预检 → 原生 UCI 提交与重启 → 实机回验；预检不通过绝不改动线上配置。"
          : "全程 5 阶段事务式部署：自动备份 → SHA256 传输 → 远端 mihomo -t 预检 → 原子替换 → 实机回验；预检不通过绝不改动线上配置。"
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-3.5">
        {!__ROUTER_EDITION__ && !hasBridge && (
          <div className="rounded-[12px] border border-warning/30 bg-warning-container/40 p-3.5 flex items-start gap-2.5 text-xs">
            <MonitorOff className="h-4 w-4 text-warning shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-on-warning-container">
                离线网页版不支持一键 SSH 推送
              </div>
              <p className="text-[11.5px] text-[var(--mf-ink-secondary)]">
                请使用 Windows 桌面版 <code className="font-mono">MihomoForge.exe</code> 执行一键推送与回滚；当前网页版仍可直接下载{" "}
                <code className="font-mono">{summary.fileName}</code> 与{" "}
                <code className="font-mono">nikki-deploy.sh</code> 手动部署。
              </p>
            </div>
          </div>
        )}

        {/* 推送目标与变更摘要 */}
        <div className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--mf-ink-primary)]">
              <Router className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
              <span>{__ROUTER_EDITION__ ? "应用变更确认" : "推送变更确认"}</span>
              <Badge variant="outline" className="font-mono">
                {__ROUTER_EDITION__
                  ? routerHealth?.host || "本机路由器"
                  : `${routerConfig.username}@${routerConfig.host}:${routerConfig.port}`}
              </Badge>
            </div>
            {!__ROUTER_EDITION__ && (
              <Button
                variant="text"
                size="sm"
                onClick={() => setRouterConnectOpen(true)}
              >
                修改连接设置
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5 sm:col-span-2">
              <div className="text-[10.5px] text-[var(--mf-ink-muted)]">目标文件路径</div>
              <div className="font-mono text-[11.5px] font-medium text-[var(--mf-ink-primary)] break-all mt-0.5">
                {summary.targetPath}
              </div>
            </div>
            <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
              <div className="text-[10.5px] text-[var(--mf-ink-muted)]">白名单设备</div>
              <div className="font-semibold text-[var(--mf-ink-primary)] mt-0.5">
                {summary.whitelistIps} 台 ({summary.enabledMembers} 成员)
              </div>
            </div>
            <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
              <div className="text-[10.5px] text-[var(--mf-ink-muted)]">静态 DHCP 租约</div>
              <div className="font-semibold text-[var(--mf-ink-primary)] mt-0.5">
                {summary.staticDhcpCount} 条
              </div>
            </div>
          </div>

          {ui.nikki.profileMode === "standalone" && nikkiCarrierYaml && (
            <div className="flex items-center gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 text-[11.5px] text-[var(--mf-ink-primary)]">
              <ShieldCheck className="h-3.5 w-3.5 text-success shrink-0" />
              <span>已包含内存缓存的主载体 YAML（{nikkiCarrierYaml.name}）合体节点与 hosts</span>
            </div>
          )}

          {/* 4 项应用开关 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2.5 border-t border-[var(--mf-divider)] text-xs">
            <label className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 cursor-pointer">
              <span className="text-[var(--mf-ink-primary)]">应用 Nikki UCI 白名单与参数</span>
              <Switch
                aria-label="应用 Nikki UCI 参数"
                disabled={!hasBridge || routerPushState.inFlight}
                checked={applyUci}
                onCheckedChange={setApplyUci}
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 cursor-pointer">
              <span className="text-[var(--mf-ink-primary)]">写入 OpenWrt 静态 DHCP</span>
              <Switch
                aria-label="写入静态 DHCP"
                disabled={!hasBridge || routerPushState.inFlight}
                checked={applyStaticDhcp}
                onCheckedChange={setApplyStaticDhcp}
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 cursor-pointer">
              <span className="text-[var(--mf-ink-primary)]">关闭防火墙硬件流卸载</span>
              <Switch
                aria-label="推送时关闭硬件流卸载"
                disabled={!hasBridge || routerPushState.inFlight}
                checked={disableFlowOffload}
                onCheckedChange={setDisableFlowOffload}
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 cursor-pointer">
              <span className="text-[var(--mf-ink-primary)]">推送完成后重启 Nikki</span>
              <Switch
                aria-label="推送完成后重启 Nikki"
                disabled={!hasBridge || routerPushState.inFlight}
                checked={restartNikki}
                onCheckedChange={setRestartNikki}
              />
            </label>
          </div>

          {!validation.ok && (
            <div className="flex items-center gap-2 rounded-[10px] border border-error/30 bg-error-container/40 px-3 py-2 text-xs text-on-error-container">
              <AlertTriangle className="h-4 w-4 text-error shrink-0" />
              <span>当前存在 {validation.errors.length} 项配置错误，请先修复后再推送。</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div>
              {activeBackupId && hasBridge && (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={routerPushState.inFlight || routerPushState.rollingBack}
                  onClick={() => rollbackRouterDeploy(activeBackupId)}
                >
                  {routerPushState.rollingBack ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  {routerPushState.rollingBack ? "正在回滚…" : "回滚到推送前"}
                </Button>
              )}
            </div>

            <Button
              variant="filled"
              size="md"
              disabled={!hasBridge || !validation.ok || routerPushState.inFlight}
              onClick={handleStartPush}
            >
              {routerPushState.inFlight ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {routerPushState.inFlight ? "正在执行安全推送…" : "开始安全推送"}
            </Button>
          </div>
        </div>

        {/* 5 阶段实时事务部署进度 */}
        {hasProgressOrResult && (
          <div className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--mf-ink-primary)]">
              <div className="flex items-center gap-2">
                <span>5 阶段事务部署进度</span>
                <Badge
                  variant={
                    stageProgress.hasError
                      ? "error"
                      : stageProgress.doneCount === PUSH_STAGE_META.length
                        ? "success"
                        : "primary"
                  }
                  className="font-mono"
                >
                  {stageProgress.doneCount} / {PUSH_STAGE_META.length}
                </Badge>
              </div>
              {activeBackupId && (
                <Badge variant="outline" className="font-mono">
                  backup: {activeBackupId}
                </Badge>
              )}
            </div>

            {/* 顶部进度轨 */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--mf-track-bg)]">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(stageProgress.pct, stageProgress.hasRunning ? 10 : 0)}%` }}
                transition={{ duration: 0.32, ease: M3_EMPHASIZED }}
                className={cn(
                  "h-full rounded-full transition-colors duration-300",
                  stageProgress.hasError
                    ? "bg-error"
                    : stageProgress.doneCount === PUSH_STAGE_META.length
                      ? "bg-success"
                      : "bg-[var(--mf-ink-primary)]"
                )}
              />
            </div>

            {/* 5 阶段独立状态行 */}
            <div className="space-y-1.5">
              {PUSH_STAGE_META.map((stage) => {
                const st = routerPushState.stages[stage.id];
                const isRunning = st.status === "running";
                const isDone = st.status === "done";
                const isError = st.status === "error";
                return (
                  <motion.div
                    key={stage.id}
                    layout
                    transition={{ duration: 0.22, ease: M3_EMPHASIZED }}
                    className={cn(
                      "flex items-start gap-2.5 rounded-[10px] border px-3 py-2 text-xs transition-all duration-200",
                      isDone && "border-success/30 bg-success-container/30",
                      isRunning && "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]",
                      isError && "border-error/45 bg-error-container/35",
                      !isDone &&
                        !isRunning &&
                        !isError &&
                        "border-[var(--mf-divider)] bg-[var(--mf-card-bg)] opacity-65"
                    )}
                  >
                    <span className="mt-0.5 shrink-0">
                      {isDone && <CheckCircle2 className="h-4 w-4 text-success" />}
                      {isRunning && (
                        <Loader2 className="h-4 w-4 text-[var(--mf-ink-primary)] animate-spin" />
                      )}
                      {isError && <XCircle className="h-4 w-4 text-error" />}
                      {!isDone && !isRunning && !isError && (
                        <Circle className="h-4 w-4 text-[var(--mf-ink-muted)]/60" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--mf-ink-primary)]">{stage.label}</span>
                        {isRunning && <Badge variant="primary">执行中</Badge>}
                        {isDone && <Badge variant="success">已完成</Badge>}
                        {isError && <Badge variant="error">失败中止</Badge>}
                      </div>
                      <div className="text-[11px] text-[var(--mf-ink-secondary)] break-all leading-relaxed">
                        {st.message || stage.hint}
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        )}

        {/* 预检失败拦截提示 + 终端日志 */}
        {routerPushState.result && !routerPushState.result.ok && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="rounded-[12px] border border-error/40 bg-error-container/35 p-3.5 space-y-2.5 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="h-4 w-4 text-error shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0 flex-1">
                <div className="font-semibold text-on-error-container">
                  {routerPushState.result.abortedAtPrecheck
                    ? "远端 mihomo -t 预检未通过 — 线上配置未被修改"
                    : "路由器推送失败"}
                </div>
                {routerPushState.result.error && (
                  <div className="text-[11.5px] text-on-error-container/90 break-all">
                    {routerPushState.result.error}
                  </div>
                )}
              </div>
            </div>
            {routerPushState.result.log && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-on-error-container/85">
                  <Terminal className="h-3 w-3" />
                  <span>远端终端输出日志</span>
                </div>
                <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-[10px] bg-[var(--mf-card-bg-hover)] border border-error/25 p-2.5 font-mono text-[11px] text-[var(--mf-ink-primary)]">
                  {routerPushState.result.log}
                </pre>
              </div>
            )}
          </motion.div>
        )}

        {/* 推送成功 + 实机回验报告 */}
        {routerPushState.result?.ok && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="rounded-[12px] border border-success/35 bg-success-container/25 p-3.5 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-on-success-container">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <span>推送并应用成功 · 实机回验报告</span>
              </div>
              {routerPushState.result.verification?.nikkiStatus && (
                <Badge variant="success">
                  <span className="h-1.5 w-1.5 rounded-full bg-success live-dot" />
                  Nikki: {routerPushState.result.verification.nikkiStatus}
                </Badge>
              )}
            </div>

            {routerPushState.result.verification && (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
                    <div className="text-[10.5px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                      <HardDrive className="h-3 w-3" />
                      /overlay 剩余
                    </div>
                    <div className="font-mono text-xs font-semibold text-[var(--mf-ink-primary)] mt-0.5">
                      {routerPushState.result.verification.overlayAvail || "-"}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
                    <div className="text-[10.5px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                      <Cpu className="h-3 w-3" />
                      可用内存
                    </div>
                    <div className="font-mono text-xs font-semibold text-[var(--mf-ink-primary)] mt-0.5">
                      {routerPushState.result.verification.memAvailMb != null &&
                      String(routerPushState.result.verification.memAvailMb) !== ""
                        ? `${routerPushState.result.verification.memAvailMb} MiB`
                        : "-"}
                    </div>
                  </div>
                </div>

                {routerPushState.result.verification.nftSummary && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--mf-ink-primary)]">
                      <Terminal className="h-3 w-3 text-[var(--mf-ink-secondary)]" />
                      <span>nftables 隔离白名单核验</span>
                    </div>
                    <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-[10px] bg-[var(--mf-card-bg-hover)] border border-[var(--mf-divider)] p-2.5 font-mono text-[10.5px] text-[var(--mf-ink-primary)]">
                      {routerPushState.result.verification.nftSummary}
                    </pre>
                  </div>
                )}

                {routerPushState.result.verification.appLogTail && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--mf-ink-primary)]">
                      <Terminal className="h-3 w-3 text-[var(--mf-ink-secondary)]" />
                      <span>Nikki 日志尾行 (app.log)</span>
                    </div>
                    <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-[10px] bg-[var(--mf-card-bg-hover)] border border-[var(--mf-divider)] p-2.5 font-mono text-[10.5px] text-[var(--mf-ink-primary)]">
                      {routerPushState.result.verification.appLogTail}
                    </pre>
                  </div>
                )}
              </>
            )}
          </motion.div>
        )}

        {/* 回滚结果反馈 */}
        {routerPushState.rollbackResult && (
          <div
            className={cn(
              "rounded-[12px] border p-3 text-xs space-y-1.5",
              routerPushState.rollbackResult.ok
                ? "border-success/35 bg-success-container/35 text-on-success-container"
                : "border-error/35 bg-error-container/35 text-on-error-container"
            )}
          >
            <div className="font-semibold">
              {routerPushState.rollbackResult.ok
                ? `回滚成功${routerPushState.rollbackResult.nikkiStatus ? ` · Nikki: ${routerPushState.rollbackResult.nikkiStatus}` : ""}`
                : `回滚失败：${routerPushState.rollbackResult.error || ""}`}
            </div>
            {routerPushState.rollbackResult.log && (
              <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-[var(--mf-card-bg-hover)] border border-[var(--mf-divider)] p-2 font-mono text-[10.5px] text-[var(--mf-ink-primary)]">
                {routerPushState.rollbackResult.log}
              </pre>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
};
