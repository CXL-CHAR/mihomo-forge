import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Code2,
  Database,
  FileInput,
  FlaskConical,
  GripVertical,
  Layers,
  LayoutTemplate,
  ListPlus,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Zap
} from "lucide-react";
import {
  BUILTIN_RULE_PROVIDER_IDS,
  defaultRuleItems,
  parseImportedRuleProviderBlocks
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import { collectRuleTargets } from "../../store/formatters";
import type { UiRuleItem } from "../../store/types";
import { BentoCard, KpiGlassCard } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Switch } from "../../components/ui/Switch";
import { Select } from "../../components/ui/Select";
import { cn } from "../../components/ui/utils";
import { BENTO_CONTAINER, BENTO_ITEM } from "../../theme/motion";
import {
  allRuleProviderNames,
  analyzeRuleItems,
  ensureMatchLast,
  testRulesMatch
} from "./ruleHelpers";
import { RuleEditDialog, type RuleInsertPosition, type SelectedRuleAnchor } from "./RuleEditDialog";
import { RuleProvidersDrawer } from "./RuleProvidersDrawer";
import { RuleProviderBatchImportDrawer } from "./RuleProviderBatchImportDrawer";
import { RuleImportDrawer } from "./RuleImportDrawer";
import { RuleTemplatesDrawer } from "./RuleTemplatesDrawer";
import { RuleAdvancedDialog } from "./RuleAdvancedDialog";

type SourceFilter = "all" | "default" | "custom" | "imported";

const PAGE_SIZE_OPTIONS = [30, 50, 100, 200] as const;

function buildPageTokens(current: number, total: number): Array<number | "left-gap" | "right-gap"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const tokens: Array<number | "left-gap" | "right-gap"> = [1];
  const winStart = Math.max(2, current - 1);
  const winEnd = Math.min(total - 1, current + 1);
  if (winStart > 2) tokens.push("left-gap");
  for (let p = winStart; p <= winEnd; p++) tokens.push(p);
  if (winEnd < total - 1) tokens.push("right-gap");
  tokens.push(total);
  return tokens;
}

