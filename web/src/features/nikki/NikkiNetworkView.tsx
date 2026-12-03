import React, { useMemo, useRef } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  Cpu,
  FileCode2,
  HardDrive,
  MonitorOff,
  Network,
  RefreshCw,
  Router,
  Shield,
  SlidersHorizontal,
  Upload,
  X,
  Zap
} from "lucide-react";
import {
  DEFAULT_NIKKI_DNS_PORT,
  DEFAULT_NIKKI_PROFILE_FILE,
  NIKKI_FALLBACK_ACTIONS,
  NIKKI_PROFILE_MODES
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import { byteLength, formatBytes, lineCount } from "../../store/formatters";
import { BentoCard } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import { BENTO_CONTAINER, BENTO_ITEM } from "../../theme/motion";
import {
  FALLBACK_LABELS,
  guessNikkiFixNav,
  isNikkiIssue,
  PROFILE_MODE_LABELS
} from "./nikkiHelpers";

export const NikkiNetworkView: React.FC = () => {
  const {
    hasBridge,
    ui,
    nikkiOwnerUi,
    validation,
    nikkiCarrierYaml,
    hasFetchedCarrierRaw,
    updateNikki,
    setNikkiCarrierYamlFile,
    useFetchedCarrierYaml,
    clearNikkiCarrierYaml,
    pushToast,
    routerConfig,
    routerHealth,
    routerConnected,
    routerTesting,
    setRouterConnectOpen,
    testRouterConnection
  } = useForge();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nikki = ui.nikki;
  const rootCarrierId = nikkiOwnerUi.carrierProvider.trim();

  const effectiveCarrierLabel = useMemo(() => {
    if (rootCarrierId) {
      const prov = nikkiOwnerUi.providers.find((p) => p.id.trim() === rootCarrierId);
      return prov?.name?.trim() || rootCarrierId;
    }
    for (const m of nikki.members) {
      if (!m.enabled || !m.importedProject) continue;
      const cid =
        typeof m.importedProject.carrierProvider === "string"
          ? m.importedProject.carrierProvider.trim()
          : "";
      if (cid) {
        return `${m.name.trim() || m.id.trim()} · ${cid}`;
      }
    }
    return "";
  }, [nikki.members, nikkiOwnerUi.providers, rootCarrierId]);

  const networkIssues = useMemo(() => {
    const filterFn = (msg: string) => isNikkiIssue(msg) && guessNikkiFixNav(msg) === "nikki-network";
    return {
      errors: validation.errors.filter(filterFn),
      warnings: validation.warnings.filter(filterFn)
    };
  }, [validation.errors, validation.warnings]);

  const handleCarrierFileChange = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      setNikkiCarrierYamlFile(file.name, text);
    } catch (err) {
      pushToast({
        level: "error",
        title: "读取主载体 YAML 文件失败",
        detail: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const showCarrierHelper = nikki.profileMode === "standalone" && Boolean(effectiveCarrierLabel);

  return (
    <motion.div
      variants={BENTO_CONTAINER}
      initial="hidden"
      animate="show"
      className="space-y-3"
    >
      {/* 1. 路由器直连与健康状态卡片 */}
      <motion.div variants={BENTO_ITEM}>
        <BentoCard innerClassName="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full shrink-0",
                    routerConnected ? "bg-success live-dot" : "bg-[var(--mf-ink-muted)]/60"
                  )}
                />
                <span className="text-[14px] font-semibold text-[var(--mf-ink-primary)]">
                  路由器直连与健康状态
                </span>
                <Badge variant={routerConnected ? "success" : hasBridge ? "warning" : "default"}>
                  {!hasBridge
                    ? "离线网页版"
                    : routerConnected
                      ? `已连接 · ${routerHealth?.host || routerConfig.host}`
                      : `未连接 (${routerConfig.host})`}
                </Badge>
              </div>
              <p className="text-xs text-[var(--mf-ink-secondary)]">
                {!hasBridge
                  ? "当前为离线网页版，直连路由器 SSH 需使用 Windows 桌面版 MihomoForge.exe。"
                  : routerConnected
                    ? `Nikki: ${routerHealth?.nikkiStatus || "unknown"} · ${routerHealth?.mihomoVersion || "Mihomo"}`
                    : "配置 OpenWrt SSH 后即可实时体检、同步在线设备、拉取配置与一键安全推送。"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {hasBridge && routerConnected && (
                <Button
                  variant="outlined"
                  size="sm"
                  disabled={routerTesting}
                  onClick={() => testRouterConnection()}
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", routerTesting && "animate-spin")} />
                  刷新体检
                </Button>
              )}
              <Button
                variant={routerConnected ? "outlined" : "filled"}
                size="sm"
                onClick={() => setRouterConnectOpen(true)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {hasBridge ? "配置连接与体检" : "查看桌面版直连说明"}
              </Button>
            </div>
          </div>

          {!hasBridge && (
            <div className="flex items-center gap-2 rounded-[10px] border border-warning/25 bg-warning-container/45 px-3 py-1.5 text-[11.5px] text-on-warning-container">
              <MonitorOff className="h-3.5 w-3.5 text-warning shrink-0" />
              <span>
                离线网页版仍可完整调整下方路由参数并手动导出 YAML 与{" "}
                <code className="font-mono">nikki-deploy.sh</code>。
              </span>
            </div>
          )}

          {routerHealth && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-2.5 border-t border-[var(--mf-divider)] text-xs">
              <div className="glass-surface-subtle rounded-[10px] px-3 py-2">
                <div className="text-[11px] text-[var(--mf-ink-muted)]">固件 / 内核</div>
                <div className="font-medium text-[var(--mf-ink-primary)] truncate mt-0.5">
                  {routerHealth.firmware || routerHealth.kernel || "-"}
                </div>
              </div>
              <div className="glass-surface-subtle rounded-[10px] px-3 py-2">
                <div className="text-[11px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                  <HardDrive className="h-3 w-3" />
                  /overlay 剩余
                </div>
                <div className="font-mono text-[12px] text-[var(--mf-ink-primary)] mt-0.5">
                  {routerHealth.overlayAvail || "-"}
                  {routerHealth.overlayUsePct ? ` (${routerHealth.overlayUsePct})` : ""}
                </div>
              </div>
              <div className="glass-surface-subtle rounded-[10px] px-3 py-2">
                <div className="text-[11px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                  <Cpu className="h-3 w-3" />
                  可用内存
                </div>
                <div className="font-mono text-[12px] text-[var(--mf-ink-primary)] mt-0.5">
                  {routerHealth.memAvailMb != null && String(routerHealth.memAvailMb) !== ""
                    ? `${routerHealth.memAvailMb} MiB`
                    : "-"}
                </div>
              </div>
              <div className="glass-surface-subtle rounded-[10px] px-3 py-2">
                <div className="text-[11px] text-[var(--mf-ink-muted)]">硬件卸载状态</div>
                <div className="mt-0.5">
                  <Badge
                    variant={
                      routerHealth.flowOffloading || routerHealth.flowOffloadingHw
                        ? "warning"
                        : "success"
                    }
                  >
                    {routerHealth.flowOffloadingHw
                      ? "HW 开启"
                      : routerHealth.flowOffloading
                        ? "SW 开启"
                        : "已关闭"}
                  </Badge>
                </div>
              </div>
            </div>
          )}
        </BentoCard>
      </motion.div>

      {/* 路由网络校验提醒 */}
      {(networkIssues.errors.length > 0 || networkIssues.warnings.length > 0) && (
        <motion.div variants={BENTO_ITEM}>
          <BentoCard
            innerClassName={cn(
              "p-3.5 space-y-2 text-xs",
              networkIssues.errors.length > 0
                ? "bg-error-container/40 text-on-error-container"
                : "bg-warning-container/40 text-on-warning-container"
            )}
          >
            {networkIssues.errors.length > 0 && (
              <div className="space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-error" />
                  <span>路由参数错误 ({networkIssues.errors.length})：</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11.5px]">
                  {networkIssues.errors.map((err, i) => (
                    <li key={`ne-${i}`}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
            {networkIssues.warnings.length > 0 && (
              <div className="space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                  <span>路由参数提醒 ({networkIssues.warnings.length})：</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11.5px]">
                  {networkIssues.warnings.map((w, i) => (
                    <li key={`nw-${i}`}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </BentoCard>
        </motion.div>
      )}

      {/* 2. 路由器与 Nikki 核心参数 */}
      <motion.div variants={BENTO_ITEM}>
        <BentoCard innerClassName="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--mf-divider)]">
            <div className="flex items-center gap-2">
              <Router className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--mf-ink-primary)]">
                  路由器与 Nikki 核心参数
                </h2>
                <p className="text-xs text-[var(--mf-ink-muted)]">
                  针对 OpenWrt-nikki + nftables 实机调优，默认适配 512 MB 内存路由器。
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant="default" className="font-mono">
                DNS :{nikki.dnsListenPort.trim() || DEFAULT_NIKKI_DNS_PORT}
              </Badge>
              <Badge variant="outline" className="font-mono">
                {nikki.profileMode === "mixin"
                  ? "nikki-mixin.yaml"
                  : nikki.profileFileName.trim() || DEFAULT_NIKKI_PROFILE_FILE}
              </Badge>
            </div>
          </div>

          {/* 代理模式双列选择卡 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                透明代理模式 (proxyMode)
              </span>
              <span className="text-[11px] text-[var(--mf-ink-muted)]">
                点击切换内核转发引擎
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5" role="radiogroup" aria-label="透明代理模式">
              <button
                type="button"
                role="radio"
                aria-checked={nikki.proxyMode === "tproxy"}
                onClick={() => updateNikki({ proxyMode: "tproxy" })}
                className={cn(
                  "rounded-[12px] border p-3.5 text-left transition-all cursor-pointer",
                  nikki.proxyMode === "tproxy"
                    ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                    : "glass-surface-subtle hover:bg-[var(--mf-nav-hover-bg)]"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        "flex h-7 w-7 items-center justify-center rounded-[9px]",
                        nikki.proxyMode === "tproxy"
                          ? "bg-[var(--mf-ink-primary)] text-[var(--mf-btn-on-primary)]"
                          : "bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-secondary)]"
                      )}
                    >
                      <Zap className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--mf-ink-primary)]">
                        纯内核 TProxy
                      </div>
                      <div className="text-[11px] text-[var(--mf-ink-secondary)]">
                        省内存推荐 · 512 MB 路由器首选
                      </div>
                    </div>
                  </div>
                  <Badge variant={nikki.proxyMode === "tproxy" ? "primary" : "outline"}>
                    {nikki.proxyMode === "tproxy" ? "已启用" : "TCP + UDP"}
                  </Badge>
                </div>
                <p className="mt-2 text-[11.5px] text-[var(--mf-ink-muted)] leading-relaxed">
                  TCP 与 UDP 全程由 nftables 内核 TProxy 透明转发，无虚拟网卡拷贝开销，高负载下 CPU 与内存占用更低。
                </p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={nikki.proxyMode === "redirect-tun"}
                onClick={() => updateNikki({ proxyMode: "redirect-tun" })}
                className={cn(
                  "rounded-[12px] border p-3.5 text-left transition-all cursor-pointer",
                  nikki.proxyMode === "redirect-tun"
                    ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                    : "glass-surface-subtle hover:bg-[var(--mf-nav-hover-bg)]"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        "flex h-7 w-7 items-center justify-center rounded-[9px]",
                        nikki.proxyMode === "redirect-tun"
                          ? "bg-[var(--mf-ink-primary)] text-[var(--mf-btn-on-primary)]"
                          : "bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-secondary)]"
                      )}
                    >
                      <Network className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--mf-ink-primary)]">
                        Redirect + TUN
                      </div>
                      <div className="text-[11px] text-[var(--mf-ink-secondary)]">
                        虚拟网卡兼容模式
                      </div>
                    </div>
                  </div>
                  <Badge variant={nikki.proxyMode === "redirect-tun" ? "primary" : "outline"}>
                    {nikki.proxyMode === "redirect-tun" ? "已启用" : "兼容性优先"}
                  </Badge>
                </div>
                <p className="mt-2 text-[11.5px] text-[var(--mf-ink-muted)] leading-relaxed">
                  TCP 走 Redirect 重定向、UDP 走 TUN 虚拟网卡，适合缺少 TProxy 内核模块或需要接管特殊 UDP 协议的固件。
                </p>
              </button>
            </div>
          </div>

          {/* 输出形态 / 顶层兜底 / 配置文件名 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-[var(--mf-divider)]">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--mf-ink-primary)]">
                输出形态 (profileMode)
              </label>
              <Select
                aria-label="输出形态"
                value={nikki.profileMode}
                onValueChange={(v) =>
                  updateNikki({
                    profileMode: v === "mixin" ? "mixin" : "standalone"
                  })
                }
                options={NIKKI_PROFILE_MODES.map((m) => ({
                  value: m,
                  label: PROFILE_MODE_LABELS[m]
                }))}
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--mf-ink-primary)]">
                顶层兜底策略 (MATCH)
              </label>
              <Select
                aria-label="顶层兜底策略"
                value={nikki.fallbackAction}
                onValueChange={(v) =>
                  updateNikki({
                    fallbackAction: v === "REJECT" ? "REJECT" : "DIRECT"
                  })
                }
                options={NIKKI_FALLBACK_ACTIONS.map((a) => ({
                  value: a,
                  label: FALLBACK_LABELS[a]
                }))}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="nikki-profile-file"
                className="block text-xs font-medium text-[var(--mf-ink-primary)]"
              >
                配置文件名 (profileFileName)
              </label>
              <Input
                id="nikki-profile-file"
                aria-label="配置文件名"
                mono
                disabled={nikki.profileMode === "mixin"}
                value={nikki.profileMode === "mixin" ? "nikki-mixin.yaml" : nikki.profileFileName}
                onChange={(e) => updateNikki({ profileFileName: e.target.value })}
                placeholder={DEFAULT_NIKKI_PROFILE_FILE}
              />
              <p className="text-[10.5px] text-[var(--mf-ink-muted)]">
                {nikki.profileMode === "mixin"
                  ? "Mixin 模式固定导出为 /etc/nikki/mixin.yaml"
                  : "上传至 /etc/nikki/profiles/ 目录"}
              </p>
            </div>
          </div>

          {/* 内核调优开关与 DNS 监听端口（扁平 hairline 分割行） */}
          <div className="pt-3 border-t border-[var(--mf-divider)]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--mf-ink-primary)] mb-2">
              <Shield className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
              <span>内核调优开关与 DNS 端口</span>
            </div>

            <div className="divide-y divide-[var(--mf-divider)]">
              <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                <div className="space-y-0.5">
                  <div className="text-[13px] font-medium text-[var(--mf-ink-primary)]">
                    关闭硬件流卸载 (disableFlowOffload)
                  </div>
                  <div className="text-[11.5px] text-[var(--mf-ink-muted)]">
                    防止高通 PPE / MTK 硬件加速绕过 nftables 透明代理规则，强烈建议保持开启。
                  </div>
                </div>
                <Switch
                  aria-label="关闭硬件流卸载"
                  checked={nikki.disableFlowOffload}
                  onCheckedChange={(v) => updateNikki({ disableFlowOffload: v })}
                />
              </label>

              <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                <div className="space-y-0.5">
                  <div className="text-[13px] font-medium text-[var(--mf-ink-primary)]">
                    低内存优化 (memconservative)
                  </div>
                  <div className="text-[11.5px] text-[var(--mf-ink-muted)]">
                    启用 <code className="font-mono">geodata-loader: memconservative</code> 与关闭进程匹配，降低 512 MB 路由器约 40% 内存占用。
                  </div>
                </div>
                <Switch
                  aria-label="低内存优化"
                  checked={nikki.lowMemory}
                  onCheckedChange={(v) => updateNikki({ lowMemory: v })}
                />
              </label>

              <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                <div className="space-y-1 flex-1">
                  <div className="text-[13px] font-medium text-[var(--mf-ink-primary)]">
                    启用 IPv6 代理转发 (ipv6)
                  </div>
                  <div className="text-[11.5px] text-[var(--mf-ink-muted)]">
                    宿舍或无公网 IPv6 环境保持关闭，可减少 DNS 超时并防止双栈流量绕过 IPv4 成员子规则。
                  </div>
                  {nikki.ipv6 && (
                    <div className="mt-1 inline-flex items-center gap-1.5 rounded-[8px] bg-warning-container/45 px-2.5 py-1 text-[11px] font-medium text-on-warning-container">
                      <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
                      <span>多人隔离依赖 IPv4 SRC-IP-CIDR，开启 IPv6 后双栈流量可能漏匹！</span>
                    </div>
                  )}
                </div>
                <Switch
                  aria-label="启用 IPv6 代理"
                  checked={nikki.ipv6}
                  onCheckedChange={(v) => updateNikki({ ipv6: v })}
                />
              </label>

              <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
                <div className="space-y-0.5">
                  <div className="text-[13px] font-medium text-[var(--mf-ink-primary)]">
                    代理路由器本机出站流量 (routerProxy)
                  </div>
                  <div className="text-[11.5px] text-[var(--mf-ink-muted)]">
                    推荐关闭（<code className="font-mono">router_proxy=0</code>），保证路由器自身 SSH / opkg / DoH 始终直连不死锁。
                  </div>
                </div>
                <Switch
                  aria-label="代理路由器本机流量"
                  checked={nikki.routerProxy}
                  onCheckedChange={(v) => updateNikki({ routerProxy: v })}
                />
              </label>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <label
                    htmlFor="nikki-dns-port"
                    className="block text-[13px] font-medium text-[var(--mf-ink-primary)]"
                  >
                    Nikki DNS 监听端口
                  </label>
                  <p className="text-[11.5px] text-[var(--mf-ink-muted)]">
                    默认 <code className="font-mono">1053</code>，与 OpenWrt dnsmasq 转发对齐；主载体残留回环 DNS（如 7874）将自动改写。
                  </p>
                </div>
                <div className="w-full sm:w-40 shrink-0">
                  <Input
                    id="nikki-dns-port"
                    aria-label="Nikki DNS 监听端口"
                    mono
                    value={nikki.dnsListenPort}
                    onChange={(e) => updateNikki({ dnsListenPort: e.target.value })}
                    placeholder={String(DEFAULT_NIKKI_DNS_PORT)}
                  />
                </div>
              </div>
            </div>
          </div>
        </BentoCard>
      </motion.div>

      {/* 3. 主载体 YAML 内存合体助手 */}
      {showCarrierHelper && (
        <motion.div variants={BENTO_ITEM}>
          <BentoCard innerClassName="p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
                  <span className="text-[13px] font-semibold text-[var(--mf-ink-primary)]">
                    主载体 YAML 合体渲染助手（仅内存缓存）
                  </span>
                  <Badge variant="primary">主载体：{effectiveCarrierLabel}</Badge>
                </div>
                <p className="text-[11.5px] text-[var(--mf-ink-muted)] leading-relaxed">
                  若主载体机场依赖随节点下发的 <code className="font-mono">proxies</code> 与{" "}
                  <code className="font-mono">hosts</code>，可导入本地 YAML 或复用桌面端刚拉取的原文。合体时自动保留 hosts、应用节点前缀并把回环 DNS 端口改写为{" "}
                  <code className="font-mono">{nikki.dnsListenPort.trim() || DEFAULT_NIKKI_DNS_PORT}</code>；原始 YAML 仅保存在内存，绝不写入工程 JSON。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".yaml,.yml"
                  aria-label="选择主载体 YAML 文件"
                  className="hidden"
                  onChange={handleCarrierFileChange}
                />
                <Button variant="outlined" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  导入主载体 YAML
                </Button>
                {(hasBridge || hasFetchedCarrierRaw) && (
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={!hasFetchedCarrierRaw}
                    onClick={useFetchedCarrierYaml}
                    title={
                      hasFetchedCarrierRaw
                        ? "使用当前会话已拉取的主订阅原文"
                        : "请先在客户端模式拉取主订阅"
                    }
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    复用已拉取主订阅
                  </Button>
                )}
              </div>
            </div>

            <div className="glass-surface-subtle flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-xs">
              {nikkiCarrierYaml ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Badge variant="success">
                      {nikkiCarrierYaml.source === "file" ? "已载入本地 YAML" : "已复用拉取缓存"}
                    </Badge>
                    <span className="font-mono text-[11.5px] text-[var(--mf-ink-primary)] truncate">
                      {nikkiCarrierYaml.name}
                    </span>
                    <Badge variant="outline" className="font-mono">
                      {lineCount(nikkiCarrierYaml.content)} 行 ·{" "}
                      {formatBytes(byteLength(nikkiCarrierYaml.content))}
                    </Badge>
                  </div>
                  <Button
                    variant="text"
                    size="sm"
                    onClick={clearNikkiCarrierYaml}
                    className="text-error hover:bg-error-container/40"
                  >
                    <X className="h-3.5 w-3.5" />
                    清除缓存
                  </Button>
                </>
              ) : (
                <div className="text-[11.5px] text-[var(--mf-ink-muted)]">
                  当前未载入主载体原文：将按纯 <code className="font-mono">proxy-providers</code> 模式生成单文件配置。
                </div>
              )}
            </div>
          </BentoCard>
        </motion.div>
      )}
    </motion.div>
  );
};
