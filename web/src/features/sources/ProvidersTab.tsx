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
  ShieldCheck,
  Star,
  Trash2
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { formatUserinfoSummary } from "../../store/formatters";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { cn } from "../../components/ui/utils";
import { ProviderDrawer } from "./ProviderDrawer";

interface ProvidersTabProps {
  editingIndex?: number | null;
  onEditingIndexChange?: (index: number | null) => void;
  hideToolbar?: boolean;
}

export const ProvidersTab: React.FC<ProvidersTabProps> = ({
  editingIndex: controlledEditingIndex,
  onEditingIndexChange,
  hideToolbar = false
}) => {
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

  const [internalEditingIndex, setInternalEditingIndex] = useState<number | null>(null);
  const editingIndex =
    controlledEditingIndex !== undefined ? controlledEditingIndex : internalEditingIndex;
  const setEditingIndex = onEditingIndexChange || setInternalEditingIndex;

  return (
    <div className="space-y-3">
      {!hideToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--mf-divider)]">
          <div className="text-xs text-[var(--mf-ink-secondary)] leading-relaxed">
            id 建议按 <code className="font-mono">01_名字</code> 编号；自带自定义{" "}
            <code className="font-mono">hosts</code> 或专属 DoH 的订阅可设为「主订阅」。
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {ui.providers.length > 1 && (
              <Button variant="outlined" size="sm" onClick={renumberProviders} className="rounded-[9px]">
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
              className="rounded-[9px]"
            >
              <Plus className="h-3.5 w-3.5" />
              添加机场
            </Button>
          </div>
        </div>
      )}

      {ui.providers.length === 0 ? (
        <div className="py-10 text-center space-y-2.5">
          <div className="text-[13.5px] font-medium text-on-surface">还没有添加任何机场订阅</div>
          <p className="text-xs text-[var(--mf-ink-muted)]">
            填写订阅 URL 与唯一前缀即可开始构建零冲突配置。
          </p>
          <div className="pt-1">
            <Button
              variant="filled"
              size="md"
              onClick={() => {
                const idx = addProvider();
                setEditingIndex(idx);
              }}
              className="rounded-[10px]"
            >
              <Plus className="h-4 w-4" />
              添加第一个机场
            </Button>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-[var(--mf-divider)]">
          {ui.providers.map((p, i) => {
            const pid = p.id.trim();
            const isCarrier = Boolean(pid && ui.carrierProvider.trim() === pid);
            const cache = pid ? fetchedSubs[pid] : undefined;
            const busy = Boolean(pid && fetchInFlight[pid]);
            const extraHostsCount = p.extraHosts ? Object.keys(p.extraHosts).length : 0;
            const extraProxyDnsCount = p.extraProxyDns ? Object.keys(p.extraProxyDns).length : 0;
            const userinfoText = cache?.ok ? formatUserinfoSummary(cache.userinfo) : "";
            const quotaRemainPct =
              cache?.ok &&
              cache.userinfo &&
              typeof cache.userinfo.total === "number" &&
              cache.userinfo.total > 0
                ? Math.max(
                    0,
                    Math.min(
                      100,
                      Math.round(
                        ((cache.userinfo.total -
                          ((cache.userinfo.upload || 0) + (cache.userinfo.download || 0))) /
                          cache.userinfo.total) *
                          100
                      )
                    )
                  )
                : null;
            const seqLabel = String(i + 1).padStart(2, "0");
            const metaLine = [pid || "未设 id", p.url.trim()].filter(Boolean).join(" · ");
            const hasStatusRow =
              busy ||
              Boolean(cache) ||
              extraHostsCount > 0 ||
              extraProxyDnsCount > 0;

            return (
              <div
                key={`${pid}-${i}`}
                className="py-3 first:pt-2.5 last:pb-1 space-y-2 transition-colors"
              >
                {/* Main single-row layout: seq + info on left, inline actions on right */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span
                      className={cn(
                        "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] font-mono text-[11px] font-semibold",
                        isCarrier
                          ? "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)]"
                          : "bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-secondary)]"
                      )}
                    >
                      {seqLabel}
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold text-on-surface truncate">
                          {p.name.trim() || pid || `机场 ${i + 1}`}
                        </span>
                        {isCarrier && (
                          <Badge variant="primary">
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

                      <div
                        className="text-[11.5px] font-mono text-[var(--mf-ink-muted)] truncate"
                        title={metaLine}
                      >
                        {metaLine}
                      </div>
                    </div>
                  </div>

                  {/* Single-row inline controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    {hasBridge && (
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={busy}
                        onClick={() => fetchProvider(i)}
                        className="h-7 px-2 text-[11.5px] rounded-[8px]"
                      >
                        <RefreshCw className={busy ? "h-3 w-3 animate-spin" : "h-3 w-3"} />
                        拉取
                      </Button>
                    )}
                    <Button
                      variant={isCarrier ? "filled" : "outlined"}
                      size="sm"
                      onClick={() => toggleCarrierProvider(i)}
                      className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                    >
                      <Star className="h-3 w-3" />
                      {isCarrier ? "已设为主订阅" : "设为主订阅"}
                    </Button>
                    <Button
                      variant="outlined"
                      size="sm"
                      onClick={() => setEditingIndex(i)}
                      className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                    >
                      <Pencil className="h-3 w-3" />
                      编辑
                    </Button>
                    {ui.providers.length > 1 && (
                      <>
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
                      </>
                    )}
                    <Button
                      variant="text"
                      size="icon"
                      aria-label={`复制机场 ${i + 1}`}
                      onClick={() => cloneProvider(i)}
                      className="h-7 w-7"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="text"
                      size="icon"
                      aria-label={`删除机场 ${i + 1}`}
                      onClick={() => {
                        if (editingIndex === i) setEditingIndex(null);
                        removeProvider(i);
                      }}
                      className="h-7 w-7 text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Real traffic progress bar (pure monochrome, error when <15%) */}
                {quotaRemainPct != null && (
                  <div className="pl-[38px] flex items-center gap-2.5">
                    <div className="flex-1 h-1 rounded-full bg-[var(--mf-track-bg)] overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all duration-300",
                          quotaRemainPct < 15 ? "bg-error" : "bg-[var(--mf-ink-primary)]"
                        )}
                        style={{ width: `${quotaRemainPct}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--mf-ink-secondary)] shrink-0">
                      剩余 {quotaRemainPct}%
                    </span>
                  </div>
                )}

                {/* Conditional live fetch telemetry + sync actions (only when fetched/synced) */}
                {hasStatusRow && (
                  <div className="pl-[38px] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                      {busy && <Badge variant="primary">⏳ 拉取中…</Badge>}
                      {!busy && cache?.ok && (
                        <>
                          <Badge variant="success">✓ {cache.nodeCount} 节点</Badge>
                          <span className="font-mono text-[11px] text-[var(--mf-ink-muted)]">
                            {cache.elapsedMs} ms
                          </span>
                          {userinfoText && (
                            <span className="text-[11px] text-[var(--mf-ink-secondary)]">
                              {userinfoText}
                            </span>
                          )}
                          {isCarrier && cache.hasCustomHosts && (
                            <Badge variant="success">
                              <ShieldCheck className="h-3 w-3" />
                              主载体 {cache.hostsCount} hosts
                            </Badge>
                          )}
                          {isCarrier && cache.hasCustomProxyDns && (
                            <Badge variant="success">
                              <ShieldCheck className="h-3 w-3" />
                              主载体 DoH · {cache.proxyDnsCount ?? 0}
                            </Badge>
                          )}
                          {cache.hasCustomHosts && !isCarrier && (
                            <Badge variant="warning">⚡ 自定义 hosts · {cache.hostsCount} 条</Badge>
                          )}
                          {cache.hasCustomProxyDns && !isCarrier && (
                            <Badge variant="warning">
                              ⚡ 专属 DNS · {cache.proxyDnsCount ?? 0} 条
                            </Badge>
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

                    {((cache?.ok && cache.hasCustomHosts && !isCarrier) ||
                      (cache?.ok && cache.hasCustomProxyDns && !isCarrier)) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {cache?.ok && cache.hasCustomHosts && !isCarrier && (
                          <Button
                            variant="tonal"
                            size="sm"
                            onClick={() => syncProviderExtraHosts(i)}
                            className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                          >
                            <Pin className="h-3 w-3" />
                            {extraHostsCount > 0 ? "刷新 hosts" : "同步 hosts"}
                          </Button>
                        )}
                        {cache?.ok && cache.hasCustomProxyDns && !isCarrier && (
                          <Button
                            variant="tonal"
                            size="sm"
                            onClick={() => syncProviderExtraProxyDns(i)}
                            className="h-7 px-2.5 text-[11.5px] rounded-[8px]"
                          >
                            <Pin className="h-3 w-3" />
                            {extraProxyDnsCount > 0 ? "刷新专属 DNS" : "同步专属 DNS"}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ProviderDrawer index={editingIndex} onClose={() => setEditingIndex(null)} />
    </div>
  );
};
