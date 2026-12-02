import React, { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FolderSearch,
  MonitorOff,
  Play,
  Router,
  Save,
  Send,
  Terminal,
  Zap
} from "lucide-react";
import { DEFAULT_NIKKI_DNS_PORT } from "@engine";
import { useForge } from "../../store/useForgeStore";
import {
  byteLength,
  copyToClipboard,
  downloadTextFile,
  lineCount,
  resolveOutputFileName
} from "../../store/formatters";
import type { NavSection } from "../../store/types";
import { BentoCard } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { CodeViewer } from "../../components/ui/CodeViewer";
import { cn } from "../../components/ui/utils";
import { BENTO_CONTAINER, BENTO_ITEM } from "../../theme/motion";
import { guessNikkiFixNav, isNikkiIssue } from "./nikkiHelpers";
import { RouterPushDialog } from "./RouterPushDialog";

type NikkiOutTab = "nikki" | "nikkiDeploy";

const ERROR_COLLAPSE_THRESHOLD = 5;
const WARNING_COLLAPSE_THRESHOLD = 3;

export const NikkiExportView: React.FC = () => {
  const {
    hasBridge,
    ui,
    validation,
    generated,
    dirty,
    activeOutTab,
    setActiveOutTab,
    setAppMode,
    setActiveNav,
    generate,
    pushToast,
    routerConnected,
    routerConfig,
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
  const [pushDialogOpen, setPushDialogOpen] = useState(false);

  const nikkiTab: NikkiOutTab = activeOutTab === "nikkiDeploy" ? "nikkiDeploy" : "nikki";
  const activeText = generated ? generated[nikkiTab] || "" : "";
  const activeFileName =
    nikkiTab === "nikki" && generated?.nikkiFileName
      ? generated.nikkiFileName
      : resolveOutputFileName(nikkiTab, ui.nikki);
  const activeLang: "yaml" | "shell" = nikkiTab === "nikkiDeploy" ? "shell" : "yaml";

  const stats = useMemo(() => {
    const enabledMembers = ui.nikki.members.filter((m) => m.enabled);
    const enabledDevices = enabledMembers.reduce(
      (acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length,
      0
    );
    return {
      enabledMembers: enabledMembers.length,
      enabledDevices
    };
  }, [ui.nikki.members]);

  const canCollapseErrors = validation.errors.length > ERROR_COLLAPSE_THRESHOLD;
  const visibleErrors =
    canCollapseErrors && !errorsExpanded
      ? validation.errors.slice(0, ERROR_COLLAPSE_THRESHOLD)
      : validation.errors;
  const shouldCollapseWarnings = validation.warnings.length > WARNING_COLLAPSE_THRESHOLD;
  const showWarningChips = !shouldCollapseWarnings || warningsExpanded;

  const jumpToIssue = (msg: string) => {
    if (isNikkiIssue(msg)) {
      setActiveNav(guessNikkiFixNav(msg));
      return;
    }
    let clientNav: NavSection = "sources";
    if (/^rules\b|customRuleProviders|ruleProviders|rule-provider|规则|重复|遮蔽/i.test(msg)) {
      clientNav = "rules";
    } else if (/^customGroups\b|group|地区|region|自定义组|infoGroup/i.test(msg)) {
      clientNav = "groups";
    }
    setAppMode("standard");
    setActiveNav(clientNav);
  };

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

  const nikkiYamlName = resolveOutputFileName("nikki", ui.nikki);
  const uploadTargetPath =
    ui.nikki.profileMode === "mixin"
      ? "/etc/nikki/mixin.yaml"
      : `/etc/nikki/profiles/${nikkiYamlName}`;

  return (
    <motion.div
      variants={BENTO_CONTAINER}
      initial="hidden"
      animate="show"
      className="space-y-3"
    >
      {/* 校验汇总条 */}
      {(!validation.ok || validation.warnings.length > 0) && (
        <motion.div variants={BENTO_ITEM}>
          <BentoCard
            innerClassName={cn(
              "p-3.5 space-y-2.5",
              !validation.ok
                ? "bg-error-container/35"
                : "bg-warning-container/35"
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
                      onClick={() => jumpToIssue(err)}
                      className="rounded-[8px] border border-error/25 bg-error-container/70 px-2.5 py-1 text-left text-xs text-on-error-container hover:brightness-95 cursor-pointer"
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
                    "rounded-[10px] border border-warning/25 bg-warning-container/30 px-3 py-2"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
                    <span className="text-on-warning-container">
                      共 {validation.warnings.length} 条配置建议提示
                    </span>
                    {shouldCollapseWarnings && !warningsExpanded && (
                      <Badge variant="warning">已自动折叠</Badge>
                    )}
                  </div>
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
                        className="rounded-[8px] border border-warning/25 bg-warning-container/70 px-2.5 py-1 text-left text-xs text-on-warning-container hover:brightness-95 cursor-pointer"
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </BentoCard>
        </motion.div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.72fr)_minmax(300px,1fr)] gap-3 items-start">
        {/* 左主区：Nikki 配置 & 部署脚本预览 */}
        <motion.div variants={BENTO_ITEM} className="min-w-0">
          <BentoCard innerClassName="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <SegmentedTabs<NikkiOutTab>
                layoutId="nikki-export-tabs"
                value={nikkiTab}
                onChange={(t) => setActiveOutTab(t)}
                items={[
                  {
                    value: "nikki",
                    label: "Nikki 配置",
                    badge: ui.nikki.profileMode === "mixin" ? "Mixin" : "单文件"
                  },
                  { value: "nikkiDeploy", label: "部署脚本" }
                ]}
              />

              <div className="flex flex-wrap items-center gap-1.5">
                {dirty && generated?.nikki && (
                  <Badge variant="warning">配置已改动 · 请重生成</Badge>
                )}
                {activeText && (
                  <Badge variant="outline" className="font-mono">
                    {byteLength(activeText)} B · {lineCount(activeText)} 行
                  </Badge>
                )}
                <Button variant="outlined" size="sm" disabled={!activeText} onClick={handleCopy}>
                  <Copy className="h-3.5 w-3.5" />
                  复制
                </Button>
                <Button variant="outlined" size="sm" disabled={!activeText} onClick={handleDownload}>
                  <Download className="h-3.5 w-3.5" />
                  下载 {activeFileName}
                </Button>
              </div>
            </div>

            {!activeText ? (
              <div className="glass-surface-subtle rounded-[12px] p-10 text-center space-y-3">
                <FileCode2 className="mx-auto h-9 w-9 text-[var(--mf-ink-muted)]" />
                <div className="text-sm font-semibold text-[var(--mf-ink-primary)]">
                  生成 Nikki 多人隔离配置与 OpenWrt 一键部署脚本
                </div>
                <p className="text-xs text-[var(--mf-ink-muted)] max-w-md mx-auto leading-relaxed">
                  将输出 <code className="font-mono text-[var(--mf-ink-primary)]">{nikkiYamlName}</code>（零串流节点池 +{" "}
                  <code className="font-mono text-[var(--mf-ink-primary)]">SUB-RULE</code> +{" "}
                  <code className="font-mono text-[var(--mf-ink-primary)]">MATCH,{ui.nikki.fallbackAction}</code>）以及幂等部署脚本{" "}
                  <code className="font-mono text-[var(--mf-ink-primary)]">nikki-deploy.sh</code>。
                </p>
                <Button
                  variant="filled"
                  size="lg"
                  onClick={() => generate({ navigateToExport: false })}
                >
                  <Zap className="h-4 w-4" />
                  立即生成 Nikki 产物
                </Button>
              </div>
            ) : (
              <CodeViewer
                value={activeText}
                language={activeLang}
                readOnly
                minHeight="520px"
                className="h-[520px]"
              />
            )}
          </BentoCard>
        </motion.div>

        {/* 右侧检查器：一键推送路由器 + OpenWrt 部署指南 + 桌面内核验签 & 原子导出 */}
        <motion.div variants={BENTO_ITEM} className="space-y-3 min-w-0">
          <BentoCard innerClassName="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--mf-ink-primary)]">
                <Send className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
                路由器安全直连部署
              </span>
              <Badge variant={routerConnected ? "success" : "default"}>
                {routerConnected && <span className="h-1.5 w-1.5 rounded-full bg-success live-dot" />}
                {routerConnected
                  ? routerConfig.host
                  : hasBridge
                    ? "SSH 事务推送"
                    : "离线网页版"}
              </Badge>
            </div>
            <p className="text-xs text-[var(--mf-ink-secondary)] leading-relaxed">
              {hasBridge
                ? "自动备份 → Base64+SHA256 传输 → 远端 mihomo -t 预检 → 原子替换重载 → 实机 nftables 回验，失败零破坏并支持一键回滚。"
                : "直连路由器 SSH 需使用 Windows 桌面版 MihomoForge.exe；当前离线网页版仍可手动下载配置与部署脚本。"}
            </p>
            {!hasBridge && (
              <div className="flex items-center gap-2 rounded-[10px] border border-warning/25 bg-warning-container/45 px-2.5 py-1.5 text-[11px] text-on-warning-container">
                <MonitorOff className="h-3.5 w-3.5 text-warning shrink-0" />
                <span>请运行桌面版 MihomoForge.exe 启用一键推送与回滚</span>
              </div>
            )}
            <Button
              variant="filled"
              size="lg"
              className="w-full"
              onClick={() => setPushDialogOpen(true)}
            >
              <Send className="h-4 w-4" />
              一键推送并应用到路由器
            </Button>
          </BentoCard>

          <BentoCard innerClassName="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--mf-ink-primary)]">
                <Router className="h-4 w-4 text-[var(--mf-ink-secondary)]" />
                OpenWrt 手动部署步骤
              </span>
              <Badge variant="default">
                {ui.nikki.proxyMode === "redirect-tun" ? "Redirect+TUN" : "TPROXY"}
              </Badge>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline">{stats.enabledMembers} 启用成员</Badge>
              <Badge variant="outline">{stats.enabledDevices} 台白名单设备</Badge>
              <Badge variant="outline" className="font-mono">
                DNS :{ui.nikki.dnsListenPort.trim() || DEFAULT_NIKKI_DNS_PORT}
              </Badge>
            </div>

            <ol className="divide-y divide-[var(--mf-divider)] text-xs text-[var(--mf-ink-secondary)]">
              <li className="py-2.5 space-y-1">
                <div className="font-medium text-[var(--mf-ink-primary)]">1. 上传配置文件到路由器</div>
                <div className="font-mono text-[11px] break-all text-[var(--mf-ink-secondary)]">
                  scp {nikkiYamlName} root@&lt;router-ip&gt;:{uploadTargetPath}
                </div>
              </li>
              <li className="py-2.5 space-y-1">
                <div className="font-medium text-[var(--mf-ink-primary)]">
                  2. 执行幂等部署脚本（写白名单 &amp; 关硬件卸载）
                </div>
                <div className="font-mono text-[11px] break-all text-[var(--mf-ink-secondary)]">
                  scp nikki-deploy.sh root@&lt;router-ip&gt;:/tmp/ &amp;&amp; ssh root@&lt;router-ip&gt; sh /tmp/nikki-deploy.sh
                </div>
              </li>
              <li className="pt-2.5 space-y-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--mf-ink-primary)]">
                  <Terminal className="h-3.5 w-3.5 text-[var(--mf-ink-secondary)]" />
                  <span>3. 面板验证与直连切换</span>
                </div>
                <div className="text-[11px] text-[var(--mf-ink-muted)] leading-relaxed">
                  打开路由器 Zashboard（9090 端口），按成员独立选节点或一键切为{" "}
                  <code className="font-mono text-[var(--mf-ink-primary)]">DIRECT</code> 软直连。
                </div>
              </li>
            </ol>
          </BentoCard>

          {hasBridge && (
            <>
              <BentoCard innerClassName="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    本机内核真机校验 (-t)
                  </span>
                  <Badge variant="default" className="font-mono">
                    {nikkiYamlName}
                  </Badge>
                </div>
                <div className="glass-surface-subtle rounded-[10px] px-3 py-2 font-mono text-[11px] text-[var(--mf-ink-secondary)] break-all">
                  {desktopMihomoPath || "未选择内核（verge-mihomo.exe / FlClashCore.exe）"}
                </div>
                {ui.nikki.profileMode === "mixin" && (
                  <div className="text-[11px] text-[var(--mf-ink-muted)]">
                    当前为 Mixin 混入片段，完整验签请切至单文件模式或在路由器端与主订阅合并后执行。
                  </div>
                )}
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
                      "max-h-36 overflow-y-auto whitespace-pre-wrap rounded-[10px] p-2.5 font-mono text-[11px]",
                      desktopMihomoOutput.ok === true
                        ? "bg-success-container text-on-success-container"
                        : desktopMihomoOutput.ok === false
                          ? "bg-error-container text-on-error-container"
                          : "glass-surface-subtle text-[var(--mf-ink-primary)]"
                    )}
                  >
                    {desktopMihomoOutput.text}
                  </pre>
                )}
              </BentoCard>

              <BentoCard innerClassName="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--mf-ink-primary)]">
                    原子备份覆盖导出
                  </span>
                  <Badge variant="default" className="font-mono">
                    {activeFileName}
                  </Badge>
                </div>
                <div className="glass-surface-subtle rounded-[10px] px-3 py-2 font-mono text-[11px] text-[var(--mf-ink-secondary)] break-all">
                  {desktopExportPath || "尚未指定目标文件路径（覆写前自动 .bak 备份）"}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => pickDesktopExportPath(nikkiTab)}
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    选路径
                  </Button>
                  <Button
                    variant="filled"
                    size="sm"
                    className="flex-1"
                    onClick={() => runDesktopExportOverwrite(nikkiTab)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    覆盖写入 {activeFileName}
                  </Button>
                </div>
                {desktopExportOutput.text && (
                  <div
                    className={cn(
                      "whitespace-pre-wrap rounded-[10px] p-2.5 font-mono text-[11px]",
                      desktopExportOutput.ok === true
                        ? "bg-success-container text-on-success-container"
                        : desktopExportOutput.ok === false
                          ? "bg-error-container text-on-error-container"
                          : "glass-surface-subtle text-[var(--mf-ink-primary)]"
                    )}
                  >
                    {desktopExportOutput.text}
                  </div>
                )}
              </BentoCard>
            </>
          )}
        </motion.div>
      </div>

      <RouterPushDialog open={pushDialogOpen} onOpenChange={setPushDialogOpen} />
    </motion.div>
  );
};
