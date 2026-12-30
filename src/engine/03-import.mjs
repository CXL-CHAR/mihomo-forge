// ============================================================
// Mihomo Forge — 引擎模块 03：订阅导入规则解析与目标映射
// ============================================================
import {
  ENTRY_GROUP_LABEL, OTHER_GROUP_LABEL, INFO_GROUP_LABEL,
  ALIAS_TARGETS, LEGAL_TARGETS, REGIONS, REGION_ORDER, IMPORT_GROUP_CATEGORIES,
  BUILTIN_RULE_PROVIDER_IDS, RULE_SET_BEHAVIORS, RULE_SET_FORMATS,
  RULE_PROVIDER_INTERVAL, NO_RESOLVE_TYPES
} from "./01-constants.mjs";
import {
  dedupe, hasOwn, splitLines, indentOf, isTopLevelKeyLine, stripInlineComment,
  unquoteYaml, findTopLevelBlock, splitRuleSegments, extractRuleTarget, rewriteTargetIndex,
  rewriteNestedRuleSets, compileFilter, yamlScalar, safeYamlKey
} from "./02-helpers.mjs";

function parseRulesBlock(lines, start, warnings) {
  const rules = [];
  let i = start + 1;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed[0] === "#") continue;
    if (isTopLevelKeyLine(line)) break;
    if (/^\s*-(\s|$)/.test(line)) {
      const raw = line.replace(/^\s*-\s?/, "");
      const cleaned = unquoteYaml(stripInlineComment(raw)).trim();
      if (cleaned) rules.push(cleaned);
      else warnings.push("rules 块中存在空条目，已忽略");
      continue;
    }
    warnings.push("rules 块中存在无法识别的行，已忽略: " + trimmed);
  }
  return { rules, end: i };
}

function findHeaderColonIndex(str) {
  let quote = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < str.length) { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ":") return i;
  }
  return -1;
}

function parseRuleProvidersBlock(lines, start, warnings) {
  const providers = [];
  let childIndent = -1;
  let current = null;
  let i = start + 1;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed[0] === "#") continue;
    if (isTopLevelKeyLine(line)) break;
    const indent = indentOf(line);
    if (childIndent < 0) childIndent = indent;
    const isKeyLine = indent === childIndent && trimmed[0] !== "-" && findHeaderColonIndex(trimmed) > 0;
    if (isKeyLine) {
      const content = stripInlineComment(trimmed);
      const colon = findHeaderColonIndex(content);
      const name = unquoteYaml(colon >= 0 ? content.slice(0, colon) : content).trim();
      if (current) providers.push(current);
      current = { name, lines: [line] };
    } else if (current) {
      current.lines.push(line);
    } else {
      warnings.push("rule-providers 块中存在无法识别的行，已忽略: " + trimmed);
    }
  }
  if (current) providers.push(current);
  return { ruleProviders: providers, end: i };
}

function renderJsonRuleProviderLines(name, obj, indent = "  ") {
  const lines = [indent + safeYamlKey(name) + ":"];
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val === undefined) continue;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      lines.push.apply(lines, renderJsonRuleProviderLines(key, val, indent + "  "));
    } else {
      lines.push(indent + "  " + safeYamlKey(key) + ": " + yamlScalar(val));
    }
  }
  return lines;
}

export function parseImportedRules(text) {
  const warnings = [];
  const rules = [];
  const ruleProviders = [];
  const targets = [];
  const targetCounts = {};

  try {
    const trimmed = String(text == null ? "" : text).trim();
    let jsonDoc = null;
    if (trimmed.startsWith("{")) {
      try {
        const parsedJson = JSON.parse(trimmed);
        if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
          jsonDoc = parsedJson;
        }
      } catch {
        jsonDoc = null;
      }
    }

    if (jsonDoc) {
      if (Array.isArray(jsonDoc.rules)) {
        for (const r of jsonDoc.rules) {
          if (typeof r === "string") {
            const cleaned = r.trim();
            if (cleaned) rules.push(cleaned);
            else warnings.push("rules 块中存在空条目，已忽略");
          } else {
            warnings.push("rules 块中存在无法识别的行，已忽略: " + JSON.stringify(r));
          }
        }
      } else {
        warnings.push("未找到 rules: 块");
      }

      const rawRp = jsonDoc["rule-providers"];
      if (rawRp && typeof rawRp === "object" && !Array.isArray(rawRp)) {
        for (const name of Object.keys(rawRp)) {
          const item = rawRp[name];
          if (item && typeof item === "object" && !Array.isArray(item)) {
            ruleProviders.push({ name, lines: renderJsonRuleProviderLines(name, item) });
          }
        }
      }
    } else {
      const lines = splitLines(text);

      const rulesStart = findTopLevelBlock(lines, "rules");
      if (rulesStart >= 0) {
        const block = parseRulesBlock(lines, rulesStart, warnings);
        for (const rule of block.rules) rules.push(rule);
      } else {
        warnings.push("未找到 rules: 块");
      }

      const providersStart = findTopLevelBlock(lines, "rule-providers");
      if (providersStart >= 0) {
        const block = parseRuleProvidersBlock(lines, providersStart, warnings);
        for (const provider of block.ruleProviders) ruleProviders.push(provider);
      }
    }

    for (const rule of rules) {
      const target = extractRuleTarget(rule);
      if (target) {
        if (targets.indexOf(target) < 0) targets.push(target);
        targetCounts[target] = (hasOwn(targetCounts, target) ? targetCounts[target] : 0) + 1;
      }
    }
  } catch (err) {
    warnings.push("解析失败: " + (err && err.message ? err.message : String(err)));
  }

  return { rules, ruleProviders, targets, targetCounts, warnings: dedupe(warnings) };
}

// ============================================================
// §7 智能分组映射 & mapImportedRules
// ============================================================

const TRAD_TO_SIMP = {
  臺: "台", 灣: "湾", 廣: "广", 攔: "拦", 連: "连", 國: "国", 內: "内", 體: "体",
  戲: "戏", 遊: "游", 軟: "软", 蘋: "苹", 電: "电", 報: "报", 節: "节", 點: "点",
  選: "选", 擇: "择", 專: "专", 線: "线", 區: "区", 韓: "韩", 淨: "净", 隱: "隐",
  護: "护", 視: "视", 頻: "频", 雲: "云", 盤: "盘", 網: "网", 飛: "飞",
  樂: "乐", 動: "动", 劇: "剧", 購: "购", 銀: "银", 證: "证", 學: "学", 論: "论",
  維: "维", 測: "测", 載: "载", 開: "开", 發: "发", 編: "编", 碼: "码", 機: "机",
  換: "换", 魚: "鱼", 蹤: "踪", 惡: "恶", 釣: "钓", 馬: "马", 單: "单", 絕: "绝",
  務: "务", 聯: "联", 萬: "万", 獨: "独", 寬: "宽", 靜: "静", 態: "态", 遲: "迟",
  極: "极", 歐: "欧", 蘭: "兰", 門: "门", 陸: "陆", 亞: "亚", 訊: "讯", 統: "统",
  總: "总", 規: "规", 則: "则", 組: "组", 應: "应", 關: "关", 優: "优", 檔: "档",
  傳: "传", 輸: "输", 買: "买", 賣: "卖", 匯: "汇", 幣: "币", 虛: "虚", 擬: "拟",
  塊: "块", 鏈: "链", 資: "资", 產: "产", 業: "业", 標: "标", 記: "记"
};

