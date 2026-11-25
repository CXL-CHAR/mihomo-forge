import React, { useState } from "react";
import { DownloadCloud, Plus, RefreshCw, Sparkles, Star } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { SegmentedTabs } from "../../components/ui/SegmentedTabs";
import { ProvidersTab } from "./ProvidersTab";
import { CustomNodesTab } from "./CustomNodesTab";
import { ShareLinkImportDialog } from "./ShareLinkImportDialog";

export const SourcesView: React.FC = () => {
  const {
    hasBridge,
    ui,
    fetchedSubs,
    fetchSettings,
    fetchInFlight,
    liveNodePool,
    setFetchSettings,
    fetchAllProviders,
    setActiveNav
  } = useForge();

  const [subTab, setSubTab] = useState<"providers" | "nodes">("providers");
  const [importOpen, setImportOpen] = useState(false);

  const fetchedCount = ui.providers.filter((p) => {
    const pid = p.id.trim();
    return pid && fetchedSubs[pid]?.ok;
  }).length;
  const busy = Object.values(fetchInFlight).some(Boolean);
  const carrierProv = ui.carrierProvider.trim()
    ? ui.providers.find((p) => p.id.trim() === ui.carrierProvider.trim())
    : null;

  return (
    <div className="space-y-5">
      {/* 顶部 Hero 概览卡 */}
      <Card tone="container" className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold text-on-surface">订阅与自建节点</h1>
              <Badge variant={liveNodePool.length > 0 ? "success" : "default"}>
                有效节点池：{liveNodePool.length}
              </Badge>
              {fetchedCount > 0 && (
                <Badge variant="primary">已拉取 {fetchedCount} 家机场</Badge>
              )}
              {carrierProv && (
                <Badge variant="tertiary">
                  <Star className="h-3 w-3" />
                  主订阅：{carrierProv.name || carrierProv.id}
                </Badge>
              )}
            </div>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              在此管理多个机场订阅（proxy-providers）与自建节点。桌面端支持本机一键并发拉取订阅并自动识别订阅自带的自定义 hosts，实时驱动地区、自定义分组与正则测试。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {liveNodePool.length > 0 && (
              <Button variant="tonal" size="sm" onClick={() => setActiveNav("nodes")}>
                <Sparkles className="h-3.5 w-3.5" />
                浏览 {liveNodePool.length} 个节点
              </Button>
            )}
            <Button variant="outlined" size="sm" onClick={() => setImportOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              批量导入分享链接 / YAML
            </Button>
          </div>
        </div>

        {/* 桌面端专属拉取控制条 */}
        {hasBridge && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-lowest/90 px-4 py-2.5 border border-outline-variant/45">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-medium text-on-surface-variant">拉取网络</span>
              <div className="w-40">
                <Select
                  aria-label="订阅拉取代理模式"
                  value={fetchSettings.proxyMode}
                  onValueChange={(v) =>
                    setFetchSettings({
                      proxyMode: v === "direct" || v === "custom" ? v : "system"
                    })
                  }
                  options={[
                    { value: "system", label: "跟随系统代理" },
                    { value: "direct", label: "直连（不用代理）" },
                    { value: "custom", label: "自定义代理" }
                  ]}
                />
              </div>
              {fetchSettings.proxyMode === "custom" && (
                <Input
                  mono
                  aria-label="自定义拉取代理地址"
                  value={fetchSettings.proxyUrl}
                  onChange={(e) => setFetchSettings({ proxyUrl: e.target.value })}
                  placeholder="http://127.0.0.1:7897"
                  className="w-48 h-9"
                />
              )}
            </div>

            <Button
              variant="filled"
              size="sm"
              disabled={busy || ui.providers.length === 0}
              onClick={fetchAllProviders}
            >
              <RefreshCw className={busy ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
              {busy ? "正在拉取…" : "一键拉取全部"}
            </Button>
          </div>
        )}
      </Card>

      {/* 二级切换 Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          layoutId="sources-subtabs"
          value={subTab}
          onChange={setSubTab}
          items={[
            {
              value: "providers",
              label: (
                <>
                  <DownloadCloud className="h-3.5 w-3.5" />
                  机场订阅
                </>
              ),
              badge: ui.providers.length
            },
            {
              value: "nodes",
              label: "自建节点 (p_custom)",
              badge: ui.customNodes.length
            }
          ]}
        />
      </div>

      {subTab === "providers" ? (
        <ProvidersTab />
      ) : (
        <CustomNodesTab onOpenImport={() => setImportOpen(true)} />
      )}

      <ShareLinkImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => setSubTab("nodes")}
      />
    </div>
  );
};
