// ============================================================
// Mihomo Forge — 引擎模块 02：通用工具、正则/YAML 编解码与规则行解析
// ============================================================
import {
  REGION_ORDER, REGIONS, OTHER_GROUP_LABEL, ENTRY_GROUP_LABEL, INFO_GROUP_LABEL,
  DEFAULT_EXCLUDE_FILTER, INFO_FILTER, DEFAULT_INTERVAL,
  RULE_SOURCE_BASES, RULE_SOURCE_IDS, DEFAULT_RULE_SOURCE, DEFAULT_GHPROXY_PREFIX,
  RULE_PROVIDER_EXT, BASE_RULES, MATCH_RULE, RULE_SOURCES,
  RESERVED_YAML_WORDS
} from "./01-constants.mjs";

// 规则集下载源（P2）：base 四选一；custom 只在 base=custom 时生效。
export function normalizeRuleSource(value) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const baseRaw = raw.base == null ? "" : String(raw.base).trim();
  const base = RULE_SOURCE_IDS.indexOf(baseRaw) >= 0 ? baseRaw : DEFAULT_RULE_SOURCE.base;
  return {
    base,
    custom: typeof raw.custom === "string" ? raw.custom.trim() : ""
  };
}

// 规则集下载前缀：custom 非法时回退到 fastly（校验阶段会单独报 error）。
export function ruleSourceBaseUrl(value) {
  const rs = normalizeRuleSource(value);
  if (rs.base === "custom") {
    const custom = rs.custom;
    if (/^https?:\/\/\S+$/i.test(custom) && custom.charAt(custom.length - 1) === "/") return custom;
    return RULE_SOURCE_BASES.fastly;
  }
  return RULE_SOURCE_BASES[rs.base] || RULE_SOURCE_BASES.fastly;
}

// 拼出某个内置规则集的实际 URL（P2：切换 base 即生效）。
export function ruleProviderUrl(value, file) {
  const name = String(file == null ? "" : file).trim();
  return ruleSourceBaseUrl(value) + "geosite/" + name;
}

export function ruleProviderPath(name, format) {
  const n = String(name == null ? "" : name).trim();
  const f = String(format == null ? "" : format).trim();
  const ext = RULE_PROVIDER_EXT[f] || ".mrs";
  return "./ruleset/" + n + ext;
}

export function parseImportedRuleProviderNames(value) {
  return parseImportedRuleProviderBlocks(value).map((b) => b.name);
}

