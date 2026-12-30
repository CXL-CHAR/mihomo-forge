import React, { useMemo, useState } from "react";
import { Check, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import {
  BUILTIN_RULE_PROVIDER_IDS,
  COMMUNITY_RULE_PROVIDER_PRESETS,
  DEFAULT_GHPROXY_PREFIX,
  parseImportedRuleProviderBlocks,
  removeImportedRuleProvider,
  rewriteImportedRuleProvidersMirror,
  rewriteRuleProviderMirrorUrl,
  RULE_MIRROR_PRESETS,
  RULE_SET_BEHAVIORS,
  RULE_SET_FORMATS,
  updateImportedRuleProvider,
  type RuleMirrorPresetId
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import type { UiCustomRuleProvider, UiRuleItem } from "../../store/types";
import { Sheet } from "../../components/ui/Sheet";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import { extractNestedRuleSetNames, renameRuleSetInRaw } from "./ruleHelpers";

interface RuleProvidersDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenBatchImport?: () => void;
}

interface CustomEditDraft {
  originalName: string;
  name: string;
  behavior: UiCustomRuleProvider["behavior"];
  format: UiCustomRuleProvider["format"];
  url: string;
  interval: string;
}

interface ImportedEditDraft {
  name: string;
  behavior: UiCustomRuleProvider["behavior"];
  format: UiCustomRuleProvider["format"];
  url: string;
  interval: string;
}

type BuiltinRuleSource = {
  base: "fastly" | "jsdelivr" | "github" | "custom";
  custom: string;
};

const METACUBEX_PROBE_SUFFIX = "geosite/cn.mrs";
const METACUBEX_RAW_GEO_BASE =
  "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/";
const METACUBEX_RAW_PROBE_URL = `${METACUBEX_RAW_GEO_BASE}${METACUBEX_PROBE_SUFFIX}`;

const MIRROR_SHORT_LABELS: Record<RuleMirrorPresetId, string> = {
  fastly: "Fastly jsDelivr",
  jsdelivr: "jsDelivr CDN",
  github: "GitHub Raw 直连",
  ghproxy: "GHProxy 加速",
  custom: "自定义镜像前缀"
};

function computeBuiltinRuleSource(
  mirrorId: RuleMirrorPresetId,
  prefix: string
): BuiltinRuleSource | null {
  if (mirrorId === "fastly" || mirrorId === "jsdelivr" || mirrorId === "github") {
    return { base: mirrorId, custom: "" };
  }
  const trimmed = prefix.trim();
  const effectivePrefix = mirrorId === "ghproxy" ? trimmed || DEFAULT_GHPROXY_PREFIX : trimmed;
  if (!/^https?:\/\/\S+$/i.test(effectivePrefix)) {
    return null;
  }
  const probe = rewriteRuleProviderMirrorUrl(METACUBEX_RAW_PROBE_URL, mirrorId, effectivePrefix);
  let customBase = "";
  if (probe.supported && probe.url.endsWith(METACUBEX_PROBE_SUFFIX)) {
    customBase = probe.url.slice(0, -METACUBEX_PROBE_SUFFIX.length);
  } else {
    const normalizedPrefix = effectivePrefix.endsWith("/")
      ? effectivePrefix
      : `${effectivePrefix}/`;
    customBase = `${normalizedPrefix}${METACUBEX_RAW_GEO_BASE}`;
  }
  if (!/^https?:\/\/\S+$/i.test(customBase) || !customBase.endsWith("/")) {
    return null;
  }
  return { base: "custom", custom: customBase };
}

function formatCurrentRuleSourceLabel(rs?: BuiltinRuleSource): string {
  const base = rs?.base || "fastly";
  if (base === "fastly") return "Fastly jsDelivr";
  if (base === "jsdelivr") return "jsDelivr CDN";
  if (base === "github") return "GitHub Raw 直连";
  const custom = (rs?.custom || "").trim();
  if (!custom) return "自定义镜像";
  try {
    const u = new URL(custom);
    return `自定义 (${u.host})`;
  } catch {
    return "自定义镜像";
  }
}

function renameRuleSetItems(
  items: UiRuleItem[],
  oldName: string,
  newName: string
): { items: UiRuleItem[]; updatedCount: number } {
  let updatedCount = 0;
  const next = items.map((it) => {
    const res = renameRuleSetInRaw(it.raw, oldName, newName);
    if (!res.changed) return it;
    updatedCount++;
    return { ...it, raw: res.raw, modified: true };
  });
  return { items: next, updatedCount };
}

export const RuleProvidersDrawer: React.FC<RuleProvidersDrawerProps> = ({
  open,
  onOpenChange,
  onOpenBatchImport
}) => {
  const { ui, updateUi, pushToast } = useForge();
  const [name, setName] = useState("");
  const [behavior, setBehavior] = useState<UiCustomRuleProvider["behavior"]>("domain");
  const [format, setFormat] = useState<UiCustomRuleProvider["format"]>("mrs");
  const [url, setUrl] = useState("");
  const [interval, setInterval] = useState("86400");

  // Inline editing states
  const [editingCustom, setEditingCustom] = useState<CustomEditDraft | null>(null);
  const [editingImported, setEditingImported] = useState<ImportedEditDraft | null>(null);

  // One-click mirror switcher states
  const [mirrorId, setMirrorId] = useState<RuleMirrorPresetId>("fastly");
  const [ghproxyPrefix, setGhproxyPrefix] = useState(DEFAULT_GHPROXY_PREFIX);
  const [customMirrorPrefix, setCustomMirrorPrefix] = useState("");
  const [syncBuiltin, setSyncBuiltin] = useState(true);
  const [rewriteExisting, setRewriteExisting] = useState(true);

  const importedBlocks = useMemo(
    () => parseImportedRuleProviderBlocks(ui.ruleProviders),
    [ui.ruleProviders]
  );

  const referencedSets = useMemo(() => {
    const set = new Set<string>();
    for (const it of ui.ruleItems) {
      for (const nm of extractNestedRuleSetNames(it.raw)) set.add(nm);
    }
    return set;
  }, [ui.ruleItems]);

  const activeMirrorPrefix = useMemo(() => {
    if (mirrorId === "ghproxy") return ghproxyPrefix.trim() || DEFAULT_GHPROXY_PREFIX;
    if (mirrorId === "custom") return customMirrorPrefix.trim();
    return "";
  }, [mirrorId, ghproxyPrefix, customMirrorPrefix]);

  const selectedMirrorPreset = useMemo(
    () => RULE_MIRROR_PRESETS.find((p) => p.id === mirrorId) || RULE_MIRROR_PRESETS[0],
    [mirrorId]
  );

  const mirrorPreview = useMemo(() => {
    const prefixInvalid =
      (mirrorId === "ghproxy" && !/^https?:\/\/\S+$/i.test(activeMirrorPrefix)) ||
      (mirrorId === "custom" && !/^https?:\/\/\S+$/i.test(activeMirrorPrefix));

    const nextBuiltinSource = prefixInvalid
      ? null
      : computeBuiltinRuleSource(mirrorId, activeMirrorPrefix);

    let customChangedCount = 0;
    let customUnsupportedCount = 0;
    const nextCustomList = ui.customRuleProviders.map((rp) => {
      if (prefixInvalid) return rp;
      const res = rewriteRuleProviderMirrorUrl(rp.url, mirrorId, activeMirrorPrefix);
      if (!res.supported) customUnsupportedCount++;
      if (res.changed) {
        customChangedCount++;
        return { ...rp, url: res.url };
      }
      return rp;
    });

    const importedResult = prefixInvalid
      ? { text: ui.ruleProviders, changedCount: 0, matchedCount: 0 }
      : rewriteImportedRuleProvidersMirror(ui.ruleProviders, mirrorId, activeMirrorPrefix);

    const importedWithUrlCount = importedBlocks.filter((b) => Boolean(b.url)).length;
    const importedUnsupportedCount = Math.max(0, importedWithUrlCount - importedResult.matchedCount);

    const curBase = ui.ruleSource?.base || "fastly";
    const curCustom = (ui.ruleSource?.custom || "").trim();
    const builtinChanged = Boolean(
      nextBuiltinSource &&
        (curBase !== nextBuiltinSource.base || curCustom !== nextBuiltinSource.custom)
    );

    const rewrittenCount = customChangedCount + importedResult.changedCount;
    const skippedUnsupportedCount = customUnsupportedCount + importedUnsupportedCount;

    return {
      prefixInvalid,
      nextBuiltinSource,
      builtinChanged,
      nextCustomList,
      importedResult,
      rewrittenCount,
      skippedUnsupportedCount
    };
  }, [
    activeMirrorPrefix,
    importedBlocks,
    mirrorId,
    ui.customRuleProviders,
    ui.ruleProviders,
    ui.ruleSource
  ]);

  const handleApplyMirrorSwitch = () => {
    if (!syncBuiltin && !rewriteExisting) {
      pushToast({ level: "warn", title: "请至少开启一项要切换的范围" });
      return;
    }
    if (mirrorPreview.prefixInvalid) {
      pushToast({ level: "error", title: "镜像前缀必须以 http:// 或 https:// 开头" });
      return;
    }

    const willUpdateBuiltin = Boolean(syncBuiltin && mirrorPreview.nextBuiltinSource);
    const willRewriteExisting = rewriteExisting;
    const builtinChanged = willUpdateBuiltin && mirrorPreview.builtinChanged;
    const rewrittenCount = willRewriteExisting ? mirrorPreview.rewrittenCount : 0;

    setEditingCustom(null);
    setEditingImported(null);

    updateUi((prev) => ({
      ...prev,
      ...(willUpdateBuiltin && mirrorPreview.nextBuiltinSource
        ? { ruleSource: mirrorPreview.nextBuiltinSource }
        : {}),
      ...(willRewriteExisting
        ? {
            customRuleProviders: mirrorPreview.nextCustomList,
            ruleProviders: mirrorPreview.importedResult.text
          }
        : {})
    }));

    if (!builtinChanged && rewrittenCount === 0) {
      pushToast({
        level: "info",
        title: "所有选中规则集已使用该镜像源，无需改写"
      });
      return;
    }

    if (builtinChanged && rewrittenCount > 0) {
      pushToast({
        level: "ok",
        title: `已切换镜像源：更新内置规则源并改写 ${rewrittenCount} 个规则集链接`
      });
    } else if (builtinChanged) {
      pushToast({
        level: "ok",
        title: `已切换镜像源：更新内置 ${BUILTIN_RULE_PROVIDER_IDS.length} 个规则集源`
      });
    } else {
      pushToast({
        level: "ok",
        title: `已切换镜像源：改写 ${rewrittenCount} 个规则集链接`
      });
    }
  };

  const handleAddCustom = () => {
    const safeName = name.trim();
    const safeInterval = interval.trim() || "86400";
    if (!/^[a-zA-Z0-9_]+$/.test(safeName)) {
      pushToast({ level: "error", title: "规则集名称只能含字母、数字或下划线" });
      return;
    }
    if (BUILTIN_RULE_PROVIDER_IDS.includes(safeName) || safeName.startsWith("imp_")) {
      pushToast({ level: "error", title: "名称不能与内置规则集重名或以 imp_ 开头" });
      return;
    }
    if (!/^https?:\/\//i.test(url.trim())) {
      pushToast({ level: "error", title: "规则集 URL 必须以 http:// 或 https:// 开头" });
      return;
    }
    if (!/^\d+$/.test(safeInterval) || Number(safeInterval) <= 0) {
      pushToast({ level: "error", title: "更新间隔必须是正整数（秒）" });
      return;
    }
    if (
      ui.customRuleProviders.some((x) => x.name === safeName) ||
      importedBlocks.some((b) => b.name === safeName)
    ) {
      pushToast({ level: "error", title: `规则集「${safeName}」已存在` });
      return;
    }
    updateUi((prev) => ({
      ...prev,
      customRuleProviders: [
        ...prev.customRuleProviders,
        { name: safeName, behavior, format, url: url.trim(), interval: safeInterval }
      ]
    }));
    setName("");
    setUrl("");
    pushToast({ level: "ok", title: `已添加规则集 ${safeName}` });
  };

  const handleSaveCustomEdit = () => {
    if (!editingCustom) return;
    const oldName = editingCustom.originalName;
    const safeName = editingCustom.name.trim();
    const safeUrl = editingCustom.url.trim();
    const safeInterval = editingCustom.interval.trim() || "86400";

    if (!/^[a-zA-Z0-9_]+$/.test(safeName)) {
      pushToast({ level: "error", title: "规则集名称只能含字母、数字或下划线" });
      return;
    }
    if (BUILTIN_RULE_PROVIDER_IDS.includes(safeName) || safeName.startsWith("imp_")) {
      pushToast({ level: "error", title: "名称不能与内置规则集重名或以 imp_ 开头" });
      return;
    }
    if (
      ui.customRuleProviders.some(
        (x) => x.name === safeName && x.name !== oldName
      )
    ) {
      pushToast({ level: "error", title: `自定义规则集「${safeName}」已存在` });
      return;
    }
    if (!/^https?:\/\//i.test(safeUrl)) {
      pushToast({ level: "error", title: "规则集 URL 必须以 http:// 或 https:// 开头" });
      return;
    }
    if (!/^\d+$/.test(safeInterval) || Number(safeInterval) <= 0) {
      pushToast({ level: "error", title: "更新间隔必须是正整数（秒）" });
      return;
    }

    const renamed = oldName !== safeName;
    const renamedRules = renamed
      ? renameRuleSetItems(ui.ruleItems, oldName, safeName)
      : { items: ui.ruleItems, updatedCount: 0 };

    updateUi((prev) => ({
      ...prev,
      customRuleProviders: prev.customRuleProviders.map((rp) =>
        rp.name === oldName
          ? {
              name: safeName,
              behavior: editingCustom.behavior,
              format: editingCustom.format,
              url: safeUrl,
              interval: safeInterval
            }
          : rp
      ),
      ...(renamed
        ? { ruleItems: renameRuleSetItems(prev.ruleItems, oldName, safeName).items }
        : {})
    }));

    setEditingCustom(null);
    if (renamed && renamedRules.updatedCount > 0) {
      pushToast({
        level: "ok",
        title: `已更新规则集 ${oldName} → ${safeName}（同步 ${renamedRules.updatedCount} 条 RULE-SET 引用）`
      });
    } else if (renamed) {
      pushToast({ level: "ok", title: `已更新规则集 ${oldName} → ${safeName}` });
    } else {
      pushToast({ level: "ok", title: `已更新规则集 ${safeName}` });
    }
  };

  const handleSaveImportedEdit = () => {
    if (!editingImported) return;
    const safeUrl = editingImported.url.trim();
    const safeInterval = editingImported.interval.trim() || "86400";

    if (!/^https?:\/\//i.test(safeUrl)) {
      pushToast({ level: "error", title: "规则集 URL 必须以 http:// 或 https:// 开头" });
      return;
    }
    if (!/^\d+$/.test(safeInterval) || Number(safeInterval) <= 0) {
      pushToast({ level: "error", title: "更新间隔必须是正整数（秒）" });
      return;
    }

    const targetName = editingImported.name;
    updateUi((prev) => ({
      ...prev,
      ruleProviders: updateImportedRuleProvider(prev.ruleProviders, targetName, {
        behavior: editingImported.behavior,
        format: editingImported.format,
        interval: safeInterval,
        url: safeUrl
      })
    }));
    setEditingImported(null);
    pushToast({ level: "ok", title: `已更新导入规则集 ${targetName}` });
  };

  const handleCleanUnused = () => {
    let removed = 0;
    let nextImpText = ui.ruleProviders;
    for (const b of importedBlocks) {
      if (!referencedSets.has(b.name)) {
        nextImpText = removeImportedRuleProvider(nextImpText, b.name);
        removed++;
      }
    }
    const nextCustom = ui.customRuleProviders.filter((rp) => {
      if (referencedSets.has(rp.name)) return true;
      removed++;
      return false;
    });
    setEditingCustom(null);
    setEditingImported(null);
    updateUi((prev) => ({ ...prev, customRuleProviders: nextCustom, ruleProviders: nextImpText }));
    pushToast({ level: "ok", title: `已清理 ${removed} 个未被引用的规则集` });
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="规则集 (rule-providers) 管理"
      subtitle="启用/停用内置 4 个 .mrs 规则集、一键切换镜像源，或编辑与管理自定义/导入规则集。"
      width="lg"
      footer={
        <Button variant="filled" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <div className="space-y-6">
        {/* 内置 4 个 */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-on-surface">
              内置规则集 (MetaCubeX)
            </span>
            <Badge variant="outline" className="font-mono">
              当前源：{formatCurrentRuleSourceLabel(ui.ruleSource)}
            </Badge>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {BUILTIN_RULE_PROVIDER_IDS.map((id) => (
              <label
                key={id}
                className="glass-surface-subtle flex items-center justify-between rounded-[12px] px-3 py-2 text-xs font-mono text-on-surface cursor-pointer hover:bg-[var(--mf-nav-hover-bg)] transition-colors"
              >
                <span>{id}</span>
                <Switch
                  checked={ui.builtinRuleProviders[id] !== false}
                  onCheckedChange={(v) =>
                    updateUi((prev) => ({
                      ...prev,
                      builtinRuleProviders: { ...prev.builtinRuleProviders, [id]: v }
                    }))
                  }
                />
              </label>
            ))}
          </div>
        </section>

        {/* 一键更换镜像源 */}
        <section className="glass-surface-subtle rounded-[14px] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-on-surface">一键更换镜像源</div>
              <div className="mt-0.5 text-[11px] text-on-surface-variant">
                统一将 GitHub / jsDelivr / GHProxy 规则集链接切换至所选镜像，非 GitHub 链接自动跳过。
              </div>
            </div>
          </div>

          <div
            role="group"
            aria-label="选择镜像源预设"
            className="flex flex-wrap gap-1.5"
          >
            {RULE_MIRROR_PRESETS.map((preset) => {
              const active = mirrorId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  title={preset.desc}
                  onClick={() => setMirrorId(preset.id)}
                  className={cn(
                    "inline-flex items-center rounded-[10px] border px-2.5 py-1.5 text-xs transition-colors cursor-pointer",
                    active
                      ? "bg-[var(--mf-nav-active-bg)] border-[var(--mf-ink-primary)]/30 text-on-surface font-semibold"
                      : "bg-transparent border-[var(--mf-divider)] text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface"
                  )}
                >
                  {MIRROR_SHORT_LABELS[preset.id] || preset.label}
                </button>
              );
            })}
          </div>

          {selectedMirrorPreset && (
            <div className="truncate font-mono text-[11px] text-on-surface-variant">
              {selectedMirrorPreset.desc}
            </div>
          )}

          {mirrorId === "ghproxy" && (
            <Input
              mono
              aria-label="GHProxy 镜像前缀"
              value={ghproxyPrefix}
              onChange={(e) => setGhproxyPrefix(e.target.value)}
              placeholder={DEFAULT_GHPROXY_PREFIX}
            />
          )}

          {mirrorId === "custom" && (
            <Input
              mono
              aria-label="自定义镜像前缀"
              value={customMirrorPrefix}
              onChange={(e) => setCustomMirrorPrefix(e.target.value)}
              placeholder="https://mirror.example/"
            />
          )}

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5">
            <label className="inline-flex items-center gap-2 text-xs text-on-surface cursor-pointer">
              <Switch
                aria-label="同步内置 4 个规则集"
                checked={syncBuiltin}
                onCheckedChange={setSyncBuiltin}
              />
              <span>同步内置 4 个规则集</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-on-surface cursor-pointer">
              <Switch
                aria-label="改写现有自定义与导入规则集"
                checked={rewriteExisting}
                onCheckedChange={setRewriteExisting}
              />
              <span>改写现有自定义与导入规则集</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--mf-divider)] pt-2.5">
            <div className="text-[11.5px] text-on-surface-variant">
              {mirrorPreview.prefixInvalid ? (
                <span className="text-error">请输入以 http:// 或 https:// 开头的镜像前缀</span>
              ) : (
                <>
                  可改写{" "}
                  <span className="font-mono font-semibold text-on-surface">
                    {rewriteExisting ? mirrorPreview.rewrittenCount : 0}
                  </span>{" "}
                  个自定义/导入规则集
                  {syncBuiltin && (
                    <>
                      {" "}
                      +{" "}
                      <span className="font-mono font-semibold text-on-surface">
                        {BUILTIN_RULE_PROVIDER_IDS.length}
                      </span>{" "}
                      个内置规则集
                    </>
                  )}
                  {rewriteExisting && mirrorPreview.skippedUnsupportedCount > 0 && (
                    <span>（跳过 {mirrorPreview.skippedUnsupportedCount} 个非 GitHub 链接）</span>
                  )}
                </>
              )}
            </div>
            <Button
              variant="filled"
              size="sm"
              aria-label="一键更换镜像源"
              disabled={(!syncBuiltin && !rewriteExisting) || mirrorPreview.prefixInvalid}
              onClick={handleApplyMirrorSwitch}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              一键更换镜像源
            </Button>
          </div>
        </section>

        {/* 社区预设一键添加 */}
        <section className="space-y-2.5">
          <div className="text-xs font-semibold text-on-surface">常用社区规则集预设</div>
          <div className="flex flex-wrap gap-1.5">
            {COMMUNITY_RULE_PROVIDER_PRESETS.map((preset) => {
              const added = ui.customRuleProviders.some((x) => x.name === preset.name);
              return (
                <Button
                  key={preset.name}
                  variant={added ? "tonal" : "outlined"}
                  size="sm"
                  disabled={added}
                  onClick={() => {
                    updateUi((prev) => ({
                      ...prev,
                      customRuleProviders: [
                        ...prev.customRuleProviders,
                        {
                          name: preset.name,
                          behavior: preset.behavior,
                          format: preset.format,
                          url: preset.url,
                          interval: String(preset.interval)
                        }
                      ]
                    }));
                    pushToast({ level: "ok", title: `已添加规则集 ${preset.name}` });
                  }}
                >
                  <Plus className="h-3 w-3" />
                  {preset.label}
                </Button>
              );
            })}
          </div>
        </section>

        {/* 自定义规则集列表 + 表单 */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface">
              自定义规则集 ({ui.customRuleProviders.length})
            </span>
            <div className="flex items-center gap-1.5">
              {onOpenBatchImport && (
                <Button variant="tonal" size="sm" onClick={onOpenBatchImport}>
                  <Plus className="h-3.5 w-3.5" />
                  批量导入
                </Button>
              )}
              <Button variant="text" size="sm" onClick={handleCleanUnused}>
                <Sparkles className="h-3.5 w-3.5" />
                清理未引用
              </Button>
            </div>
          </div>

          {ui.customRuleProviders.length === 0 ? (
            <div className="glass-surface-subtle rounded-[12px] border-dashed p-4 text-center text-xs text-on-surface-variant">
              暂无自定义规则集，请在下方表单新建或上方预设一键添加。
            </div>
          ) : (
            <div className="rounded-[12px] border border-[var(--mf-divider)] divide-y divide-[var(--mf-divider)] overflow-hidden">
              {ui.customRuleProviders.map((rp, i) => {
                const isEditing = editingCustom?.originalName === rp.name;
                if (isEditing && editingCustom) {
                  return (
                    <div
                      key={rp.name}
                      className="p-3.5 space-y-2.5 bg-[var(--mf-nav-hover-bg)]/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-on-surface">
                          编辑规则集：{rp.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="text"
                            size="sm"
                            onClick={() => setEditingCustom(null)}
                          >
                            取消
                          </Button>
                          <Button
                            variant="filled"
                            size="sm"
                            aria-label={`保存规则集 ${rp.name}`}
                            onClick={handleSaveCustomEdit}
                          >
                            <Check className="h-3.5 w-3.5" />
                            保存
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <Input
                          mono
                          aria-label="编辑规则集名称"
                          value={editingCustom.name}
                          onChange={(e) =>
                            setEditingCustom((d) => (d ? { ...d, name: e.target.value } : d))
                          }
                          placeholder="规则集名称"
                        />
                        <Select
                          aria-label="编辑规则集类型"
                          value={editingCustom.behavior}
                          onValueChange={(v) =>
                            setEditingCustom((d) =>
                              d
                                ? { ...d, behavior: v as UiCustomRuleProvider["behavior"] }
                                : d
                            )
                          }
                          options={RULE_SET_BEHAVIORS.map((b) => ({ value: b, label: b }))}
                        />
                        <Select
                          aria-label="编辑规则集格式"
                          value={editingCustom.format}
                          onValueChange={(v) =>
                            setEditingCustom((d) =>
                              d ? { ...d, format: v as UiCustomRuleProvider["format"] } : d
                            )
                          }
                          options={RULE_SET_FORMATS.map((f) => ({ value: f, label: f }))}
                        />
                        <Input
                          mono
                          aria-label="编辑规则集更新间隔"
                          value={editingCustom.interval}
                          onChange={(e) =>
                            setEditingCustom((d) =>
                              d ? { ...d, interval: e.target.value } : d
                            )
                          }
                          placeholder="86400"
                        />
                      </div>
                      <Input
                        mono
                        aria-label="编辑规则集链接"
                        value={editingCustom.url}
                        onChange={(e) =>
                          setEditingCustom((d) => (d ? { ...d, url: e.target.value } : d))
                        }
                        placeholder="https://example.com/ruleset.mrs"
                      />
                      {editingCustom.name.trim() !== editingCustom.originalName &&
                        referencedSets.has(editingCustom.originalName) && (
                          <div className="text-[11px] text-on-surface-variant">
                            保存后将自动同步更新规则表中引用{" "}
                            <span className="font-mono font-medium text-on-surface">
                              {editingCustom.originalName}
                            </span>{" "}
                            的 RULE-SET 条目。
                          </div>
                        )}
                    </div>
                  );
                }

                return (
                  <div
                    key={rp.name}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-[var(--mf-nav-hover-bg)] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-on-surface">
                          {rp.name}
                        </span>
                        <Badge variant="outline" className="font-mono">
                          {rp.behavior}
                        </Badge>
                        <Badge variant="default" className="font-mono">
                          {rp.format}
                        </Badge>
                        {!referencedSets.has(rp.name) && (
                          <Badge variant="warning">未被 RULE-SET 引用</Badge>
                        )}
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[11px] text-on-surface-variant"
                        title={rp.url}
                      >
                        {rp.url}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="text"
                        size="icon"
                        aria-label={`编辑规则集 ${rp.name}`}
                        onClick={() =>
                          setEditingCustom({
                            originalName: rp.name,
                            name: rp.name,
                            behavior: rp.behavior,
                            format: rp.format,
                            url: rp.url,
                            interval: rp.interval || "86400"
                          })
                        }
                        className="h-8 w-8"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="danger"
                        size="icon"
                        aria-label={`删除规则集 ${rp.name}`}
                        onClick={() => {
                          if (editingCustom?.originalName === rp.name) setEditingCustom(null);
                          updateUi((prev) => ({
                            ...prev,
                            customRuleProviders: prev.customRuleProviders.filter(
                              (_, idx) => idx !== i
                            )
                          }));
                        }}
                        className="h-8 w-8"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
            <div className="text-xs font-medium text-on-surface">新建自定义规则集</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <Input
                mono
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="名称如 my_ai"
              />
              <Select
                value={behavior}
                onValueChange={(v) => setBehavior(v as UiCustomRuleProvider["behavior"])}
                options={RULE_SET_BEHAVIORS.map((b) => ({ value: b, label: b }))}
              />
              <Select
                value={format}
                onValueChange={(v) => setFormat(v as UiCustomRuleProvider["format"])}
                options={RULE_SET_FORMATS.map((f) => ({ value: f, label: f }))}
              />
              <Input
                mono
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
                placeholder="86400"
              />
            </div>
            <div className="flex gap-2">
              <Input
                mono
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/ruleset.mrs"
                className="flex-1"
              />
              <Button variant="filled" size="sm" onClick={handleAddCustom}>
                <Plus className="h-3.5 w-3.5" />
                添加
              </Button>
            </div>
          </div>
        </section>

        {/* 导入的规则集 (imp_*) */}
        {importedBlocks.length > 0 && (
          <section className="space-y-2">
            <div className="text-xs font-semibold text-on-surface">
              订阅导入的规则集 (imp_*) ({importedBlocks.length})
            </div>
            <div className="rounded-[12px] border border-[var(--mf-divider)] divide-y divide-[var(--mf-divider)] overflow-hidden">
              {importedBlocks.map((b) => {
                const isEditing = editingImported?.name === b.name;
                if (isEditing && editingImported) {
                  return (
                    <div
                      key={b.name}
                      className="p-3.5 space-y-2.5 bg-[var(--mf-nav-hover-bg)]/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-on-surface">
                          编辑导入规则集：{b.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="text"
                            size="sm"
                            onClick={() => setEditingImported(null)}
                          >
                            取消
                          </Button>
                          <Button
                            variant="filled"
                            size="sm"
                            aria-label={`保存导入规则集 ${b.name}`}
                            onClick={handleSaveImportedEdit}
                          >
                            <Check className="h-3.5 w-3.5" />
                            保存
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Select
                          aria-label="编辑导入规则集类型"
                          value={editingImported.behavior}
                          onValueChange={(v) =>
                            setEditingImported((d) =>
                              d
                                ? { ...d, behavior: v as UiCustomRuleProvider["behavior"] }
                                : d
                            )
                          }
                          options={RULE_SET_BEHAVIORS.map((bh) => ({ value: bh, label: bh }))}
                        />
                        <Select
                          aria-label="编辑导入规则集格式"
                          value={editingImported.format}
                          onValueChange={(v) =>
                            setEditingImported((d) =>
                              d ? { ...d, format: v as UiCustomRuleProvider["format"] } : d
                            )
                          }
                          options={RULE_SET_FORMATS.map((fmt) => ({ value: fmt, label: fmt }))}
                        />
                        <Input
                          mono
                          aria-label="编辑导入规则集更新间隔"
                          value={editingImported.interval}
                          onChange={(e) =>
                            setEditingImported((d) =>
                              d ? { ...d, interval: e.target.value } : d
                            )
                          }
                          placeholder="86400"
                        />
                      </div>
                      <Input
                        mono
                        aria-label="编辑导入规则集链接"
                        value={editingImported.url}
                        onChange={(e) =>
                          setEditingImported((d) => (d ? { ...d, url: e.target.value } : d))
                        }
                        placeholder="https://example.com/ruleset.yaml"
                      />
                    </div>
                  );
                }

                return (
                  <div
                    key={b.name}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-[var(--mf-nav-hover-bg)] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-on-surface">
                          {b.name}
                        </span>
                        {b.behavior && (
                          <Badge variant="outline" className="font-mono">
                            {b.behavior}
                          </Badge>
                        )}
                        {b.format && (
                          <Badge variant="default" className="font-mono">
                            {b.format}
                          </Badge>
                        )}
                        {!referencedSets.has(b.name) && <Badge variant="warning">未引用</Badge>}
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[11px] text-on-surface-variant"
                        title={b.url}
                      >
                        {b.url || "（未解析到 URL）"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="text"
                        size="icon"
                        aria-label={`编辑导入规则集 ${b.name}`}
                        onClick={() =>
                          setEditingImported({
                            name: b.name,
                            behavior:
                              b.behavior === "ipcidr" || b.behavior === "classical"
                                ? b.behavior
                                : "domain",
                            format:
                              b.format === "mrs" || b.format === "text" ? b.format : "yaml",
                            url: b.url || "",
                            interval: b.interval || "86400"
                          })
                        }
                        className="h-8 w-8"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        aria-label={`删除导入规则集 ${b.name}`}
                        onClick={() => {
                          if (editingImported?.name === b.name) setEditingImported(null);
                          updateUi((prev) => ({
                            ...prev,
                            ruleProviders: removeImportedRuleProvider(prev.ruleProviders, b.name)
                          }));
                        }}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </Sheet>
  );
};
