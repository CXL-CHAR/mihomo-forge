import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  MonitorOff,
  RefreshCw,
  Router,
  Search,
  UserPlus,
  X
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import type { UiNikkiDevice } from "../../store/types";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { cn } from "../../components/ui/utils";

interface RouterDevicePickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultMemberIndex?: number;
}

type DeviceFilter = "all" | "online" | "unassigned";

function normalizeMac(mac: string): string {
  return String(mac || "").trim().toLowerCase().replace(/-/g, ":");
}

function normalizeIp(ip: string): string {
  return String(ip || "").trim().split("/")[0];
}

export const RouterDevicePickerSheet: React.FC<RouterDevicePickerSheetProps> = ({
  open,
  onOpenChange,
  defaultMemberIndex
}) => {
  const {
    hasBridge,
    ui,
    routerConfig,
    routerHealth,
    routerDevices,
    routerDevicesLoading,
    routerDevicesError,
    fetchRouterDevices,
    setRouterConnectOpen,
    updateNikkiMember,
    pushToast
  } = useForge();

  const members = ui.nikki.members;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [targetMemberIndex, setTargetMemberIndex] = useState<string>("0");
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    if (defaultMemberIndex != null && members[defaultMemberIndex]) {
      setTargetMemberIndex(String(defaultMemberIndex));
    } else if (!members[parseInt(targetMemberIndex, 10)]) {
      setTargetMemberIndex(members.length > 0 ? "0" : "");
    }
    setSelectedKeys({});
    if (hasBridge && routerDevices.length === 0 && !routerDevicesLoading) {
      fetchRouterDevices();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultMemberIndex]);

  const assignedOwnerMap = useMemo(() => {
    const byIp = new Map<string, string>();
    const byMac = new Map<string, string>();
    for (const m of members) {
      const label = m.name.trim() || m.id.trim() || "未命名成员";
      for (const d of m.devices) {
        const ip = normalizeIp(d.ip);
        const mac = normalizeMac(d.mac);
        if (ip) byIp.set(ip, label);
        if (mac) byMac.set(mac, label);
      }
    }
    return { byIp, byMac };
  }, [members]);

  const enriched = useMemo(() => {
    return routerDevices.map((dev, idx) => {
      const key = `${normalizeIp(dev.ip)}|${normalizeMac(dev.mac)}|${idx}`;
      const assignedTo =
        assignedOwnerMap.byIp.get(normalizeIp(dev.ip)) ||
        (dev.mac ? assignedOwnerMap.byMac.get(normalizeMac(dev.mac)) : undefined) ||
        "";
      return { dev, key, assignedTo };
    });
  }, [assignedOwnerMap, routerDevices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ dev, assignedTo }) => {
      if (filter === "online" && !dev.online) return false;
      if (filter === "unassigned" && Boolean(assignedTo)) return false;
      if (!q) return true;
      return (
        dev.name.toLowerCase().includes(q) ||
        dev.ip.toLowerCase().includes(q) ||
        dev.mac.toLowerCase().includes(q) ||
        assignedTo.toLowerCase().includes(q)
      );
    });
  }, [enriched, filter, search]);

  const selectedItems = useMemo(
    () => enriched.filter((x) => selectedKeys[x.key]),
    [enriched, selectedKeys]
  );

  const toggleItem = (key: string) => {
    setSelectedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSelectAllUnassigned = () => {
    const next: Record<string, boolean> = { ...selectedKeys };
    for (const item of filtered) {
      if (!item.assignedTo) next[item.key] = true;
    }
    setSelectedKeys(next);
  };

  const handleClearSelection = () => {
    setSelectedKeys({});
  };

  const handleImportSelected = () => {
    const mIdx = parseInt(targetMemberIndex, 10);
    const targetMember = Number.isFinite(mIdx) ? members[mIdx] : null;
    if (!targetMember) {
      pushToast({ level: "warn", title: "请先选择目标成员" });
      return;
    }
    if (selectedItems.length === 0) return;

    const existingIps = new Set(targetMember.devices.map((d) => normalizeIp(d.ip)).filter(Boolean));
    const existingMacs = new Set(
      targetMember.devices.map((d) => normalizeMac(d.mac)).filter(Boolean)
    );

    const added: UiNikkiDevice[] = [];
    let skipped = 0;

    for (const { dev } of selectedItems) {
      const ip = normalizeIp(dev.ip);
      const mac = normalizeMac(dev.mac);
      if ((ip && existingIps.has(ip)) || (mac && existingMacs.has(mac))) {
        skipped++;
        continue;
      }
      if (ip) existingIps.add(ip);
      if (mac) existingMacs.add(mac);
      added.push({
        name: dev.name.trim() || ip || "Router-Device",
        ip: ip || dev.ip.trim(),
        mac: dev.mac.trim(),
        staticDhcp: true
      });
    }

    if (added.length > 0) {
      updateNikkiMember(mIdx, {
        devices: [...targetMember.devices, ...added]
      });
    }

    const targetLabel = targetMember.name.trim() || targetMember.id.trim() || "目标成员";
    pushToast({
      level: added.length > 0 ? "ok" : "info",
      title:
        added.length > 0
          ? `已导入 ${added.length} 台设备到「${targetLabel}」`
          : `所选设备已存在于「${targetLabel}」（跳过 ${skipped} 台重复）`,
      detail:
        added.length > 0 && skipped > 0
          ? `已自动跳过 ${skipped} 台重复设备，导入设备默认开启静态 DHCP。`
          : added.length > 0
            ? "已自动补全主机名、IP、MAC 并默认勾选静态 DHCP。"
            : undefined
    });
    setSelectedKeys({});
    if (added.length > 0) onOpenChange(false);
  };

  const targetMemberName =
    members[parseInt(targetMemberIndex, 10)]?.name?.trim() ||
    members[parseInt(targetMemberIndex, 10)]?.id?.trim() ||
    "目标成员";

  const unassignedVisibleCount = useMemo(
    () => filtered.filter((x) => !x.assignedTo).length,
    [filtered]
  );

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="从路由器同步在线设备"
      subtitle={
        __ROUTER_EDITION__
          ? `实时读取本机 (${routerHealth?.host || "路由器"}) 的 Netlink 邻居表、DHCP 租约与 Nikki 白名单，一键勾选导入。`
          : `读取 ${routerConfig.host} 的 DHCP 租约、ARP 邻居表、静态租约与 Nikki 白名单，一键勾选导入。`
      }
      width="xl"
      footer={
        <>
          <Button variant="outlined" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button
            variant="filled"
            disabled={!hasBridge || selectedItems.length === 0 || !members.length}
            onClick={handleImportSelected}
          >
            <UserPlus className="h-4 w-4" />
            导入已选 ({selectedItems.length}) 到「{targetMemberName}」
          </Button>
        </>
      }
    >
      <div className="space-y-3.5">
        {!__ROUTER_EDITION__ && !hasBridge && (
          <div className="flex items-start gap-2.5 rounded-[12px] border border-warning/30 bg-warning-container/40 p-3.5 text-xs">
            <MonitorOff className="h-4 w-4 text-warning shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-on-warning-container">
                离线网页版不支持直连拉取路由器设备
              </div>
              <p className="text-[11.5px] text-[var(--mf-ink-secondary)]">
                请使用桌面版 <code className="font-mono">MihomoForge.exe</code> 自动发现局域网在线设备；离线网页版可直接在「设备与白名单」手动录入 IP 与 MAC。
              </p>
            </div>
          </div>
        )}

        {/* 顶部工具栏：目标成员选择 + 刷新 + 连接设置 */}
        <div className="glass-surface-subtle grid grid-cols-1 sm:grid-cols-12 gap-3 items-end rounded-[12px] p-3">
          <div className="sm:col-span-5">
            <label className="block text-[11px] font-medium text-[var(--mf-ink-secondary)] mb-1">
              导入目标成员
            </label>
            <Select
              aria-label="同步设备的目标成员"
              value={targetMemberIndex}
              onValueChange={setTargetMemberIndex}
              options={members.map((m, idx) => ({
                value: String(idx),
                label: `${m.name.trim() || m.id.trim() || `成员 ${idx + 1}`} (${m.devices.length} 台)`
              }))}
            />
          </div>
          <div className="sm:col-span-7 flex flex-wrap items-center justify-end gap-1.5">
            {!__ROUTER_EDITION__ && (
              <Button
                variant="outlined"
                size="sm"
                onClick={() => setRouterConnectOpen(true)}
              >
                <Router className="h-3.5 w-3.5" />
                连接设置 ({routerConfig.host})
              </Button>
            )}
            <Button
              variant="tonal"
              size="sm"
              disabled={!hasBridge || routerDevicesLoading}
              onClick={fetchRouterDevices}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", routerDevicesLoading && "animate-spin")} />
              {routerDevicesLoading ? "拉取中…" : "刷新在线设备"}
            </Button>
          </div>
        </div>

        {/* 搜索、筛选与快捷勾选条 */}
        <div className="glass-surface-subtle rounded-[12px] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--mf-ink-muted)]" />
              <Input
                aria-label="搜索路由器设备"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索主机名、IP、MAC 或归属成员…"
                className="pl-8"
              />
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "all", label: `全部 (${enriched.length})` },
                  {
                    id: "online",
                    label: `仅在线 (${enriched.filter((x) => x.dev.online).length})`
                  },
                  {
                    id: "unassigned",
                    label: `未分配 (${enriched.filter((x) => !x.assignedTo).length})`
                  }
                ] as const
              ).map((f) => (
                <Button
                  key={f.id}
                  variant={filter === f.id ? "tonal" : "text"}
                  active={filter === f.id}
                  size="sm"
                  onClick={() => setFilter(f.id)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
          </div>

          {filtered.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--mf-divider)] text-[11px]">
              <span className="text-[var(--mf-ink-secondary)]">
                已勾选 <span className="font-semibold text-[var(--mf-ink-primary)]">{selectedItems.length}</span> 台 ·
                导入后将自动补全 MAC 并开启静态 DHCP
              </span>
              <div className="flex items-center gap-1.5">
                {unassignedVisibleCount > 0 && (
                  <Button
                    variant="text"
                    size="sm"
                    onClick={handleSelectAllUnassigned}
                    className="h-6 px-2 text-[11px]"
                  >
                    <CheckCheck className="h-3 w-3" />
                    勾选未分配 ({unassignedVisibleCount})
                  </Button>
                )}
                {selectedItems.length > 0 && (
                  <Button
                    variant="text"
                    size="sm"
                    onClick={handleClearSelection}
                    className="h-6 px-2 text-[11px]"
                  >
                    <X className="h-3 w-3" />
                    清空
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {routerDevicesError && (
          <div className="flex items-start gap-2 rounded-[12px] border border-error/35 bg-error-container/40 px-3.5 py-2.5 text-xs text-on-error-container">
            <AlertTriangle className="h-4 w-4 text-error shrink-0 mt-0.5" />
            <span className="break-all">{routerDevicesError}</span>
          </div>
        )}

        {/* 设备列表 */}
        {routerDevicesLoading && routerDevices.length === 0 ? (
          <div className="glass-surface-subtle rounded-[12px] py-10 text-center text-xs text-[var(--mf-ink-muted)]">
            {__ROUTER_EDITION__
              ? "正在读取本机路由器 DHCP / ARP / 白名单设备表…"
              : "正在通过 SSH 读取路由器 DHCP / ARP / 白名单设备表…"}
          </div>
        ) : filtered.length === 0 ? (
          <div className="glass-surface-subtle rounded-[12px] py-10 text-center text-xs text-[var(--mf-ink-muted)]">
            {routerDevices.length === 0
              ? __ROUTER_EDITION__
                ? "尚未获取到本机在线设备，请点击「刷新在线设备」。"
                : "尚未获取到路由器设备，请先配置 SSH 连接后点击「刷新在线设备」。"
              : "没有符合当前筛选条件的设备。"}
          </div>
        ) : (
          <div className="space-y-1.5">
            {filtered.map(({ dev, key, assignedTo }) => {
              const checked = Boolean(selectedKeys[key]);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => toggleItem(key)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-[12px] border p-3 text-left transition-all cursor-pointer",
                    checked
                      ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                      : "glass-surface-subtle hover:bg-[var(--mf-nav-hover-bg)]"
                  )}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span
                      className={cn(
                        "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border text-[10px] transition-colors",
                        checked
                          ? "border-[var(--mf-ink-primary)] bg-[var(--mf-ink-primary)] text-[var(--mf-btn-on-primary)]"
                          : "border-[var(--mf-ink-muted)]/40 bg-transparent"
                      )}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </span>

                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "h-2 w-2 rounded-full shrink-0",
                            dev.online ? "bg-success live-dot" : "bg-[var(--mf-ink-muted)]/50"
                          )}
                          title={dev.online ? `在线 (${dev.neighState || "REACHABLE"})` : "离线 / 仅租约"}
                        />
                        <span className="text-xs font-semibold text-[var(--mf-ink-primary)] truncate">
                          {dev.name || "(未命名设备)"}
                        </span>
                        <span className="font-mono text-[11px] font-medium text-[var(--mf-ink-primary)]">
                          {dev.ip}
                        </span>
                        {dev.mac && (
                          <span className="font-mono text-[10.5px] text-[var(--mf-ink-muted)]">
                            {dev.mac}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {dev.online && (
                          <Badge variant="success">在线{dev.neighState ? ` · ${dev.neighState}` : ""}</Badge>
                        )}
                        {dev.isStaticDhcp && <Badge variant="default">静态DHCP</Badge>}
                        {dev.inNikkiWhitelist && <Badge variant="default">路由器白名单</Badge>}
                        {assignedTo ? (
                          <Badge variant="primary">工作台已归属：{assignedTo}</Badge>
                        ) : (
                          <Badge variant="outline">未导入</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
};
