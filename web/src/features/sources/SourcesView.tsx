import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  DownloadCloud,
  Globe,
  ListOrdered,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Upload
} from "lucide-react";
import { REGIONS } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { cn } from "../../components/ui/utils";
import { isNikkiIssue } from "../nikki/nikkiHelpers";
import { ProvidersTab } from "./ProvidersTab";
import { CustomNodesTab } from "./CustomNodesTab";
import { ShareLinkImportDialog } from "./ShareLinkImportDialog";

const PROTOCOL_SHORT: Record<string, string> = {
  ss: "SS",
  vless: "VLESS",
  vmess: "VMess",
  trojan: "Trojan",
  hysteria2: "Hy2",
  hy2: "Hy2",
  anytls: "AnyTLS",
  tuic: "TUIC",
  socks5: "S5",
  http: "HTTP"
};

export const SourcesView: React.FC = () => {
  const {
    hasBridge,
    ui,
    fetchedSubs,
    fetchSettings,
    fetchInFlight,
    liveNodePool,
    regionLiveCounts,
    otherLiveCount,
    validation,
    setFetchSettings,
    fetchAllProviders,
    addProvider,
    renumberProviders,
    addCustomNode,
    updateUi,
    generate,
    setActiveNav,
    setAppMode
  } = useForge();

  const [subTab, setSubTab] = useState<"providers" | "nodes">("providers");
  const [importOpen, setImportOpen] = useState(false);
  const [editingProviderIndex, setEditingProviderIndex] = useState<number | null>(null);
  const [editingNodeIndex, setEditingNodeIndex] = useState<number | null>(null);

  const busy = Object.values(fetchInFlight).some(Boolean);
  const carrierProv = ui.carrierProvider.trim()
    ? ui.providers.find((p) => p.id.trim() === ui.carrierProvider.trim())
    : null;

  const enabledRegionCount = useMemo(
    () => Object.values(ui.regions).filter((r) => r.checked).length,
    [ui.regions]
  );
  const totalGroupCount = enabledRegionCount + ui.customGroups.length;

  const clientErrors = useMemo(
    () => validation.errors.filter((msg) => !isNikkiIssue(msg)),
    [validation.errors]
  );
  const clientWarnings = useMemo(
    () => validation.warnings.filter((msg) => !isNikkiIssue(msg)),
    [validation.warnings]
  );
  const clientValidOk = clientErrors.length === 0;

  const activeRuleCount = useMemo(
    () => ui.ruleItems.filter((r) => !r.disabled).length,
    [ui.ruleItems]
  );
  const totalRuleProviders = useMemo(
    () =>
      Object.values(ui.builtinRuleProviders).filter(Boolean).length +
      ui.customRuleProviders.length,
    [ui.builtinRuleProviders, ui.customRuleProviders.length]
  );

  // Real DoH & Hosts alignment telemetry
  const dnsHostsTelemetry = useMemo(() => {
    let syncedHosts = 0;
    let syncedProxyDns = 0;
    let unsyncedHostsSubs = 0;
    let unsyncedDnsSubs = 0;
    let carrierHosts = 0;
    let carrierDns = 0;
    let dohProviderCount = 0;

    const carrierId = ui.carrierProvider.trim();
    for (const p of ui.providers) {
      const pid = p.id.trim();
      const extraH = p.extraHosts ? Object.keys(p.extraHosts).length : 0;
      const extraD = p.extraProxyDns ? Object.keys(p.extraProxyDns).length : 0;
      syncedHosts += extraH;
      syncedProxyDns += extraD;

      const cache = pid ? fetchedSubs[pid] : undefined;
      const hasDoh = extraD > 0 || Boolean(cache?.ok && cache.hasCustomProxyDns);
      if (hasDoh) dohProviderCount++;

      if (cache?.ok) {
        if (pid && pid === carrierId) {
          carrierHosts += cache.hostsCount || 0;
          carrierDns += cache.proxyDnsCount || 0;
        } else {
          if (cache.hasCustomHosts && extraH === 0) unsyncedHostsSubs++;
          if (cache.hasCustomProxyDns && extraD === 0) unsyncedDnsSubs++;
        }
      }
    }
    return {
      syncedHosts,
      syncedProxyDns,
      unsyncedHostsSubs,
      unsyncedDnsSubs,
      carrierHosts,
      carrierDns,
      dohProviderCount
    };
  }, [fetchedSubs, ui.carrierProvider, ui.providers]);

  const nikkiDeviceCount = useMemo(
    () => ui.nikki.members.reduce((acc, m) => acc + m.devices.length, 0),
    [ui.nikki.members]
  );

  // Compact live region bars (top 4 regions + optional other)
  const regionBars = useMemo(() => {
    if (liveNodePool.length === 0) return [];
    const items: Array<{ code: string; label: string; count: number }> = [];
    for (const code of ui.regionOrder) {
      const cnt = regionLiveCounts[code] || 0;
      if (cnt > 0) {
        items.push({ code, label: REGIONS[code]?.label || code, count: cnt });
      }
    }
    items.sort((a, b) => b.count - a.count);
    const top = items.slice(0, 4);
    const tailSum = items.slice(4).reduce((acc, x) => acc + x.count, 0) + (otherLiveCount || 0);
    if (tailSum > 0 && top.length < 4) {
      top.push({ code: "OTHER", label: "其他地区", count: tailSum });
    }
    const maxCount = Math.max(1, ...top.map((item) => item.count));
    return top.map((item) => ({
      ...item,
      pct: Math.max(8, Math.round((item.count / maxCount) * 100))
    }));
  }, [liveNodePool.length, otherLiveCount, regionLiveCounts, ui.regionOrder]);

  // Compact top protocols overview for summary tile
  const protocolSummary = useMemo(() => {
    if (liveNodePool.length > 0) {
      const counts = new Map<string, number>();
      for (const n of liveNodePool) {
        const key = (n.type || "unknown").toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      const top = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([k]) => PROTOCOL_SHORT[k] || k.toUpperCase());
      return top.join(" · ") || "—";
    }
    if (ui.customNodes.length > 0) {
      const top = Array.from(new Set(ui.customNodes.map((n) => PROTOCOL_SHORT[n.type] || n.type.toUpperCase()))).slice(0, 2);
      return top.join(" · ");
    }
    return "待拉取";
  }, [liveNodePool, ui.customNodes]);

  const prefixSummary = useMemo(() => {
    if (carrierProv) {
      return `主订阅：${carrierProv.name.trim() || carrierProv.id}`;
    }
    const ids = ui.providers
      .map((p) => p.id.trim().split("_")[0])
      .filter(Boolean)
      .slice(0, 3);
    return ids.length > 0 ? ids.map((s) => `${s}_`).join(" / ") : "等待添加";
  }, [carrierProv, ui.providers]);

  const dohSummary = useMemo(() => {
    const unsynced = dnsHostsTelemetry.unsyncedHostsSubs + dnsHostsTelemetry.unsyncedDnsSubs;
    if (unsynced > 0) return `${unsynced} 项待同步`;
    if (dnsHostsTelemetry.dohProviderCount > 0) {
      return `${dnsHostsTelemetry.dohProviderCount} 个机场`;
    }
    const totalHosts = dnsHostsTelemetry.syncedHosts + dnsHostsTelemetry.carrierHosts;
    if (totalHosts > 0) return `${totalHosts} 条 hosts`;
    return "自动识别";
  }, [dnsHostsTelemetry]);

  const jumpForIssue = (msg: string) => {
    if (msg.includes("规则") || msg.includes("MATCH")) {
      setActiveNav("rules");
    } else if (msg.includes("分组") || msg.includes("地区")) {
      setActiveNav("groups");
    } else {
      setActiveNav("export");
    }
  };

  const handleLinkKeyDown = (e: React.KeyboardEvent, action: () => void) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      action();
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.72fr)_minmax(300px,1fr)] gap-3 items-start">
        {/* LEFT 64%: Sources Card + Compact Bottom 2-Col Widgets */}
        <div className="flex flex-col gap-3 min-w-0">
          {/* 1. Primary Single-Layer Sources Card */}
          <section className="glass-card rounded-[18px] p-4 sm:p-[18px]">
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-[var(--mf-divider)]">
              <SegmentedTabs
                layoutId="sources-subtabs"
                value={subTab}
                onChange={setSubTab}
                items={[
                  {
                    value: "providers",
                    label: "机场订阅",
                    badge: ui.providers.length
                  },
                  {
                    value: "nodes",
                    label: "自建节点",
                    badge: ui.customNodes.length
                  }
                ]}
              />

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {hasBridge && (
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={busy || ui.providers.length === 0}
                    onClick={fetchAllProviders}
                    className="rounded-[9px]"
                  >
                    <RefreshCw className={busy ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
                    {busy ? "正在拉取…" : "一键拉取全部"}
                  </Button>
                )}
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => setImportOpen(true)}
                  className="rounded-[9px]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  批量导入分享链接
                </Button>
                {subTab === "providers" ? (
                  <Button
                    variant="filled"
                    size="sm"
                    onClick={() => {
                      const idx = addProvider();
                      setEditingProviderIndex(idx);
                    }}
                    className="rounded-[9px]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加机场
                  </Button>
                ) : (
                  <Button
                    variant="filled"
                    size="sm"
                    onClick={() => {
                      const idx = addCustomNode();
                      setEditingNodeIndex(idx);
                    }}
                    className="rounded-[9px]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加节点
                  </Button>
                )}
              </div>
            </div>

            <div className="pt-1">
              {subTab === "providers" ? (
                <ProvidersTab
                  editingIndex={editingProviderIndex}
                  onEditingIndexChange={setEditingProviderIndex}
                  hideToolbar
                />
              ) : (
                <CustomNodesTab
                  onOpenImport={() => setImportOpen(true)}
                  editingIndex={editingNodeIndex}
                  onEditingIndexChange={setEditingNodeIndex}
                  hideToolbar
                />
              )}
            </div>
          </section>

          {/* 2. Bottom Row: Live Region Breakdown + Real Fetch & Rule Source Settings */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* 地区节点分布 */}
            <section className="glass-card rounded-[18px] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-on-surface">
                  <Globe className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
                  <span>地区节点分布</span>
                </div>
                <span className="text-[11px] text-[var(--mf-ink-muted)]">
                  {regionBars.length > 0 ? "点击筛选" : "未拉取"}
                </span>
              </div>

              {regionBars.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-1.5 py-4 px-2">
                  <Globe className="h-5 w-5 text-[var(--mf-ink-muted)] opacity-55" />
                  <p className="text-xs text-[var(--mf-ink-muted)] leading-relaxed max-w-[220px]">
                    拉取订阅或导入自建节点后，按地区实时汇总
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {regionBars.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => setActiveNav("nodes")}
                      className="w-full flex items-center gap-2.5 text-left py-0.5 rounded-[8px] hover:bg-[var(--mf-nav-hover-bg)] px-1 -mx-1 transition-colors cursor-pointer"
                    >
                      <span className="w-[78px] text-[12px] text-[var(--mf-ink-secondary)] truncate shrink-0">
                        {item.label}
                      </span>
                      <div className="flex-1 h-1.5 rounded-full bg-[var(--mf-track-bg)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--mf-ink-primary)] transition-all duration-300"
                          style={{ width: `${item.pct}%` }}
                        />
                      </div>
                      <span className="w-7 text-right font-mono text-[11.5px] font-medium tabular-nums text-on-surface shrink-0">
                        {item.count}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 拉取与规则源 */}
            <section className="glass-card rounded-[18px] p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2 pb-1">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-on-surface">
                  <DownloadCloud className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
                  <span>拉取与规则源</span>
                </div>
                <span className="text-[11px] text-[var(--mf-ink-muted)]">
                  {totalRuleProviders} 规则集
                </span>
              </div>

              <div className="divide-y divide-[var(--mf-divider)]">
                {!__ROUTER_EDITION__ && (
                  <div className="flex items-center justify-between gap-2 py-2 first:pt-0">
                    <span className="text-[12px] text-[var(--mf-ink-secondary)] shrink-0">
                      规则源底座
                    </span>
                    <div className="w-40">
                      <Select
                        aria-label="规则源与配置底座"
                        value={ui.fullBase}
                        onValueChange={(v) =>
                          updateUi((prev) => ({
                            ...prev,
                            fullBase: v === "mihomo" ? "mihomo" : "verge"
                          }))
                        }
                        options={[
                          { value: "verge", label: "Verge 覆写兼容" },
                          { value: "mihomo", label: "Mihomo 全量底座" }
                        ]}
                      />
                    </div>
                  </div>
                )}

                <div className="py-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] text-[var(--mf-ink-secondary)] shrink-0">
                      拉取代理
                    </span>
                    <div className="w-44">
                      <Select
                        aria-label="订阅拉取代理模式"
                        value={fetchSettings.proxyMode}
                        onValueChange={(v) =>
                          setFetchSettings({
                            proxyMode:
                              v === "direct" ||
                              v === "custom" ||
                              v === "local-cache" ||
                              v === "nikki"
                                ? v
                                : "system"
                          })
                        }
                        options={
                          __ROUTER_EDITION__
                            ? [
                                { value: "local-cache", label: "本机 Nikki 缓存 (0流量)" },
                                { value: "nikki", label: "经 Nikki 本地代理" },
                                { value: "direct", label: "路由器直连" },
                                { value: "custom", label: "自定义代理" }
                              ]
                            : [
                                { value: "system", label: "跟随系统代理" },
                                { value: "direct", label: "直连（不用代理）" },
                                { value: "custom", label: "自定义代理" }
                              ]
                        }
                      />
                    </div>
                  </div>

                  {fetchSettings.proxyMode === "custom" && (
                    <Input
                      mono
                      aria-label="自定义拉取代理地址"
                      value={fetchSettings.proxyUrl}
                      onChange={(e) => setFetchSettings({ proxyUrl: e.target.value })}
                      placeholder="http://127.0.0.1:7897"
                      className="h-8 text-xs"
                    />
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2">
                  <span className="text-[12px] text-[var(--mf-ink-secondary)] shrink-0">
                    重编号前缀
                  </span>
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={ui.providers.length < 2}
                    onClick={renumberProviders}
                    className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                  >
                    <ListOrdered className="h-3.5 w-3.5" />
                    自动整理
                  </Button>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* RIGHT 36%: Compilation Pipeline + 2x2 Summary Tiles + Quick Handoffs */}
        <div className="flex flex-col gap-3 min-w-0">
          {/* a) 编译流水线 */}
          <section className="glass-card rounded-[18px] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-on-surface">
                {!clientValidOk ? (
                  <ShieldAlert className="h-3.5 w-3.5 text-error" />
                ) : clientWarnings.length > 0 ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
                )}
                <span>编译流水线</span>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--mf-pill-subtle)] px-2 py-0.5 text-[11px] font-medium text-on-surface">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full shrink-0",
                    !clientValidOk
                      ? "bg-error"
                      : clientWarnings.length > 0
                        ? "bg-warning"
                        : "bg-success"
                  )}
                />
                {!clientValidOk
                  ? `${clientErrors.length} 错误`
                  : clientWarnings.length > 0
                    ? `${clientWarnings.length} 建议`
                    : "0 错误"}
              </span>
            </div>

            <p className="text-[11.5px] text-[var(--mf-ink-muted)] leading-snug">
              多订阅合并防撞 · 零依赖编译引擎
            </p>

            {/* Real clickable client-only errors/warnings when present */}
            {(clientErrors.length > 0 || clientWarnings.length > 0) && (
              <div className="glass-surface-subtle rounded-[11px] p-2.5 space-y-1.5">
                {clientErrors.slice(0, 2).map((err, idx) => (
                  <button
                    key={`err-${idx}`}
                    type="button"
                    onClick={() => jumpForIssue(err)}
                    className="w-full flex items-start gap-2 text-left text-[11.5px] text-error hover:underline cursor-pointer"
                  >
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-error shrink-0" />
                    <span className="break-words">{err}</span>
                  </button>
                ))}
                {clientWarnings.slice(0, 2).map((warn, idx) => (
                  <button
                    key={`warn-${idx}`}
                    type="button"
                    onClick={() => jumpForIssue(warn)}
                    className="w-full flex items-start gap-2 text-left text-[11.5px] text-on-warning-container hover:underline cursor-pointer"
                  >
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-warning shrink-0" />
                    <span className="break-words">{warn}</span>
                  </button>
                ))}
              </div>
            )}

            {/* 3-item real capability summary */}
            <div className="divide-y divide-[var(--mf-divider)]">
              <div className="flex items-center justify-between gap-2 py-2 text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--mf-ink-secondary)] shrink-0">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  防撞前缀
                </span>
                <span className="font-mono text-[11.5px] text-on-surface truncate text-right">
                  {prefixSummary}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 py-2 text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--mf-ink-secondary)] shrink-0">
                  <Check
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      dnsHostsTelemetry.unsyncedHostsSubs + dnsHostsTelemetry.unsyncedDnsSubs > 0
                        ? "text-warning"
                        : "text-success"
                    )}
                  />
                  专属 DoH 共存
                </span>
                <span className="font-mono text-[11.5px] text-on-surface truncate text-right">
                  {dohSummary}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 py-2 text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--mf-ink-secondary)] shrink-0">
                  <Check
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      clientValidOk ? "text-success" : "text-error"
                    )}
                  />
                  策略与规则校验
                </span>
                <span className="font-mono text-[11.5px] text-on-surface truncate text-right">
                  {clientValidOk ? "全部有效" : `${clientErrors.length} 项待修`}
                </span>
              </div>
            </div>

            <Button
              variant="filled"
              size="md"
              className="w-full rounded-[11px]"
              onClick={() => generate({ navigateToExport: true })}
            >
              <Play className="h-3.5 w-3.5" />
              去导出 YAML
            </Button>
          </section>

          {/* b) 2x2 Compact Clickable Summary Tiles */}
          <div className="grid grid-cols-2 gap-3">
            <div
              role="link"
              tabIndex={0}
              onClick={() => setActiveNav("nodes")}
              onKeyDown={(e) => handleLinkKeyDown(e, () => setActiveNav("nodes"))}
              className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
            >
              <div className="text-[11.5px] font-medium text-[var(--mf-ink-secondary)]">
                可用节点
              </div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-[22px] font-bold tracking-tight tabular-nums leading-none text-on-surface">
                  {liveNodePool.length}
                </span>
                <span className="text-[11px] font-medium text-[var(--mf-ink-muted)]">个</span>
              </div>
              <div className="mt-1 text-[10.5px] font-mono text-[var(--mf-ink-muted)] truncate">
                有效节点池：{liveNodePool.length}
              </div>
            </div>

            <div
              role="link"
              tabIndex={0}
              onClick={() => setActiveNav("groups")}
              onKeyDown={(e) => handleLinkKeyDown(e, () => setActiveNav("groups"))}
              className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
            >
              <div className="text-[11.5px] font-medium text-[var(--mf-ink-secondary)]">
                策略分组
              </div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-[22px] font-bold tracking-tight tabular-nums leading-none text-on-surface">
                  {totalGroupCount}
                </span>
                <span className="text-[11px] font-medium text-[var(--mf-ink-muted)]">组</span>
              </div>
            </div>

            <div
              role="link"
              tabIndex={0}
              onClick={() => setActiveNav("rules")}
              onKeyDown={(e) => handleLinkKeyDown(e, () => setActiveNav("rules"))}
              className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
            >
              <div className="text-[11.5px] font-medium text-[var(--mf-ink-secondary)]">
                分流规则
              </div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-[22px] font-bold tracking-tight tabular-nums leading-none text-on-surface">
                  {activeRuleCount}
                </span>
                <span className="text-[11px] font-medium text-[var(--mf-ink-muted)]">条</span>
              </div>
            </div>

            <div
              role="link"
              tabIndex={0}
              onClick={() => setActiveNav("nodes")}
              onKeyDown={(e) => handleLinkKeyDown(e, () => setActiveNav("nodes"))}
              className="glass-card glass-card-interactive rounded-[18px] p-3.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
            >
              <div className="text-[11.5px] font-medium text-[var(--mf-ink-secondary)]">
                协议概览
              </div>
              <div className="mt-2 text-[14.5px] font-semibold tracking-tight text-on-surface truncate">
                {protocolSummary}
              </div>
            </div>
          </div>

          {/* c) Compact 2-Row Quick Handoff Card */}
          <section className="glass-card rounded-[18px] px-4 py-1 divide-y divide-[var(--mf-divider)]">
            <div
              role="link"
              tabIndex={0}
              onClick={() => setActiveNav("rules")}
              onKeyDown={(e) => handleLinkKeyDown(e, () => setActiveNav("rules"))}
              className="w-full flex items-center justify-between gap-2 py-2.5 text-[12.5px] font-medium text-on-surface hover:text-[var(--mf-ink-secondary)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)] rounded-[8px]"
            >
              <span>管理分流规则与导入 YAML 规则</span>
              <ArrowRight className="h-3.5 w-3.5 text-[var(--mf-ink-muted)] shrink-0" />
            </div>
            <div
              role="link"
              tabIndex={0}
              onClick={() => (__ROUTER_EDITION__ ? setActiveNav("nikki-members") : setAppMode("nikki"))}
              onKeyDown={(e) =>
                handleLinkKeyDown(e, () =>
                  __ROUTER_EDITION__ ? setActiveNav("nikki-members") : setAppMode("nikki")
                )
              }
              className="w-full flex items-center justify-between gap-2 py-2.5 text-[12.5px] font-medium text-on-surface hover:text-[var(--mf-ink-secondary)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)] rounded-[8px]"
            >
              <span className="truncate">
                {__ROUTER_EDITION__
                  ? `管理成员、设备与白名单（${ui.nikki.members.length} 成员 · ${nikkiDeviceCount} 设备）`
                  : `切换到 Nikki 路由模式（${ui.nikki.members.length} 成员 · ${nikkiDeviceCount} 设备）`}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[var(--mf-ink-muted)] shrink-0" />
            </div>
          </section>
        </div>
      </div>

      <ShareLinkImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => setSubTab("nodes")}
      />
    </div>
  );
};