// v0.14：从 rules.ruleProviders 片段解析每个导入规则集块的完整信息，供规则集管理查看与单独清理。
export function parseImportedRuleProviderBlocks(value) {
  const text = typeof value === "string" ? value : "";
  if (!text.trim()) return [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let current = null;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const m = /^ {2}([A-Za-z0-9_.-]+):[ \t]*(?:#.*)?$/.exec(line);
    if (m) {
      if (current) blocks.push(current);
      current = { name: m[1], behavior: "", format: "", url: "", interval: "", lines: [line], text: "" };
      continue;
    }
    if (current && /^ {4}/.test(line)) {
      current.lines.push(line);
      const kv = /^ {4}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      if (kv) {
        const k = kv[1];
        const v = unquoteYaml(stripInlineComment(kv[2]));
        if (k === "behavior") current.behavior = v;
        else if (k === "format") current.format = v;
        else if (k === "url") current.url = v;
        else if (k === "interval") current.interval = v;
      }
    }
  }
  if (current) blocks.push(current);
  const out = [];
  const seen = new Set();
  for (const b of blocks) {
    if (seen.has(b.name)) continue;
    seen.add(b.name);
    b.text = b.lines.join("\n");
    out.push(b);
  }
  return out;
}

// v0.14：从 rules.ruleProviders 片段中移除指定名称（字符串或字符串数组）的规则集块。
export function removeImportedRuleProvider(fragment, namesToRemove) {
  const drop = new Set(Array.isArray(namesToRemove) ? namesToRemove : [namesToRemove]);
  const kept = parseImportedRuleProviderBlocks(fragment).filter((b) => !drop.has(b.name));
  return kept.map((b) => b.lines.join("\n")).join("\n");
}

function replaceOrInsertBlockField(lines, key, renderedValue, insertAfterKeys) {
  const fieldRe = new RegExp("^ {4}" + key + "\\s*:");
  for (let i = 1; i < lines.length; i++) {
    if (fieldRe.test(lines[i])) {
      if (renderedValue === null) {
        lines.splice(i, 1);
      } else {
        lines[i] = "    " + key + ": " + renderedValue;
      }
      return;
    }
  }
  if (renderedValue === null) return;
  let insertAt = lines.length;
  if (Array.isArray(insertAfterKeys)) {
    for (const anchor of insertAfterKeys) {
      const anchorRe = new RegExp("^ {4}" + anchor + "\\s*:");
      for (let i = 1; i < lines.length; i++) {
        if (anchorRe.test(lines[i])) {
          insertAt = i + 1;
          break;
        }
      }
      if (insertAt !== lines.length) break;
    }
  }
  lines.splice(insertAt, 0, "    " + key + ": " + renderedValue);
}

// 修改 rules.ruleProviders 片段中指定名称的规则集块（支持改名、改 URL/behavior/format/interval，其余块原样保留）。
export function updateImportedRuleProvider(fragment, targetName, patch) {
  const raw = typeof fragment === "string" ? fragment : "";
  const target = String(targetName == null ? "" : targetName).trim();
  if (!raw.trim() || !target || !patch || typeof patch !== "object") return raw;
  const blocks = parseImportedRuleProviderBlocks(raw);
  const idx = blocks.findIndex((b) => b.name === target);
  if (idx < 0) return raw;

  const block = blocks[idx];
  const lines = block.lines.slice();
  let effectiveName = block.name;
  let effectiveFormat = block.format;
  let nameOrFormatChanged = false;

  if (patch.name !== undefined) {
    const nextName = String(patch.name == null ? "" : patch.name).trim();
    if (
      nextName &&
      nextName !== block.name &&
      /^[A-Za-z0-9_.-]+$/.test(nextName) &&
      !blocks.some((b, i) => i !== idx && b.name === nextName)
    ) {
      lines[0] = "  " + nextName + ":";
      effectiveName = nextName;
      nameOrFormatChanged = true;
    }
  }

  if (patch.behavior !== undefined) {
    const nextBehavior = String(patch.behavior == null ? "" : patch.behavior).trim();
    if (nextBehavior) {
      replaceOrInsertBlockField(lines, "behavior", nextBehavior, ["type"]);
    }
  }

  if (patch.format !== undefined) {
    const nextFormat = String(patch.format == null ? "" : patch.format).trim();
    if (nextFormat === "") {
      replaceOrInsertBlockField(lines, "format", null);
    } else {
      replaceOrInsertBlockField(lines, "format", nextFormat, ["behavior", "type"]);
    }
    if (nextFormat !== effectiveFormat) {
      effectiveFormat = nextFormat;
      nameOrFormatChanged = true;
    }
  }

  if (patch.url !== undefined) {
    const nextUrl = String(patch.url == null ? "" : patch.url).trim();
    if (nextUrl) {
      replaceOrInsertBlockField(lines, "url", q(nextUrl), ["format", "behavior", "type"]);
    }
  }

  if (patch.interval !== undefined) {
    if (patch.interval === null || String(patch.interval).trim() === "") {
      replaceOrInsertBlockField(lines, "interval", null);
    } else {
      const rawInt = String(patch.interval).trim();
      if (/^\d+$/.test(rawInt)) {
        const n = Number(rawInt);
        if (Number.isFinite(n) && n > 0) {
          replaceOrInsertBlockField(lines, "interval", String(Math.trunc(n)));
        }
      }
    }
  }

  if (nameOrFormatChanged) {
    const autoPrefix = "./ruleset/" + block.name + ".";
    for (let i = 1; i < lines.length; i++) {
      const pm = /^ {4}path:\s*(.*)$/.exec(lines[i]);
      if (pm) {
        const curPath = unquoteYaml(stripInlineComment(pm[1]));
        if (curPath.startsWith(autoPrefix)) {
          lines[i] = "    path: " + q(ruleProviderPath(effectiveName, effectiveFormat || "yaml"));
        }
        break;
      }
    }
  }

  blocks[idx] = Object.assign({}, block, { lines });
  return blocks.map((b) => b.lines.join("\n")).join("\n");
}

const KNOWN_GHPROXY_HOST_RE = /^https?:\/\/(?:gh-proxy\.com|ghfast\.top|mirror\.ghproxy\.com|ghproxy\.net|ghproxy\.com|ghp\.ci)\/((?:raw\.githubusercontent\.com|github\.com|(?:fastly|cdn|gcore|testingcf)\.jsdelivr\.net)\/.+)$/i;
const GENERIC_PROXY_WRAP_RE = /^https?:\/\/[^/\s]+(?:\/[^?\s#]*?)?\/(https?:\/\/(?:raw\.githubusercontent\.com|github\.com|(?:fastly|cdn|gcore|testingcf)\.jsdelivr\.net)\/.+)$/i;

function parseGithubMirrorTarget(url) {
  let unwrapped = url;
  for (let depth = 0; depth < 3; depth++) {
    const mGeneric = GENERIC_PROXY_WRAP_RE.exec(unwrapped);
    if (mGeneric) {
      unwrapped = mGeneric[1];
      continue;
    }
    const mKnownNoScheme = KNOWN_GHPROXY_HOST_RE.exec(unwrapped);
    if (mKnownNoScheme) {
      unwrapped = "https://" + mKnownNoScheme[1];
      continue;
    }
    break;
  }

  let base = unwrapped;
  let suffix = "";
  const qIdx = unwrapped.search(/[?#]/);
  if (qIdx >= 0) {
    base = unwrapped.slice(0, qIdx);
    suffix = unwrapped.slice(qIdx);
  }

  let m = /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/refs\/(?:heads|tags)\/([^/]+)\/(.+)$/i.exec(base);
  if (m) return { owner: m[1], repo: m[2], ref: m[3], filePath: m[4], suffix };

  m = /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i.exec(base);
  if (m) return { owner: m[1], repo: m[2], ref: m[3], filePath: m[4], suffix };

  m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/raw\/refs\/(?:heads|tags)\/([^/]+)\/(.+)$/i.exec(base);
  if (m) return { owner: m[1], repo: m[2], ref: m[3], filePath: m[4], suffix };

  m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/raw\/([^/]+)\/(.+)$/i.exec(base);
  if (m) return { owner: m[1], repo: m[2], ref: m[3], filePath: m[4], suffix };

  m = /^https?:\/\/(?:fastly|cdn|gcore|testingcf)\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)(?:@([^/]+))?\/(.+)$/i.exec(base);
  if (m) return { owner: m[1], repo: m[2], ref: m[3] || "", filePath: m[4], suffix };

  return null;
}

// 一键将规则集 URL 切换到指定镜像（fastly / jsdelivr / github / ghproxy / custom）。
// 非 GitHub / 非 jsDelivr URL 原样返回 { url, changed: false, supported: false }。
export function rewriteRuleProviderMirrorUrl(url, mirrorId, customPrefix = "") {
  const original = String(url == null ? "" : url).trim();
  if (!original) return { url: original, changed: false, supported: false };
  const parsed = parseGithubMirrorTarget(original);
  if (!parsed) return { url: original, changed: false, supported: false };

  const { owner, repo, ref, filePath, suffix } = parsed;
  const rawRef = ref || "HEAD";
  const jsdRef = ref ? "@" + ref : "";
  const rawGithubUrl = "https://raw.githubusercontent.com/" + owner + "/" + repo + "/" + rawRef + "/" + filePath + suffix;
  const id = String(mirrorId == null ? "" : mirrorId).trim().toLowerCase();

  let nextUrl = original;
  if (id === "fastly") {
    nextUrl = "https://fastly.jsdelivr.net/gh/" + owner + "/" + repo + jsdRef + "/" + filePath + suffix;
  } else if (id === "jsdelivr") {
    nextUrl = "https://cdn.jsdelivr.net/gh/" + owner + "/" + repo + jsdRef + "/" + filePath + suffix;
  } else if (id === "github") {
    nextUrl = rawGithubUrl;
  } else if (id === "ghproxy") {
    let prefix = String(customPrefix == null ? "" : customPrefix).trim();
    if (!prefix) prefix = DEFAULT_GHPROXY_PREFIX;
    if (!/^https?:\/\/\S+$/i.test(prefix)) {
      return { url: original, changed: false, supported: true };
    }
    if (!prefix.endsWith("/")) prefix += "/";
    nextUrl = prefix + rawGithubUrl;
  } else if (id === "custom") {
    const rawPrefix = String(customPrefix == null ? "" : customPrefix).trim();
    if (!rawPrefix || !/^https?:\/\/\S+$/i.test(rawPrefix)) {
      return { url: original, changed: false, supported: true };
    }
    if (rawPrefix.includes("{url}")) {
      nextUrl = rawPrefix.replace(/\{url\}/g, rawGithubUrl);
    } else if (rawPrefix.includes("{owner}") || rawPrefix.includes("{repo}") || rawPrefix.includes("{path}")) {
      nextUrl = rawPrefix
        .replace(/\{owner\}/g, owner)
        .replace(/\{repo\}/g, repo)
        .replace(/\{ref\}/g, rawRef)
        .replace(/\{path\}/g, filePath) + suffix;
    } else {
      const prefix = rawPrefix.endsWith("/") ? rawPrefix : rawPrefix + "/";
      const lowerPrefix = prefix.toLowerCase();
      const repoAtRef = (owner + "/" + repo + (ref ? "@" + ref : "") + "/").toLowerCase();
      const repoSlashRef = (owner + "/" + repo + "/" + rawRef + "/").toLowerCase();
      if (lowerPrefix.endsWith("/gh/")) {
        nextUrl = prefix + owner + "/" + repo + jsdRef + "/" + filePath + suffix;
      } else if (lowerPrefix.endsWith("raw.githubusercontent.com/")) {
        nextUrl = prefix + owner + "/" + repo + "/" + rawRef + "/" + filePath + suffix;
      } else if (lowerPrefix.endsWith("/" + repoAtRef) || lowerPrefix.endsWith("/" + repoSlashRef)) {
        nextUrl = prefix + filePath + suffix;
      } else {
        nextUrl = prefix + rawGithubUrl;
      }
    }
  } else {
    return { url: original, changed: false, supported: true };
  }

  return { url: nextUrl, changed: nextUrl !== original, supported: true };
}

// 批量切换导入规则集 YAML 片段中所有支持镜像的规则集 URL。
export function rewriteImportedRuleProvidersMirror(fragment, mirrorId, customPrefix = "") {
  const raw = typeof fragment === "string" ? fragment : "";
  if (!raw.trim()) return { text: raw, changedCount: 0, matchedCount: 0 };
  const blocks = parseImportedRuleProviderBlocks(raw);
  if (blocks.length === 0) return { text: raw, changedCount: 0, matchedCount: 0 };

  let changedCount = 0;
  let matchedCount = 0;
  const nextBlocks = blocks.map((block) => {
    if (!block.url) return block;
    const res = rewriteRuleProviderMirrorUrl(block.url, mirrorId, customPrefix);
    if (res.supported) matchedCount++;
    if (!res.changed) return block;
    changedCount++;
    const lines = block.lines.slice();
    replaceOrInsertBlockField(lines, "url", q(res.url), ["format", "behavior", "type"]);
    return Object.assign({}, block, { lines });
  });

  if (changedCount === 0) {
    return { text: raw, changedCount: 0, matchedCount };
  }
  return {
    text: nextBlocks.map((b) => b.lines.join("\n")).join("\n"),
    changedCount,
    matchedCount
  };
}

export function ruleItem(raw, source, modified, disabled) {
  const item = {
    raw: raw == null ? "" : String(raw),
    source: RULE_SOURCES.indexOf(source) >= 0 ? source : "custom",
    modified: modified === true
  };
  if (disabled === true) item.disabled = true;
  return item;
}

// 默认规则链：6 条内置 + MATCH（全部 source=default）。
export function defaultRuleItems() {
  const items = [];
  for (const line of BASE_RULES) items.push(ruleItem(line, "default", false));
  items.push(ruleItem(MATCH_RULE, "default", false));
  return items;
}

export const DEFAULT_RULE_ITEMS = defaultRuleItems();

// ============================================================
// 内部工具
// ============================================================

// 转义并双引号包裹（§4.2：先 \ -> \\，再 " -> \"，并转义控制符与 YAML 行分隔符）
export function q(value) {
  let s = value == null ? "" : String(value);
  s = s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  s = s.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  s = s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, (ch) => "\\x" + ch.charCodeAt(0).toString(16).padStart(2, "0"));
  s = s.replace(/[\u0085\u2028\u2029]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
  return '"' + s + '"';
}

export function safeYamlKey(key) {
  const k = String(key == null ? "" : key);
  if (/^[A-Za-z0-9_-]+$/.test(k) && !RESERVED_YAML_WORDS.test(k) && !/^\d+$/.test(k)) {
    return k;
  }
  return q(k);
}

export function renderDnsEntry(addr, quoteIfColon) {
  const s = String(addr == null ? "" : addr).trim();
  if (!s) return "";
  if (quoteIfColon || /^tls:|^quic:|^tcp:|^udp:/.test(s) || /^[[\]{}&*!|>'"%@`]|:\s|[#\s"']/.test(s)) return q(s);
  return s;
}

function isPlainSafeString(s) {
  if (s === "") return false;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(s)) return false;
  if (RESERVED_YAML_WORDS.test(s)) return false;
  // 任何可能被 YAML 1.1/1.2 解析为数字（整数/小数/科学计数法/进制数）或日期的字符串都必须加引号
  if (/^\d[\d_]*(\.[\d_]*)?([eE][+-]?\d[\d_]*)?$/.test(s)) return false;
  if (/^0[xXoObB][0-9A-Fa-f_]+$/.test(s)) return false;
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s)) return false;
  return true;
}

// 标量渲染：字符串按需加引号，数字/布尔裸写
export function yamlScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : q(String(value));
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return isPlainSafeString(value) ? value : q(value);
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch (err) {
      return q(String(value));
    }
  }
  return q(String(value));
}

