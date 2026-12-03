import React from "react";
import { ChevronDown, Command, Moon, SlidersHorizontal, Sun } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { resolveEffectiveDark } from "../../theme/m3";
import { Select } from "../../components/ui/Select";
import { cn } from "../../components/ui/utils";

interface TopBarProps {
  pageTitle: string;
  onOpenProfiles: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ pageTitle, onOpenProfiles }) => {
  const {
    hasBridge,
    appMode,
    setAppMode,
    activeProfile,
    profileStore,
    nikkiWorkspace,
    nikkiOwnerProfile,
    switchProfile,
    setCommandPaletteOpen,
    themeMode,
    themeSeed,
    setTheme,
    validation,
    dirty,
    generate,
    setActiveNav,
    routerConfig,
    routerHealth,
    routerConnected,
    setRouterConnectOpen
  } = useForge();

  const isNikkiMode = appMode === "nikki";
  const isDark = resolveEffectiveDark(themeMode);

  const handleQuickThemeToggle = (ev: React.MouseEvent<HTMLButtonElement>) => {
    setTheme(themeSeed, isDark ? "light" : "dark", { x: ev.clientX, y: ev.clientY });
  };

  const clientStatusLabel = !validation.ok
    ? `${validation.errors.length} 项错误`
    : dirty
      ? "配置已变更"
      : "校验通过";

  const routerStatusLabel = !hasBridge
    ? "离线模式 · 仅手动导出"
    : routerConnected
      ? `已连接 · ${routerHealth?.host || routerConfig.host}`
      : "未连接路由器";

  return (
    <header className="mb-3.5 flex h-11 shrink-0 items-center justify-between gap-3">
      {/* Left: Crisp 20px page title + compact profile selector pill */}
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="truncate text-[20px] font-semibold tracking-[-0.025em] text-on-surface">
          {pageTitle}
        </h1>
        {!isNikkiMode ? (
          <div className="flex shrink-0 items-center gap-1">
            <Select
              aria-label="当前工程方案"
              value={profileStore.activeId}
              onValueChange={switchProfile}
              className="glass-pill h-[26px] min-h-[26px] w-auto max-w-[156px] gap-1 rounded-full px-2.5 text-[12px] font-medium text-on-surface-variant hover:text-on-surface"
              options={profileStore.items.map((p) => ({
                value: p.id,
                label: p.name
              }))}
            />
            <button
              type="button"
              aria-label="方案 / 导入导出"
              title="管理工程方案 / 导入导出 JSON"
              onClick={onOpenProfiles}
              className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label="方案 / 导入导出"
            onClick={onOpenProfiles}
            title="独立保存于 nikki-workspace.json；点击管理客户端方案库"
            className="glass-pill inline-flex h-[26px] max-w-[216px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-on-surface-variant hover:bg-[var(--mf-card-bg-hover)] hover:text-on-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
          >
            <span className="truncate">
              {nikkiWorkspace.ownerSourceMode === "pulled-snapshot"
                ? "独立 Nikki · 路由器快照"
                : `独立 Nikki · 引用 ${nikkiOwnerProfile?.name || activeProfile?.name || "默认方案"}`}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
          </button>
        )}
      </div>

      {/* Right: Mode segment + compact ⌘K + quick theme toggle + status pill + primary generate */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Monochrome Client | Nikki Router segmented switcher */}
        <div
          role="group"
          aria-label="工作台模式"
          className="glass-pill inline-flex items-center gap-0.5 rounded-full p-[3px]"
        >
          <button
            type="button"
            aria-pressed={!isNikkiMode}
            onClick={() => setAppMode("standard")}
            className={cn(
              "h-[26px] rounded-full px-3 text-[12px] font-medium transition-all duration-150 cursor-pointer whitespace-nowrap",
              !isNikkiMode
                ? "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)] shadow-[0_1px_4px_rgba(15,23,42,0.14)]"
                : "text-on-surface-variant hover:text-on-surface"
            )}
          >
            客户端
          </button>
          <button
            type="button"
            aria-pressed={isNikkiMode}
            onClick={() => setAppMode("nikki")}
            className={cn(
              "h-[26px] rounded-full px-3 text-[12px] font-medium transition-all duration-150 cursor-pointer whitespace-nowrap",
              isNikkiMode
                ? "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)] shadow-[0_1px_4px_rgba(15,23,42,0.14)]"
                : "text-on-surface-variant hover:text-on-surface"
            )}
          >
            Nikki 路由
          </button>
        </div>

        {/* Compact ⌘K command palette trigger */}
        <button
          type="button"
          aria-label="快速命令面板"
          title="快速命令面板 (Ctrl+K)"
          onClick={() => setCommandPaletteOpen(true)}
          className="inline-flex h-8 items-center gap-1 rounded-[9px] px-2 text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface active:scale-95 transition-[background-color,color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
        >
          <Command className="h-3.5 w-3.5 shrink-0" />
          <kbd className="hidden sm:inline font-mono text-[11px] font-medium leading-none">K</kbd>
        </button>

        {/* Quick light/dark toggle */}
        <button
          type="button"
          aria-label={isDark ? "切换至浅色模式" : "切换至深色模式"}
          title={isDark ? "切换至浅色模式" : "切换至深色模式"}
          onClick={handleQuickThemeToggle}
          className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface active:scale-95 transition-[background-color,color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
        >
          {isDark ? <Sun className="h-4 w-4 stroke-[1.8]" /> : <Moon className="h-4 w-4 stroke-[1.8]" />}
        </button>

        {/* Clean status pill: validation status in client mode / router connection in Nikki mode */}
        {isNikkiMode ? (
          <button
            type="button"
            onClick={() => setRouterConnectOpen(true)}
            title={
              !hasBridge
                ? "离线网页版 · 点击查看桌面直连说明"
                : routerConnected
                  ? `已连接路由器 ${routerHealth?.host || routerConfig.host}`
                  : "点击配置并连接 OpenWrt 路由器"
            }
            className="glass-pill inline-flex h-8 max-w-[200px] items-center gap-2 rounded-full px-3 text-[12px] font-medium text-on-surface hover:bg-[var(--mf-card-bg-hover)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
          >
            <span
              className={cn(
                "h-[7px] w-[7px] shrink-0 rounded-full",
                routerConnected
                  ? "bg-success live-dot"
                  : hasBridge
                    ? "bg-warning"
                    : "bg-[var(--mf-ink-muted)]"
              )}
            />
            <span className="truncate">{routerStatusLabel}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setActiveNav("export")}
            title={
              !validation.ok
                ? `发现 ${validation.errors.length} 项配置错误，点击前往生成与部署查看`
                : "点击前往生成与部署"
            }
            className="glass-pill inline-flex h-8 items-center gap-2 rounded-full px-3 text-[12px] font-medium text-on-surface hover:bg-[var(--mf-card-bg-hover)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
          >
            <span
              className={cn(
                "h-[7px] w-[7px] shrink-0 rounded-full",
                !validation.ok ? "bg-error" : dirty ? "bg-warning" : "bg-success"
              )}
            />
            <span className="whitespace-nowrap">{clientStatusLabel}</span>
          </button>
        )}

        {/* Restrained monochrome primary compile button */}
        <button
          type="button"
          id="btn-generate"
          aria-label={isNikkiMode ? "生成 Nikki 产物" : "生成配置"}
          title={isNikkiMode ? "编译并预览 Nikki 路由产物" : "编译并预览 Mihomo 配置"}
          onClick={() => generate({ navigateToExport: true })}
          className="btn-liquid-primary inline-flex h-8 items-center justify-center rounded-full px-3.5 text-[12px] font-medium transition-opacity duration-150 cursor-pointer whitespace-nowrap active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
        >
          {isNikkiMode ? "生成 Nikki 产物" : "生成配置"}
        </button>
      </div>
    </header>
  );
};