export const RulesView: React.FC = () => {
  const { ui, updateUi, pushToast, reducedMotion: storeReducedMotion } = useForge();
  const osReducedMotion = useReducedMotion();
  const prefersReduced = Boolean(storeReducedMotion || osReducedMotion);
  const [search, setSearch] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [targetFilter, setTargetFilter] = useState<string>("ALL");
  const [pageSize, setPageSize] = useState<number>(50);
  const [page, setPage] = useState<number>(1);
  const [jumpInput, setJumpInput] = useState("");
  const [highlightedUid, setHighlightedUid] = useState<string | null>(null);
  const [showTester, setShowTester] = useState(false);
  const [testerQuery, setTesterQuery] = useState("");
  const [selectedUids, setSelectedUids] = useState<Record<string, boolean>>({});
  const [bulkTarget, setBulkTarget] = useState("DIRECT");
  const [dragFromUid, setDragFromUid] = useState<string | null>(null);

  const [editModal, setEditModal] = useState<{
    open: boolean;
    editUid: string | null;
    defaultInsertMode?: RuleInsertPosition;
  }>({
    open: false,
    editUid: null
  });
  const [providersOpen, setProvidersOpen] = useState(false);
  const [batchProvidersOpen, setBatchProvidersOpen] = useState(false);
  const [batchInitialText, setBatchInitialText] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const legalTargets = useMemo(() => collectRuleTargets(ui), [ui]);
  const providerNames = useMemo(() => allRuleProviderNames(ui), [ui]);
  const importedProviderBlocks = useMemo(
    () => parseImportedRuleProviderBlocks(ui.ruleProviders),
    [ui.ruleProviders]
  );
  const builtinActiveCount = useMemo(
    () => BUILTIN_RULE_PROVIDER_IDS.filter((id) => ui.builtinRuleProviders[id] !== false).length,
    [ui.builtinRuleProviders]
  );
  const ruleSourceBase = ui.ruleSource?.base || "fastly";
  const directGithubCount = useMemo(() => {
    const isDirectGithub = (url?: string) =>
      /^https?:\/\/(?:raw\.githubusercontent\.com|github\.com)\//i.test((url || "").trim());
    let count = 0;
    if (ruleSourceBase === "github" && builtinActiveCount > 0) {
      count += builtinActiveCount;
    }
    for (const rp of ui.customRuleProviders) {
      if (isDirectGithub(rp.url)) count++;
    }
    for (const b of importedProviderBlocks) {
      if (isDirectGithub(b.url)) count++;
    }
    return count;
  }, [builtinActiveCount, importedProviderBlocks, ruleSourceBase, ui.customRuleProviders]);

  const builtinSourceMeta = useMemo(() => {
    if (ruleSourceBase === "jsdelivr") {
      return { label: "jsDelivr CDN", tip: `内置 ${builtinActiveCount} 项走 jsDelivr 主站镜像` };
    }
    if (ruleSourceBase === "github") {
      return { label: "GitHub 直连", tip: `内置 ${builtinActiveCount} 项直连 GitHub，点击一键切换镜像` };
    }
    if (ruleSourceBase === "custom") {
      return { label: "自定义镜像", tip: `内置 ${builtinActiveCount} 项走自定义镜像源` };
    }
    return { label: "Fastly CDN", tip: `内置 ${builtinActiveCount} 项走 MetaCubeX Fastly 镜像` };
  }, [builtinActiveCount, ruleSourceBase]);

  const analyzed = useMemo(
    () => analyzeRuleItems(ui.ruleItems, legalTargets, providerNames),
    [legalTargets, providerNames, ui.ruleItems]
  );

  const enabledCount = useMemo(
    () => ui.ruleItems.filter((it) => !it.disabled).length,
    [ui.ruleItems]
  );

  const issueCount = useMemo(
    () => analyzed.filter((r) => Boolean(r.error || r.conflict)).length,
    [analyzed]
  );
  const invalidCount = useMemo(
    () => analyzed.filter((r) => Boolean(r.error) && !r.isMatch).length,
    [analyzed]
  );
  const duplicateCount = useMemo(
    () => analyzed.filter((r) => r.conflictKind === "duplicate" && !r.isMatch).length,
    [analyzed]
  );
  const shadowedCount = useMemo(
    () => analyzed.filter((r) => r.conflictKind === "shadowed" && !r.isMatch).length,
    [analyzed]
  );

  const sourceCounts = useMemo(() => {
    const counts = { all: analyzed.length, default: 0, custom: 0, imported: 0 };
    for (const r of analyzed) {
      counts[r.item.source] = (counts[r.item.source] || 0) + 1;
    }
    return counts;
  }, [analyzed]);

  const targetOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of analyzed) {
      if (r.target && !seen.has(r.target)) {
        seen.add(r.target);
        out.push(r.target);
      }
    }
    return out;
  }, [analyzed]);

  const ruleTypeOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of analyzed) {
      if (r.type && !seen.has(r.type)) {
        seen.add(r.type);
        out.push(r.type);
      }
    }
    return out;
  }, [analyzed]);

  const activeTypeFilter =
    typeFilter !== "ALL" && ruleTypeOptions.includes(typeFilter) ? typeFilter : "ALL";

  const activeTargetFilter =
    targetFilter !== "ALL" && targetOptions.includes(targetFilter) ? targetFilter : "ALL";

  const testerResult = useMemo(
    () => (showTester ? testRulesMatch(testerQuery, analyzed) : { row: null, reason: "" }),
    [analyzed, showTester, testerQuery]
  );

  const visibleRows = useMemo(() => {
    const rawSearch = search.trim();
    const lineMatch = /^#(\d+)$/.exec(rawSearch);
    const q = rawSearch.toLowerCase();
    return analyzed.filter((r) => {
      if (onlyIssues && !r.error && !r.conflict) return false;
      if (sourceFilter !== "all" && r.item.source !== sourceFilter) return false;
      if (activeTypeFilter !== "ALL" && r.type !== activeTypeFilter) return false;
      if (activeTargetFilter !== "ALL" && r.target !== activeTargetFilter) return false;
      if (lineMatch) return r.index + 1 === Number(lineMatch[1]);
      if (q && !r.item.raw.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeTargetFilter, activeTypeFilter, analyzed, onlyIssues, search, sourceFilter]);

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pageStart = (safePage - 1) * pageSize;
  const pageRows = useMemo(
    () => visibleRows.slice(pageStart, pageStart + pageSize),
    [pageSize, pageStart, visibleRows]
  );
  const pageTokens = useMemo(() => buildPageTokens(safePage, totalPages), [safePage, totalPages]);

  const pageSelectableUids = useMemo(
    () => pageRows.filter((r) => !r.isMatch).map((r) => r.uid),
    [pageRows]
  );
  const allPageSelected =
    pageSelectableUids.length > 0 &&
    pageSelectableUids.every((uid) => Boolean(selectedUids[uid]));

  const selectedRows = useMemo(
    () => analyzed.filter((r) => !r.isMatch && Boolean(selectedUids[r.uid])),
    [analyzed, selectedUids]
  );

  const selectedAnchor: SelectedRuleAnchor | null = useMemo(() => {
    if (selectedRows.length === 0) return null;
    const first = selectedRows[0];
    const last = selectedRows[selectedRows.length - 1];
    return {
      firstUid: first.uid,
      firstIndex: first.index,
      firstRaw: first.item.raw,
      lastUid: last.uid,
      lastIndex: last.index,
      lastRaw: last.item.raw,
      count: selectedRows.length
    };
  }, [selectedRows]);

  const listParentRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const setRuleItems = (next: UiRuleItem[]) => {
    updateUi((prev) => ({ ...prev, ruleItems: ensureMatchLast(next) }));
  };

  const pruneSelectedUids = (keptItems: UiRuleItem[]) => {
    const alive = new Set(keptItems.map((it) => it.uid).filter(Boolean) as string[]);
    setSelectedUids((prev) => {
      const next: Record<string, boolean> = {};
      for (const k of Object.keys(prev)) {
        if (prev[k] && alive.has(k)) next[k] = true;
      }
      return next;
    });
  };

  const deleteRuleWithUndo = (uid: string) => {
    const targetRow = analyzed.find((r) => r.uid === uid);
    if (!targetRow || targetRow.isMatch) return;
    const prevSnapshot = ui.ruleItems;
    const prevSelected = Boolean(selectedUids[uid]);
    setRuleItems(ui.ruleItems.filter((it, i) => (it.uid || `idx_${i}`) !== uid));
    setSelectedUids((prev) => {
      if (!prev[uid]) return prev;
      const next = { ...prev };
      delete next[uid];
      return next;
    });
    pushToast({
      level: "info",
      title: `已删除规则：${targetRow.item.raw}`,
      actionLabel: "撤销",
      onAction: () => {
        updateUi((prev) => ({ ...prev, ruleItems: prevSnapshot }));
        if (prevSelected) {
          setSelectedUids((prev) => ({ ...prev, [uid]: true }));
        }
      }
    });
  };

  const moveRule = (fromUid: string, toUid: string) => {
    if (fromUid === toUid) return;
    const from = analyzed.findIndex((r) => r.uid === fromUid);
    const to = analyzed.findIndex((r) => r.uid === toUid);
    if (from < 0 || to < 0 || from === to) return;
    if (analyzed[from]?.isMatch || analyzed[to]?.isMatch) return;
    const next = [...ui.ruleItems];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setRuleItems(next);
  };

  const toggleDisabled = (uid: string) => {
    const targetRow = analyzed.find((r) => r.uid === uid);
    if (!targetRow || targetRow.isMatch) return;
    const next = ui.ruleItems.map((it, i) =>
      (it.uid || `idx_${i}`) === uid ? { ...it, disabled: !it.disabled } : it
    );
    setRuleItems(next);
  };

  const cleanInvalidRules = () => {
    const next = ui.ruleItems.filter((_, i) => !analyzed[i]?.error || analyzed[i]?.isMatch);
    setRuleItems(next);
    pruneSelectedUids(next);
    setOnlyIssues(false);
    setPage(1);
    pushToast({ level: "ok", title: `已清理 ${invalidCount} 条失效规则` });
  };

  const dedupeRules = () => {
    if (duplicateCount === 0) return;
    const prevSnapshot = ui.ruleItems;
    const removed = duplicateCount;
    const next = ui.ruleItems.filter(
      (_, i) => analyzed[i]?.conflictKind !== "duplicate" || analyzed[i]?.isMatch
    );
    setRuleItems(next);
    pruneSelectedUids(next);
    setPage(1);
    pushToast({
      level: "ok",
      title: `已一键去除 ${removed} 条完全重复规则`,
      actionLabel: "撤销",
      onAction: () => {
        updateUi((prev) => ({ ...prev, ruleItems: prevSnapshot }));
      }
    });
  };

  const cleanShadowedRules = () => {
    if (shadowedCount === 0) return;
    const prevSnapshot = ui.ruleItems;
    const removed = shadowedCount;
    const next = ui.ruleItems.filter(
      (_, i) => analyzed[i]?.conflictKind !== "shadowed" || analyzed[i]?.isMatch
    );
    setRuleItems(next);
    pruneSelectedUids(next);
    setPage(1);
    pushToast({
      level: "ok",
      title: `已清理 ${removed} 条被前置规则遮蔽的冗余规则`,
      actionLabel: "撤销",
      onAction: () => {
        updateUi((prev) => ({ ...prev, ruleItems: prevSnapshot }));
      }
    });
  };

  const effectiveBulkTarget = legalTargets.includes(bulkTarget)
    ? bulkTarget
    : legalTargets[0] || "DIRECT";

  const applyBulkRetarget = () => {
    if (selectedRows.length === 0) return;
    const checkedUidSet = new Set(selectedRows.map((r) => r.uid));
    const next = ui.ruleItems.map((it, i) => {
      const uid = it.uid || `idx_${i}`;
      if (!checkedUidSet.has(uid)) return it;
      const r = analyzed[i];
      if (!r || !r.type) return it;
      const rebuilt = r.content
        ? `${r.type},${r.content},${effectiveBulkTarget}${r.noResolve ? ",no-resolve" : ""}`
        : `${r.type},${effectiveBulkTarget}`;
      return {
        ...it,
        raw: rebuilt,
        modified: it.source === "default" ? true : it.modified
      };
    });
    setRuleItems(next);
    setSelectedUids({});
    pushToast({
      level: "ok",
      title: `已批量修改 ${selectedRows.length} 条规则目标为 ${effectiveBulkTarget}`
    });
  };

  const applyBulkDelete = () => {
    if (selectedRows.length === 0) return;
    const checkedUidSet = new Set(selectedRows.map((r) => r.uid));
    setRuleItems(ui.ruleItems.filter((it, i) => !checkedUidSet.has(it.uid || `idx_${i}`)));
    setSelectedUids({});
    pushToast({ level: "info", title: `已删除选中的 ${selectedRows.length} 条规则` });
  };

  const triggerHighlightUid = (uid: string) => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    setHighlightedUid(uid);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedUid(null);
      highlightTimerRef.current = null;
    }, 2000);
  };

  const scrollToRuleUid = (ruleUid: string) => {
    triggerHighlightUid(ruleUid);
    const focusRow = () => {
      const el = listParentRef.current?.querySelector(`[data-rule-uid="${ruleUid}"]`);
      if (el && typeof (el as HTMLElement).scrollIntoView === "function") {
        (el as HTMLElement).scrollIntoView({ block: "center" });
      }
    };
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => window.requestAnimationFrame(focusRow));
    } else {
      focusRow();
    }
  };

  const clearFilters = () => {
    setSearch("");
    setOnlyIssues(false);
    setSourceFilter("all");
    setTypeFilter("ALL");
    setTargetFilter("ALL");
    setPage(1);
  };

  const toggleSelectPage = (checked: boolean) => {
    setSelectedUids((prev) => {
      const next = { ...prev };
      for (const uid of pageSelectableUids) {
        if (checked) next[uid] = true;
        else delete next[uid];
      }
      return next;
    });
  };

  const goToPage = (nextPage: number) => {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    setPage(clamped);
    if (listParentRef.current) listParentRef.current.scrollTop = 0;
  };

  const locateTesterHit = () => {
    if (!testerResult.row) return;
    const hitUid = testerResult.row.uid;
    const hitIdx = testerResult.row.index;
    const visiblePos = visibleRows.findIndex((r) => r.uid === hitUid);
    if (visiblePos >= 0) {
      setPage(Math.floor(visiblePos / pageSize) + 1);
      scrollToRuleUid(hitUid);
      return;
    }
    clearFilters();
    setPage(Math.floor(hitIdx / pageSize) + 1);
    scrollToRuleUid(hitUid);
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = jumpInput.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("#")) {
      const parsedLine = Number(trimmed.slice(1));
      if (!Number.isFinite(parsedLine) || ui.ruleItems.length === 0) return;
      const lineNo = Math.min(Math.max(1, Math.trunc(parsedLine)), ui.ruleItems.length);
      const targetIdx = lineNo - 1;
      const targetRow = analyzed[targetIdx];
      if (!targetRow) return;
      const visiblePos = visibleRows.findIndex((r) => r.uid === targetRow.uid);
      if (visiblePos >= 0) {
        setPage(Math.floor(visiblePos / pageSize) + 1);
      } else {
        clearFilters();
        setPage(Math.floor(targetIdx / pageSize) + 1);
      }
      scrollToRuleUid(targetRow.uid);
      setJumpInput("");
      return;
    }
    const parsedPage = Number(trimmed);
    if (!Number.isFinite(parsedPage)) return;
    goToPage(Math.trunc(parsedPage));
    setJumpInput("");
  };

  const renderRuleCard = (r: (typeof visibleRows)[number]) => {
    const isTesterHit = testerResult.row?.uid === r.uid;
    const isHighlighted = highlightedUid === r.uid;
    const checked = Boolean(selectedUids[r.uid]);
    const prevRow = r.index > 0 ? analyzed[r.index - 1] : null;
    const nextRow = r.index < analyzed.length - 1 ? analyzed[r.index + 1] : null;

    return (
      <div
        draggable={!r.isMatch}
        onDragStart={() => setDragFromUid(r.uid)}
        onDragOver={(e) => {
          if (!r.isMatch) e.preventDefault();
        }}
        onDrop={() => {
          if (dragFromUid !== null && !r.isMatch) {
            moveRule(dragFromUid, r.uid);
          }
          setDragFromUid(null);
        }}
        className={cn(
          "flex min-h-[38px] items-center justify-between gap-2.5 px-3.5 py-1.5 transition-colors duration-150",
          isTesterHit
            ? "bg-success-container/45 border-l-2 border-l-success"
            : isHighlighted
              ? "bg-[var(--mf-nav-active-bg)]"
              : r.error
                ? "bg-error-container/30"
                : checked
                  ? "bg-[var(--mf-nav-hover-bg)]"
                  : "hover:bg-[var(--mf-nav-hover-bg)]",
          r.item.disabled && "opacity-50"
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {!r.isMatch ? (
            <>
              <input
                type="checkbox"
                aria-label={`选择第 ${r.index + 1} 条规则`}
                checked={checked}
                onChange={(e) =>
                  setSelectedUids((prev) => {
                    const next = { ...prev };
                    if (e.target.checked) next[r.uid] = true;
                    else delete next[r.uid];
                    return next;
                  })
                }
                className="h-3.5 w-3.5 rounded accent-primary cursor-pointer shrink-0"
              />
              <GripVertical className="h-3.5 w-3.5 text-[var(--mf-ink-muted)]/70 cursor-grab shrink-0" />
            </>
          ) : (
            <Lock className="h-3.5 w-3.5 text-[var(--mf-ink-muted)] shrink-0 ml-0.5" />
          )}

          <span className="w-7 text-[11px] font-mono text-[var(--mf-ink-muted)] tabular-nums text-right shrink-0">
            {r.index + 1}
          </span>

          <Badge
            variant={r.item.source === "custom" ? "primary" : "outline"}
            className="shrink-0"
          >
            {r.item.source === "imported"
              ? "导入"
              : r.item.source === "custom"
                ? "自定义"
                : r.item.modified
                  ? "已修改"
                  : "默认"}
          </Badge>

          <Badge
            variant="default"
            className="font-mono text-on-surface bg-[var(--mf-pill-subtle)] shrink-0"
          >
            {r.type || "RAW"}
          </Badge>
          {r.content && (
            <span className="truncate font-mono text-xs text-on-surface-variant">
              {r.content}
            </span>
          )}
          {r.noResolve && (
            <Badge variant="outline" className="font-mono shrink-0">
              no-resolve
            </Badge>
          )}
          {r.target && (
            <Badge
              variant="default"
              className={cn(
                "shrink-0",
                r.error.startsWith("目标分组不存在")
                  ? "text-error bg-error-container/60 border border-error/20"
                  : "text-on-surface-variant"
              )}
            >
              → {r.target}
            </Badge>
          )}
          {r.error && (
            <Badge variant="error" title={r.error}>
              {r.error}
            </Badge>
          )}
          {!r.error && r.conflict && (
            <Badge variant="warning" title={r.conflict}>
              {r.conflict}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!r.isMatch && (
            <>
              <Switch
                aria-label={`启用第 ${r.index + 1} 条规则`}
                checked={!r.item.disabled}
                onCheckedChange={() => toggleDisabled(r.uid)}
                className="scale-75"
              />
              <Button
                variant="text"
                size="icon"
                aria-label={`上移第 ${r.index + 1} 条规则`}
                disabled={!prevRow || prevRow.isMatch}
                onClick={() => prevRow && moveRule(r.uid, prevRow.uid)}
                className="h-7 w-7"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="text"
                size="icon"
                aria-label={`下移第 ${r.index + 1} 条规则`}
                disabled={!nextRow || nextRow.isMatch}
                onClick={() => nextRow && moveRule(r.uid, nextRow.uid)}
                className="h-7 w-7"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          <Button
            variant="text"
            size="icon"
            aria-label={`编辑第 ${r.index + 1} 条规则`}
            onClick={() => setEditModal({ open: true, editUid: r.uid })}
            className="h-7 w-7"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          {!r.isMatch && (
            <Button
              variant="danger"
              size="icon"
              aria-label={`删除第 ${r.index + 1} 条规则`}
              onClick={() => deleteRuleWithUndo(r.uid)}
              className="h-7 w-7"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className={cn("space-y-3", selectedRows.length > 0 ? "pb-16" : "pb-2")}>
      <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2">
          <h2 className="text-[16px] font-semibold tracking-tight text-on-surface flex items-center gap-2 whitespace-nowrap">
            <span>分流规则工作台</span>
            <Badge variant="default" className="font-mono tabular-nums">
              {ui.ruleItems.length} 条
            </Badge>
            {issueCount > 0 && (
              <Badge variant="warning" className="tabular-nums">
                {issueCount} 异常
              </Badge>
            )}
          </h2>
          <span className="hidden xl:inline text-xs text-[var(--mf-ink-muted)] truncate">
            · 自上而下按顺序匹配，支持分页跳转、拖拽调序与本地测试
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outlined"
            size="sm"
            onClick={() => {
              setBatchInitialText("");
              setBatchProvidersOpen(true);
            }}
          >
            <ListPlus className="h-3.5 w-3.5" />
            批量导入规则集
          </Button>
          <Button variant="outlined" size="sm" onClick={() => setAdvancedOpen(true)}>
            <Code2 className="h-3.5 w-3.5" />
            高级纯文本
          </Button>
          <Button
            variant="text"
            size="sm"
            onClick={() => {
              setRuleItems(defaultRuleItems().map((x) => ({ ...x })));
              setPage(1);
              pushToast({ level: "info", title: "已恢复默认 7 条基础规则" });
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认
          </Button>
          <Button
            variant="filled"
            size="sm"
            onClick={() =>
              setEditModal({
                open: true,
                editUid: null,
                defaultInsertMode: selectedAnchor ? "beforeSelected" : "beforeMatch"
              })
            }
          >
            <Plus className="h-3.5 w-3.5" />
            添加规则
          </Button>
        </div>
      </div>

      {/* 顶部紧凑 KPI Bento 摘要行 */}
      <motion.div
        variants={BENTO_CONTAINER}
        initial={prefersReduced ? false : "hidden"}
        animate="show"
        className="grid grid-cols-1 md:grid-cols-3 gap-3.5"
      >
        <motion.div variants={BENTO_ITEM}>
          <KpiGlassCard
            title="规则总数"
            value={ui.ruleItems.length}
            pill={issueCount > 0 ? `${issueCount} 异常` : `${enabledCount} 启用`}
            pillTone={issueCount > 0 ? "warning" : "success"}
            tipTone={issueCount > 0 ? "danger" : "primary"}
            tip={
              issueCount > 0
                ? `重复 ${duplicateCount} · 遮蔽 ${shadowedCount} · 点击仅看异常`
                : `默认 ${sourceCounts.default} · 自定义 ${sourceCounts.custom} · 导入 ${sourceCounts.imported}`
            }
            icon={<Layers className="h-4 w-4" />}
            onClick={() => {
              if (issueCount > 0) {
                setOnlyIssues((v) => !v);
                setPage(1);
              } else {
                clearFilters();
              }
            }}
          />
        </motion.div>

        <motion.div variants={BENTO_ITEM}>
          <KpiGlassCard
            title="活跃规则集"
            value={providerNames.length}
            pill={`内置 ${builtinActiveCount}/${BUILTIN_RULE_PROVIDER_IDS.length} · 自定义 ${ui.customRuleProviders.length}`}
            pillTone={providerNames.length > 0 ? "primary" : "neutral"}
            tipTone="primary"
            tip={
              importedProviderBlocks.length > 0
                ? `含 ${importedProviderBlocks.length} 个订阅导入规则集 · 点击管理`
                : "点击管理内置 .mrs 与自定义规则集"
            }
            icon={<Database className="h-4 w-4" />}
            onClick={() => setProvidersOpen(true)}
          />
        </motion.div>

        <motion.div variants={BENTO_ITEM}>
          <KpiGlassCard
            title="规则源 CDN 加速"
            value={
              directGithubCount === 0
                ? builtinSourceMeta.label
                : ruleSourceBase === "github"
                  ? "GitHub 直连"
                  : "混合源站"
            }
            pill={directGithubCount === 0 ? "全速加速" : `${directGithubCount} 直连 GitHub`}
            pillTone={directGithubCount === 0 ? "success" : "warning"}
            tipTone={directGithubCount === 0 ? "primary" : "danger"}
            tip={
              directGithubCount === 0
                ? builtinSourceMeta.tip
                : "部分规则集直连 GitHub，点击核查或一键更换镜像"
            }
            icon={<Zap className="h-4 w-4" />}
            onClick={() => setProvidersOpen(true)}
          />
        </motion.div>
      </motion.div>

      {/* 单层轻液态玻璃筛选工具栏 */}
      <div className="glass-card rounded-[18px] px-3.5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative flex-1 min-w-52">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--mf-ink-muted)]" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="搜索规则类型 / 域名 / 目标组 / #行号…"
              className="h-8 pl-8.5 text-xs"
            />
          </div>

          <Button variant="tonal" size="sm" onClick={() => setProvidersOpen(true)}>
            <Database className="h-3.5 w-3.5" />
            规则集 ({providerNames.length})
          </Button>
          <Button variant="outlined" size="sm" onClick={() => setTemplatesOpen(true)}>
            <LayoutTemplate className="h-3.5 w-3.5" />
            分流模板
          </Button>
          <Button variant="outlined" size="sm" onClick={() => setImportOpen(true)}>
            <FileInput className="h-3.5 w-3.5" />
            导入订阅规则
          </Button>
          <Button
            variant={showTester ? "filled" : "tonal"}
            size="sm"
            onClick={() => setShowTester((v) => !v)}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            规则测试器
          </Button>

          <Button
            variant={onlyIssues ? "filled" : "outlined"}
            size="sm"
            onClick={() => {
              setOnlyIssues((v) => !v);
              setPage(1);
            }}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            仅看异常 ({issueCount})
          </Button>

          <Button
            variant={duplicateCount > 0 ? "tonal" : "outlined"}
            size="sm"
            disabled={duplicateCount === 0}
            onClick={dedupeRules}
          >
            <Sparkles className="h-3.5 w-3.5" />
            一键去重 ({duplicateCount})
          </Button>

          {shadowedCount > 0 && (
            <Button variant="outlined" size="sm" onClick={cleanShadowedRules}>
              清理被遮蔽 ({shadowedCount})
            </Button>
          )}

          {invalidCount > 0 && (
            <Button variant="danger" size="sm" onClick={cleanInvalidRules}>
              <Sparkles className="h-3.5 w-3.5" />
              清理无效 ({invalidCount})
            </Button>
          )}
        </div>

        {/* 来源、类型与目标快捷筛选 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-[10px] bg-[var(--mf-pill-subtle)] p-[3px]">
            {(
              [
                ["all", "全部", sourceCounts.all],
                ["default", "默认", sourceCounts.default],
                ["custom", "自定义", sourceCounts.custom],
                ["imported", "导入", sourceCounts.imported]
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setSourceFilter(key);
                  setPage(1);
                }}
                className={cn(
                  "rounded-[7px] px-2.5 py-1 text-xs cursor-pointer transition-colors",
                  sourceFilter === key
                    ? "glass-white-chip text-on-surface font-semibold"
                    : "text-on-surface-variant hover:text-on-surface"
                )}
              >
                {label} ({count})
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-36">
              <Select
                aria-label="按类型筛选规则"
                value={activeTypeFilter}
                onValueChange={(v) => {
                  setTypeFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: "ALL", label: "全部类型" },
                  ...ruleTypeOptions.map((t) => ({ value: t, label: t }))
                ]}
                className="h-8 min-h-8 text-xs"
              />
            </div>
            <div className="w-44">
              <Select
                aria-label="按目标筛选规则"
                value={activeTargetFilter}
                onValueChange={(v) => {
                  setTargetFilter(v);
                  setPage(1);
                }}
                options={[
                  { value: "ALL", label: "全部目标" },
                  ...targetOptions.map((t) => ({ value: t, label: t }))
                ]}
                className="h-8 min-h-8 text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 规则测试器 Bento 卡片 */}
      {showTester && (
        <BentoCard className="overflow-hidden" innerClassName="p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface shrink-0">
              <FlaskConical className="h-3.5 w-3.5 text-on-surface-variant" />
              <span>本地匹配测试</span>
            </div>
            <Input
              mono
              value={testerQuery}
              onChange={(e) => setTesterQuery(e.target.value)}
              placeholder="输入测试域名或 IPv4（如 api.openai.com 或 192.168.1.5）…"
              className="h-8 flex-1 min-w-56 text-xs"
            />
          </div>
          {testerQuery.trim() && testerResult.row && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[10px] border border-success/25 bg-success-container/45 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="live-dot h-2 w-2 rounded-full bg-success shrink-0" />
                <Badge variant="success">
                  第 {testerResult.row.index + 1} 行命中 → {testerResult.row.target}
                </Badge>
                <span className="text-on-surface font-medium">{testerResult.reason}</span>
              </div>
              <Button variant="tonal" size="sm" onClick={locateTesterHit}>
                定位此行
              </Button>
            </div>
          )}
          {testerQuery.trim() && !testerResult.row && (
            <div className="rounded-[10px] border border-warning/25 bg-warning-container/45 px-3 py-2 text-xs text-on-warning-container">
              未命中任何规则（请检查是否缺少 MATCH 兜底或规则格式）
            </div>
          )}
        </BentoCard>
      )}

      {/* 分页有序规则流水线单层玻璃卡片 */}
      <BentoCard className="overflow-hidden" innerClassName="overflow-hidden flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--mf-divider)] bg-[var(--mf-pill-subtle)]/50 px-4 py-2 text-xs text-on-surface-variant">
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                aria-label="全选本页规则"
                checked={allPageSelected}
                disabled={pageSelectableUids.length === 0}
                onChange={(e) => toggleSelectPage(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-primary cursor-pointer"
              />
              <span>全选本页</span>
            </label>
            <span>
              {visibleRows.length === 0
                ? "共 0 条匹配规则"
                : `第 ${pageStart + 1}–${Math.min(pageStart + pageSize, visibleRows.length)} 条 / 共 ${visibleRows.length} 条`}
              {visibleRows.length !== ui.ruleItems.length && `（总计 ${ui.ruleItems.length} 条）`}
            </span>
          </div>
          <span className="font-mono text-[11px] tabular-nums">
            第 {safePage} / {totalPages} 页
          </span>
        </div>

        <div ref={listParentRef} className="max-h-[480px] overflow-y-auto divide-y divide-[var(--mf-divider)]">
          {pageRows.length === 0 ? (
            <div className="py-12 text-center space-y-2.5">
              <div className="text-sm font-medium text-on-surface">当前筛选条件下无匹配规则</div>
              <p className="text-xs text-on-surface-variant">
                试试清空搜索关键词或重置来源 / 类型 / 目标 / 异常筛选。
              </p>
              <Button variant="tonal" size="sm" onClick={clearFilters}>
                清空筛选
              </Button>
            </div>
          ) : (
            pageRows.map((r) => (
              <div key={r.uid} data-rule-index={r.index} data-rule-uid={r.uid}>
                {renderRuleCard(r)}
              </div>
            ))
          )}
        </div>

        {/* 底部分页栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--mf-divider)] bg-[var(--mf-pill-subtle)]/50 px-4 py-2">
          <div className="w-32">
            <Select
              aria-label="每页显示条数"
              value={String(pageSize)}
              onValueChange={(v) => {
                setPageSize(Number(v));
                setPage(1);
                if (listParentRef.current) listParentRef.current.scrollTop = 0;
              }}
              options={PAGE_SIZE_OPTIONS.map((sz) => ({
                value: String(sz),
                label: `${sz} 条/页`
              }))}
              className="h-8 min-h-8 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="text"
              size="icon"
              aria-label="首页"
              disabled={safePage <= 1}
              onClick={() => goToPage(1)}
              className="h-8 w-8"
            >
              <ChevronsLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="text"
              size="icon"
              aria-label="上一页"
              disabled={safePage <= 1}
              onClick={() => goToPage(safePage - 1)}
              className="h-8 w-8"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>

            {pageTokens.map((tok) =>
              typeof tok === "number" ? (
                <button
                  key={tok}
                  type="button"
                  aria-label={`第 ${tok} 页`}
                  aria-current={tok === safePage ? "page" : undefined}
                  onClick={() => goToPage(tok)}
                  className={cn(
                    "min-w-8 h-8 rounded-full px-2 text-xs font-mono cursor-pointer transition-colors",
                    tok === safePage
                      ? "btn-liquid-primary font-semibold"
                      : "text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface"
                  )}
                >
                  {tok}
                </button>
              ) : (
                <span key={tok} className="px-1.5 text-xs text-on-surface-variant select-none">
                  …
                </span>
              )
            )}

            <Button
              variant="text"
              size="icon"
              aria-label="下一页"
              disabled={safePage >= totalPages}
              onClick={() => goToPage(safePage + 1)}
              className="h-8 w-8"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              variant="text"
              size="icon"
              aria-label="末页"
              disabled={safePage >= totalPages}
              onClick={() => goToPage(totalPages)}
              className="h-8 w-8"
            >
              <ChevronsRight className="h-4 w-4" />
            </Button>
          </div>

          <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5">
            <Input
              mono
              aria-label="跳转页码或行号"
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              placeholder="页码或 #行号"
              className="h-8 w-28 text-xs"
            />
            <Button type="submit" variant="tonal" size="sm" className="h-8">
              跳转
            </Button>
          </form>
        </div>
      </BentoCard>

      {/* 浮动批量操作底栏 */}
      {selectedRows.length > 0 && (
        <div className="glass-drawer-shell fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-wrap max-w-[95vw] items-center gap-2.5 rounded-[24px] sm:rounded-full px-5 py-2.5 shadow-2xl">
          <span className="text-xs font-semibold text-on-surface">
            已选中 {selectedRows.length} 条
          </span>
          <Button
            variant="tonal"
            size="sm"
            onClick={() =>
              setEditModal({ open: true, editUid: null, defaultInsertMode: "beforeSelected" })
            }
          >
            在前面添加规则
          </Button>
          <Button
            variant="tonal"
            size="sm"
            onClick={() =>
              setEditModal({ open: true, editUid: null, defaultInsertMode: "afterSelected" })
            }
          >
            在后面添加规则
          </Button>
          <div className="w-40">
            <Select
              value={effectiveBulkTarget}
              onValueChange={setBulkTarget}
              options={legalTargets.map((t) => ({ value: t, label: t }))}
            />
          </div>
          <Button variant="filled" size="sm" onClick={applyBulkRetarget}>
            批量改目标
          </Button>
          <Button variant="danger" size="sm" onClick={applyBulkDelete}>
            批量删除
          </Button>
          <Button variant="text" size="sm" onClick={() => setSelectedUids({})}>
            取消
          </Button>
        </div>
      )}

      <RuleEditDialog
        open={editModal.open}
        editUid={editModal.editUid}
        selectedAnchor={selectedAnchor}
        defaultInsertMode={editModal.defaultInsertMode}
        onSavedUid={(uid) => triggerHighlightUid(uid)}
        onOpenChange={(open) => setEditModal((prev) => ({ ...prev, open }))}
      />
      <RuleProvidersDrawer
        open={providersOpen}
        onOpenChange={setProvidersOpen}
        onOpenBatchImport={() => {
          setProvidersOpen(false);
          setBatchInitialText("");
          setBatchProvidersOpen(true);
        }}
      />
      <RuleProviderBatchImportDrawer
        open={batchProvidersOpen}
        initialText={batchInitialText}
        onOpenChange={(v) => {
          setBatchProvidersOpen(v);
          if (!v) setBatchInitialText("");
        }}
      />
      <RuleImportDrawer
        open={importOpen}
        onOpenChange={setImportOpen}
        onSwitchToBatchProviders={(raw) => {
          setImportOpen(false);
          setBatchInitialText(raw);
          setBatchProvidersOpen(true);
        }}
      />
      <RuleTemplatesDrawer
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        selectedAnchor={selectedAnchor}
      />
      <RuleAdvancedDialog open={advancedOpen} onOpenChange={setAdvancedOpen} />
    </div>
  );
};