export function renderPort(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  const s = value == null ? "" : String(value).trim();
  return /^\d+$/.test(s) ? s : q(s);
}

export function normalizeInterval(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_INTERVAL;
  return Number(value);
}

export function renderInterval(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return String(DEFAULT_INTERVAL);
  return String(Math.trunc(n));
}

export function utf8Length(text) {
  const s = String(text);
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp <= 0x7f) n += 1;
    else if (cp <= 0x7ff) n += 2;
    else if (cp <= 0xffff) n += 3;
    else n += 4;
  }
  return n;
}

export function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = String(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// ------------------------------------------------------------
// 地区与正则
// ------------------------------------------------------------

export function normalizeRegionOrder(value) {
  if (!Array.isArray(value) || value.length === 0) return REGION_ORDER.slice();
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const code = String(raw == null ? "" : raw);
    if (REGION_ORDER.indexOf(code) >= 0 && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  }
  for (const code of REGION_ORDER) {
    if (!seen.has(code)) out.push(code);
  }
  return out;
}

export function effectiveRegionOrder(input) {
  if (Array.isArray(input)) return normalizeRegionOrder(input);
  return normalizeRegionOrder(input && input.regionOrder);
}

export function selectedRegionCodes(project) {
  const set = new Set(project.regions || []);
  return effectiveRegionOrder(project).filter((code) => set.has(code));
}

export function effectiveRegex(project, code) {
  const overrides = project.regionRegex || {};
  if (hasOwn(overrides, code) && typeof overrides[code] === "string" && overrides[code] !== "") {
    return overrides[code];
  }
  return REGIONS[code].regex;
}

function stripIgnoreCasePrefix(source) {
  const s = String(source);
  return /^\(\?i\)/.test(s) ? s.slice(4) : s;
}

function stripOuterParens(source) {
  const s = String(source);
  if (s.length < 2 || s[0] !== "(" || s[s.length - 1] !== ")") return s;
  let depth = 0;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      i++;
      while (i < s.length && s[i] !== "]") {
        if (s[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0 && i !== s.length - 1) return s;
    }
    i++;
  }
  if (depth !== 0) return s;
  return s.slice(1, -1);
}

function pushUnionRegexParts(parts, rawPattern) {
  for (const seg of String(rawPattern).split("`")) {
    let body = stripIgnoreCasePrefix(seg);
    body = stripOuterParens(body).trim();
    if (body) parts.push(body);
  }
}

export function unionExcludeFilter(project) {
  const parts = [];
  for (const code of selectedRegionCodes(project)) {
    pushUnionRegexParts(parts, effectiveRegex(project, code));
  }
  // 信息组开启时，信息节点（剩余流量 / 到期等）也不能落进「其他地区」
  if (project.infoGroup !== false) {
    pushUnionRegexParts(parts, INFO_FILTER);
  }
  return "(?i)(" + parts.join("|") + ")";
}

// 自定义分组（v0.7）：名字为空（trim 后）的项视为未填写，不进入组列表与渲染。
export function customGroupsOf(project) {
  const list = Array.isArray(project.customGroups) ? project.customGroups : [];
  const out = [];
  for (const group of list) {
    if (!group || typeof group !== "object") continue;
    const name = String(group.name == null ? "" : group.name).trim();
    if (!name) continue;
    out.push({ group, name });
  }
  return out;
}

export function groupNameList(project) {
  const codes = selectedRegionCodes(project);
  const names = [ENTRY_GROUP_LABEL];
  for (const code of codes) names.push(REGIONS[code].label);
  if (codes.length > 0) names.push(OTHER_GROUP_LABEL);
  for (const item of customGroupsOf(project)) names.push(item.name);
  if (project.infoGroup !== false) names.push(INFO_GROUP_LABEL);
  return names;
}

// provider 级排除正则：信息组开启时必须让信息节点活下来（进入信息组），
// 所以默认不再排除；信息组关闭时保持旧行为（默认排除信息节点）。
export function providerExcludeFilter(project, prov) {
  const custom = String(prov.excludeFilter == null ? "" : prov.excludeFilter).trim();
  if (project.infoGroup !== false) return custom;
  return custom || DEFAULT_EXCLUDE_FILTER;
}

// ============================================================
// §6 compileFilter
// ============================================================

function compileSingleFilterPart(part, fullRegex, hasBacktick) {
  let source = part;
  let flags = "";
  const m = /^\(\?i\)/.exec(source);
  if (m) {
    flags += "i";
    source = source.slice(m[0].length);
  }
  try {
    return new RegExp(source, flags);
  } catch (err) {
    const tip = hasBacktick ? "（注意：反引号 ` 在 mihomo 中是多个正则的分隔符，如需匹配字面反引号请写 \\x60）" : "";
    throw new Error("filter 正则非法: " + fullRegex + "（" + (err && err.message ? err.message : String(err)) + "）" + tip);
  }
}

export function compileFilter(regex) {
  if (typeof regex !== "string") throw new TypeError("filter 正则必须是字符串");
  // mihomo 的 filter / exclude-filter 会按反引号 ` 拆分成多个正则分别编译（OR 匹配）。
  if (regex.indexOf("`") < 0) {
    return compileSingleFilterPart(regex, regex, false);
  }
  const parts = regex.split("`");
  const compiled = parts.map((part) => {
    if (part === "") {
      throw new Error("filter 正则非法: " + regex + "（反引号 ` 在 mihomo 中是多个正则的分隔符，不能出现空分段；如需匹配字面反引号请写 \\x60）");
    }
    return compileSingleFilterPart(part, regex, true);
  });
  return {
    source: regex,
    parts: compiled,
    test(value) {
      const s = String(value == null ? "" : value);
      return compiled.some((re) => re.test(s));
    }
  };
}

export function splitLines(text) {
  return String(text == null ? "" : text)
    .replace(/\r\n?/g, "\n")
    .split("\n");
}

export function indentOf(line) {
  let n = 0;
  while (n < line.length && line[n] === " ") n++;
  return n;
}

export function isTopLevelKeyLine(line) {
  if (!line || /^\s/.test(line) || line[0] === "#" || line[0] === "-") return false;
  return /^[^\s#][^:]*:(\s|$)/.test(line);
}

export function stripInlineComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
      return line.slice(0, i);
    }
  }
  return line;
}

