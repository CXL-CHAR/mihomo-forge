import React, { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Layers, Plus, Search, Server, Sparkles, Wand2 } from "lucide-react";
import { simulateNodeClassification } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { escapeRegex } from "../../store/regexUtils";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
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

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return liveNodePool.filter((n) => {
      if (providerFilter !== "ALL" && n.providerId !== providerFilter) return false;
      if (protocolFilter !== "ALL" && n.type !== protocolFilter) return false;
      if (q && !n.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [liveNodePool, protocolFilter, providerFilter, search]);

  const parentRef = useRef<HTMLDivElement | null>(null);
  const rowVirtualizer = useVirtualizer({
    count: filteredNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 46,
    overscan: 10,
    initialRect: { width: 800, height: 520 }
  });
  const virtualNodes = rowVirtualizer.getVirtualItems();
  const useStaticPoolFallback = virtualNodes.length === 0 && filteredNodes.length > 0;

  const simResult = useMemo(() => {
    if (effectiveSimSource === "live") return liveClassification;
    if (!manualText.trim()) return null;
    try {
      return simulateNodeClassification(assembled.project, manualText);
    } catch {
      return null;
    }
  }, [assembled.project, effectiveSimSource, liveClassification, manualText]);

  const handleCreateGroupFromFilter = () => {
    const q = search.trim();
    const pattern = q ? `(?i)${escapeRegex(q)}` : "(?i)(香港|HK)";
    const providers = providerFilter !== "ALL" ? [providerFilter] : [];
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

  const renderPoolNodeRow = (node: (typeof filteredNodes)[number]) => (
    <div className="flex h-full items-center justify-between gap-3 rounded-xl bg-surface-low/65 px-3 hover:bg-primary-container/35 transition-colors">
      <span className="truncate text-[13px] font-mono text-on-surface">
        {node.name}
      </span>
      <div className="flex items-center gap-1.5 shrink-0">
        {node.type && (
          <Badge variant="outline" className="uppercase font-mono">
            {node.type}
          </Badge>
        )}
        <Badge variant="secondary">{node.providerName}</Badge>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-on-surface flex items-center gap-2">
            节点池与分类预览
            <Badge variant={liveNodePool.length > 0 ? "primary" : "default"}>
              {liveNodePool.length} 有效节点
            </Badge>
          </h1>
          <p className="mt-0.5 text-xs text-on-surface-variant">
            按各机场 exclude-filter 与 prefix 实时计算后的有效节点池；支持虚拟滚动浏览、搜索一键建组及全分组试分验证。
          </p>
        </div>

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
      </div>

      {tab === "pool" ? (
        <div className="space-y-4">
          <Card tone="low" className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-variant" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索节点名称（如：家宽、OpenAI、IPLC、日本）…"
                  className="pl-9"
                />
              </div>
              {liveNodePool.length > 0 && (
                <Button variant="tonal" size="sm" onClick={handleCreateGroupFromFilter}>
                  <Plus className="h-3.5 w-3.5" />
                  用当前筛选新建分组
                </Button>
              )}
            </div>

            {(providerChoices.length > 0 || protocolChoices.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setProviderFilter("ALL")}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs cursor-pointer transition-colors",
                    providerFilter === "ALL"
                      ? "bg-primary text-on-primary"
                      : "bg-surface-container text-on-surface-variant hover:text-on-surface"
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
                      "rounded-full px-2.5 py-1 text-xs cursor-pointer transition-colors",
                      providerFilter === pid
                        ? "bg-primary text-on-primary"
                        : "bg-surface-container text-on-surface-variant hover:text-on-surface"
                    )}
                  >
                    {pname}
                  </button>
                ))}
                {protocolChoices.length > 1 && <span className="mx-1 text-outline-variant">|</span>}
                {protocolChoices.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setProtocolFilter("ALL")}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11px] font-mono cursor-pointer",
                        protocolFilter === "ALL"
                          ? "bg-secondary-container text-on-secondary-container"
                          : "bg-surface-high/60 text-on-surface-variant"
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
                          "rounded-full px-2.5 py-1 text-[11px] font-mono uppercase cursor-pointer",
                          protocolFilter === proto
                            ? "bg-secondary-container text-on-secondary-container"
                            : "bg-surface-high/60 text-on-surface-variant"
                        )}
                      >
                        {proto}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </Card>

          {filteredNodes.length === 0 ? (
            <Card tone="low" className="p-10 text-center space-y-2 border-dashed">
              <div className="text-sm font-medium text-on-surface">
                {liveNodePool.length === 0
                  ? "尚未缓存任何订阅或自建节点"
                  : "当前筛选条件下没有匹配节点"}
              </div>
              <p className="text-xs text-on-surface-variant">
                {liveNodePool.length === 0
                  ? "可在桌面版「概览与订阅」一键拉取订阅，或添加自建节点后再来浏览。"
                  : "试试清空搜索关键词或切换全部来源。"}
              </p>
              {liveNodePool.length === 0 && (
                <Button variant="tonal" size="sm" onClick={() => setActiveNav("sources")}>
                  前往订阅与节点
                </Button>
              )}
            </Card>
          ) : (
            <Card tone="lowest" className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-outline-variant/40 bg-surface-low px-4 py-2 text-xs text-on-surface-variant">
                <span>匹配 {filteredNodes.length} 个节点</span>
                <span className="font-mono text-[11px]">支持滚动浏览</span>
              </div>
              <div ref={parentRef} className="h-[460px] overflow-y-auto px-2 py-1.5">
                {useStaticPoolFallback ? (
                  <div className="space-y-1">
                    {filteredNodes.slice(0, 60).map((node, idx) => (
                      <div key={`${node.providerId}:${node.name}:${idx}`} className="h-[46px] px-1 py-0.5">
                        {renderPoolNodeRow(node)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    style={{
                      height: `${rowVirtualizer.getTotalSize()}px`,
                      width: "100%",
                      position: "relative"
                    }}
                  >
                    {virtualNodes.map((vi) => {
                      const node = filteredNodes[vi.index];
                      if (!node) return null;
                      return (
                        <div
                          key={vi.key}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: `${vi.size}px`,
                            transform: `translateY(${vi.start}px)`
                          }}
                          className="px-1 py-0.5"
                        >
                          {renderPoolNodeRow(node)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <Card tone="low" className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {liveNodePool.length > 0 && (
                  <Button
                    variant={effectiveSimSource === "live" ? "filled" : "tonal"}
                    size="sm"
                    onClick={() => setSimSource("live")}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    ⚡ 使用已拉取节点 ({liveNodePool.length})
                  </Button>
                )}
                <Button
                  variant={effectiveSimSource === "manual" ? "filled" : "outlined"}
                  size="sm"
                  onClick={() => setSimSource("manual")}
                >
                  手动粘贴 / 试分
                </Button>
              </div>
              {effectiveSimSource === "manual" && (
                <Button
                  variant="text"
                  size="sm"
                  onClick={() => setManualText(SAMPLE_SIM_NODES)}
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
                placeholder={"每行粘贴一个节点名或 Clash proxies: YAML，实时模拟地区 / 自定义组 / 信息组归属…"}
              />
            )}

            <div className="text-xs text-on-surface-variant" id="node-sim-summary">
              {simResult
                ? `${effectiveSimSource === "live" ? "⚡ 已直接导入" : "共解析"} ${simResult.totalNodes} 个节点 · 模拟 ${simResult.groups.length} 个分组`
                : "等待输入节点列表或先在「概览与订阅」拉取订阅。"}
            </div>
          </Card>

          {simResult && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {simResult.groups.map((g) => (
                <Card key={g.name} tone="low" className="p-4 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-on-surface truncate">{g.name}</span>
                    <Badge variant={g.nodes.length > 0 ? "primary" : "default"}>
                      {g.nodes.length}
                    </Badge>
                  </div>
                  {g.kind === "custom" && ((g.proxies?.length || 0) > 0 || (g.providers?.length || 0) > 0) && (
                    <div className="text-[11px] text-on-surface-variant">
                      {g.proxies?.length ? `置顶：${g.proxies.join(", ")} ` : ""}
                      {g.providers?.length ? `· 机场：${g.providers.join(", ")}` : ""}
                    </div>
                  )}
                  {g.nodes.length === 0 ? (
                    <div className="py-3 text-xs text-on-surface-variant opacity-70">（无命中节点）</div>
                  ) : (
                    <ul className="max-h-36 space-y-1 overflow-y-auto text-xs font-mono text-on-surface-variant">
                      {g.nodes.slice(0, 80).map((nm, idx) => (
                        <li key={idx} className="truncate rounded-lg bg-surface-lowest/70 px-2 py-1">
                          {nm}
                        </li>
                      ))}
                      {g.nodes.length > 80 && (
                        <li className="text-[11px] opacity-75">… 等共 {g.nodes.length} 条</li>
                      )}
                    </ul>
                  )}
                </Card>
              ))}
            </div>
          )}

          {ui.providers.length === 0 && effectiveSimSource === "live" && (
            <div className="text-xs text-on-surface-variant">提示：当前未添加机场订阅。</div>
          )}
        </div>
      )}
    </div>
  );
};
