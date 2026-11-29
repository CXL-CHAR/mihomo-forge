import React, { useEffect, useState } from "react";
import { Pin, Plus, Sparkles, Trash2 } from "lucide-react";
import { DEFAULT_UA, INFO_FILTER } from "@engine";
import { useForge } from "../../store/useForgeStore";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Badge } from "../../components/ui/Badge";

interface ProviderDrawerProps {
  index: number | null;
  onClose: () => void;
}

export const ProviderDrawer: React.FC<ProviderDrawerProps> = ({ index, onClose }) => {
  const {
    ui,
    fetchedSubs,
    updateProvider,
    syncProviderExtraHosts,
    clearProviderExtraHosts,
    syncProviderExtraProxyDns,
    clearProviderExtraProxyDns,
    openRegex
  } = useForge();

  const p = index != null ? ui.providers[index] : null;
  const pid = p?.id.trim() || "";
  const cache = pid ? fetchedSubs[pid] : undefined;
  const extraHostsEntries = p?.extraHosts ? Object.entries(p.extraHosts) : [];
  const extraProxyDnsEntries = p?.extraProxyDns ? Object.entries(p.extraProxyDns) : [];

  const [addingDns, setAddingDns] = useState(false);
  const [newDnsDomain, setNewDnsDomain] = useState("");
  const [newDnsServers, setNewDnsServers] = useState("");

  useEffect(() => {
    setAddingDns(false);
    setNewDnsDomain("");
    setNewDnsServers("");
  }, [index, p === null]);

  const parsedNewServers = newDnsServers
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const handleAddProxyDns = () => {
    if (index == null || !p) return;
    const domain = newDnsDomain.trim();
    if (!domain || parsedNewServers.length === 0) return;
    const deduped = Array.from(new Set(parsedNewServers));
    updateProvider(index, {
      extraProxyDns: { ...(p.extraProxyDns || {}), [domain]: deduped }
    });
    setAddingDns(false);
    setNewDnsDomain("");
    setNewDnsServers("");
  };

  const handleRemoveProxyDnsEntry = (domain: string) => {
    if (index == null || !p || !p.extraProxyDns) return;
    const next = { ...p.extraProxyDns };
    delete next[domain];
    updateProvider(index, {
      extraProxyDns: Object.keys(next).length > 0 ? next : undefined
    });
  };

  return (
    <Sheet
      open={p !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`编辑机场 · ${p?.name.trim() || pid || ""}`}
      subtitle="修改实时保存；若该订阅自带自定义 hosts 或专属 DoH/DNS，可在此同步或手动管理。"
      width="md"
      footer={
        <Button variant="filled" onClick={onClose}>
          完成
        </Button>
      }
    >
      {p && index != null && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1">
                id（字母/数字/下划线）
              </label>
              <Input
                mono
                value={p.id}
                onChange={(e) => updateProvider(index, { id: e.target.value })}
                placeholder="01_alpha"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1">显示名称</label>
              <Input
                value={p.name}
                onChange={(e) => updateProvider(index, { name: e.target.value })}
                placeholder="订阅 Alpha"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-on-surface mb-1">订阅 URL</label>
            <Input
              mono
              value={p.url}
              onChange={(e) => updateProvider(index, { url: e.target.value })}
              placeholder="https://sub.example.com/..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1">
                节点前缀（必填唯一）
              </label>
              <Input
                value={p.prefix}
                onChange={(e) => updateProvider(index, { prefix: e.target.value })}
                placeholder="[Alpha] "
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1">User-Agent</label>
              <Input
                mono
                value={p.ua}
                onChange={(e) => updateProvider(index, { ua: e.target.value })}
                placeholder={DEFAULT_UA}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-on-surface mb-1">更新周期（秒）</label>
              <Input
                mono
                value={p.interval}
                onChange={(e) => updateProvider(index, { interval: e.target.value })}
                placeholder="3600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-on-surface">
                排除正则（exclude-filter）
              </label>
              <Button
                variant="text"
                size="sm"
                onClick={() =>
                  openRegex({
                    kind: "provider",
                    index,
                    field: "excludeFilter",
                    label: `${p.name || p.id} · 排除正则`,
                    value: p.excludeFilter
                  })
                }
              >
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                正则助手
              </Button>
            </div>
            <Input
              mono
              value={p.excludeFilter}
              onChange={(e) => updateProvider(index, { excludeFilter: e.target.value })}
              placeholder={ui.infoGroup ? "留空则不过滤信息节点（由信息组展示）" : INFO_FILTER}
            />
          </div>

          {/* 附加 hosts 映射区（多份自定义 hosts 订阅并存） */}
          <div className="rounded-2xl border border-outline-variant/50 bg-surface-low p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-on-surface">附加 hosts 映射</span>
                <Badge variant={extraHostsEntries.length > 0 ? "primary" : "default"}>
                  {extraHostsEntries.length} 条
                </Badge>
              </div>
              <div className="flex items-center gap-1.5">
                {cache?.ok && cache.hostsCount > 0 && (
                  <Button
                    variant="tonal"
                    size="sm"
                    onClick={() => syncProviderExtraHosts(index)}
                  >
                    <Pin className="h-3.5 w-3.5" />
                    从拉取结果同步 ({cache.hostsCount})
                  </Button>
                )}
                {extraHostsEntries.length > 0 && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => clearProviderExtraHosts(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </Button>
                )}
              </div>
            </div>
            <p className="text-[11.5px] text-on-surface-variant">
              若同时使用多份自带 hosts 的订阅，把非主订阅的 hosts 同步到此处，生成主订阅覆写脚本与 mihomo 完整配置时会自动合并分流。
            </p>
            {extraHostsEntries.length > 0 && (
              <div className="max-h-36 overflow-y-auto rounded-xl bg-surface-lowest p-2.5 font-mono text-[11px] space-y-1 border border-outline-variant/35">
                {extraHostsEntries.slice(0, 50).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2 truncate">
                    <span className="text-on-surface truncate">{k}</span>
                    <span className="text-on-surface-variant truncate">
                      → {Array.isArray(v) ? v.join(", ") : v}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 节点专属 DNS 策略区（proxy-server-nameserver-policy） */}
          <div className="rounded-2xl border border-outline-variant/50 bg-surface-low p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-on-surface">节点专属 DNS 策略</span>
                <Badge variant={extraProxyDnsEntries.length > 0 ? "primary" : "default"}>
                  {extraProxyDnsEntries.length} 条
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {cache?.ok && (cache.proxyDnsCount ?? 0) > 0 && (
                  <Button
                    variant="tonal"
                    size="sm"
                    onClick={() => syncProviderExtraProxyDns(index)}
                  >
                    <Pin className="h-3.5 w-3.5" />
                    从拉取结果同步 ({cache.proxyDnsCount})
                  </Button>
                )}
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => setAddingDns((v) => !v)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  手动添加
                </Button>
                {extraProxyDnsEntries.length > 0 && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => clearProviderExtraProxyDns(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </Button>
                )}
              </div>
            </div>
            <p className="text-[11.5px] text-on-surface-variant">
              若某订阅自带专属 DoH/DoT 解析节点入口域名，同步或填加后将在生成配置时写入{" "}
              <code className="font-mono">proxy-server-nameserver-policy</code> 并自动添加 DoH 直连规则。
            </p>
            {addingDns && (
              <div className="rounded-xl bg-surface-lowest p-3 space-y-2.5 border border-outline-variant/40">
                <div>
                  <label className="block text-[11px] font-medium text-on-surface mb-1">
                    节点入口域名
                  </label>
                  <Input
                    mono
                    value={newDnsDomain}
                    onChange={(e) => setNewDnsDomain(e.target.value)}
                    placeholder="node.example.com"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-on-surface mb-1">
                    专属 DNS / DoH 地址（可用逗号分隔多个）
                  </label>
                  <Input
                    mono
                    value={newDnsServers}
                    onChange={(e) => setNewDnsServers(e.target.value)}
                    placeholder="https://doh.example.com/dns-query/token"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant="text"
                    size="sm"
                    onClick={() => {
                      setAddingDns(false);
                      setNewDnsDomain("");
                      setNewDnsServers("");
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    variant="filled"
                    size="sm"
                    disabled={!newDnsDomain.trim() || parsedNewServers.length === 0}
                    onClick={handleAddProxyDns}
                  >
                    添加
                  </Button>
                </div>
              </div>
            )}
            {extraProxyDnsEntries.length > 0 && (
              <div className="max-h-36 overflow-y-auto rounded-xl bg-surface-lowest p-2.5 font-mono text-[11px] space-y-1.5 border border-outline-variant/35">
                {extraProxyDnsEntries.slice(0, 50).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2">
                    <span className="text-on-surface truncate">{k}</span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-on-surface-variant truncate">
                        → {v.join(", ")}
                      </span>
                      <Button
                        variant="text"
                        size="icon"
                        aria-label={`删除专属 DNS ${k}`}
                        onClick={() => handleRemoveProxyDnsEntry(k)}
                        className="h-6 w-6 shrink-0"
                      >
                        <Trash2 className="h-3 w-3 text-error" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
};