const YAML_DOUBLE_QUOTED_ESCAPES = {
  "0": "\0",
  "a": "\u0007",
  "b": "\b",
  "t": "\t",
  "\t": "\t",
  "n": "\n",
  "v": "\v",
  "f": "\f",
  "r": "\r",
  "e": "\u001b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  "N": "\u0085",
  "_": "\u00a0",
  "L": "\u2028",
  "P": "\u2029"
};

function unescapeDoubleQuoted(inner) {
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\" && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next === "U") {
        const hex = inner.slice(i + 2, i + 10);
        if (/^[0-9A-Fa-f]{8}$/.test(hex)) {
          const cp = parseInt(hex, 16);
          if (cp >= 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
            out += String.fromCodePoint(cp);
            i += 9;
            continue;
          }
        }
      } else if (next === "u") {
        const hex = inner.slice(i + 2, i + 6);
        if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
          const code = parseInt(hex, 16);
          if (
            code >= 0xd800 &&
            code <= 0xdbff &&
            i + 11 < inner.length &&
            inner[i + 6] === "\\" &&
            inner[i + 7] === "u"
          ) {
            const lowHex = inner.slice(i + 8, i + 12);
            if (/^[0-9A-Fa-f]{4}$/.test(lowHex)) {
              const low = parseInt(lowHex, 16);
              if (low >= 0xdc00 && low <= 0xdfff) {
                const cp = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
                out += String.fromCodePoint(cp);
                i += 11;
                continue;
              }
            }
          }
          out += String.fromCharCode(code);
          i += 5;
          continue;
        }
      } else if (next === "x") {
        const hex = inner.slice(i + 2, i + 4);
        if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 3;
          continue;
        }
      } else if (Object.prototype.hasOwnProperty.call(YAML_DOUBLE_QUOTED_ESCAPES, next)) {
        out += YAML_DOUBLE_QUOTED_ESCAPES[next];
        i++;
        continue;
      }
      out += next;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

