import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Layers, Plus, Search, Server, Sparkles, Wand2 } from "lucide-react";
import { simulateNodeClassification } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { escapeRegex } from "../../store/regexUtils";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { FlagIcon, extractNodeDisplayMeta } from "../../components/ui/FlagIcon";
import { cn } from "../../components/ui/utils";

const SAMPLE_SIM_NODES = [
  "🇭🇰 香港 01 | 1x",
  "🇭🇰 香港家宽 02",
  "🇹🇼 台湾 台北 01",
  "🇯🇵 东京 OpenAI 01",
  "🇸🇬 新加坡 狮城 03",
  "🇺🇸 美国-圣何塞 家宽 04",
  "🇬🇧 英国 伦敦 01",
  "🇳🇱 荷兰 阿姆斯特丹 01",
  "🇲🇾 马来西亚 01",
  "剩余流量：120 GB",
  "到期时间：2027-01-01"
].join("\n");

const PROTOCOL_LABELS: Record<string, string> = {
  ss: "Shadowsocks",
  shadowsocks: "Shadowsocks",
  ssr: "ShadowsocksR",
  shadowsocksr: "ShadowsocksR",
  vmess: "VMess",
  vless: "VLESS",
  trojan: "Trojan",
  hysteria: "Hysteria",
  hysteria2: "Hysteria2",
  hy2: "Hysteria2",
  tuic: "TUIC",
  anytls: "AnyTLS",
  wireguard: "WireGuard",
  wg: "WireGuard",
  snell: "Snell",
  mieru: "Mieru",
  http: "HTTP",
  https: "HTTPS",
  socks5: "SOCKS5",
  socks: "SOCKS5",
  ssh: "SSH",
  direct: "Direct",
  dns: "DNS"
};

function formatProtocolLabel(rawType?: string): string {
  const key = String(rawType || "").trim().toLowerCase();
  if (!key) return "Proxy";
  return PROTOCOL_LABELS[key] || String(rawType || "").trim();
}

function resolveGridColumns(width: number): number {
  if (width >= 1440) return 5;
  if (width >= 1120) return 4;
  if (width >= 860) return 3;
  if (width >= 600) return 2;
  return 1;
}

const SIM_GROUP_INITIAL_LIMIT = 40;
const ROUTER_NODE_PAGE_SIZE = 80;

