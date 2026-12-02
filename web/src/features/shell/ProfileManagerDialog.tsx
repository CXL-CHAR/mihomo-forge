import React, { useRef, useState } from "react";
import { Copy, Download, FolderInput, Plus, RotateCcw, Trash2, Check } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { downloadTextFile } from "../../store/formatters";
import { Dialog } from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Badge } from "../../components/ui/Badge";

interface ProfileManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ProfileManagerDialog: React.FC<ProfileManagerDialogProps> = ({
  open,
  onOpenChange
}) => {
  const {
    profileStore,
    assembled,
    switchProfile,
    createProfile,
    renameProfile,
    deleteProfile,
    importProjectJson,
    resetProject,
    pushToast
  } = useForge();

  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleExportJson = () => {
    downloadTextFile("mihomo-forge-project.json", JSON.stringify(assembled.project, null, 2));
    pushToast({ level: "ok", title: "已导出工程 JSON" });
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
      description="所有方案保存在本地工作区（桌面端持久化在 %LOCALAPPDATA%\\MihomoForge\\workspace.json）。"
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--mf-divider)] pt-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outlined" size="sm" onClick={handleExportJson}>
              <Download className="h-3.5 w-3.5" />
              导出工程 JSON
            </Button>
            <Button variant="outlined" size="sm" onClick={() => fileRef.current?.click()}>
              <FolderInput className="h-3.5 w-3.5" />
              导入工程 JSON
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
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
      </div>
    </Dialog>
  );
};
