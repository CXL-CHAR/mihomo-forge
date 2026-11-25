import React, { useMemo } from "react";
import { Sparkles } from "lucide-react";
import {
  CUSTOM_GROUP_LB_STRATEGIES,
  CUSTOM_GROUP_TYPES,
  ENTRY_GROUP_LABEL
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import {
  collectGroupRefTargets,
  collectValidProviderIds,
  matchCustomGroupPreview
} from "./CustomGroupsTab";

interface CustomGroupDrawerProps {
  index: number | null;
  onClose: () => void;
}

export const CustomGroupDrawer: React.FC<CustomGroupDrawerProps> = ({ index, onClose }) => {
  const { ui, liveNodePool, updateCustomGroup, openRegex } = useForge();
  const g = index != null ? ui.customGroups[index] : null;

  const refTargets = useMemo(() => collectGroupRefTargets(ui, index), [index, ui]);
  const validProviderIds = useMemo(() => collectValidProviderIds(ui), [ui]);

  const orphanProviders = useMemo(
    () => (g ? g.providers.filter((pid) => !validProviderIds.includes(pid)) : []),
    [g, validProviderIds]
  );
  const orphanProxies = useMemo(
    () => (g ? g.proxies.filter((t) => !refTargets.includes(t)) : []),
    [g, refTargets]
  );

  const preview = useMemo(
    () => (g ? matchCustomGroupPreview(g, liveNodePool) : null),
    [g, liveNodePool]
  );

  const toggleProxy = (target: string) => {
    if (!g || index == null) return;
    const exists = g.proxies.includes(target);
    const next = exists ? g.proxies.filter((x) => x !== target) : [...g.proxies, target];
    updateCustomGroup(index, { proxies: next });
  };

  const toggleProviderScope = (pid: string) => {
    if (!g || index == null) return;
    const exists = g.providers.includes(pid);
    const next = exists ? g.providers.filter((x) => x !== pid) : [...g.providers, pid];
    updateCustomGroup(index, { providers: next });
  };

  return (
    <Sheet
      open={g !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`编辑自定义分组 · ${g?.name.trim() || `#${(index ?? 0) + 1}`}`}
      subtitle="左侧配置规则与限定机场，右侧实时展示命中与未命中的真实节点。"
      width="xl"
      footer={
        <Button variant="filled" onClick={onClose}>
          完成
        </Button>
      }
    >
      {g && index != null && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* 左栏：表单设置 */}
          <div className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-on-surface mb-1">分组名称</label>
                <Input
                  value={g.name}
                  onChange={(e) => updateCustomGroup(index, { name: e.target.value })}
                  placeholder="🤖 AI 服务"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface mb-1">策略组类型</label>
                <Select
                  value={g.type}
                  onValueChange={(v) =>
                    updateCustomGroup(index, {
                      type: v as typeof g.type
                    })
                  }
                  options={CUSTOM_GROUP_TYPES.map((t) => ({ value: t, label: t }))}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-2xl bg-surface-low px-4 py-2.5 text-xs">
              <span>加入「{ENTRY_GROUP_LABEL}」入口组选项</span>
              <Switch
                checked={g.includeInEntry}
                onCheckedChange={(v) => updateCustomGroup(index, { includeInEntry: v })}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-on-surface">包含正则 (filter)</label>
                <Button
                  variant="text"
                  size="sm"
                  onClick={() =>
                    openRegex({
                      kind: "customGroup",
                      index,
                      field: "filter",
                      label: `${g.name || "自定义分组"} · 包含正则`,
                      value: g.filter
                    })
                  }
                >
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  正则助手
                </Button>
              </div>
              <Input
                mono
                value={g.filter}
                onChange={(e) => updateCustomGroup(index, { filter: e.target.value })}
                placeholder="(?i)(日本|美国|新加坡|JP|US|SG)"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-on-surface">排除正则 (exclude-filter，可选)</label>
                <Button
                  variant="text"
                  size="sm"
                  onClick={() =>
                    openRegex({
                      kind: "customGroup",
                      index,
                      field: "excludeFilter",
                      label: `${g.name || "自定义分组"} · 排除正则`,
                      value: g.excludeFilter
                    })
                  }
                >
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  正则助手
                </Button>
              </div>
              <Input
                mono
                value={g.excludeFilter}
                onChange={(e) => updateCustomGroup(index, { excludeFilter: e.target.value })}
                placeholder="例如：(?i)(实验|倍率5x)"
              />
            </div>

            {/* 限定机场范围 */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-medium text-on-surface">
                  限定机场来源（不勾选则来自全部机场 + 自建节点）
                </span>
                {orphanProviders.length > 0 && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() =>
                      updateCustomGroup(index, {
                        providers: g.providers.filter((pid) => validProviderIds.includes(pid))
                      })
                    }
                  >
                    清理失效机场 ({orphanProviders.length})
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {orphanProviders.map((pid) => (
                  <button
                    key={`orphan-prov-${pid}`}
                    type="button"
                    title="该机场已被删除，点击取消选择"
                    onClick={() => toggleProviderScope(pid)}
                    className="rounded-full px-3 py-1 text-xs cursor-pointer border transition-colors font-mono bg-error-container text-on-error-container border-error/50 font-medium"
                  >
                    × {pid}（已删除）
                  </button>
                ))}
                {ui.providers.map((p) => {
                  const pid = p.id.trim();
                  if (!pid) return null;
                  const on = g.providers.includes(pid);
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => toggleProviderScope(pid)}
                      className={cn(
                        "rounded-full px-3 py-1 text-xs cursor-pointer border transition-colors",
                        on
                          ? "bg-primary-container text-on-primary-container border-primary/40 font-medium"
                          : "bg-surface-low text-on-surface-variant border-outline-variant/60"
                      )}
                    >
                      {p.name.trim() || pid}
                    </button>
                  );
                })}
                {ui.customNodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleProviderScope("p_custom")}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs cursor-pointer border transition-colors font-mono",
                      g.providers.includes("p_custom")
                        ? "bg-primary-container text-on-primary-container border-primary/40 font-medium"
                        : "bg-surface-low text-on-surface-variant border-outline-variant/60"
                    )}
                  >
                    p_custom (自建)
                  </button>
                )}
              </div>
            </div>

            {/* 置顶策略或引用分组 */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-medium text-on-surface">
                  置顶内置策略 / 引用已有组（可纯策略组留空 filter）
                </span>
                {orphanProxies.length > 0 && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() =>
                      updateCustomGroup(index, {
                        proxies: g.proxies.filter((t) => refTargets.includes(t))
                      })
                    }
                  >
                    清理失效引用 ({orphanProxies.length})
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {orphanProxies.map((target) => (
                  <button
                    key={`orphan-proxy-${target}`}
                    type="button"
                    title="该引用组已被删除或未启用，点击移除"
                    onClick={() => toggleProxy(target)}
                    className="rounded-full px-2.5 py-1 text-xs cursor-pointer border transition-colors bg-error-container text-on-error-container border-error/50 font-medium"
                  >
                    × {target}（已删除/未启用）
                  </button>
                ))}
                {refTargets.map((target) => {
                  const on = g.proxies.includes(target);
                  return (
                    <button
                      key={target}
                      type="button"
                      onClick={() => toggleProxy(target)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-xs cursor-pointer border transition-colors",
                        on
                          ? "bg-secondary-container text-on-secondary-container border-primary/40 font-medium"
                          : "bg-surface-low text-on-surface-variant border-outline-variant/50"
                      )}
                    >
                      {target}
                    </button>
                  );
                })}
              </div>
            </div>

            {g.type !== "select" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-2xl bg-surface-low p-3 border border-outline-variant/40">
                <div>
                  <label className="block text-[11px] font-medium text-on-surface-variant mb-1">
                    测速 URL
                  </label>
                  <Input
                    mono
                    value={g.url}
                    onChange={(e) => updateCustomGroup(index, { url: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-on-surface-variant mb-1">
                    测速间隔 (秒)
                  </label>
                  <Input
                    mono
                    value={g.interval}
                    onChange={(e) => updateCustomGroup(index, { interval: e.target.value })}
                  />
                </div>
                {g.type === "url-test" && (
                  <div>
                    <label className="block text-[11px] font-medium text-on-surface-variant mb-1">
                      容差 (tolerance)
                    </label>
                    <Input
                      mono
                      value={g.tolerance}
                      onChange={(e) => updateCustomGroup(index, { tolerance: e.target.value })}
                    />
                  </div>
                )}
                {g.type === "load-balance" && (
                  <div>
                    <label className="block text-[11px] font-medium text-on-surface-variant mb-1">
                      均衡策略
                    </label>
                    <Select
                      value={g.strategy}
                      onValueChange={(v) => updateCustomGroup(index, { strategy: v })}
                      options={CUSTOM_GROUP_LB_STRATEGIES.map((s) => ({ value: s, label: s }))}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 右栏：分屏实时节点命中预览 */}
          <div className="lg:col-span-5 flex flex-col gap-3 rounded-2xl border border-outline-variant/50 bg-surface-low p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-on-surface">⚡ 实时节点命中面板</span>
              {liveNodePool.length > 0 && preview && (
                <Badge variant={preview.error ? "error" : preview.matched.length > 0 ? "success" : "warning"}>
                  {preview.error
                    ? "正则错误"
                    : `${preview.matched.length} / ${preview.total} 命中`}
                </Badge>
              )}
            </div>

            {liveNodePool.length === 0 ? (
              <div className="py-12 text-center text-xs text-on-surface-variant">
                请先在「概览与订阅」拉取订阅节点，即可在此随键入实时查看命中列表。
              </div>
            ) : preview?.error ? (
              <div className="rounded-xl bg-error-container p-3 text-xs text-on-error-container">
                {preview.error}
              </div>
            ) : !preview?.hasDynamic ? (
              <div className="py-10 text-center text-xs text-on-surface-variant">
                当前分组仅使用置顶内置策略 / 引用其他分组，未设置动态节点匹配条件。
              </div>
            ) : (
              <div className="flex-1 space-y-3 overflow-y-auto max-h-[420px]">
                <div>
                  <div className="text-[11px] font-medium text-success mb-1.5">
                    ✓ 命中节点 ({preview.matched.length})
                  </div>
                  {preview.matched.length === 0 ? (
                    <div className="rounded-xl bg-surface-lowest px-3 py-2 text-xs text-on-surface-variant">
                      暂无命中节点
                    </div>
                  ) : (
                    <ul className="space-y-1">
                      {preview.matched.slice(0, 120).map((n, ni) => (
                        <li
                          key={`m-${ni}`}
                          className="rounded-xl bg-success-container/45 px-2.5 py-1.5 text-xs font-mono text-on-success-container truncate"
                        >
                          {n.name}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {preview.misses.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium text-on-surface-variant mb-1.5">
                      ✗ 未命中节点 ({preview.misses.length})
                    </div>
                    <ul className="space-y-1 opacity-75">
                      {preview.misses.slice(0, 40).map((n, ni) => (
                        <li
                          key={`x-${ni}`}
                          className="rounded-xl bg-surface-lowest/70 px-2.5 py-1 text-[11px] font-mono text-on-surface-variant truncate"
                        >
                          {n.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
};
