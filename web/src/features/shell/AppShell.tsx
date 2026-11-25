import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  GitBranch,
  Globe2,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Server
} from "lucide-react";
import { VERSION } from "@engine";
import { useForge } from "../../store/useForgeStore";
import type { NavSection } from "../../store/types";
import { PAGE_VARIANTS, M3_EMPHASIZED, SPRING_NAV } from "../../theme/motion";
import { cn } from "../../components/ui/utils";
import { TopBar } from "./TopBar";
import { CommandPalette } from "./CommandPalette";
import { ProfileManagerDialog } from "./ProfileManagerDialog";

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const {
    ui,
    hasBridge,
    activeNav,
    setActiveNav,
    liveNodePool,
    validation,
    generated,
    dirty,
    reducedMotion
  } = useForge();
  const [collapsed, setCollapsed] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const enabledRegionsCount = Object.values(ui.regions).filter((r) => r.checked).length;

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    dot?: "error" | "ok" | "warn";
  }> = [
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
      dot: !validation.ok ? "error" : generated && !dirty ? "ok" : dirty ? "warn" : undefined
    }
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface text-on-surface">
      {/* 左侧 FlClash 风格 Material 3 胶囊导航栏 */}
      <aside
        className={cn(
          "flex shrink-0 flex-col border-r border-outline-variant/40 bg-surface-low/80 transition-[width] duration-200 select-none",
          collapsed ? "w-[74px]" : "w-[228px]"
        )}
      >
        <div
          className={cn(
            "flex h-14 items-center",
            collapsed ? "justify-center px-0" : "justify-between px-3.5"
          )}
        >
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary font-bold text-sm shadow-xs">
                M
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-semibold tracking-tight text-on-surface">
                  Mihomo Forge
                </div>
                <div className="truncate text-[10.5px] text-on-surface-variant">
                  {hasBridge ? "WebView2 桌面工作台" : "离线网页工作台"}
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-high cursor-pointer"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav aria-label="主导航" className="flex-1 space-y-1.5 px-2.5 py-2 overflow-y-auto">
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
                  "relative flex items-center rounded-full text-[13px] font-medium cursor-pointer transition-colors",
                  collapsed
                    ? "mx-auto h-10 w-12 justify-center px-0"
                    : "w-full gap-3 px-3.5 py-2.5",
                  active
                    ? "text-on-primary-container"
                    : "text-on-surface-variant hover:text-on-surface hover:bg-surface-high/60"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="rail-indicator"
                    transition={reducedMotion ? { duration: 0.01 } : SPRING_NAV}
                    className="absolute inset-0 rounded-full bg-primary-container"
                  />
                )}
                <span
                  className={cn(
                    "relative z-10 flex items-center min-w-0",
                    collapsed ? "justify-center" : "flex-1 justify-start gap-3"
                  )}
                >
                  <span className="relative shrink-0">
                    <Icon className="h-[18px] w-[18px]" />
                    {item.dot && (
                      <span
                        className={cn(
                          "absolute -right-1 -top-1 h-2 w-2 rounded-full ring-2 ring-surface-low",
                          item.dot === "error" && "bg-error",
                          item.dot === "ok" && "bg-success",
                          item.dot === "warn" && "bg-warning"
                        )}
                      />
                    )}
                  </span>
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.badge !== undefined && (
                  <span
                    className={cn(
                      "relative z-10 rounded-full px-2 py-0.5 text-[11px] font-medium",
                      active
                        ? "bg-primary/15 text-on-primary-container"
                        : "bg-surface-high text-on-surface-variant"
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div
          className={cn(
            "border-t border-outline-variant/35 py-3 flex items-center gap-2 text-[11px] text-on-surface-variant",
            collapsed ? "justify-center px-1.5" : "justify-between px-3.5"
          )}
        >
          <span
            id="app-version"
            className="font-mono font-medium rounded-full bg-surface-container px-2 py-0.5 text-on-surface"
          >
            {`v${VERSION}`}
          </span>
          {!collapsed && (
            <span className="truncate opacity-80">{hasBridge ? "Native Ready" : "Offline"}</span>
          )}
        </div>
      </aside>

      {/* 右侧主工作区 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar onOpenProfiles={() => setProfileModalOpen(true)} />
        <main className="flex-1 overflow-y-auto px-5 py-5">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeNav}
              initial={reducedMotion ? false : PAGE_VARIANTS.initial}
              animate={PAGE_VARIANTS.animate}
              exit={reducedMotion ? undefined : PAGE_VARIANTS.exit}
              transition={reducedMotion ? { duration: 0.01 } : { duration: 0.18, ease: M3_EMPHASIZED }}
              className="mx-auto w-full max-w-6xl"
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <CommandPalette onOpenProfiles={() => setProfileModalOpen(true)} />
      <ProfileManagerDialog open={profileModalOpen} onOpenChange={setProfileModalOpen} />
    </div>
  );
};
