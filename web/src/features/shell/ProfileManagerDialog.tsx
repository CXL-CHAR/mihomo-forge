import React, { useEffect, useRef, useState } from "react";
import { Copy, Download, FolderInput, Plus, RotateCcw, Trash2, Check } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { downloadTextFile } from "../../store/formatters";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Badge } from "../../components/ui/Badge";
import { cn } from "../../components/ui/utils";

interface ProfileManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ProfileManagerDialog: React.FC<ProfileManagerDialogProps> = ({
  open,
  onOpenChange
}) => {
  const {
    appMode,
    profileStore,
    activeProfile,
    nikkiWorkspace,
    nikkiOwnerProfile,
    assembled,
    switchProfile,
    createProfile,
    renameProfile,
    deleteProfile,
    exportNikkiProjectJson,
    importProjectJson,
    resetProject,
    pushToast
  } = useForge();

  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [exportType, setExportType] = useState<"client" | "nikki">(() =>
    __ROUTER_EDITION__ || appMode === "nikki" ? "nikki" : "client"
  );
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setExportType(__ROUTER_EDITION__ || appMode === "nikki" ? "nikki" : "client");
    }
  }, [appMode, open]);

  const activeProfileName = activeProfile?.name || "当前方案";
  const nikkiOwnerLabel =
    nikkiWorkspace.ownerSourceMode === "pulled-snapshot"
      ? "独立路由器拉取快照"
      : nikkiOwnerProfile?.name || activeProfileName;

  const handleExportJson = () => {
    if (exportType === "nikki") {
      downloadTextFile("mihomo-forge-nikki.json", exportNikkiProjectJson(false));
      pushToast({
        level: "ok",
        title: "已导出 Nikki 完整工程 (mihomo-forge-nikki.json)",
        detail: `已自动合并「${nikkiOwnerLabel}」与 Nikki 配置为完整单文件。`
      });
      return;
    }
    downloadTextFile("mihomo-forge-client.json", JSON.stringify(assembled.project, null, 2));
    pushToast({
      level: "ok",
      title: "已导出客户端工程 (mihomo-forge-client.json)",
      detail: `仅包含客户端方案「${activeProfileName}」，不含 Nikki 路由配置。`
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = importProjectJson(parsed);
      if (!res.ok) {
        pushToast({ level: "error", title: res.error || "导入失败" });
      } else {
        onOpenChange(false);
      }
    } catch (err) {
      pushToast({
        level: "error",
        title: "JSON 解析失败",
        detail: err instanceof Error ? err.message : String(err)
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setConfirmReset(false);
        onOpenChange(v);
      }}
      title="工程方案与 JSON 备份"
      description={
        __ROUTER_EDITION__
          ? "所有方案保存在路由器 /etc/mihomo-forge/workspace.json（编辑后点击顶栏保存按钮落盘）。"
          : "所有方案保存在本地工作区（桌面端持久化在 %LOCALAPPDATA%\\MihomoForge\\workspace.json）。"
      }
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Create profile */}
        <div className="glass-surface-subtle flex flex-wrap items-center gap-2 rounded-[12px] p-3">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="新方案名称（可选，如：主力配置 / 办公 / 游戏专享）"
            className="flex-1 min-w-44"
          />
          <Button
            variant="tonal"
            size="sm"
            onClick={() => {
              createProfile(false, newName);
              setNewName("");
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建空白
          </Button>
          <Button
            variant="filled"
            size="sm"
            onClick={() => {
              createProfile(true, newName);
              setNewName("");
            }}
          >
            <Copy className="h-3.5 w-3.5" />
            基于当前克隆
          </Button>
        </div>

        {/* Profiles list — clean hairline rows, no box-in-box */}
        <div className="divide-y divide-[var(--mf-divider)]">
          {profileStore.items.map((item) => {
            const isActive = item.id === profileStore.activeId;
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5 px-1.5 rounded-[10px] hover:bg-[var(--mf-nav-hover-bg)] transition-colors"
              >
                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <div className="flex items-center gap-2">
                      <Input
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            renameProfile(item.id, editText);
                            setEditingId(null);
                          }
                        }}
                        className="h-8 max-w-xs"
                      />
                      <Button
                        variant="tonal"
                        size="sm"
                        onClick={() => {
                          renameProfile(item.id, editText);
                          setEditingId(null);
                        }}
                      >
                        <Check className="h-3.5 w-3.5" />
                        确定
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[13.5px] text-on-surface truncate">
                        {item.name}
                      </span>
                      {isActive && <Badge variant="primary">当前激活</Badge>}
                      {nikkiWorkspace.ownerSourceMode === "profile-ref" &&
                        nikkiOwnerProfile?.id === item.id && (
                          <Badge variant="outline">Nikki 引用</Badge>
                        )}
                    </div>
                  )}
                  <div className="mt-0.5 text-[11px] text-[var(--mf-ink-muted)] font-mono">
                    {item.updatedAt ? `更新于 ${new Date(item.updatedAt).toLocaleString("zh-CN")}` : item.id}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isActive && (
                    <Button variant="tonal" size="sm" onClick={() => switchProfile(item.id)}>
                      切换
                    </Button>
                  )}
                  <Button
                    variant="text"
                    size="sm"
                    onClick={() => {
                      setEditingId(item.id);
                      setEditText(item.name);
                    }}
                  >
                    重命名
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={profileStore.items.length <= 1}
                    onClick={() => deleteProfile(item.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        {/* JSON backup & reset */}
        <div className="space-y-2.5 border-t border-[var(--mf-divider)] pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="工程导出类型"
                className="glass-pill inline-flex items-center gap-0.5 rounded-full p-[3px]"
              >
                <button
                  type="button"
                  aria-pressed={exportType === "client"}
                  onClick={() => setExportType("client")}
                  className={cn(
                    "h-[26px] rounded-full px-2.5 text-[11.5px] font-medium transition-all duration-150 cursor-pointer whitespace-nowrap",
                    exportType === "client"
                      ? "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)]"
                      : "text-on-surface-variant hover:text-on-surface"
                  )}
                >
                  客户端工程
                </button>
                <button
                  type="button"
                  aria-pressed={exportType === "nikki"}
                  onClick={() => setExportType("nikki")}
                  className={cn(
                    "h-[26px] rounded-full px-2.5 text-[11.5px] font-medium transition-all duration-150 cursor-pointer whitespace-nowrap",
                    exportType === "nikki"
                      ? "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)]"
                      : "text-on-surface-variant hover:text-on-surface"
                  )}
                >
                  Nikki 完整工程
                </button>
              </div>

              <Button variant="outlined" size="sm" onClick={handleExportJson}>
                <Download className="h-3.5 w-3.5" />
                {exportType === "nikki" ? "导出 Nikki 完整工程" : "导出客户端 JSON"}
              </Button>
              <Button variant="outlined" size="sm" onClick={() => fileRef.current?.click()}>
                <FolderInput className="h-3.5 w-3.5" />
                导入工程 JSON
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                aria-label="选择工程 JSON 文件"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>

            {confirmReset ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    resetProject();
                    setConfirmReset(false);
                  }}
                >
                  确认恢复出厂默认
                </Button>
                <Button variant="text" size="sm" onClick={() => setConfirmReset(false)}>
                  取消
                </Button>
              </div>
            ) : (
              <Button variant="text" size="sm" onClick={() => setConfirmReset(true)}>
                <RotateCcw className="h-3.5 w-3.5" />
                恢复出厂默认
              </Button>
            )}
          </div>

          <p className="text-[11px] text-[var(--mf-ink-muted)]">
            {exportType === "nikki"
              ? `导出 Nikki 单文件工程：合并「${nikkiOwnerLabel}」与 Nikki 配置（mihomo-forge-nikki.json）。`
              : `导出纯净客户端工程：仅含当前方案「${activeProfileName}」的订阅、节点、分组与规则（mihomo-forge-client.json）。`}
          </p>
        </div>
      </div>
    </Dialog>
  );
};
