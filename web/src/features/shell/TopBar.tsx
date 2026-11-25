import React from "react";
import {
  Command,
  FolderOpen,
  Monitor,
  Moon,
  Palette,
  SlidersHorizontal,
  Sun,
  Zap
} from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { THEME_SEED_PRESETS, type ThemeMode } from "../../theme/m3";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Select } from "../../components/ui/Select";
import { Switch } from "../../components/ui/Switch";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/Popover";
import { cn } from "../../components/ui/utils";

interface TopBarProps {
  onOpenProfiles: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ onOpenProfiles }) => {
  const {
    hasBridge,
    profileStore,
    switchProfile,
    setCommandPaletteOpen,
    themeMode,
    themeSeed,
    reducedMotion,
    setTheme,
    setReducedMotion,
    openDesktopDataDir,
    generate,
    dirty,
    validation
  } = useForge();

  const handleModeClick = (mode: ThemeMode, ev: React.MouseEvent<HTMLButtonElement>) => {
    setTheme(themeSeed, mode, { x: ev.clientX, y: ev.clientY });
  };

  const handleSeedClick = (hex: string, ev: React.MouseEvent<HTMLButtonElement>) => {
    setTheme(hex, themeMode, { x: ev.clientX, y: ev.clientY });
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-outline-variant/40 bg-surface-low/60 px-5 backdrop-blur-md">
      {/* 方案切换与管理 */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-44">
          <Select
            aria-label="当前工程方案"
            value={profileStore.activeId}
            onValueChange={switchProfile}
            options={profileStore.items.map((p) => ({
              value: p.id,
              label: p.name
            }))}
          />
        </div>
        <Button
          variant="outlined"
          size="sm"
          onClick={onOpenProfiles}
          title="管理本地方案、导入/导出 JSON"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          方案 / 导入导出
        </Button>
      </div>

      {/* 命令面板 + 主题弹窗 + 操作 */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden sm:inline-flex h-8 items-center gap-2 rounded-full border border-outline-variant/60 bg-surface-lowest px-3 text-xs text-on-surface-variant hover:bg-surface-high/60 cursor-pointer transition-colors"
        >
          <Command className="h-3.5 w-3.5" />
          <span>快速跳转 / 命令</span>
          <kbd className="rounded-md bg-surface-container px-1.5 py-0.5 font-mono text-[10px]">
            Ctrl+K
          </kbd>
        </button>

        {/* Material 3 莫奈取色 & 明暗主题弹窗 */}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outlined"
              size="sm"
              aria-label="外观与莫奈主题色"
              title="切换浅色 / 深色 / 跟随系统与 Material 3 莫奈主题色"
            >
              <Palette className="h-3.5 w-3.5 text-primary" />
              <span className="hidden md:inline">主题</span>
              <span
                className="h-3 w-3 rounded-full border border-black/15"
                style={{ backgroundColor: themeSeed }}
              />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 space-y-4">
            <div>
              <div className="text-xs font-semibold text-on-surface mb-2">亮度模式</div>
              <div className="grid grid-cols-3 gap-1.5 rounded-full bg-surface-container p-1">
                {(
                  [
                    { id: "light", label: "浅色", icon: Sun },
                    { id: "dark", label: "深色", icon: Moon },
                    { id: "system", label: "自动", icon: Monitor }
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = themeMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={(e) => handleModeClick(m.id, e)}
                      className={cn(
                        "flex items-center justify-center gap-1 rounded-full py-1.5 text-xs font-medium cursor-pointer transition-colors",
                        active
                          ? "bg-primary-container text-on-primary-container shadow-xs"
                          : "text-on-surface-variant hover:text-on-surface"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-on-surface">
                  Material 3 莫奈取色
                </span>
                <label className="inline-flex items-center gap-1 text-[11px] text-on-surface-variant cursor-pointer">
                  <span>自定义</span>
                  <input
                    type="color"
                    aria-label="自定义莫奈种子色"
                    value={themeSeed}
                    onChange={(e) => setTheme(e.target.value, themeMode)}
                    className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                </label>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {THEME_SEED_PRESETS.map((preset) => {
                  const selected = themeSeed.toUpperCase() === preset.hex.toUpperCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      aria-label={`主题色 ${preset.label}`}
                      onClick={(e) => handleSeedClick(preset.hex, e)}
                      className={cn(
                        "group flex flex-col items-center gap-1 rounded-xl p-1.5 cursor-pointer transition-colors",
                        selected ? "bg-primary-container/70" : "hover:bg-surface-high"
                      )}
                    >
                      <span
                        className={cn(
                          "h-6 w-6 rounded-full ring-2 ring-offset-2 ring-offset-surface-lowest transition-transform group-hover:scale-110",
                          selected ? "ring-primary" : "ring-transparent"
                        )}
                        style={{ backgroundColor: preset.hex }}
                      />
                      <span className="text-[10px] text-on-surface-variant truncate max-w-full">
                        {preset.label.split(" ")[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-outline-variant/40">
              <div>
                <div className="text-xs font-medium text-on-surface">简洁动效</div>
                <div className="text-[11px] text-on-surface-variant">减少弹性过渡动画</div>
              </div>
              <Switch
                aria-label="简洁动效"
                checked={reducedMotion}
                onCheckedChange={setReducedMotion}
              />
            </div>
          </PopoverContent>
        </Popover>

        {hasBridge && (
          <Button
            variant="text"
            size="sm"
            onClick={openDesktopDataDir}
            title="在资源管理器打开 %LOCALAPPDATA%\\MihomoForge"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">数据目录</span>
          </Button>
        )}

        <Button
          variant="filled"
          size="md"
          id="btn-generate"
          onClick={() => generate({ navigateToExport: true })}
        >
          <Zap className="h-4 w-4" />
          <span>生成配置</span>
          {!validation.ok && (
            <Badge variant="error" className="ml-0.5">
              {validation.errors.length}
            </Badge>
          )}
          {validation.ok && dirty && (
            <span className="h-2 w-2 rounded-full bg-warning-container" title="配置已变更，点击重新生成" />
          )}
        </Button>
      </div>
    </header>
  );
};
