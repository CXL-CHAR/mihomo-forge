import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  FileJson,
  FolderSync,
  Laptop,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Router,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  UserCheck
} from "lucide-react";
import {
  NIKKI_MEMBER_GROUP_PRESETS,
  NIKKI_MEMBER_RULE_PRESETS
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import type {
  NikkiMemberImportMode,
  NikkiMemberRulePreset,
  UiNikkiDevice
} from "../../store/types";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import { M3_EMPHASIZED } from "../../theme/motion";
import {
  GROUP_PRESET_LABELS,
  RULE_PRESET_LABELS,
  suggestNextLanIp,
  summarizeImportedProject
} from "./nikkiHelpers";
import { RouterDevicePickerSheet } from "./RouterDevicePickerSheet";

interface NikkiMemberDrawerProps {
  index: number | null;
  onClose: () => void;
}

export const NikkiMemberDrawer: React.FC<NikkiMemberDrawerProps> = ({ index, onClose }) => {
  const {
    ui,
    nikkiOwnerUi,
    assembled,
    profileStore,
    activeProfileId,
    updateNikkiMember,
    importLocalProfileToMember,
    syncMemberFromLocalProfile,
    importJsonFileToMember,
    clearMemberImportedProfile,
    pushToast
  } = useForge();

  const member = index != null ? ui.nikki.members[index] ?? null : null;
  const isOwner = member?.role === "owner";
  const carrierId = nikkiOwnerUi.carrierProvider.trim();
  const hasImported = Boolean(member?.importedProject);
  const effectiveImportMode: NikkiMemberImportMode =
    member?.importMode === "providers-only" ? "providers-only" : "full";

  const [selectedProfileId, setSelectedProfileId] = useState<string>(activeProfileId);
  const [devicePickerOpen, setDevicePickerOpen] = useState(false);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!member) return;
    if (member.sourceProfileId && profileStore.items.some((x) => x.id === member.sourceProfileId)) {
      setSelectedProfileId(member.sourceProfileId);
    } else if (!profileStore.items.some((x) => x.id === selectedProfileId)) {
      setSelectedProfileId(activeProfileId || profileStore.items[0]?.id || "");
    }
  }, [activeProfileId, member, profileStore.items, selectedProfileId]);

  const profileOptions = useMemo(() => {
    return profileStore.items.map((item) => {
      const summary = summarizeImportedProject(
        item.id === activeProfileId ? assembled.project : item.data
      );
      const tag = item.id === activeProfileId ? " · 当前方案" : "";
      return {
        value: item.id,
        label: `${item.name}${tag} (${summary.providersCount} 订阅 / ${summary.rulesCount} 规则)`
      };
    });
  }, [activeProfileId, assembled.project, profileStore.items]);

  const importedSummary = useMemo(
    () => (member?.importedProject ? summarizeImportedProject(member.importedProject) : null),
    [member?.importedProject]
  );

  const availableProviders = useMemo(() => {
    const items: Array<{ id: string; label: string; isCarrier: boolean; hasDoh: boolean; isCustom?: boolean }> = [];
    for (const p of nikkiOwnerUi.providers) {
      const pid = p.id.trim();
      if (!pid) continue;
      items.push({
        id: pid,
        label: p.name.trim() ? `${p.name.trim()} (${pid})` : pid,
        isCarrier: Boolean(carrierId && pid === carrierId),
        hasDoh: Boolean(p.extraProxyDns && Object.keys(p.extraProxyDns).length > 0)
      });
    }
    if (nikkiOwnerUi.customNodes.length > 0) {
      items.push({
        id: "p_custom",
        label: `自建节点池 (p_custom · ${nikkiOwnerUi.customNodes.length} 个)`,
        isCarrier: false,
        hasDoh: false,
        isCustom: true
      });
    }
    return items;
  }, [carrierId, nikkiOwnerUi.customNodes.length, nikkiOwnerUi.providers]);

  const validProviderSet = useMemo(
    () => new Set(availableProviders.map((x) => x.id)),
    [availableProviders]
  );

  const orphanProviders = useMemo(
    () => (member ? member.providers.filter((pid) => !validProviderSet.has(pid)) : []),
    [member, validProviderSet]
  );

  const carrierHolderName = useMemo(() => {
    if (!carrierId) return "";
    const holder = ui.nikki.members.find(
      (m, i) => i !== index && !m.importedProject && m.providers.includes(carrierId)
    );
    return holder ? holder.name.trim() || holder.id.trim() || "其他成员" : "";
  }, [carrierId, index, ui.nikki.members]);

  const toggleProvider = (pid: string) => {
    if (!member || index == null) return;
    const selected = member.providers.includes(pid);
    if (!selected && carrierId && pid === carrierId && (!isOwner || carrierHolderName)) {
      return;
    }
    const next = selected
      ? member.providers.filter((x) => x !== pid)
      : [...member.providers, pid];
    updateNikkiMember(index, { providers: next });
  };

  const handleImportLocal = () => {
    if (!member || index == null || !selectedProfileId) return;
    importLocalProfileToMember(index, selectedProfileId, effectiveImportMode);
  };

  const handleJsonUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file || !member || index == null) return;
    try {
      const text = await file.text();
      importJsonFileToMember(index, text, file.name, effectiveImportMode);
    } catch (err) {
      pushToast({
        level: "error",
        title: "读取工程 JSON 文件失败",
        detail: err instanceof Error ? err.message : String(err)
      });
    }
  };

  const handleAddDevice = () => {
    if (!member || index == null) return;
    const nextIp = suggestNextLanIp(ui.nikki.members, isOwner ? 100 : 210);
    const nextDevice: UiNikkiDevice = {
      name: `${member.name.trim() || member.id.trim() || "Device"}-${member.devices.length + 1}`,
      ip: nextIp,
      mac: "",
      staticDhcp: false
    };
    updateNikkiMember(index, { devices: [...member.devices, nextDevice] });
  };

  const handleUpdateDevice = (devIdx: number, patch: Partial<UiNikkiDevice>) => {
    if (!member || index == null) return;
    const nextDevices = member.devices.map((d, i) => (i === devIdx ? { ...d, ...patch } : d));
    updateNikkiMember(index, { devices: nextDevices });
  };

  const handleRemoveDevice = (devIdx: number) => {
    if (!member || index == null) return;
    updateNikkiMember(index, { devices: member.devices.filter((_, i) => i !== devIdx) });
  };

  const slugInvalid = Boolean(
    member && (!member.id.trim() || !/^[a-zA-Z0-9_-]+$/.test(member.id.trim()))
  );

  const showPresetSelectors = !hasImported || effectiveImportMode === "providers-only";

  return (
    <Sheet
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        member
          ? `编辑${isOwner ? "主用户" : "成员"} · ${member.name.trim() || member.id.trim() || `#${(index ?? 0) + 1}`}`
          : "编辑成员"
      }
      subtitle="支持一键绑定本地保存的 Mihomo Forge 方案、导入工程 JSON，或手动勾选当前工程订阅；节点池与规则链与其他成员严格隔离。"
      width="xl"
      footer={
        <Button variant="filled" onClick={onClose}>
          完成
        </Button>
      }
    >
      {member && index != null && (
        <div className="space-y-3.5">
          {/* 分区 1：成员基础信息 */}
          <section className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
                <h3 className="text-xs font-semibold text-[var(--mf-ink-primary)]">成员基础信息</h3>
              </div>
              <Badge variant={isOwner ? "primary" : "default"}>
                {isOwner ? "主用户 (owner)" : "隔离成员 (member)"}
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="nikki-member-name"
                  className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1"
                >
                  成员名称
                </label>
                <Input
                  id="nikki-member-name"
                  aria-label="成员名称"
                  value={member.name}
                  onChange={(e) => updateNikkiMember(index, { name: e.target.value })}
                  placeholder={isOwner ? "我" : "室友 A"}
                />
              </div>

              <div>
                <label
                  htmlFor="nikki-member-id"
                  className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1"
                >
                  成员标识 (Slug ID)
                </label>
                <Input
                  id="nikki-member-id"
                  aria-label="成员标识"
                  mono
                  value={member.id}
                  onChange={(e) => updateNikkiMember(index, { id: e.target.value })}
                  placeholder={isOwner ? "me" : "roommate_a"}
                />
                <p
                  className={cn(
                    "mt-1 text-[11px]",
                    slugInvalid ? "text-error" : "text-[var(--mf-ink-muted)]"
                  )}
                >
                  {slugInvalid
                    ? "仅支持字母、数字、下划线或连字符（^[a-zA-Z0-9_-]+$）"
                    : `将生成 sub-rules.user_${member.id.trim() || "id"}`}
                </p>
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 pt-2.5 border-t border-[var(--mf-divider)] text-xs cursor-pointer">
              <div>
                <div className="font-medium text-[var(--mf-ink-primary)]">启用该成员</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  关闭后该成员设备不会加入 Nikki 代理白名单（lan_access_control）与 SUB-RULE
                </div>
              </div>
              <Switch
                aria-label="启用该成员"
                checked={member.enabled}
                onCheckedChange={(v) => updateNikkiMember(index, { enabled: v })}
              />
            </label>
          </section>

          {/* 分区 2：成员方案来源 */}
          <section className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderSync className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
                <h3 className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                  从本地存档导入 / 成员方案来源
                </h3>
              </div>
              <Badge variant={hasImported ? "primary" : "outline"}>
                {hasImported
                  ? member.sourceProfileId
                    ? "已绑定本地方案"
                    : "已导入工程 JSON"
                  : "手动勾选当前方案订阅"}
              </Badge>
            </div>

            {/* 导入控制栏 */}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-7">
                  <label className="block text-[11px] font-medium text-[var(--mf-ink-secondary)] mb-1">
                    从本地保存的 Mihomo Forge 方案导入
                  </label>
                  <Select
                    aria-label="选择本地保存方案"
                    value={selectedProfileId}
                    onValueChange={setSelectedProfileId}
                    options={profileOptions}
                  />
                </div>
                <div className="sm:col-span-5 flex flex-wrap gap-1.5">
                  <Button
                    variant="filled"
                    size="sm"
                    onClick={handleImportLocal}
                    disabled={!selectedProfileId}
                    className="flex-1"
                  >
                    <FolderSync className="h-3.5 w-3.5" />
                    导入此方案
                  </Button>
                  <input
                    ref={jsonInputRef}
                    type="file"
                    accept=".json"
                    aria-label="为成员导入工程 JSON 文件"
                    className="hidden"
                    onChange={handleJsonUpload}
                  />
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => jsonInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入 JSON
                  </Button>
                </div>
              </div>

              {/* 已导入方案预览 + 完整方案 / 仅订阅源 模式对比卡 */}
              <AnimatePresence mode="wait">
                {hasImported && importedSummary && (
                  <motion.div
                    key="imported-preview"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2, ease: M3_EMPHASIZED }}
                    className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-3 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <FileJson className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
                          <span className="text-xs font-semibold text-[var(--mf-ink-primary)] truncate">
                            {member.sourceProfileName || "已导入工程快照"}
                          </span>
                          <Badge variant="default">
                            {`${importedSummary.providersCount} 订阅 · ${importedSummary.customNodesCount} 自建 · ${importedSummary.groupsCount} 分组 · ${importedSummary.rulesCount} 规则`}
                          </Badge>
                          {importedSummary.hasDoh && (
                            <Badge variant="success">
                              <Lock className="h-2.5 w-2.5" />
                              含专属 DoH
                            </Badge>
                          )}
                        </div>
                        {importedSummary.providers.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {importedSummary.providers.map((p) => (
                              <Badge key={p.id} variant={p.isCarrier ? "primary" : "outline"}>
                                {p.name}
                                {p.isCarrier ? " · 主订阅" : ""}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {member.sourceProfileId && (
                          <Button
                            variant="outlined"
                            size="sm"
                            onClick={() => syncMemberFromLocalProfile(index)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            同步最新
                          </Button>
                        )}
                        <Button
                          variant="text"
                          size="sm"
                          onClick={() => clearMemberImportedProfile(index)}
                          className="text-error hover:bg-error-container/40"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          解除导入
                        </Button>
                      </div>
                    </div>

                    {/* 导入模式切换 */}
                    <div className="space-y-2 pt-2.5 border-t border-[var(--mf-divider)]">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[var(--mf-ink-primary)]">
                          导入模式 (importMode)
                        </span>
                        <span className="text-[10.5px] text-[var(--mf-ink-muted)]">
                          可随时无损切换，无需重新导入
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          aria-pressed={effectiveImportMode === "full"}
                          onClick={() => updateNikkiMember(index, { importMode: "full" })}
                          className={cn(
                            "rounded-[10px] border p-2.5 text-left transition-all cursor-pointer",
                            effectiveImportMode === "full"
                              ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                              : "border-[var(--mf-divider)] bg-transparent hover:bg-[var(--mf-nav-hover-bg)]"
                          )}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--mf-ink-primary)]">
                              <Sparkles className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
                              完整导入方案（推荐）
                            </span>
                            {effectiveImportMode === "full" && <Badge variant="primary">当前</Badge>}
                          </div>
                          <p className="mt-1 text-[11px] text-[var(--mf-ink-muted)] leading-relaxed">
                            订阅 + 专属地区/自定义分组 + 完整分流规则，自动命名空间防冲突。
                          </p>
                        </button>

                        <button
                          type="button"
                          aria-pressed={effectiveImportMode === "providers-only"}
                          onClick={() => updateNikkiMember(index, { importMode: "providers-only" })}
                          className={cn(
                            "rounded-[10px] border p-2.5 text-left transition-all cursor-pointer",
                            effectiveImportMode === "providers-only"
                              ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)]"
                              : "border-[var(--mf-divider)] bg-transparent hover:bg-[var(--mf-nav-hover-bg)]"
                          )}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--mf-ink-primary)]">
                              <Layers className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
                              仅导入订阅源
                            </span>
                            {effectiveImportMode === "providers-only" && (
                              <Badge variant="primary">当前</Badge>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] text-[var(--mf-ink-muted)] leading-relaxed">
                            仅提取该方案的机场订阅与自建节点，配合下方轻量分组/规则模板。
                          </p>
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 未导入方案时，显示手动勾选当前工程订阅池 */}
            {!hasImported && (
              <div className="space-y-2 pt-2.5 border-t border-[var(--mf-divider)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--mf-ink-primary)]">
                    手动勾选当前工程的机场订阅（节点池严格隔离）
                  </span>
                  <Badge variant="outline">已选 {member.providers.length} 项</Badge>
                </div>

                {availableProviders.length === 0 ? (
                  <div className="rounded-[10px] border border-dashed border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-3.5 text-xs text-[var(--mf-ink-muted)]">
                    当前工程还没有可用的机场订阅。你可以切回「客户端」添加订阅，或直接从上方导入其他本地保存方案 / 工程 JSON。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {availableProviders.map((prov) => {
                      const checked = member.providers.includes(prov.id);
                      const blockedNonOwnerCarrier = prov.isCarrier && !isOwner && !checked;
                      const blockedOtherHolder =
                        prov.isCarrier && Boolean(carrierHolderName) && !checked;
                      const disabled = blockedNonOwnerCarrier || blockedOtherHolder;

                      return (
                        <button
                          key={prov.id}
                          type="button"
                          disabled={disabled}
                          aria-pressed={checked}
                          onClick={() => toggleProvider(prov.id)}
                          className={cn(
                            "flex items-start justify-between gap-2.5 rounded-[10px] border p-2.5 text-left transition-all",
                            checked
                              ? "border-[var(--mf-ink-primary)] bg-[var(--mf-nav-active-bg)] text-[var(--mf-ink-primary)]"
                              : "border-[var(--mf-divider)] bg-[var(--mf-card-bg)] text-[var(--mf-ink-primary)] hover:bg-[var(--mf-nav-hover-bg)]",
                            disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                          )}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold truncate">{prov.label}</span>
                              {prov.isCarrier && <Badge variant="primary">主载体</Badge>}
                              {prov.hasDoh && <Badge variant="success">DoH</Badge>}
                            </div>
                            {prov.isCarrier && !isOwner && (
                              <div className="text-[10.5px] text-warning flex items-center gap-1">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>
                                  {checked
                                    ? "非主用户不建议绑定主载体，点击取消"
                                    : "单主载体限制：主载体顶层 proxies 仅限主用户持有"}
                                </span>
                              </div>
                            )}
                            {prov.isCarrier && isOwner && (
                              <div className="text-[10.5px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                                <ShieldCheck className="h-3 w-3 shrink-0 text-success" />
                                <span>主载体节点将通过 include-all-proxies 仅注入主用户组</span>
                              </div>
                            )}
                          </div>
                          <span
                            className={cn(
                              "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border text-[10px] font-bold",
                              checked
                                ? "border-[var(--mf-ink-primary)] bg-[var(--mf-ink-primary)] text-[var(--mf-btn-on-primary)]"
                                : "border-[var(--mf-ink-muted)]/40 bg-transparent"
                            )}
                          >
                            {checked ? "✓" : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {orphanProviders.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-warning-container/45 px-3 py-2 text-[11px] text-on-warning-container">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                    <span>检测到已失效的订阅引用（点击移除）：</span>
                    {orphanProviders.map((pid) => (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => toggleProvider(pid)}
                        className="rounded-full bg-warning-container px-2 py-0.5 font-mono hover:brightness-95 cursor-pointer"
                      >
                        {pid} ×
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 分区 3：策略分组与分流规则 */}
          <section className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
              <h3 className="text-xs font-semibold text-[var(--mf-ink-primary)]">策略分组与分流规则</h3>
            </div>

            <AnimatePresence mode="wait">
              {showPresetSelectors ? (
                <motion.div
                  key="preset-selectors"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                >
                  <div>
                    <label className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1">
                      策略分组形态 (groupPreset)
                    </label>
                    {isOwner ? (
                      <div className="flex h-9 items-center rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 text-xs text-[var(--mf-ink-muted)]">
                        主用户完整分组 (owner-full · 已锁定)
                      </div>
                    ) : (
                      <Select
                        aria-label="策略分组形态"
                        value={member.groupPreset === "regions" ? "regions" : "simple"}
                        onValueChange={(v) =>
                          updateNikkiMember(index, {
                            groupPreset: v === "regions" ? "regions" : "simple"
                          })
                        }
                        options={NIKKI_MEMBER_GROUP_PRESETS.map((preset) => ({
                          value: preset,
                          label: GROUP_PRESET_LABELS[preset]
                        }))}
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1">
                      分流规则预设 (rulePreset)
                    </label>
                    {isOwner ? (
                      <div className="flex h-9 items-center rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 text-xs text-[var(--mf-ink-muted)]">
                        主用户完整规则链 (owner-full · 已锁定)
                      </div>
                    ) : (
                      <Select
                        aria-label="分流规则预设"
                        value={
                          member.rulePreset === "owner-full" ? "cn-direct" : member.rulePreset
                        }
                        onValueChange={(v) =>
                          updateNikkiMember(index, {
                            rulePreset: v as NikkiMemberRulePreset
                          })
                        }
                        options={NIKKI_MEMBER_RULE_PRESETS.map((preset) => ({
                          value: preset,
                          label: RULE_PRESET_LABELS[preset]
                        }))}
                      />
                    )}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="full-mode-note"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="flex items-start gap-2.5 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2.5 text-xs text-[var(--mf-ink-secondary)]"
                >
                  <Layers className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-[var(--mf-ink-primary)]">
                      已启用完整导入模式：自动使用该方案的完整策略分组与分流规则
                    </div>
                    <div className="text-[11px] text-[var(--mf-ink-muted)] mt-0.5 leading-relaxed">
                      编译时引擎自动为该成员的订阅与分组加上独立前缀命名空间，所有{" "}
                      <code className="font-mono">sub-rules.user_{member.id.trim() || "id"}</code>{" "}
                      目标自动重映射，重复的 <code className="font-mono">rule-providers</code>{" "}
                      自动去重复用。
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <label className="flex items-center justify-between gap-3 pt-2.5 border-t border-[var(--mf-divider)] text-xs cursor-pointer">
              <div>
                <div className="font-medium text-[var(--mf-ink-primary)]">入口组内置 DIRECT 软开关</div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  在 Zashboard 面板中可一键将该成员切为直连（无需登录路由器修改配置）
                </div>
              </div>
              <Switch
                aria-label="入口组内置 DIRECT 软开关"
                checked={member.includeDirectToggle}
                onCheckedChange={(v) => updateNikkiMember(index, { includeDirectToggle: v })}
              />
            </label>
          </section>

          {/* 分区 4：局域网设备白名单 */}
          <section className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
                <h3 className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                  局域网设备白名单 ({member.devices.length})
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="outlined" size="sm" onClick={() => setDevicePickerOpen(true)}>
                  <Router className="h-3.5 w-3.5" />
                  从路由器同步在线设备
                </Button>
                <Button variant="tonal" size="sm" onClick={handleAddDevice}>
                  <Plus className="h-3.5 w-3.5" />
                  添加设备
                </Button>
              </div>
            </div>

            {member.devices.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-4 text-center space-y-2">
                <div className="text-xs text-[var(--mf-ink-muted)]">
                  尚未登记任何局域网设备 IPv4 / CIDR，也可在「设备与白名单」页统一管理。
                </div>
                <Button variant="outlined" size="sm" onClick={handleAddDevice}>
                  <Plus className="h-3.5 w-3.5" />
                  添加首台设备
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {member.devices.map((dev, devIdx) => (
                  <div
                    key={devIdx}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-3"
                  >
                    <div className="md:col-span-3">
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        设备名称
                      </label>
                      <Input
                        aria-label={`设备 ${devIdx + 1} 名称`}
                        value={dev.name}
                        onChange={(e) => handleUpdateDevice(devIdx, { name: e.target.value })}
                        placeholder="Phone / Laptop"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        IPv4 / CIDR
                      </label>
                      <Input
                        aria-label={`设备 ${devIdx + 1} IP`}
                        mono
                        value={dev.ip}
                        onChange={(e) => handleUpdateDevice(devIdx, { ip: e.target.value })}
                        placeholder="192.168.10.100"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-[10.5px] text-[var(--mf-ink-secondary)] mb-1">
                        MAC 地址（可选）
                      </label>
                      <Input
                        aria-label={`设备 ${devIdx + 1} MAC`}
                        mono
                        value={dev.mac}
                        onChange={(e) => handleUpdateDevice(devIdx, { mac: e.target.value })}
                        placeholder="aa:bb:cc:dd:ee:01"
                      />
                    </div>
                    <div className="md:col-span-2 flex md:flex-col items-center md:items-start justify-between gap-1 pt-1 md:pt-0">
                      <span className="text-[10.5px] text-[var(--mf-ink-secondary)]">静态 DHCP</span>
                      <Switch
                        aria-label={`设备 ${devIdx + 1} 静态 DHCP`}
                        checked={dev.staticDhcp}
                        onCheckedChange={(v) => handleUpdateDevice(devIdx, { staticDhcp: v })}
                      />
                    </div>
                    <div className="md:col-span-1 flex justify-end">
                      <Button
                        variant="text"
                        size="icon"
                        aria-label={`删除设备 ${dev.name || dev.ip || devIdx + 1}`}
                        onClick={() => handleRemoveDevice(devIdx)}
                        className="text-[var(--mf-ink-muted)] hover:text-error hover:bg-error-container/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      <RouterDevicePickerSheet
        open={devicePickerOpen}
        onOpenChange={setDevicePickerOpen}
        defaultMemberIndex={index ?? 0}
      />
    </Sheet>
  );
};
