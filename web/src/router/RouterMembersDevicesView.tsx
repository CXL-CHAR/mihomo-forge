import React, { useEffect, useState } from "react";
import { useForge } from "../store/useForgeStore";
import { SegmentedTabs } from "../components/ui/SegmentedTabs";
import { NikkiMembersView } from "../features/nikki/NikkiMembersView";
import { NikkiDevicesView } from "../features/nikki/NikkiDevicesView";

type SubTab = "members" | "devices";

export const RouterMembersDevicesView: React.FC = () => {
  const { ui, activeNav, setActiveNav } = useForge();
  const [subTab, setSubTab] = useState<SubTab>(
    activeNav === "nikki-devices" ? "devices" : "members"
  );

  useEffect(() => {
    if (activeNav === "nikki-devices") {
      setSubTab("devices");
    } else if (activeNav === "nikki-members") {
      setSubTab("members");
    }
  }, [activeNav]);

  const handleSubTabChange = (next: SubTab) => {
    setSubTab(next);
    setActiveNav(next === "devices" ? "nikki-devices" : "nikki-members");
  };

  const enabledMembers = ui.nikki.members.filter((m) => m.enabled).length;
  const enabledDevices = ui.nikki.members
    .filter((m) => m.enabled)
    .reduce((acc, m) => acc + m.devices.filter((d) => d.ip.trim()).length, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs<SubTab>
          layoutId="router-members-devices-tabs"
          value={subTab}
          onChange={handleSubTabChange}
          items={[
            { value: "members", label: "成员与方案", badge: enabledMembers },
            { value: "devices", label: "设备与白名单", badge: enabledDevices }
          ]}
        />
        <span className="text-xs text-[var(--mf-ink-muted)]">
          局域网严格白名单隔离 · 未登记设备默认旁路直连
        </span>
      </div>

      {subTab === "members" ? <NikkiMembersView /> : <NikkiDevicesView />}
    </div>
  );
};