const BUILTIN_POLICIES = ["DIRECT", "REJECT", "REJECT-DROP", "PASS"];
const PROTECTED_WHOLE_RE = /^(?:节点选择|自动选择|手动切换|手动选择|专线)$/;
const GENERIC_SUFFIX_RE = /(?:策略组|节点|分组|代理|服务|流量|线路|列表|模式|切换|选择|专用|nodes?|groups?|prox(?:y|ies)|services?)$/i;
const OTHER_REGION_INTENT_RE = /其他地区|其它地区|其他节点|其它节点|其他国家|其它国家|other ?regions?|other ?nodes?/i;
const ENTRY_INTENT_RE = /节点选择|手动切换|手动选择|自动选择|故障转移|负载均衡|漏网之鱼|兜底|默认|国外流量|国外网站|国外域名|國外域名|国外顶级域名|海外流量|海外网站|海外域名|全球代理|代理节点|代理模式|翻墙|科学上网|(?:^|[^a-z])(?:proxy|proxies|select|selector|auto|url[-_ ]?test|fallback|load[-_ ]?balance|final|match|default|global|manual|foreign|overseas|gfw|others?)(?:[^a-z]|$)/i;
const CONTENT_REJECT_RE = /category-ads|adservice|doubleclick|googlesyndication|adsystem|adblock|pagead/i;
const CONTENT_DIRECT_RE = /^GEOIP,(?:CN|LAN)\b|^GEOSITE,(?:CN|PRIVATE)\b|\.cn(?:,|$)|baidu\.com|taobao\.com|tmall\.com|jd\.com|alipay\.com|weixin\.qq|wechat|zhihu\.com|weibo\.com|douyin\.com/i;
const GENERIC_STOPWORDS = new Set([
  "节点", "分组", "策略", "策略组", "代理", "服务", "流量", "线路", "列表", "模式", "选择", "切换",
  "自动", "手动", "全球", "国际", "国外", "国内", "海外", "默认", "兜底", "其他", "其它", "专用",
  "proxy", "proxies", "select", "selector", "auto", "node", "nodes", "group", "groups",
  "service", "services", "global", "final", "match", "direct", "reject", "other"
]);

const REGION_MATCHERS = REGION_ORDER.map((code) => ({
  code,
  label: REGIONS[code].label,
  re: compileFilter(REGIONS[code].regex)
}));
const REGION_LABEL_SET = new Set(REGION_MATCHERS.map((item) => item.label));
const CATEGORY_BY_ID = new Map(IMPORT_GROUP_CATEGORIES.map((cat) => [cat.id, cat]));

function toSimplified(str) {
  let out = "";
  for (const ch of String(str == null ? "" : str)) {
    out += hasOwn(TRAD_TO_SIMP, ch) ? TRAD_TO_SIMP[ch] : ch;
  }
  return out;
}

function stripEmojiAndDecor(str) {
  return String(str == null ? "" : str)
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u24C2\uFE0E\uFE0F\u200D\u20E3]/gu, "")
    .trim();
}

