import {
  BUILTIN_RULE_PROVIDER_IDS,
  NO_RESOLVE_TYPES,
  parseImportedRuleProviderNames,
  parseRuleLine,
  RULE_TYPES
} from "@engine";
import type { UiProjectState, UiRuleItem } from "../../store/types";

const RULE_TYPE_SET = new Set(RULE_TYPES.map((r) => r.type));
const NO_RESOLVE_SET = new Set(NO_RESOLVE_TYPES);
const LOGIC_RULE_TYPES = new Set(["AND", "OR", "NOT"]);
const NESTED_RULE_SET_RE = /\(\s*RULE-SET\s*,\s*([^,)\s]+)\s*(?:,\s*no-resolve\s*)?\)/gi;

function hasBalancedParens(s: string): boolean {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

export function validateRuleSyntaxDetail(parsed: {
  type?: string;
  content?: string;
  noResolve?: boolean;
  match?: boolean;
  error?: string;
}): string {
  if (parsed.error) return parsed.error;
  if (parsed.match) return "";
  const type = String(parsed.type || "").toUpperCase();
  const content = String(parsed.content || "").trim();
  if (!RULE_TYPE_SET.has(type)) {
    return `不支持的规则类型：${type || "(空)"}`;
  }
  if (parsed.noResolve && !NO_RESOLVE_SET.has(type)) {
    return `${type} 不支持 no-resolve`;
  }
  if (type === "NETWORK" && !/^(tcp|udp)$/i.test(content)) {
    return "NETWORK 规则内容仅支持 tcp 或 udp";
  }
  if (LOGIC_RULE_TYPES.has(type)) {
    if (!content.startsWith("((") || !content.endsWith("))") || !hasBalancedParens(content)) {
      return `${type} 规则内容必须用成对括号包裹子条件，如 ((NETWORK,UDP),(DST-PORT,443))`;
    }
  }
  return "";
}

export function extractNestedRuleSetNames(raw: string): string[] {
  const p = parseRuleLine(raw);
  if (p.error) return [];
  if (p.type === "RULE-SET" && p.content) return [p.content.trim()];
  if (!LOGIC_RULE_TYPES.has(String(p.type || "")) || !p.content) return [];
  const out: string[] = [];
  NESTED_RULE_SET_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NESTED_RULE_SET_RE.exec(p.content)) !== null) {
    const nm = m[1].trim();
    if (nm && !out.includes(nm)) out.push(nm);
  }
  return out;
}

