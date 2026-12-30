import React, { useMemo, useState } from "react";
import { ENTRY_GROUP_LABEL, RULE_TEMPLATES } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { collectRuleTargets } from "../../store/formatters";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { Badge } from "../../components/ui/Badge";
import { ensureMatchLast } from "./ruleHelpers";
import type { SelectedRuleAnchor } from "./RuleEditDialog";

type TemplateInsertPos = "top" | "beforeMatch" | "beforeSelected" | "afterSelected";

interface RuleTemplatesDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedAnchor?: SelectedRuleAnchor | null;
}

export const RuleTemplatesDrawer: React.FC<RuleTemplatesDrawerProps> = ({
  open,
  onOpenChange,
  selectedAnchor
}) => {
  const { ui, updateUi, pushToast } = useForge();
  const [tplId, setTplId] = useState(RULE_TEMPLATES[0].id);
  const [target, setTarget] = useState(ENTRY_GROUP_LABEL);
  const [insertPos, setInsertPos] = useState<TemplateInsertPos>("top");

  const legalTargets = useMemo(() => collectRuleTargets(ui), [ui]);
  const effectiveTarget = legalTargets.includes(target)
    ? target
    : legalTargets[0] || ENTRY_GROUP_LABEL;
  const tpl = RULE_TEMPLATES.find((t) => t.id === tplId) || RULE_TEMPLATES[0];

  const previewLines = useMemo(
    () => tpl.items.map((it) => `${it.type},${it.content},${effectiveTarget}`),
    [effectiveTarget, tpl.items]
  );

  const insertOptions = useMemo(() => {
    const opts: Array<{ value: TemplateInsertPos; label: string }> = [
      { value: "top", label: "规则列表最顶部（优先级最高）" },
      { value: "beforeMatch", label: "MATCH 兜底规则之前" }
    ];
    if (selectedAnchor) {
      opts.push({
        value: "beforeSelected",
        label: `所选规则之前（第 ${selectedAnchor.firstIndex + 1} 行前）`
      });
      opts.push({
        value: "afterSelected",
        label: `所选规则之后（第 ${selectedAnchor.lastIndex + 1} 行后）`
      });
    }
    return opts;
  }, [selectedAnchor]);

  const effectivePos: TemplateInsertPos = insertOptions.some((o) => o.value === insertPos)
    ? insertPos
    : "top";

  const handleApply = () => {
    updateUi((prev) => {
      const added = previewLines.map((raw) => ({ raw, source: "custom" as const }));
      const items = [...prev.ruleItems];
      const matchIdx = items.findIndex((it) => /^MATCH,|^FINAL,/i.test(it.raw.trim()));
      const maxInsert = matchIdx >= 0 ? matchIdx : items.length;
      let at = effectivePos === "top" ? 0 : maxInsert;
      if (effectivePos === "beforeSelected" && selectedAnchor) {
        const liveIdx = items.findIndex((it) => it.uid === selectedAnchor.firstUid);
        at = liveIdx >= 0 ? liveIdx : selectedAnchor.firstIndex;
      } else if (effectivePos === "afterSelected" && selectedAnchor) {
        const liveIdx = items.findIndex((it) => it.uid === selectedAnchor.lastUid);
        at = (liveIdx >= 0 ? liveIdx : selectedAnchor.lastIndex) + 1;
      }
      at = Math.max(0, Math.min(at, maxInsert));
      items.splice(at, 0, ...added);
      return { ...prev, ruleItems: ensureMatchLast(items) };
    });
    pushToast({ level: "ok", title: `已插入「${tpl.label}」${previewLines.length} 条模板规则` });
    onOpenChange(false);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="快速插入分流模板"
      subtitle="一键为 AI 服务、流媒体、Telegram、Apple 等常用流量添加规则链。"
      width="md"
      footer={
        <>
          <Button variant="outlined" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="filled" onClick={handleApply}>
            插入 {previewLines.length} 条规则
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-on-surface mb-1">模板类型</label>
          <Select
            value={tplId}
            onValueChange={(v) => {
              setTplId(v);
              const found = RULE_TEMPLATES.find((x) => x.id === v);
              if (found?.items[0]?.defaultTarget && legalTargets.includes(found.items[0].defaultTarget)) {
                setTarget(found.items[0].defaultTarget);
              }
            }}
            options={RULE_TEMPLATES.map((t) => ({ value: t.id, label: `${t.label} (${t.items.length} 条)` }))}
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-on-surface mb-1">目标策略组</label>
          <Select
            value={effectiveTarget}
            onValueChange={setTarget}
            options={legalTargets.map((t) => ({ value: t, label: t }))}
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-on-surface mb-1">插入位置</label>
          <Select
            aria-label="模板插入位置"
            value={effectivePos}
            onValueChange={(v) => setInsertPos(v as TemplateInsertPos)}
            options={insertOptions}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-on-surface">规则预览</span>
            <Badge variant="default" className="font-mono tabular-nums">
              {previewLines.length} 条
            </Badge>
          </div>
          <ul className="glass-surface-subtle rounded-[12px] p-3 space-y-1 font-mono text-xs">
            {previewLines.map((line, i) => (
              <li key={i} className="text-on-surface">
                {line}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Sheet>
  );
};
