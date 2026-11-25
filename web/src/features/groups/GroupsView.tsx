import React, { useState } from "react";
import { Globe, Layers } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { Switch } from "../../components/ui/Switch";
import { RegionsTab } from "./RegionsTab";
import { CustomGroupsTab } from "./CustomGroupsTab";

export const GroupsView: React.FC = () => {
  const { ui, updateUi } = useForge();
  const [tab, setTab] = useState<"regions" | "custom">("regions");

  const enabledRegions = Object.values(ui.regions).filter((r) => r.checked).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-on-surface">地区组与自定义策略分组</h1>
          <p className="mt-0.5 text-xs text-on-surface-variant">
            启用内置地区按顺序排列，并在已拉取节点池上实时验证每个分组的命中节点。
          </p>
        </div>

        <label className="flex items-center gap-3 rounded-full bg-surface-container px-4 py-2 text-xs font-medium cursor-pointer border border-outline-variant/45">
          <span>📊 启用「机场信息」组</span>
          <Switch
            aria-label="启用机场信息组"
            checked={ui.infoGroup}
            onCheckedChange={(v) => updateUi((prev) => ({ ...prev, infoGroup: v }))}
          />
        </label>
      </div>

      <SegmentedTabs
        layoutId="groups-view-tabs"
        value={tab}
        onChange={setTab}
        items={[
          {
            value: "regions",
            label: (
              <>
                <Globe className="h-3.5 w-3.5" />
                地区分组
              </>
            ),
            badge: `${enabledRegions} / 15`
          },
          {
            value: "custom",
            label: (
              <>
                <Layers className="h-3.5 w-3.5" />
                自定义分组
              </>
            ),
            badge: ui.customGroups.length
          }
        ]}
      />

      {tab === "regions" ? <RegionsTab /> : <CustomGroupsTab />}
    </div>
  );
};
