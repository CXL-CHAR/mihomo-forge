import React, { useEffect, useState } from "react";
import { parseRuleLine } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { CodeViewer } from "../../components/ui/CodeViewer";
import { ensureMatchLast } from "./ruleHelpers";

interface RuleAdvancedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const RuleAdvancedDialog: React.FC<RuleAdvancedDialogProps> = ({ open, onOpenChange }) => {
  const { ui, updateUi, pushToast } = useForge();
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setText(ui.ruleItems.map((it) => it.raw).join("\n"));
      setError("");
    }
  }, [open, ui.ruleItems]);

  const handleApply = () => {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("#"));
    for (let i = 0; i < lines.length; i++) {
      const p = parseRuleLine(lines[i]);
      if (p.error) {
        setError(`第 ${i + 1} 行格式错误：${p.error || lines[i]}`);
        return;
      }
    }
    const items = lines.map((raw) => ({ raw, source: "custom" as const }));
    updateUi((prev) => ({ ...prev, ruleItems: ensureMatchLast(items) }));
    pushToast({ level: "ok", title: `已应用纯文本编辑的 ${items.length} 条规则` });
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="高级纯文本编辑规则"
      description="每行一条规则（例如 DOMAIN-SUFFIX,openai.com,🤖 AI 服务）；保存时自动把 MATCH 锁定到最后。"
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
