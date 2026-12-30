import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  DownloadCloud,
  FolderPlus,
  MonitorOff,
  RefreshCw,
  Router,
  ShieldCheck,
  Sparkles
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Switch } from "../../components/ui/Switch";

interface RouterPullDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const RouterPullDialog: React.FC<RouterPullDialogProps> = ({ open, onOpenChange }) => {
  const {
    hasBridge,
    routerConfig,
    routerHealth,
    routerPullLoading,
    routerPullError,
    routerPullPayload,
    routerPullParsed,
    pullRouterConfig,
    applyPulledRouterState,
    setRouterConnectOpen
  } = useForge();

  const [syncOwnerProject, setSyncOwnerProject] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");

  const handleApplyCurrent = () => {
    if (!routerPullParsed) return;
    applyPulledRouterState(routerPullParsed, {
      mode: "update-current",
      syncOwnerProject
    });
    onOpenChange(false);
  };

  const handleSaveAsNewProfile = () => {
    if (!routerPullParsed) return;
    applyPulledRouterState(routerPullParsed, {
      mode: "new-profile",
      syncOwnerProject: true,
      newProfileName:
        newProfileName.trim() ||
        `路由器拉取 (${__ROUTER_EDITION__ ? routerHealth?.host || "Nikki" : routerConfig.host || "Nikki"})`
    });
    setNewProfileName("");
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="从路由器拉取当前 Nikki 配置"
      description="拉回路由器当前运行的 Nikki UCI 参数、静态 DHCP 租约与 Mihomo YAML，逆向解析为成员、设备、订阅与内联主载体缓存。"
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-3.5">
        {!__ROUTER_EDITION__ && !hasBridge && (
          <div className="rounded-[12px] border border-warning/30 bg-warning-container/40 p-3.5 flex items-start gap-2.5 text-xs">
            <MonitorOff className="h-4 w-4 text-warning shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-on-warning-container">
                离线网页版不支持直连拉取路由器配置
              </div>
              <p className="text-[11.5px] text-[var(--mf-ink-secondary)]">
                请运行 Windows 桌面版 <code className="font-mono">MihomoForge.exe</code> 直连 OpenWrt 路由器；离线网页版可通过「导入工程 JSON」载入本地配置。
              </p>
            </div>
          </div>
        )}

        {/* 拉取触发条 */}
        <div className="glass-surface-subtle flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] p-3">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <Router className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
            <span className="font-medium text-[var(--mf-ink-primary)]">
              {__ROUTER_EDITION__ ? "本机路由器：" : "目标路由器："}
            </span>
            <Badge variant="outline" className="font-mono">
              {__ROUTER_EDITION__
                ? routerHealth?.host || "本机 Nikki"
                : `${routerConfig.username}@${routerConfig.host}:${routerConfig.port}`}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            {!__ROUTER_EDITION__ && (
              <Button
                variant="outlined"
                size="sm"
                onClick={() => setRouterConnectOpen(true)}
              >
                连接设置
              </Button>
            )}
            <Button
              variant="filled"
              size="sm"
              disabled={!hasBridge || routerPullLoading}
              onClick={pullRouterConfig}
            >
              {routerPullLoading ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DownloadCloud className="h-3.5 w-3.5" />
              )}
              {routerPullLoading ? "正在拉取并解析…" : "拉取路由器当前配置"}
            </Button>
          </div>
        </div>

        {routerPullError && (
          <div className="flex items-start gap-2 rounded-[12px] border border-error/35 bg-error-container/40 px-3.5 py-2.5 text-xs text-on-error-container">
            <AlertTriangle className="h-4 w-4 text-error shrink-0 mt-0.5" />
            <span className="break-all">{routerPullError}</span>
          </div>
        )}

