import React, { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  MonitorOff,
  MonitorSmartphone,
  Plus,
  Router,
  ShieldCheck,
  Trash2
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import type { UiNikkiDevice } from "../../store/types";
import { BentoCard } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import { BENTO_CONTAINER, BENTO_ITEM } from "../../theme/motion";
import { guessNikkiFixNav, isNikkiIssue, suggestNextLanIp } from "./nikkiHelpers";
import { RouterDevicePickerSheet } from "./RouterDevicePickerSheet";

interface FlatDeviceRow {
  memberIndex: number;
  memberId: string;
  memberName: string;
  memberEnabled: boolean;
  memberRole: "owner" | "member";
  deviceIndex: number;
  device: UiNikkiDevice;
}

interface BypassedDeviceEntry {
  key: string;
  lastMemberIndex: number;
  device: UiNikkiDevice;
}

function normalizeIp(ip: string): string {
  return String(ip || "").trim().split("/")[0];
}

function normalizeMac(mac: string): string {
  return String(mac || "").trim().toLowerCase().replace(/-/g, ":");
}

export const NikkiDevicesView: React.FC = () => {
  const {
    hasBridge,
    ui,
    validation,
    routerDevices,
    updateNikkiMember,
    updateUi,
    pushToast
  } = useForge();
  const members = ui.nikki.members;

  const [filterMemberId, setFilterMemberId] = useState<string>("all");
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [newMemberIndex, setNewMemberIndex] = useState<string>("0");
  const [newName, setNewName] = useState<string>("");
  const [newIp, setNewIp] = useState<string>(() => suggestNextLanIp(members, 100));
  const [newMac, setNewMac] = useState<string>("");
  const [newStaticDhcp, setNewStaticDhcp] = useState<boolean>(false);
  const [bypassedDevices, setBypassedDevices] = useState<BypassedDeviceEntry[]>([]);

  useEffect(() => {
    const idx = parseInt(newMemberIndex, 10);
    if (!Number.isFinite(idx) || !members[idx]) {
      setNewMemberIndex(members.length > 0 ? "0" : "");
    }
  }, [members, newMemberIndex]);

  const routerOnlineLookup = useMemo(() => {
    const byIp = new Map<string, boolean>();
    const byMac = new Map<string, boolean>();
    for (const d of routerDevices) {
      const ip = normalizeIp(d.ip);
      const mac = normalizeMac(d.mac);
      if (ip) byIp.set(ip, Boolean(d.online));
      if (mac) byMac.set(mac, Boolean(d.online));
    }
    return { byIp, byMac, hasData: routerDevices.length > 0 };
  }, [routerDevices]);

  const rows = useMemo<FlatDeviceRow[]>(() => {
    const list: FlatDeviceRow[] = [];
    members.forEach((m, memberIndex) => {
      m.devices.forEach((device, deviceIndex) => {
        list.push({
          memberIndex,
          memberId: m.id,
          memberName: m.name.trim() || m.id.trim() || `成员 ${memberIndex + 1}`,
          memberEnabled: m.enabled,
          memberRole: m.role,
          deviceIndex,
          device
        });
      });
    });
    return list;
  }, [members]);

  const visibleRows = useMemo(
    () =>
      filterMemberId === "all"
        ? rows
        : rows.filter((r) => String(r.memberIndex) === filterMemberId),
    [filterMemberId, rows]
  );

  const enabledDeviceCount = useMemo(
    () => rows.filter((r) => r.memberEnabled && r.device.ip.trim()).length,
    [rows]
  );

  const deviceIssues = useMemo(() => {
    const filterFn = (msg: string) => isNikkiIssue(msg) && guessNikkiFixNav(msg) === "nikki-devices";
    return {
      errors: validation.errors.filter(filterFn),
      warnings: validation.warnings.filter(filterFn)
    };
  }, [validation.errors, validation.warnings]);

  const handleQuickAdd = () => {
    const mIdx = parseInt(newMemberIndex, 10);
    const targetMember = Number.isFinite(mIdx) ? members[mIdx] : null;
    if (!targetMember) {
      pushToast({ level: "warn", title: "请先选择归属成员" });
      return;
    }
    const ipVal = newIp.trim() || suggestNextLanIp(members, targetMember.role === "owner" ? 100 : 210);
    const dev: UiNikkiDevice = {
      name:
        newName.trim() ||
        `${targetMember.name.trim() || targetMember.id.trim() || "Device"}-${targetMember.devices.length + 1}`,
      ip: ipVal,
      mac: newMac.trim(),
      staticDhcp: newStaticDhcp
    };
    const nextMembers = members.map((m, i) =>
      i === mIdx ? { ...m, devices: [...m.devices, dev] } : m
    );
    updateNikkiMember(mIdx, { devices: [...targetMember.devices, dev] });
    setNewName("");
    setNewMac("");
    setNewStaticDhcp(false);
    setNewIp(suggestNextLanIp(nextMembers, 100));
  };

  const handleUpdateDevice = (
    memberIndex: number,
    deviceIndex: number,
    patch: Partial<UiNikkiDevice>
  ) => {
    const target = members[memberIndex];
    if (!target) return;
    const nextDevices = target.devices.map((d, i) =>
      i === deviceIndex ? { ...d, ...patch } : d
    );
    updateNikkiMember(memberIndex, { devices: nextDevices });
  };

  const handleMoveDevice = (fromMemberIndex: number, deviceIndex: number, toMemberIndex: number) => {
    if (fromMemberIndex === toMemberIndex) return;
    updateUi((prev) => {
      const src = prev.nikki.members[fromMemberIndex];
      const dst = prev.nikki.members[toMemberIndex];
      if (!src || !dst || !src.devices[deviceIndex]) return prev;
      const moved = src.devices[deviceIndex];
      const nextMembers = prev.nikki.members.map((m, idx) => {
        if (idx === fromMemberIndex) {
          return { ...m, devices: m.devices.filter((_, i) => i !== deviceIndex) };
        }
        if (idx === toMemberIndex) {
          return { ...m, devices: [...m.devices, moved] };
        }
        return m;
      });
      return {
        ...prev,
        nikki: { ...prev.nikki, members: nextMembers }
      };
    });
  };

  const handleDeleteDevice = (memberIndex: number, deviceIndex: number) => {
    const target = members[memberIndex];
    if (!target) return;
    updateNikkiMember(memberIndex, {
      devices: target.devices.filter((_, i) => i !== deviceIndex)
    });
  };

  const handleToggleOutOfWhitelist = (row: FlatDeviceRow) => {
    const key = `${row.device.ip}|${row.device.mac}|${Date.now()}`;
    setBypassedDevices((prev) => [
      { key, lastMemberIndex: row.memberIndex, device: { ...row.device } },
      ...prev
    ]);
    handleDeleteDevice(row.memberIndex, row.deviceIndex);
    pushToast({
      level: "info",
      title: `已将「${row.device.name || row.device.ip}」移出代理白名单`,
      detail: "该设备现在将 100% 直连绕过；可随时重新拨动开关加入白名单。"
    });
  };

  const handleRestoreToWhitelist = (entry: BypassedDeviceEntry) => {
    const mIdx = members[entry.lastMemberIndex] ? entry.lastMemberIndex : 0;
    const target = members[mIdx];
    if (!target) return;
    updateNikkiMember(mIdx, { devices: [...target.devices, entry.device] });
    setBypassedDevices((prev) => prev.filter((item) => item.key !== entry.key));
    pushToast({
      level: "ok",
      title: `已将「${entry.device.name || entry.device.ip}」重新加入白名单`
    });
  };

  const isDeviceOnline = (dev: UiNikkiDevice, memberEnabled: boolean): boolean => {
    if (routerOnlineLookup.hasData) {
      const ipHit = routerOnlineLookup.byIp.get(normalizeIp(dev.ip));
      if (ipHit != null) return ipHit;
      const macHit = dev.mac ? routerOnlineLookup.byMac.get(normalizeMac(dev.mac)) : undefined;
      if (macHit != null) return macHit;
    }
    return memberEnabled && Boolean(dev.ip.trim());
  };

  return (
    <div className="space-y-3">
      {/* 1. 顶部白名单摘要与同步头 */}
      <BentoCard innerClassName="p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <ShieldCheck className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--mf-ink-primary)]">
              局域网白名单与隔离路由
            </h2>
            <Badge variant="success">
              <span className="h-1.5 w-1.5 rounded-full bg-success live-dot" />
              {enabledDeviceCount} 台白名单生效
            </Badge>
            <Badge variant="default">
              {ui.nikki.proxyMode === "tproxy" ? "纯内核 TPROXY" : "Redirect + TUN"}
            </Badge>
          </div>

          <Button variant="filled" size="sm" onClick={() => setPickerOpen(true)}>
            <Router className="h-3.5 w-3.5" />
            从路由器同步在线设备
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--mf-ink-secondary)]">
          <span>
            已登记设备按 <code className="font-mono text-[var(--mf-ink-primary)]">SUB-RULE (SRC-IP-CIDR)</code> 进入各自成员链；未登记设备 100% 旁路直连（顶层兜底 <code className="font-mono text-[var(--mf-ink-primary)]">MATCH,{ui.nikki.fallbackAction}</code>）。
          </span>
        </div>

        {!hasBridge && (
          <div className="flex items-center gap-2 rounded-[10px] border border-warning/25 bg-warning-container/45 px-3 py-1.5 text-[11.5px] text-on-warning-container">
            <MonitorOff className="h-3.5 w-3.5 text-warning shrink-0" />
            <span>
              当前为离线网页版：自动同步路由器在线设备需使用桌面版{" "}
              <code className="font-mono">MihomoForge.exe</code>，下方支持手动增删设备。
            </span>
          </div>
        )}
      </BentoCard>

      {/* 冲突与校验提示 */}
      {(deviceIssues.errors.length > 0 || deviceIssues.warnings.length > 0) && (
        <BentoCard
          innerClassName={cn(
            "p-3.5 space-y-2 text-xs",
            deviceIssues.errors.length > 0
              ? "bg-error-container/40 text-on-error-container"
              : "bg-warning-container/40 text-on-warning-container"
          )}
        >
          {deviceIssues.errors.length > 0 && (
            <div className="space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-error" />
                <span>设备 IP / MAC 冲突或格式错误 ({deviceIssues.errors.length})：</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11.5px]">
                {deviceIssues.errors.map((err, i) => (
                  <li key={`de-${i}`}>{err}</li>
                ))}
              </ul>
            </div>
          )}
          {deviceIssues.warnings.length > 0 && (
            <div className="space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                <span>设备提醒 ({deviceIssues.warnings.length})：</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11.5px]">
                {deviceIssues.warnings.map((w, i) => (
                  <li key={`dw-${i}`}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </BentoCard>
      )}

      {/* 2. 快速登记新白名单设备条 */}
      <BentoCard innerClassName="p-4 space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--mf-ink-primary)]">
          <MonitorSmartphone className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
          <span>登记新白名单设备</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[var(--mf-ink-secondary)] mb-1">归属成员</label>
            <Select
              aria-label="新增设备归属成员"
              value={newMemberIndex}
              onValueChange={setNewMemberIndex}
              options={members.map((m, idx) => ({
                value: String(idx),
                label: m.name.trim() || m.id.trim() || `成员 ${idx + 1}`
              }))}
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[var(--mf-ink-secondary)] mb-1">设备名称</label>
            <Input
              aria-label="新增设备名称"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Phone / PC"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-[var(--mf-ink-secondary)] mb-1">IPv4 / CIDR</label>
            <Input
              aria-label="新增设备 IP"
              mono
              value={newIp}
              onChange={(e) => setNewIp(e.target.value)}
              placeholder="192.168.10.100"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[var(--mf-ink-secondary)] mb-1">MAC（可选）</label>
            <Input
              aria-label="新增设备 MAC"
              mono
              value={newMac}
              onChange={(e) => setNewMac(e.target.value)}
              placeholder="aa:bb:cc:dd:ee:01"
            />
          </div>
          <div className="md:col-span-1 flex md:flex-col items-center md:items-start justify-between gap-1">
            <span className="text-[10.5px] text-[var(--mf-ink-secondary)]">静态 DHCP</span>
            <Switch
              aria-label="新增设备静态 DHCP"
              checked={newStaticDhcp}
              onCheckedChange={setNewStaticDhcp}
            />
          </div>
          <div className="md:col-span-2">
            <Button variant="filled" size="md" onClick={handleQuickAdd} className="w-full">
              <Plus className="h-4 w-4" />
              添加设备
            </Button>
          </div>
        </div>
      </BentoCard>

      {/* 3. 筛选条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-0.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
            全成员设备白名单 ({rows.length})
          </span>
          {bypassedDevices.length > 0 && (
            <Badge variant="outline">已临时移出 {bypassedDevices.length} 台</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant={filterMemberId === "all" ? "tonal" : "text"}
            size="sm"
            active={filterMemberId === "all"}
            onClick={() => setFilterMemberId("all")}
          >
            全部 ({rows.length})
          </Button>
          {members.map((m, idx) => (
            <Button
              key={`${m.id}-${idx}`}
              variant={filterMemberId === String(idx) ? "tonal" : "text"}
              size="sm"
              active={filterMemberId === String(idx)}
              onClick={() => setFilterMemberId(String(idx))}
            >
              {m.name.trim() || m.id.trim() || `成员 ${idx + 1}`} ({m.devices.length})
            </Button>
          ))}
        </div>
      </div>

      {/* 4. 单层液态玻璃设备卡片网格 */}
      {visibleRows.length === 0 && bypassedDevices.length === 0 ? (
        <BentoCard innerClassName="py-10 px-6 text-center space-y-1.5">
          <div className="text-xs font-medium text-[var(--mf-ink-primary)]">
            当前筛选下尚无白名单设备
          </div>
          <div className="text-[11.5px] text-[var(--mf-ink-muted)]">
            请使用上方「登记新白名单设备」快速添加，或点击「从路由器同步在线设备」一键勾选导入。
          </div>
        </BentoCard>
      ) : (
        <motion.section
          variants={BENTO_CONTAINER}
          initial="hidden"
          animate="show"
          className="grid grid-cols-1 lg:grid-cols-2 gap-3"
        >
          {visibleRows.map((row) => {
            const online = isDeviceOnline(row.device, row.memberEnabled);
            return (
              <motion.div key={`${row.memberIndex}-${row.deviceIndex}`} variants={BENTO_ITEM} className="flex">
                <BentoCard
                  className={cn("w-full", !row.memberEnabled && "opacity-65")}
                  innerClassName="p-4 space-y-3"
                >
                  {/* 卡片顶栏：在线状态点、设备标题、等宽 IP/MAC、白名单开关 */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "h-2 w-2 rounded-full shrink-0",
                            online ? "bg-success live-dot" : "bg-[var(--mf-ink-muted)]/50"
                          )}
                          title={online ? "白名单在线生效" : "离线或成员停用"}
                        />
                        <span className="text-[13.5px] font-semibold text-[var(--mf-ink-primary)] truncate">
                          {row.device.name.trim() || `${row.memberName}-${row.deviceIndex + 1}`}
                        </span>
                        <Badge variant={row.memberEnabled ? "primary" : "default"}>
                          归属：{row.memberName}
                        </Badge>
                        {row.device.staticDhcp && <Badge variant="success">静态 DHCP</Badge>}
                        {!row.memberEnabled && <Badge variant="warning">成员停用</Badge>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                        <span className="font-mono font-medium text-[var(--mf-ink-primary)]">
                          {row.device.ip.trim() || "未填 IP"}
                        </span>
                        {row.device.mac.trim() && (
                          <span className="font-mono text-[var(--mf-ink-muted)]">
                            {row.device.mac.trim()}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Switch
                        aria-label={`白名单开关 ${row.device.name || row.device.ip}`}
                        checked={true}
                        onCheckedChange={(checked) => {
                          if (!checked) handleToggleOutOfWhitelist(row);
                        }}
                      />
                      <span className="text-[10px] font-medium text-success">走代理</span>
                    </div>
                  </div>

                  {/* 内联编辑网格 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-[var(--mf-divider)]">
                    <div>
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        归属成员
                      </label>
                      <Select
                        aria-label={`设备 ${row.device.name || row.device.ip} 归属成员`}
                        value={String(row.memberIndex)}
                        onValueChange={(v) =>
                          handleMoveDevice(row.memberIndex, row.deviceIndex, parseInt(v, 10))
                        }
                        options={members.map((m, idx) => ({
                          value: String(idx),
                          label: m.name.trim() || m.id.trim() || `成员 ${idx + 1}`
                        }))}
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        设备名称
                      </label>
                      <Input
                        aria-label={`编辑设备名称 ${row.memberName}-${row.deviceIndex + 1}`}
                        value={row.device.name}
                        onChange={(e) =>
                          handleUpdateDevice(row.memberIndex, row.deviceIndex, { name: e.target.value })
                        }
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        IPv4 / CIDR
                      </label>
                      <Input
                        aria-label={`编辑设备 IP ${row.memberName}-${row.deviceIndex + 1}`}
                        mono
                        value={row.device.ip}
                        onChange={(e) =>
                          handleUpdateDevice(row.memberIndex, row.deviceIndex, { ip: e.target.value })
                        }
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        MAC 地址
                      </label>
                      <Input
                        aria-label={`编辑设备 MAC ${row.memberName}-${row.deviceIndex + 1}`}
                        mono
                        value={row.device.mac}
                        onChange={(e) =>
                          handleUpdateDevice(row.memberIndex, row.deviceIndex, { mac: e.target.value })
                        }
                        placeholder="可选"
                      />
                    </div>
                  </div>

                  {/* 底部操作行：静态 DHCP 开关 + 删除 */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--mf-divider)]">
                    <label className="inline-flex items-center gap-2 text-[11.5px] text-[var(--mf-ink-secondary)] cursor-pointer">
                      <Switch
                        aria-label={`切换设备静态 DHCP ${row.memberName}-${row.deviceIndex + 1}`}
                        checked={row.device.staticDhcp}
                        onCheckedChange={(v) =>
                          handleUpdateDevice(row.memberIndex, row.deviceIndex, { staticDhcp: v })
                        }
                      />
                      <span>绑定 OpenWrt 静态 DHCP 租约</span>
                    </label>

                    <Button
                      variant="text"
                      size="icon"
                      aria-label={`删除白名单设备 ${row.device.name || row.device.ip}`}
                      onClick={() => handleDeleteDevice(row.memberIndex, row.deviceIndex)}
                      className="text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container/40 h-8 w-8"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </BentoCard>
              </motion.div>
            );
          })}

          {/* 临时移出白名单的直连绕过设备卡片（可一键拨回） */}
          {bypassedDevices.map((entry) => (
            <motion.div key={entry.key} variants={BENTO_ITEM} className="flex">
              <BentoCard
                className="w-full opacity-75"
                innerClassName="p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-[var(--mf-ink-muted)]/50 shrink-0" />
                    <span className="text-[13.5px] font-semibold text-[var(--mf-ink-primary)] truncate">
                      {entry.device.name || entry.device.ip}
                    </span>
                    <Badge variant="default">直连绕过</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono text-[var(--mf-ink-muted)]">
                    <span>{entry.device.ip}</span>
                    {entry.device.mac && <span>{entry.device.mac}</span>}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Switch
                    aria-label={`重新加入白名单 ${entry.device.name || entry.device.ip}`}
                    checked={false}
                    onCheckedChange={(checked) => {
                      if (checked) handleRestoreToWhitelist(entry);
                    }}
                  />
                  <span className="text-[10px] text-[var(--mf-ink-muted)]">直连</span>
                </div>
              </BentoCard>
            </motion.div>
          ))}
        </motion.section>
      )}

      <RouterDevicePickerSheet
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        defaultMemberIndex={Number.isFinite(parseInt(newMemberIndex, 10)) ? parseInt(newMemberIndex, 10) : 0}
      />
    </div>
  );
};