const LEGACY_UNICODE_ESCAPE_RE = /(?:\\)?U(00(?:0[0-9A-Fa-f]{5}|10[0-9A-Fa-f]{4}))/g;

// 解码残留的 YAML \UXXXXXXXX 或历史缓存损坏的 U0001F1EDU0001F1F0 序列为真实 Unicode 字符。
export function decodeLegacyUnicodeEscapes(text) {
  if (text == null) return "";
  const s = String(text);
  if (!s || s.indexOf("U") < 0) return s;
  return s.replace(LEGACY_UNICODE_ESCAPE_RE, (full, hex) => {
    const cp = parseInt(hex, 16);
    if (cp < 0x00a0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      return full;
    }
    return String.fromCodePoint(cp);
  });
}

export function unquoteYaml(value) {
  const s = String(value == null ? "" : value).trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    return unescapeDoubleQuoted(s.slice(1, -1));
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

export function findTopLevelBlock(lines, key) {
  const re = new RegExp("^" + key + ":\\s*(?:#.*)?$");
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return i;
  }
  return -1;
}

// 解析单条规则（v0.11）：规则类型 / 内容 / 目标 / no-resolve / 是否 MATCH。
// 只做语法解析，不校验类型白名单与目标是否存在（validateProject 负责）。
export function parseRuleLine(raw) {
  const text = String(raw == null ? "" : raw).trim();
  const out = { raw: text, type: "", content: "", target: "", noResolve: false, match: false, segments: [] };
  if (text === "") return Object.assign(out, { error: "规则为空" });

  const segments = splitRuleSegments(text).map((segment) => segment.trim());
  out.segments = segments;
  const type = (segments[0] || "").toUpperCase();
  out.type = type;

  if (type === "MATCH" || type === "FINAL") {
    out.match = true;
    if (segments.length < 2 || segments[1] === "") return Object.assign(out, { error: type + " 缺少目标" });
    if (segments.length > 2) return Object.assign(out, { error: type + " 只能有「类型,目标」两段" });
    out.target = segments[1];
    return out;
  }

  let end = segments.length - 1;
  if (end >= 1 && segments[end].toLowerCase() === "no-resolve") {
    out.noResolve = true;
    end--;
  }
  if (end < 2) return Object.assign(out, { error: "规则至少需要「类型,内容,目标」三段" });
  out.content = segments.slice(1, end).join(",");
  out.target = segments[end];
  if (out.content === "") return Object.assign(out, { error: type + " 缺少内容" });
  if (out.target === "") return Object.assign(out, { error: type + " 缺少目标" });
  return out;
}