        {/* 解析摘要结果 */}
        {routerPullParsed && (
          <div className="space-y-3.5">
            <div className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                  <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    配置解析结果
                  </span>
                  <Badge variant={routerPullParsed.hasForgeMeta ? "success" : "default"}>
                    {routerPullParsed.hasForgeMeta ? (
                      <>
                        <Sparkles className="h-3 w-3" />
                        无损元数据
                      </>
                    ) : (
                      "启发式解析"
                    )}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {routerPullPayload?.profileFileName && (
                    <Badge variant="outline" className="font-mono">
                      {routerPullPayload.profileFileName}
                    </Badge>
                  )}
                  <Badge variant="default">
                    {routerPullParsed.nikki.profileMode === "mixin" ? "Mixin" : "单文件"} ·{" "}
                    {routerPullParsed.nikki.proxyMode === "redirect-tun" ? "Redirect+TUN" : "TPROXY"}
                  </Badge>
                </div>
              </div>

              {/* 指标网格 */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--mf-divider)] text-xs">
                <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2">
                  <div className="text-[10.5px] text-[var(--mf-ink-muted)]">识别成员</div>
                  <div className="text-sm font-semibold text-[var(--mf-ink-primary)] mt-0.5 tabular-nums">
                    {routerPullParsed.summary.memberCount} 位
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2">
                  <div className="text-[10.5px] text-[var(--mf-ink-muted)]">白名单设备</div>
                  <div className="text-sm font-semibold text-[var(--mf-ink-primary)] mt-0.5 tabular-nums">
                    {routerPullParsed.summary.deviceCount} 台
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2">
                  <div className="text-[10.5px] text-[var(--mf-ink-muted)]">机场订阅</div>
                  <div className="text-sm font-semibold text-[var(--mf-ink-primary)] mt-0.5 tabular-nums">
                    {routerPullParsed.summary.providerCount} 份
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2">
                  <div className="text-[10.5px] text-[var(--mf-ink-muted)]">内联主载体节点</div>
                  <div className="text-sm font-semibold text-[var(--mf-ink-primary)] mt-0.5 tabular-nums">
                    {routerPullParsed.summary.inlineProxyCount} 个
                    {routerPullParsed.summary.hostsCount > 0 && (
                      <span className="ml-1 text-[11px] font-normal text-[var(--mf-ink-secondary)]">
                        ({routerPullParsed.summary.hostsCount} hosts)
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2">
                  <div className="text-[10.5px] text-[var(--mf-ink-muted)]">规则集</div>
                  <div className="text-sm font-semibold text-[var(--mf-ink-primary)] mt-0.5 tabular-nums">
                    {routerPullParsed.summary.ruleProviderCount} 个
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2">
                  <div className="text-[10.5px] text-[var(--mf-ink-muted)]">分流规则</div>
                  <div className="text-sm font-semibold text-[var(--mf-ink-primary)] mt-0.5 tabular-nums">
                    {routerPullParsed.summary.ruleCount} 条
                  </div>
                </div>
              </div>

              {routerPullParsed.carrierYaml.trim() && (
                <div className="flex items-center gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 text-[11.5px] text-[var(--mf-ink-primary)]">
                  <ShieldCheck className="h-4 w-4 text-success shrink-0" />
                  <span>
                    已自动提取内联主载体 YAML（含{" "}
                    <strong>{routerPullParsed.summary.inlineProxyCount}</strong> 个节点与{" "}
                    <strong>{routerPullParsed.summary.hostsCount}</strong> 条 hosts），应用后将保留在内存缓存中，重新推送不丢失。
                  </span>
                </div>
              )}

              {/* 识别出的成员列表 */}
              {routerPullParsed.nikki.members.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--mf-ink-muted)]">识别成员预览</div>
                  <div className="flex flex-wrap gap-1.5">
                    {routerPullParsed.nikki.members.map((m) => (
                      <Badge key={m.id} variant={m.role === "owner" ? "primary" : "outline"}>
                        {m.name || m.id} · {m.devices.length} 设备
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* 提示 / 警告 */}
              {routerPullParsed.summary.warnings.length > 0 && (
                <div className="rounded-[10px] border border-warning/30 bg-warning-container/40 p-3 space-y-1 text-[11.5px] text-on-warning-container">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                    <span>解析注意事项 ({routerPullParsed.summary.warnings.length})：</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {routerPullParsed.summary.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* 应用方式二选一 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="glass-surface-subtle rounded-[12px] p-3.5 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    方式 A：更新到独立 Nikki 配置（推荐）
                  </div>
                  <p className="text-[11px] text-[var(--mf-ink-muted)] leading-relaxed">
                    仅写入独立 Nikki 配置（<code className="font-mono">nikki-workspace.json</code>），更新成员、设备与网络参数；<strong>绝不修改任何客户端方案或真实订阅地址</strong>。
                  </p>
                  <label className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-2 text-[11px] cursor-pointer">
                    <span className="text-[var(--mf-ink-primary)]">主用户改用路由器拉取快照（独立存储，不影响客户端）</span>
                    <Switch
                      aria-label="主用户改用路由器拉取快照"
                      checked={syncOwnerProject}
                      onCheckedChange={setSyncOwnerProject}
                    />
                  </label>
                </div>
                <Button variant="filled" size="sm" onClick={handleApplyCurrent} className="w-full">
                  更新到当前 Nikki 工作台
                </Button>
              </div>

              <div className="glass-surface-subtle rounded-[12px] p-3.5 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    方式 B：另存为新客户端方案并由 Nikki 引用
                  </div>
                  <p className="text-[11px] text-[var(--mf-ink-muted)] leading-relaxed">
                    新建独立客户端方案（自动保留已匹配的真实订阅链接）并让 Nikki 引用，原有客户端方案保持原样。
                  </p>
                  <Input
                    aria-label="新本地方案名称"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder={`路由器拉取 (${routerConfig.host || "Nikki"})`}
                  />
                </div>
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={handleSaveAsNewProfile}
                  className="w-full"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  另存为新本地方案
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
