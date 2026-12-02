import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import {
  CUSTOM_GROUP_BUILTIN_PROXIES,
  ENTRY_GROUP_LABEL,
  INFO_GROUP_LABEL,
  OTHER_GROUP_LABEL,
  REGIONS
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import { regexToJs } from "../../store/regexUtils";
import type { LiveNodeEntry, UiCustomGroup, UiProjectState } from "../../store/types";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { CustomGroupDrawer } from "./CustomGroupDrawer";

export function collectValidProviderIds(ui: UiProjectState): string[] {
  const ids = ui.providers.map((p) => p.id.trim()).filter(Boolean);
  if (ui.customNodes.length > 0 && !ids.includes("p_custom")) {
    ids.push("p_custom");
  }
  return ids;
}

export function collectGroupRefTargets(ui: UiProjectState, excludeIndex: number | null): string[] {
  const out: string[] = [...CUSTOM_GROUP_BUILTIN_PROXIES];
  if (ui.regionOrder.some((c) => ui.regions[c]?.checked)) {
    out.push(ENTRY_GROUP_LABEL);
    for (const c of ui.regionOrder) {
      if (ui.regions[c]?.checked && REGIONS[c]?.label) out.push(REGIONS[c].label);
    }
    out.push(OTHER_GROUP_LABEL);
  }
  if (ui.infoGroup) out.push(INFO_GROUP_LABEL);
  ui.customGroups.forEach((other, oi) => {
    const nm = other.name.trim();
    if (oi !== excludeIndex && nm && !out.includes(nm)) out.push(nm);
  });
  return out;
}

export function matchCustomGroupPreview(
  g: UiCustomGroup,
  pool: LiveNodeEntry[]
): { matched: LiveNodeEntry[]; misses: LiveNodeEntry[]; total: number; hasDynamic: boolean; error: string } {
  const scoped = g.providers.length
    ? pool.filter((n) => g.providers.includes(n.providerId))
    : pool;
  const hasFilter = g.filter.trim() !== "";
  const hasDynamic = hasFilter || g.providers.length > 0;
  if (!hasDynamic) {
    return { matched: [], misses: scoped, total: scoped.length, hasDynamic: false, error: "" };
  }
  const inc = hasFilter ? regexToJs(g.filter) : { re: null, error: "" };
  if (hasFilter && inc.error) {
    return { matched: [], misses: scoped, total: scoped.length, hasDynamic: true, error: inc.error };
  }
  const exc = g.excludeFilter.trim() ? regexToJs(g.excludeFilter) : { re: null, error: "" };
  if (g.excludeFilter.trim() && exc.error) {
    return { matched: [], misses: scoped, total: scoped.length, hasDynamic: true, error: exc.error };
  }
  const matched: LiveNodeEntry[] = [];
  const misses: LiveNodeEntry[] = [];
  for (const n of scoped) {
    const passInc = !hasFilter || (inc.re ? inc.re.test(n.name) : false);
    const passExc = !exc.re || !exc.re.test(n.name);
    if (passInc && passExc) matched.push(n);
    else misses.push(n);
  }
  return { matched, misses, total: scoped.length, hasDynamic: true, error: "" };
}

export const CustomGroupsTab: React.FC = () => {
  const {
    ui,
    liveNodePool,
    addCustomGroup,
    removeCustomGroup,
    cloneCustomGroup,
    moveCustomGroup
  } = useForge();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({});

  const previews = useMemo(
    () => ui.customGroups.map((g) => matchCustomGroupPreview(g, liveNodePool)),
    [liveNodePool, ui.customGroups]
  );
  const validProviderIds = useMemo(() => collectValidProviderIds(ui), [ui]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--mf-ink-secondary)] leading-relaxed">
          按节点名正则或限定机场范围自定义策略组；支持 <code className="font-mono">select</code>、
          <code className="font-mono">url-test</code>、<code className="font-mono">fallback</code> 与{" "}
          <code className="font-mono">load-balance</code>。
        </p>
        <Button
          variant="filled"
          size="sm"
          onClick={() => {
            const idx = addCustomGroup();
            setEditingIndex(idx);
          }}
          className="rounded-[9px] shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          添加自定义分组
        </Button>
      </div>

      {ui.customGroups.length === 0 ? (
        <section className="glass-card rounded-[18px] p-10 text-center space-y-2.5">
          <div className="text-[13.5px] font-medium text-on-surface">还没有自定义分组</div>
          <p className="text-xs text-[var(--mf-ink-muted)]">
            例如创建「🤖 AI 服务」分组只挑日本/美国节点，或为特定分流规则单独建组。
          </p>
          <div className="pt-1">
            <Button
              variant="filled"
              size="md"
              onClick={() => {
                const idx = addCustomGroup({
                  name: "🤖 AI 服务",
                  filter: "(?i)(日本|东京|大阪|美国|圣何塞|新加坡|JP|US|SG)",
                  includeInEntry: true
                });
                setEditingIndex(idx);
              }}
              className="rounded-[10px]"
            >
              <Plus className="h-4 w-4" />
              新建 AI 示例分组
            </Button>
          </div>
        </section>
      ) : (
        <div className="space-y-3">
          {ui.customGroups.map((g, i) => {
            const pv = previews[i];
            const validRefs = collectGroupRefTargets(ui, i);
            const orphanCount =
              g.proxies.filter((t) => !validRefs.includes(t)).length +
              g.providers.filter((pid) => !validProviderIds.includes(pid)).length;
            const expanded = !!expandedMap[i];
            const shown = pv.matched.slice(0, expanded ? 120 : 12);
            const metaItems = [
              g.proxies.length > 0 ? `置顶：${g.proxies.join(", ")}` : "",
              g.providers.length > 0 ? `机场：${g.providers.join(", ")}` : "",
              g.filter.trim() ? `filter: ${g.filter}` : ""
            ].filter(Boolean);

            return (
              <section
                key={`${g.name}-${i}`}
                className="glass-card rounded-[18px] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[14px] text-on-surface">
                        {g.name.trim() || `分组 #${i + 1}`}
                      </span>
                      <Badge variant="default" className="font-mono">
                        {g.type}
                      </Badge>
                      <Badge variant={g.includeInEntry ? "primary" : "outline"}>
                        {g.includeInEntry ? "入入口组" : "不入入口组"}
                      </Badge>
                      {orphanCount > 0 && (
                        <Badge variant="error">失效引用 {orphanCount}</Badge>
                      )}
                      {liveNodePool.length > 0 && pv.hasDynamic && (
                        <Badge
                          variant={
                            pv.error ? "error" : pv.matched.length > 0 ? "success" : "warning"
                          }
                        >
                          {pv.error ? "正则待校验" : `命中 ${pv.matched.length} / ${pv.total}`}
                        </Badge>
                      )}
                    </div>
                    {metaItems.length > 0 && (
                      <div className="text-xs font-mono text-[var(--mf-ink-muted)] truncate">
                        {metaItems.join(" · ")}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="text"
                      size="icon"
                      disabled={i === 0}
                      aria-label={`上移分组 ${i + 1}`}
                      onClick={() => moveCustomGroup(i, -1)}
                      className="h-7 w-7"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="text"
                      size="icon"
                      disabled={i === ui.customGroups.length - 1}
                      aria-label={`下移分组 ${i + 1}`}
                      onClick={() => moveCustomGroup(i, 1)}
                      className="h-7 w-7"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outlined"
                      size="sm"
                      onClick={() => setEditingIndex(i)}
                      className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                    >
                      <Pencil className="h-3 w-3" />
                      编辑 / 实时调正则
                    </Button>
                    <Button
                      variant="text"
                      size="icon"
                      aria-label={`复制分组 ${i + 1}`}
                      onClick={() => cloneCustomGroup(i)}
                      className="h-7 w-7"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="text"
                      size="icon"
                      aria-label={`删除分组 ${i + 1}`}
                      onClick={() => {
                        if (editingIndex === i) setEditingIndex(null);
                        removeCustomGroup(i);
                      }}
                      className="h-7 w-7 text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {liveNodePool.length > 0 && pv.hasDynamic && !pv.error && (
                  <div className="glass-surface-subtle rounded-[12px] px-3 py-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[var(--mf-ink-secondary)]">
                      <span>实时命中节点（{pv.matched.length} / {pv.total}）</span>
                      {pv.matched.length > 12 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMap((prev) => ({ ...prev, [i]: !prev[i] }))
                          }
                          className="text-on-surface font-medium hover:underline cursor-pointer"
                        >
                          {expanded ? "收起" : `展开全部 (${pv.matched.length})`}
                        </button>
                      )}
                    </div>
                    {shown.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {shown.map((n, ni) => (
                          <span
                            key={`${n.providerId}-${n.name}-${ni}`}
                            className="rounded-[7px] bg-[var(--mf-card-bg)] border border-[var(--mf-divider)] px-2 py-0.5 text-[11px] font-mono text-on-surface"
                          >
                            {n.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-[var(--mf-ink-muted)]">
                        当前范围内暂无命中节点，点击「编辑 / 实时调正则」即时调整。
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      <CustomGroupDrawer index={editingIndex} onClose={() => setEditingIndex(null)} />
    </div>
  );
};
