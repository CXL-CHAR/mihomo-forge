import React, { useEffect, useMemo, useRef, useState } from "react";
import { ENTRY_GROUP_LABEL, NO_RESOLVE_TYPES, parseRuleLine, RULE_TYPES } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { collectRuleTargets } from "../../store/formatters";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import {
  allRuleProviderNames,
  createRuleUid,
  ensureMatchLast,
  validateRuleSyntaxDetail
} from "./ruleHelpers";

export type RuleInsertPosition =
  | "beforeSelected"
  | "afterSelected"
  | "top"
  | "beforeMatch"
  | "beforeLine"
  | "afterLine";

export interface SelectedRuleAnchor {
  firstUid: string;
  firstIndex: number;
  firstRaw: string;
  lastUid: string;
  lastIndex: number;
  lastRaw: string;
  count: number;
}

interface RuleEditDialogProps {
  open: boolean;
  editUid: string | null;
  selectedAnchor?: SelectedRuleAnchor | null;
  defaultInsertMode?: RuleInsertPosition;
  onSavedUid?: (uid: string) => void;
  onOpenChange: (open: boolean) => void;
}

export const RuleEditDialog: React.FC<RuleEditDialogProps> = ({
  open,
  editUid,
  selectedAnchor,
  defaultInsertMode,
  onSavedUid,
  onOpenChange
}) => {
  const { ui, updateUi, pushToast } = useForge();
  const [type, setType] = useState("DOMAIN-SUFFIX");
  const [content, setContent] = useState("");
  const [target, setTarget] = useState(ENTRY_GROUP_LABEL);
  const [noResolve, setNoResolve] = useState(false);
  const [insertPos, setInsertPos] = useState<RuleInsertPosition>("beforeMatch");
  const [lineNo, setLineNo] = useState("1");

  const legalTargets = useMemo(() => collectRuleTargets(ui), [ui]);
  const providerNames = useMemo(() => allRuleProviderNames(ui), [ui]);

  const latestRef = useRef({ uiRuleItems: ui.ruleItems, selectedAnchor, defaultInsertMode });
  latestRef.current = { uiRuleItems: ui.ruleItems, selectedAnchor, defaultInsertMode };

  useEffect(() => {
    if (!open) return;
    const { uiRuleItems, selectedAnchor: anchor, defaultInsertMode: initMode } = latestRef.current;
    if (editUid != null) {
      const targetItem = uiRuleItems.find((it) => it.uid === editUid);
      if (targetItem) {
        const p = parseRuleLine(targetItem.raw);
        if (!p.error) {
          setType(p.type || "DOMAIN-SUFFIX");
          setContent(p.content || "");
          setTarget(p.target || ENTRY_GROUP_LABEL);
          setNoResolve(Boolean(p.noResolve));
          return;
        }
        // Preserve broken rule parts instead of wiping to blank DOMAIN-SUFFIX
        const raw = targetItem.raw.trim();
        const firstComma = raw.indexOf(",");
        const lastComma = raw.lastIndexOf(",");
        const rawType = firstComma > 0 ? raw.slice(0, firstComma).trim().toUpperCase() : "";
        const validType = RULE_TYPES.some((r) => r.type === rawType) ? rawType : "DOMAIN-SUFFIX";
        setType(validType);
        if (firstComma > 0 && lastComma > firstComma) {
          setContent(raw.slice(firstComma + 1, lastComma).trim());
          setTarget(raw.slice(lastComma + 1).trim() || ENTRY_GROUP_LABEL);
        } else {
          setContent(firstComma > 0 ? raw.slice(firstComma + 1).trim() : raw);
          setTarget(ENTRY_GROUP_LABEL);
        }
        setNoResolve(false);
        return;
      }
    }
    setType("DOMAIN-SUFFIX");
    setContent("");
    setTarget(ENTRY_GROUP_LABEL);
    setNoResolve(false);
    const fallbackMode: RuleInsertPosition = anchor ? "beforeSelected" : "beforeMatch";
    const resolvedMode =
      initMode && (anchor || (initMode !== "beforeSelected" && initMode !== "afterSelected"))
        ? initMode
        : fallbackMode;
    setInsertPos(resolvedMode);
    setLineNo(String(anchor ? anchor.firstIndex + 1 : 1));
  }, [editUid, open]);

  const meta = RULE_TYPES.find((r) => r.type === type);
  const needsContent = meta ? meta.needsContent : true;
  const allowNoResolve = NO_RESOLVE_TYPES.includes(type);
  const isMatch = type === "MATCH" || type === "FINAL";

  const matchIndex = useMemo(
    () => ui.ruleItems.findIndex((it) => /^MATCH,|^FINAL,/i.test(it.raw.trim())),
    [ui.ruleItems]
  );
  const normalCount = matchIndex >= 0 ? matchIndex : ui.ruleItems.length;

  const insertPositionOptions = useMemo(() => {
    const opts: Array<{ value: RuleInsertPosition; label: string }> = [];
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
    opts.push({ value: "beforeMatch", label: "MATCH 兜底规则之前（默认末尾）" });
    opts.push({ value: "top", label: "规则列表最顶部（第 1 行）" });
    opts.push({ value: "beforeLine", label: "指定行号之前" });
    opts.push({ value: "afterLine", label: "指定行号之后" });
    return opts;
  }, [selectedAnchor]);

  const clampedTargetLine = useMemo(() => {
    const maxLine = Math.max(1, normalCount);
    const n = Number(lineNo);
    if (!Number.isFinite(n)) return 1;
    return Math.min(Math.max(1, Math.trunc(n)), maxLine);
  }, [lineNo, normalCount]);

  const anchorHint = useMemo(() => {
    if (editUid != null) return "";
    if (insertPos === "beforeSelected" && selectedAnchor) {
      return `参考规则：第 ${selectedAnchor.firstIndex + 1} 行 ${selectedAnchor.firstRaw}`;
    }
    if (insertPos === "afterSelected" && selectedAnchor) {
      return `参考规则：第 ${selectedAnchor.lastIndex + 1} 行 ${selectedAnchor.lastRaw}`;
    }
    if ((insertPos === "beforeLine" || insertPos === "afterLine") && normalCount > 0) {
      return `目标行当前：第 ${clampedTargetLine} 行 ${ui.ruleItems[clampedTargetLine - 1]?.raw || ""}`;
    }
    return "";
  }, [clampedTargetLine, editUid, insertPos, normalCount, selectedAnchor, ui.ruleItems]);

  const previewLine = useMemo(() => {
    if (!needsContent) return `${type},${target}`;
    return `${type},${content.trim()},${target}${allowNoResolve && noResolve ? ",no-resolve" : ""}`;
  }, [allowNoResolve, content, needsContent, noResolve, target, type]);

  const handleSave = () => {
    const check = parseRuleLine(previewLine);
    const syntaxErr = validateRuleSyntaxDetail(check);
    if (syntaxErr) {
      pushToast({ level: "error", title: syntaxErr || "规则格式无效" });
      return;
    }
    if (target && !legalTargets.includes(target)) {
      pushToast({ level: "error", title: `分流目标「${target}」不存在，请重新选择有效分组` });
      return;
    }
    if (type === "RULE-SET" && providerNames.length > 0 && !providerNames.includes(content.trim())) {
      pushToast({ level: "error", title: `规则集「${content.trim()}」不存在或已停用，请重新选择` });
      return;
    }
    const newUid = editUid == null ? createRuleUid() : "";
    const savedUid = editUid || newUid;
    updateUi((prev) => {
      const items = [...prev.ruleItems];
      if (editUid != null) {
        const idx = items.findIndex((it) => it.uid === editUid);
        if (idx >= 0) {
          const old = items[idx];
          items[idx] = {
            ...old,
            raw: previewLine,
            modified: old.source === "default" ? true : old.modified
          };
          return { ...prev, ruleItems: ensureMatchLast(items) };
        }
      }
      const liveMatchIdx = items.findIndex((it) => /^MATCH,|^FINAL,/i.test(it.raw.trim()));
      const maxInsert = liveMatchIdx >= 0 ? liveMatchIdx : items.length;
      let at = maxInsert;
      if (insertPos === "top") {
        at = 0;
      } else if (insertPos === "beforeMatch") {
        at = maxInsert;
      } else if (insertPos === "beforeSelected" && selectedAnchor) {
        const liveIdx = items.findIndex((it) => it.uid === selectedAnchor.firstUid);
        at = liveIdx >= 0 ? liveIdx : selectedAnchor.firstIndex;
      } else if (insertPos === "afterSelected" && selectedAnchor) {
        const liveIdx = items.findIndex((it) => it.uid === selectedAnchor.lastUid);
        at = (liveIdx >= 0 ? liveIdx : selectedAnchor.lastIndex) + 1;
      } else if (insertPos === "beforeLine") {
        const n = Number(lineNo);
        const ln = Number.isFinite(n) ? Math.min(Math.max(1, Math.trunc(n)), Math.max(1, maxInsert)) : 1;
        at = ln - 1;
      } else if (insertPos === "afterLine") {
        const n = Number(lineNo);
        const ln = Number.isFinite(n) ? Math.min(Math.max(1, Math.trunc(n)), Math.max(1, maxInsert)) : 1;
        at = ln;
      }
      at = Math.max(0, Math.min(at, maxInsert));
      items.splice(at, 0, { uid: newUid, raw: previewLine, source: "custom" });
      return { ...prev, ruleItems: ensureMatchLast(items) };
    });
    if (savedUid) onSavedUid?.(savedUid);
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editUid != null ? "编辑规则" : "新增分流规则"}
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button variant="outlined" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="filled" onClick={handleSave}>
            保存规则
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-on-surface mb-1">规则类型</label>
          <Select
            disabled={isMatch && editUid != null}
            value={type}
            onValueChange={(v) => {
              setType(v);
              if (v === "RULE-SET" && providerNames.length > 0 && !providerNames.includes(content)) {
                setContent(providerNames[0]);
              }
            }}
            options={RULE_TYPES.filter((r) => editUid != null || (r.type !== "MATCH" && r.type !== "FINAL")).map((r) => ({
              value: r.type,
              label: r.label
            }))}
          />
        </div>

        {needsContent && (
          <div>
            <label className="block text-xs font-medium text-on-surface mb-1">
              {type === "RULE-SET" ? "选择规则集 (rule-provider)" : "匹配内容"}
            </label>
            {type === "RULE-SET" && providerNames.length > 0 ? (
              <Select
                value={content}
                onValueChange={setContent}
                options={[
                  ...(content && !providerNames.includes(content)
                    ? [{ value: content, label: `${content}（已停用/不存在）`, disabled: true }]
                    : []),
                  ...providerNames.map((nm) => ({ value: nm, label: nm }))
                ]}
              />
            ) : (
              <Input
                mono
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={meta?.placeholder || "example.com"}
              />
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-on-surface mb-1">分流目标</label>
          <Select
            value={target}
            onValueChange={setTarget}
            options={[
              ...(target && !legalTargets.includes(target)
                ? [{ value: target, label: `${target}（分组不存在）`, disabled: true }]
                : []),
              ...legalTargets.map((t) => ({ value: t, label: t }))
            ]}
          />
        </div>

        {editUid == null && (
          <div className="space-y-2">
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1">插入位置</label>
              <Select
                aria-label="插入位置"
                value={
                  insertPositionOptions.some((o) => o.value === insertPos)
                    ? insertPos
                    : selectedAnchor
                      ? "beforeSelected"
                      : "beforeMatch"
                }
                onValueChange={(v) => setInsertPos(v as RuleInsertPosition)}
                options={insertPositionOptions}
              />
            </div>

            {(insertPos === "beforeLine" || insertPos === "afterLine") && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-on-surface-variant shrink-0">目标行号</span>
                <Input
                  mono
                  type="number"
                  min={1}
                  max={Math.max(1, normalCount)}
                  aria-label="目标行号"
                  value={lineNo}
                  onChange={(e) => setLineNo(e.target.value)}
                  className="h-8 w-28 text-xs"
                />
                <span className="text-[11px] text-on-surface-variant">
                  范围 1–{Math.max(1, normalCount)}
                </span>
              </div>
            )}

            {anchorHint && (
              <div className="glass-surface-subtle truncate rounded-[12px] px-3 py-2 font-mono text-[11px] text-on-surface-variant">
                {anchorHint}
              </div>
            )}
          </div>
        )}

        {allowNoResolve && (
          <label className="glass-surface-subtle flex items-center justify-between rounded-[12px] px-3.5 py-2.5 text-xs text-on-surface cursor-pointer hover:bg-[var(--mf-nav-hover-bg)] transition-colors">
            <span>附加 no-resolve（跳过远端 DNS 解析）</span>
            <Switch checked={noResolve} onCheckedChange={setNoResolve} />
          </label>
        )}

        <div className="glass-surface-subtle rounded-[12px] px-3.5 py-2.5 font-mono text-xs text-on-surface-variant">
          预览：<span className="text-on-surface font-medium">{previewLine}</span>
        </div>
      </div>
    </Dialog>
  );
};
