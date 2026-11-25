import React, { useMemo, useState } from "react";
import {
  FolderOpen,
  GitBranch,
  Globe2,
  Layers,
  Moon,
  RefreshCw,
  Rocket,
  Server,
  SlidersHorizontal,
  Sun,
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

  const actions = useMemo(() => {
    const base = [
      { id: "nav-sources", label: "前往：概览与订阅", icon: Globe2, run: () => setActiveNav("sources") },
      { id: "nav-nodes", label: "前往：节点探索", icon: Server, run: () => setActiveNav("nodes") },
      { id: "nav-groups", label: "前往：策略分组", icon: Layers, run: () => setActiveNav("groups") },
      { id: "nav-rules", label: "前往：分流规则", icon: GitBranch, run: () => setActiveNav("rules") },
      { id: "nav-export", label: "前往：生成与部署", icon: Rocket, run: () => setActiveNav("export") },
      { id: "act-gen", label: "立即生成配置并预览产物", icon: Zap, run: () => generate({ navigateToExport: true }) },
      { id: "act-prof", label: "打开工程方案管理 / 导入导出 JSON", icon: SlidersHorizontal, run: onOpenProfiles },
      {
        id: "act-theme",
        label: isDark ? "切换到浅色主题" : "切换到深色主题",
        icon: isDark ? Sun : Moon,
        run: () => setTheme(themeSeed, isDark ? "light" : "dark")
      }
    ];
    if (hasBridge) {
      base.splice(5, 0, {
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
    onOpenProfiles,
    openDesktopDataDir,
    setActiveNav,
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
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-on-surface-variant">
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
                    "flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-[13px] text-on-surface hover:bg-primary-container/60 cursor-pointer transition-colors"
                  )}
                >
                  <Icon className="h-4 w-4 text-primary shrink-0" />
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
