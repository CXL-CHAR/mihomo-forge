import React, { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FolderSearch,
  Play,
  Save,
  Zap
} from "lucide-react";
import { FULL_CONFIG_ENHANCED_MODES } from "@engine";
import { useForge } from "../../store/useForgeStore";
import {
  byteLength,
  copyToClipboard,
  downloadTextFile,
  lineCount,
  OUTPUT_FILE_NAMES
} from "../../store/formatters";
import type { NavSection, OutputTabKey } from "../../store/types";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Textarea } from "../../components/ui/Textarea";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { CodeViewer } from "../../components/ui/CodeViewer";
import { cn } from "../../components/ui/utils";

const ERROR_COLLAPSE_THRESHOLD = 5;
const WARNING_COLLAPSE_THRESHOLD = 3;

function guessFixNav(msg: string): NavSection {
  if (/^rules\b|ruleProviders|rule-provider|规则|重复|遮蔽/i.test(msg)) return "rules";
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
    runDesktopExportOverwrite
  } = useForge();

  const [errorsExpanded, setErrorsExpanded] = useState(false);
  const [warningsExpanded, setWarningsExpanded] = useState(false);

  const activeText = generated ? generated[activeOutTab] : "";
  const activeFileName = OUTPUT_FILE_NAMES[activeOutTab];
  const activeLang = activeOutTab === "script" || activeOutTab === "override" ? "javascript" : "yaml";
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
    <div className="space-y-5">
      {/* 校验汇总条 */}
      {(!validation.ok || validation.warnings.length > 0) && (
        <Card
          tone="low"
          className={cn(
            "p-4 space-y-3 border",
            !validation.ok
              ? "bg-error-container/45 border-error/40"
              : "bg-warning-container/45 border-warning/40"
          )}
        >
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
                    onClick={() => setActiveNav(guessFixNav(err))}
                    className="rounded-xl bg-error-container px-2.5 py-1 text-left text-xs text-on-error-container hover:brightness-95 cursor-pointer"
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
                !validation.ok &&
                  "rounded-xl border border-warning/35 bg-warning-container/25 px-3 py-2.5"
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
                      onClick={() => setActiveNav(guessFixNav(w))}
                      className="rounded-xl bg-warning-container px-2.5 py-1 text-left text-xs text-on-warning-container hover:brightness-95 cursor-pointer"
                    >
                      {w}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左主区：CodeMirror 6 产物预览 */}
        <div className="lg:col-span-8 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs<OutputTabKey>
              layoutId="export-output-tabs"
              value={activeOutTab}
              onChange={setActiveOutTab}
              items={[
                { value: "full", label: "完整配置" },
                {
                  value: "override",
                  label: "订阅覆写",
                  badge: ui.carrierProvider.trim() ? "主订阅" : undefined
                },
                { value: "merge", label: "Merge 扩展" },
                { value: "script", label: "Script 脚本" }
              ]}
            />

            <div className="flex flex-wrap items-center gap-2">
              {dirty && generated && <Badge variant="warning">配置已改动 · 请重生成</Badge>}
              {activeText && (
                <Badge variant="outline" className="font-mono">
                  {byteLength(activeText)} B · {lineCount(activeText)} 行
                </Badge>
              )}
              <Button variant="tonal" size="sm" disabled={!activeText} onClick={handleCopy}>
                <Copy className="h-3.5 w-3.5" />
                复制
              </Button>
              <Button variant="outlined" size="sm" disabled={!activeText} onClick={handleDownload}>
                <Download className="h-3.5 w-3.5" />
                下载 {activeFileName}
              </Button>
            </div>
          </div>

          {!generated ? (
            <Card tone="low" className="p-12 text-center space-y-3.5 border-dashed">
              <FileCode2 className="mx-auto h-10 w-10 text-primary/70" />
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
            </Card>
          ) : (
            <CodeViewer
              value={activeText}
              language={activeLang}
              readOnly
              minHeight="520px"
              className="h-[520px]"
            />
          )}
        </div>

        {/* 右侧检查器：完整配置基础参数 + 桌面内核校验 + 桌面覆盖导出 */}
        <div className="lg:col-span-4 space-y-4">
          <Card tone="low" className="p-4 space-y-3.5">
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
                  { value: "verge", label: "Clash Verge 本地配置（精简，端口/DNS 交由 Verge）" },
                  { value: "mihomo", label: "纯 Mihomo 内核配置（自带 DNS / Sniffer / GeoX / Hosts）" }
                ]}
              />
            </div>

            {ui.fullBase === "mihomo" && (
              <div className="space-y-3 pt-2 border-t border-outline-variant/40">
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

                <div className="space-y-2 text-xs">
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
          </Card>

          {/* 桌面端专属：内核校验与原子覆盖导出 */}
          {hasBridge && (
            <>
              <Card tone="low" className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface">
                    本机内核真机校验 (-t)
                  </span>
                  <Badge variant="primary">Clash Verge / FlClash</Badge>
                </div>
                <div className="rounded-xl bg-surface-lowest px-3 py-2 font-mono text-[11px] text-on-surface-variant break-all border border-outline-variant/40">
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
                      "max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl p-2.5 font-mono text-[11px]",
                      desktopMihomoOutput.ok === true
                        ? "bg-success-container text-on-success-container"
                        : desktopMihomoOutput.ok === false
                          ? "bg-error-container text-on-error-container"
                          : "bg-surface-container text-on-surface"
                    )}
                  >
                    {desktopMihomoOutput.text}
                  </pre>
                )}
              </Card>

              <Card tone="low" className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface">
                    原子备份覆盖导出
                  </span>
                  <Badge variant="secondary" className="font-mono">
                    {activeFileName}
                  </Badge>
                </div>
                <div className="rounded-xl bg-surface-lowest px-3 py-2 font-mono text-[11px] text-on-surface-variant break-all border border-outline-variant/40">
                  {desktopExportPath || "尚未指定目标配置文件路径（覆写前自动 .bak 备份）"}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => pickDesktopExportPath(activeOutTab)}
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    选路径
                  </Button>
                  <Button
                    variant="filled"
                    size="sm"
                    className="flex-1"
                    onClick={() => runDesktopExportOverwrite(activeOutTab)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    覆盖写入 {activeFileName}
                  </Button>
                </div>
                {desktopExportOutput.text && (
                  <div
                    className={cn(
                      "whitespace-pre-wrap rounded-xl p-2.5 font-mono text-[11px]",
                      desktopExportOutput.ok === true
                        ? "bg-success-container text-on-success-container"
                        : desktopExportOutput.ok === false
                          ? "bg-error-container text-on-error-container"
                          : "bg-surface-container text-on-surface"
                    )}
                  >
                    {desktopExportOutput.text}
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
