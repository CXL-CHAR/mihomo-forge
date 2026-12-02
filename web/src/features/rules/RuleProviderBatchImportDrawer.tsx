import React, { useEffect, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  BUILTIN_RULE_PROVIDER_IDS,
  parseBatchRuleProviders,
  parseImportedRuleProviderBlocks,
  RULE_SET_BEHAVIORS,
  RULE_SET_FORMATS,
  suggestImportedTarget,
  type ImportedTargetSuggestion,
  type ParsedBatchRuleProvider
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import { collectRuleTargets } from "../../store/formatters";
import type { UiCustomRuleProvider, UiRuleItem } from "../../store/types";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Badge, type BadgeVariant } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { ensureMatchLast } from "./ruleHelpers";

interface RuleProviderBatchImportDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialText?: string;
}

interface RowOverride {
  checked?: boolean;
  name?: string;
  behavior?: UiCustomRuleProvider["behavior"];
  format?: UiCustomRuleProvider["format"];
  target?: string;
}

const FORMAT_LABELS: Record<string, string> = {
  subconverter: "Subconverter INI",
  yaml: "YAML 片段",
  url: "URL 列表",
  mixed: "混合格式",
  empty: "未识别"
};

function suggestionBadgeVariant(suggestion: ImportedTargetSuggestion): BadgeVariant {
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

export const RuleProviderBatchImportDrawer: React.FC<RuleProviderBatchImportDrawerProps> = ({
  open,
  onOpenChange,
  initialText
}) => {
  const { ui, updateUi, pushToast } = useForge();
  const [text, setText] = useState("");
  const [alsoGenerateRules, setAlsoGenerateRules] = useState(true);
  const [insertMode, setInsertMode] = useState<"beforeMatch" | "top">("beforeMatch");
  const [edits, setEdits] = useState<Record<number, RowOverride>>({});

  useEffect(() => {
    if (open && initialText) {
      setText(initialText);
      setEdits({});
    }
  }, [initialText, open]);

  const legalTargets = useMemo(() => collectRuleTargets(ui), [ui]);
  const importedBlocks = useMemo(
    () => parseImportedRuleProviderBlocks(ui.ruleProviders),
    [ui.ruleProviders]
  );

  const existingNames = useMemo(
    () => [
      ...ui.customRuleProviders.map((rp) => rp.name),
      ...importedBlocks.map((b) => b.name)
    ],
    [importedBlocks, ui.customRuleProviders]
  );

  const existingUrls = useMemo(() => {
    const map: Record<string, string> = {};
    for (const rp of ui.customRuleProviders) {
      if (rp.url) map[rp.url.trim()] = rp.name;
    }
    for (const b of importedBlocks) {
      if (b.url) map[b.url.trim()] = b.name;
    }
    return map;
  }, [importedBlocks, ui.customRuleProviders]);

  const parsed = useMemo(
    () => parseBatchRuleProviders(text, { existingNames, existingUrls }),
    [existingNames, existingUrls, text]
  );

  const rows = useMemo(() => {
    return parsed.providers.map((item: ParsedBatchRuleProvider, idx: number) => {
      const ov = edits[idx] || {};
      const suggestion = suggestImportedTarget(item.rawTarget || item.name, legalTargets);
      const checked = ov.checked !== undefined ? ov.checked : !item.duplicateUrl;
      const name = ov.name !== undefined ? ov.name : item.name;
      const behavior = ov.behavior !== undefined ? ov.behavior : item.behavior;
      const format = ov.format !== undefined ? ov.format : item.format;
      const isTargetManual = Boolean(ov.target && legalTargets.includes(ov.target));
      const target = isTargetManual && ov.target ? ov.target : suggestion.target;
      return {
        idx,
        item,
        checked,
        name,
        behavior,
        format,
        target,
        isTargetManual,
        suggestion
      };
    });
  }, [edits, legalTargets, parsed.providers]);

  const selectedRows = rows.filter((r) => r.checked);
  const newSelectedRows = selectedRows.filter((r) => !r.item.duplicateUrl);
  const duplicateCount = rows.filter((r) => r.item.duplicateUrl).length;
  const fallbackCount = selectedRows.filter(
    (r) => !r.isTargetManual && r.suggestion.reason === "fallback"
  ).length;
  const hasManualEdits = Object.keys(edits).length > 0;

  const setRowEdit = (idx: number, patch: RowOverride) => {
    setEdits((prev) => ({
      ...prev,
      [idx]: { ...(prev[idx] || {}), ...patch }
    }));
  };

  const handleTextChange = (next: string) => {
    setText(next);
    setEdits({});
  };

  const handleToggleAll = (checked: boolean) => {
    setEdits((prev) => {
      const next: Record<number, RowOverride> = { ...prev };
      for (const r of rows) {
        next[r.idx] = { ...(next[r.idx] || {}), checked };
      }
      return next;
    });
  };

  const handleApply = () => {
    if (selectedRows.length === 0 && (!alsoGenerateRules || parsed.inlineRules.length === 0)) {
      return;
    }

    const existingNameSet = new Set(existingNames);
    const batchNameSet = new Set<string>();
    const providersToAdd: UiCustomRuleProvider[] = [];

    for (const r of newSelectedRows) {
      const safeName = r.name.trim();
      if (!/^[A-Za-z0-9_]+$/.test(safeName)) {
        pushToast({ level: "error", title: `规则集「${safeName || r.item.name}」名称只能含字母、数字或下划线` });
        return;
      }
      if (BUILTIN_RULE_PROVIDER_IDS.includes(safeName) || /^imp_/i.test(safeName)) {
        pushToast({ level: "error", title: `名称「${safeName}」不能与内置规则集重名或以 imp_ 开头` });
        return;
      }
      if (existingNameSet.has(safeName)) {
        pushToast({ level: "error", title: `规则集「${safeName}」已存在，请先修改名称` });
        return;
      }
      if (batchNameSet.has(safeName)) {
        pushToast({ level: "error", title: `导入列表中存在重复名称「${safeName}」` });
        return;
      }
      batchNameSet.add(safeName);
      providersToAdd.push({
        name: safeName,
        behavior: r.behavior,
        format: r.format,
        url: r.item.url,
        interval: String(r.item.interval)
      });
    }

    let generatedRuleCount = 0;

    updateUi((prev) => {
      const nextCustomRuleProviders = [...prev.customRuleProviders, ...providersToAdd];
      if (!alsoGenerateRules) {
        return { ...prev, customRuleProviders: nextCustomRuleProviders };
      }

      const existingRawSet = new Set(prev.ruleItems.map((it) => it.raw.trim()));
      const batchRawSet = new Set<string>();
      const newRuleItems: UiRuleItem[] = [];

      const pushRuleLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line || existingRawSet.has(line) || batchRawSet.has(line)) return;
        batchRawSet.add(line);
        newRuleItems.push({ raw: line, source: "custom" });
      };

      for (const r of selectedRows) {
        const refName =
          r.item.duplicateUrl && r.item.existingName ? r.item.existingName : r.name.trim();
        pushRuleLine(`RULE-SET,${refName},${r.target}`);
      }

      for (const ir of parsed.inlineRules) {
        const mappedTarget = suggestImportedTarget(ir.rawTarget, legalTargets).target;
        const suffix = ir.noResolve ? ",no-resolve" : "";
        pushRuleLine(`${ir.type},${ir.content},${mappedTarget}${suffix}`);
      }

      generatedRuleCount = newRuleItems.length;
      if (newRuleItems.length === 0) {
        return { ...prev, customRuleProviders: nextCustomRuleProviders };
      }

      const normals = prev.ruleItems.filter((it) => !/^MATCH,|^FINAL,/.test(it.raw));
      const matchRow = prev.ruleItems.find((it) => /^MATCH,|^FINAL,/.test(it.raw));
      const combined =
        insertMode === "top"
          ? [...newRuleItems, ...normals, ...(matchRow ? [matchRow] : [])]
          : [...normals, ...newRuleItems, ...(matchRow ? [matchRow] : [])];

      return {
        ...prev,
        customRuleProviders: nextCustomRuleProviders,
        ruleItems: ensureMatchLast(combined)
      };
    });

    const summary = alsoGenerateRules && generatedRuleCount > 0
      ? `已导入 ${providersToAdd.length} 个规则集并生成 ${generatedRuleCount} 条规则`
      : `已导入 ${providersToAdd.length} 个自定义规则集`;
    pushToast({ level: "ok", title: summary });
    setText("");
    setEdits({});
    onOpenChange(false);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="批量导入规则集 (rule-providers)"
      subtitle="支持粘贴 DustinWin / ACL4SSR 等 Subconverter INI 模板（ruleset=...）、Mihomo YAML rule-providers 片段，以及多行 URL / 名称,URL。"
      width="xl"
      footer={
        <>
          <Button variant="outlined" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="filled"
            disabled={selectedRows.length === 0 && (!alsoGenerateRules || parsed.inlineRules.length === 0)}
            onClick={handleApply}
          >
            导入 {selectedRows.length} 个规则集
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
          placeholder={
            "粘贴 ruleset=... 模板文本、YAML rule-providers: 片段或每行一个规则集 URL…\n例如：\nruleset=🤖 AI 平台,clash-domain:https://.../ai.list,86400"
          }
        />

        {/* 识别汇总与同步规则选项 */}
        <div className="glass-surface-subtle flex flex-wrap items-center justify-between gap-3 rounded-[12px] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={rows.length > 0 ? "success" : "default"}>
              规则集 {rows.length} 个
            </Badge>
            {parsed.detectedFormat !== "empty" && (
              <Badge variant="default">{FORMAT_LABELS[parsed.detectedFormat]}</Badge>
            )}
            {duplicateCount > 0 && (
              <Badge variant="default">重复 URL {duplicateCount} 个</Badge>
            )}
            {parsed.inlineRules.length > 0 && (
              <Badge variant="default">内置规则 {parsed.inlineRules.length} 条</Badge>
            )}
            {alsoGenerateRules && fallbackCount > 0 && (
              <Badge variant="warning">待确认兜底 {fallbackCount}</Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <span>同时生成 RULE-SET 规则</span>
              <Switch checked={alsoGenerateRules} onCheckedChange={setAlsoGenerateRules} />
            </label>
            {alsoGenerateRules && (
              <div className="w-44">
                <Select
                  aria-label="规则插入位置"
                  value={insertMode}
                  onValueChange={(v) => setInsertMode(v as "beforeMatch" | "top")}
                  options={[
                    { value: "beforeMatch", label: "追加到 MATCH 前" },
                    { value: "top", label: "插入规则列表最前" }
                  ]}
                />
              </div>
            )}
          </div>
        </div>

        {/* 告警 / 忽略说明 */}
        {parsed.warnings.length > 0 && (
          <div className="glass-surface-subtle rounded-[12px] px-3.5 py-2.5 text-[11px] text-on-surface-variant space-y-0.5">
            {parsed.warnings.map((w) => (
              <div key={w}>• {w}</div>
            ))}
          </div>
        )}

        {/* 逐项预览与微调 */}
        {rows.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-on-surface">
                  解析预览（已选 {selectedRows.length} / {rows.length}）
                </span>
                <Button variant="text" size="sm" onClick={() => handleToggleAll(true)}>
                  全选
                </Button>
                <Button variant="text" size="sm" onClick={() => handleToggleAll(false)}>
                  取消全选
                </Button>
              </div>
              {hasManualEdits && (
                <Button variant="text" size="sm" onClick={() => setEdits({})}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置自动识别
                </Button>
              )}
            </div>

            <div className="max-h-[360px] overflow-y-auto rounded-[12px] border border-[var(--mf-divider)] divide-y divide-[var(--mf-divider)]">
              {rows.map((r) => (
                <div
                  key={`${r.idx}-${r.item.url}`}
                  className="p-3 space-y-2 hover:bg-[var(--mf-nav-hover-bg)] transition-colors"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`选择规则集 ${r.idx + 1}`}
                      checked={r.checked}
                      onChange={(e) => setRowEdit(r.idx, { checked: e.target.checked })}
                      className="h-3.5 w-3.5 rounded accent-primary cursor-pointer shrink-0"
                    />
                    <div className="w-40 min-w-[130px]">
                      <Input
                        mono
                        aria-label={`规则集名 ${r.idx + 1}`}
                        value={r.name}
                        onChange={(e) => setRowEdit(r.idx, { name: e.target.value })}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="w-28 shrink-0">
                      <Select
                        aria-label={`规则集类型 ${r.item.name}`}
                        value={r.behavior}
                        onValueChange={(v) =>
                          setRowEdit(r.idx, { behavior: v as UiCustomRuleProvider["behavior"] })
                        }
                        options={RULE_SET_BEHAVIORS.map((b) => ({ value: b, label: b }))}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="w-24 shrink-0">
                      <Select
                        aria-label={`规则集格式 ${r.item.name}`}
                        value={r.format}
                        onValueChange={(v) =>
                          setRowEdit(r.idx, { format: v as UiCustomRuleProvider["format"] })
                        }
                        options={RULE_SET_FORMATS.map((f) => ({ value: f, label: f }))}
                        className="h-8 text-xs"
                      />
                    </div>
                    {alsoGenerateRules && (
                      <div className="w-44 shrink-0 ml-auto">
                        <Select
                          aria-label={`映射分组 ${r.item.name}`}
                          value={r.target}
                          onValueChange={(v) => setRowEdit(r.idx, { target: v })}
                          options={legalTargets.map((t) => ({ value: t, label: t }))}
                          className="h-8 text-xs"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pl-5 text-[11px]">
                    {r.item.rawTarget && (
                      <Badge variant="outline" className="font-mono">
                        原分组：{r.item.rawTarget}
                      </Badge>
                    )}
                    {alsoGenerateRules && (
                      <Badge variant={r.isTargetManual ? "primary" : suggestionBadgeVariant(r.suggestion)}>
                        {r.isTargetManual ? "手动指定" : r.suggestion.detail}
                      </Badge>
                    )}
                    {r.item.duplicateUrl && (
                      <Badge variant="warning">已存在（复用 {r.item.existingName}）</Badge>
                    )}
                    {r.item.note && (
                      <span className="text-on-surface-variant">{r.item.note}</span>
                    )}
                  </div>

                  <div
                    className="pl-5 truncate font-mono text-[11px] text-on-surface-variant"
                    title={r.item.url}
                  >
                    {r.item.url}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
};
