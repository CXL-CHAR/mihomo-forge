import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  FolderOpen,
  GitBranch,
  Globe2,
  Layers,
  Monitor,
  MonitorSmartphone,
  Moon,
  PanelLeft,
  Rocket,
  Router,
  Server,
  SlidersHorizontal,
  Sun,
  Users
} from "lucide-react";
import { VERSION } from "@engine";
import { useForge } from "../../store/useForgeStore";
import type { NavSection } from "../../store/types";
import type { ThemeMode } from "../../theme/m3";
import { M3_EMPHASIZED, PAGE_VARIANTS, SPRING_NAV } from "../../theme/motion";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/Popover";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";
import { TopBar } from "./TopBar";
import { CommandPalette } from "./CommandPalette";
import { ProfileManagerDialog } from "./ProfileManagerDialog";
import { RouterConnectDialog } from "../nikki/RouterConnectDialog";

interface AppShellProps {
  children: React.ReactNode;
}

const THEME_OPTIONS: ReadonlyArray<{
  id: ThemeMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
  { id: "system", label: "跟随系统", icon: Monitor }
];

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const {
    ui,
    hasBridge,
    appMode,
    activeNav,
    setActiveNav,
    liveNodePool,
    validation,
    generated,
    dirty,
    themeMode,
    themeSeed,
    setTheme,
    reducedMotion,
    setReducedMotion,
    openDesktopDataDir,
    routerConnectOpen,
    setRouterConnectOpen,
    routerFingerprintPrompt
  } = useForge();
  const [collapsed, setCollapsed] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const enabledRegionsCount = Object.values(ui.regions).filter((r) => r.checked).length;
  const enabledNikkiMembersCount = ui.nikki.members.filter((m) => m.enabled).length;
  const enabledNikkiDevicesCount = ui.nikki.members
    .filter((m) => m.enabled)
    .reduce((acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length, 0);

  const isNikkiMode = appMode === "nikki";
  const statusDot: "error" | "ok" | "warn" | undefined = !validation.ok
    ? "error"
    : generated && !dirty
      ? "ok"
      : dirty
        ? "warn"
        : undefined;

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    dot?: "error" | "ok" | "warn";
  }> = isNikkiMode
    ? [
        {
          id: "nikki-members",
          label: "成员与方案",
          icon: Users,
          badge: enabledNikkiMembersCount
        },
        {
          id: "nikki-devices",
          label: "设备与白名单",
          icon: MonitorSmartphone,
          badge: enabledNikkiDevicesCount
        },
        {
          id: "nikki-network",
          label: "路由与网络",
          icon: Router
        },
        {
          id: "nikki-export",
          label: "生成与部署",
          icon: Rocket,
          dot: statusDot
        }
      ]
    : [
        {
          id: "sources",
          label: "概览与订阅",
          icon: Globe2,
          badge: ui.providers.length + ui.customNodes.length
        },
        {
          id: "nodes",
          label: "节点探索",
          icon: Server,
          badge: liveNodePool.length || undefined
        },
        {
          id: "groups",
          label: "策略分组",
          icon: Layers,
          badge: enabledRegionsCount + ui.customGroups.length
        },
        {
          id: "rules",
          label: "分流规则",
          icon: GitBranch,
          badge: ui.ruleItems.length
        },
        {
          id: "export",
          label: "生成与部署",
          icon: Rocket,
          dot: statusDot
        }
      ];

  const activeNavMeta = navItems.find((item) => item.id === activeNav) || navItems[0];

  const handleThemeModeSelect = (mode: ThemeMode, ev: React.MouseEvent<HTMLButtonElement>) => {
    setTheme(themeSeed, mode, { x: ev.clientX, y: ev.clientY });
  };

  return (
    <div className="relative flex h-screen w-screen overflow-hidden text-on-surface">
      {/* Neutral cool-mist / carbon-sheen canvas backdrop */}
      <div aria-hidden="true" className="mf-backdrop" />

      <div className="relative z-10 flex h-full w-full overflow-hidden">
        {/* Frameless slim sidebar rail directly on mist canvas */}
        <aside
          className={cn(
            "flex h-full shrink-0 flex-col select-none transition-[width,padding] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
            collapsed ? "w-[64px] px-2 py-3.5" : "w-[174px] py-3.5 pl-3 pr-2.5"
          )}
        >
          {/* Brand title + collapse toggle */}
          <div
            className={cn(
              "mb-3.5 flex h-9 shrink-0 items-center",
              collapsed ? "justify-center" : "justify-between pl-2.5 pr-1"
            )}
          >
            {!collapsed && (
              <span className="truncate text-[15px] font-bold tracking-[-0.025em] text-on-surface whitespace-nowrap">
                Mihomo Forge
              </span>
            )}
            <button
              type="button"
              aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
              title={collapsed ? "展开侧栏" : "收起侧栏"}
              onClick={() => setCollapsed((c) => !c)}
              className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface active:scale-95 transition-[background-color,color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
            >
              <PanelLeft className="h-4 w-4 stroke-[1.75]" />
            </button>
          </div>

          {/* Primary navigation */}
          <nav
            aria-label="主导航"
            className="flex flex-1 flex-col gap-1 overflow-y-auto"
          >
            {navItems.map((item) => {
              const active = item.id === activeNav;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setActiveNav(item.id)}
                  className={cn(
                    "relative flex h-[38px] items-center rounded-[12px] text-[13.5px] font-medium cursor-pointer transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]",
                    collapsed ? "mx-auto w-12 justify-center px-0" : "w-full gap-2.5 px-3",
                    active
                      ? "text-on-surface font-semibold"
                      : "text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="rail-indicator"
                      transition={reducedMotion ? { duration: 0.01 } : SPRING_NAV}
                      className="absolute inset-0 rounded-[12px] bg-[var(--mf-nav-active-bg)] border border-[var(--mf-nav-active-border)]"
                    />
                  )}
                  <span
                    className={cn(
                      "relative z-10 flex items-center min-w-0",
                      collapsed ? "justify-center" : "flex-1 gap-2.5"
                    )}
                  >
                    <span className="relative shrink-0">
                      <Icon className="h-[17px] w-[17px] stroke-[1.75]" />
                      {collapsed && item.dot && (
                        <span
                          className={cn(
                            "absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full",
                            item.dot === "error" && "bg-error",
                            item.dot === "ok" && "bg-success",
                            item.dot === "warn" && "bg-warning"
                          )}
                        />
                      )}
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>

                  {!collapsed && item.dot && (
                    <span
                      className={cn(
                        "relative z-10 ml-auto h-1.5 w-1.5 shrink-0 rounded-full",
                        item.dot === "error" && "bg-error",
                        item.dot === "ok" && "bg-success",
                        item.dot === "warn" && "bg-warning"
                      )}
                    />
                  )}
                  {!collapsed && !item.dot && item.badge !== undefined && (
                    <span className="relative z-10 ml-auto font-mono text-[11.5px] tabular-nums text-[var(--mf-ink-muted)]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom quiet Appearance button + subtle version */}
          <div className="mt-2 flex shrink-0 flex-col gap-1 pt-2">
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="外观设置"
                  title="外观设置"
                  className={cn(
                    "flex h-[38px] items-center rounded-[12px] text-[13.5px] font-medium text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface transition-colors duration-150 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]",
                    collapsed ? "justify-center px-0" : "gap-2.5 px-3"
                  )}
                >
                  <SlidersHorizontal className="h-[17px] w-[17px] shrink-0 stroke-[1.75]" />
                  {!collapsed && <span className="truncate">外观</span>}
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" sideOffset={8} className="w-[248px] space-y-3.5">
                <div>
                  <div className="mb-2 text-[11.5px] font-semibold text-[var(--mf-ink-muted)]">
                    明暗主题
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-[10px] bg-[var(--mf-pill-subtle)] p-[3px]">
                    {THEME_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const active = themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={(e) => handleThemeModeSelect(opt.id, e)}
                          className={cn(
                            "flex h-7 items-center justify-center gap-1 rounded-[8px] text-[12px] font-medium transition-all cursor-pointer",
                            active
                              ? "glass-white-chip text-on-surface font-semibold"
                              : "text-on-surface-variant hover:text-on-surface"
                          )}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-[var(--mf-divider)] pt-3">
                  <div>
                    <div className="text-[12.5px] font-medium text-on-surface">简洁动效</div>
                    <div className="text-[11px] text-[var(--mf-ink-muted)]">减少界面弹性过渡</div>
                  </div>
                  <Switch
                    aria-label="简洁动效"
                    checked={reducedMotion}
                    onCheckedChange={setReducedMotion}
                  />
                </div>

                {hasBridge && (
                  <div className="border-t border-[var(--mf-divider)] pt-2.5">
                    <button
                      type="button"
                      onClick={openDesktopDataDir}
                      className="flex w-full items-center gap-2 rounded-[9px] px-2 py-1.5 text-[12px] font-medium text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface transition-colors cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">打开本机数据目录</span>
                    </button>
                  </div>
                )}
              </PopoverContent>
            </Popover>

            <div
              className={cn(
                "font-mono text-[10.5px] text-[var(--mf-ink-muted)]/80 select-text",
                collapsed ? "sr-only" : "px-3 pt-0.5 flex items-center justify-between"
              )}
            >
              <span id="app-version">{`v${VERSION}`}</span>
              {!collapsed && <span>{hasBridge ? "Desktop" : "Web"}</span>}
            </div>
          </div>
        </aside>

        {/* Main workspace canvas */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden py-3.5 pr-6 pl-2.5">
          <TopBar
            pageTitle={activeNavMeta.label}
            onOpenProfiles={() => setProfileModalOpen(true)}
          />
          <main className="flex-1 overflow-y-auto pr-1 pb-5">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeNav}
                initial={reducedMotion ? false : PAGE_VARIANTS.initial}
                animate={PAGE_VARIANTS.animate}
                exit={reducedMotion ? undefined : PAGE_VARIANTS.exit}
                transition={
                  reducedMotion
                    ? { duration: 0.01 }
                    : { duration: 0.2, ease: M3_EMPHASIZED }
                }
                className="mx-auto w-full max-w-6xl"
              >
                {children}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>

      <CommandPalette onOpenProfiles={() => setProfileModalOpen(true)} />
      <ProfileManagerDialog open={profileModalOpen} onOpenChange={setProfileModalOpen} />
      <RouterConnectDialog
        open={routerConnectOpen || Boolean(routerFingerprintPrompt)}
        onOpenChange={setRouterConnectOpen}
      />
    </div>
  );
};
