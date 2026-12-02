import React, { useMemo, useState } from "react";
import {
  ENTRY_GROUP_LABEL,
  mapImportedRules,
  parseImportedRules,
  suggestImportedTargetMap,
  type ImportedTargetSuggestion
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import { collectRuleTargets } from "../../store/formatters";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Textarea } from "../../components/ui/Textarea";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { Badge, type BadgeVariant } from "../../components/ui/Badge";
import { allRuleProviderNames, ensureMatchLast } from "./ruleHelpers";

interface RuleImportDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSwitchToBatchProviders?: (rawText: string) => void;
}

function suggestionBadgeVariant(suggestion: ImportedTargetSuggestion | undefined): BadgeVariant {
  if (!suggestion) return "warning";
  if (suggestion.reason === "fallback") return "warning";
  if (suggestion.reason === "content") return "primary";
  if (
    suggestion.reason === "exact" ||
    suggestion.reason === "normalized" ||
    suggestion.reason === "custom" ||
    suggestion.reason === "region"
  ) {
    return "success";
  }
  return "default";
}

export const RuleImportDrawer: React.FC<RuleImportDrawerProps> = ({
  open,
  onOpenChange,
  onSwitchToBatchProviders
}) => {
  const { ui, updateUi, pushToast } = useForge();
  const [text, setText] = useState("");
  const [replaceAll, setReplaceAll] = useState(false);
  const [keepMissingRuleSets, setKeepMissingRuleSets] = useState(false);
  const [insertMode, setInsertMode] = useState<"beforeMatch" | "top">("beforeMatch");
  const [mapping, setMapping] = useState<Record<string, string>>({});

  const legalTargets = useMemo(() => collectRuleTargets(ui), [ui]);
  const availableProviderNames = useMemo(() => allRuleProviderNames(ui), [ui]);
  const parsed = useMemo(() => parseImportedRules(text), [text]);
  const autoSuggestions = useMemo(
    () => suggestImportedTargetMap(parsed, legalTargets),
    [legalTargets, parsed]
  );
  const looksLikeSubconverterRulesets = useMemo(
    () => parsed.rules.length === 0 && /^\s*ruleset\s*=/im.test(text),
    [parsed.rules.length, text]
  );

  const effectiveMapping = useMemo(() => {
    const out: Record<string, string> = {};
    for (const t of parsed.targets) {
      const manual = mapping[t];
      if (manual && legalTargets.includes(manual)) out[t] = manual;
      else out[t] = autoSuggestions[t]?.target || legalTargets[0] || ENTRY_GROUP_LABEL;
    }
    return out;
  }, [autoSuggestions, legalTargets, mapping, parsed.targets]);

  const sortedTargets = useMemo(() => {
    return [...parsed.targets].sort((a, b) => {
      const aFb = autoSuggestions[a]?.reason === "fallback" ? 0 : 1;
      const bFb = autoSuggestions[b]?.reason === "fallback" ? 0 : 1;
      if (aFb !== bFb) return aFb - bFb;
      return (parsed.targetCounts[b] || 0) - (parsed.targetCounts[a] || 0);
    });
  }, [autoSuggestions, parsed.targetCounts, parsed.targets]);

  const hasManualOverride = parsed.targets.some((t) =>
    Boolean(mapping[t] && legalTargets.includes(mapping[t]))
  );
  const fallbackCount = parsed.targets.filter((t) => {
    if (mapping[t] && legalTargets.includes(mapping[t])) return false;
    return autoSuggestions[t]?.reason === "fallback";
  }).length;
  const matchedCount = Math.max(0, parsed.targets.length - fallbackCount);

  const previewMapped = useMemo(
    () =>
      mapImportedRules(parsed, effectiveMapping, {
        extraTargets: legalTargets,
        existingRuleProviders: availableProviderNames,
        keepMissingRuleSets
      }),
    [availableProviderNames, effectiveMapping, keepMissingRuleSets, legalTargets, parsed]
  );
  const droppedCount = Math.max(0, parsed.rules.length - previewMapped.rules.length);
  const canApply = previewMapped.rules.length > 0 || Boolean(previewMapped.ruleProviders.trim());

  const handleTextChange = (next: string) => {
    setText(next);
    if (!next.trim()) {
      setMapping({});
      setKeepMissingRuleSets(false);
    }
  };

  const handleApply = () => {
    const mapped = previewMapped;
    if (mapped.rules.length === 0 && !mapped.ruleProviders.trim()) {
      pushToast({
        level: "error",
        title: "没有可导入的有效规则（引用的 rule-providers 尚未定义或仅含 MATCH）"
      });
      return;
    }
    updateUi((prev) => {
      const mergedProviders = [prev.ruleProviders.trim(), mapped.ruleProviders.trim()]
        .filter(Boolean)
        .join("\n");
      const baseItems = replaceAll ? [] : [...prev.ruleItems];
      const normals = baseItems.filter((it) => it.raw !== "MATCH,🚀 节点选择" && !/^MATCH,|^FINAL,/.test(it.raw));
      const matchRow = baseItems.find((it) => /^MATCH,|^FINAL,/.test(it.raw));
      const newItems = mapped.rules.map((raw) => ({ raw, source: "imported" as const }));
      const combined =
        insertMode === "top"
          ? [...newItems, ...normals, ...(matchRow ? [matchRow] : [])]
          : [...normals, ...newItems, ...(matchRow ? [matchRow] : [])];
      return {
        ...prev,
        ruleProviders: replaceAll ? mapped.ruleProviders : mergedProviders,
        ruleItems: ensureMatchLast(combined)
      };
    });
    pushToast({ level: "ok", title: `已导入 ${mapped.rules.length} 条订阅规则` });
    setText("");
    setMapping({});
    setKeepMissingRuleSets(false);
    onOpenChange(false);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="从整份订阅 YAML 导入规则"
      subtitle="粘贴机场或他人的完整订阅 YAML / JSON，自动提取 rules 与 rule-providers（重命名为 imp_*），并将目标智能映射到你的当前分组。"
      width="lg"
      footer={
        <>
          <Button variant="outlined" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="filled" disabled={!canApply} onClick={handleApply}>
            导入 {previewMapped.rules.length} 条规则
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Textarea
          mono
          rows={7}
          value={text}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder={"粘贴包含 rules: 与 rule-providers: 的 Clash YAML / JSON 文本…"}
        />

        <div className="glass-surface-subtle flex flex-wrap items-center justify-between gap-3 rounded-[12px] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={previewMapped.rules.length > 0 ? "success" : parsed.rules.length > 0 ? "warning" : "default"}>
              可导入 {previewMapped.rules.length} 条
            </Badge>
            {droppedCount > 0 && (
              <Badge variant="outline">
                原 {parsed.rules.length} 条 / 跳过 {droppedCount} 条
              </Badge>
            )}
            <Badge variant="default" className="font-mono">
              rule-providers {parsed.ruleProviders.length} 个
            </Badge>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <div className="w-44">
              <Select
                disabled={replaceAll}
                value={insertMode}
                onValueChange={(v) => setInsertMode(v as "beforeMatch" | "top")}
                options={[
                  { value: "beforeMatch", label: "追加到 MATCH 前" },
                  { value: "top", label: "插入规则列表最前" }
                ]}
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <span>替换现有规则</span>
              <Switch checked={replaceAll} onCheckedChange={setReplaceAll} />
            </label>
          </div>
        </div>

        {previewMapped.missingRuleProviders.length > 0 && (
          <div className="space-y-2.5 rounded-[12px] bg-warning-container/60 px-3.5 py-2.5 text-xs text-on-warning-container border border-warning/25">
            <div>
              有 {previewMapped.missingRuleProviders.length} 个 <code>RULE-SET</code> 引用的规则集在当前工程中尚未定义
              {!keepMissingRuleSets ? "（对应规则将被跳过）" : "（已勾选保留，请在导入后补充规则集）"}：
              <span className="ml-1 font-mono">
                {previewMapped.missingRuleProviders.slice(0, 8).join("、")}
                {previewMapped.missingRuleProviders.length > 8
                  ? ` 等共 ${previewMapped.missingRuleProviders.length} 个`
                  : ""}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <Switch checked={keepMissingRuleSets} onCheckedChange={setKeepMissingRuleSets} />
                <span>保留未定义 RULE-SET（导入后补建）</span>
              </label>
              {onSwitchToBatchProviders && (
                <Button
                  variant="tonal"
                  size="sm"
                  onClick={() => onSwitchToBatchProviders("")}
                >
                  前往批量导入规则集
                </Button>
              )}
            </div>
          </div>
        )}

        {looksLikeSubconverterRulesets && onSwitchToBatchProviders && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-warning-container/60 px-3.5 py-2.5 text-xs text-on-warning-container border border-warning/25">
            <span>
              检测到 Subconverter <code>ruleset=</code> 格式规则集（非完整订阅 <code>rules:</code> 列表）。
            </span>
            <Button
              variant="tonal"
              size="sm"
              onClick={() => {
                const raw = text;
                setText("");
                setMapping({});
                onSwitchToBatchProviders(raw);
              }}
            >
              切换到批量导入规则集
            </Button>
          </div>
        )}

        {parsed.targets.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-on-surface">
                  原策略目标组映射（共 {parsed.targets.length} 项）
                </span>
                <Badge variant="success">智能匹配 {matchedCount}</Badge>
                {fallbackCount > 0 && (
                  <Badge variant="warning">待确认兜底 {fallbackCount}</Badge>
                )}
              </div>
              {hasManualOverride && (
                <Button variant="text" size="sm" onClick={() => setMapping({})}>
                  重置自动匹配
                </Button>
              )}
            </div>
            <div className="max-h-60 overflow-y-auto rounded-[12px] border border-[var(--mf-divider)] divide-y divide-[var(--mf-divider)]">
              {sortedTargets.map((orig) => {
                const isManual = Boolean(mapping[orig] && legalTargets.includes(mapping[orig]));
                const suggestion = autoSuggestions[orig];
                const ruleCount = parsed.targetCounts[orig] || 0;
                return (
                  <div
                    key={orig}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[var(--mf-nav-hover-bg)] transition-colors"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="truncate font-mono text-on-surface" title={orig}>
                        {orig}
                      </span>
                      <span className="shrink-0 text-[11px] font-mono text-[var(--mf-ink-muted)] tabular-nums">
                        {ruleCount} 条
                      </span>
                      <Badge variant={isManual ? "primary" : suggestionBadgeVariant(suggestion)}>
                        {isManual ? "手动指定" : suggestion?.detail || "默认兜底"}
                      </Badge>
                    </div>
                    <div className="w-44 shrink-0">
                      <Select
                        aria-label={`映射目标 ${orig}`}
                        value={effectiveMapping[orig] || legalTargets[0]}
                        onValueChange={(v) => setMapping((prev) => ({ ...prev, [orig]: v }))}
                        options={legalTargets.map((t) => ({ value: t, label: t }))}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
};
