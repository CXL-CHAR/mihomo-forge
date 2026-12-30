import type { SubscriptionUserinfo } from "../bridge/desktop";
import type { OutputTabKey, UiProjectState } from "./types";
import {
  DEFAULT_NIKKI_PROFILE_FILE,
  ENTRY_GROUP_LABEL,
  INFO_GROUP_LABEL,
  OTHER_GROUP_LABEL,
  REGIONS
} from "@engine";

export const OUTPUT_FILE_NAMES: Record<OutputTabKey, string> = __ROUTER_EDITION__
  ? {
      full: DEFAULT_NIKKI_PROFILE_FILE,
      override: DEFAULT_NIKKI_PROFILE_FILE,
      merge: DEFAULT_NIKKI_PROFILE_FILE,
      script: DEFAULT_NIKKI_PROFILE_FILE,
      nikki: DEFAULT_NIKKI_PROFILE_FILE,
      nikkiDeploy: "nikki-apply.json"
    }
  : {
      full: "forge-config.yaml",
      override: "forge-override.js",
      merge: "forge-merge.yaml",
      script: "forge-script.js",
      nikki: DEFAULT_NIKKI_PROFILE_FILE,
      nikkiDeploy: "nikki-deploy.sh"
    };

export function resolveOutputFileName(
  tab: OutputTabKey,
  nikki?: Pick<UiProjectState["nikki"], "profileMode" | "profileFileName">
): string {
  if (tab === "nikki") {
    if (nikki?.profileMode === "mixin") return "nikki-mixin.yaml";
    const custom = String(nikki?.profileFileName || "").trim();
    return custom || DEFAULT_NIKKI_PROFILE_FILE;
  }
  return OUTPUT_FILE_NAMES[tab] || (__ROUTER_EDITION__ ? DEFAULT_NIKKI_PROFILE_FILE : "forge-config.yaml");
}

export function byteLength(s: string): number {
  try {
    return new TextEncoder().encode(s || "").length;
  } catch {
    return (s || "").length;
  }
}

export function lineCount(s: string): number {
  if (!s) return 0;
  return s.split(/\r?\n/).length;
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "0 B";
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[u]}`;
}

export function formatUserinfoSummary(u: SubscriptionUserinfo | null | undefined): string {
  if (!u || typeof u !== "object") return "";
  const parts: string[] = [];
  const up = Number(u.upload || 0);
  const down = Number(u.download || 0);
  const total = Number(u.total || 0);
  const used = (Number.isFinite(up) ? up : 0) + (Number.isFinite(down) ? down : 0);
  if (Number.isFinite(total) && total > 0) {
    const remain = Math.max(0, total - used);
    parts.push(`剩余 ${formatBytes(remain)} / ${formatBytes(total)}`);
  } else if (used > 0) {
    parts.push(`已用 ${formatBytes(used)}`);
  }
  const exp = Number(u.expire || 0);
  if (Number.isFinite(exp) && exp > 0) {
    const d = new Date(exp * 1000);
    if (!Number.isNaN(d.getTime())) {
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      parts.push(`到期 ${d.getFullYear()}-${m}-${day}`);
    }
  }
  return parts.join(" · ");
}

export function collectRuleTargets(ui: UiProjectState): string[] {
  const targets: string[] = [ENTRY_GROUP_LABEL];
  for (const code of ui.regionOrder) {
    if (ui.regions[code]?.checked && REGIONS[code]?.label) {
      targets.push(REGIONS[code].label);
    }
  }
  const anyRegion = ui.regionOrder.some((c) => ui.regions[c]?.checked);
  if (anyRegion) targets.push(OTHER_GROUP_LABEL);
  for (const g of ui.customGroups) {
    const nm = String(g.name || "").trim();
    if (nm && !targets.includes(nm)) targets.push(nm);
  }
  if (ui.infoGroup) targets.push(INFO_GROUP_LABEL);
  targets.push("DIRECT", "REJECT", "REJECT-DROP");
  return targets;
}

export function downloadTextFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
