import React, { useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FolderSearch,
  Layers,
  Play,
  Save,
  ShieldCheck,
  Zap
} from "lucide-react";
import {
  BUILTIN_RULE_PROVIDER_IDS,
  FULL_CONFIG_ENHANCED_MODES,
  parseImportedRuleProviderNames
} from "@engine";
import { useForge } from "../../store/useForgeStore";
import {
  byteLength,
  copyToClipboard,
  downloadTextFile,
  lineCount,
  OUTPUT_FILE_NAMES
} from "../../store/formatters";
import type { NavSection, OutputTabKey } from "../../store/types";
import { guessNikkiFixNav, isNikkiIssue } from "../nikki/nikkiHelpers";
import { BentoCard, KpiGlassCard } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { SegmentedTabs, type SegmentedTabItem } from "../../components/ui/SegmentedTabs";
import { CodeViewer } from "../../components/ui/CodeViewer";
import { cn } from "../../components/ui/utils";
import { BENTO_CONTAINER, BENTO_ITEM } from "../../theme/motion";

const ERROR_COLLAPSE_THRESHOLD = 5;
const WARNING_COLLAPSE_THRESHOLD = 3;

function guessFixNav(msg: string): NavSection {
  if (/^rules\b|customRuleProviders|ruleProviders|rule-provider/i.test(msg)) return "rules";
  if (isNikkiIssue(msg)) return guessNikkiFixNav(msg);
  if (/规则|重复|遮蔽/i.test(msg)) return "rules";
  if (/^customGroups\b|group|地区|region|自定义组|infoGroup/i.test(msg)) return "groups";
  if (/provider|机场|carrier|extraHosts|extraProxyDns|customNodes|节点/i.test(msg)) return "sources";
  return "export";
}

