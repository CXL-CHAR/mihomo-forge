import {
  BUILTIN_RULE_PROVIDER_IDS,
  parseImportedRuleProviderNames,
  parseRuleLine
} from "@engine";
import type { UiProjectState, UiRuleItem } from "../../store/types";

export interface AnalyzedRule {
  uid: string;
  index: number;
  item: UiRuleItem;
  type: string;
  content: string;
  target: string;
  noResolve: boolean;
  isMatch: boolean;
  error: string;
  conflict: string;
  conflictKind: "" | "duplicate" | "shadowed";
}

let nextRuleUidSeq = 1;

export function createRuleUid(): string {
  return `rule_${nextRuleUidSeq++}`;
}

export function withRuleUid(item: UiRuleItem): UiRuleItem & { uid: string } {
  return item.uid ? (item as UiRuleItem & { uid: string }) : { ...item, uid: createRuleUid() };
}

export function ensureMatchLast(items: UiRuleItem[]): Array<UiRuleItem & { uid: string }> {
  const normals: Array<UiRuleItem & { uid: string }> = [];
  let matchItem: (UiRuleItem & { uid: string }) | null = null;
  const usedUids = new Set<string>();

  const claimUid = (item: UiRuleItem): UiRuleItem & { uid: string } => {
    const uid = item.uid && !usedUids.has(item.uid) ? item.uid : createRuleUid();
    usedUids.add(uid);
    return item.uid === uid ? (item as UiRuleItem & { uid: string }) : { ...item, uid };
  };

  for (const it of items) {
    const parsed = parseRuleLine(it.raw);
    if (!parsed.error && parsed.match) {
      matchItem = claimUid({ ...it, disabled: false });
    } else {
      normals.push(claimUid(it));
    }
  }
  return [
    ...normals,
    matchItem || claimUid({ raw: "MATCH,🚀 节点选择", source: "default" })
  ];
}

export function allRuleProviderNames(ui: UiProjectState): string[] {
  const names: string[] = [];
  for (const id of BUILTIN_RULE_PROVIDER_IDS) {
    if (ui.builtinRuleProviders[id] !== false) names.push(id);
  }
  for (const rp of ui.customRuleProviders) {
    const nm = rp.name.trim();
    if (nm && !names.includes(nm)) names.push(nm);
  }
  for (const nm of parseImportedRuleProviderNames(ui.ruleProviders)) {
    if (!names.includes(nm)) names.push(nm);
  }
  return names;
}

export function analyzeRuleItems(
  items: UiRuleItem[],
  legalTargets: string[],
  providerNames: string[]
): AnalyzedRule[] {
  const targetSet = new Set(legalTargets);
  const provSet = new Set(providerNames);
  const seenExact = new Map<string, number>();
  const seenKeyTarget = new Map<string, { target: string; idx: number }>();

  return items.map((item, index) => {
    const uid = item.uid || `idx_${index}`;
    const p = parseRuleLine(item.raw);
    if (p.error) {
      return {
        uid,
        index,
        item,
        type: "",
        content: item.raw,
        target: "",
        noResolve: false,
        isMatch: false,
        error: p.error || "规则格式错误",
        conflict: "",
        conflictKind: ""
      };
    }

    const type = String(p.type || "");
    const content = String(p.content || "");
    const target = String(p.target || "");
    const noResolve = Boolean(p.noResolve);
    const isMatch = Boolean(p.match);

    let error = "";
    if (target && !targetSet.has(target)) {
      error = `目标分组不存在：${target}`;
    } else if (type === "RULE-SET" && content && !provSet.has(content)) {
      error = `引用的规则集「${content}」不存在或已停用`;
    }

    let conflict = "";
    let conflictKind: "" | "duplicate" | "shadowed" = "";
    if (!item.disabled && !isMatch && type && content) {
      const exactKey = p.raw || item.raw.trim();
      const key = `${type}\u0000${content}`;
      const exactPrevIdx = seenExact.get(exactKey);
      const prev = seenKeyTarget.get(key);
      if (exactPrevIdx !== undefined) {
        conflictKind = "duplicate";
        conflict = `与第 ${exactPrevIdx + 1} 条完全重复`;
      } else {
        seenExact.set(exactKey, index);
        if (prev) {
          if (prev.target === target) {
            conflictKind = "duplicate";
            conflict = `与第 ${prev.idx + 1} 条完全重复`;
          } else {
            conflictKind = "shadowed";
            conflict = `被第 ${prev.idx + 1} 条 (${prev.target}) 覆盖`;
          }
        } else {
          seenKeyTarget.set(key, { target, idx: index });
        }
      }
    }

    return {
      uid,
      index,
      item,
      type,
      content,
      target,
      noResolve,
      isMatch,
      error,
      conflict,
      conflictKind
    };
  });
}

function ipToBigInt(ip: string): bigint | null {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    let val = 0n;
    for (let i = 1; i <= 4; i++) {
      const oct = Number(v4[i]);
      if (oct < 0 || oct > 255) return null;
      val = (val << 8n) + BigInt(oct);
    }
    return val;
  }
  return null;
}

function matchIpv4Cidr(ipStr: string, cidrStr: string): boolean {
  const [netRaw, prefixRaw] = cidrStr.split("/");
  const ip = ipToBigInt(ipStr.trim());
  const net = ipToBigInt((netRaw || "").trim());
  const bits = Number(prefixRaw);
  if (ip === null || net === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return false;
  }
  const shift = BigInt(32 - bits);
  return (ip >> shift) === (net >> shift);
}

export function testRulesMatch(
  queryRaw: string,
  analyzed: AnalyzedRule[]
): { row: AnalyzedRule | null; reason: string } {
  const q = queryRaw.trim().toLowerCase();
  if (!q) return { row: null, reason: "" };
  const isIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(q);

  for (const r of analyzed) {
    if (r.item.disabled) continue;
    const c = r.content.toLowerCase();
    if (r.type === "DOMAIN" && q === c) return { row: r, reason: "精确域名匹配" };
    if (r.type === "DOMAIN-SUFFIX" && (q === c || q.endsWith("." + c))) {
      return { row: r, reason: "域名后缀匹配" };
    }
    if (r.type === "DOMAIN-KEYWORD" && q.includes(c)) {
      return { row: r, reason: "域名关键词匹配" };
    }
    if (r.type === "DOMAIN-REGEX") {
      try {
        if (new RegExp(r.content, "i").test(q)) return { row: r, reason: "域名正则匹配" };
      } catch {
        /* ignore */
      }
    }
    if (isIp && (r.type === "IP-CIDR" || r.type === "SRC-IP-CIDR") && matchIpv4Cidr(q, r.content)) {
      return { row: r, reason: "IPv4 网段匹配" };
    }
    if (r.isMatch) return { row: r, reason: "兜底 MATCH 命中" };
  }
  return { row: null, reason: "未命中" };
}