// 按顶层逗号切分（忽略括号内逗号；Mihomo 规则仅使用圆括号嵌套，不以单/双引号定界逗号）
export function splitRuleSegments(rule) {
  const segments = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rule.length; i++) {
    const ch = rule[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      if (depth > 0) depth--;
    } else if (ch === "," && depth === 0) {
      segments.push(rule.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(rule.slice(start));
  return segments;
}

// 递归重写逻辑规则（AND/OR/NOT）表达式内部嵌套的 (RULE-SET,<name>[,...]) 规则集引用
export function rewriteNestedRuleSets(expr, transformFn) {
  const raw = String(expr == null ? "" : expr).trim();
  if (!raw || raw[0] !== "(" || raw[raw.length - 1] !== ")") return raw;
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "(") depth++;
    else if (raw[i] === ")") {
      depth--;
      if (depth === 0 && i !== raw.length - 1) return raw;
    }
  }
  if (depth !== 0) return raw;
  const inner = raw.slice(1, -1).trim();
  if (!inner) return raw;
  const segs = splitRuleSegments(inner).map((s) => s.trim());
  const head = (segs[0] || "").toUpperCase();
  if (head === "RULE-SET" && segs.length >= 2) {
    const nextRef = transformFn(segs[1]);
    segs[1] = nextRef == null ? segs[1] : String(nextRef);
    return "(" + segs.join(",") + ")";
  }
  if ((head === "AND" || head === "OR" || head === "NOT") && segs.length >= 2) {
    const subExpr = segs.slice(1).join(",");
    return "(" + head + "," + rewriteNestedRuleSets(subExpr, transformFn) + ")";
  }
  if (segs.every((s) => s.startsWith("(") && s.endsWith(")"))) {
    return "(" + segs.map((s) => rewriteNestedRuleSets(s, transformFn)).join(",") + ")";
  }
  return raw;
}

