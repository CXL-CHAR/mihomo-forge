import React, { useState } from "react";
import { Copy, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { CustomNodeDrawer } from "./CustomNodeDrawer";

interface CustomNodesTabProps {
  onOpenImport: () => void;
  editingIndex?: number | null;
  onEditingIndexChange?: (index: number | null) => void;
  hideToolbar?: boolean;
}

const TYPE_ABBR: Record<string, string> = {
  vless: "VL",
  vmess: "VM",
  ss: "SS",
  trojan: "TR",
  hysteria2: "HY",
  tuic: "TU",
  anytls: "AN",
  socks5: "S5",
  http: "HT"
};

export const CustomNodesTab: React.FC<CustomNodesTabProps> = ({
  onOpenImport,
  editingIndex: controlledEditingIndex,
  onEditingIndexChange,
  hideToolbar = false
}) => {
  const { ui, addCustomNode, cloneCustomNode, removeCustomNode, assembled } = useForge();
  const [internalEditingIndex, setInternalEditingIndex] = useState<number | null>(null);
  const editingIndex =
    controlledEditingIndex !== undefined ? controlledEditingIndex : internalEditingIndex;
  const setEditingIndex = onEditingIndexChange || setInternalEditingIndex;

  return (
    <div className="space-y-3">
      {!hideToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--mf-divider)]">
          <div className="text-xs text-[var(--mf-ink-secondary)] leading-relaxed">
            自定义节点自动合入内联 provider <code className="font-mono">p_custom</code>，支持 8 种协议与链式前置代理。
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button variant="outlined" size="sm" onClick={onOpenImport} className="rounded-[9px]">
              <Upload className="h-3.5 w-3.5" />
              导入分享链接 / YAML
            </Button>
            <Button
              variant="filled"
              size="sm"
              onClick={() => {
                const idx = addCustomNode();
                setEditingIndex(idx);
              }}
              className="rounded-[9px]"
            >
              <Plus className="h-3.5 w-3.5" />
              添加节点
            </Button>
          </div>
        </div>
      )}

      {ui.customNodes.length === 0 ? (
        <div className="py-10 text-center space-y-2.5">
          <div className="text-[13.5px] font-medium text-on-surface">暂无自建节点</div>
          <p className="text-xs text-[var(--mf-ink-muted)] max-w-md mx-auto">
            支持粘贴 ss:// / vmess:// / vless:// / trojan:// / hysteria2:// / tuic:// / anytls:// 分享链接或 Clash YAML proxies 段落一键导入。
          </p>
          <div className="flex justify-center gap-2 pt-1">
            <Button variant="outlined" size="sm" onClick={onOpenImport} className="rounded-[9px]">
              <Upload className="h-3.5 w-3.5" />
              批量导入
            </Button>
            <Button
              variant="filled"
              size="sm"
              onClick={() => {
                const idx = addCustomNode();
                setEditingIndex(idx);
              }}
              className="rounded-[9px]"
            >
              <Plus className="h-3.5 w-3.5" />
              手动新建
            </Button>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-[var(--mf-divider)]">
          {ui.customNodes.map((n, i) => {
            const badAdv = assembled.badAdvancedErrors[i];
            const abbr = TYPE_ABBR[n.type.toLowerCase()] || n.type.slice(0, 2).toUpperCase();
            return (
              <div
                key={`${n.name}-${i}`}
                className="py-3 first:pt-2.5 last:pb-1 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--mf-pill-subtle)] font-mono text-[11px] font-semibold text-[var(--mf-ink-secondary)]">
                    {abbr}
                  </span>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-semibold text-on-surface truncate">
                        {n.name.trim() || `节点 #${i + 1}`}
                      </span>
                      <Badge variant="default" className="uppercase font-mono">
                        {n.type}
                      </Badge>
                      {n["dialer-proxy"]?.trim() && (
                        <Badge variant="outline">链式前置：{n["dialer-proxy"]}</Badge>
                      )}
                      {badAdv && <Badge variant="error">JSON 格式错</Badge>}
                    </div>
                    <div className="font-mono text-[11.5px] text-[var(--mf-ink-muted)] truncate">
                      {n.server.trim() ? `${n.server}:${n.port}` : "未填写服务器地址"}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => setEditingIndex(i)}
                    className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                  >
                    <Pencil className="h-3 w-3" />
                    编辑
                  </Button>
                  <Button
                    variant="text"
                    size="icon"
                    aria-label={`复制节点 ${i + 1}`}
                    onClick={() => cloneCustomNode(i)}
                    className="h-7 w-7"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="text"
                    size="icon"
                    aria-label={`删除节点 ${i + 1}`}
                    onClick={() => {
                      if (editingIndex === i) setEditingIndex(null);
                      removeCustomNode(i);
                    }}
                    className="h-7 w-7 text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <CustomNodeDrawer index={editingIndex} onClose={() => setEditingIndex(null)} />
    </div>
  );
};
