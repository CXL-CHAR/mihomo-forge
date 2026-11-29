import React, { useState } from "react";
import { Copy, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { CustomNodeDrawer } from "./CustomNodeDrawer";

interface CustomNodesTabProps {
  onOpenImport: () => void;
}

export const CustomNodesTab: React.FC<CustomNodesTabProps> = ({ onOpenImport }) => {
  const { ui, addCustomNode, cloneCustomNode, removeCustomNode, assembled } = useForge();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-on-surface-variant">
          自定义节点自动合入内联 provider <code className="font-mono">p_custom</code>，支持 8 种常见协议与链式前置代理（<code className="font-mono">dialer-proxy</code>）。
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outlined" size="sm" onClick={onOpenImport}>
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
          >
            <Plus className="h-3.5 w-3.5" />
            添加节点
          </Button>
        </div>
      </div>

      {ui.customNodes.length === 0 ? (
        <Card tone="low" className="p-10 text-center space-y-3 border-dashed">
          <div className="text-sm font-medium text-on-surface">暂无自建节点（可选）</div>
          <p className="text-xs text-on-surface-variant">
            支持粘贴 ss:// / vmess:// / vless:// / trojan:// / hysteria2:// / tuic:// / anytls:// 分享链接或 Clash JSON / YAML proxies: 段落一键导入。
          </p>
          <div className="flex justify-center gap-2">
            <Button variant="tonal" onClick={onOpenImport}>
              <Upload className="h-4 w-4" />
              批量导入
            </Button>
            <Button
              variant="filled"
              onClick={() => {
                const idx = addCustomNode();
                setEditingIndex(idx);
              }}
            >
              <Plus className="h-4 w-4" />
              手动新建
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {ui.customNodes.map((n, i) => {
            const badAdv = assembled.badAdvancedErrors[i];
            return (
              <Card key={`${n.name}-${i}`} tone="low" className="p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-sm text-on-surface truncate">
                        {n.name.trim() || `节点 #${i + 1}`}
                      </span>
                      <Badge variant="primary" className="uppercase font-mono">
                        {n.type}
                      </Badge>
                      {n["dialer-proxy"]?.trim() && (
                        <Badge variant="tertiary">链式前置：{n["dialer-proxy"]}</Badge>
                      )}
                      {badAdv && <Badge variant="error">JSON 格式错</Badge>}
                    </div>
                  </div>
                  <div className="font-mono text-xs text-on-surface-variant truncate">
                    {n.server.trim() ? `${n.server}:${n.port}` : "未填写服务器地址"}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-outline-variant/35">
                  <Button variant="tonal" size="sm" onClick={() => setEditingIndex(i)}>
                    <Pencil className="h-3.5 w-3.5" />
                    编辑
                  </Button>
                  <Button
                    variant="text"
                    size="icon"
                    aria-label={`复制节点 ${i + 1}`}
                    onClick={() => cloneCustomNode(i)}
                    className="h-8 w-8"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="danger"
                    size="icon"
                    aria-label={`删除节点 ${i + 1}`}
                    onClick={() => {
                      if (editingIndex === i) setEditingIndex(null);
                      removeCustomNode(i);
                    }}
                    className="h-8 w-8"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <CustomNodeDrawer index={editingIndex} onClose={() => setEditingIndex(null)} />
    </div>
  );
};