function primaryGroupLabel(str) {
  const clean = stripEmojiAndDecor(str);
  if (!clean) return "";
  const stripped = clean
    .replace(/[（(][^（）()]*[）)]/g, " ")
    .replace(/[【\[][^【】\[\]]*[】\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || clean;
}

function canonicalizeGroupName(str) {
  return toSimplified(stripEmojiAndDecor(str))
    .toLowerCase()
    .replace(/[\s\-_./\\|、,+&·•:：()（）\[\]【】!！?？'"`~@#￥$%^&*=<>《》「」『』]+/g, "");
}

function stripGenericSuffixes(canonical) {
  let cur = String(canonical || "");
  if (!cur || PROTECTED_WHOLE_RE.test(cur)) return cur;
  while (cur.length >= 2) {
    if (PROTECTED_WHOLE_RE.test(cur)) break;
    const next = cur.replace(GENERIC_SUFFIX_RE, "");
    if (!next || next === cur || next.length < 2) break;
    cur = next;
  }
  return cur;
}

function splitCompoundParts(primary) {
  return String(primary == null ? "" : primary)
    .split(/[/|、,+&]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectCategories(text) {
  const simplified = toSimplified(text);
  if (!simplified) return [];
  const hits = [];
  let hasCnMedia = false;
  for (const cat of IMPORT_GROUP_CATEGORIES) {
    cat.nameTest.lastIndex = 0;
    if (cat.nameTest.test(simplified)) {
      if (cat.id === "cn_media") hasCnMedia = true;
      hits.push(cat.id);
    }
  }
  if (hasCnMedia) {
    return hits.filter((id) => id !== "streaming");
  }
  return hits;
}

function detectRegions(text) {
  const simplified = toSimplified(stripEmojiAndDecor(text));
  if (!simplified) return [];
  const codes = [];
  for (const item of REGION_MATCHERS) {
    item.re.lastIndex = 0;
    if (item.re.test(simplified)) codes.push(item.code);
  }
  return codes;
}

function termContainedIn(term, haystackRaw, haystackCanon) {
  if (!term || term.length < 2) return false;
  if (/^[a-z0-9]+$/i.test(term)) {
    const re = new RegExp("(?:^|[^a-z0-9])" + escapeRegExp(term) + "(?:[^a-z0-9]|$)", "i");
    return re.test(haystackRaw);
  }
  return haystackCanon.indexOf(term) >= 0;
}

function meaningfulTerms(primary) {
  const simp = toSimplified(primary).toLowerCase();
  const parts = simp.split(/[\s/|、,+&:：()（）\[\]【】_-]+/);
  const terms = [];
  const pushTerm = (raw) => {
    const cleaned = stripGenericSuffixes(String(raw || "").replace(/[^\p{L}\p{N}]/gu, ""));
    if (cleaned.length < 2 || GENERIC_STOPWORDS.has(cleaned)) return;
    if (detectRegions(cleaned).length === 1 && cleaned.length <= 4) return;
    terms.push(cleaned);
  };
  const whole = canonicalizeGroupName(primary);
  pushTerm(whole);
  for (const p of parts) pushTerm(p);
  return dedupe(terms);
}

function classifyLegalTargets(legalTargets) {
  const normalizedList = legalTargetsWith(legalTargets);
  const legalSet = new Set(normalizedList);
  const entryTarget = legalSet.has(ENTRY_GROUP_LABEL) ? ENTRY_GROUP_LABEL : (normalizedList[0] || ENTRY_GROUP_LABEL);
  const builtinSet = new Set(BUILTIN_POLICIES);
  const customCandidates = [];
  const regionCandidates = [];

  for (const name of normalizedList) {
    if (builtinSet.has(name) || name === ENTRY_GROUP_LABEL || name === OTHER_GROUP_LABEL || name === INFO_GROUP_LABEL) {
      continue;
    }
    if (REGION_LABEL_SET.has(name)) {
      const regItem = REGION_MATCHERS.find((m) => m.label === name);
      regionCandidates.push({
        target: name,
        code: regItem ? regItem.code : "",
        canon: canonicalizeGroupName(name)
      });
      continue;
    }
    const clean = stripEmojiAndDecor(name);
    const primary = primaryGroupLabel(name);
    const fullCanon = canonicalizeGroupName(clean);
    const primaryCanon = canonicalizeGroupName(primary);
    const coreCanon = stripGenericSuffixes(primaryCanon);
    const partCanons = splitCompoundParts(primary)
      .map((p) => {
        const pf = canonicalizeGroupName(p);
        return { full: pf, core: stripGenericSuffixes(pf) };
      })
      .filter((p) => p.full.length >= 2);
    customCandidates.push({
      target: name,
      primary,
      fullCanon,
      primaryCanon,
      coreCanon,
      partCanons,
      categories: detectCategories(primary),
      terms: meaningfulTerms(primary),
      simpLower: toSimplified(primary).toLowerCase()
    });
  }

  return { normalizedList, legalSet, entryTarget, customCandidates, regionCandidates };
}

function inferByContent(sampleRules, ctx) {
  if (!Array.isArray(sampleRules) || sampleRules.length === 0) return null;
  const maxScan = Math.min(sampleRules.length, 60);
  const hasReject = ctx.legalSet.has("REJECT");
  const hasDirect = ctx.legalSet.has("DIRECT");
  const buckets = new Map();
  let matchedSamples = 0;

  const findCustomForCategory = (catId) => {
    for (const c of ctx.customCandidates) {
      if (c.categories.indexOf(catId) >= 0) return c.target;
    }
    const cat = CATEGORY_BY_ID.get(catId);
    if (cat && cat.parent) {
      for (const c of ctx.customCandidates) {
        if (c.categories.indexOf(cat.parent) >= 0) return c.target;
      }
    }
    return "";
  };

  const addBucket = (key, target, detail, priority) => {
    const prev = buckets.get(key);
    if (prev) prev.count += 1;
    else buckets.set(key, { key, target, detail, priority, count: 1 });
  };

  for (let i = 0; i < maxScan; i++) {
    const rule = String(sampleRules[i] == null ? "" : sampleRules[i]).trim();
    if (!rule) continue;
    const segments = splitRuleSegments(rule);
    if (segments.length < 2) continue;
    const type = segments[0].trim().toUpperCase();
    if (type === "MATCH" || type === "FINAL") continue;
    const targetIdx = rewriteTargetIndex(segments);
    const contentPart = targetIdx >= 2
      ? segments.slice(1, targetIdx).join(",").trim()
      : segments.slice(1).join(",").trim();
    if (!contentPart) continue;
    const probe = type + "," + contentPart;

    let sampleMatched = false;
    const addedKeys = new Set();

    for (const cat of IMPORT_GROUP_CATEGORIES) {
      if (!cat.contentTest) continue;
      cat.contentTest.lastIndex = 0;
      if (cat.contentTest.test(probe)) {
        sampleMatched = true;
        const customTarget = findCustomForCategory(cat.id);
        if (customTarget) {
          const bKey = "custom:" + customTarget;
          if (!addedKeys.has(bKey)) {
            addedKeys.add(bKey);
            addBucket(bKey, customTarget, "内容推断 · " + cat.label, 2);
          }
        } else if (cat.id === "cn_media" && hasDirect) {
          if (!addedKeys.has("builtin:DIRECT")) {
            addedKeys.add("builtin:DIRECT");
            addBucket("builtin:DIRECT", "DIRECT", "内容推断 · 国内媒体直连", 1);
          }
        }
      }
    }

    CONTENT_REJECT_RE.lastIndex = 0;
    if (CONTENT_REJECT_RE.test(probe)) {
      sampleMatched = true;
      if (hasReject && !addedKeys.has("builtin:REJECT")) {
        addedKeys.add("builtin:REJECT");
        addBucket("builtin:REJECT", "REJECT", "内容推断 · 拦截", 1);
      }
    }

    CONTENT_DIRECT_RE.lastIndex = 0;
    if (CONTENT_DIRECT_RE.test(probe)) {
      sampleMatched = true;
      if (hasDirect && !addedKeys.has("builtin:DIRECT")) {
        addedKeys.add("builtin:DIRECT");
        addBucket("builtin:DIRECT", "DIRECT", "内容推断 · 直连", 1);
      }
    }

    if (sampleMatched) matchedSamples += 1;
  }

  if (matchedSamples === 0 || buckets.size === 0) return null;
  const sorted = Array.from(buckets.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.priority - a.priority;
  });
  const best = sorted[0];
  const second = sorted[1];
  if (matchedSamples <= 2) {
    if (best.count < 1) return null;
    if (matchedSamples === 2 && second && second.count === best.count) return null;
  } else if (best.count < 2 || best.count / matchedSamples < 0.6) {
    return null;
  }

  return {
    target: best.target,
    reason: "content",
    detail: best.detail,
    confidence: "medium"
  };
}

export function suggestImportedTarget(rawTarget, legalTargets, options) {
  const ctx = options && options._ctx ? options._ctx : classifyLegalTargets(legalTargets);
  const target = String(rawTarget == null ? "" : rawTarget).trim();
  const sampleRules = options && Array.isArray(options.sampleRules) ? options.sampleRules : null;

  if (!target) {
    return { target: ctx.entryTarget, reason: "fallback", detail: "默认兜底", confidence: "low" };
  }

  // Tier 1: 精确同名 / 内置策略大小写精确匹配
  if (ctx.legalSet.has(target)) {
    return { target, reason: "exact", detail: "精确同名", confidence: "high" };
  }
  const upper = target.toUpperCase();
  if (upper === "DIRECT" && ctx.legalSet.has("DIRECT")) {
    return { target: "DIRECT", reason: "exact", detail: "精确同名", confidence: "high" };
  }
  if (upper === "REJECT" && ctx.legalSet.has("REJECT")) {
    return { target: "REJECT", reason: "exact", detail: "精确同名", confidence: "high" };
  }
  if (upper === "REJECT-DROP") {
    if (ctx.legalSet.has("REJECT-DROP")) {
      return { target: "REJECT-DROP", reason: "exact", detail: "精确同名", confidence: "high" };
    }
    if (ctx.legalSet.has("REJECT")) {
      return { target: "REJECT", reason: "builtin", detail: "内置 · 拦截", confidence: "high" };
    }
  }
  if (upper === "PASS") {
    if (ctx.legalSet.has("PASS")) {
      return { target: "PASS", reason: "exact", detail: "精确同名", confidence: "high" };
    }
    if (ctx.legalSet.has("DIRECT")) {
      return { target: "DIRECT", reason: "builtin", detail: "内置 · 直连", confidence: "high" };
    }
  }

  // Tier 2: 去图标 / 繁简 / 去后缀 / 复合分段同名
  const cleanRaw = stripEmojiAndDecor(target);
  const rawPrimary = primaryGroupLabel(target);
  const rawFullCanon = canonicalizeGroupName(cleanRaw);
  const rawPrimaryCanon = canonicalizeGroupName(rawPrimary);
  const rawCoreCanon = stripGenericSuffixes(rawPrimaryCanon);

  if (rawFullCanon || rawPrimaryCanon) {
    for (const c of ctx.customCandidates) {
      if ((rawFullCanon && c.fullCanon === rawFullCanon) || (rawPrimaryCanon && c.primaryCanon === rawPrimaryCanon)) {
        return { target: c.target, reason: "normalized", detail: "去缀 / 复合组名精确匹配", confidence: "high" };
      }
    }
    for (const c of ctx.customCandidates) {
      if (
        c.coreCanon.length >= 2 &&
        (c.coreCanon === rawCoreCanon || c.coreCanon === rawPrimaryCanon || (rawCoreCanon.length >= 2 && c.primaryCanon === rawCoreCanon))
      ) {
        return { target: c.target, reason: "normalized", detail: "去缀 / 复合组名精确匹配", confidence: "high" };
      }
    }
    for (const c of ctx.customCandidates) {
      for (const part of c.partCanons) {
        if (
          part.full === rawFullCanon ||
          part.full === rawPrimaryCanon ||
          (rawCoreCanon.length >= 2 && (part.full === rawCoreCanon || part.core === rawCoreCanon))
        ) {
          return { target: c.target, reason: "normalized", detail: "去缀 / 复合组名精确匹配", confidence: "high" };
        }
      }
    }

    for (const r of ctx.regionCandidates) {
      if (r.canon && (r.canon === rawFullCanon || r.canon === rawPrimaryCanon || r.canon === rawCoreCanon)) {
        return { target: r.target, reason: "normalized", detail: "地区 · " + r.target, confidence: "high" };
      }
    }

    const entryCanon = canonicalizeGroupName(ctx.entryTarget);
    if (entryCanon && (entryCanon === rawFullCanon || entryCanon === rawPrimaryCanon || entryCanon === rawCoreCanon)) {
      return { target: ctx.entryTarget, reason: "normalized", detail: "主入口组同名", confidence: "high" };
    }

    if (ctx.legalSet.has(OTHER_GROUP_LABEL)) {
      const otherCanon = canonicalizeGroupName(OTHER_GROUP_LABEL);
      if (otherCanon === rawFullCanon || otherCanon === rawPrimaryCanon || otherCanon === rawCoreCanon) {
        return { target: OTHER_GROUP_LABEL, reason: "normalized", detail: "地区 · 其他地区", confidence: "high" };
      }
    }
  }

  // Tier 3: 显式拦截 / 显式直连意图
  const simplifiedRaw = toSimplified(cleanRaw || target);
  const rawCats = detectCategories(cleanRaw || target);

  ALIAS_TARGETS[0].test.lastIndex = 0;
  if (ALIAS_TARGETS[0].test.test(simplifiedRaw)) {
    if (/drop/i.test(simplifiedRaw) && ctx.legalSet.has("REJECT-DROP")) {
      return { target: "REJECT-DROP", reason: "builtin", detail: "内置 · 静默丢弃", confidence: "high" };
    }
    if (ctx.legalSet.has("REJECT")) {
      return { target: "REJECT", reason: "builtin", detail: "内置 · 拦截", confidence: "high" };
    }
  }

  const hasCustomCnMedia = rawCats.indexOf("cn_media") >= 0 &&
    ctx.customCandidates.some((c) => c.categories.indexOf("cn_media") >= 0);
  if (!hasCustomCnMedia) {
    ALIAS_TARGETS[1].test.lastIndex = 0;
    if (ALIAS_TARGETS[1].test.test(simplifiedRaw) && ctx.legalSet.has("DIRECT")) {
      return { target: "DIRECT", reason: "builtin", detail: "内置 · 直连", confidence: "high" };
    }
  }

  // Tier 4: 自定义分组语义分类（精确分类 100 > 子向父归并 85）与词项包含匹配
  if (ctx.customCandidates.length > 0) {
    const isExplicitEntry = rawCats.length === 0 && ENTRY_INTENT_RE.test(simplifiedRaw);
    if (!isExplicitEntry) {
      if (rawCats.length > 0) {
        let bestCandidate = null;
        let bestScore = 0;
        let bestCatLabel = "";
        for (const c of ctx.customCandidates) {
          for (const rawCatId of rawCats) {
            const cat = CATEGORY_BY_ID.get(rawCatId);
            if (c.categories.indexOf(rawCatId) >= 0) {
              // 细分子类（如 YouTube / GitHub / Steam）比宽泛父类（流媒体 / 开发 / 游戏）更精确
              const exactScore = cat && cat.parent ? 110 : 100;
              if (exactScore > bestScore) {
                bestScore = exactScore;
                bestCandidate = c;
                bestCatLabel = cat ? cat.label : rawCatId;
              }
            } else if (cat && cat.parent && c.categories.indexOf(cat.parent) >= 0) {
              if (85 > bestScore) {
                bestScore = 85;
                bestCandidate = c;
                const parentCat = CATEGORY_BY_ID.get(cat.parent);
                bestCatLabel = parentCat ? parentCat.label : cat.label;
              }
            }
          }
        }
        if (bestCandidate && bestScore > 0) {
          return {
            target: bestCandidate.target,
            reason: "custom",
            detail: "语义归类 · " + bestCatLabel,
            confidence: "high"
          };
        }
      }

      const rawSimpLower = toSimplified(rawPrimary || cleanRaw).toLowerCase();
      const rawTerms = meaningfulTerms(rawPrimary || cleanRaw);
      for (const c of ctx.customCandidates) {
        for (const ct of c.terms) {
          if (termContainedIn(ct, rawSimpLower, rawPrimaryCanon)) {
            return { target: c.target, reason: "custom", detail: "名称包含匹配", confidence: "medium" };
          }
        }
        for (const rt of rawTerms) {
          if (termContainedIn(rt, c.simpLower, c.primaryCanon)) {
            return { target: c.target, reason: "custom", detail: "名称包含匹配", confidence: "medium" };
          }
        }
      }
    }
  }

  // Tier 5: 地区组匹配（单地区命中优先映射启用地区，未启用则归入其他地区）
  if (OTHER_REGION_INTENT_RE.test(simplifiedRaw) && ctx.legalSet.has(OTHER_GROUP_LABEL)) {
    return { target: OTHER_GROUP_LABEL, reason: "region", detail: "地区 · 其他地区", confidence: "high" };
  }
  const hitRegions = detectRegions(cleanRaw || target);
  if (hitRegions.length === 1) {
    const regCode = hitRegions[0];
    const regLabel = REGIONS[regCode].label;
    if (ctx.legalSet.has(regLabel)) {
      return { target: regLabel, reason: "region", detail: "地区 · " + regLabel, confidence: "high" };
    }
    if (ctx.legalSet.has(OTHER_GROUP_LABEL)) {
      return { target: OTHER_GROUP_LABEL, reason: "region", detail: "归入其他地区 · " + regLabel, confidence: "medium" };
    }
  }

  // Tier 6: 内置国内媒体直连 与 主代理 / 兜底组别名
  if (rawCats.indexOf("cn_media") >= 0 && ctx.legalSet.has("DIRECT")) {
    return { target: "DIRECT", reason: "builtin", detail: "内置 · 国内媒体直连", confidence: "medium" };
  }
  ENTRY_INTENT_RE.lastIndex = 0;
  if (ENTRY_INTENT_RE.test(simplifiedRaw)) {
    return { target: ctx.entryTarget, reason: "builtin", detail: "主代理 / 兜底组", confidence: "high" };
  }

  // Tier 7: 规则内容推断
  const inferred = inferByContent(sampleRules, ctx);
  if (inferred) return inferred;

  // Tier 8: 兜底
  return { target: ctx.entryTarget, reason: "fallback", detail: "默认兜底", confidence: "low" };
}

function collectSampleRulesByTarget(rawRules, limitPerTarget) {
  const byTarget = new Map();
  if (!Array.isArray(rawRules)) return byTarget;
  const cap = limitPerTarget || 60;
  for (const raw of rawRules) {
    const rule = String(raw == null ? "" : raw).trim();
    if (!rule) continue;
    const t = extractRuleTarget(rule);
    if (!t) continue;
    let list = byTarget.get(t);
    if (!list) {
      list = [];
      byTarget.set(t, list);
    }
    if (list.length < cap) list.push(rule);
  }
  return byTarget;
}

export function suggestImportedTargetMap(parsed, legalTargets) {
  const ctx = classifyLegalTargets(legalTargets);
  const source = parsed && typeof parsed === "object" ? parsed : {};
  const rawRules = Array.isArray(source.rules) ? source.rules : [];
  const rawTargets = Array.isArray(source.targets) ? source.targets : [];
  const samplesByTarget = collectSampleRulesByTarget(rawRules, 60);

  const targets = rawTargets.slice();
  if (targets.length === 0) {
    samplesByTarget.forEach((_, t) => targets.push(t));
  }

  const out = {};
  for (const t of targets) {
    out[t] = suggestImportedTarget(t, legalTargets, {
      sampleRules: samplesByTarget.get(t),
      _ctx: ctx
    });
  }
  return out;
}

function buildTargetLookup(mapping) {
  const lookup = new Map();
  if (!mapping) return lookup;
  if (mapping instanceof Map) {
    mapping.forEach((value, key) => lookup.set(String(key), String(value)));
    return lookup;
  }
  if (Array.isArray(mapping)) {
    for (const item of mapping) {
      if (Array.isArray(item) && item.length >= 2) lookup.set(String(item[0]), String(item[1]));
      else if (item && typeof item === "object" && hasOwn(item, "from")) {
        lookup.set(String(item.from), String(item.to == null ? "" : item.to));
      }
    }
    return lookup;
  }
  if (typeof mapping === "object") {
    for (const key of Object.keys(mapping)) {
      const value = mapping[key];
      if (value == null) continue;
      lookup.set(String(key), String(value));
    }
  }
  return lookup;
}

// v0.7：LEGAL_TARGETS 可扩展为「内建 3 个目标 + 自定义组名」（options.extraTargets）
function legalTargetsWith(extraTargets) {
  if (!Array.isArray(extraTargets)) return LEGAL_TARGETS.slice();
  const extra = [];
  for (const item of extraTargets) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (name) extra.push(name);
  }
  return LEGAL_TARGETS.concat(dedupe(extra));
}

function mapTargetValue(oldTarget, lookup, warnings, ctx, suggestionCache, samplesByTarget) {
  const target = String(oldTarget == null ? "" : oldTarget).trim();
  if (!target) return ctx.entryTarget;

  if (lookup.has(target)) {
    const mapped = String(lookup.get(target)).trim();
    if (ctx.legalSet.has(mapped)) return mapped;
    warnings.push('目标 "' + target + '" 的映射值 "' + mapped + '" 非法，已改用自动匹配');
  }

  let suggestion = suggestionCache.get(target);
  if (!suggestion) {
    suggestion = suggestImportedTarget(target, ctx.normalizedList, {
      sampleRules: samplesByTarget.get(target),
      _ctx: ctx
    });
    suggestionCache.set(target, suggestion);
  }
  if (suggestion.reason === "fallback" && target !== suggestion.target) {
    warnings.push('目标 "' + target + '" 已兜底映射到 ' + suggestion.target);
  }
  return suggestion.target;
}

function findProviderKeyIndex(lines) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "" || line.trim()[0] === "#") continue;
    if (/^\s*[^\s:#][^:]*:/.test(line)) return i;
  }
  return -1;
}

function pathExtensionOf(line) {
  const content = stripInlineComment(String(line).trim());
  const colon = content.indexOf(":");
  if (colon < 0) return "yaml";
  const value = unquoteYaml(content.slice(colon + 1));
  const m = /\.([A-Za-z0-9]+)$/.exec(value);
  return m ? m[1].toLowerCase() : "yaml";
}

function splitFlowTopItems(str) {
  const parts = [];
  let cur = "";
  let quote = null;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === "\\" && i + 1 < str.length) { cur += str[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "{" || ch === "[") depth++;
    else if ((ch === "}" || ch === "]") && depth > 0) depth--;
    else if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") parts.push(cur);
  return parts;
}

function parseFlowObjectValue(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (s.startsWith("{") && s.endsWith("}")) {
    const obj = {};
    const inner = s.slice(1, -1).trim();
    if (!inner) return obj;
    for (const pair of splitFlowTopItems(inner)) {
      const idx = findHeaderColonIndex(pair);
      if (idx < 0) continue;
      const k = unquoteYaml(pair.slice(0, idx).trim()).trim();
      if (k) obj[k] = parseFlowObjectValue(pair.slice(idx + 1));
    }
    return obj;
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowTopItems(inner).map((item) => parseFlowObjectValue(item));
  }
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return unquoteYaml(s);
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  return s;
}

// 单个导入规则集渲染成可直接挂在 rule-providers: 下的片段
function renderMappedProviderBlock(provider) {
  const name = provider.name;
  const lines = Array.isArray(provider.lines) ? provider.lines : [];
  const keyIdx = findProviderKeyIndex(lines);
  let props = (keyIdx < 0 ? lines : lines.slice(keyIdx + 1)).filter((line) => {
    const t = line.trim();
    return t !== "" && t[0] !== "#";
  });

  // 兼容单行流式定义：apple: { type: http, behavior: domain, url: ... }
  if (props.length === 0 && keyIdx >= 0) {
    const headerContent = stripInlineComment(lines[keyIdx].trim());
    const colon = findHeaderColonIndex(headerContent);
    const rest = colon >= 0 ? headerContent.slice(colon + 1).trim() : "";
    if (rest.startsWith("{") && rest.endsWith("}")) {
      const parsedObj = parseFlowObjectValue(rest);
      if (parsedObj && typeof parsedObj === "object" && !Array.isArray(parsedObj)) {
        const rendered = renderJsonRuleProviderLines(name, parsedObj, "  ").slice(1);
        props = rendered;
      }
    }
  }

  let minIndent = Infinity;
  for (const line of props) {
    const indent = indentOf(line);
    if (indent < minIndent) minIndent = indent;
  }
  if (!Number.isFinite(minIndent)) minIndent = 4;
  const delta = 4 - minIndent;

  const out = ["  " + safeYamlKey(name) + ":"];
  let hasPath = false;
  for (const line of props) {
    let indent = indentOf(line) + delta;
    if (indent < 4) indent = 4;
    let content = line.trim();
    if (/^path\s*:/.test(content)) {
      if (!hasPath) {
        hasPath = true;
        content = "path: ./ruleset/" + name + "." + pathExtensionOf(content);
      }
    }
    out.push(" ".repeat(indent) + content);
  }
  if (!hasPath) out.push("    path: ./ruleset/" + name + ".yaml");
  return out.join("\n");
}

function resolveExistingRuleProvider(ref, existingSet) {
  if (!ref || existingSet.size === 0) return "";
  if (existingSet.has(ref)) return ref;
  const san = String(ref)
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (san && existingSet.has(san)) return san;
  if (san && existingSet.has("rs_" + san)) return "rs_" + san;
  if (existingSet.has("imp_" + ref)) return "imp_" + ref;
  if (san && existingSet.has("imp_" + san)) return "imp_" + san;
  return "";
}

export function mapImportedRules(parsed, mapping, options) {
  const warnings = [];
  const opts = options && typeof options === "object" && !Array.isArray(options) ? options : {};
  const source = parsed && typeof parsed === "object" ? parsed : {};
  if (Array.isArray(source.warnings)) {
    for (const warning of source.warnings) warnings.push(String(warning));
  }
  const lookup = buildTargetLookup(mapping);
  const ctx = classifyLegalTargets(opts.extraTargets);
  const existingSet = new Set();
  if (Array.isArray(opts.existingRuleProviders)) {
    for (const item of opts.existingRuleProviders) {
      const nm = String(item == null ? "" : item).trim();
      if (nm) existingSet.add(nm);
    }
  }
  const keepMissingRuleSets = opts.keepMissingRuleSets === true;
  const rawRules = Array.isArray(source.rules) ? source.rules : [];
  const rawProviders = Array.isArray(source.ruleProviders) ? source.ruleProviders : [];
  const samplesByTarget = collectSampleRulesByTarget(rawRules, 60);
  const suggestionCache = new Map();

  // 1) 规则集重命名（imp_ 前缀 + 重名加序号）
  const nameMap = new Map();
  const usedNames = new Set();
  const providers = [];
  for (const raw of rawProviders) {
    const rawName = raw && raw.name != null ? String(raw.name).trim() : "";
    if (!rawName) {
      warnings.push("规则集缺少 name，已跳过");
      continue;
    }
    if (nameMap.has(rawName)) {
      warnings.push('规则集名 "' + rawName + '" 重复，仅保留首个');
      continue;
    }
    const safeBase = rawName
      .replace(/[^A-Za-z0-9_.-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "ruleset";
    let newName = "imp_" + safeBase;
    if (usedNames.has(newName)) {
      let n = 2;
      while (usedNames.has("imp_" + safeBase + "_" + n)) n++;
      const candidate = "imp_" + safeBase + "_" + n;
      warnings.push('规则集名 "' + newName + '" 已存在，改用 "' + candidate + '"');
      newName = candidate;
    }
    usedNames.add(newName);
    nameMap.set(rawName, newName);
    providers.push({ name: newName, lines: Array.isArray(raw.lines) ? raw.lines.slice() : [] });
  }

  // 2) 规则重写：RULE-SET 改名/复用工程规则集、目标映射、未定义规则集处理
  const rules = [];
  const missingRuleProviders = [];
  for (const raw of rawRules) {
    const rule = String(raw == null ? "" : raw).trim();
    if (!rule) continue;
    const segments = splitRuleSegments(rule);
    const type = segments.length > 0 ? segments[0].trim().toUpperCase() : "";

    if (type === "MATCH" || type === "FINAL") {
      warnings.push("已移除导入的 " + type + " 规则（由生成器统一追加）: " + rule);
      continue;
    }
    if (segments.length < 2) {
      warnings.push("无法解析的规则，已丢弃: " + rule);
      continue;
    }

    const mapped = segments.map((segment) => segment.trim());

    const targetIdx = rewriteTargetIndex(segments);
    if (type === "RULE-SET") {
      const ref = mapped[1];
      if (nameMap.has(ref)) {
        mapped[1] = nameMap.get(ref);
      } else {
        const matchedExisting = resolveExistingRuleProvider(ref, existingSet);
        if (matchedExisting) {
          mapped[1] = matchedExisting;
        } else {
          missingRuleProviders.push(ref);
          if (keepMissingRuleSets) {
            warnings.push('RULE-SET 引用的规则集 "' + ref + '" 尚未定义（已保留，请随后补充该规则集）');
          } else {
            warnings.push('RULE-SET 引用不存在的规则集 "' + ref + '"，已丢弃: ' + rule);
            continue;
          }
        }
      }
    } else if ((type === "AND" || type === "OR" || type === "NOT") && targetIdx >= 2) {
      let dropLogicRule = false;
      const expr = mapped.slice(1, targetIdx).join(",");
      const rewrittenExpr = rewriteNestedRuleSets(expr, (ref) => {
        if (nameMap.has(ref)) return nameMap.get(ref);
        const matchedExisting = resolveExistingRuleProvider(ref, existingSet);
        if (matchedExisting) return matchedExisting;
        missingRuleProviders.push(ref);
        if (keepMissingRuleSets) {
          warnings.push('RULE-SET 引用的规则集 "' + ref + '" 尚未定义（已保留，请随后补充该规则集）');
        } else {
          warnings.push('RULE-SET 引用不存在的规则集 "' + ref + '"，已丢弃: ' + rule);
          dropLogicRule = true;
        }
        return ref;
      });
      if (dropLogicRule) continue;
      mapped.splice(1, targetIdx - 1, rewrittenExpr);
    }

    const finalTargetIdx = rewriteTargetIndex(mapped);
    if (finalTargetIdx >= 0) mapped[finalTargetIdx] = mapTargetValue(mapped[finalTargetIdx], lookup, warnings, ctx, suggestionCache, samplesByTarget);

    rules.push(mapped.join(","));
  }

  // 3) 规则集片段（可直接挂到 rule-providers: 下）
  const fragment = providers.length > 0 ? providers.map(renderMappedProviderBlock).join("\n") : "";

  return {
    rules,
    ruleProviders: fragment,
    missingRuleProviders: dedupe(missingRuleProviders),
    warnings: dedupe(warnings)
  };
}

// ============================================================
// §8 parseBatchRuleProviders：批量规则集文本解析（INI / YAML / URL）
// ============================================================

const CLASSIC_LIST_REPO_RE = /dustinwin\/(?:domain-list-custom|geoip)(?:\/|@)|\/acl4ssr(?:\/|@)|\/ios_rule_script(?:\/|@)/i;
const IPCIDR_URL_HINT_RE = /(?:^|[-_/])(?:geoip|ipcidr|cnip|privateip|telegramip|netflixip|mediaip|ip)(?:$|[-_/.])/i;

function deriveRawNameFromUrl(url) {
  const clean = String(url == null ? "" : url).replace(/[?#].*$/, "");
  const last = clean.split("/").pop() || "";
  return last.replace(/\.(?:mrs|ya?ml|list|txt)$/i, "");
}

function sanitizeRuleProviderName(raw, usedNames) {
  const notes = [];
  let name = String(raw == null ? "" : raw)
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!name) name = "ruleset";

  if (/^imp_/i.test(name)) {
    const stripped = name.replace(/^imp_+/i, "");
    name = stripped ? "rs_" + stripped : "rs_ruleset";
    notes.push("已避让保留前缀 imp_");
  }

  if (BUILTIN_RULE_PROVIDER_IDS.indexOf(name) >= 0) {
    name = "rs_" + name;
    notes.push("与内置规则集重名，已自动重命名");
  }

  if (usedNames.has(name)) {
    const base = name;
    let n = 2;
    while (usedNames.has(base + "_" + n)) n++;
    name = base + "_" + n;
    notes.push("名称重复，已自动加序号");
  }
  usedNames.add(name);
  return { name, notes };
}

function inferFormatAndBehavior(url, prefix) {
  const cleanUrl = String(url == null ? "" : url).replace(/[?#].*$/, "");
  const pref = String(prefix == null ? "" : prefix).trim().toLowerCase();
  let format = "text";
  if (/\.mrs$/i.test(cleanUrl)) format = "mrs";
  else if (/\.ya?ml$/i.test(cleanUrl)) format = "yaml";

  let behavior = "classical";
  let autoNote = "";
  const fileName = cleanUrl.split("/").pop() || "";
  const baseName = fileName.replace(/\.[^.]+$/, "").toLowerCase();

  if (format === "mrs") {
    if (pref === "clash-ipcidr" || IPCIDR_URL_HINT_RE.test(cleanUrl)) {
      behavior = "ipcidr";
    } else {
      behavior = "domain";
    }
  } else if (pref === "clash-classic" || pref === "surge" || pref === "quanx") {
    behavior = "classical";
  } else if (pref === "clash-domain" || pref === "clash-ipcidr") {
    if (format === "text" && CLASSIC_LIST_REPO_RE.test(url)) {
      behavior = "classical";
      autoNote = "已自动设为 classical 兼容 .list 规则行";
    } else {
      behavior = pref === "clash-ipcidr" ? "ipcidr" : "domain";
    }
  } else if (format === "text") {
    if (/\/mihomo-ruleset\//i.test(url) && baseName !== "applications") {
      if (/(?:^|[-_])ip$/i.test(baseName) || IPCIDR_URL_HINT_RE.test(baseName)) {
        behavior = "ipcidr";
      } else {
        behavior = "domain";
      }
    } else {
      behavior = "classical";
    }
  } else if (format === "yaml") {
    if (/ipcidr|geoip/i.test(cleanUrl)) behavior = "ipcidr";
    else if (/domain|geosite/i.test(cleanUrl)) behavior = "domain";
    else behavior = "classical";
  }

  return { format, behavior, autoNote };
}

function parseFlowYamlProps(inner) {
  const props = {};
  const parts = splitRuleSegments(inner);
  for (const part of parts) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const k = part.slice(0, colon).trim().toLowerCase();
    const v = unquoteYaml(part.slice(colon + 1));
    if (k) props[k] = v;
  }
  return props;
}

export function parseBatchRuleProviders(text, options) {
  const opts = options && typeof options === "object" && !Array.isArray(options) ? options : {};
  const defaultInterval = Number.isInteger(opts.defaultInterval) && opts.defaultInterval > 0
    ? opts.defaultInterval
    : RULE_PROVIDER_INTERVAL;

  const usedNames = new Set(BUILTIN_RULE_PROVIDER_IDS);
  if (Array.isArray(opts.existingNames)) {
    for (const nm of opts.existingNames) {
      const trimmed = String(nm == null ? "" : nm).trim();
      if (trimmed) usedNames.add(trimmed);
    }
  }

  const seenUrlMap = new Map();
  if (opts.existingUrls && typeof opts.existingUrls === "object") {
    for (const k of Object.keys(opts.existingUrls)) {
      const u = String(k || "").trim();
      const targetName = String(opts.existingUrls[k] || "").trim();
      if (u && targetName) seenUrlMap.set(u, targetName);
    }
  }

  const lines = splitLines(String(text == null ? "" : text));
  const providers = [];
  const inlineRules = [];
  const warnings = [];
  const sourceTypesUsed = new Set();
  let ignoredCount = 0;
  let ignoredFinalCount = 0;

  const pushProvider = ({ rawName, url, behaviorOverride, formatOverride, intervalOverride, prefix, rawTarget, sourceType }) => {
    const cleanUrl = String(url == null ? "" : url).trim();
    if (!/^https?:\/\/\S+$/i.test(cleanUrl)) return false;

    const inferred = inferFormatAndBehavior(cleanUrl, prefix);
    const format = RULE_SET_FORMATS.indexOf(formatOverride) >= 0 ? formatOverride : inferred.format;
    let behavior = RULE_SET_BEHAVIORS.indexOf(behaviorOverride) >= 0 ? behaviorOverride : inferred.behavior;
    if (format === "mrs" && behavior === "classical") behavior = "domain";

    const parsedInterval = Number(intervalOverride);
    const interval = Number.isFinite(parsedInterval) && Number.isInteger(parsedInterval) && parsedInterval > 0
      ? parsedInterval
      : defaultInterval;

    const dupExisting = seenUrlMap.get(cleanUrl) || "";
    const duplicateUrl = Boolean(dupExisting);

    const { name, notes } = sanitizeRuleProviderName(rawName || deriveRawNameFromUrl(cleanUrl), usedNames);
    if (!duplicateUrl) seenUrlMap.set(cleanUrl, name);
    if (inferred.autoNote && behavior === inferred.behavior && (!behaviorOverride || behaviorOverride === inferred.behavior)) {
      notes.push(inferred.autoNote);
    }
    if (duplicateUrl) {
      notes.unshift("URL 已存在于「" + dupExisting + "」");
    }

    sourceTypesUsed.add(sourceType);
    providers.push({
      name,
      url: cleanUrl,
      behavior,
      format,
      interval,
      rawTarget: rawTarget ? String(rawTarget).trim() : "",
      sourceType,
      duplicateUrl,
      existingName: dupExisting,
      note: notes.join("；")
    });
    return true;
  };

  let inYamlSection = false;
  let yamlBaseIndent = -1;
  let currentYaml = null;

  const flushYaml = () => {
    if (!currentYaml) return;
    const props = currentYaml.props;
    const rawUrl = String(props.url || "").trim();
    const rawType = String(props.type || "").trim().toLowerCase();
    if (rawUrl && (!rawType || rawType === "http")) {
      pushProvider({
        rawName: currentYaml.name,
        url: rawUrl,
        behaviorOverride: String(props.behavior || "").trim().toLowerCase(),
        formatOverride: String(props.format || "").trim().toLowerCase(),
        intervalOverride: props.interval,
        prefix: "",
        rawTarget: "",
        sourceType: "yaml"
      });
    } else if (rawType && rawType !== "http") {
      ignoredCount += 1;
      warnings.push('已跳过非 http 类型规则集 "' + currentYaml.name + '"');
    } else {
      ignoredCount += 1;
    }
    currentYaml = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^rule-providers\s*:\s*(?:#.*)?$/i.test(trimmed) && indentOf(line) === 0) {
      flushYaml();
      inYamlSection = true;
      yamlBaseIndent = -1;
      continue;
    }

    if (inYamlSection) {
      if (!trimmed || trimmed[0] === "#") continue;
      const ind = indentOf(line);
      if (ind === 0 && isTopLevelKeyLine(line)) {
        flushYaml();
        inYamlSection = false;
        yamlBaseIndent = -1;
        // 当前行属于后续顶层块，若恰好是 ruleset= 之类不会出现，直接跳过此顶层键
        if (!/^\s*ruleset\s*=/i.test(trimmed)) continue;
      } else {
        if (yamlBaseIndent < 0) yamlBaseIndent = ind;
        const flowMatch = /^([^\s:#][^:]*):\s*\{([^}]*)\}\s*(?:#.*)?$/.exec(trimmed);
        if (ind === yamlBaseIndent && flowMatch) {
          flushYaml();
          const name = unquoteYaml(flowMatch[1]);
          const props = parseFlowYamlProps(flowMatch[2]);
          currentYaml = { name, props };
          flushYaml();
          continue;
        }
        const keyMatch = /^([^\s:#][^:]*):\s*(?:#.*)?$/.exec(trimmed);
        if (ind === yamlBaseIndent && keyMatch) {
          flushYaml();
          currentYaml = { name: unquoteYaml(keyMatch[1]), props: {} };
          continue;
        }
        if (currentYaml && ind > yamlBaseIndent) {
          const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(stripInlineComment(trimmed));
          if (kv) {
            currentYaml.props[kv[1].toLowerCase()] = unquoteYaml(kv[2]);
          }
          continue;
        }
        // 不符合 YAML section，退出 YAML 模式后继续按普通行解析
        flushYaml();
        inYamlSection = false;
        yamlBaseIndent = -1;
      }
    }

    // 检查无 rule-providers: 包裹头的独立 YAML provider 块（单行流式或首行带子键 url/type/behavior）
    const inlineFlow = /^\s*([A-Za-z0-9_.-]+)\s*:\s*\{([^}]*\burl\s*:[^}]*)\}\s*(?:#.*)?$/i.exec(line);
    if (inlineFlow) {
      const props = parseFlowYamlProps(inlineFlow[2]);
      pushProvider({
        rawName: unquoteYaml(inlineFlow[1]),
        url: props.url,
        behaviorOverride: String(props.behavior || "").trim().toLowerCase(),
        formatOverride: String(props.format || "").trim().toLowerCase(),
        intervalOverride: props.interval,
        prefix: "",
        rawTarget: "",
        sourceType: "yaml"
      });
      continue;
    }

    const standaloneKey = /^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(?:#.*)?$/.exec(line);
    if (standaloneKey && !/^https?$/i.test(standaloneKey[2])) {
      // 向后看下一条非空非注释行是否缩进更深且形如 type:/behavior:/url:
      let nextIndentedKv = false;
      const baseInd = standaloneKey[1].length;
      for (let j = i + 1; j < lines.length; j++) {
        const nt = lines[j].trim();
        if (!nt || nt[0] === "#") continue;
        if (indentOf(lines[j]) > baseInd && /^(?:type|behavior|format|url|interval|path)\s*:/i.test(nt)) {
          nextIndentedKv = true;
        }
        break;
      }
      if (nextIndentedKv) {
        inYamlSection = true;
        yamlBaseIndent = baseInd;
        currentYaml = { name: unquoteYaml(standaloneKey[2]), props: {} };
        continue;
      }
    }

    if (!trimmed) continue;
    if (trimmed[0] === ";" || trimmed[0] === "#" || trimmed.startsWith("//")) continue;
    if (/^\[[^\]]+\]$/.test(trimmed)) continue;

    if (/^(?:custom_proxy_group|enable_rule_generator|overwrite_original_rules|skip-cert-verify|udp|tfo|scv|sort|expand|append_proxy_type)\s*=/i.test(trimmed)) {
      ignoredCount += 1;
      continue;
    }

    // 1) Subconverter ruleset=... 行
    const rulesetMatch = /^ruleset\s*=\s*(.+)$/i.exec(trimmed);
    if (rulesetMatch) {
      const segs = splitRuleSegments(rulesetMatch[1]).map((s) => s.trim());
      if (segs.length >= 2) {
        const rawTarget = segs[0];
        const second = segs[1];

        if (second.startsWith("[]")) {
          const inlineType = second.slice(2).trim().toUpperCase();
          if (inlineType === "FINAL" || inlineType === "MATCH") {
            ignoredCount += 1;
            ignoredFinalCount += 1;
            continue;
          }
          const restSegs = segs.slice(2);
          const hasNoResolve = restSegs.some((s) => s.toLowerCase() === "no-resolve");
          const content = restSegs.filter((s) => s.toLowerCase() !== "no-resolve").join(",").trim();
          if (inlineType && content) {
            const noResolve = hasNoResolve && NO_RESOLVE_TYPES.indexOf(inlineType) >= 0;
            const rawRule = inlineType + "," + content + "," + (rawTarget || "DIRECT") + (noResolve ? ",no-resolve" : "");
            inlineRules.push({
              raw: rawRule,
              type: inlineType,
              content,
              noResolve,
              rawTarget
            });
            sourceTypesUsed.add("subconverter");
          } else {
            ignoredCount += 1;
          }
          continue;
        }

        const urlMatch = /^(?:(clash-domain|clash-ipcidr|clash-classic|surge|quanx)\s*:\s*)?(https?:\/\/\S+)$/i.exec(second);
        if (urlMatch) {
          let intervalOverride = defaultInterval;
          if (segs[2] && /^\d+$/.test(segs[2])) intervalOverride = Number(segs[2]);
          pushProvider({
            rawName: deriveRawNameFromUrl(urlMatch[2]),
            url: urlMatch[2],
            behaviorOverride: "",
            formatOverride: "",
            intervalOverride,
            prefix: urlMatch[1] || "",
            rawTarget,
            sourceType: "subconverter"
          });
          continue;
        }
      }
      ignoredCount += 1;
      continue;
    }

    // 2) 逗号分隔: 名称,URL[,behavior][,format][,interval]
    if (!/^-\s/.test(trimmed) && !/^(?:DOMAIN|IP-CIDR|GEOIP|GEOSITE|RULE-SET)\b/i.test(trimmed)) {
      const commaParts = splitRuleSegments(trimmed).map((s) => s.trim());
      if (commaParts.length >= 2 && /^https?:\/\/\S+$/i.test(commaParts[1])) {
        let behaviorOverride = "";
        let formatOverride = "";
        let intervalOverride = defaultInterval;
        for (let k = 2; k < commaParts.length; k++) {
          const val = commaParts[k].toLowerCase();
          if (RULE_SET_BEHAVIORS.indexOf(val) >= 0) behaviorOverride = val;
          else if (RULE_SET_FORMATS.indexOf(val) >= 0) formatOverride = val;
          else if (/^\d+$/.test(val)) intervalOverride = Number(val);
        }
        pushProvider({
          rawName: commaParts[0],
          url: commaParts[1],
          behaviorOverride,
          formatOverride,
          intervalOverride,
          prefix: "",
          rawTarget: "",
          sourceType: "url"
        });
        continue;
      }

      // 3) 空格分隔: 名称 URL 或 纯 URL
      const spaceUrl = /^(?:(.+?)\s+)?(https?:\/\/\S+)(?:\s+(\d+))?\s*$/i.exec(trimmed);
      if (spaceUrl) {
        const candidateName = spaceUrl[1] && !/^[-*#;]$/.test(spaceUrl[1].trim()) ? spaceUrl[1].trim() : "";
        pushProvider({
          rawName: candidateName || deriveRawNameFromUrl(spaceUrl[2]),
          url: spaceUrl[2],
          behaviorOverride: "",
          formatOverride: "",
          intervalOverride: spaceUrl[3] ? Number(spaceUrl[3]) : defaultInterval,
          prefix: "",
          rawTarget: "",
          sourceType: "url"
        });
        continue;
      }
    }

    ignoredCount += 1;
  }

  flushYaml();

  if (ignoredFinalCount > 0) {
    warnings.push("已忽略 " + ignoredFinalCount + " 条 []FINAL / []MATCH 规则（由生成器统一维护末尾 MATCH）");
  }

  let detectedFormat = "empty";
  if (sourceTypesUsed.size > 1) detectedFormat = "mixed";
  else if (sourceTypesUsed.has("subconverter")) detectedFormat = "subconverter";
  else if (sourceTypesUsed.has("yaml")) detectedFormat = "yaml";
  else if (sourceTypesUsed.has("url")) detectedFormat = "url";

  return {
    providers,
    inlineRules,
    detectedFormat,
    ignoredCount,
    warnings: dedupe(warnings)
  };
}
