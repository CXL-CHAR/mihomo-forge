import React, { useState } from "react";
import { ArrowLeft, ArrowRight, RotateCcw, Sparkles } from "lucide-react";
import { REGION_ORDER, REGIONS } from "@engine";
import { defaultRegionRegex, useForge } from "../../store/useForgeStore";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Switch } from "../../components/ui/Switch";
import { FlagIcon, stripFlagEmoji } from "../../components/ui/FlagIcon";
import { cn } from "../../components/ui/utils";

export const RegionsTab: React.FC = () => {
  const { ui, liveNodePool, regionLiveCounts, otherLiveCount, updateUi, openRegex } = useForge();
  const [showRegexEditor, setShowRegexEditor] = useState(false);

  const isCustomOrder =
    ui.regionOrder.length === REGION_ORDER.length &&
    ui.regionOrder.some((c, i) => c !== REGION_ORDER[i]);

  const moveRegion = (index: number, dir: -1 | 1) => {
    const to = index + dir;
    if (to < 0 || to >= ui.regionOrder.length) return;
    updateUi((prev) => {
      const next = [...prev.regionOrder];
      const [item] = next.splice(index, 1);
      next.splice(to, 0, item);
      return { ...prev, regionOrder: next };
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--mf-ink-secondary)] leading-relaxed">
          勾选地区生成对应策略组并加入 <code className="font-mono">🚀 节点选择</code>；未匹配节点自动归入「🌐 其他地区」。
        </p>
        <div className="flex items-center gap-1.5 shrink-0">
          {isCustomOrder && (
            <Button
              variant="outlined"
              size="sm"
              onClick={() => updateUi((prev) => ({ ...prev, regionOrder: REGION_ORDER.slice() }))}
              className="rounded-[9px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              恢复默认顺序
            </Button>
          )}
          <Button
            variant={showRegexEditor ? "filled" : "outlined"}
            size="sm"
            onClick={() => setShowRegexEditor((v) => !v)}
            className="rounded-[9px]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {showRegexEditor ? "收起地区正则" : "查看 / 修改地区匹配正则"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        {ui.regionOrder.map((code, idx) => {
          const r = ui.regions[code] || {
            checked: false,
            regex: defaultRegionRegex(code),
            override: false
          };
          const liveHit = liveNodePool.length > 0 ? regionLiveCounts[code] : undefined;
          const rawLabel = REGIONS[code]?.label || code;
          const cleanLabel = stripFlagEmoji(rawLabel) || rawLabel;
          return (
            <div
              key={code}
              className={cn(
                "glass-card rounded-[18px] p-3.5 flex flex-col justify-between gap-3 transition-colors"
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className={cn("min-w-0 transition-opacity", !r.checked && "opacity-60")}>
                  <div className="flex items-center gap-2 min-w-0">
                    <FlagIcon code={code} size="md" className="shrink-0" />
                    <span
                      className="font-semibold text-[13.5px] text-on-surface truncate"
                      aria-hidden="true"
                    >
                      {cleanLabel}
                    </span>
                    <span className="sr-only">{rawLabel}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {typeof liveHit === "number" && (
                      <Badge variant={liveHit > 0 ? "primary" : "default"}>
                        {liveHit} 个节点
                      </Badge>
                    )}
                    {r.override && <Badge variant="outline">自定义正则</Badge>}
                  </div>
                </div>
                <Switch
                  aria-label={`启用 ${REGIONS[code]?.label || code}`}
                  className="justify-start"
                  checked={Boolean(r.checked)}
                  onCheckedChange={(v) =>
                    updateUi((prev) => {
                      const current = prev.regions[code] || r;
                      return {
                        ...prev,
                        regions: {
                          ...prev.regions,
                          [code]: { ...current, checked: Boolean(v) }
                        }
                      };
                    })
                  }
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--mf-divider)]">
                <div className="flex items-center gap-0.5">
                  <Button
                    variant="text"
                    size="icon"
                    disabled={idx === 0}
                    aria-label={`前移 ${code}`}
                    onClick={() => moveRegion(idx, -1)}
                    className="h-7 w-7"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="text"
                    size="icon"
                    disabled={idx === ui.regionOrder.length - 1}
                    aria-label={`后移 ${code}`}
                    onClick={() => moveRegion(idx, 1)}
                    className="h-7 w-7"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>

                <Button
                  variant="text"
                  size="sm"
                  onClick={() =>
                    openRegex({
                      kind: "region",
                      code,
                      label: REGIONS[code]?.label || code,
                      value: r.regex,
                      appendAvailable: true,
                      defaultBase: defaultRegionRegex(code)
                    })
                  }
                  className="h-7 px-2 text-xs rounded-[8px]"
                >
                  <Sparkles className="h-3 w-3" />
                  助手
                </Button>
              </div>
            </div>
          );
        })}

        {/* 其他地区自动兜底卡 */}
        <div className="glass-card rounded-[18px] p-3.5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 min-w-0">
              <FlagIcon code={null} size="md" className="shrink-0" />
              <span className="font-semibold text-[13.5px] text-on-surface truncate" aria-hidden="true">
                其他地区
              </span>
              <span className="sr-only">🌐 其他地区</span>
            </span>
            <Badge variant="outline">自动兜底</Badge>
          </div>
          <div className="text-xs text-[var(--mf-ink-muted)] leading-relaxed">
            {typeof otherLiveCount === "number"
              ? `当前命中 ${otherLiveCount} 个其余节点`
              : "自动排除已勾选地区与信息节点"}
          </div>
        </div>
      </div>

      {showRegexEditor && (
        <section className="glass-card rounded-[18px] p-4 space-y-2.5">
          <div className="text-xs font-semibold text-on-surface">
            地区匹配正则明细（Go RE2）
          </div>
          <div className="divide-y divide-[var(--mf-divider)]">
            {ui.regionOrder.map((code) => {
              const r = ui.regions[code];
              if (!r) return null;
              const rawLabel = REGIONS[code]?.label || code;
              const cleanLabel = stripFlagEmoji(rawLabel) || rawLabel;
              return (
                <div
                  key={code}
                  className="flex flex-wrap sm:flex-nowrap items-center gap-2 py-2 first:pt-1 last:pb-0"
                >
                  <span className="w-28 shrink-0 flex items-center gap-1.5 text-xs font-medium text-on-surface min-w-0">
                    <FlagIcon code={code} size="sm" className="shrink-0" />
                    <span className="truncate" aria-hidden="true">
                      {cleanLabel}
                    </span>
                    <span className="sr-only">{rawLabel}</span>
                  </span>
                  <Input
                    mono
                    value={r.regex}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateUi((prev) => ({
                        ...prev,
                        regions: {
                          ...prev.regions,
                          [code]: {
                            ...r,
                            regex: val,
                            override: val.trim() !== "" && val !== defaultRegionRegex(code)
                          }
                        }
                      }));
                    }}
                    className="flex-1 h-8 text-xs"
                  />
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() =>
                      openRegex({
                        kind: "region",
                        code,
                        label: REGIONS[code]?.label || code,
                        value: r.regex,
                        appendAvailable: true,
                        defaultBase: defaultRegionRegex(code)
                      })
                    }
                    className="h-8 px-2.5 rounded-[8px]"
                  >
                    <Sparkles className="h-3 w-3" />
                    助手
                  </Button>
                  <Button
                    variant="text"
                    size="sm"
                    disabled={!r.override}
                    onClick={() =>
                      updateUi((prev) => ({
                        ...prev,
                        regions: {
                          ...prev.regions,
                          [code]: {
                            ...r,
                            regex: defaultRegionRegex(code),
                            override: false
                          }
                        }
                      }))
                    }
                    className="h-8 px-2 rounded-[8px]"
                  >
                    默认
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
