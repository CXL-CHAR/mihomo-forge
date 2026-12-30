export function escapeRegex(literal: string): string {
  return String(literal || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function splitKeywordLines(raw: string): string[] {
  return String(raw || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function detectRe2Unsupported(pattern: string): string[] {
  const s = String(pattern || "");
  const hits: string[] = [];
  if (/\(\?[=!<]/.test(s)) hits.push("前后行断言 (?= / (?! / (?<= / (?<!)");
  if (/\\[1-9]/.test(s)) hits.push("反向引用 \\1..\\9");
  if (/\\u[0-9a-fA-F]{4}/.test(s)) hits.push("Unicode 转义 \\uXXXX（请改用 \\x{XXXX} 或直接写中文）");
  return hits;
}

export function regexToJs(pattern: string): { re: RegExp | null; error: string } {
  let s = String(pattern || "").trim();
  if (!s) return { re: null, error: "正则为空" };
  let flags = "";
  if (s.startsWith("(?i)")) {
    flags = "i";
    s = s.slice(4);
  }
  const unsup = detectRe2Unsupported(s);
  if (unsup.length > 0) {
    return { re: null, error: "Go RE2 不支持 " + unsup[0] };
  }
  try {
    return { re: new RegExp(s, flags), error: "" };
  } catch (e) {
    return { re: null, error: e instanceof Error ? e.message : String(e) };
  }
}

export type RegexPos = "contains" | "prefix" | "suffix" | "exact";
export type RegexQuant = "one" | "plus" | "star" | "optional" | "exactN" | "range";

export interface RegexCharsetSpec {
  lower: boolean;
  upper: boolean;
  digit: boolean;
  cjk: boolean;
  space: boolean;
  hyphen: boolean;
  underscore: boolean;
  any: boolean;
  custom: string;
}

export interface RegexBlock {
  type: "keyword" | "charset" | "raw";
  keywords?: string;
  raw?: string;
  charset?: RegexCharsetSpec;
  quant?: RegexQuant;
  count?: string;
  min?: string;
  max?: string;
}

export interface RegexBuildInput {
  mode: "keyword" | "mixed";
  keywords: string;
  blocks: RegexBlock[];
  caseInsensitive: boolean;
  pos: RegexPos;
  anchorStart: boolean;
  anchorEnd: boolean;
  append: boolean;
  base: string;
}

export const REGEX_RECENT_KEY = "mihomo-forge:regex-recent:v1";
export const REGEX_RECENT_MAX = 8;

export const REGEX_TEMPLATES = [
  { id: "ai", label: "AI 服务", keywords: "ChatGPT\nOpenAI\nGPT\nClaude\nGemini\nCopilot" },
  { id: "stream", label: "流媒体", keywords: "Netflix\nNF\nDisney\nYouTube\nSpotify\nTikTok\nHBO\nEmby" },
  { id: "info", label: "机场信息", keywords: "剩余\n到期\n过期\n流量\n官网\n网址\n订阅\n客服\n重置" },
  { id: "hk", label: "香港 HK", keywords: "香港\nHK\nHKG\n🇭🇰" },
  { id: "jp", label: "日本 JP", keywords: "日本\n东京\n大阪\nJP\n🇯🇵" },
  { id: "us", label: "美国 US", keywords: "美国\n洛杉矶\n圣何塞\n西雅图\n纽约\nUS\n🇺🇸" },
  { id: "home", label: "家宽 / 原生", keywords: "家宽\n住宅\n原生\nResidential\nISP" }
] as const;

export function defaultCharsetSpec(): RegexCharsetSpec {
  return {
    lower: true,
    upper: false,
    digit: false,
    cjk: false,
    space: false,
    hyphen: false,
    underscore: false,
    any: false,
    custom: ""
  };
}

function escapeCharClassLiteral(ch: string): string {
  return ch.replace(/([\\\]^-])/g, "\\$1");
}

function buildCharsetAtom(spec: RegexCharsetSpec): { atom: string; error: string } {
  if (spec.any) return { atom: ".", error: "" };
  const parts: string[] = [];
  if (spec.lower) parts.push("a-z");
  if (spec.upper) parts.push("A-Z");
  if (spec.digit) parts.push("0-9");
  if (spec.cjk) parts.push("一-龥");
  if (spec.space) parts.push("\\s");
  if (spec.hyphen) parts.push("-");
  if (spec.underscore) parts.push("_");
  if (spec.custom) {
    for (const ch of spec.custom) parts.push(escapeCharClassLiteral(ch));
  }
  if (parts.length === 0) {
    return { atom: "", error: "字符集块至少需要勾选一种字符类型" };
  }
  const withoutDash = parts.filter((p) => p !== "-");
  const hasDash = parts.length !== withoutDash.length;
  return { atom: "[" + withoutDash.join("") + (hasDash ? "-" : "") + "]", error: "" };
}

function buildQuantifierSuffix(block: RegexBlock): { suffix: string; error: string } {
  const q = block.quant || "plus";
  if (q === "one") return { suffix: "", error: "" };
  if (q === "plus") return { suffix: "+", error: "" };
  if (q === "star") return { suffix: "*", error: "" };
  if (q === "optional") return { suffix: "?", error: "" };
  if (q === "exactN") {
    const n = parseInt(String(block.count || "1"), 10);
    if (!Number.isFinite(n) || n < 1) return { suffix: "", error: "精确次数必须为正整数" };
    return { suffix: `{${n}}`, error: "" };
  }
  if (q === "range") {
    const min = parseInt(String(block.min || "0"), 10);
    const maxRaw = String(block.max || "").trim();
    if (!Number.isFinite(min) || min < 0) return { suffix: "", error: "最小次数不能小于 0" };
    if (!maxRaw) return { suffix: `{${min},}`, error: "" };
    const max = parseInt(maxRaw, 10);
    if (!Number.isFinite(max) || max < min) return { suffix: "", error: "最大次数必须大于等于最小次数" };
    return { suffix: `{${min},${max}}`, error: "" };
  }
  return { suffix: "+", error: "" };
}

function buildKeywordGroup(lines: string[]): string {
  const escaped = Array.from(new Set(lines.map(escapeRegex)));
  if (escaped.length === 1) return escaped[0];
  return `(?:${escaped.join("|")})`;
}

function wrapCoreWithAnchors(core: string, st: RegexBuildInput): string {
  let out = core;
  if (st.anchorStart) out = "^" + out;
  if (st.anchorEnd) out = out + "$";
  return (st.caseInsensitive ? "(?i)" : "") + out;
}

function isSingleNonCapturingGroup(s: string): boolean {
  if (!s.startsWith("(?:") || !s.endsWith(")")) return false;
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0 && i < s.length - 1) return false;
    }
  }
  return depth === 0;
}

function appendBranch(basePattern: string, branchPattern: string): string {
  let base = String(basePattern || "").trim();
  const hasFlag = base.startsWith("(?i)");
  if (hasFlag) base = base.slice(4);
  if (!base) return (hasFlag ? "(?i)" : "") + branchPattern;
  const wrapped = isSingleNonCapturingGroup(base)
    ? base.slice(0, -1) + "|" + branchPattern + ")"
    : `(?:${base}|${branchPattern})`;
  return (hasFlag ? "(?i)" : "") + wrapped;
}

export function buildRegexPattern(st: RegexBuildInput): {
  pattern: string;
  error: string;
  re2: string[];
} {
  if (st.mode === "keyword") {
    const lines = splitKeywordLines(st.keywords);
    if (!lines.length) return { pattern: "", error: "", re2: [] };
    const group = buildKeywordGroup(lines);
    if (st.append) {
      const pattern = appendBranch(st.base, group);
      return { pattern, error: "", re2: detectRe2Unsupported(pattern) };
    }
    const pattern = wrapCoreWithAnchors(group, st);
    return { pattern, error: "", re2: detectRe2Unsupported(pattern) };
  }

  // 组合模式
  if (!st.blocks.length) return { pattern: "", error: "", re2: [] };
  const pieces: string[] = [];
  for (let i = 0; i < st.blocks.length; i++) {
    const b = st.blocks[i];
    if (b.type === "keyword") {
      const lines = splitKeywordLines(b.keywords || "");
      if (!lines.length) continue;
      pieces.push(buildKeywordGroup(lines));
    } else if (b.type === "charset") {
      const atomRes = buildCharsetAtom(b.charset || defaultCharsetSpec());
      if (atomRes.error) return { pattern: "", error: `第 ${i + 1} 块：${atomRes.error}`, re2: [] };
      const qRes = buildQuantifierSuffix(b);
      if (qRes.error) return { pattern: "", error: `第 ${i + 1} 块：${qRes.error}`, re2: [] };
      pieces.push(atomRes.atom + qRes.suffix);
    } else if (b.type === "raw") {
      const raw = String(b.raw || "").trim();
      if (!raw) continue;
      pieces.push(raw);
    }
  }
  if (!pieces.length) return { pattern: "", error: "", re2: [] };
  const joined = pieces.join("");
  const pattern = wrapCoreWithAnchors(joined, st);
  return { pattern, error: "", re2: detectRe2Unsupported(pattern) };
}

export interface RegexRecentEntry {
  output: string;
  targetLabel: string;
  savedAt: number;
  state: Partial<RegexBuildInput>;
}

export function loadRegexRecent(): RegexRecentEntry[] {
  try {
    const raw = localStorage.getItem(REGEX_RECENT_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
}

export function saveRegexRecent(output: string, targetLabel: string, state: RegexBuildInput): RegexRecentEntry[] {
  const entry: RegexRecentEntry = {
    output,
    targetLabel,
    savedAt: Date.now(),
    state: {
      mode: state.mode,
      keywords: state.keywords,
      blocks: state.blocks,
      caseInsensitive: state.caseInsensitive,
      pos: state.pos,
      anchorStart: state.anchorStart,
      anchorEnd: state.anchorEnd,
      append: state.append,
      base: state.base
    }
  };
  const next = [entry, ...loadRegexRecent().filter((x) => x.output !== output)].slice(0, REGEX_RECENT_MAX);
  try {
    localStorage.setItem(REGEX_RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}
