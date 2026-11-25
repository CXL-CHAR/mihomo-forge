import React, { useState } from "react";
import { ArrowLeft, ArrowRight, RotateCcw, Sparkles } from "lucide-react";
import { REGION_ORDER, REGIONS } from "@engine";
import { defaultRegionRegex, useForge } from "../../store/useForgeStore";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Switch } from "../../components/ui/Switch";
import { cn } from "../../components/ui/utils";

export const RegionsTab: React.FC = () => {
  const {
    ui,
    liveNodePool,
    regionLiveCounts,
    otherLiveCount,
    updateUi,
    openRegex
  } = useForge();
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-on-surface-variant">
          勾选的地区将生成对应策略组并加入 <code className="font-mono">🚀 节点选择</code>；未匹配任何已选地区的节点自动归入「🌐 其他地区」。
        </div>
        <div className="flex items-center gap-2">
          {isCustomOrder && (
            <Button
              variant="outlined"
              size="sm"
              onClick={() => updateUi((prev) => ({ ...prev, regionOrder: REGION_ORDER.slice() }))}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              恢复默认顺序
            </Button>
          )}
          <Button
            variant={showRegexEditor ? "tonal" : "outlined"}
            size="sm"
            onClick={() => setShowRegexEditor((v) => !v)}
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
          return (
            <Card
              key={code}
              tone={r.checked ? "low" : "container"}
              className={cn(
                "p-3.5 flex flex-col justify-between gap-3 transition-opacity",
                !r.checked && "opacity-65"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-on-surface truncate">
                    {REGIONS[code]?.label || code}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    {typeof liveHit === "number" && (
                      <Badge variant={liveHit > 0 ? "primary" : "default"}>
                        {liveHit} 个节点
                      </Badge>
                    )}
                    {r.override && <Badge variant="tertiary">自定义正则</Badge>}
                  </div>
                </div>
                <Switch
                  aria-label={`启用 ${REGIONS[code]?.label || code}`}
                  checked={r.checked}
                  onCheckedChange={(v) =>
                    updateUi((prev) => ({
                      ...prev,
                      regions: {
                        ...prev.regions,
                        [code]: { ...r, checked: v }
                      }
                    }))
                  }
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-outline-variant/30">
                <div className="flex items-center gap-1">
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
                >
                  <Sparkles className="h-3 w-3 text-primary" />
                  助手
                </Button>
              </div>
            </Card>
          );
        })}

        {/* 其他地区自动兜底卡 */}
        <Card tone="container" className="p-3.5 flex flex-col justify-between gap-2 border-dashed">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm text-on-surface">🌐 其他地区</span>
            <Badge variant="outline">自动兜底</Badge>
          </div>
          <div className="text-xs text-on-surface-variant">
            {typeof otherLiveCount === "number"
              ? `当前命中 ${otherLiveCount} 个其余节点`
              : "自动排除已勾选地区与信息节点"}
          </div>
        </Card>
      </div>

      {showRegexEditor && (
        <Card tone="lowest" className="p-4 space-y-3">
          <div className="text-xs font-semibold text-on-surface">
            地区匹配正则明细（Go RE2）
          </div>
          <div className="space-y-2">
            {ui.regionOrder.map((code) => {
              const r = ui.regions[code];
              if (!r) return null;
              return (
                <div key={code} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <span className="w-28 shrink-0 text-xs font-medium text-on-surface truncate">
                    {REGIONS[code]?.label || code}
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
                    className="flex-1"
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
                  >
                    <Sparkles className="h-3.5 w-3.5" />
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
                  >
                    默认
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
};
