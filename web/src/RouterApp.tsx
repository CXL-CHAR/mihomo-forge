import React, { Suspense, lazy } from "react";
import { ForgeProvider, useForge } from "./store/useForgeStore";
import { RouterShell } from "./router/RouterShell";
import { Toaster } from "./components/ui/Toaster";

const SourcesView = lazy(() =>
  import("./features/sources/SourcesView").then((m) => ({ default: m.SourcesView }))
);

const NodesView = lazy(() =>
  import("./features/nodes/NodesView").then((m) => ({ default: m.NodesView }))
);
const GroupsView = lazy(() =>
  import("./features/groups/GroupsView").then((m) => ({ default: m.GroupsView }))
);
const RulesView = lazy(() =>
  import("./features/rules/RulesView").then((m) => ({ default: m.RulesView }))
);
const RouterMembersDevicesView = lazy(() =>
  import("./router/RouterMembersDevicesView").then((m) => ({
    default: m.RouterMembersDevicesView
  }))
);
const RouterNetworkApplyView = lazy(() =>
  import("./router/RouterNetworkApplyView").then((m) => ({
    default: m.RouterNetworkApplyView
  }))
);
const RegexWorkbenchSheet = lazy(() =>
  import("./features/regex/RegexWorkbenchSheet").then((m) => ({
    default: m.RegexWorkbenchSheet
  }))
);

const TabFallback: React.FC = () => (
  <div className="rounded-[12px] border border-[var(--mf-divider)] bg-[var(--mf-card-bg)] p-6 text-xs text-[var(--mf-ink-muted)]">
    正在加载页面…
  </div>
);

const RouterForgeContent: React.FC = () => {
  const { activeNav, regexRequest } = useForge();

  const effectiveNav =
    activeNav === "nikki-devices"
      ? "nikki-members"
      : activeNav === "nikki-network" || activeNav === "export"
        ? "nikki-export"
        : activeNav;

  return (
    <>
      <RouterShell>
        <Suspense fallback={<TabFallback />}>
          {effectiveNav === "sources" && <SourcesView />}
          {effectiveNav === "nodes" && <NodesView />}
          {effectiveNav === "groups" && <GroupsView />}
          {effectiveNav === "rules" && <RulesView />}
          {effectiveNav === "nikki-members" && <RouterMembersDevicesView />}
          {effectiveNav === "nikki-export" && <RouterNetworkApplyView />}
        </Suspense>
      </RouterShell>
      {regexRequest && (
        <Suspense fallback={null}>
          <RegexWorkbenchSheet />
        </Suspense>
      )}
      <Toaster />
    </>
  );
};

export const RouterApp: React.FC = () => (
  <ForgeProvider>
    <RouterForgeContent />
  </ForgeProvider>
);

export default RouterApp;
