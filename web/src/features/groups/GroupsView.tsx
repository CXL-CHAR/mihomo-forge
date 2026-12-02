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
    <div className="space-y-3">
      {/* Compact unboxed toolbar strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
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

        <label className="glass-pill flex items-center gap-2.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-on-surface cursor-pointer">
          <span>启用「机场信息」组</span>
          <Switch
            aria-label="启用机场信息组"
            checked={ui.infoGroup}
            onCheckedChange={(v) => updateUi((prev) => ({ ...prev, infoGroup: v }))}
          />
        </label>
      </div>

      {tab === "regions" ? <RegionsTab /> : <CustomGroupsTab />}
    </div>
  );
};