export const ExportView: React.FC = () => {
  const {
    hasBridge,
    ui,
    updateUi,
    validation,
    generated,
    dirty,
    activeOutTab,
    setActiveOutTab,
    setAppMode,
    setActiveNav,
    generate,
    pushToast,
    desktopMihomoPath,
    desktopMihomoOutput,
    desktopExportPath,
    desktopExportOutput,
    pickDesktopMihomo,
    runDesktopMihomoVerify,
    pickDesktopExportPath,
    runDesktopExportOverwrite,
    reducedMotion: storeReducedMotion
  } = useForge();

  const osReducedMotion = useReducedMotion();
  const prefersReduced = Boolean(storeReducedMotion || osReducedMotion);

  const [errorsExpanded, setErrorsExpanded] = useState(false);
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  const clientOutTab: "full" | "override" | "merge" | "script" =
    activeOutTab === "override" || activeOutTab === "merge" || activeOutTab === "script"
      ? activeOutTab
      : "full";
  const activeText = generated ? generated[clientOutTab] || "" : "";
  const activeFileName = OUTPUT_FILE_NAMES[clientOutTab];
  const activeLang: "yaml" | "javascript" =
    clientOutTab === "script" || clientOutTab === "override" ? "javascript" : "yaml";
  const outputTabs: SegmentedTabItem<OutputTabKey>[] = [
    { value: "full", label: "完整配置" },
    {
      value: "override",
      label: "订阅覆写",
      badge: ui.carrierProvider.trim() ? "主订阅" : undefined
    },
    { value: "merge", label: "Merge 扩展" },
    { value: "script", label: "Script 脚本" }
  ];

  const carrierProviderObj = useMemo(
    () => ui.providers.find((p) => p.id === ui.carrierProvider),
    [ui.carrierProvider, ui.providers]
  );

  const activeRuleSetCount = useMemo(() => {
    const builtin = BUILTIN_RULE_PROVIDER_IDS.filter(
      (id) => ui.builtinRuleProviders[id] !== false
    ).length;
    const imported = parseImportedRuleProviderNames(ui.ruleProviders).length;
    return builtin + ui.customRuleProviders.length + imported;
  }, [ui.builtinRuleProviders, ui.customRuleProviders.length, ui.ruleProviders]);

  const exportModeTitle =
    clientOutTab === "override"
      ? "订阅覆写"
      : clientOutTab === "full"
        ? "完整配置"
        : clientOutTab === "merge"
          ? "Mixin · Merge"
          : "Mixin · Script";

  const jumpToIssue = (msg: string) => {
    const target = guessFixNav(msg);
    if (target.startsWith("nikki-")) {
      setAppMode("nikki");
      setActiveNav(target);
    } else {
      setActiveNav(target);
    }
  };
  const hasRuleConflictWarnings = validation.warnings.some((w) =>
    /rules\.items|规则|重复|遮蔽/.test(w)
  );
  const canCollapseErrors = validation.errors.length > ERROR_COLLAPSE_THRESHOLD;
  const visibleErrors =
    canCollapseErrors && !errorsExpanded
      ? validation.errors.slice(0, ERROR_COLLAPSE_THRESHOLD)
      : validation.errors;
  const shouldCollapseWarnings = validation.warnings.length > WARNING_COLLAPSE_THRESHOLD;
  const showWarningChips = !shouldCollapseWarnings || warningsExpanded;

  const handleCopy = async () => {
    if (!activeText) return;
    const ok = await copyToClipboard(activeText);
    pushToast({
      level: ok ? "ok" : "error",
      title: ok ? `已复制 ${activeFileName}` : "复制失败"
    });
  };

  const handleDownload = () => {
    if (!activeText) return;
    downloadTextFile(activeFileName, activeText);
    pushToast({ level: "ok", title: `已导出 ${activeFileName}` });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold tracking-tight text-on-surface">
          配置产物生成与部署
        </h2>
        <span className="text-xs text-[var(--mf-ink-muted)]">
          支持完整配置、主订阅覆写、Merge 与 Script 导出
        </span>
      </div>

      {/* 产物就绪状态 Bento 卡片行 */}
      <motion.div
        variants={BENTO_CONTAINER}
        initial={prefersReduced ? false : "hidden"}
        animate="show"
        className="grid grid-cols-1 md:grid-cols-3 gap-3.5"
      >
        <motion.div variants={BENTO_ITEM}>
          <KpiGlassCard
            title="校验状态"
            value={
              !validation.ok
                ? `${validation.errors.length} 项错误`
                : validation.warnings.length > 0
                  ? "校验通过"
                  : "完全就绪"
            }
            pill={
              !validation.ok
                ? "需修复"
                : validation.warnings.length > 0
                  ? `${validation.warnings.length} 条提醒`
                  : "零错误"
            }
            pillTone={
              !validation.ok
                ? "danger"
                : validation.warnings.length > 0
                  ? "warning"
                  : "success"
            }
            tipTone={!validation.ok ? "danger" : "primary"}
            tip={
              !validation.ok
                ? validation.errors[0]
                : validation.warnings.length > 0
                  ? hasRuleConflictWarnings
                    ? "存在规则冲突 · 点击前往分流规则处理"
                    : validation.warnings[0]
                  : generated
                    ? dirty
                      ? "配置已改动，建议重新生成"
                      : "所有规则与策略组引用已通过静态检查"
                    : "配置就绪，点击生成全部配置产物"
            }
            icon={
              !validation.ok ? (
                <AlertCircle className="h-4 w-4 text-error" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-success" />
              )
            }
            onClick={
              !validation.ok
                ? () => jumpToIssue(validation.errors[0])
                : hasRuleConflictWarnings
                  ? () => setActiveNav("rules")
                  : undefined
            }
          />
        </motion.div>

        <motion.div variants={BENTO_ITEM}>
          <KpiGlassCard
            title="主载体 / 规则集"
            value={carrierProviderObj?.name || (ui.carrierProvider.trim() ? ui.carrierProvider : "通用聚合")}
            pill={`${ui.providers.length} 订阅 · ${activeRuleSetCount} 规则集`}
            pillTone={ui.carrierProvider.trim() ? "primary" : "neutral"}
            tipTone="primary"
            tip={
              ui.carrierProvider.trim()
                ? "订阅覆写将保留主载体 hosts 与回环 DNS"
                : "未指定主载体 · 点击前往订阅源配置"
            }
            icon={<Layers className="h-4 w-4" />}
            onClick={() => setActiveNav("sources")}
          />
        </motion.div>

        <motion.div variants={BENTO_ITEM}>
          <KpiGlassCard
            title="导出模式"
            value={exportModeTitle}
            pill={ui.fullBase === "mihomo" ? "纯 Mihomo" : "Clash Verge"}
            pillTone="primary"
            tipTone={dirty && generated ? "danger" : "primary"}
            tip={
              activeText
                ? `${activeFileName} · ${lineCount(activeText)} 行 (${byteLength(activeText)} B)`
                : "支持订阅覆写 / 完整配置 / Mixin 扩展方案"
            }
            icon={<FileCode2 className="h-4 w-4" />}
          />
        </motion.div>
      </motion.div>

      {/* 校验汇总条 */}
      {(!validation.ok || validation.warnings.length > 0) && (
        <BentoCard innerClassName="p-4 space-y-3">
          {!validation.ok && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-error shrink-0" />
                  <span className="text-on-error-container">
                    发现 {validation.errors.length} 项配置错误（点击可跳往修复）：
                  </span>
                </div>
                {canCollapseErrors && (
                  <Button
                    variant="text"
                    size="sm"
                    onClick={() => setErrorsExpanded((v) => !v)}
                  >
                    {errorsExpanded ? (
                      <>
                        <ChevronUp className="h-3.5 w-3.5" />
                        收起
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3.5 w-3.5" />
                        展开全部 ({validation.errors.length})
                      </>
                    )}
                  </Button>
                )}
              </div>
              <div
                className={cn(
                  "flex flex-wrap gap-1.5",
                  errorsExpanded && "max-h-60 overflow-y-auto pr-1"
                )}
              >
                {visibleErrors.map((err, i) => (
                  <button
                    key={`e-${i}`}
                    type="button"
                    onClick={() => jumpToIssue(err)}
                    className="rounded-[8px] border border-error/25 bg-error-container px-2.5 py-1 text-left text-xs text-on-error-container hover:brightness-95 cursor-pointer"
                  >
                    {err} →
                  </button>
                ))}
              </div>
            </div>
          )}

          {validation.warnings.length > 0 && (
            <div
              className={cn(
                "space-y-2",
                !validation.ok && "pt-3 border-t border-[var(--mf-divider)]"
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                <div className="flex flex-wrap items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
                  <span className="text-on-warning-container">
                    {`共 ${validation.warnings.length} 条${hasRuleConflictWarnings ? "规则冲突 / 配置提醒" : "工程建议提示"}`}
                  </span>
                  {shouldCollapseWarnings && !warningsExpanded && (
                    <Badge variant="warning">已自动折叠</Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {hasRuleConflictWarnings && (
                    <Button
                      variant="tonal"
                      size="sm"
                      onClick={() => setActiveNav("rules")}
                    >
                      前往分流规则处理
                    </Button>
                  )}
                  {shouldCollapseWarnings && (
                    <Button
                      variant="outlined"
                      size="sm"
                      onClick={() => setWarningsExpanded((v) => !v)}
                    >
                      {warningsExpanded ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          收起
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          展开全部 ({validation.warnings.length})
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {showWarningChips && (
                <div
                  className={cn(
                    "flex flex-wrap gap-1.5",
                    warningsExpanded && "max-h-60 overflow-y-auto pr-1"
                  )}
                >
                  {validation.warnings.map((w, i) => (
                    <button
                      key={`w-${i}`}
                      type="button"
                      onClick={() => jumpToIssue(w)}
                      className="rounded-[8px] border border-warning/25 bg-warning-container px-2.5 py-1 text-left text-xs text-on-warning-container hover:brightness-95 cursor-pointer"
                    >
                      {w}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </BentoCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左主区：单层分段标签 + 单层液态玻璃代码预览 */}
        <div className="lg:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs<OutputTabKey>
              layoutId="export-output-tabs"
              value={clientOutTab}
              onChange={setActiveOutTab}
              items={outputTabs}
            />

            <div className="inline-flex flex-wrap items-center gap-1.5">
              <Button variant="outlined" size="sm" disabled={!activeText} onClick={handleCopy}>
                <Copy className="h-3.5 w-3.5" />
                复制
              </Button>
              <Button
                variant={hasBridge ? "outlined" : "filled"}
                size="sm"
                disabled={!activeText}
                onClick={handleDownload}
              >
                <Download className="h-3.5 w-3.5" />
                下载 {activeFileName}
              </Button>
              {hasBridge && (
                <Button
                  variant="filled"
                  size="sm"
                  disabled={!activeText}
                  onClick={() => runDesktopExportOverwrite(clientOutTab)}
                >
                  <Save className="h-3.5 w-3.5" />
                  一键保存
                </Button>
              )}
            </div>
          </div>

          {!activeText ? (
            <BentoCard innerClassName="p-12 text-center space-y-3.5">
              <FileCode2 className="mx-auto h-10 w-10 text-[var(--mf-ink-muted)]" />
              <div className="text-sm font-semibold text-on-surface">
                点击生成全部配置文件与主订阅覆写脚本
              </div>
              <p className="text-xs text-on-surface-variant max-w-md mx-auto leading-relaxed">
                支持一键产出 forge-config.yaml（完整配置，直接导入）、forge-override.js（主订阅覆写脚本，保留原订阅 hosts/DNS 并自动分流回环 DNS）以及 Merge / Script 扩展方案。
              </p>
              <Button variant="filled" size="lg" onClick={() => generate({ navigateToExport: false })}>
                <Zap className="h-4 w-4" />
                立即生成配置
              </Button>
            </BentoCard>
          ) : (
            <BentoCard className="overflow-hidden" innerClassName="flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--mf-divider)] bg-[var(--mf-pill-subtle)]/50 px-4 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                  <span className="font-mono font-semibold text-on-surface truncate">
                    {activeFileName}
                  </span>
                  <Badge variant="default" className="font-mono">
                    {activeLang === "javascript" ? "JavaScript" : "YAML"}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {dirty && <Badge variant="warning">配置已改动 · 请重生成</Badge>}
                  <Badge variant="outline" className="font-mono tabular-nums">
                    {byteLength(activeText)} B · {lineCount(activeText)} 行
                  </Badge>
                </div>
              </div>
              <CodeViewer
                value={activeText}
                language={activeLang}
                readOnly
                minHeight="520px"
                className="h-[520px] rounded-none border-0 bg-transparent"
              />
            </BentoCard>
          )}
        </div>

        {/* 右侧检查器：完整配置基础参数 + 桌面内核校验 + 桌面覆盖导出 */}
        <div className="lg:col-span-4 space-y-4">
          <BentoCard innerClassName="p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-on-surface">完整配置基础段</span>
              <Badge variant="outline">{ui.fullBase === "mihomo" ? "纯 Mihomo" : "Clash Verge"}</Badge>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-on-surface-variant mb-1">
                运行模式预设
              </label>
              <Select
                value={ui.fullBase}
                onValueChange={(v) =>
                  updateUi((prev) => ({ ...prev, fullBase: v === "mihomo" ? "mihomo" : "verge" }))
                }
                options={[
                  { value: "verge", label: "Clash Verge 精简（端口/DNS 交由客户端）" },
                  { value: "mihomo", label: "Mihomo 完整内核（含端口与 DNS）" }
                ]}
              />
            </div>

            {ui.fullBase === "mihomo" && (
              <div className="space-y-3 pt-2.5 border-t border-[var(--mf-divider)]">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      mixed-port
                    </label>
                    <Input
                      mono
                      value={ui.fullMixedPort}
                      onChange={(e) =>
                        updateUi((prev) => ({ ...prev, fullMixedPort: e.target.value }))
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-on-surface-variant mb-1">
                      DNS 模式
                    </label>
                    <Select
                      value={ui.fullEnhancedMode}
                      onValueChange={(v) =>
                        updateUi((prev) => ({
                          ...prev,
                          fullEnhancedMode: v === "redir-host" ? "redir-host" : "fake-ip"
                        }))
                      }
                      options={FULL_CONFIG_ENHANCED_MODES.map((m) => ({ value: m, label: m }))}
                    />
                  </div>
                </div>

                <div className="space-y-2 text-xs text-on-surface">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>启用 TUN 虚拟网卡</span>
                    <Switch
                      checked={ui.fullTun}
                      onCheckedChange={(v) => updateUi((prev) => ({ ...prev, fullTun: v }))}
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>允许局域网共享 (allow-lan)</span>
                    <Switch
                      checked={ui.fullAllowLan}
                      onCheckedChange={(v) => updateUi((prev) => ({ ...prev, fullAllowLan: v }))}
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>启用 IPv6</span>
                    <Switch
                      checked={ui.fullIpv6}
                      onCheckedChange={(v) => updateUi((prev) => ({ ...prev, fullIpv6: v }))}
                    />
                  </label>
                </div>

                <div>
                  <label className="block text-[11px] text-on-surface-variant mb-1">
                    国内 DNS（每行一条，留空用默认）
                  </label>
                  <Textarea
                    mono
                    rows={2}
                    value={ui.fullDnsCn}
                    onChange={(e) =>
                      updateUi((prev) => ({ ...prev, fullDnsCn: e.target.value }))
                    }
                    placeholder="https://223.5.5.5/dns-query"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-on-surface-variant mb-1">
                    海外 DNS（每行一条，留空用默认）
                  </label>
                  <Textarea
                    mono
                    rows={2}
                    value={ui.fullDnsForeign}
                    onChange={(e) =>
                      updateUi((prev) => ({ ...prev, fullDnsForeign: e.target.value }))
                    }
                    placeholder="tls://8.8.8.8"
                  />
                </div>
              </div>
            )}
          </BentoCard>

          {/* 桌面端专属：内核校验与原子覆盖导出 */}
          {hasBridge && (
            <>
              <BentoCard innerClassName="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-on-surface">
                    本机内核真机校验 (-t)
                  </span>
                  <Badge variant="default">Clash Verge / FlClash</Badge>
                </div>
                <div className="glass-surface-subtle rounded-[12px] px-3 py-2 font-mono text-[11px] text-on-surface-variant break-all">
                  {desktopMihomoPath || "未选择内核（verge-mihomo.exe / FlClashCore.exe）"}
                </div>
                <div className="flex gap-2">
                  <Button variant="outlined" size="sm" onClick={pickDesktopMihomo}>
                    <FolderSearch className="h-3.5 w-3.5" />
                    选择内核
                  </Button>
                  <Button
                    variant="tonal"
                    size="sm"
                    className="flex-1"
                    onClick={runDesktopMihomoVerify}
                  >
                    <Play className="h-3.5 w-3.5" />
                    运行校验
                  </Button>
                </div>
                {desktopMihomoOutput.text && (
                  <pre
                    className={cn(
                      "max-h-36 overflow-y-auto whitespace-pre-wrap rounded-[12px] p-2.5 font-mono text-[11px] border",
                      desktopMihomoOutput.ok === true
                        ? "border-success/25 bg-success-container text-on-success-container"
                        : desktopMihomoOutput.ok === false
                          ? "border-error/25 bg-error-container text-on-error-container"
                          : "border-[var(--mf-divider)] bg-[var(--mf-pill-subtle)] text-on-surface"
                    )}
                  >
                    {desktopMihomoOutput.text}
                  </pre>
                )}
              </BentoCard>

              <BentoCard innerClassName="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface">
                    原子备份覆盖导出
                  </span>
                  <Badge variant="default" className="font-mono">
                    {activeFileName}
                  </Badge>
                </div>
                <div className="glass-surface-subtle rounded-[12px] px-3 py-2 font-mono text-[11px] text-on-surface-variant break-all">
                  {desktopExportPath || "尚未指定目标配置文件路径（覆写前自动 .bak 备份）"}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => pickDesktopExportPath(clientOutTab)}
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    选路径
                  </Button>
                  <Button
                    variant="filled"
                    size="sm"
                    className="flex-1"
                    onClick={() => runDesktopExportOverwrite(clientOutTab)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    覆盖写入 {activeFileName}
                  </Button>
                </div>
                {desktopExportOutput.text && (
                  <div
                    className={cn(
                      "whitespace-pre-wrap rounded-[12px] p-2.5 font-mono text-[11px] border",
                      desktopExportOutput.ok === true
                        ? "border-success/25 bg-success-container text-on-success-container"
                        : desktopExportOutput.ok === false
                          ? "border-error/25 bg-error-container text-on-error-container"
                          : "border-[var(--mf-divider)] bg-[var(--mf-pill-subtle)] text-on-surface"
                    )}
                  >
                    {desktopExportOutput.text}
                  </div>
                )}
              </BentoCard>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