export function extractRuleTarget(rule) {
  const segments = splitRuleSegments(rule);
  if (segments.length === 0) return "";
  const type = segments[0].trim().toUpperCase();
  if (type === "MATCH" || type === "FINAL") {
    return segments.length >= 2 ? segments[1].trim() : "";
  }
  let idx = segments.length - 1;
  if (idx >= 1 && segments[idx].trim().toLowerCase() === "no-resolve") idx--;
  if (idx < 1) return "";
  return segments[idx].trim();
}

// 重写时只认“确实存在目标段”的规则：非 MATCH 类规则至少要 3 段
export function rewriteTargetIndex(segments) {
  let end = segments.length - 1;
  if (end >= 1 && segments[end].trim().toLowerCase() === "no-resolve") end--;
  return end >= 2 ? end : -1;
}

export function isIpLiteral(val) {
  const s = String(val == null ? "" : val).trim().replace(/^domain:/i, "");
  if (!s) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(s)) return true;
  return s.indexOf(":") >= 0 && /^[0-9a-fA-F:.\[\]]+(?:\/\d+)?$/.test(s);
}

export function fakeIpFilterCovers(filters, domain) {
  const d = String(domain || "").trim().replace(/^domain:/i, "").toLowerCase().replace(/\.+$/, "");
  if (!d) return true;
  for (const raw of filters || []) {
    if (typeof raw !== "string") continue;
    const pat = raw.trim().toLowerCase().replace(/\.+$/, "");
    if (!pat) continue;
    if (pat === d || pat === "*" || pat === "+.*") return true;
    if (pat.startsWith("+.")) {
      const sfx = pat.slice(2);
      if (sfx && (d === sfx || d.endsWith("." + sfx))) return true;
    } else if (pat.startsWith(".")) {
      const sfx = pat.slice(1);
      if (sfx && d.endsWith("." + sfx)) return true;
    } else if (pat.startsWith("*.")) {
      const sfx = pat.slice(2);
      if (sfx && d.endsWith("." + sfx) && d.slice(0, -(sfx.length + 1)).indexOf(".") < 0) return true;
    }
  }
  return false;
}

