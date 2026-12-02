import React from "react";
import { MotionConfig } from "motion/react";
import { ForgeProvider, useForge } from "./store/useForgeStore";
import { AppShell } from "./features/shell/AppShell";
import { SourcesView } from "./features/sources/SourcesView";
import { NodesView } from "./features/nodes/NodesView";
import { GroupsView } from "./features/groups/GroupsView";
import { RulesView } from "./features/rules/RulesView";
import { ExportView } from "./features/export/ExportView";
import { NikkiMembersView } from "./features/nikki/NikkiMembersView";
import { NikkiDevicesView } from "./features/nikki/NikkiDevicesView";
import { NikkiNetworkView } from "./features/nikki/NikkiNetworkView";
import { NikkiExportView } from "./features/nikki/NikkiExportView";
import { RegexWorkbenchSheet } from "./features/regex/RegexWorkbenchSheet";
import { Toaster } from "./components/ui/Toaster";

const ForgeContent: React.FC = () => {
  const { activeNav, reducedMotion } = useForge();

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
      <AppShell>
        {activeNav === "sources" && <SourcesView />}
        {activeNav === "nodes" && <NodesView />}
        {activeNav === "groups" && <GroupsView />}
        {activeNav === "rules" && <RulesView />}
        {activeNav === "export" && <ExportView />}
        {activeNav === "nikki-members" && <NikkiMembersView />}
        {activeNav === "nikki-devices" && <NikkiDevicesView />}
        {activeNav === "nikki-network" && <NikkiNetworkView />}
        {activeNav === "nikki-export" && <NikkiExportView />}
      </AppShell>
      <RegexWorkbenchSheet />
      <Toaster />
    </MotionConfig>
  );
};

export const App: React.FC = () => (
  <ForgeProvider>
    <ForgeContent />
  </ForgeProvider>
);

export default App;