export const NodesView: React.FC = () => {
  const {
    ui,
    assembled,
    liveNodePool,
    liveClassification,
    addCustomGroup,
    setActiveNav,
    pushToast
  } = useForge();

  const [tab, setTab] = useState<"pool" | "sim">("pool");
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState<string>("ALL");
  const [protocolFilter, setProtocolFilter] = useState<string>("ALL");
  const [simSource, setSimSource] = useState<"live" | "manual">(() =>
    liveNodePool.length > 0 ? "live" : "manual"
  );
  const [manualText, setManualText] = useState("");
  const [expandedSimGroups, setExpandedSimGroups] = useState<Record<string, boolean>>({});
  const [colCount, setColCount] = useState<number>(4);
  const [routerPage, setRouterPage] = useState<number>(1);

  const effectiveSimSource = liveNodePool.length > 0 && simSource === "live" ? "live" : "manual";

  const providerChoices = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of liveNodePool) {
      if (!map.has(n.providerId)) map.set(n.providerId, n.providerName || n.providerId);
    }
    return Array.from(map.entries());
  }, [liveNodePool]);

  const protocolChoices = useMemo(() => {
    const set = new Set<string>();
    for (const n of liveNodePool) {
      if (n.type) set.add(n.type);
    }
    return Array.from(set.values()).sort();
  }, [liveNodePool]);

  const effectiveProviderFilter =
    providerFilter !== "ALL" && providerChoices.some(([pid]) => pid === providerFilter)
      ? providerFilter
      : "ALL";
  const effectiveProtocolFilter =
    protocolFilter !== "ALL" && protocolChoices.includes(protocolFilter)
      ? protocolFilter
      : "ALL";

  useEffect(() => {
    if (__ROUTER_EDITION__) setRouterPage(1);
  }, [search, effectiveProviderFilter, effectiveProtocolFilter]);

  const enrichedLivePool = useMemo(
    () =>
      liveNodePool.map((node) => ({
        node,
        meta: extractNodeDisplayMeta(node.name),
        protocolLabel: formatProtocolLabel(node.type)
      })),
    [liveNodePool]
  );

  const liveMetaByName = useMemo(() => {
    const map = new Map<string, (typeof enrichedLivePool)[number]>();
    for (const item of enrichedLivePool) {
      if (!map.has(item.meta.decodedFullName)) map.set(item.meta.decodedFullName, item);
      if (!map.has(item.node.name)) map.set(item.node.name, item);
    }
    return map;
  }, [enrichedLivePool]);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedLivePool.filter(({ node, meta, protocolLabel }) => {
      if (effectiveProviderFilter !== "ALL" && node.providerId !== effectiveProviderFilter)
        return false;
      if (effectiveProtocolFilter !== "ALL" && node.type !== effectiveProtocolFilter)
        return false;
      if (q) {
        const hitName =
          meta.decodedFullName.toLowerCase().includes(q) ||
          meta.displayName.toLowerCase().includes(q) ||
          node.name.toLowerCase().includes(q);
        const hitProto =
          node.type.toLowerCase().includes(q) || protocolLabel.toLowerCase().includes(q);
        const hitProvider = (node.providerName || node.providerId).toLowerCase().includes(q);
        if (!hitName && !hitProto && !hitProvider) return false;
      }
      return true;
    });
  }, [effectiveProtocolFilter, effectiveProviderFilter, enrichedLivePool, search]);

  const parentRef = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState<number>(0);

  useLayoutEffect(() => {
    const listEl = parentRef.current;
    if (!listEl) return;
    const main = listEl.closest("main");
    setScrollEl(main);

    const measure = () => {
      if (listEl.clientWidth > 0) {
        setColCount(resolveGridColumns(listEl.clientWidth));
      }
      if (main) {
        const offset = Math.max(
          0,
          Math.round(
            listEl.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop
          )
        );
        setScrollMargin(offset);
      } else {
        setScrollMargin(0);
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(listEl);
    if (main) observer.observe(main);
    if (listEl.parentElement && listEl.parentElement !== main) {
      observer.observe(listEl.parentElement);
    }
    return () => observer.disconnect();
  }, [tab, filteredNodes.length, providerChoices.length, protocolChoices.length, colCount]);

  const rowCount = Math.ceil(filteredNodes.length / colCount);
  const rowVirtualizer = __ROUTER_EDITION__
    ? null
    : useVirtualizer({
        count: rowCount,
        getScrollElement: () => scrollEl,
        scrollMargin,
        estimateSize: () => 100,
        overscan: 8,
        initialRect: { width: 1120, height: 640 }
      });
  const virtualRows = rowVirtualizer ? rowVirtualizer.getVirtualItems() : [];
  const useStaticPoolFallback = !__ROUTER_EDITION__ && virtualRows.length === 0 && filteredNodes.length > 0;
  const routerPageCount = __ROUTER_EDITION__
    ? Math.max(1, Math.ceil(filteredNodes.length / ROUTER_NODE_PAGE_SIZE))
    : 1;
  const clampedRouterPage = Math.min(routerPage, routerPageCount);
  const routerPageItems = __ROUTER_EDITION__
    ? filteredNodes.slice(
        (clampedRouterPage - 1) * ROUTER_NODE_PAGE_SIZE,
        clampedRouterPage * ROUTER_NODE_PAGE_SIZE
      )
    : filteredNodes;

  const simResult = useMemo(() => {
    if (effectiveSimSource === "live") return liveClassification;
    if (!manualText.trim()) return null;
    try {
      return simulateNodeClassification(assembled.project, manualText);
    } catch {
      return null;
    }
  }, [assembled.project, effectiveSimSource, liveClassification, manualText]);

  const handleCopyNode = useCallback(
    async (decodedName: string) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(decodedName);
        }
      } catch {
        /* ignore clipboard permission errors in restricted environments */
      }
      pushToast({
        level: "ok",
        title: "已复制节点名称",
        detail: decodedName
      });
    },
    [pushToast]
  );

  const handleCreateGroupFromFilter = () => {
    const q = search.trim();
    const pattern = q ? `(?i)${escapeRegex(q)}` : "(?i)(香港|HK)";
    const providers = effectiveProviderFilter !== "ALL" ? [effectiveProviderFilter] : [];
    addCustomGroup({
      name: q ? `🔍 ${q}` : "✨ 筛选分组",
      filter: pattern,
      providers,
      includeInEntry: true
    });
    setActiveNav("groups");
    pushToast({
      level: "ok",
      title: "已根据当前筛选条件创建自定义分组",
      detail: `已预填匹配正则：${pattern}`
    });
  };

  const renderNodeCard = (
    item: (typeof filteredNodes)[number],
    key: string
  ) => {
    const { node, meta, protocolLabel } = item;
    const providerLabel = node.providerName || node.providerId;
    return (
      <button
        key={key}
        type="button"
        onClick={() => handleCopyNode(meta.decodedFullName)}
        title={`点击复制：${meta.decodedFullName}`}
        className="glass-card rounded-[14px] px-3.5 py-3 flex flex-col justify-between gap-2 text-left cursor-pointer transition-all hover:bg-[var(--mf-card-bg-hover)] hover:border-[var(--mf-ink-muted)]/35 hover:shadow-[var(--mf-card-shadow-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)] h-[90px] overflow-hidden"
      >
        <span className="sr-only">{meta.decodedFullName}</span>
        <div aria-hidden="true" className="flex items-start gap-2 min-w-0">
          <FlagIcon code={meta.flagCode} size="md" className="mt-[2px] shrink-0" />
          <span className="text-[13px] font-medium text-[var(--mf-ink-primary)] line-clamp-2 leading-snug break-words">
            {meta.displayName}
          </span>
        </div>
        <div aria-hidden="true" className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11.5px] text-[var(--mf-ink-muted)] truncate">
            {protocolLabel}
          </span>
          <span className="max-w-[58%] truncate rounded-[6px] bg-[var(--mf-pill-subtle)] border border-[var(--mf-divider)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--mf-ink-secondary)]">
            {providerLabel}
          </span>
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-3">
      {/* Compact unboxed toolbar strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <SegmentedTabs
          layoutId="nodes-view-tabs"
          value={tab}
          onChange={setTab}
          items={[
            {
              value: "pool",
              label: (
                <>
                  <Server className="h-3.5 w-3.5" />
                  实时节点池
                </>
              ),
              badge: liveNodePool.length
            },
            {
              value: "sim",
              label: (
                <>
                  <Layers className="h-3.5 w-3.5" />
                  分组模拟分类
                </>
              )
            }
          ]}
        />

        {tab === "pool" && (
          <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[240px]">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--mf-ink-muted)]" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索节点名称或协议…"
                className="h-8 pl-8 text-xs"
              />
            </div>
            {liveNodePool.length > 0 && (
              <Button
                variant="outlined"
                size="sm"
                onClick={handleCreateGroupFromFilter}
                className="rounded-[9px]"
              >
                <Plus className="h-3.5 w-3.5" />
                用当前筛选新建分组
              </Button>
            )}
          </div>
        )}
      </div>

      {tab === "pool" ? (
        <div className="space-y-3">
          {(providerChoices.length > 0 || protocolChoices.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setProviderFilter("ALL")}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition-colors border",
                  effectiveProviderFilter === "ALL"
                    ? "btn-liquid-primary border-transparent"
                    : "bg-[var(--mf-pill-bg)] border-[var(--mf-divider)] text-[var(--mf-ink-secondary)] hover:text-on-surface"
                )}
              >
                全部来源 ({liveNodePool.length})
              </button>
              {providerChoices.map(([pid, pname]) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setProviderFilter(pid)}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition-colors border",
                    effectiveProviderFilter === pid
                      ? "btn-liquid-primary border-transparent"
                      : "bg-[var(--mf-pill-bg)] border-[var(--mf-divider)] text-[var(--mf-ink-secondary)] hover:text-on-surface"
                  )}
                >
                  {pname}
                </button>
              ))}
              {protocolChoices.length > 1 && (
                <span className="mx-1 text-[var(--mf-divider)]">|</span>
              )}
              {protocolChoices.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setProtocolFilter("ALL")}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors border",
                      effectiveProtocolFilter === "ALL"
                        ? "bg-[var(--mf-nav-active-bg)] text-on-surface border-[var(--mf-divider)] font-semibold"
                        : "bg-[var(--mf-pill-bg)] border-[var(--mf-divider)] text-[var(--mf-ink-secondary)] hover:text-on-surface"
                    )}
                  >
                    全部协议
                  </button>
                  {protocolChoices.map((proto) => (
                    <button
                      key={proto}
                      type="button"
                      onClick={() => setProtocolFilter(proto)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors border",
                        effectiveProtocolFilter === proto
                          ? "bg-[var(--mf-nav-active-bg)] text-on-surface border-[var(--mf-divider)] font-semibold"
                          : "bg-[var(--mf-pill-bg)] border-[var(--mf-divider)] text-[var(--mf-ink-secondary)] hover:text-on-surface"
                      )}
                    >
                      {formatProtocolLabel(proto)}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}

          {filteredNodes.length === 0 ? (
            <section className="glass-card rounded-[18px] p-10 text-center space-y-2.5">
              <div className="text-[13.5px] font-medium text-on-surface">
                {liveNodePool.length === 0
                  ? "尚未缓存任何订阅或自建节点"
                  : "当前筛选条件下没有匹配节点"}
              </div>
              <p className="text-xs text-[var(--mf-ink-muted)]">
                {liveNodePool.length === 0
                  ? "在「概览与订阅」一键拉取订阅或添加自建节点后再来浏览。"
                  : "试试清空搜索关键词或切换全部来源。"}
              </p>
              {liveNodePool.length === 0 && (
                <div className="pt-1">
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => setActiveNav("sources")}
                    className="rounded-[9px]"
                  >
                    前往订阅与节点
                  </Button>
                </div>
              )}
            </section>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5 text-xs text-[var(--mf-ink-secondary)]">
                <span>匹配 {filteredNodes.length} 个节点</span>
                <span className="text-[11px] text-[var(--mf-ink-muted)]">
                  点击卡片复制节点名称 · {colCount} 列网格
                </span>
              </div>

              <div ref={parentRef} className="pt-0.5 pb-4">
                {__ROUTER_EDITION__ ? (
                  <div className="space-y-3">
                    <div
                      className="grid gap-2.5"
                      style={{ gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` }}
                    >
                      {routerPageItems.map((item, idx) =>
                        renderNodeCard(
                          item,
                          `${item.node.providerId}:${item.node.name}:${(clampedRouterPage - 1) * ROUTER_NODE_PAGE_SIZE + idx}`
                        )
                      )}
                    </div>
                    {routerPageCount > 1 && (
                      <div className="flex items-center justify-between gap-2 pt-1 text-xs text-[var(--mf-ink-secondary)]">
                        <span className="font-mono tabular-nums">
                          第 {clampedRouterPage} / {routerPageCount} 页（共 {filteredNodes.length} 个节点）
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outlined"
                            size="sm"
                            disabled={clampedRouterPage <= 1}
                            onClick={() => setRouterPage((p) => Math.max(1, p - 1))}
                          >
                            上一页
                          </Button>
                          <Button
                            variant="outlined"
                            size="sm"
                            disabled={clampedRouterPage >= routerPageCount}
                            onClick={() => setRouterPage((p) => Math.min(routerPageCount, p + 1))}
                          >
                            下一页
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : useStaticPoolFallback || !rowVirtualizer ? (
                  <div
                    className="grid gap-2.5"
                    style={{ gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` }}
                  >
                    {filteredNodes.slice(0, 60).map((item, idx) =>
                      renderNodeCard(item, `${item.node.providerId}:${item.node.name}:${idx}`)
                    )}
                  </div>
                ) : (
                  <div
                    style={{
                      height: `${rowVirtualizer.getTotalSize()}px`,
                      width: "100%",
                      position: "relative"
                    }}
                  >
                    {virtualRows.map((virtualRow) => {
                      const startIdx = virtualRow.index * colCount;
                      const rowItems = filteredNodes.slice(startIdx, startIdx + colCount);
                      if (rowItems.length === 0) return null;
                      return (
                        <div
                          key={virtualRow.key}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            transform: `translateY(${virtualRow.start - rowVirtualizer.options.scrollMargin}px)`,
                            paddingBottom: "10px"
                          }}
                        >
                          <div
                            className="grid gap-2.5"
                            style={{
                              gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`
                            }}
                          >
                            {rowItems.map((item, offset) =>
                              renderNodeCard(
                                item,
                                `${item.node.providerId}:${item.node.name}:${startIdx + offset}`
                              )
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <section className="glass-card rounded-[18px] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {liveNodePool.length > 0 && (
                  <Button
                    variant={effectiveSimSource === "live" ? "filled" : "outlined"}
                    size="sm"
                    onClick={() => setSimSource("live")}
                    className="rounded-[9px]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    使用已拉取节点 ({liveNodePool.length})
                  </Button>
                )}
                <Button
                  variant={effectiveSimSource === "manual" ? "filled" : "outlined"}
                  size="sm"
                  onClick={() => setSimSource("manual")}
                  className="rounded-[9px]"
                >
                  手动粘贴 / 试分
                </Button>
              </div>
              {effectiveSimSource === "manual" && (
                <Button
                  variant="text"
                  size="sm"
                  onClick={() => setManualText(SAMPLE_SIM_NODES)}
                  className="rounded-[9px]"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  填入示例节点
                </Button>
              )}
            </div>

            {effectiveSimSource === "manual" && (
              <Textarea
                mono
                rows={4}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="每行粘贴一个节点名或 Clash proxies: YAML，实时模拟地区 / 自定义组 / 信息组归属…"
              />
            )}

            <div className="text-xs text-[var(--mf-ink-secondary)]" id="node-sim-summary">
              {simResult
                ? `${effectiveSimSource === "live" ? "已直接导入" : "共解析"} ${simResult.totalNodes} 个节点 · 模拟 ${simResult.groups.length} 个分组`
                : "等待输入节点列表或先在「概览与订阅」拉取订阅。"}
            </div>
          </section>

          {simResult && (
            <div className="space-y-5">
              {simResult.groups.map((g) => {
                const subMeta = [
                  g.proxies?.length ? `置顶：${g.proxies.join(", ")}` : "",
                  g.providers?.length ? `机场：${g.providers.join(", ")}` : ""
                ]
                  .filter(Boolean)
                  .join(" · ");
                const groupMeta = extractNodeDisplayMeta(g.name);
                const isExpanded = !!expandedSimGroups[g.name];
                const visibleNodes = isExpanded
                  ? g.nodes
                  : g.nodes.slice(0, SIM_GROUP_INITIAL_LIMIT);

                return (
                  <section key={g.name} className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        {groupMeta.flagCode && (
                          <FlagIcon code={groupMeta.flagCode} size="md" className="shrink-0" />
                        )}
                        <span
                          className="font-semibold text-[13.5px] text-on-surface truncate"
                          aria-hidden={groupMeta.flagCode ? "true" : undefined}
                        >
                          {groupMeta.flagCode ? groupMeta.displayName : g.name}
                        </span>
                        {groupMeta.flagCode && <span className="sr-only">{g.name}</span>}
                        <Badge variant={g.nodes.length > 0 ? "primary" : "default"}>
                          {g.nodes.length}
                        </Badge>
                      </div>
                      {g.kind === "custom" && subMeta && (
                        <div className="text-[11px] text-[var(--mf-ink-muted)] truncate">
                          {subMeta}
                        </div>
                      )}
                    </div>

                    {g.nodes.length === 0 ? (
                      <div className="rounded-[12px] border border-dashed border-[var(--mf-divider)] px-3.5 py-2.5 text-xs text-[var(--mf-ink-muted)]">
                        （无命中节点）
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                          {visibleNodes.map((nm, idx) => {
                            const liveItem =
                              effectiveSimSource === "live" ? liveMetaByName.get(nm) : undefined;
                            const meta = liveItem?.meta || extractNodeDisplayMeta(nm);
                            const protocolLabel = liveItem?.protocolLabel || "";
                            const providerLabel = liveItem
                              ? liveItem.node.providerName || liveItem.node.providerId
                              : "";
                            return (
                              <button
                                key={`${g.name}:${idx}:${nm}`}
                                type="button"
                                onClick={() => handleCopyNode(meta.decodedFullName)}
                                title={`点击复制：${meta.decodedFullName}`}
                                className="glass-card rounded-[14px] px-3.5 py-2.5 flex flex-col justify-between gap-2 text-left cursor-pointer transition-all hover:bg-[var(--mf-card-bg-hover)] hover:border-[var(--mf-ink-muted)]/35 hover:shadow-[var(--mf-card-shadow-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
                              >
                                <span className="sr-only">{meta.decodedFullName}</span>
                                <div aria-hidden="true" className="flex items-start gap-2 min-w-0">
                                  <FlagIcon
                                    code={meta.flagCode}
                                    size="sm"
                                    className="mt-[2px] shrink-0"
                                  />
                                  <span className="text-[12.5px] font-medium text-[var(--mf-ink-primary)] line-clamp-2 leading-snug break-words">
                                    {meta.displayName}
                                  </span>
                                </div>
                                {(protocolLabel || providerLabel) && (
                                  <div
                                    aria-hidden="true"
                                    className="flex items-center justify-between gap-2"
                                  >
                                    <span className="text-[11px] text-[var(--mf-ink-muted)] truncate">
                                      {protocolLabel}
                                    </span>
                                    {providerLabel && (
                                      <span className="max-w-[58%] truncate rounded-[6px] bg-[var(--mf-pill-subtle)] border border-[var(--mf-divider)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--mf-ink-secondary)]">
                                        {providerLabel}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        {g.nodes.length > SIM_GROUP_INITIAL_LIMIT && (
                          <div className="flex justify-start">
                            <Button
                              variant="text"
                              size="sm"
                              onClick={() =>
                                setExpandedSimGroups((prev) => ({
                                  ...prev,
                                  [g.name]: !prev[g.name]
                                }))
                              }
                              className="h-7 px-2 text-xs text-[var(--mf-ink-secondary)]"
                            >
                              {isExpanded
                                ? "收起节点列表"
                                : `展开其余 ${g.nodes.length - SIM_GROUP_INITIAL_LIMIT} 个节点（共 ${g.nodes.length} 个）`}
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {ui.providers.length === 0 && effectiveSimSource === "live" && (
            <div className="text-xs text-[var(--mf-ink-muted)]">提示：当前未添加机场订阅。</div>
          )}
        </div>
      )}
    </div>
  );
};