export function isLoopbackDnsServer(entry) {
  if (typeof entry !== "string") return false;
  let s = entry.trim().toLowerCase().replace(/^[a-z0-9+.-]+:\/\//, "");
  s = s.split(/[\/?#]/)[0];
  if (!s) return false;
  if (s.charAt(0) === "[") {
    const end = s.indexOf("]");
    const v6 = end > 0 ? s.slice(1, end) : s.slice(1);
    return v6 === "::1" || v6 === "0:0:0:0:0:0:0:1" || v6 === "::";
  }
  if (s === "::1" || s === "0:0:0:0:0:0:0:1" || s === "::") return true;
  const host = s.split(":")[0];
  return host === "localhost" || host === "0.0.0.0" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

export function extractDnsServerHost(entry) {
  if (typeof entry !== "string") return "";
  let s = entry.trim();
  const hashIdx = s.indexOf("#");
  if (hashIdx >= 0) s = s.slice(0, hashIdx).trim();
  if (!s || s.toLowerCase() === "system" || /^dhcp:\/\//i.test(s)) return "";
  s = s.replace(/^[a-z0-9+.-]+:\/\//i, "");
  s = s.split(/[\/?]/)[0].trim();
  const atIdx = s.lastIndexOf("@");
  if (atIdx >= 0) s = s.slice(atIdx + 1).trim();
  if (!s || s.charAt(0) === "[") return "";
  const portMatch = /^([^:]+):(\d+)$/.exec(s);
  if (portMatch) s = portMatch[1];
  s = s.replace(/\.+$/, "").toLowerCase();
  if (!s || s === "localhost" || isIpLiteral(s) || s.indexOf(".") < 0) return "";
  return s;
}
