import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  DownloadCloud,
  FileCode2,
  HardDrive,
  Network,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Upload,
  X,
  Zap
} from "lucide-react";
import { DEFAULT_NIKKI_DNS_PORT, DEFAULT_NIKKI_PROFILE_FILE } from "@engine";
import { useForge } from "../store/useForgeStore";
import {
  byteLength,
  copyToClipboard,
  downloadTextFile,
  formatBytes,
  lineCount,
  resolveOutputFileName
} from "../store/formatters";
import type { NavSection } from "../store/types";
import { BentoCard } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { Input } from "../components/ui/Input";
import { Switch } from "../components/ui/Switch";
import { CodeViewer } from "../components/ui/CodeViewer";
import { cn } from "../components/ui/utils";
import { guessNikkiFixNav, isNikkiIssue } from "../features/nikki/nikkiHelpers";
import { RouterPullDialog } from "../features/nikki/RouterPullDialog";
import { RouterPushDialog } from "../features/nikki/RouterPushDialog";

export const RouterNetworkApplyView: React.FC = () => {
  const {
    ui,
    activeProfileId,
    activeProfile,
    nikkiWorkspace,
    nikkiOwnerUi,
    nikkiOwnerProfile,
    setNikkiOwnerProfileId,
    clearNikkiPulledSnapshot,
    validation,
    generated,
    dirty,
    generate,
    updateNikki,
    nikkiCarrierYaml,
    hasFetchedCarrierRaw,
    setNikkiCarrierYamlFile,
    useFetchedCarrierYaml,
    clearNikkiCarrierYaml,
    routerHealth,
    routerTesting,
    testRouterConnection,
    routerBackups,
    routerPushState,
    rollbackRouterDeploy,
    desktopMihomoOutput,
    runDesktopMihomoVerify,
    setActiveNav,
    pushToast
  } = useForge();

  const [pullOpen, setPullOpen] = useState(false);
  const [pushOpen, setPushOpen] = useState(false);
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const nikki = ui.nikki;
  const yamlText = generated?.nikki || "";
  const yamlFileName = generated?.nikkiFileName || resolveOutputFileName("nikki", nikki);
  const showCarrierHelper =
    nikki.profileMode === "standalone" && Boolean(nikkiOwnerUi.carrierProvider.trim());

  const stats = useMemo(() => {
    const enabledMembers = nikki.members.filter((m) => m.enabled);
    const enabledDevices = enabledMembers.reduce(
      (acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length,
      0
    );
    return { enabledMembers: enabledMembers.length, enabledDevices };
  }, [nikki.members]);

  const jumpToIssue = (msg: string) => {
    if (isNikkiIssue(msg)) {
      setActiveNav(guessNikkiFixNav(msg));
      return;
    }
    let nav: NavSection = "sources";
    if (/^rules\b|customRuleProviders|ruleProviders|rule-provider|规则|重复|遮蔽/i.test(msg)) {
      nav = "rules";
    } else if (/^customGroups\b|group|地区|region|自定义组|infoGroup/i.test(msg)) {
      nav = "groups";
    }
    setActiveNav(nav);
  };

  const handleCarrierFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      setNikkiCarrierYamlFile(file.name, text);
    } catch (err) {
      pushToast({
        level: "error",
        title: "读取主载体 YAML 失败",
        detail: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleCopyYaml = async () => {
    if (!yamlText) return;
    const ok = await copyToClipboard(yamlText);
    pushToast({
      level: ok ? "ok" : "error",
      title: ok ? `已复制 ${yamlFileName}` : "复制失败"
    });
  };

  const handleDownloadYaml = () => {
    if (!yamlText) return;
    downloadTextFile(yamlFileName, yamlText);
    pushToast({ level: "ok", title: `已下载 ${yamlFileName}` });
  };

  const handleVerifyLocal = () => {
    if (!generated?.nikki || dirty) {
      const ok = generate({ navigateToExport: false });
      if (!ok) return;
    }
    runDesktopMihomoVerify();
  };

  const ownerDiverged =
    nikkiWorkspace.ownerSourceMode === "pulled-snapshot" ||
    (Boolean(nikkiOwnerProfile?.id) && nikkiOwnerProfile?.id !== activeProfileId);

  const nikkiRunning = routerHealth?.nikkiStatus === "running";

  return (
    <div className="space-y-3">
      {ownerDiverged && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/35 bg-warning-container/45 px-3.5 py-2 text-xs text-on-warning-container">
          <span>
            {nikkiWorkspace.ownerSourceMode === "pulled-snapshot"
              ? `当前部署来源为「路由器拉取快照」，订阅/分组/规则页的编辑不会影响快照。`
              : `当前部署来源为「${nikkiOwnerProfile?.name || nikkiWorkspace.ownerProfileId}」，与顶部编辑方案「${activeProfile?.name || "默认方案"}」不同。`}
          </span>
          <Button
            variant="outlined"
            size="sm"
            onClick={() =>
              nikkiWorkspace.ownerSourceMode === "pulled-snapshot"
                ? clearNikkiPulledSnapshot()
                : setNikkiOwnerProfileId(activeProfileId)
            }
          >
            切回使用「{activeProfile?.name || "当前方案"}」
          </Button>
        </div>
      )}

      {/* 1. 本机硬件与 Nikki 实时体检卡 */}
      <BentoCard innerClassName="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span
              className={cn(
                "h-2.5 w-2.5 rounded-full shrink-0",
                nikkiRunning ? "bg-success" : "bg-warning"
              )}
            />
            <span className="text-[14px] font-semibold">
              {routerHealth?.host || "本机路由器"} · 硬件与 Nikki 运行状态
            </span>
            <Badge variant={nikkiRunning ? "success" : "warning"}>
              Nikki: {routerHealth?.nikkiStatus || "检测中"}
            </Badge>
            {routerHealth?.mihomoVersion && (
              <Badge variant="outline" className="font-mono text-[10.5px]">
                {routerHealth.mihomoVersion}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outlined"
              size="sm"
              disabled={routerTesting}
              onClick={() => testRouterConnection()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", routerTesting && "animate-spin")} />
              刷新体检
            </Button>
            <Button
              variant="outlined"
              size="sm"
              onClick={() => setPullOpen(true)}
            >
              <DownloadCloud className="h-3.5 w-3.5" />
              拉取现役配置
            </Button>
            <Button
              variant="filled"
              size="sm"
              disabled={!validation.ok}
              onClick={() => setPushOpen(true)}
            >
              <Rocket className="h-3.5 w-3.5" />
              一键备份并应用
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)]/40 p-2.5">
            <div className="flex items-center gap-1 text-[10.5px] text-[var(--mf-ink-muted)]">
              <Cpu className="h-3 w-3" />
              可用内存 / ZRAM
            </div>
            <div className="font-mono font-semibold text-[var(--mf-ink-primary)] mt-1">
              {routerHealth?.memAvailMb ?? "-"} MB
              {routerHealth?.memTotalMb ? ` / ${routerHealth.memTotalMb} MB` : ""}
            </div>
            {routerHealth?.zramTotalMb ? (
              <div className="text-[10.5px] font-mono text-[var(--mf-ink-secondary)] mt-0.5">
                ZRAM ({routerHealth.zramComp || "lz4"}): {routerHealth.zramUsedMb ?? 0}/
                {routerHealth.zramTotalMb} MB
              </div>
            ) : null}
          </div>

          <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)]/40 p-2.5">
            <div className="flex items-center gap-1 text-[10.5px] text-[var(--mf-ink-muted)]">
              <HardDrive className="h-3 w-3" />
              闪存 Overlay 剩余
            </div>
            <div className="font-mono font-semibold text-[var(--mf-ink-primary)] mt-1">
              {routerHealth?.overlayAvail || "-"}
            </div>
            <div className="text-[10.5px] text-[var(--mf-ink-secondary)] mt-0.5">
              已用 {routerHealth?.overlayUsePct || "-"} · 写入门槛 4 MB
            </div>
          </div>

          <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)]/40 p-2.5">
            <div className="flex items-center gap-1 text-[10.5px] text-[var(--mf-ink-muted)]">
              <Zap className="h-3 w-3" />
              流卸载 / QCA-PPE
            </div>
            <div className="font-semibold text-[var(--mf-ink-primary)] mt-1">
              {routerHealth?.flowOffloading || routerHealth?.flowOffloadingHw
                ? "流卸载已开启"
                : "流卸载已关闭"}
            </div>
            <div className="text-[10.5px] text-[var(--mf-ink-secondary)] mt-0.5">
              {routerHealth?.ppeStatus || "TProxy 兼容安全"}
            </div>
          </div>

          <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)]/40 p-2.5">
            <div className="flex items-center gap-1 text-[10.5px] text-[var(--mf-ink-muted)]">
              <Shield className="h-3 w-3" />
              动态 .hosts / DNS Hook
            </div>
            <div className="font-semibold text-[var(--mf-ink-primary)] mt-1">
              {routerHealth?.hookInstalled
                ? routerHealth.hookAttached
                  ? "已安装并挂接"
                  : "已安装（待挂接）"
                : "未安装"}
            </div>
            <div className="text-[10.5px] font-mono text-[var(--mf-ink-secondary)] mt-0.5">
              DNS: {routerHealth?.nikkiDnsListen || `[::]:${nikki.dnsListenPort}`}
              {typeof routerHealth?.hookHostsCount === "number"
                ? ` · ${routerHealth.hookHostsCount} hosts`
                : ""}
            </div>
          </div>
        </div>
      </BentoCard>

      {/* 2. 核心 Nikki 网络与部署参数（两列紧凑布局） */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <BentoCard innerClassName="p-4 space-y-3">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <SlidersHorizontal className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
            运行模式与透明代理
          </div>

          {/* Profile Mode */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateNikki({ profileMode: "mixin" })}
              className={cn(
                "rounded-[10px] border p-2.5 text-left transition-colors cursor-pointer",
                nikki.profileMode === "mixin"
                  ? "border-[var(--mf-btn-primary)] bg-[var(--mf-nav-hover-bg)]"
                  : "border-[var(--mf-divider)] hover:bg-[var(--mf-nav-hover-bg)]/50"
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Mixin 叠层（推荐）</span>
                {nikki.profileMode === "mixin" && <Badge variant="primary">当前</Badge>}
              </div>
              <p className="text-[11px] text-[var(--mf-ink-secondary)] mt-1">
                保留远程主订阅自动更新，叠加 <code className="font-mono">mixin.yaml</code> 与动态 .hosts Hook。
              </p>
            </button>

            <button
              type="button"
              onClick={() => updateNikki({ profileMode: "standalone" })}
              className={cn(
                "rounded-[10px] border p-2.5 text-left transition-colors cursor-pointer",
                nikki.profileMode === "standalone"
                  ? "border-[var(--mf-btn-primary)] bg-[var(--mf-nav-hover-bg)]"
                  : "border-[var(--mf-divider)] hover:bg-[var(--mf-nav-hover-bg)]/50"
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Standalone 完整配置</span>
                {nikki.profileMode === "standalone" && <Badge variant="primary">当前</Badge>}
              </div>
              <p className="text-[11px] text-[var(--mf-ink-secondary)] mt-1">
                输出独立 Profile YAML 到 <code className="font-mono">/etc/nikki/profiles/</code>。
              </p>
            </button>
          </div>

          {/* Proxy Mode */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => updateNikki({ proxyMode: "tproxy" })}
              className={cn(
                "rounded-[10px] border p-2.5 text-left transition-colors cursor-pointer",
                nikki.proxyMode === "tproxy"
                  ? "border-[var(--mf-btn-primary)] bg-[var(--mf-nav-hover-bg)]"
                  : "border-[var(--mf-divider)] hover:bg-[var(--mf-nav-hover-bg)]/50"
              )}
            >
              <div className="text-xs font-semibold">纯内核 TPROXY（推荐）</div>
              <p className="text-[11px] text-[var(--mf-ink-secondary)] mt-0.5">
                TCP+UDP 零 TUN 拷贝，512MB 路由器 CPU/内存占用最低。
              </p>
            </button>

            <button
              type="button"
              onClick={() => updateNikki({ proxyMode: "redirect-tun" })}
              className={cn(
                "rounded-[10px] border p-2.5 text-left transition-colors cursor-pointer",
                nikki.proxyMode === "redirect-tun"
                  ? "border-[var(--mf-btn-primary)] bg-[var(--mf-nav-hover-bg)]"
                  : "border-[var(--mf-divider)] hover:bg-[var(--mf-nav-hover-bg)]/50"
              )}
            >
              <div className="text-xs font-semibold">Redirect + TUN</div>
              <p className="text-[11px] text-[var(--mf-ink-secondary)] mt-0.5">
                兼容性优先，适合内核缺少 TProxy 支持的固件。
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <div>
              <label className="block text-[11px] font-medium text-[var(--mf-ink-secondary)] mb-1">
                Nikki DNS 监听端口
              </label>
              <Input
                mono
                value={nikki.dnsListenPort}
                onChange={(e) => updateNikki({ dnsListenPort: e.target.value })}
                placeholder={String(DEFAULT_NIKKI_DNS_PORT)}
              />
            </div>
            {nikki.profileMode === "standalone" && (
              <div>
                <label className="block text-[11px] font-medium text-[var(--mf-ink-secondary)] mb-1">
                  Profile 文件名
                </label>
                <Input
                  mono
                  value={nikki.profileFileName}
                  onChange={(e) => updateNikki({ profileFileName: e.target.value })}
                  placeholder={DEFAULT_NIKKI_PROFILE_FILE}
                />
              </div>
            )}
          </div>

          {showCarrierHelper && (
            <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)]/40 p-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">Standalone 主载体节点缓存</span>
                <div className="flex items-center gap-1.5">
                  {hasFetchedCarrierRaw && (
                    <Button variant="tonal" size="sm" onClick={useFetchedCarrierYaml}>
                      用已拉取订阅
                    </Button>
                  )}
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="h-3 w-3" />
                    导入 YAML
                  </Button>
                  {nikkiCarrierYaml && (
                    <Button variant="text" size="sm" onClick={clearNikkiCarrierYaml}>
                      <X className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".yaml,.yml,.txt"
                className="hidden"
                onChange={handleCarrierFile}
              />
              <div className="text-[11px] text-[var(--mf-ink-secondary)]">
                {nikkiCarrierYaml
                  ? `已缓存：${nikkiCarrierYaml.name} (${formatBytes(byteLength(nikkiCarrierYaml.content))})`
                  : "未载入内联载体文件；如需保留主订阅私有节点请拉取或导入。"}
              </div>
            </div>
          )}
        </BentoCard>

        <BentoCard innerClassName="p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <Network className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
            防火墙、内存与兜底开关
          </div>

          <div className="divide-y divide-[var(--mf-divider)] text-xs">
            <div className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-medium">启用 IPv6 代理与 DNS 劫持</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  开启后同步打开 ipv6_proxy 与 ipv6_dns_hijack
                </div>
              </div>
              <Switch
                checked={nikki.ipv6}
                onCheckedChange={(v) => updateNikki({ ipv6: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-medium">路由器本机流量走代理 (router_proxy)</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  推荐关闭避免回环；订阅更新可走 Nikki 本地 mixed-port
                </div>
              </div>
              <Switch
                checked={nikki.routerProxy}
                onCheckedChange={(v) => updateNikki({ routerProxy: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-medium">应用时自动关闭防火墙流卸载</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  防止软件/硬件 Flow Offloading 绕过 TProxy 透明代理
                </div>
              </div>
              <Switch
                checked={nikki.disableFlowOffload}
                onCheckedChange={(v) => updateNikki({ disableFlowOffload: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-medium">低内存精简模式（512MB 路由器推荐）</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  精简非必要规则/探测开销，适配 BE6500 内存上限
                </div>
              </div>
              <Switch
                checked={nikki.lowMemory}
                onCheckedChange={(v) => updateNikki({ lowMemory: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <div>
                <div className="font-medium">未登记 LAN 设备兜底策略</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  成员白名单外设备的默认动作（当前白名单 {stats.enabledDevices} 台 / {stats.enabledMembers} 成员）
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant={nikki.fallbackAction === "DIRECT" ? "filled" : "outlined"}
                  size="sm"
                  onClick={() => updateNikki({ fallbackAction: "DIRECT" })}
                >
                  DIRECT
                </Button>
                <Button
                  variant={nikki.fallbackAction === "REJECT" ? "filled" : "outlined"}
                  size="sm"
                  onClick={() => updateNikki({ fallbackAction: "REJECT" })}
                >
                  REJECT
                </Button>
              </div>
            </div>
          </div>
        </BentoCard>
      </div>

      {/* 3. 校验结果告警（仅存在错误或警告时展示） */}
      {(validation.errors.length > 0 || validation.warnings.length > 0) && (
        <BentoCard innerClassName="p-3.5 space-y-2 text-xs">
          {validation.errors.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-error">
                <AlertCircle className="h-4 w-4" />
                存在 {validation.errors.length} 项配置错误（需修正后才可应用）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {validation.errors.map((err, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => jumpToIssue(err)}
                    className="rounded-[8px] border border-error/30 bg-error-container/40 px-2.5 py-1 text-left text-[11.5px] text-on-error-container hover:underline cursor-pointer"
                  >
                    {err}
                  </button>
                ))}
              </div>
            </div>
          )}
          {validation.warnings.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-warning">
                <AlertTriangle className="h-4 w-4" />
                {validation.warnings.length} 条建议提示
              </div>
              <div className="flex flex-wrap gap-1.5">
                {validation.warnings.slice(0, 6).map((w, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => jumpToIssue(w)}
                    className="rounded-[8px] border border-warning/30 bg-warning-container/40 px-2.5 py-1 text-left text-[11.5px] text-on-warning-container hover:underline cursor-pointer"
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>
          )}
        </BentoCard>
      )}

      {/* 4. 编译预览 & 本机 mihomo -t 校验 */}
      <BentoCard innerClassName="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileCode2 className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
            <span className="text-[13.5px] font-semibold truncate">{yamlFileName}</span>
            {yamlText && (
              <Badge variant="outline" className="font-mono text-[10.5px]">
                {lineCount(yamlText)} 行 · {formatBytes(byteLength(yamlText))}
              </Badge>
            )}
            {dirty && <Badge variant="warning">配置已修改，请重新编译</Badge>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="tonal"
              size="sm"
              disabled={!validation.ok}
              onClick={() => generate({ navigateToExport: false })}
            >
              <Play className="h-3.5 w-3.5" />
              编译 YAML
            </Button>
            <Button
              variant="outlined"
              size="sm"
              disabled={!validation.ok}
              onClick={handleVerifyLocal}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              本机 mihomo -t 预检
            </Button>
            <Button
              variant="outlined"
              size="sm"
              disabled={!yamlText}
              onClick={handleCopyYaml}
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </Button>
            <Button
              variant="outlined"
              size="sm"
              disabled={!yamlText}
              onClick={handleDownloadYaml}
            >
              <Download className="h-3.5 w-3.5" />
              下载
            </Button>
          </div>
        </div>

        {desktopMihomoOutput.text && (
          <div
            className={cn(
              "rounded-[10px] border px-3 py-2 text-xs font-mono whitespace-pre-wrap break-all",
              desktopMihomoOutput.ok === true
                ? "border-success/35 bg-success-container/40 text-on-success-container"
                : desktopMihomoOutput.ok === false
                  ? "border-error/35 bg-error-container/40 text-on-error-container"
                  : "border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)]/50 text-[var(--mf-ink-secondary)]"
            )}
          >
            {desktopMihomoOutput.text}
          </div>
        )}

        {yamlText ? (
          <CodeViewer value={yamlText} language="yaml" readOnly minHeight="320px" className="max-h-[460px]" />
        ) : (
          <div className="rounded-[10px] border border-dashed border-[var(--mf-divider)] p-8 text-center text-xs text-[var(--mf-ink-muted)]">
            点击上方「编译 YAML」在浏览器端即时生成路由器配置，或直接点击右上角「一键备份并应用」。
          </div>
        )}
      </BentoCard>

      {/* 5. 本机滚动快照与一键回滚 */}
      <BentoCard innerClassName="p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <RotateCcw className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
            本机滚动快照回滚（最多保留 2 份，防止占用闪存）
          </div>
          <span className="text-[11px] font-mono text-[var(--mf-ink-muted)]">
            /etc/mihomo-forge/backups/
          </span>
        </div>

        {routerBackups.length === 0 ? (
          <div className="text-xs text-[var(--mf-ink-muted)] py-2">
            暂无快照；首次执行「一键备份并应用」时将自动创建压缩快照。
          </div>
        ) : (
          <div className="divide-y divide-[var(--mf-divider)] text-xs">
            {routerBackups.map((bk) => (
              <div key={bk.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex items-center gap-2 font-mono">
                  <span className="font-medium text-[var(--mf-ink-primary)]">{bk.id}</span>
                  <span className="text-[11px] text-[var(--mf-ink-muted)]">
                    {formatBytes(bk.sizeBytes)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {confirmRollbackId === bk.id ? (
                    <>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={routerPushState.rollingBack}
                        onClick={() => {
                          setConfirmRollbackId(null);
                          rollbackRouterDeploy(bk.id);
                        }}
                      >
                        确认回滚并重启 Nikki
                      </Button>
                      <Button
                        variant="outlined"
                        size="sm"
                        onClick={() => setConfirmRollbackId(null)}
                      >
                        取消
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="outlined"
                      size="sm"
                      disabled={routerPushState.rollingBack}
                      onClick={() => setConfirmRollbackId(bk.id)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      回滚到此快照
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </BentoCard>

      <RouterPullDialog open={pullOpen} onOpenChange={setPullOpen} />
      <RouterPushDialog open={pushOpen} onOpenChange={setPushOpen} />
    </div>
  );
};
