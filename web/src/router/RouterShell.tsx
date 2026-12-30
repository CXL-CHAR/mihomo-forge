import React, { Suspense, lazy, useState } from "react";
import {
  AlertTriangle,
  Cpu,
  ExternalLink,
  GitBranch,
  Globe2,
  HardDrive,
  Layers,
  Lock,
  Moon,
  RefreshCw,
  Rocket,
  Save,
  Server,
  SlidersHorizontal,
  Sun,
  Users
} from "lucide-react";
import { VERSION } from "@engine";
import { useForge } from "../store/useForgeStore";
import type { NavSection } from "../store/types";
import { resolveEffectiveDark } from "../theme/m3";
import { Button } from "../components/ui/Button";
import { cn } from "../components/ui/utils";
const ProfileManagerDialog = lazy(() =>
  import("../features/shell/ProfileManagerDialog").then((m) => ({
    default: m.ProfileManagerDialog
  }))
);

interface RouterShellProps {
  children: React.ReactNode;
}

export type RouterNavId =
  | "sources"
  | "nodes"
  | "groups"
  | "rules"
  | "nikki-members"
  | "nikki-export";

export const RouterShell: React.FC<RouterShellProps> = ({ children }) => {
  const {
    ui,
    activeNav,
    setActiveNav,
    activeProfile,
    liveNodePool,
    validation,
    dirty,
    themeMode,
    themeSeed,
    setTheme,
    routerHealth,
    routerTesting,
    testRouterConnection,
    routerWorkspaceDirty,
    routerWorkspaceSaving,
    routerAuthRequired,
    saveWorkspaceToRouter
  } = useForge();

  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const isDark = resolveEffectiveDark(themeMode);
  const enabledRegionsCount = Object.values(ui.regions).filter((r) => r.checked).length;
  const enabledMembersCount = ui.nikki.members.filter((m) => m.enabled).length;
  const enabledDevicesCount = ui.nikki.members
    .filter((m) => m.enabled)
    .reduce((acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length, 0);

  // Normalize any legacy nav id into our 6 flat router tabs
  const effectiveNav: RouterNavId =
    activeNav === "nikki-devices"
      ? "nikki-members"
      : activeNav === "nikki-network" || activeNav === "export"
        ? "nikki-export"
        : (activeNav as RouterNavId);

  const navItems: Array<{
    id: RouterNavId;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    dot?: "error" | "warn" | "ok";
  }> = [
    {
      id: "sources",
      label: "订阅与节点源",
      shortLabel: "订阅",
      icon: Globe2,
      badge: ui.providers.length + ui.customNodes.length || undefined
    },
    {
      id: "nodes",
      label: "节点探索",
      shortLabel: "节点",
      icon: Server,
      badge: liveNodePool.length || undefined
    },
    {
      id: "groups",
      label: "策略分组",
      shortLabel: "分组",
      icon: Layers,
      badge: enabledRegionsCount + ui.customGroups.length || undefined
    },
    {
      id: "rules",
      label: "分流规则",
      shortLabel: "规则",
      icon: GitBranch,
      badge: ui.ruleItems.length || undefined
    },
    {
      id: "nikki-members",
      label: "成员与设备",
      shortLabel: "成员",
      icon: Users,
      badge: enabledDevicesCount > 0 ? `${enabledMembersCount}/${enabledDevicesCount}` : enabledMembersCount
    },
    {
      id: "nikki-export",
      label: "网络与应用",
      shortLabel: "应用",
      icon: Rocket,
      dot: !validation.ok ? "error" : dirty ? "warn" : "ok"
    }
  ];

  const activeMeta = navItems.find((n) => n.id === effectiveNav) || navItems[0];
  const nikkiRunning = routerHealth?.nikkiStatus === "running";
  const safeLoginUrl =
    routerAuthRequired?.loginUrl &&
    /^\/(?!\/)[^\s\\]*$/.test(routerAuthRequired.loginUrl)
      ? routerAuthRequired.loginUrl
      : "/cgi-bin/luci/";

  const handleToggleTheme = (ev: React.MouseEvent<HTMLButtonElement>) => {
    setTheme(themeSeed, isDark ? "light" : "dark", { x: ev.clientX, y: ev.clientY });
  };

  return (
    <div className="h-screen overflow-hidden w-full bg-[var(--mf-canvas-bg)] text-[var(--mf-ink-primary)] flex flex-col lg:flex-row">
      {/* Desktop / Tablet Left Rail */}
      <aside className="hidden lg:flex lg:w-[216px] lg:shrink-0 lg:flex-col border-r border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-3 py-4 h-full">
        <div className="flex items-center gap-2.5 px-2 pb-4 border-b border-[var(--mf-divider)]">
          <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)] font-semibold text-xs tracking-tight shrink-0">
            MF
          </div>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold tracking-[-0.02em] truncate">
              Mihomo Forge
            </div>
            <div className="text-[10.5px] font-mono text-[var(--mf-ink-muted)] truncate">
              Router · v{VERSION}
            </div>
          </div>
        </div>

        <nav aria-label="主导航" className="mt-3 flex-1 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === effectiveNav;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveNav(item.id as NavSection)}
                className={cn(
                  "w-full flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[13px] font-medium transition-colors cursor-pointer",
                  active
                    ? "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)]"
                    : "text-[var(--mf-ink-secondary)] hover:bg-[var(--mf-nav-hover-bg)] hover:text-[var(--mf-ink-primary)]"
                )}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10.5px] font-mono leading-none",
                      active
                        ? "bg-white/20 text-[var(--mf-btn-on-primary)]"
                        : "bg-[var(--mf-nav-hover-bg)] text-[var(--mf-ink-muted)]"
                    )}
                  >
                    {item.badge}
                  </span>
                )}
                {item.dot && (
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full shrink-0",
                      item.dot === "error"
                        ? "bg-error"
                        : item.dot === "warn"
                          ? "bg-warning"
                          : "bg-success"
                    )}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Compact Router Telemetry + LuCI Link */}
        <div className="mt-3 pt-3 border-t border-[var(--mf-divider)] space-y-2 text-[11px] text-[var(--mf-ink-secondary)]">
          <div className="flex items-center justify-between px-1">
            <span className="flex items-center gap-1.5 font-medium text-[var(--mf-ink-primary)]">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  nikkiRunning ? "bg-success" : "bg-warning"
                )}
              />
              {routerHealth?.host || "本机路由器"}
            </span>
            <button
              type="button"
              title="刷新路由器体检"
              disabled={routerTesting}
              onClick={() => testRouterConnection()}
              className="p-1 rounded hover:bg-[var(--mf-nav-hover-bg)] text-[var(--mf-ink-muted)] hover:text-[var(--mf-ink-primary)] cursor-pointer"
            >
              <RefreshCw className={cn("h-3 w-3", routerTesting && "animate-spin")} />
            </button>
          </div>
          {routerHealth && (
            <div className="grid grid-cols-2 gap-1.5 px-1 font-mono text-[10.5px]">
              <div className="rounded-[7px] bg-[var(--mf-nav-hover-bg)]/60 px-2 py-1">
                <div className="text-[9.5px] text-[var(--mf-ink-muted)]">可用 RAM</div>
                <div className="text-[var(--mf-ink-primary)]">
                  {routerHealth.memAvailMb ?? "-"} MB
                </div>
              </div>
              <div className="rounded-[7px] bg-[var(--mf-nav-hover-bg)]/60 px-2 py-1">
                <div className="text-[9.5px] text-[var(--mf-ink-muted)]">Overlay 余</div>
                <div className="text-[var(--mf-ink-primary)]">
                  {routerHealth.overlayAvail || "-"}
                </div>
              </div>
              {routerHealth.zramTotalMb ? (
                <div className="col-span-2 rounded-[7px] bg-[var(--mf-nav-hover-bg)]/60 px-2 py-1 flex items-center justify-between">
                  <span className="text-[9.5px] text-[var(--mf-ink-muted)]">
                    ZRAM ({routerHealth.zramComp || "lz4"})
                  </span>
                  <span className="text-[var(--mf-ink-primary)]">
                    {routerHealth.zramUsedMb ?? 0}/{routerHealth.zramTotalMb} MB
                  </span>
                </div>
              ) : null}
            </div>
          )}
          <a
            href="/cgi-bin/luci/admin/services/nikki"
            className="flex items-center justify-between rounded-[8px] px-2 py-1.5 text-[11.5px] text-[var(--mf-ink-secondary)] hover:bg-[var(--mf-nav-hover-bg)] hover:text-[var(--mf-ink-primary)] transition-colors"
          >
            <span>返回 LuCI / Nikki</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {/* Sticky Top Bar */}
        <header className="shrink-0 z-20 border-b border-[var(--mf-divider)] bg-[var(--mf-canvas-bg)] px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-[16px] sm:text-[18px] font-semibold tracking-[-0.02em] truncate">
              {activeMeta.label}
            </h1>
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              title="管理工程方案与 JSON 导入导出"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] px-2.5 py-0.5 text-[11.5px] text-[var(--mf-ink-secondary)] hover:text-[var(--mf-ink-primary)] cursor-pointer max-w-[130px] sm:max-w-[180px]"
            >
              <SlidersHorizontal className="h-3 w-3 shrink-0" />
              <span className="truncate">{activeProfile?.name || "默认方案"}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Mobile compact health badge */}
            {routerHealth && (
              <div className="hidden sm:flex lg:hidden items-center gap-2 text-[11px] font-mono text-[var(--mf-ink-secondary)] mr-1">
                <span className="inline-flex items-center gap-1">
                  <Cpu className="h-3 w-3" />
                  {routerHealth.memAvailMb ?? "-"}M
                </span>
                <span className="inline-flex items-center gap-1">
                  <HardDrive className="h-3 w-3" />
                  {routerHealth.overlayAvail || "-"}
                </span>
              </div>
            )}

            {/* Explicit Save to Router Flash (SPI-NAND Wear Protection) */}
            <Button
              variant={routerWorkspaceDirty ? "filled" : "outlined"}
              size="sm"
              disabled={routerWorkspaceSaving}
              onClick={saveWorkspaceToRouter}
              title="编辑草稿仅暂存浏览器；点击此处压缩原子写入路由器 /etc/mihomo-forge，减少闪存擦写"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {routerWorkspaceSaving
                  ? "保存中…"
                  : routerWorkspaceDirty
                    ? "保存到路由器 *"
                    : "已保存"}
              </span>
              <span className="sm:hidden">{routerWorkspaceDirty ? "保存*" : "保存"}</span>
            </Button>

            {/* Quick Theme Toggle */}
            <button
              type="button"
              aria-label={isDark ? "切换浅色" : "切换深色"}
              onClick={handleToggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] text-[var(--mf-ink-secondary)] hover:text-[var(--mf-ink-primary)] cursor-pointer"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </header>

        {/* Security / Session Banners */}
        {(routerAuthRequired || routerHealth?.rootPasswordEmpty) && (
        <div className="shrink-0 px-3 sm:px-5 pt-2.5 space-y-2">
          {routerAuthRequired && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-error/35 bg-error-container/50 px-3.5 py-2 text-xs text-on-error-container">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-error shrink-0" />
                <span>{routerAuthRequired.message}</span>
              </div>
              <a
                href={safeLoginUrl}
                className="inline-flex items-center gap-1 rounded-[8px] bg-error px-2.5 py-1 text-[11.5px] font-medium text-white"
              >
                前往 LuCI 登录
              </a>
            </div>
          )}

          {routerHealth?.rootPasswordEmpty && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/35 bg-warning-container/50 px-3.5 py-2 text-xs text-on-warning-container">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
                <span>
                  安全提示：当前路由器 <code className="font-mono">root</code> 密码为空，建议先设置强密码再长期开放 Web 管理界面。
                </span>
              </div>
              <a
                href="/cgi-bin/luci/admin/system/admin"
                className="inline-flex items-center gap-1 rounded-[8px] border border-warning/40 px-2.5 py-1 text-[11.5px] font-medium hover:bg-warning/10"
              >
                前往设置密码
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>
        )}

        {/* Main Workspace Canvas */}
        <main className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-3 pb-20 lg:pb-4 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="移动端底部导航"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--mf-divider)] bg-[var(--mf-card-bg)] grid grid-cols-6 px-1 pt-1.5 router-bottom-nav"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = item.id === effectiveNav;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveNav(item.id as NavSection)}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 py-1 rounded-[8px] text-[10.5px] font-medium cursor-pointer relative",
                active
                  ? "text-[var(--mf-ink-primary)] font-semibold"
                  : "text-[var(--mf-ink-muted)]"
              )}
            >
              <div className="relative">
                <Icon className="h-4 w-4" />
                {item.dot && (
                  <span
                    className={cn(
                      "absolute -top-0.5 -right-1 h-1.5 w-1.5 rounded-full",
                      item.dot === "error"
                        ? "bg-error"
                        : item.dot === "warn"
                          ? "bg-warning"
                          : "bg-success"
                    )}
                  />
                )}
              </div>
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {profileModalOpen && (
        <Suspense fallback={null}>
          <ProfileManagerDialog
            open={profileModalOpen}
            onOpenChange={setProfileModalOpen}
          />
        </Suspense>
      )}
    </div>
  );
};
