import React, { useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Download,
  DownloadCloud,
  Edit3,
  FolderSync,
  Link2,
  Lock,
  MonitorOff,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
  Users
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { downloadTextFile } from "../../store/formatters";
import type { NikkiMemberImportMode } from "../../store/types";
import { BentoCard } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { Dialog } from "../../components/ui/Dialog";
import { cn } from "../../components/ui/utils";
import { BENTO_CONTAINER, BENTO_ITEM } from "../../theme/motion";
import { NikkiMemberDrawer } from "./NikkiMemberDrawer";
import { RouterPullDialog } from "./RouterPullDialog";
import { RouterPushDialog } from "./RouterPushDialog";
import {
  GROUP_PRESET_SHORT,
  guessNikkiFixNav,
  isNikkiIssue,
  RULE_PRESET_SHORT,
  summarizeImportedProject
} from "./nikkiHelpers";

export const NikkiMembersView: React.FC = () => {
  const {
    hasBridge,
    ui,
    nikkiWorkspace,
    nikkiOwnerUi,
    nikkiOwnerProfile,
    setNikkiOwnerProfileId,
    clearNikkiPulledSnapshot,
    exportNikkiProjectJson,
    importNikkiWorkspaceJson,
    assembled,
    profileStore,
    activeProfileId,
    validation,
    routerConnected,
    routerConfig,
    routerHealth,
    setRouterConnectOpen,
    setActiveNav,
    addNikkiMember,
    updateNikkiMember,
    removeNikkiMember,
    addMemberFromLocalProfile,
    syncMemberFromLocalProfile,
    importJsonFileToMember,
    pushToast
  } = useForge();

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [pullDialogOpen, setPullDialogOpen] = useState(false);
  const [pushDialogOpen, setPushDialogOpen] = useState(false);
  const [modalImportMode, setModalImportMode] = useState<NikkiMemberImportMode>("full");
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const nikkiJsonInputRef = useRef<HTMLInputElement | null>(null);

  const nikki = ui.nikki;
  const carrierId = nikkiOwnerUi.carrierProvider.trim();

  const providerMetaMap = useMemo(() => {
    const map: Record<string, { name: string; hasDoh: boolean }> = {
      p_custom: { name: "自建节点池", hasDoh: false }
    };
    for (const p of nikkiOwnerUi.providers) {
      const pid = p.id.trim();
      if (pid) {
        map[pid] = {
          name: p.name.trim() || pid,
          hasDoh: Boolean(p.extraProxyDns && Object.keys(p.extraProxyDns).length > 0)
        };
      }
    }
    return map;
  }, [nikkiOwnerUi.providers]);

  const handleExportNikkiConfig = () => {
    downloadTextFile("mihomo-forge-nikki.json", exportNikkiProjectJson(false));
    const ownerLabel =
      nikkiWorkspace.ownerSourceMode === "pulled-snapshot"
        ? "独立路由器拉取快照"
        : nikkiOwnerProfile?.name || "当前客户端方案";
    pushToast({
      level: "ok",
      title: "已导出 Nikki 完整工程 (mihomo-forge-nikki.json)",
      detail: `已自动合并「${ownerLabel}」与 Nikki 路由配置为完整单文件。`
    });
  };

  const handleImportNikkiConfig = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const res = importNikkiWorkspaceJson(text);
      if (!res.ok) {
        pushToast({ level: "error", title: "导入独立 Nikki 配置失败", detail: res.error });
      }
    } catch (err) {
      pushToast({
        level: "error",
        title: "读取 Nikki 配置文件失败",
        detail: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const stats = useMemo(() => {
    const enabledMembers = nikki.members.filter((m) => m.enabled);
    const enabledDevices = enabledMembers.reduce(
      (acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length,
      0
    );
    const totalDevices = nikki.members.reduce(
      (acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length,
      0
    );
    return {
      totalMembers: nikki.members.length,
      enabledMembers: enabledMembers.length,
      enabledDevices,
      totalDevices
    };
  }, [nikki.members]);

  const nikkiAllIssues = useMemo(() => {
    const errors = validation.errors.filter(isNikkiIssue);
    const warnings = validation.warnings.filter(isNikkiIssue);
    return { errors, warnings };
  }, [validation.errors, validation.warnings]);

  const localProfileSummaries = useMemo(
    () =>
      profileStore.items.map((item) => ({
        item,
        isActive: item.id === activeProfileId,
        summary: summarizeImportedProject(
          item.id === activeProfileId ? assembled.project : item.data
        )
      })),
    [activeProfileId, assembled.project, profileStore.items]
  );

  const handleAddManualMember = () => {
    const idx = addNikkiMember();
    setEditingIndex(idx);
  };

  const handleImportNewJsonFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      importJsonFileToMember(null, text, file.name, "full");
    } catch (err) {
      pushToast({
        level: "error",
        title: "读取工程 JSON 文件失败",
        detail: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const routerTargetLabel = __ROUTER_EDITION__
    ? ""
    : routerConfig.host.trim()
      ? `${routerConfig.username || "root"}@${routerConfig.host.trim()}${
          routerConfig.port && routerConfig.port !== 22 ? `:${routerConfig.port}` : ""
        }`
      : "尚未配置 SSH 地址";

  const routerRunning = routerHealth?.nikkiStatus === "running";

  const routerVersionSummary = useMemo(() => {
    if (!routerConnected || !routerHealth) return "";
    return [routerHealth.firmware, routerHealth.mihomoVersion].filter(Boolean).join(" · ");
  }, [routerConnected, routerHealth]);

  const routerMemMiB =
    routerHealth?.memAvailMb != null && routerHealth.memAvailMb !== ""
      ? `${routerHealth.memAvailMb}`
      : "";

  const flowAndRouterProxyOk =
    nikki.disableFlowOffload && !nikki.routerProxy && !routerHealth?.flowOffloading;

  const flowAndRouterProxyLabel = routerHealth?.flowOffloading
    ? "实机流卸载开启"
    : nikki.disableFlowOffload && !nikki.routerProxy
      ? "均已关闭"
      : !nikki.disableFlowOffload && nikki.routerProxy
        ? "均未关闭"
        : nikki.routerProxy
          ? "本机代理开启"
          : "保留流卸载";

  const fallbackLabel =
    nikki.fallbackAction === "REJECT" ? "黑名单拦截 (REJECT)" : "白名单隔离 (DIRECT)";

  return (
    <motion.div
      variants={BENTO_CONTAINER}
      initial="hidden"
      animate="show"
      className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.72fr)_minmax(300px,1fr)] gap-3 items-start"
    >
      {/* ==================== LEFT 64%: Router Connection + Members & Isolation ==================== */}
      <div className="flex flex-col gap-3 min-w-0">
        {/* 1. 路由器连接与双向同步卡 */}
        <motion.div variants={BENTO_ITEM}>
          <BentoCard innerClassName="p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full shrink-0",
                    routerConnected
                      ? routerRunning
                        ? "bg-success live-dot"
                        : "bg-warning"
                      : "bg-[var(--mf-ink-muted)]/60"
                  )}
                />
                <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--mf-ink-primary)] truncate">
                  {routerConnected
                    ? `Nikki 路由器 · ${routerHealth?.host || routerConfig.host}`
                    : "Nikki 路由器直连与同步"}
                </h2>
                <Badge
                  variant={routerConnected ? (routerRunning ? "success" : "warning") : "default"}
                  className="text-[10.5px]"
                >
                  {routerConnected
                    ? routerRunning
                      ? "运行中"
                      : routerHealth?.nikkiStatus || "在线"
                    : __ROUTER_EDITION__ || hasBridge
                      ? "未连接"
                      : "离线网页版"}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {!__ROUTER_EDITION__ && (
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => setRouterConnectOpen(true)}
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    连接设置
                  </Button>
                )}
                <Button
                  variant="outlined"
                  size="sm"
                  aria-label="从路由器拉取当前配置"
                  onClick={() => setPullDialogOpen(true)}
                >
                  <DownloadCloud className="h-3.5 w-3.5" />
                  {__ROUTER_EDITION__ ? "拉取本机配置" : "拉取配置"}
                </Button>
                <Button
                  variant="filled"
                  size="sm"
                  onClick={() => setPushDialogOpen(true)}
                >
                  <Rocket className="h-3.5 w-3.5" />
                  {__ROUTER_EDITION__ ? "一键应用" : "安全推送"}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--mf-ink-secondary)]">
              <span className="font-mono text-[var(--mf-ink-primary)]">
                {__ROUTER_EDITION__ ? routerHealth?.host || "本机路由器" : routerTargetLabel}
              </span>
              {routerVersionSummary && <span>{routerVersionSummary}</span>}
              {routerConnected && routerMemMiB && (
                <span className="font-mono">可用内存 {routerMemMiB} MiB</span>
              )}
              {routerConnected && routerHealth?.overlayAvail && (
                <span className="font-mono">Overlay 余 {routerHealth.overlayAvail}</span>
              )}
              <span className="text-[var(--mf-ink-muted)]">
                {nikki.profileMode === "mixin"
                  ? "Mixin (/etc/nikki/mixin.yaml)"
                  : `Standalone (${nikki.profileFileName || "forge-nikki.yaml"})`}
              </span>
            </div>

            {/* 独立保存与客户端引用条：主用户只读引用客户端方案，杜绝互相覆盖 */}
            <div className="pt-2 border-t border-[var(--mf-divider)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--mf-ink-secondary)] shrink-0">
                  <Link2 className="h-3.5 w-3.5" />
                  主用户引用客户端方案
                </span>
                {nikkiWorkspace.ownerSourceMode === "pulled-snapshot" ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="warning" className="text-[10.5px]">
                      独立路由器拉取快照（不修改客户端）
                    </Badge>
                    <Button
                      variant="outlined"
                      size="sm"
                      onClick={clearNikkiPulledSnapshot}
                      className="h-7 px-2 text-[11px]"
                    >
                      切回引用「{nikkiOwnerProfile?.name || "默认方案"}」
                    </Button>
                  </div>
                ) : (
                  <div className="w-44">
                    <Select
                      aria-label="主用户引用的客户端方案"
                      value={nikkiOwnerProfile?.id || profileStore.activeId}
                      onValueChange={setNikkiOwnerProfileId}
                      options={profileStore.items.map((p) => ({
                        value: p.id,
                        label: p.name
                      }))}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {!__ROUTER_EDITION__ && (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    nikki-workspace.json
                  </Badge>
                )}
                <input
                  ref={nikkiJsonInputRef}
                  type="file"
                  accept=".json"
                  aria-label="导入独立 Nikki 配置 JSON"
                  className="hidden"
                  onChange={handleImportNikkiConfig}
                />
                <Button
                  variant="text"
                  size="sm"
                  onClick={() => nikkiJsonInputRef.current?.click()}
                  className="h-7 px-2 text-[11px]"
                >
                  <Upload className="h-3 w-3" />
                  导入 Nikki
                </Button>
                <Button
                  variant="text"
                  size="sm"
                  title="自动应用主用户客户端配置，导出完整 Nikki 单文件工程 JSON"
                  onClick={handleExportNikkiConfig}
                  className="h-7 px-2 text-[11px]"
                >
                  <Download className="h-3 w-3" />
                  导出 Nikki
                </Button>
              </div>
            </div>

            {!__ROUTER_EDITION__ && !hasBridge && (
              <div className="flex items-center gap-2 rounded-[10px] border border-warning/25 bg-warning-container/45 px-3 py-1.5 text-[11.5px] text-on-warning-container">
                <MonitorOff className="h-3.5 w-3.5 text-warning shrink-0" />
                <span>
                  当前为离线网页版：直连路由器拉取/同步/推送需使用桌面版{" "}
                  <code className="font-mono">MihomoForge.exe</code>，手动生成配置与部署脚本完全可用。
                </span>
              </div>
            )}
          </BentoCard>
        </motion.div>

        {/* 2. 成员与多用户方案卡（单层扁平分割行，无卡中卡） */}
        <motion.div variants={BENTO_ITEM}>
          <BentoCard innerClassName="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--mf-divider)]">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
                <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--mf-ink-primary)]">
                  成员与多用户方案
                </h2>
                <span className="font-mono text-[11.5px] text-[var(--mf-ink-muted)]">
                  {stats.enabledMembers}/{stats.totalMembers}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <input
                  ref={jsonFileInputRef}
                  type="file"
                  accept=".json"
                  aria-label="导入工程 JSON 为新成员"
                  className="hidden"
                  onChange={handleImportNewJsonFile}
                />
                <Button
                  variant="text"
                  size="sm"
                  onClick={() => jsonFileInputRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" />
                  导入 JSON
                </Button>
                <Button
                  variant="outlined"
                  size="sm"
                  aria-label="从本地方案导入成员"
                  onClick={() => setImportModalOpen(true)}
                >
                  <FolderSync className="h-3.5 w-3.5" />
                  导入客户端方案
                </Button>
                <Button variant="filled" size="sm" onClick={handleAddManualMember}>
                  <Plus className="h-3.5 w-3.5" />
                  添加成员
                </Button>
              </div>
            </div>

            {/* 成员列表：极简 hairline 分割线 */}
            <div className="divide-y divide-[var(--mf-divider)]">
              {nikki.members.map((member, idx) => {
                const isOwner = member.role === "owner";
                const hasImported = Boolean(member.importedProject);
                const importMode =
                  member.importMode === "providers-only" ? "providers-only" : "full";
                const importedSummary = hasImported
                  ? summarizeImportedProject(member.importedProject)
                  : null;
                const memberHasDoh = hasImported
                  ? Boolean(importedSummary?.hasDoh)
                  : member.providers.some((pid) => providerMetaMap[pid]?.hasDoh);
                const displayName =
                  member.name.trim() || member.id.trim() || `成员 ${idx + 1}`;
                const validDeviceCount = member.devices.filter((d) => d.ip.trim()).length;

                return (
                  <div
                    key={`${member.role}-${idx}`}
                    className={cn(
                      "flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-1.5 -mx-1.5 rounded-[10px] transition-colors hover:bg-[var(--mf-nav-hover-bg)]",
                      !member.enabled && "opacity-60"
                    )}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span
                        className={cn(
                          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] font-mono text-xs font-semibold",
                          isOwner
                            ? "bg-[var(--mf-ink-primary)] text-[var(--mf-btn-on-primary)]"
                            : "bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-secondary)]"
                        )}
                      >
                        {isOwner ? "我" : idx + 1}
                      </span>

                      <div className="min-w-0 flex-1 space-y-1">
                        {/* 第一行：名称 + 极简芯片 */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13.5px] font-semibold text-[var(--mf-ink-primary)] truncate">
                            {displayName}
                          </span>
                          <Badge variant={isOwner ? "primary" : "default"}>
                            {isOwner ? "主用户" : `user_${member.id.trim() || "?"}`}
                          </Badge>
                          <Badge variant="default">
                            {validDeviceCount} 台白名单设备
                          </Badge>
                          {memberHasDoh && (
                            <Badge variant="success">
                              <Lock className="h-2.5 w-2.5" />
                              独立 DoH
                            </Badge>
                          )}
                          {!member.enabled && <Badge variant="outline">已禁用</Badge>}
                        </div>

                        {/* 第二行：来源方案或订阅摘要 */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--mf-ink-secondary)]">
                          {hasImported && importedSummary ? (
                            <>
                              <span className="font-medium text-[var(--mf-ink-primary)]">
                                {member.sourceProfileId ? "本地方案：" : "JSON 方案："}
                                {member.sourceProfileName || "已导入工程"}
                              </span>
                              <span className="text-[var(--mf-ink-muted)]">
                                {importMode === "full" ? "完整方案" : "仅订阅源"} ·{" "}
                                {importedSummary.providersCount} 订阅 · {importedSummary.groupsCount} 分组 ·{" "}
                                {importedSummary.rulesCount} 规则
                              </span>
                            </>
                          ) : (
                            <>
                              <span>
                                {member.providers.length > 0
                                  ? member.providers
                                      .map((pid) => {
                                        const name = providerMetaMap[pid]?.name || pid;
                                        return carrierId && pid === carrierId
                                          ? `${name} (主)`
                                          : name;
                                      })
                                      .join(" / ")
                                  : member.rulePreset === "direct"
                                    ? "全部直连模式（无需绑定订阅）"
                                    : "未绑定订阅源"}
                              </span>
                              <span className="text-[var(--mf-ink-muted)]">
                                · {GROUP_PRESET_SHORT[member.groupPreset]} ·{" "}
                                {RULE_PRESET_SHORT[member.rulePreset]}
                              </span>
                            </>
                          )}
                        </div>

                        {/* 第三行：设备 IP 摘要（单行轻量展示，保证精确 IP 节点匹配） */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[var(--mf-ink-muted)]">
                          {member.devices.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => setActiveNav("nikki-devices")}
                              className="inline-flex items-center gap-1 text-[var(--mf-ink-secondary)] hover:text-[var(--mf-ink-primary)] transition-colors cursor-pointer"
                            >
                              <span>尚未登记设备 IP</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          ) : (
                            member.devices.map((dev, dIdx) => (
                              <span
                                key={dIdx}
                                className="inline-flex items-center gap-1"
                              >
                                <span className="font-mono text-[var(--mf-ink-primary)]">
                                  {dev.ip.trim() || "未填 IP"}
                                </span>
                                {dev.name.trim() && (
                                  <span className="text-[var(--mf-ink-muted)]">
                                    ({dev.name.trim()})
                                  </span>
                                )}
                                {dev.staticDhcp && (
                                  <span className="rounded bg-[var(--mf-pill-subtle)] px-1 text-[10px] text-[var(--mf-ink-secondary)]">
                                    DHCP
                                  </span>
                                )}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 右侧操作区 */}
                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      {hasImported && member.sourceProfileId && (
                        <Button
                          variant="outlined"
                          size="sm"
                          aria-label="同步最新"
                          onClick={() => syncMemberFromLocalProfile(idx)}
                        >
                          <RefreshCw className="h-3 w-3" />
                          同步
                        </Button>
                      )}
                      <Button
                        variant="outlined"
                        size="sm"
                        onClick={() => setEditingIndex(idx)}
                      >
                        <Edit3 className="h-3 w-3" />
                        编辑
                      </Button>
                      {!isOwner && (
                        <Button
                          variant="text"
                          size="icon"
                          title="删除该成员"
                          aria-label={`删除成员 ${displayName}`}
                          onClick={() => removeNikkiMember(idx)}
                          className="text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Switch
                        aria-label={`启用成员 ${displayName}`}
                        checked={member.enabled}
                        onCheckedChange={(v) => updateNikkiMember(idx, { enabled: v })}
                      />
                    </div>
                  </div>
                );
              })}

              {/* 固定只读行：未纳管局域网设备（室友）白名单自动绕过说明 */}
              <div className="flex items-center justify-between gap-3 py-3 px-1.5 -mx-1.5">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--mf-pill-subtle)] font-mono text-xs font-semibold text-[var(--mf-ink-secondary)]">
                    直
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-medium text-[var(--mf-ink-primary)]">
                        其余局域网设备（室友 / 访客）
                      </span>
                      <Badge variant="default">
                        {nikki.fallbackAction === "REJECT" ? "兜底拦截" : "自动绕过"}
                      </Badge>
                    </div>
                    <div className="text-[11.5px] text-[var(--mf-ink-muted)] truncate">
                      {nikki.fallbackAction === "REJECT"
                        ? "未登记设备兜底动作已设为 REJECT，白名单外流量将被拒绝"
                        : "白名单隔离生效中 · 100% 直连不经过 Mihomo 透明代理"}
                    </div>
                  </div>
                </div>
                <span className="text-xs text-[var(--mf-ink-muted)] shrink-0">已保护</span>
              </div>
            </div>
          </BentoCard>
        </motion.div>
      </div>

      {/* ==================== RIGHT 36%: Router Security Baseline + 2x2 Compact Metrics ==================== */}
      <div className="flex flex-col gap-3 min-w-0">
        {/* 1. 路由器安全基线卡 */}
        <motion.div variants={BENTO_ITEM}>
          <BentoCard innerClassName="p-4 space-y-3.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
                  <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--mf-ink-primary)] truncate">
                    路由器安全基线
                  </h2>
                </div>
                <Badge variant="default">
                  {nikki.lowMemory ? "低内存预设" : "标准预设"}
                </Badge>
              </div>
              <p className="text-xs text-[var(--mf-ink-muted)]">
                推送前自动执行 /tmp 隔离语法预检与快照备份
              </p>
            </div>

            <div className="space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[var(--mf-ink-primary)] font-medium">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  透明代理模式
                </span>
                <span className="font-mono text-[var(--mf-ink-secondary)]">
                  {nikki.proxyMode === "tproxy" ? "TPROXY" : "TUN"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[var(--mf-ink-primary)] font-medium">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  访问控制策略
                </span>
                <span className="font-mono text-[var(--mf-ink-secondary)]">{fallbackLabel}</span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[var(--mf-ink-primary)] font-medium">
                  {flowAndRouterProxyOk ? (
                    <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
                  )}
                  流卸载 / 本机代理
                </span>
                <span
                  className={cn(
                    "font-mono",
                    flowAndRouterProxyOk ? "text-[var(--mf-ink-secondary)]" : "text-warning"
                  )}
                >
                  {flowAndRouterProxyLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[var(--mf-ink-primary)] font-medium">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  DNS 监听 / IPv6
                </span>
                <span className="font-mono text-[var(--mf-ink-secondary)]">
                  :{nikki.dnsListenPort || "1053"} · {nikki.ipv6 ? "IPv6 开" : "IPv4"}
                </span>
              </div>
            </div>

            {/* 校验错误 / 警告（可点击直达修复页） */}
            {(nikkiAllIssues.errors.length > 0 || nikkiAllIssues.warnings.length > 0) && (
              <div className="space-y-1.5 border-t border-[var(--mf-divider)] pt-3">
                {nikkiAllIssues.errors.slice(0, 3).map((err, i) => (
                  <button
                    key={`ne-${i}`}
                    type="button"
                    onClick={() => setActiveNav(guessNikkiFixNav(err))}
                    className="w-full flex items-start gap-2 rounded-[10px] border border-error/25 bg-error-container/45 px-2.5 py-1.5 text-left text-[11.5px] text-on-error-container hover:bg-error-container/70 transition-colors cursor-pointer"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-error" />
                    <span className="flex-1 break-all">{err}</span>
                  </button>
                ))}
                {nikkiAllIssues.warnings.slice(0, 2).map((warn, i) => (
                  <button
                    key={`nw-${i}`}
                    type="button"
                    onClick={() => setActiveNav(guessNikkiFixNav(warn))}
                    className="w-full flex items-start gap-2 rounded-[10px] border border-warning/25 bg-warning-container/45 px-2.5 py-1.5 text-left text-[11.5px] text-on-warning-container hover:bg-warning-container/70 transition-colors cursor-pointer"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-warning" />
                    <span className="flex-1 break-all">{warn}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1.5 pt-0.5">
              <Button
                variant="filled"
                size="lg"
                className="w-full"
                onClick={() =>
                  hasBridge && routerConnected
                    ? setPushDialogOpen(true)
                    : setActiveNav("nikki-export")
                }
              >
                <Play className="h-3.5 w-3.5" />
                {hasBridge && routerConnected ? "编译并推送到路由器" : "前往生成与部署"}
              </Button>
              {hasBridge && routerConnected && (
                <button
                  type="button"
                  onClick={() => setActiveNav("nikki-export")}
                  className="w-full py-1 text-center text-[11.5px] text-[var(--mf-ink-muted)] hover:text-[var(--mf-ink-primary)] transition-colors cursor-pointer"
                >
                  查看 YAML 产物与部署脚本 →
                </button>
              )}
            </div>
          </BentoCard>
        </motion.div>

        {/* 2. 2x2 紧凑指标格 */}
        <motion.div variants={BENTO_ITEM} className="grid grid-cols-2 gap-3">
          <div className="glass-card rounded-[18px] p-3.5">
            <div className="text-xs text-[var(--mf-ink-secondary)] mb-1.5">启用成员</div>
            <div className="text-[20px] font-semibold tracking-[-0.025em] text-[var(--mf-ink-primary)] leading-tight tabular-nums">
              {stats.enabledMembers}
              <span className="ml-1 text-xs font-medium text-[var(--mf-ink-muted)]">
                / {stats.totalMembers} 位
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveNav("nikki-devices")}
            className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer"
          >
            <div className="text-xs text-[var(--mf-ink-secondary)] mb-1.5">白名单设备</div>
            <div className="text-[20px] font-semibold tracking-[-0.025em] text-[var(--mf-ink-primary)] leading-tight tabular-nums">
              {stats.enabledDevices}
              <span className="ml-1 text-xs font-medium text-[var(--mf-ink-muted)]">台</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              __ROUTER_EDITION__ ? setActiveNav("nikki-export") : setRouterConnectOpen(true)
            }
            className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer"
          >
            <div className="text-xs text-[var(--mf-ink-secondary)] mb-1.5">Overlay / 内存</div>
            {routerConnected && routerHealth ? (
              <div className="space-y-0.5">
                <div className="text-[18px] font-semibold tracking-[-0.025em] text-[var(--mf-ink-primary)] leading-tight tabular-nums">
                  {routerMemMiB || "—"}
                  {routerMemMiB && (
                    <span className="ml-1 text-xs font-medium text-[var(--mf-ink-muted)]">
                      MiB
                    </span>
                  )}
                </div>
                {routerHealth.overlayAvail && (
                  <div className="font-mono text-[11px] text-[var(--mf-ink-muted)] truncate">
                    余 {routerHealth.overlayAvail}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[15px] font-semibold text-[var(--mf-ink-muted)] leading-tight pt-0.5">
                待体检
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveNav("nikki-network")}
            className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer"
          >
            <div className="text-xs text-[var(--mf-ink-secondary)] mb-1.5">代理模式</div>
            <div className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mf-ink-primary)] leading-tight font-mono">
              {nikki.proxyMode === "tproxy" ? "TPROXY" : "TUN"}
            </div>
            <div className="font-mono text-[11px] text-[var(--mf-ink-muted)] mt-0.5">
              DNS :{nikki.dnsListenPort || "1053"}
            </div>
          </button>
        </motion.div>
      </div>

      {/* 从本地保存方案导入成员对话框 */}
      <Dialog
        open={importModalOpen}
        onOpenChange={setImportModalOpen}
        title="从本地保存方案导入成员"
        description="选择任意本地已保存的 Mihomo Forge 方案，一键创建独立隔离成员并自动命名空间化其订阅与规则。"
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--mf-ink-primary)]">导入方式</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                aria-pressed={modalImportMode === "full"}
                onClick={() => setModalImportMode("full")}
                className={cn(
                  "rounded-[12px] border p-3 text-left transition-all cursor-pointer",
                  modalImportMode === "full"
                    ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                    : "glass-surface-subtle hover:bg-[var(--mf-nav-hover-bg)]"
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    完整导入方案（推荐）
                  </span>
                  {modalImportMode === "full" && <Badge variant="primary">已选</Badge>}
                </div>
                <div className="text-[11px] text-[var(--mf-ink-muted)] mt-1">
                  订阅 + 专属分组 + 完整分流规则
                </div>
              </button>
              <button
                type="button"
                aria-pressed={modalImportMode === "providers-only"}
                onClick={() => setModalImportMode("providers-only")}
                className={cn(
                  "rounded-[12px] border p-3 text-left transition-all cursor-pointer",
                  modalImportMode === "providers-only"
                    ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                    : "glass-surface-subtle hover:bg-[var(--mf-nav-hover-bg)]"
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    仅导入订阅源
                  </span>
                  {modalImportMode === "providers-only" && <Badge variant="primary">已选</Badge>}
                </div>
                <div className="text-[11px] text-[var(--mf-ink-muted)] mt-1">
                  仅提取订阅与节点，配合轻量预设
                </div>
              </button>
            </div>
          </div>

          <div className="max-h-72 divide-y divide-[var(--mf-divider)] overflow-y-auto pr-1">
            {localProfileSummaries.map(({ item, isActive, summary }) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5 px-1"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-[var(--mf-ink-primary)] truncate">
                      {item.name}
                    </span>
                    {isActive && <Badge variant="primary">当前方案</Badge>}
                    {summary.hasDoh && <Badge variant="success">专属 DoH</Badge>}
                  </div>
                  <div className="text-[11px] text-[var(--mf-ink-muted)]">
                    {`${summary.providersCount} 个订阅 · ${summary.customNodesCount} 个自建节点 · ${summary.groupsCount} 个分组 · ${summary.rulesCount} 条规则`}
                  </div>
                </div>
                <Button
                  variant="filled"
                  size="sm"
                  aria-label={`导入方案 ${item.name}`}
                  onClick={() => {
                    addMemberFromLocalProfile(item.id, modalImportMode);
                    setImportModalOpen(false);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  导入为成员
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Dialog>

      <NikkiMemberDrawer index={editingIndex} onClose={() => setEditingIndex(null)} />
      <RouterPullDialog open={pullDialogOpen} onOpenChange={setPullDialogOpen} />
      <RouterPushDialog open={pushDialogOpen} onOpenChange={setPushDialogOpen} />
    </motion.div>
  );
};
