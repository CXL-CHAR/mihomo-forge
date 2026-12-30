import React, { useMemo, useState } from "react";
import { parseNodeImportText } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Textarea } from "../../components/ui/Textarea";
import { Switch } from "../../components/ui/Switch";
import { Badge } from "../../components/ui/Badge";

interface ShareLinkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported?: () => void;
}

export const ShareLinkImportDialog: React.FC<ShareLinkImportDialogProps> = ({
  open,
  onOpenChange,
  onImported
}) => {
  const { importCustomNodes } = useForge();
  const [text, setText] = useState("");
  const [replace, setReplace] = useState(false);

  const parsed = useMemo(() => parseNodeImportText(text), [text]);

  const closeDialog = () => {
    setText("");
    setReplace(false);
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) closeDialog();
        else onOpenChange(true);
      }}
      title="批量导入分享链接 / Clash YAML 节点"
      description="支持 ss:// / vmess:// / vless:// / trojan:// / hysteria2:// / tuic:// / anytls:// / Base64 整段以及 Clash JSON / YAML proxies: 块。"
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button variant="outlined" onClick={closeDialog} className="rounded-[9px]">
            取消
          </Button>
          <Button
            variant="filled"
            disabled={parsed.nodes.length === 0}
            onClick={() => {
              importCustomNodes(parsed.nodes, replace);
              closeDialog();
              onImported?.();
            }}
            className="rounded-[9px]"
          >
            导入 {parsed.nodes.length} 个节点
          </Button>
        </>
      }
    >
      <div className="space-y-3.5">
        <Textarea
          mono
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="粘贴节点分享链接（每行一条）、Base64 订阅，或 Clash JSON / YAML proxies 片段…"
        />

        <div className="glass-surface-subtle rounded-[12px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={parsed.nodes.length > 0 ? "success" : "default"}>
              已识别 {parsed.nodes.length} 个节点
            </Badge>
            {parsed.errors.length > 0 && (
              <Badge variant="error">{parsed.errors.length} 条错误</Badge>
            )}
            {parsed.warnings.length > 0 && (
              <Badge variant="warning">{parsed.warnings.length} 条警告</Badge>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-on-surface cursor-pointer">
            <span>覆盖现有自建节点</span>
            <Switch checked={replace} onCheckedChange={setReplace} />
          </label>
        </div>

        {parsed.nodes.length > 0 && (
          <div className="glass-surface-subtle max-h-44 overflow-y-auto rounded-[12px] divide-y divide-[var(--mf-divider)]">
            {parsed.nodes.slice(0, 30).map((n, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-mono"
              >
                <span className="truncate text-on-surface">{String(n.name || "")}</span>
                <Badge variant="outline" className="uppercase shrink-0">
                  {String(n.type || "")}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
};
