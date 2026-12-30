import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import {
  buildRegexPattern,
  defaultCharsetSpec,
  loadRegexRecent,
  REGEX_TEMPLATES,
  regexToJs,
  saveRegexRecent,
  splitKeywordLines,
  type RegexBlock,
  type RegexBuildInput,
  type RegexPos,
  type RegexQuant,
  type RegexRecentEntry
} from "../../store/regexUtils";
import { copyToClipboard } from "../../store/formatters";
import { Sheet } from "../../components/ui/Sheet";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";

export const RegexWorkbenchSheet: React.FC = () => {
  const {
    ui,
    fetchedSubs,
    liveNodePool,
    regexRequest,
    closeRegex,
    updateUi,
    updateProvider,
    updateCustomGroup,
    pushToast
  } = useForge();

  const [state, setState] = useState<RegexBuildInput>({
    mode: "keyword",
    keywords: "",
    blocks: [],
    caseInsensitive: true,
    pos: "contains",
    anchorStart: false,
    anchorEnd: false,
    append: false,
    base: ""
  });
  const [testSource, setTestSource] = useState<string>("manual");
  const [testFilter, setTestFilter] = useState<"all" | "hit" | "miss">("all");
  const [manualText, setManualText] = useState("");
  const [recent, setRecent] = useState<RegexRecentEntry[]>([]);

  const ownRawNodes = useMemo(() => {
    if (!regexRequest || regexRequest.kind !== "provider" || regexRequest.index == null) return [];
    const prov = ui.providers[regexRequest.index];
    const pid = prov?.id.trim();
    const cache = pid ? fetchedSubs[pid] : null;
    if (!cache || !cache.ok || !Array.isArray(cache.nodes)) return [];
    return cache.nodes
      .map((n) => ({
        name: String(n?.name || "").trim(),
        providerId: pid || "",
        providerName: prov?.name.trim() || pid || ""
      }))
      .filter((n) => n.name !== "");
  }, [fetchedSubs, regexRequest, ui.providers]);

  const groupProviders = useMemo(() => {
    if (!regexRequest || regexRequest.kind !== "customGroup" || regexRequest.index == null) return [];
    return ui.customGroups[regexRequest.index]?.providers || [];
  }, [regexRequest, ui.customGroups]);

  const hasFetchedSub = useMemo(
    () =>
      ui.providers.some((p) => {
        const pid = p.id.trim();
        const c = pid ? fetchedSubs[pid] : null;
        return !!(c && c.ok && c.nodes.length > 0);
      }),
    [fetchedSubs, ui.providers]
  );

  // Initialize state cleanly whenever modal opens
  useEffect(() => {
    if (!regexRequest) return;
    setState({
      mode: "keyword",
      keywords: "",
      blocks: [],
      caseInsensitive: true,
      pos: "contains",
      anchorStart: false,
      anchorEnd: false,
      append: false,
      base: regexRequest.appendAvailable
        ? regexRequest.value.trim() || regexRequest.defaultBase || ""
        : ""
    });
    setRecent(loadRegexRecent());

    if (ownRawNodes.length > 0) {
      setTestSource("provider-raw");
      setTestFilter(ownRawNodes.length > 30 ? "hit" : "all");
    } else if (hasFetchedSub && liveNodePool.length > 0) {
      const nextSrc =
        regexRequest.kind === "customGroup" && groupProviders.length > 0 ? "group" : "all";
      setTestSource(nextSrc);
      const activeCnt =
        nextSrc === "group"
          ? liveNodePool.filter((n) => groupProviders.includes(n.providerId)).length
          : liveNodePool.length;
      setTestFilter(activeCnt > 30 ? "hit" : "all");
    } else {
      setTestSource("manual");
      setTestFilter("all");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regexRequest]);

  const sourceOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    if (ownRawNodes.length > 0 && regexRequest?.kind === "provider") {
      const pid = ui.providers[regexRequest.index ?? -1]?.id.trim() || "当前机场";
      opts.push({
        value: "provider-raw",
        label: `${pid} 原始订阅（${ownRawNodes.length} 个未排除节点）`
      });
    }
    if (groupProviders.length > 0 && liveNodePool.length > 0) {
      const cnt = liveNodePool.filter((n) => groupProviders.includes(n.providerId)).length;
      opts.push({ value: "group", label: `当前分组绑定机场（${cnt} 个节点）` });
    }
    if (liveNodePool.length > 0) {
      opts.push({ value: "all", label: `全部实时节点池（${liveNodePool.length} 个）` });
      const seen = new Map<string, { label: string; count: number }>();
      for (const n of liveNodePool) {
        const cur = seen.get(n.providerId);
        if (cur) cur.count++;
        else seen.set(n.providerId, { label: n.providerName || n.providerId, count: 1 });
      }
      for (const [pid, meta] of seen.entries()) {
        opts.push({ value: `provider:${pid}`, label: `仅 ${meta.label}（${meta.count} 个）` });
      }
    }
    opts.push({ value: "manual", label: "手动粘贴节点名" });
    return opts;
  }, [groupProviders, liveNodePool, ownRawNodes.length, regexRequest, ui.providers]);

  const activePool = useMemo(() => {
    if (testSource === "manual") {
      return splitKeywordLines(manualText).map((name) => ({
        name,
        providerId: "",
        providerName: ""
      }));
    }
    if (testSource === "provider-raw") return ownRawNodes;
    if (testSource === "group") {
      return groupProviders.length
        ? liveNodePool.filter((n) => groupProviders.includes(n.providerId))
        : liveNodePool;
    }
    if (testSource.startsWith("provider:")) {
      const pid = testSource.slice(9);
      return liveNodePool.filter((n) => n.providerId === pid);
    }
    return liveNodePool;
  }, [groupProviders, liveNodePool, manualText, ownRawNodes, testSource]);

  const built = useMemo(() => buildRegexPattern(state), [state]);
  const jsCompile = useMemo(
    () => (built.pattern && !built.error ? regexToJs(built.pattern) : { re: null, error: "" }),
    [built.error, built.pattern]
  );

  const testEval = useMemo(() => {
    if (!built.pattern || built.error || jsCompile.error || !jsCompile.re) {
      return {
        hits: 0,
        misses: 0,
        total: activePool.length,
        rows: [] as Array<{ name: string; providerId: string; hit: boolean }>
      };
    }
    let hits = 0;
    const rows = activePool.map((item) => {
      let hit = false;
      try {
        hit = jsCompile.re!.test(item.name);
      } catch {
        hit = false;
      }
      if (hit) hits++;
      return { name: item.name, providerId: item.providerId, hit };
    });
    return { hits, misses: rows.length - hits, total: rows.length, rows };
  }, [activePool, built.error, built.pattern, jsCompile]);

  const visibleRows = useMemo(() => {
    if (testFilter === "hit") return testEval.rows.filter((r) => r.hit).slice(0, 200);
    if (testFilter === "miss") return testEval.rows.filter((r) => !r.hit).slice(0, 200);
    return testEval.rows.slice(0, 200);
  }, [testEval.rows, testFilter]);

  const canApply = Boolean(
    built.pattern && !built.error && !jsCompile.error && built.re2.length === 0
  );

  const handleApply = () => {
    if (!regexRequest || !canApply) return;
    if (regexRequest.kind === "customGroup" && regexRequest.index != null) {
      const field = regexRequest.field === "excludeFilter" ? "excludeFilter" : "filter";
      updateCustomGroup(regexRequest.index, { [field]: built.pattern });
    } else if (regexRequest.kind === "provider" && regexRequest.index != null) {
      updateProvider(regexRequest.index, { excludeFilter: built.pattern });
    } else if (regexRequest.kind === "region" && regexRequest.code) {
      const code = regexRequest.code;
      updateUi((prev) => ({
        ...prev,
        regions: {
          ...prev.regions,
          [code]: {
            ...prev.regions[code],
            regex: built.pattern,
            override: true
          }
        }
      }));
    }
    setRecent(saveRegexRecent(built.pattern, regexRequest.label, state));
    pushToast({ level: "ok", title: `已将生成的正则写入「${regexRequest.label}」` });
    closeRegex();
  };

  const handleModeChange = (nextMode: "keyword" | "mixed") => {
    setState((prev) => {
      if (nextMode === "mixed" && prev.blocks.length === 0 && prev.keywords.trim()) {
        return {
          ...prev,
          mode: "mixed",
          blocks: [{ type: "keyword", keywords: prev.keywords }]
        };
      }
      return { ...prev, mode: nextMode };
    });
  };

  const applyPos = (pos: RegexPos) => {
    setState((prev) => ({
      ...prev,
      pos,
      anchorStart: pos === "prefix" || pos === "exact",
      anchorEnd: pos === "suffix" || pos === "exact"
    }));
  };

  const addBlock = (type: RegexBlock["type"]) => {
    setState((prev) => ({
      ...prev,
      blocks: [
        ...prev.blocks,
        type === "keyword"
          ? { type: "keyword", keywords: "" }
          : type === "charset"
            ? {
                type: "charset",
                charset: defaultCharsetSpec(),
                quant: "plus",
                count: "1",
                min: "1",
                max: ""
              }
            : { type: "raw", raw: "" }
      ]
    }));
  };

  const updateBlock = (i: number, patch: Partial<RegexBlock>) => {
    setState((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b, idx) => (idx === i ? { ...b, ...patch } : b))
    }));
  };

  const moveBlock = (i: number, dir: -1 | 1) => {
    setState((prev) => {
      const to = i + dir;
      if (to < 0 || to >= prev.blocks.length) return prev;
      const blocks = [...prev.blocks];
      const [item] = blocks.splice(i, 1);
      blocks.splice(to, 0, item);
      return { ...prev, blocks };
    });
  };

  const removeBlock = (i: number) => {
    setState((prev) => ({ ...prev, blocks: prev.blocks.filter((_, idx) => idx !== i) }));
  };

  return (
    <Sheet
      open={Boolean(regexRequest)}
      onOpenChange={(open) => {
        if (!open) closeRegex();
      }}
      title={`✨ 正则助手 · ${regexRequest?.label || ""}`}
      subtitle="可视化拼接 Go RE2 正则，并在真实节点池即时预览命中与过滤结果。"
      width="xl"
      footer={
        <>
          <Button
            variant="outlined"
            size="sm"
            disabled={!built.pattern}
            onClick={async () => {
              if (!built.pattern) return;
              const ok = await copyToClipboard(built.pattern);
              pushToast({ level: ok ? "ok" : "error", title: ok ? "已复制生成的正则" : "复制失败" });
            }}
            className="rounded-[9px]"
          >
            <Copy className="h-3.5 w-3.5" />
            复制结果
          </Button>
          <Button variant="outlined" onClick={closeRegex} className="rounded-[9px]">
            取消
          </Button>
          <Button variant="filled" disabled={!canApply} onClick={handleApply} className="rounded-[9px]">
            <Sparkles className="h-4 w-4" />
            应用到字段
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 左栏：构建器 */}
        <div className="glass-surface-subtle rounded-[14px] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <SegmentedTabs
              layoutId="regex-mode-tabs"
              value={state.mode}
              onChange={handleModeChange}
              items={[
                { value: "keyword", label: "关键词模式" },
                { value: "mixed", label: "组合拼接模式" }
              ]}
            />
            <Button
              variant="text"
              size="sm"
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  keywords: "",
                  blocks: [],
                  caseInsensitive: true,
                  pos: "contains",
                  anchorStart: false,
                  anchorEnd: false,
                  append: false
                }))
              }
              className="rounded-[8px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置
            </Button>
          </div>

          {state.mode === "keyword" ? (
            <div className="space-y-3.5">
              <div>
                <div className="text-xs font-medium text-[var(--mf-ink-secondary)] mb-1.5">
                  常用关键词模板
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {REGEX_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setState((prev) => ({ ...prev, keywords: tpl.keywords }))}
                      className="rounded-full bg-[var(--mf-card-bg)] border border-[var(--mf-divider)] px-2.5 py-1 text-xs text-on-surface hover:bg-[var(--mf-nav-active-bg)] cursor-pointer transition-colors"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-on-surface mb-1.5">
                  关键词列表（每行一个，自动转义特殊字符）
                </label>
                <Textarea
                  mono
                  rows={5}
                  value={state.keywords}
                  onChange={(e) => setState((prev) => ({ ...prev, keywords: e.target.value }))}
                  placeholder={"香港\nHK\n🇭🇰"}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-[12px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-3">
                <div>
                  <div className="text-[11px] font-medium text-[var(--mf-ink-secondary)] mb-1">
                    匹配位置
                  </div>
                  <Select
                    value={state.pos}
                    disabled={state.append}
                    onValueChange={(v) => applyPos(v as RegexPos)}
                    options={[
                      { value: "contains", label: "包含即可" },
                      { value: "prefix", label: "开头匹配 (^)" },
                      { value: "suffix", label: "结尾匹配 ($)" },
                      { value: "exact", label: "完全匹配 (^...$)" }
                    ]}
                  />
                </div>
                <div className="flex flex-col justify-between gap-2 text-on-surface">
                  <label className="flex items-center justify-between text-xs cursor-pointer">
                    <span>忽略大小写 (?i)</span>
                    <Switch
                      checked={state.caseInsensitive}
                      onCheckedChange={(v) => setState((prev) => ({ ...prev, caseInsensitive: v }))}
                    />
                  </label>
                  {regexRequest?.appendAvailable && (
                    <label className="flex items-center justify-between text-xs cursor-pointer">
                      <span>追加到现有地区正则</span>
                      <Switch
                        checked={state.append}
                        onCheckedChange={(v) => setState((prev) => ({ ...prev, append: v }))}
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => addBlock("keyword")}
                  className="rounded-[8px]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  关键词块
                </Button>
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => addBlock("charset")}
                  className="rounded-[8px]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  字符集块
                </Button>
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => addBlock("raw")}
                  className="rounded-[8px]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  原样正则块
                </Button>
              </div>

              {state.blocks.length === 0 ? (
                <div className="rounded-[12px] border border-dashed border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-6 text-center text-xs text-[var(--mf-ink-muted)]">
                  点击上方按钮按顺序添加片段（关键词 / 字符集 / 原样正则）。
                </div>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {state.blocks.map((block, idx) => (
                    <div
                      key={idx}
                      className="rounded-[12px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="primary">
                          #{idx + 1} ·{" "}
                          {block.type === "keyword"
                            ? "关键词"
                            : block.type === "charset"
                              ? "字符集"
                              : "原样"}
                        </Badge>
                        <div className="flex items-center gap-0.5">
                          <Button
                            variant="text"
                            size="icon"
                            disabled={idx === 0}
                            onClick={() => moveBlock(idx, -1)}
                            className="h-7 w-7"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="text"
                            size="icon"
                            disabled={idx === state.blocks.length - 1}
                            onClick={() => moveBlock(idx, 1)}
                            className="h-7 w-7"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="text"
                            size="icon"
                            onClick={() => removeBlock(idx)}
                            className="h-7 w-7 text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                      {block.type === "keyword" && (
                        <Textarea
                          mono
                          rows={2}
                          value={block.keywords || ""}
                          onChange={(e) => updateBlock(idx, { keywords: e.target.value })}
                          placeholder="每行一个关键词"
                        />
                      )}
                      {block.type === "raw" && (
                        <Input
                          mono
                          value={block.raw || ""}
                          onChange={(e) => updateBlock(idx, { raw: e.target.value })}
                          placeholder="如 (?:-| )\\d+"
                        />
                      )}
                      {block.type === "charset" && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                ["lower", "a-z"],
                                ["upper", "A-Z"],
                                ["digit", "0-9"],
                                ["cjk", "中文"],
                                ["space", "空白"],
                                ["hyphen", "-"],
                                ["underscore", "_"],
                                ["any", "任意 ."]
                              ] as const
                            ).map(([k, lbl]) => {
                              const cs = block.charset || defaultCharsetSpec();
                              const on = cs[k];
                              return (
                                <button
                                  key={k}
                                  type="button"
                                  onClick={() =>
                                    updateBlock(idx, {
                                      charset: { ...cs, [k]: !on }
                                    })
                                  }
                                  className={cn(
                                    "rounded-full px-2 py-0.5 text-[11px] font-medium cursor-pointer border transition-colors",
                                    on
                                      ? "btn-liquid-primary border-transparent"
                                      : "bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-secondary)] border-[var(--mf-divider)]"
                                  )}
                                >
                                  {lbl}
                                </button>
                              );
                            })}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <Select
                              value={block.quant || "plus"}
                              onValueChange={(v) => updateBlock(idx, { quant: v as RegexQuant })}
                              options={[
                                { value: "one", label: "恰好 1 次" },
                                { value: "plus", label: "至少 1 次 (+)" },
                                { value: "star", label: "0 或多次 (*)" },
                                { value: "optional", label: "至多 1 次 (?)" },
                                { value: "exactN", label: "精确 N 次" },
                                { value: "range", label: "范围 {min,max}" }
                              ]}
                            />
                            <Input
                              mono
                              value={block.charset?.custom || ""}
                              onChange={(e) =>
                                updateBlock(idx, {
                                  charset: {
                                    ...(block.charset || defaultCharsetSpec()),
                                    custom: e.target.value
                                  }
                                })
                              }
                              placeholder="自定义字符如 .|"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3.5 py-2.5 text-xs text-on-surface">
                <span>忽略大小写 (?i)</span>
                <Switch
                  checked={state.caseInsensitive}
                  onCheckedChange={(v) => setState((prev) => ({ ...prev, caseInsensitive: v }))}
                />
              </div>
            </div>
          )}

          {/* 最近使用 */}
          {recent.length > 0 && (
            <div className="pt-2.5 border-t border-[var(--mf-divider)]">
              <div className="text-[11px] font-medium text-[var(--mf-ink-secondary)] mb-1.5">
                最近应用记录
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recent.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() =>
                      setState((prev) => ({
                        ...prev,
                        mode: r.state.mode || "keyword",
                        keywords: r.state.keywords || "",
                        blocks: r.state.blocks || [],
                        caseInsensitive: r.state.caseInsensitive ?? true,
                        pos: r.state.pos || "contains",
                        anchorStart: !!r.state.anchorStart,
                        anchorEnd: !!r.state.anchorEnd,
                        append: false
                      }))
                    }
                    className="max-w-full truncate rounded-full bg-[var(--mf-card-bg)] border border-[var(--mf-divider)] px-2.5 py-1 font-mono text-[11px] text-[var(--mf-ink-secondary)] hover:text-on-surface hover:bg-[var(--mf-nav-active-bg)] cursor-pointer transition-colors"
                    title={r.output}
                  >
                    {r.targetLabel}: {r.output.slice(0, 32)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 右栏：生成结果 & 真实节点测试 */}
        <div className="glass-surface-subtle rounded-[14px] p-4 space-y-3">
          <div>
            <div className="text-xs font-semibold text-on-surface mb-1.5">生成结果（Go RE2）</div>
            <Textarea
              mono
              readOnly
              rows={2}
              value={built.pattern}
              placeholder="生成的正则将显示在这里…"
            />
            {(built.error || jsCompile.error || built.re2.length > 0) && (
              <div className="mt-1.5 tip-strip-danger flex items-stretch gap-2 rounded-r-lg px-3 py-2 text-xs text-on-error-container">
                <span className="w-[2px] shrink-0 rounded-full bg-error" />
                <span>
                  {built.error ||
                    jsCompile.error ||
                    `mihomo 使用 Go RE2，不支持该语法：${built.re2.join("、")}，已禁止应用。`}
                </span>
              </div>
            )}
          </div>

          {/* 节点源切换 & 命中过滤 */}
          <div className="space-y-2.5 rounded-[12px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-3">
            <Select
              aria-label="测试节点来源"
              value={testSource}
              onValueChange={setTestSource}
              options={sourceOptions}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: `全部 ${testEval.total}` },
                  { id: "hit", label: `只看命中 ${testEval.hits}` },
                  { id: "miss", label: `未命中 ${testEval.misses}` }
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setTestFilter(pill.id)}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition-colors border",
                    testFilter === pill.id
                      ? "btn-liquid-primary border-transparent"
                      : "bg-[var(--mf-pill-subtle)] border-[var(--mf-divider)] text-[var(--mf-ink-secondary)] hover:text-on-surface"
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {testSource === "manual" && (
            <Textarea
              mono
              rows={3}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder={"每行一个测试节点名：\n🇭🇰 香港 01\n🇯🇵 日本 02"}
            />
          )}

          <div className="text-xs text-[var(--mf-ink-secondary)]">
            {built.pattern && !built.error && !jsCompile.error
              ? activePool.length > 0
                ? `命中 ${testEval.hits} / ${testEval.total}${testSource === "manual" ? " 行" : " 个真实节点"}（JS 近似预览，以 mihomo Go RE2 为准）`
                : "所选测试来源当前为空（可切手动粘贴，或在「概览与订阅」拉取订阅）"
              : "输入关键词后将在此实时显示节点命中情况。"}
          </div>

          <ul className="max-h-64 overflow-y-auto rounded-[12px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] divide-y divide-[var(--mf-divider)]">
            {visibleRows.map((row, idx) => (
              <li
                key={`${row.providerId}-${row.name}-${idx}`}
                className={cn(
                  "flex items-center justify-between gap-2 px-3 py-1.5 text-xs transition-colors",
                  row.hit
                    ? "text-on-surface font-medium bg-success-container/50"
                    : "text-[var(--mf-ink-muted)]"
                )}
              >
                <span className="truncate font-mono">
                  {row.hit ? "✓ " : "✗ "}
                  {row.name}
                </span>
                {row.providerId && (
                  <span className="shrink-0 text-[10px] text-[var(--mf-ink-muted)] font-mono">
                    [{row.providerId}]
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Sheet>
  );
};
