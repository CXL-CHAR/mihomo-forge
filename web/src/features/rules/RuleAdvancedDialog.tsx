import React, { useEffect, useRef, useState } from "react";
import { parseRuleLine } from "@engine";
import { useForge } from "../../store/useForgeStore";
import type { UiRuleItem } from "../../store/types";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { CodeViewer } from "../../components/ui/CodeViewer";
import { ensureMatchLast, validateRuleSyntaxDetail } from "./ruleHelpers";

const DISABLED_PREFIX_RE = /^#\s*\[disabled\]\s+/i;

interface RuleAdvancedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const RuleAdvancedDialog: React.FC<RuleAdvancedDialogProps> = ({ open, onOpenChange }) => {
  const { ui, updateUi, pushToast } = useForge();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const prevItemsRef = useRef<UiRuleItem[]>(ui.ruleItems);
  prevItemsRef.current = ui.ruleItems;

  useEffect(() => {
    if (open) {
      setText(
        prevItemsRef.current
          .map((it) => (it.disabled ? `# [disabled] ${it.raw}` : it.raw))
          .join("\n")
      );
      setError("");
    }
  }, [open]);

  const handleApply = () => {
    const rawLines = text.split(/\r?\n/);
    const prevByRaw = new Map<string, UiRuleItem[]>();
    for (const it of prevItemsRef.current) {
      const k = it.raw.trim();
      const arr = prevByRaw.get(k);
      if (arr) arr.push(it);
      else prevByRaw.set(k, [it]);
    }

    const items: UiRuleItem[] = [];
    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = rawLines[i].trim();
      if (!trimmed) continue;
      let disabled = false;
      let ruleRaw = trimmed;
      if (DISABLED_PREFIX_RE.test(trimmed)) {
        disabled = true;
        ruleRaw = trimmed.replace(DISABLED_PREFIX_RE, "").trim();
        if (!ruleRaw) continue;
      } else if (trimmed.startsWith("#")) {
        continue;
      }

      const p = parseRuleLine(ruleRaw);
      const syntaxErr = validateRuleSyntaxDetail(p);
      if (syntaxErr) {
        setError(`第 ${i + 1} 行格式错误：${syntaxErr}`);
        return;
      }
      const prevMatch = prevByRaw.get(ruleRaw)?.shift();
      const entry: UiRuleItem = {
        uid: prevMatch?.uid,
        raw: ruleRaw,
        source: prevMatch?.source || "custom",
        ...(prevMatch?.modified ? { modified: true } : {}),
        ...(disabled && !p.match ? { disabled: true } : {})
      };
      items.push(entry);
    }
    updateUi((prev) => ({ ...prev, ruleItems: ensureMatchLast(items) }));
    pushToast({ level: "ok", title: `已应用纯文本编辑的 ${items.length} 条规则` });
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="高级纯文本编辑规则"
      description="每行一条规则（已停用规则以 # [disabled] 标记保留）；保存时自动把 MATCH 锁定到最后。"
      maxWidthClass="max-w-3xl"
      footer={
        <>
          <Button variant="outlined" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="filled" onClick={handleApply}>
            替换规则列表
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <CodeViewer
          language="text"
          readOnly={false}
          value={text}
          onChange={(v) => {
            setText(v);
            if (error) setError("");
          }}
          minHeight="340px"
          className="h-[340px]"
        />
        {error && (
          <div className="rounded-[12px] border border-error/25 bg-error-container px-3.5 py-2 text-xs text-on-error-container">
            {error}
          </div>
        )}
      </div>
    </Dialog>
  );
};
