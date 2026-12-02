import type {
  NikkiFallbackAction,
  NikkiMemberGroupPreset,
  NikkiMemberRulePreset,
  NikkiNavSection,
  NikkiProfileMode,
  NikkiProxyMode,
  UiNikkiMember
} from "../../store/types";

export const PROFILE_MODE_LABELS: Record<NikkiProfileMode, string> = {
  standalone: "单文件完整配置 (standalone · 推荐)",
  mixin: "主载体远程混入 (mixin · /etc/nikki/mixin.yaml)"
};

export const PROXY_MODE_LABELS: Record<NikkiProxyMode, string> = {
  tproxy: "纯内核 TProxy (省内存推荐 · 512 MB 路由器)",
  "redirect-tun": "Redirect + TUN"
};

export const FALLBACK_LABELS: Record<NikkiFallbackAction, string> = {
  DIRECT: "DIRECT · 未登记设备全部直连 (推荐)",
  REJECT: "REJECT · 拦截未登记设备流量"
};

export const GROUP_PRESET_LABELS: Record<Exclude<NikkiMemberGroupPreset, "owner-full">, string> = {
  simple: "精简单入口组 (推荐 · Zashboard 最清爽)",
  regions: "独立地区分组 (按已启用地区生成专属地区组)"
};

export const RULE_PRESET_LABELS: Record<Exclude<NikkiMemberRulePreset, "owner-full">, string> = {
  "cn-direct": "国内直连 · 其余走个人节点 (推荐)",
  global: "全局代理 · 仅私有地址直连",
  gfw: "仅代理列表走节点 · 其余直连 (GFW)",
  direct: "全部直连 (临时停用代理而不删配置)"
};

export const GROUP_PRESET_SHORT: Record<NikkiMemberGroupPreset, string> = {
  "owner-full": "复用工程完整分组",
  simple: "精简单入口组",
  regions: "独立地区分组"
};

export const RULE_PRESET_SHORT: Record<NikkiMemberRulePreset, string> = {
  "owner-full": "复用工程完整规则链",
  "cn-direct": "国内直连 · 其余走节点",
  global: "全局代理",
  gfw: "GFW 代理列表",
  direct: "全部直连"
};

export interface ImportedProjectSummary {
  providersCount: number;
  customNodesCount: number;
  groupsCount: number;
  rulesCount: number;
  carrierProvider: string;
  hasDoh: boolean;
  providers: Array<{ id: string; name: string; isCarrier: boolean; hasDoh: boolean }>;
}

export function summarizeImportedProject(raw: unknown): ImportedProjectSummary {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const carrierProvider = typeof obj.carrierProvider === "string" ? obj.carrierProvider.trim() : "";

  const providers: Array<{ id: string; name: string; isCarrier: boolean; hasDoh: boolean }> = [];
  let hasDoh = false;
  if (Array.isArray(obj.providers)) {
    for (const p of obj.providers) {
      if (!p || typeof p !== "object") continue;
      const rec = p as Record<string, unknown>;
      const id = String(rec.id || "").trim();
      const name = String(rec.name || id || "未命名订阅").trim();
      const extraProxyDns =
        rec.extraProxyDns && typeof rec.extraProxyDns === "object" && !Array.isArray(rec.extraProxyDns)
          ? (rec.extraProxyDns as Record<string, unknown>)
          : null;
      const provHasDoh = Boolean(extraProxyDns && Object.keys(extraProxyDns).length > 0);
      if (provHasDoh) hasDoh = true;
      if (id || name) {
        providers.push({
          id: id || name,
          name,
          isCarrier: Boolean(carrierProvider && id === carrierProvider),
          hasDoh: provHasDoh
        });
      }
    }
  }

  const customNodesCount = Array.isArray(obj.customNodes) ? obj.customNodes.length : 0;

  let regionsCount = 0;
  if (Array.isArray(obj.regions)) {
    regionsCount = obj.regions.length;
  } else if (obj.regions && typeof obj.regions === "object") {
    regionsCount = Object.values(obj.regions as Record<string, unknown>).filter(Boolean).length;
  }
  const customGroupsCount = Array.isArray(obj.customGroups) ? obj.customGroups.length : 0;
  const hasInfoGroup = obj.infoGroup !== false;
  const groupsCount =
    1 + regionsCount + (regionsCount > 0 ? 1 : 0) + customGroupsCount + (hasInfoGroup ? 1 : 0);

  let rulesCount = 0;
  const rules = obj.rules && typeof obj.rules === "object" ? (obj.rules as Record<string, unknown>) : null;
  if (rules && Array.isArray(rules.items)) {
    rulesCount = rules.items.filter((it) => !(it && typeof it === "object" && (it as Record<string, unknown>).disabled)).length;
  } else if (rules && Array.isArray(rules.extra)) {
    rulesCount = rules.extra.length;
  }

  return {
    providersCount: providers.length,
    customNodesCount,
    groupsCount,
    rulesCount,
    carrierProvider,
    hasDoh,
    providers
  };
}

export function suggestNextLanIp(members: UiNikkiMember[], fallbackLastOctet = 100): string {
  let prefix = "192.168.10";
  const used = new Set<number>();
  let maxOctet = fallbackLastOctet - 1;
  for (const m of members) {
    for (const d of m.devices) {
      const bare = String(d.ip || "").trim().split("/")[0];
      const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})$/.exec(bare);
      if (!match) continue;
      if (used.size === 0) prefix = match[1];
      if (match[1] === prefix) {
        const oct = parseInt(match[2], 10);
        if (Number.isFinite(oct) && oct >= 0 && oct <= 255) {
          used.add(oct);
          if (oct > maxOctet && oct < 254) maxOctet = oct;
        }
      }
    }
  }
  let cand = used.size === 0 ? fallbackLastOctet : Math.min(254, maxOctet + 1);
  for (let i = 0; i < 245; i++) {
    if (!used.has(cand) && cand >= 2 && cand <= 254) return `${prefix}.${cand}`;
    cand = cand >= 254 ? 100 : cand + 1;
  }
  return `${prefix}.${fallbackLastOctet}`;
}

export function isNikkiIssue(msg: string): boolean {
  return (
    !/^rules\b|customRuleProviders|ruleProviders|rule-provider/i.test(msg) &&
    /^nikki\b|nikki|成员|设备|\bip\b|\bmac\b|\bdhcp\b|dnsListenPort|lan_access_control/i.test(msg)
  );
}

export function guessNikkiFixNav(msg: string): NikkiNavSection {
  if (/devices\[|设备|IP\/CIDR|\bip\b|\bmac\b|DHCP|静态租约|白名单/i.test(msg)) {
    return "nikki-devices";
  }
  if (/dnsListenPort|profileMode|proxyMode|fallbackAction|profileFileName|ipv6/i.test(msg)) {
    return "nikki-network";
  }
  return "nikki-members";
}
