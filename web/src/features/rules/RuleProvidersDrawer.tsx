import React, { useMemo, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import {
  BUILTIN_RULE_PROVIDER_IDS,
  COMMUNITY_RULE_PROVIDER_PRESETS,
  parseImportedRuleProviderBlocks,
  parseRuleLine,
  removeImportedRuleProvider,
  RULE_SET_BEHAVIORS,
  RULE_SET_FORMATS
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import type { UiCustomRuleProvider } from "../../store/types";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";

interface RuleProvidersDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenBatchImport?: () => void;
}

export const RuleProvidersDrawer: React.FC<RuleProvidersDrawerProps> = ({
  open,
  onOpenChange,
  onOpenBatchImport
}) => {
  const { ui, updateUi, pushToast } = useForge();
  const [name, setName] = useState("");
  const [behavior, setBehavior] = useState<UiCustomRuleProvider["behavior"]>("domain");
  const [format, setFormat] = useState<UiCustomRuleProvider["format"]>("mrs");
  const [url, setUrl] = useState("");
  const [interval, setInterval] = useState("86400");

  const importedBlocks = useMemo(
    () => parseImportedRuleProviderBlocks(ui.ruleProviders),
    [ui.ruleProviders]
  );

  const referencedSets = useMemo(() => {
    const set = new Set<string>();
    for (const it of ui.ruleItems) {
      const p = parseRuleLine(it.raw);
      if (!p.error && p.type === "RULE-SET" && p.content) set.add(p.content);
    }
    return set;
  }, [ui.ruleItems]);

  const handleAddCustom = () => {
    const safeName = name.trim();
    if (!/^[a-zA-Z0-9_]+$/.test(safeName)) {
      pushToast({ level: "error", title: "规则集名称只能含字母、数字或下划线" });
      return;
    }
    if (BUILTIN_RULE_PROVIDER_IDS.includes(safeName) || safeName.startsWith("imp_")) {
      pushToast({ level: "error", title: "名称不能与内置规则集重名或以 imp_ 开头" });
      return;
    }
    if (!/^https?:\/\//i.test(url.trim())) {
      pushToast({ level: "error", title: "规则集 URL 必须以 http:// 或 https:// 开头" });
      return;
    }
    if (ui.customRuleProviders.some((x) => x.name === safeName)) {
      pushToast({ level: "error", title: `自定义规则集「${safeName}」已存在` });
      return;
    }
    updateUi((prev) => ({
      ...prev,
      customRuleProviders: [
        ...prev.customRuleProviders,
        { name: safeName, behavior, format, url: url.trim(), interval: interval.trim() || "86400" }
      ]
    }));
    setName("");
    setUrl("");
    pushToast({ level: "ok", title: `已添加规则集 ${safeName}` });
  };

  const handleCleanUnused = () => {
    let removed = 0;
    let nextImpText = ui.ruleProviders;
    for (const b of importedBlocks) {
      if (!referencedSets.has(b.name)) {
        nextImpText = removeImportedRuleProvider(nextImpText, b.name);
        removed++;
      }
    }
    const nextCustom = ui.customRuleProviders.filter((rp) => {
      if (referencedSets.has(rp.name)) return true;
      removed++;
      return false;
    });
    updateUi((prev) => ({ ...prev, customRuleProviders: nextCustom, ruleProviders: nextImpText }));
    pushToast({ level: "ok", title: `已清理 ${removed} 个未被引用的规则集` });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="规则集 (rule-providers) 管理"
      subtitle="启用/停用内置 4 个 fastly .mrs 规则集、一键导入 MetaCubeX 社区规则集或管理自定义规则集。"
      width="lg"
      footer={
        <Button variant="filled" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <div className="space-y-6">
        {/* 内置 4 个 */}
        <section className="space-y-2.5">
          <div className="text-xs font-semibold text-on-surface">内置规则集 (MetaCubeX fastly)</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {BUILTIN_RULE_PROVIDER_IDS.map((id) => (
              <label
                key={id}
                className="flex items-center justify-between rounded-2xl bg-surface-low px-3.5 py-2.5 text-xs font-mono cursor-pointer border border-outline-variant/40"
              >
                <span>{id}</span>
                <Switch
                  checked={ui.builtinRuleProviders[id] !== false}
                  onCheckedChange={(v) =>
                    updateUi((prev) => ({
                      ...prev,
                      builtinRuleProviders: { ...prev.builtinRuleProviders, [id]: v }
                    }))
                  }
                />
              </label>
            ))}
          </div>
        </section>

        {/* 社区预设一键添加 */}
        <section className="space-y-2.5">
          <div className="text-xs font-semibold text-on-surface">常用社区规则集预设</div>
          <div className="flex flex-wrap gap-1.5">
            {COMMUNITY_RULE_PROVIDER_PRESETS.map((preset) => {
              const added = ui.customRuleProviders.some((x) => x.name === preset.name);
              return (
                <Button
                  key={preset.name}
                  variant={added ? "tonal" : "outlined"}
                  size="sm"
                  disabled={added}
                  onClick={() => {
                    updateUi((prev) => ({
                      ...prev,
                      customRuleProviders: [
                        ...prev.customRuleProviders,
                        {
                          name: preset.name,
                          behavior: preset.behavior,
                          format: preset.format,
                          url: preset.url,
                          interval: String(preset.interval)
                        }
                      ]
                    }));
                    pushToast({ level: "ok", title: `已添加规则集 ${preset.name}` });
                  }}
                >
                  <Plus className="h-3 w-3" />
                  {preset.label}
                </Button>
              );
            })}
          </div>
        </section>

        {/* 自定义规则集列表 + 表单 */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface">
              自定义规则集 ({ui.customRuleProviders.length})
            </span>
            <div className="flex items-center gap-1.5">
              {onOpenBatchImport && (
                <Button variant="tonal" size="sm" onClick={onOpenBatchImport}>
                  <Plus className="h-3.5 w-3.5" />
                  批量导入
                </Button>
              )}
              <Button variant="text" size="sm" onClick={handleCleanUnused}>
                <Sparkles className="h-3.5 w-3.5" />
                清理未引用
              </Button>
            </div>
          </div>

          {ui.customRuleProviders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-outline-variant p-4 text-center text-xs text-on-surface-variant">
              暂无自定义规则集，请在下方表单新建或上方预设一键添加。
            </div>
          ) : (
            <div className="space-y-2">
              {ui.customRuleProviders.map((rp, i) => (
                <div
                  key={rp.name}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-surface-low px-3.5 py-2.5 border border-outline-variant/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">{rp.name}</span>
                      <Badge variant="outline">{rp.behavior}</Badge>
                      <Badge variant="secondary">{rp.format}</Badge>
                      {!referencedSets.has(rp.name) && <Badge variant="warning">未被 RULE-SET 引用</Badge>}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-on-surface-variant">
                      {rp.url}
                    </div>
                  </div>
                  <Button
                    variant="danger"
                    size="icon"
                    onClick={() =>
                      updateUi((prev) => ({
                        ...prev,
                        customRuleProviders: prev.customRuleProviders.filter((_, idx) => idx !== i)
                      }))
                    }
                    className="h-8 w-8"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-2xl bg-surface-low p-4 space-y-3 border border-outline-variant/45">
            <div className="text-xs font-medium text-on-surface">新建自定义规则集</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <Input
                mono
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="名称如 my_ai"
              />
              <Select
                value={behavior}
                onValueChange={(v) => setBehavior(v as UiCustomRuleProvider["behavior"])}
                options={RULE_SET_BEHAVIORS.map((b) => ({ value: b, label: b }))}
              />
              <Select
                value={format}
                onValueChange={(v) => setFormat(v as UiCustomRuleProvider["format"])}
                options={RULE_SET_FORMATS.map((f) => ({ value: f, label: f }))}
              />
              <Input
                mono
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
                placeholder="86400"
              />
            </div>
            <div className="flex gap-2">
              <Input
                mono
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/ruleset.mrs"
                className="flex-1"
              />
              <Button variant="filled" size="sm" onClick={handleAddCustom}>
                <Plus className="h-3.5 w-3.5" />
                添加
              </Button>
            </div>
          </div>
        </section>

        {/* 导入的规则集 (imp_*) */}
        {importedBlocks.length > 0 && (
          <section className="space-y-2">
            <div className="text-xs font-semibold text-on-surface">
              订阅导入的规则集 (imp_*) ({importedBlocks.length})
            </div>
            <div className="space-y-1.5">
              {importedBlocks.map((b) => (
                <div
                  key={b.name}
                  className="flex items-center justify-between rounded-xl bg-surface-low px-3 py-2 text-xs font-mono"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span>{b.name}</span>
                    {!referencedSets.has(b.name) && <Badge variant="warning">未引用</Badge>}
                  </div>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() =>
                      updateUi((prev) => ({
                        ...prev,
                        ruleProviders: removeImportedRuleProvider(prev.ruleProviders, b.name)
                      }))
                    }
                  >
                    删除
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Sheet>
  );
};
