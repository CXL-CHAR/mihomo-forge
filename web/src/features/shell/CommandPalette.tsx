import React, { useMemo, useState } from "react";
import {
  FolderOpen,
  GitBranch,
  Globe2,
  Layers,
  Monitor,
  MonitorSmartphone,
  Moon,
  RefreshCw,
  Rocket,
  Router,
  Server,
  SlidersHorizontal,
  Sun,
  Users,
  Zap
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { resolveEffectiveDark } from "../../theme/m3";
import { Dialog } from "../../components/ui/Dialog";
import { Input } from "../../components/ui/Input";
import { cn } from "../../components/ui/utils";

interface CommandPaletteProps {
  onOpenProfiles: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ onOpenProfiles }) => {
  const {
    hasBridge,
    appMode,
    setAppMode,
    commandPaletteOpen,
    setCommandPaletteOpen,
    setActiveNav,
    fetchAllProviders,
    generate,
    openDesktopDataDir,
    themeMode,
    themeSeed,
    setTheme
  } = useForge();
  const [query, setQuery] = useState("");

  const isDark = resolveEffectiveDark(themeMode);
  const isNikkiMode = appMode === "nikki";

  const actions = useMemo(() => {
    const navActions = isNikkiMode
      ? [
          { id: "nav-nikki-members", label: "前往：成员与方案 (Nikki)", icon: Users, run: () => setActiveNav("nikki-members") },
          { id: "nav-nikki-devices", label: "前往：设备与白名单 (Nikki)", icon: MonitorSmartphone, run: () => setActiveNav("nikki-devices") },
          { id: "nav-nikki-network", label: "前往：路由与网络 (Nikki)", icon: Router, run: () => setActiveNav("nikki-network") },
          { id: "nav-nikki-export", label: "前往：生成与部署 (Nikki)", icon: Rocket, run: () => setActiveNav("nikki-export") }
        ]
      : [
          { id: "nav-sources", label: "前往：概览与订阅", icon: Globe2, run: () => setActiveNav("sources") },
          { id: "nav-nodes", label: "前往：节点探索", icon: Server, run: () => setActiveNav("nodes") },
          { id: "nav-groups", label: "前往：策略分组", icon: Layers, run: () => setActiveNav("groups") },
          { id: "nav-rules", label: "前往：分流规则", icon: GitBranch, run: () => setActiveNav("rules") },
          { id: "nav-export", label: "前往：生成与部署", icon: Rocket, run: () => setActiveNav("export") }
        ];

    const base = [
      ...navActions,
      {
        id: "act-switch-mode",
        label: isNikkiMode ? "切换工作台：返回客户端模式" : "切换工作台：进入 Nikki 路由模式",
        icon: isNikkiMode ? Monitor : Router,
        run: () => setAppMode(isNikkiMode ? "standard" : "nikki")
      },
      {
        id: "act-gen",
        label: isNikkiMode ? "立即生成 Nikki 路由配置与部署脚本" : "立即生成配置并预览产物",
        icon: Zap,
        run: () => generate({ navigateToExport: true })
      },
      { id: "act-prof", label: "打开工程方案管理 / 导入导出 JSON", icon: SlidersHorizontal, run: onOpenProfiles },
      {
        id: "act-theme",
        label: isDark ? "切换到浅色主题" : "切换到深色主题",
        icon: isDark ? Sun : Moon,
        run: () => setTheme(themeSeed, isDark ? "light" : "dark")
      }
    ];
    if (hasBridge) {
      base.splice(navActions.length + 1, 0, {
        id: "act-fetch",
        label: "一键并发拉取全部订阅",
        icon: RefreshCw,
        run: fetchAllProviders
      });
      base.push({
        id: "act-dir",
        label: "打开本机数据目录 (%LOCALAPPDATA%\\MihomoForge)",
        icon: FolderOpen,
        run: openDesktopDataDir
      });
    }
    return base;
  }, [
    fetchAllProviders,
    generate,
    hasBridge,
    isDark,
    isNikkiMode,
    onOpenProfiles,
    openDesktopDataDir,
    setActiveNav,
    setAppMode,
    setTheme,
    themeSeed
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q));
  }, [actions, query]);

  return (
    <Dialog
      open={commandPaletteOpen}
      onOpenChange={(v) => {
        setCommandPaletteOpen(v);
        if (!v) setQuery("");
      }}
      title="快速命令面板"
      description="按 Ctrl+K 随时唤起，快速跳转视图或触发操作。"
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3">
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="输入关键词筛选视图或命令…"
        />
        <div className="max-h-72 space-y-0.5 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--mf-ink-muted)]">
              没有匹配的命令
            </div>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setCommandPaletteOpen(false);
                    setQuery("");
                    item.run();
                  }}
                  className={cn(
                    "group flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left text-[13px] text-on-surface hover:bg-[var(--mf-nav-active-bg)] cursor-pointer transition-colors"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0 text-on-surface-variant group-hover:text-on-surface transition-colors" />
                  <span>{item.label}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
};
