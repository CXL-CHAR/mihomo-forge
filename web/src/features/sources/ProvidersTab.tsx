import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  ListOrdered,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Star,
  Trash2
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { formatUserinfoSummary } from "../../store/formatters";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { ProviderDrawer } from "./ProviderDrawer";

export const ProvidersTab: React.FC = () => {
  const {
    hasBridge,
    ui,
    fetchedSubs,
    fetchInFlight,
    addProvider,
    removeProvider,
    cloneProvider,
    moveProvider,
    renumberProviders,
    toggleCarrierProvider,
    fetchProvider,
    syncProviderExtraHosts,
    syncProviderExtraProxyDns
  } = useForge();

  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-on-surface-variant">
          id 建议按 <code className="font-mono">01_名字</code> 编号，mihomo 面板按 id 排序；自带自定义 <code className="font-mono">hosts</code> 或专属 DoH/DNS 的订阅可设为「主订阅」，多份特殊订阅也可一键同步并在生成时自动合并。
        </div>
        <div className="flex items-center gap-2">
          {ui.providers.length > 1 && (
            <Button variant="outlined" size="sm" onClick={renumberProviders}>
              <ListOrdered className="h-3.5 w-3.5" />
              重编号 ID
            </Button>
          )}
          <Button
            variant="filled"
            size="sm"
            onClick={() => {
              const idx = addProvider();
              setEditingIndex(idx);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            添加机场
          </Button>
        </div>
      </div>

      {ui.providers.length === 0 ? (
        <Card tone="low" className="p-10 text-center space-y-3 border-dashed">
          <div className="text-sm font-medium text-on-surface">还没有添加任何机场订阅</div>
          <p className="text-xs text-on-surface-variant">
            点击下方按钮添加第一个机场，填写订阅 URL 与唯一前缀即可。
          </p>
          <Button
            variant="filled"
            size="md"
            onClick={() => {
              const idx = addProvider();
              setEditingIndex(idx);
            }}
          >
            <Plus className="h-4 w-4" />
            添加第一个机场
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {ui.providers.map((p, i) => {
            const pid = p.id.trim();
            const isCarrier = Boolean(pid && ui.carrierProvider.trim() === pid);
            const cache = pid ? fetchedSubs[pid] : undefined;
            const busy = Boolean(pid && fetchInFlight[pid]);
            const extraHostsCount = p.extraHosts ? Object.keys(p.extraHosts).length : 0;
            const extraProxyDnsCount = p.extraProxyDns ? Object.keys(p.extraProxyDns).length : 0;
            const userinfoText = cache?.ok ? formatUserinfoSummary(cache.userinfo) : "";

            return (
              <Card
                key={`${pid}-${i}`}
                tone={isCarrier ? "primary" : "low"}
                className="p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-sm text-on-surface truncate">
                          {p.name.trim() || pid || `机场 ${i + 1}`}
                        </span>
                        {isCarrier && (
                          <Badge variant="tertiary">
                            <Star className="h-3 w-3" />
                            主订阅
                          </Badge>
                        )}
                        {p.prefix ? (
                          <Badge variant="outline" className="font-mono">
                            {p.prefix}
                          </Badge>
                        ) : (
                          <Badge variant="error">缺少前缀</Badge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-on-surface-variant font-mono">
                        <span>{pid || "未设 id"}</span>
                        <span>·</span>
                        <span className="truncate max-w-[230px]" title={p.url}>
                          {p.url.trim() || "未填写订阅 URL"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="text"
                        size="icon"
                        disabled={i === 0}
                        aria-label={`上移机场 ${i + 1}`}
                        onClick={() => moveProvider(i, -1)}
                        className="h-7 w-7"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="text"
                        size="icon"
                        disabled={i === ui.providers.length - 1}
                        aria-label={`下移机场 ${i + 1}`}
                        onClick={() => moveProvider(i, 1)}
                        className="h-7 w-7"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* 拉取元信息与自定义 hosts / 专属 DNS 提示 */}
                  {(busy || cache || extraHostsCount > 0 || extraProxyDnsCount > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-surface-lowest/80 px-2.5 py-2 text-[11.5px]">
                      {busy && <Badge variant="primary">⏳ 拉取中…</Badge>}
                      {!busy && cache?.ok && (
                        <>
                          <Badge variant="success">✓ {cache.nodeCount} 节点</Badge>
                          <span className="text-on-surface-variant font-mono">
                            {cache.elapsedMs} ms
                          </span>
                          {userinfoText && (
                            <span className="text-on-surface-variant">{userinfoText}</span>
                          )}
                          {cache.hasCustomHosts && !isCarrier && (
                            <Badge variant="warning">⚡ 自定义 hosts · {cache.hostsCount} 条</Badge>
                          )}
                          {cache.hasCustomProxyDns && !isCarrier && (
                            <Badge variant="warning">⚡ 专属 DNS · {cache.proxyDnsCount ?? 0} 条</Badge>
                          )}
                        </>
                      )}
                      {!busy && cache && !cache.ok && (
                        <Badge variant="error">✗ {cache.error || `HTTP ${cache.httpStatus}`}</Badge>
                      )}
                      {extraHostsCount > 0 && (
                        <Badge variant="primary">📌 已同步 {extraHostsCount} hosts</Badge>
                      )}
                      {extraProxyDnsCount > 0 && (
                        <Badge variant="primary">📌 已同步 {extraProxyDnsCount} 专属 DNS</Badge>
                      )}
                    </div>
                  )}
                </div>

                {/* 底部操作条 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline-variant/35">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {hasBridge && (
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={busy}
                        onClick={() => fetchProvider(i)}
                      >
                        <RefreshCw className={busy ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
                        拉取
                      </Button>
                    )}
                    <Button
                      variant={isCarrier ? "filled" : "outlined"}
                      size="sm"
                      onClick={() => toggleCarrierProvider(i)}
                    >
                      <Star className="h-3.5 w-3.5" />
                      {isCarrier ? "已设为主订阅" : "设为主订阅"}
                    </Button>
                    {cache?.ok && cache.hasCustomHosts && !isCarrier && (
                      <Button
                        variant="tonal"
                        size="sm"
                        onClick={() => syncProviderExtraHosts(i)}
                      >
                        <Pin className="h-3.5 w-3.5" />
                        {extraHostsCount > 0 ? "刷新 hosts" : "同步 hosts"}
                      </Button>
                    )}
                    {cache?.ok && cache.hasCustomProxyDns && !isCarrier && (
                      <Button
                        variant="tonal"
                        size="sm"
                        onClick={() => syncProviderExtraProxyDns(i)}
                      >
                        <Pin className="h-3.5 w-3.5" />
                        {extraProxyDnsCount > 0 ? "刷新专属 DNS" : "同步专属 DNS"}
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <Button variant="tonal" size="sm" onClick={() => setEditingIndex(i)}>
                      <Pencil className="h-3.5 w-3.5" />
                      编辑
                    </Button>
                    <Button
                      variant="text"
                      size="icon"
                      aria-label={`复制机场 ${i + 1}`}
                      onClick={() => cloneProvider(i)}
                      className="h-8 w-8"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="danger"
                      size="icon"
                      aria-label={`删除机场 ${i + 1}`}
                      onClick={() => {
                        if (editingIndex === i) setEditingIndex(null);
                        removeProvider(i);
                      }}
                      className="h-8 w-8"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <ProviderDrawer
        index={editingIndex}
        onClose={() => setEditingIndex(null)}
      />
    </div>
  );
};
