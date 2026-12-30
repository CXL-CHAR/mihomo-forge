import React from "react";
import { useForge } from "../../store/useForgeStore";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";

interface CustomNodeDrawerProps {
  index: number | null;
  onClose: () => void;
}

const PROTOCOLS = ["ss", "vmess", "vless", "trojan", "hysteria2", "tuic", "anytls", "socks5", "http"];

export const CustomNodeDrawer: React.FC<CustomNodeDrawerProps> = ({ index, onClose }) => {
  const { ui, updateCustomNode, assembled } = useForge();
  const n = index != null ? ui.customNodes[index] : null;
  const advError = index != null ? assembled.badAdvancedErrors[index] : undefined;

  return (
    <Sheet
      open={n !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`编辑自建节点 · ${n?.name.trim() || `#${(index ?? 0) + 1}`}`}
      subtitle="按协议填写核心参数；如需插件等额外字段，可在底部填入 advanced JSON。"
      width="md"
      footer={
        <Button variant="filled" onClick={onClose} className="rounded-[10px]">
          完成
        </Button>
      }
    >
      {n && index != null && (
        <div className="space-y-4">
          <div className="glass-surface-subtle rounded-[14px] p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-on-surface mb-1.5">节点名称</label>
                <Input
                  value={n.name}
                  onChange={(e) => updateCustomNode(index, { name: e.target.value })}
                  placeholder="🇭🇰 自建 HK"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface mb-1.5">协议类型</label>
                <Select
                  value={n.type}
                  onValueChange={(v) => updateCustomNode(index, { type: v })}
                  options={PROTOCOLS.map((p) => ({ value: p, label: p.toUpperCase() }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-on-surface mb-1.5">服务器地址</label>
                <Input
                  mono
                  value={n.server}
                  onChange={(e) => updateCustomNode(index, { server: e.target.value })}
                  placeholder="1.2.3.4 / example.com"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-on-surface mb-1.5">端口</label>
                <Input
                  mono
                  value={String(n.port)}
                  onChange={(e) => updateCustomNode(index, { port: e.target.value })}
                  placeholder="443"
                />
              </div>
            </div>

            {n.type === "ss" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">加密方式 (cipher)</label>
                  <Input
                    mono
                    value={n.cipher || ""}
                    onChange={(e) => updateCustomNode(index, { cipher: e.target.value })}
                    placeholder="aes-256-gcm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">密码</label>
                  <Input
                    mono
                    value={n.password || ""}
                    onChange={(e) => updateCustomNode(index, { password: e.target.value })}
                  />
                </div>
              </div>
            )}

            {(n.type === "vmess" || n.type === "vless") && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">UUID</label>
                  <Input
                    mono
                    value={n.uuid || ""}
                    onChange={(e) => updateCustomNode(index, { uuid: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-on-surface mb-1.5">传输协议 (network)</label>
                    <Select
                      value={n.network || ""}
                      onValueChange={(v) => updateCustomNode(index, { network: v })}
                      options={[
                        { value: "", label: "tcp (默认)" },
                        { value: "ws", label: "ws (WebSocket)" },
                        { value: "grpc", label: "grpc" }
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-on-surface mb-1.5">SNI / Servername</label>
                    <Input
                      mono
                      value={n.servername || ""}
                      onChange={(e) => updateCustomNode(index, { servername: e.target.value })}
                    />
                  </div>
                </div>
                {n.type === "vless" && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-on-surface mb-1.5">Reality Public Key</label>
                      <Input
                        mono
                        value={n["reality-opts"]?.["public-key"] || ""}
                        onChange={(e) =>
                          updateCustomNode(index, {
                            "reality-opts": {
                              ...(n["reality-opts"] || {}),
                              "public-key": e.target.value
                            }
                          })
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-on-surface mb-1.5">Reality Short ID</label>
                        <Input
                          mono
                          value={n["reality-opts"]?.["short-id"] || ""}
                          onChange={(e) =>
                            updateCustomNode(index, {
                              "reality-opts": {
                                ...(n["reality-opts"] || {}),
                                "short-id": e.target.value
                              }
                            })
                          }
                          placeholder="留空则不填 short-id"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-on-surface mb-1.5">Flow</label>
                        <Input
                          mono
                          value={n.flow || ""}
                          onChange={(e) => updateCustomNode(index, { flow: e.target.value })}
                          placeholder="xtls-rprx-vision"
                        />
                      </div>
                    </div>
                  </div>
                )}
                {n.network === "ws" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-on-surface mb-1.5">WS Path</label>
                      <Input
                        mono
                        value={n["ws-opts"]?.path ?? "/"}
                        onChange={(e) =>
                          updateCustomNode(index, {
                            "ws-opts": { ...(n["ws-opts"] || {}), path: e.target.value }
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-on-surface mb-1.5">WS Host</label>
                      <Input
                        mono
                        value={n["ws-opts"]?.headers?.Host || ""}
                        onChange={(e) =>
                          updateCustomNode(index, {
                            "ws-opts": {
                              ...(n["ws-opts"] || {}),
                              headers: { Host: e.target.value }
                            }
                          })
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {(n.type === "trojan" || n.type === "hysteria2" || n.type === "anytls") && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">密码</label>
                  <Input
                    mono
                    value={n.password || ""}
                    onChange={(e) => updateCustomNode(index, { password: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">SNI</label>
                  <Input
                    mono
                    value={n.sni || ""}
                    onChange={(e) => updateCustomNode(index, { sni: e.target.value })}
                  />
                </div>
              </div>
            )}

            {n.type === "tuic" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">UUID</label>
                  <Input
                    mono
                    value={n.uuid || ""}
                    onChange={(e) => updateCustomNode(index, { uuid: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">密码</label>
                  <Input
                    mono
                    value={n.password || ""}
                    onChange={(e) => updateCustomNode(index, { password: e.target.value })}
                  />
                </div>
              </div>
            )}

            {(n.type === "socks5" || n.type === "http") && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">用户名</label>
                  <Input
                    mono
                    value={n.username || ""}
                    onChange={(e) => updateCustomNode(index, { username: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-on-surface mb-1.5">密码</label>
                  <Input
                    mono
                    value={n.password || ""}
                    onChange={(e) => updateCustomNode(index, { password: e.target.value })}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="glass-surface-subtle rounded-[14px] p-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1.5">
                链式前置代理 (dialer-proxy，如落地节点走前置分组中转)
              </label>
              <Input
                value={n["dialer-proxy"] || ""}
                onChange={(e) => updateCustomNode(index, { "dialer-proxy": e.target.value })}
                placeholder="例如：🇭🇰 香港"
              />
            </div>

            <div className="flex flex-wrap items-center gap-5 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3.5 py-2.5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-on-surface">
                <Switch checked={n.udp !== false} onCheckedChange={(v) => updateCustomNode(index, { udp: v })} />
                <span>UDP 转发</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-on-surface">
                <Switch
                  checked={Boolean(n["skip-cert-verify"])}
                  onCheckedChange={(v) => updateCustomNode(index, { "skip-cert-verify": v })}
                />
                <span>跳过证书验证</span>
              </label>
              {(n.type === "vmess" || n.type === "vless" || n.type === "socks5" || n.type === "http") && (
                <label className="flex items-center gap-2 cursor-pointer text-on-surface">
                  <Switch
                    checked={Boolean(n.tls)}
                    onCheckedChange={(v) => updateCustomNode(index, { tls: v })}
                  />
                  <span>启用 TLS</span>
                </label>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-on-surface mb-1.5">
                advanced JSON（附加透传字段）
              </label>
              <Textarea
                mono
                rows={3}
                value={n.advancedText}
                onChange={(e) => updateCustomNode(index, { advancedText: e.target.value })}
                placeholder='例如：{"plugin": "obfs", "plugin-opts": {"mode": "http"}}'
              />
              {advError && (
                <div className="mt-1.5 rounded-[10px] bg-error-container px-2.5 py-1.5 text-xs text-on-error-container">
                  {advError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Sheet>
  );
};
