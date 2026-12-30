import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Fingerprint,
  FolderSearch,
  HardDrive,
  KeyRound,
  Lock,
  MonitorOff,
  RefreshCw,
  Router,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import type { RouterAuthMode } from "../../bridge/desktop";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";

interface RouterConnectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const AUTH_MODE_OPTIONS: Array<{ value: RouterAuthMode; label: string }> = [
  { value: "password", label: "密码认证 (OpenWrt root 密码)" },
  { value: "key", label: "SSH 私钥文件认证 (~/.ssh/id_*)" },
  { value: "none", label: "空密码认证 (刚刷机的默认 OpenWrt)" }
];

export const RouterConnectDialog: React.FC<RouterConnectDialogProps> = ({
  open,
  onOpenChange
}) => {
  const {
    hasBridge,
    routerConfig,
    routerSecret,
    routerHealth,
    routerTesting,
    routerTestError,
    routerFingerprintPrompt,
    updateRouterConfigDraft,
    updateRouterSecret,
    saveRouterConfig,
    pickRouterKey,
    testRouterConnection,
    confirmRouterFingerprint
  } = useForge();

  const fingerprintChanged = Boolean(routerFingerprintPrompt?.previousFingerprint);
  const [portText, setPortText] = useState(() => String(routerConfig.port || 22));

  useEffect(() => {
    setPortText(String(routerConfig.port || 22));
  }, [open]);

  useEffect(() => {
    const nextPort = routerConfig.port || 22;
    setPortText((prev) => {
      const trimmed = prev.trim();
      const parsed = /^\d+$/.test(trimmed) ? parseInt(trimmed, 10) : NaN;
      return parsed === nextPort ? prev : String(nextPort);
    });
  }, [routerConfig.port]);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && routerFingerprintPrompt) {
          confirmRouterFingerprint(false);
        }
        onOpenChange(v);
      }}
      title={
        routerFingerprintPrompt
          ? fingerprintChanged
            ? "安全警告：路由器 SSH 指纹已变更"
            : "首次连接：确认路由器 SSH 指纹 (TOFU)"
          : "路由器 SSH 直连与健康体检"
      }
      description={
        routerFingerprintPrompt
          ? "核对 OpenWrt 路由器主机的 SHA256 指纹后，再决定是否信任并继续连接。"
          : "Windows 桌面版通过托管 SSH.NET 直连 OpenWrt Dropbear / OpenSSH；凭据仅由 Windows DPAPI 本机加密存储，绝不写入工程 JSON。"
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-3.5">
        {/* 离线网页版降级提示 */}
        {!hasBridge && (
          <div className="rounded-[12px] border border-warning/30 bg-warning-container/40 p-3.5 flex items-start gap-2.5 text-xs">
            <MonitorOff className="h-4 w-4 text-warning shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-on-warning-container">
                当前为离线网页版 · 路由器直连需使用 Windows 桌面版 MihomoForge.exe
              </div>
              <p className="text-[11.5px] text-[var(--mf-ink-secondary)] leading-relaxed">
                浏览器沙盒无法直接发起局域网 SSH 连接。请运行桌面版{" "}
                <code className="font-mono">MihomoForge.exe</code> 以启用在线设备拉取、配置回读与一键安全推送；离线网页版仍 100% 支持生成并手动下载{" "}
                <code className="font-mono">forge-nikki.yaml</code> 与{" "}
                <code className="font-mono">nikki-deploy.sh</code>。
              </p>
            </div>
          </div>
        )}

        {/* TOFU SHA256 指纹确认面板 */}
        {routerFingerprintPrompt && (
          <div
            className={cn(
              "rounded-[12px] p-3.5 space-y-3 border",
              fingerprintChanged
                ? "border-error/45 bg-error-container/35"
                : "border-[var(--mf-ink-primary)]/30 bg-[var(--mf-nav-active-bg)]"
            )}
          >
            <div className="flex items-start gap-2.5">
              {fingerprintChanged ? (
                <ShieldAlert className="h-5 w-5 text-error shrink-0 mt-0.5" />
              ) : (
                <Fingerprint className="h-5 w-5 text-[var(--mf-ink-primary)] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-[var(--mf-ink-primary)]">
                    {fingerprintChanged
                      ? "检测到路由器主机公钥指纹发生变化！"
                      : "首次连接该路由器，请确认主机指纹"}
                  </span>
                  <Badge variant={fingerprintChanged ? "error" : "primary"} className="font-mono">
                    {routerFingerprintPrompt.host}:{routerFingerprintPrompt.port}
                  </Badge>
                  {routerFingerprintPrompt.keyType && (
                    <Badge variant="outline" className="font-mono">
                      {routerFingerprintPrompt.keyType}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-[var(--mf-ink-secondary)] leading-relaxed">
                  {fingerprintChanged
                    ? "如果您刚刚重刷了 OpenWrt 固件或更换了路由器，指纹变化属于正常现象；否则宿舍局域网可能存在中间人劫持风险，请谨慎核对后再信任！"
                    : "确认信任后，该主机的 SHA256 指纹将加密保存在本机（TOFU 机制），后续连接将自动校验防篡改。"}
                </p>
              </div>
            </div>

            <div className="space-y-2 rounded-[10px] bg-[var(--mf-card-bg-hover)] border border-[var(--mf-divider)] p-3 font-mono text-[11.5px]">
              {fingerprintChanged && (
                <div className="space-y-0.5">
                  <div className="text-[10.5px] font-sans text-[var(--mf-ink-muted)]">
                    原信任指纹：
                  </div>
                  <div className="break-all text-[var(--mf-ink-muted)] line-through">
                    {routerFingerprintPrompt.previousFingerprint}
                  </div>
                </div>
              )}
              <div className="space-y-0.5">
                <div className="text-[10.5px] font-sans text-[var(--mf-ink-muted)]">
                  本次收到的 SHA256 指纹：
                </div>
                <div
                  className={cn(
                    "break-all font-semibold",
                    fingerprintChanged ? "text-error" : "text-[var(--mf-ink-primary)]"
                  )}
                >
                  {routerFingerprintPrompt.fingerprint}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="outlined"
                size="sm"
                onClick={() => confirmRouterFingerprint(false)}
              >
                拒绝并中止
              </Button>
              <Button
                variant={fingerprintChanged ? "danger" : "filled"}
                size="sm"
                onClick={() => confirmRouterFingerprint(true)}
              >
                <ShieldCheck className="h-4 w-4" />
                {fingerprintChanged ? "确认已重刷固件，更新并信任" : "信任该指纹并继续"}
              </Button>
            </div>
          </div>
        )}

        {/* 连接参数表单 */}
        <div className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label
                htmlFor="router-host"
                className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1"
              >
                路由器地址 (Host / IP)
              </label>
              <Input
                id="router-host"
                aria-label="路由器地址"
                mono
                disabled={!hasBridge}
                value={routerConfig.host}
                onChange={(e) => updateRouterConfigDraft({ host: e.target.value })}
                placeholder="192.168.10.1"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="router-port"
                className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1"
              >
                SSH 端口
              </label>
              <Input
                id="router-port"
                aria-label="SSH 端口"
                mono
                disabled={!hasBridge}
                value={portText}
                onChange={(e) => {
                  const raw = e.target.value;
                  setPortText(raw);
                  const trimmed = raw.trim();
                  if (/^\d+$/.test(trimmed)) {
                    const n = parseInt(trimmed, 10);
                    if (n >= 1 && n <= 65535) {
                      updateRouterConfigDraft({ port: n });
                    }
                  }
                }}
                onBlur={() => {
                  const trimmed = portText.trim();
                  const n = /^\d+$/.test(trimmed) ? parseInt(trimmed, 10) : NaN;
                  const valid = Number.isFinite(n) && n >= 1 && n <= 65535 ? n : 22;
                  setPortText(String(valid));
                  if (valid !== routerConfig.port) {
                    updateRouterConfigDraft({ port: valid });
                  }
                }}
                placeholder="22"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="router-username"
                className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1"
              >
                用户名
              </label>
              <Input
                id="router-username"
                aria-label="SSH 用户名"
                mono
                disabled={!hasBridge}
                value={routerConfig.username}
                onChange={(e) => updateRouterConfigDraft({ username: e.target.value })}
                placeholder="root"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1">
                认证方式 (authMode)
              </label>
              <Select
                aria-label="SSH 认证方式"
                disabled={!hasBridge}
                value={routerConfig.authMode}
                onValueChange={(v) =>
                  updateRouterConfigDraft({
                    authMode:
                      v === "key" || v === "none" || v === "password" ? v : "password"
                  })
                }
                options={AUTH_MODE_OPTIONS}
              />
            </div>

            {routerConfig.authMode === "password" && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="router-password"
                    className="text-xs font-medium text-[var(--mf-ink-primary)]"
                  >
                    SSH 密码
                  </label>
                  {routerConfig.hasSavedSecret && (
                    <Badge variant="success" className="text-[10px]">
                      <Lock className="h-2.5 w-2.5" />
                      已本机加密保存
                    </Badge>
                  )}
                </div>
                <Input
                  id="router-password"
                  aria-label="SSH 密码"
                  type="password"
                  disabled={!hasBridge}
                  value={routerSecret.password}
                  onChange={(e) => updateRouterSecret({ password: e.target.value })}
                  placeholder={
                    routerConfig.hasSavedSecret
                      ? "留空则直接复用本机加密凭据"
                      : "输入 OpenWrt root 密码"
                  }
                />
              </div>
            )}

            {routerConfig.authMode === "none" && (
              <div className="flex items-end">
                <div className="w-full rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2 text-[11.5px] text-[var(--mf-ink-secondary)]">
                  空密码模式：适用于刚刷机未设置 root 密码的 OpenWrt 路由器。
                </div>
              </div>
            )}
          </div>

          {routerConfig.authMode === "key" && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label
                  htmlFor="router-keypath"
                  className="block text-xs font-medium text-[var(--mf-ink-primary)] mb-1"
                >
                  私钥文件路径
                </label>
                <div className="flex gap-2">
                  <Input
                    id="router-keypath"
                    aria-label="SSH 私钥路径"
                    mono
                    disabled={!hasBridge}
                    value={routerConfig.keyPath}
                    onChange={(e) => updateRouterConfigDraft({ keyPath: e.target.value })}
                    placeholder="C:\Users\...\id_ed25519"
                  />
                  <Button
                    variant="outlined"
                    size="sm"
                    disabled={!hasBridge}
                    onClick={pickRouterKey}
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    选择私钥
                  </Button>
                </div>
              </div>
              <div className="sm:col-span-5">
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="router-passphrase"
                    className="text-xs font-medium text-[var(--mf-ink-primary)]"
                  >
                    私钥口令（可选）
                  </label>
                  {routerConfig.hasSavedSecret && (
                    <Badge variant="success" className="text-[10px]">
                      已本机加密保存
                    </Badge>
                  )}
                </div>
                <Input
                  id="router-passphrase"
                  aria-label="私钥口令"
                  type="password"
                  disabled={!hasBridge}
                  value={routerSecret.keyPassphrase}
                  onChange={(e) => updateRouterSecret({ keyPassphrase: e.target.value })}
                  placeholder={routerConfig.hasSavedSecret ? "留空复用已保存口令" : "无口令可留空"}
                />
              </div>
            </div>
          )}

          {/* DPAPI 记住凭据开关 */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-2.5 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
              <KeyRound className="h-4 w-4 text-[var(--mf-ink-secondary)] shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-[var(--mf-ink-primary)]">
                  本机 DPAPI 加密记住凭据 (router-conn.dat)
                </div>
                <div className="text-[11px] text-[var(--mf-ink-muted)]">
                  仅限当前 Windows 账户解密，绝不写入 workspace.json、工程导出 JSON 或浏览器缓存。
                </div>
              </div>
              <Switch
                aria-label="本机 DPAPI 加密记住凭据"
                disabled={!hasBridge}
                checked={routerConfig.rememberSecret}
                onCheckedChange={(v) => updateRouterConfigDraft({ rememberSecret: v })}
              />
            </label>
            {hasBridge && routerConfig.hasSavedSecret && (
              <Button
                variant="text"
                size="sm"
                onClick={() => saveRouterConfig(undefined, { clearSavedSecret: true })}
                className="text-error hover:bg-error-container/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清除已存凭据
              </Button>
            )}
          </div>

          {/* 按钮栏 */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
            <Button
              variant="outlined"
              size="sm"
              disabled={!hasBridge}
              onClick={() => saveRouterConfig()}
            >
              <Save className="h-3.5 w-3.5" />
              保存连接配置
            </Button>
            <Button
              variant="filled"
              size="sm"
              disabled={!hasBridge || routerTesting}
              onClick={() => testRouterConnection()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", routerTesting && "animate-spin")} />
              {routerTesting ? "正在连接体检…" : "测试连接与体检"}
            </Button>
          </div>
        </div>

        {/* 错误回显 */}
        {routerTestError && (
          <div className="flex items-start gap-2 rounded-[12px] border border-error/35 bg-error-container/40 px-3.5 py-2.5 text-xs text-on-error-container">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-error" />
            <span className="break-all">{routerTestError}</span>
          </div>
        )}

        {/* 健康体检指标卡片 */}
        {routerHealth && (
          <div className="glass-surface-subtle rounded-[12px] p-3.5 space-y-3 border-success/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--mf-ink-primary)]">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <span>路由器健康体检报告</span>
                <Badge variant="success" className="font-mono">
                  <span className="h-1.5 w-1.5 rounded-full bg-success live-dot" />
                  {routerHealth.host || routerConfig.host}
                </Badge>
              </div>
              <Badge
                variant={
                  /running/i.test(String(routerHealth.nikkiStatus || "")) ? "success" : "warning"
                }
              >
                Nikki: {routerHealth.nikkiStatus || "unknown"}
              </Badge>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
                <div className="text-[10.5px] text-[var(--mf-ink-muted)]">固件 / 系统</div>
                <div className="font-medium text-[var(--mf-ink-primary)] truncate mt-0.5" title={routerHealth.firmware}>
                  {routerHealth.firmware || "-"}
                </div>
              </div>
              <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
                <div className="text-[10.5px] text-[var(--mf-ink-muted)]">Mihomo 内核</div>
                <div className="font-mono text-[11.5px] text-[var(--mf-ink-primary)] truncate mt-0.5" title={routerHealth.mihomoVersion}>
                  {routerHealth.mihomoVersion || "-"}
                </div>
              </div>
              <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
                <div className="text-[10.5px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                  <HardDrive className="h-3 w-3" />
                  /overlay 剩余
                </div>
                <div className="font-mono text-[11.5px] text-[var(--mf-ink-primary)] mt-0.5">
                  {routerHealth.overlayAvail || "-"}
                  {routerHealth.overlayUsePct ? ` (${routerHealth.overlayUsePct})` : ""}
                </div>
              </div>
              <div className="rounded-[10px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-2.5">
                <div className="text-[10.5px] text-[var(--mf-ink-muted)] flex items-center gap-1">
                  <Cpu className="h-3 w-3" />
                  可用内存
                </div>
                <div className="font-mono text-[11.5px] text-[var(--mf-ink-primary)] mt-0.5">
                  {routerHealth.memAvailMb != null && String(routerHealth.memAvailMb) !== ""
                    ? `${routerHealth.memAvailMb} MB`
                    : "-"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--mf-ink-muted)]">
              {routerHealth.kernel && (
                <Badge variant="outline" className="font-mono">
                  Kernel {routerHealth.kernel}
                </Badge>
              )}
              {routerHealth.activeProfile && (
                <Badge variant="outline" className="font-mono">
                  Profile: {routerHealth.activeProfile}
                </Badge>
              )}
              <Badge
                variant={
                  routerHealth.flowOffloading || routerHealth.flowOffloadingHw
                    ? "warning"
                    : "success"
                }
              >
                硬件卸载：
                {routerHealth.flowOffloadingHw
                  ? "HW 已开启（建议关闭）"
                  : routerHealth.flowOffloading
                    ? "SW 已开启（建议关闭）"
                    : "已关闭"}
              </Badge>
              {(routerHealth.fingerprint || routerConfig.trustedFingerprint) && (
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] truncate max-w-full">
                  <Router className="h-3 w-3 shrink-0" />
                  {routerHealth.fingerprint || routerConfig.trustedFingerprint}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