export function renameRuleSetInRaw(
  raw: string,
  oldName: string,
  newName: string
): { raw: string; changed: boolean } {
  const p = parseRuleLine(raw);
  if (p.error) return { raw, changed: false };
  if (p.type === "RULE-SET" && p.content === oldName) {
    return {
      raw: `RULE-SET,${newName},${p.target}${p.noResolve ? ",no-resolve" : ""}`,
      changed: true
    };
  }
  if (LOGIC_RULE_TYPES.has(String(p.type || "")) && p.content) {
    let changed = false;
    const nextContent = p.content.replace(
      /\(\s*(RULE-SET)\s*,\s*([^,)\s]+)(\s*(?:,\s*no-resolve)?\s*)\)/gi,
      (full, kw: string, name: string, tail: string) => {
        if (name.trim() !== oldName) return full;
        changed = true;
        return `(${kw},${newName}${tail})`;
      }
    );
    if (changed) {
      return {
        raw: `${p.type},${nextContent},${p.target}${p.noResolve ? ",no-resolve" : ""}`,
        changed: true
      };
    }
  }
  return { raw, changed: false };
}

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

    let error = validateRuleSyntaxDetail(p);
    if (!error && target && !targetSet.has(target)) {
      error = `目标分组不存在：${target}`;
    } else if (!error && type === "RULE-SET" && content && !provSet.has(content)) {
      error = `引用的规则集「${content}」不存在或已停用`;
    } else if (!error && LOGIC_RULE_TYPES.has(type) && content) {
      const missingNested = extractNestedRuleSetNames(item.raw).find((nm) => !provSet.has(nm));
      if (missingNested) {
        error = `逻辑规则引用的规则集「${missingNested}」不存在或已停用`;
      }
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

function splitTopLevelLogicArgs(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function evalSimplePredicate(
  type: string,
  content: string,
  q: string,
  isIp: boolean
): boolean | null {
  const t = type.toUpperCase();
  const c = content.trim().toLowerCase();
  if (t === "DOMAIN") return q === c;
  if (t === "DOMAIN-SUFFIX") return q === c || q.endsWith("." + c);
  if (t === "DOMAIN-KEYWORD") return q.includes(c);
  if (t === "DOMAIN-REGEX") {
    try {
      return new RegExp(content, "i").test(q);
    } catch {
      return false;
    }
  }
  if (t === "IP-CIDR" || t === "SRC-IP-CIDR") {
    return isIp ? matchIpv4Cidr(q, content) : false;
  }
  return null;
}

function evalLogicExpr(
  type: string,
  expr: string,
  q: string,
  isIp: boolean
): boolean | null {
  const t = type.toUpperCase();
  const trimmed = expr.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) return null;
  const args = splitTopLevelLogicArgs(trimmed.slice(1, -1));
  if (args.length === 0) return null;

  const evalChild = (arg: string): boolean | null => {
    const s = arg.trim();
    if (!s.startsWith("(") || !s.endsWith(")")) return null;
    const body = s.slice(1, -1).trim();
    const comma = body.indexOf(",");
    if (comma <= 0) return null;
    const subType = body.slice(0, comma).trim().toUpperCase();
    const subContent = body.slice(comma + 1).trim();
    if (LOGIC_RULE_TYPES.has(subType)) {
      return evalLogicExpr(subType, subContent, q, isIp);
    }
    return evalSimplePredicate(subType, subContent, q, isIp);
  };

  if (t === "NOT") {
    const v = evalChild(args[0]);
    return v === null ? null : !v;
  }
  if (t === "AND") {
    let unknown = false;
    for (const arg of args) {
      const v = evalChild(arg);
      if (v === false) return false;
      if (v === null) unknown = true;
    }
    return unknown ? null : true;
  }
  if (t === "OR") {
    let unknown = false;
    for (const arg of args) {
      const v = evalChild(arg);
      if (v === true) return true;
      if (v === null) unknown = true;
    }
    return unknown ? null : false;
  }
  return null;
}

export function testRulesMatch(
  queryRaw: string,
  analyzed: AnalyzedRule[]
): { row: AnalyzedRule | null; reason: string } {
  const q = queryRaw.trim().toLowerCase();
  if (!q) return { row: null, reason: "" };
  const isIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(q);
  let skippedLogic = 0;

  const withSkippedNote = (reason: string) =>
    skippedLogic > 0
      ? `${reason}（前置 ${skippedLogic} 条含协议/端口/规则集条件的逻辑规则无法本地判定）`
      : reason;

  for (const r of analyzed) {
    if (r.item.disabled) continue;
    const c = r.content.toLowerCase();
    if (r.type === "DOMAIN" && q === c) return { row: r, reason: withSkippedNote("精确域名匹配") };
    if (r.type === "DOMAIN-SUFFIX" && (q === c || q.endsWith("." + c))) {
      return { row: r, reason: withSkippedNote("域名后缀匹配") };
    }
    if (r.type === "DOMAIN-KEYWORD" && q.includes(c)) {
      return { row: r, reason: withSkippedNote("域名关键词匹配") };
    }
    if (r.type === "DOMAIN-REGEX") {
      try {
        if (new RegExp(r.content, "i").test(q)) {
          return { row: r, reason: withSkippedNote("域名正则匹配") };
        }
      } catch {
        /* ignore */
      }
    }
    if (isIp && (r.type === "IP-CIDR" || r.type === "SRC-IP-CIDR") && matchIpv4Cidr(q, r.content)) {
      return { row: r, reason: withSkippedNote("IPv4 网段匹配") };
    }
    if (LOGIC_RULE_TYPES.has(r.type)) {
      const res = evalLogicExpr(r.type, r.content, q, isIp);
      if (res === true) return { row: r, reason: withSkippedNote(`${r.type} 逻辑规则匹配`) };
      if (res === null) skippedLogic++;
    }
    if (r.isMatch) return { row: r, reason: withSkippedNote("兜底 MATCH 命中") };
  }
  return { row: null, reason: "未命中" };
}
