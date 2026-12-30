// ============================================================
// Mihomo Forge — 引擎模块 09：路由器 Nikki 配置逆向拉取与状态还原
// 纯函数、零外部依赖（Node / 浏览器共用）
// 支持自家产物无损往返（# mihomo-forge-nikki-meta）与外部手写 Nikki YAML 启发式解析
// ============================================================
import {
  REGIONS, REGION_ORDER, OTHER_GROUP_LABEL, ENTRY_GROUP_LABEL, INFO_GROUP_LABEL,
  DEFAULT_UA, DEFAULT_INTERVAL, TEST_URL, BASE_RULES, MATCH_RULE,
  BUILTIN_RULE_PROVIDER_IDS, RULE_PROVIDER_INTERVAL,
  CUSTOM_GROUP_TYPES, CUSTOM_GROUP_BUILTIN_PROXIES, CUSTOM_GROUP_INTERVAL, CUSTOM_GROUP_TOLERANCE,
  DEFAULT_NIKKI_DNS_PORT, DEFAULT_NIKKI_PROFILE_FILE,
  NIKKI_MEMBER_GROUP_PRESETS, NIKKI_MEMBER_RULE_PRESETS
} from "./01-constants.mjs";
import {
  dedupe, hasOwn, ruleItem, parseRuleLine, splitRuleSegments, rewriteTargetIndex,
  rewriteNestedRuleSets,
  splitLines, indentOf, isTopLevelKeyLine, stripInlineComment, unquoteYaml,
  findTopLevelBlock, isIpLiteral, isLoopbackDnsServer, extractDnsServerHost
} from "./02-helpers.mjs";
import { defaultProject, normalizeProject, normalizeNikkiConfig } from "./04-normalize.mjs";
import { parseClashYamlNodes } from "./07-nodes.mjs";

const REGION_LABEL_TO_CODE = {};
for (const code of REGION_ORDER) {
  REGION_LABEL_TO_CODE[REGIONS[code].label] = code;
}

const DEFAULT_RULE_SET = new Set(BASE_RULES.concat([MATCH_RULE]));
const BUILTIN_POLICY_TARGETS = new Set(["DIRECT", "REJECT", "REJECT-DROP", "PASS"]);

// ============================================================
// §1 轻量纯 JS YAML 解析器（兼容缩进块、流式对象/数组与 JSON）
// ============================================================

function sliceTopLevelSection(lines, key) {
  const idx = findTopLevelBlock(lines, key);
  if (idx < 0) return [];
  const out = [];
  for (let i = idx + 1; i < lines.length; i++) {
    if (isTopLevelKeyLine(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

function sliceTopLevelSectionWithHeader(lines, key) {
  const idx = findTopLevelBlock(lines, key);
  if (idx < 0) return "";
  const out = [lines[idx]];
  for (let i = idx + 1; i < lines.length; i++) {
    if (isTopLevelKeyLine(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join("\n").replace(/\s+$/, "");
}

function parseYamlPrimitive(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (s === "" || s === "~" || s === "null") return null;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return unquoteYaml(s);
  }
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  return s;
}

function splitTopFlow(str, sep) {
  const parts = [];
  let cur = "";
  let quote = null;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === "\\" && i + 1 < str.length) { cur += str[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "{") brace++;
    else if (ch === "}") brace--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (ch === sep && brace === 0 && bracket === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") parts.push(cur);
  return parts;
}

function findColon(pair, requireSpaceOrEnd) {
  let quote = null;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < pair.length; i++) {
    const ch = pair[i];
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < pair.length) { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "{") brace++;
    else if (ch === "}") brace--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (ch === ":" && brace === 0 && bracket === 0) {
      if (!requireSpaceOrEnd || i + 1 === pair.length || /\s/.test(pair[i + 1])) return i;
    }
  }
  return -1;
}

function parseYamlFlowValue(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTopFlow(inner, ",")) {
      const idx = findColon(pair, false);
      if (idx < 0) continue;
      const k = unquoteYaml(pair.slice(0, idx).trim()).trim();
      const v = parseYamlFlowValue(pair.slice(idx + 1));
      if (k) obj[k] = v;
    }
    return obj;
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopFlow(inner, ",").map((item) => parseYamlFlowValue(item));
  }
  return parseYamlPrimitive(s);
}

function parseYamlSectionMap(sectionLines) {
  const root = {};
  const stack = [{ indent: -1, container: root, isArray: false }];
  for (let i = 0; i < sectionLines.length; i++) {
    const rawLine = stripInlineComment(sectionLines[i]);
    if (!rawLine.trim()) continue;
    const indent = indentOf(rawLine);
    const trimmed = rawLine.trim();
    const isListItem = trimmed.startsWith("- ") || trimmed === "-";

    while (stack.length > 1) {
      const top = stack[stack.length - 1];
      if (isListItem && top.isArray && indent === top.indent) break;
      if (indent <= top.indent) stack.pop();
      else break;
    }
    const top = stack[stack.length - 1];

    if (isListItem) {
      if (top.isArray && Array.isArray(top.container)) {
        const rest = trimmed.length > 1 ? trimmed.slice(1).trim() : "";
        if (rest !== "") top.container.push(parseYamlFlowValue(rest));
      }
      continue;
    }

    const colon = findColon(trimmed, true);
    if (colon < 0) continue;
    const key = unquoteYaml(trimmed.slice(0, colon).trim()).trim();
    const valStr = trimmed.slice(colon + 1).trim();
    if (!key) continue;

    if (valStr === "") {
      let nextIsArray = false;
      for (let j = i + 1; j < sectionLines.length; j++) {
        const nextRaw = stripInlineComment(sectionLines[j]);
        const nt = nextRaw.trim();
        if (!nt) continue;
        const nIndent = indentOf(nextRaw);
        if (nIndent < indent) break;
        if (nIndent === indent && !(nt.startsWith("- ") || nt === "-")) break;
        nextIsArray = nt.startsWith("- ") || nt === "-";
        break;
      }
      const child = nextIsArray ? [] : {};
      if (!top.isArray && top.container && typeof top.container === "object") {
        top.container[key] = child;
        stack.push({ indent, container: child, isArray: nextIsArray });
      }
    } else if (!top.isArray && top.container && typeof top.container === "object") {
      top.container[key] = parseYamlFlowValue(valStr);
    }
  }
  return root;
}

function parseYamlScalarList(sectionLines) {
  const out = [];
  for (const line of sectionLines) {
    const cleaned = stripInlineComment(line).trim();
    if (!cleaned || !cleaned.startsWith("-")) continue;
    const item = cleaned.replace(/^-\s*/, "").trim();
    if (!item) continue;
    const val = unquoteYaml(item);
    if (val !== "") out.push(String(val));
  }
  return out;
}

function parseYamlObjectList(sectionLines) {
  let baseIndent = -1;
  for (const line of sectionLines) {
    const t = stripInlineComment(line).trim();
    if (!t) continue;
    if (t.startsWith("-")) {
      baseIndent = indentOf(line);
      break;
    }
  }
  if (baseIndent < 0) return [];

  const chunks = [];
  let cur = null;
  for (const line of sectionLines) {
    const t = stripInlineComment(line).trim();
    if (!t) continue;
    const ind = indentOf(line);
    if (ind === baseIndent && /^-\s*/.test(t)) {
      if (cur) chunks.push(cur);
      cur = [line];
    } else if (cur) {
      cur.push(line);
    }
  }
  if (cur) chunks.push(cur);

  const items = [];
  for (const chunk of chunks) {
    const first = stripInlineComment(chunk[0]).trim().replace(/^-\s*/, "");
    if (first.startsWith("{")) {
      const merged = first + (chunk.length > 1 ? " " + chunk.slice(1).map((l) => stripInlineComment(l).trim()).join(" ") : "");
      const obj = parseYamlFlowValue(merged);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) items.push(obj);
    } else {
      const normLines = [];
      const firstIndent = indentOf(chunk[0]) + 2;
      if (first) normLines.push(" ".repeat(firstIndent) + first);
      for (let i = 1; i < chunk.length; i++) normLines.push(chunk[i]);
      const obj = parseYamlSectionMap(normLines);
      if (obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).length > 0) {
        items.push(obj);
      }
    }
  }
  return items;
}

function parseProxyProvidersSection(sectionLines) {
  const result = {};
  let baseIndent = -1;
  for (const line of sectionLines) {
    const cleaned = stripInlineComment(line);
    if (!cleaned.trim()) continue;
    baseIndent = indentOf(cleaned);
    break;
  }
  if (baseIndent < 0) return result;

  const chunks = [];
  let cur = null;
  for (const line of sectionLines) {
    const cleaned = stripInlineComment(line);
    const trimmed = cleaned.trim();
    if (!trimmed) continue;
    const ind = indentOf(cleaned);
    if (ind === baseIndent && !trimmed.startsWith("-")) {
      const colon = findColon(trimmed, true);
      if (colon > 0) {
        const key = unquoteYaml(trimmed.slice(0, colon).trim()).trim();
        if (key) {
          const rest = trimmed.slice(colon + 1).trim();
          if (cur) chunks.push(cur);
          cur = { id: key, flowValue: (rest.startsWith("{") && rest.endsWith("}")) ? rest : "", lines: [] };
          continue;
        }
      }
    }
    if (cur) cur.lines.push(line);
  }
  if (cur) chunks.push(cur);

  for (const chunk of chunks) {
    let parsed = {};
    if (chunk.flowValue) {
      const flowObj = parseYamlFlowValue(chunk.flowValue);
      if (flowObj && typeof flowObj === "object" && !Array.isArray(flowObj)) parsed = flowObj;
    } else {
      parsed = parseYamlSectionMap(chunk.lines);
    }
    if (String(parsed.type || "").toLowerCase() === "inline") {
      // 提取 inline payload 节点（支持块式和流式 YAML 节点）
      let payloadNodes = [];
      let payloadIdx = -1;
      let payloadIndent = -1;
      for (let i = 0; i < chunk.lines.length; i++) {
        const cleaned = stripInlineComment(chunk.lines[i]);
        const t = cleaned.trim();
        if (/^payload:\s*(.*)?$/.test(t)) {
          payloadIdx = i;
          payloadIndent = indentOf(cleaned);
          const rest = t.replace(/^payload:\s*/, "").trim();
          if (rest.startsWith("[")) {
            const arr = parseYamlFlowValue(rest);
            if (Array.isArray(arr)) {
              payloadNodes = arr.filter((n) => n && typeof n === "object" && !Array.isArray(n));
            }
          }
          break;
        }
      }
      if (payloadIdx >= 0 && payloadNodes.length === 0) {
        const payloadLines = [];
        for (let i = payloadIdx + 1; i < chunk.lines.length; i++) {
          const cleaned = stripInlineComment(chunk.lines[i]);
          const t = cleaned.trim();
          if (!t) continue;
          const ind = indentOf(cleaned);
          if (ind < payloadIndent || (ind === payloadIndent && !t.startsWith("-"))) break;
          payloadLines.push(chunk.lines[i]);
        }
        if (payloadLines.length > 0) {
          const res = parseClashYamlNodes(payloadLines.join("\n"));
          payloadNodes = Array.isArray(res.nodes) ? res.nodes : [];
        }
      }
      parsed.payload = payloadNodes;
    }
    result[chunk.id] = parsed;
  }
  return result;
}

function parseTopScalar(lines, key) {
  const re = new RegExp("^" + key + ":\\s*(.+)$");
  for (const line of lines) {
    if (!line || /^\s/.test(line) || line[0] === "#") continue;
    const cleaned = stripInlineComment(line).trim();
    const m = re.exec(cleaned);
    if (m) return parseYamlPrimitive(m[1].trim());
  }
  return undefined;
}

function parseNikkiYamlDocument(yamlText) {
  const raw = String(yamlText == null ? "" : yamlText);
  if (!raw.trim()) {
    return {
      empty: true,
      raw: "",
      ipv6: undefined,
      geodataLoader: undefined,
      tun: {},
      dns: {},
      hosts: {},
      proxies: [],
      proxyProviders: {},
      proxyGroups: [],
      ruleProviders: {},
      rules: [],
      subRules: {}
    };
  }

  // 兼容 JSON 文档
  const trimmed = raw.trim();
  if (trimmed[0] === "{") {
    try {
      const doc = JSON.parse(trimmed);
      if (doc && typeof doc === "object" && !Array.isArray(doc)) {
        return {
          empty: false,
          raw,
          ipv6: typeof doc.ipv6 === "boolean" ? doc.ipv6 : undefined,
          geodataLoader: typeof doc["geodata-loader"] === "string" ? doc["geodata-loader"] : undefined,
          tun: doc.tun && typeof doc.tun === "object" ? doc.tun : {},
          dns: doc.dns && typeof doc.dns === "object" ? doc.dns : {},
          hosts: doc.hosts && typeof doc.hosts === "object" ? doc.hosts : {},
          proxies: Array.isArray(doc.proxies) ? doc.proxies : [],
          proxyProviders: doc["proxy-providers"] && typeof doc["proxy-providers"] === "object" ? doc["proxy-providers"] : {},
          proxyGroups: Array.isArray(doc["proxy-groups"]) ? doc["proxy-groups"] : [],
          ruleProviders: doc["rule-providers"] && typeof doc["rule-providers"] === "object" ? doc["rule-providers"] : {},
          rules: Array.isArray(doc.rules) ? doc.rules.map(String) : [],
          subRules: doc["sub-rules"] && typeof doc["sub-rules"] === "object" ? doc["sub-rules"] : {}
        };
      }
    } catch {
      // fall through to YAML parsing
    }
  }

  const lines = splitLines(raw);
  const ipv6 = parseTopScalar(lines, "ipv6");
  const geodataLoader = parseTopScalar(lines, "geodata-loader");
  const tunLines = sliceTopLevelSection(lines, "tun");
  const dnsLines = sliceTopLevelSection(lines, "dns");
  const hostsLines = sliceTopLevelSection(lines, "hosts");
  const ppLines = sliceTopLevelSection(lines, "proxy-providers");
  const pgLines = sliceTopLevelSection(lines, "proxy-groups");
  const rpLines = sliceTopLevelSection(lines, "rule-providers");
  const rulesLines = sliceTopLevelSection(lines, "rules");
  const subRulesLines = sliceTopLevelSection(lines, "sub-rules");

  const proxiesSection = sliceTopLevelSectionWithHeader(lines, "proxies");
  const proxies = proxiesSection && !/^proxies:\s*\[\]\s*$/.test(proxiesSection.trim())
    ? (parseClashYamlNodes(proxiesSection).nodes || [])
    : [];

  return {
    empty: false,
    raw,
    ipv6: typeof ipv6 === "boolean" ? ipv6 : undefined,
    geodataLoader: typeof geodataLoader === "string" ? geodataLoader : undefined,
    tun: tunLines.length ? parseYamlSectionMap(tunLines) : {},
    dns: dnsLines.length ? parseYamlSectionMap(dnsLines) : {},
    hosts: hostsLines.length ? parseYamlSectionMap(hostsLines) : {},
    proxies,
    proxyProviders: ppLines.length ? parseProxyProvidersSection(ppLines) : {},
    proxyGroups: pgLines.length ? parseYamlObjectList(pgLines) : [],
    ruleProviders: rpLines.length ? parseYamlSectionMap(rpLines) : {},
    rules: rulesLines.length ? parseYamlScalarList(rulesLines) : [],
    subRules: subRulesLines.length ? parseYamlSectionMap(subRulesLines) : {}
  };
}

// ============================================================
// §2 辅助转换与元数据提取
// ============================================================

function extractForgeMeta(text) {
  if (typeof text !== "string" || !text) return null;
  const m = /^#\s*mihomo-forge-nikki-meta:\s*(\{.*\})\s*$/m.exec(text);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1]);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    return null;
  }
  return null;
}

function extractPortFromListen(listenVal) {
  const s = String(listenVal == null ? "" : listenVal).trim();
  if (!s) return null;
  const m = /:(\d+)$/.exec(s);
  if (!m) return null;
  const port = Number(m[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function stripCidr32(ip) {
  const s = String(ip == null ? "" : ip).trim();
  return s.endsWith("/32") ? s.slice(0, -3) : s;
}

function normalizeMacSimple(mac) {
  const s = String(mac == null ? "" : mac).trim();
  if (!s) return "";
  if (/^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/.test(s)) {
    return s.replace(/-/g, ":").toLowerCase();
  }
  return s;
}

function toStringArray(val) {
  if (Array.isArray(val)) return val.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean);
  if (typeof val === "string" && val.trim()) return [val.trim()];
  return [];
}

function toForgeProvider(id, rawDef) {
  const def = rawDef && typeof rawDef === "object" ? rawDef : {};
  let ua = DEFAULT_UA;
  if (def.header && typeof def.header === "object") {
    const uaList = toStringArray(def.header["User-Agent"] || def.header["user-agent"]);
    if (uaList.length > 0) ua = uaList[0];
  }
  const rawInterval = Number(def.interval);
  const interval = Number.isFinite(rawInterval) && rawInterval > 0 ? Math.trunc(rawInterval) : DEFAULT_INTERVAL;
  const overridePrefix = def.override && typeof def.override === "object" && typeof def.override["additional-prefix"] === "string"
    ? def.override["additional-prefix"]
    : "";
  const prefix = overridePrefix.trim() !== "" ? overridePrefix : ("[" + id + "] ");
  const excludeFilter = typeof def["exclude-filter"] === "string" ? def["exclude-filter"] : "";
  const url = typeof def.url === "string" ? def.url.trim() : "";

  return {
    id,
    name: id,
    url: /^https?:\/\/\S+$/i.test(url) ? url : ("https://provider.local.invalid/" + encodeURIComponent(id)),
    ua,
    interval,
    prefix,
    excludeFilter
  };
}

function toForgeCustomRuleProvider(name, rawDef) {
  const def = rawDef && typeof rawDef === "object" ? rawDef : {};
  const behaviorRaw = String(def.behavior || "domain").trim().toLowerCase();
  const behavior = behaviorRaw === "ipcidr" || behaviorRaw === "classical" ? behaviorRaw : "domain";
  const formatRaw = String(def.format || "mrs").trim().toLowerCase();
  const format = formatRaw === "yaml" || formatRaw === "text" ? formatRaw : "mrs";
  const url = typeof def.url === "string" ? def.url.trim() : "";
  const rawIv = Number(def.interval);
  const interval = Number.isInteger(rawIv) && rawIv > 0 ? rawIv : RULE_PROVIDER_INTERVAL;
  return {
    name,
    behavior,
    format,
    url: /^https?:\/\/\S+$/i.test(url) ? url : ("https://ruleset.local.invalid/" + encodeURIComponent(name)),
    interval
  };
}

function detectCommonBracketPrefix(proxies) {
  if (!Array.isArray(proxies) || proxies.length === 0) return "";
  const counts = new Map();
  let total = 0;
  for (const node of proxies) {
    const name = node && node.name != null ? String(node.name) : "";
    if (!name) continue;
    total += 1;
    const m = /^(\[[^\[\]]+\]\s*)/.exec(name);
    if (m) {
      counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    }
  }
  if (total === 0) return "";
  let best = "";
  let bestCount = 0;
  for (const [pref, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      best = pref;
      bestCount = cnt;
    }
  }
  return bestCount >= Math.ceil(total / 2) ? best : "";
}

function extractCarrierYamlFromProfile(profileDoc) {
  if (!profileDoc || profileDoc.empty || !Array.isArray(profileDoc.proxies) || profileDoc.proxies.length === 0) {
    return "";
  }
  const trimmed = profileDoc.raw.trim();
  if (trimmed[0] === "{") {
    return JSON.stringify({
      hosts: profileDoc.hosts || {},
      dns: profileDoc.dns || {},
      proxies: profileDoc.proxies
    }, null, 2) + "\n";
  }

  const lines = splitLines(profileDoc.raw);
  const sections = [];
  const hostsSec = sliceTopLevelSectionWithHeader(lines, "hosts");
  if (hostsSec) sections.push(hostsSec);
  const dnsSec = sliceTopLevelSectionWithHeader(lines, "dns");
  if (dnsSec) sections.push(dnsSec);
  const proxiesSec = sliceTopLevelSectionWithHeader(lines, "proxies");
  if (proxiesSec) sections.push(proxiesSec);

  // 顺带保留与 dns 服务器匹配的顶层 DoH 直连规则（若有）
  const dnsHosts = new Set();
  for (const srv of toStringArray(profileDoc.dns && profileDoc.dns["proxy-server-nameserver"])) {
    const h = extractDnsServerHost(srv);
    if (h) dnsHosts.add(h);
  }
  const pol = profileDoc.dns && profileDoc.dns["proxy-server-nameserver-policy"];
  if (pol && typeof pol === "object" && !Array.isArray(pol)) {
    for (const k of Object.keys(pol)) {
      for (const srv of toStringArray(pol[k])) {
        const h = extractDnsServerHost(srv);
        if (h) dnsHosts.add(h);
      }
    }
  }
  if (dnsHosts.size > 0 && Array.isArray(profileDoc.rules) && profileDoc.rules.length > 0) {
    const dohRules = [];
    for (const r of profileDoc.rules) {
      const parsed = parseRuleLine(r);
      if (parsed && !parsed.error && parsed.type === "DOMAIN" && parsed.target.toUpperCase() === "DIRECT") {
        const host = String(parsed.content || "").trim().replace(/\.+$/, "").toLowerCase();
        if (dnsHosts.has(host)) dohRules.push("DOMAIN," + host + ",DIRECT");
      }
    }
    if (dohRules.length > 0) {
      sections.push("rules:\n" + dedupe(dohRules).map((r) => "  - " + JSON.stringify(r)).join("\n"));
    }
  }

  return sections.join("\n\n") + "\n";
}

function matchNamespacedKey(key, knownMemberIds) {
  // 优先匹配已知最长 memberId，避免 memberId 含下划线时拆分错位
  const sorted = knownMemberIds.slice().sort((a, b) => b.length - a.length);
  for (const mid of sorted) {
    const prefix = "u_" + mid + "__";
    if (key.startsWith(prefix) && key.length > prefix.length) {
      return { memberId: mid, origId: key.slice(prefix.length) };
    }
  }
  const m = /^u_([a-zA-Z0-9_-]+?)__(.+)$/.exec(key);
  if (m) return { memberId: m[1], origId: m[2] };
  return null;
}

function sanitizePulledRuleProviderName(rawName, usedNames) {
  const raw = String(rawName == null ? "" : rawName).trim();
  if (/^[A-Za-z0-9_]+$/.test(raw) && !/^imp_/i.test(raw) && BUILTIN_RULE_PROVIDER_IDS.indexOf(raw) < 0 && !usedNames.has(raw)) {
    usedNames.add(raw);
    return raw;
  }
  let name = raw
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!name) name = "ruleset";
  if (/^imp_/i.test(name)) {
    const stripped = name.replace(/^imp_+/i, "");
    name = stripped ? "rs_" + stripped : "rs_ruleset";
  }
  if (BUILTIN_RULE_PROVIDER_IDS.indexOf(name) >= 0) {
    name = "rs_" + name;
  }
  if (usedNames.has(name)) {
    const base = name;
    let n = 2;
    while (usedNames.has(base + "_" + n)) n += 1;
    name = base + "_" + n;
  }
  usedNames.add(name);
  return name;
}

function parseSubRuleDirective(ruleLine) {
  const s = String(ruleLine == null ? "" : ruleLine).trim();
  const m = /^SUB-RULE,\s*\(\s*SRC-IP-CIDR\s*,\s*([^,)]+?)(?:\s*,\s*no-resolve)?\s*\)\s*,\s*([a-zA-Z0-9_-]+)\s*$/i.exec(s);
  if (!m) return null;
  const ip = stripCidr32(m[1].trim());
  const subName = m[2].trim();
  const memberId = subName.startsWith("user_") ? subName.slice(5) : subName;
  return { ip, subName, memberId };
}

function inferMemberNameFromSubRules(subRuleLines, memberId) {
  for (const line of subRuleLines || []) {
    const parsed = parseRuleLine(line);
    if (!parsed || parsed.error) continue;
    const t = String(parsed.target || "").trim();
    const mSimple = /^👤\s+(.+?)\s+·\s+节点选择$/.exec(t);
    if (mSimple) return mSimple[1].trim();
    const mPref = /^\[([^\]]+)\]\s+/.exec(t);
    if (mPref) {
      const label = mPref[1].trim();
      const suffix = "·" + memberId;
      return label.endsWith(suffix) && label.length > suffix.length
        ? label.slice(0, -suffix.length).trim()
        : label;
    }
  }
  return memberId;
}

function inferMemberRulePreset(subRuleLines) {
  const lines = Array.isArray(subRuleLines) ? subRuleLines : [];
  if (lines.length === 0) return "cn-direct";
  if (lines.length === 1 && /^MATCH\s*,\s*DIRECT$/i.test(lines[0].trim())) return "direct";
  const last = lines[lines.length - 1].trim();
  const hasProxySet = lines.some((l) => /^RULE-SET\s*,\s*proxy\s*,/i.test(l.trim()));
  const hasDirectSet = lines.some((l) => /^RULE-SET\s*,\s*direct\s*,/i.test(l.trim()));
  const hasGeoCn = lines.some((l) => /^GEOIP\s*,\s*CN\s*,/i.test(l.trim()));
  if (/^MATCH\s*,\s*DIRECT$/i.test(last) && hasProxySet) return "gfw";
  if (!hasDirectSet && !hasProxySet && !hasGeoCn) return "global";
  return "cn-direct";
}

function stripMemberGroupPrefix(name, prefixes) {
  const s = String(name == null ? "" : name).trim();
  for (const pref of prefixes) {
    if (pref && s.startsWith(pref)) return s.slice(pref.length);
  }
  return s;
}

function remapRuleSetRefForPull(ref, nsRpPrefix, rpRenameMap) {
  let next = String(ref == null ? "" : ref).trim();
  if (nsRpPrefix && next.startsWith(nsRpPrefix)) {
    next = next.slice(nsRpPrefix.length);
  }
  if (rpRenameMap && rpRenameMap.has(next)) {
    next = rpRenameMap.get(next);
  }
  return next;
}

function rewriteMemberRuleForImported(line, memberPrefixes, memberId, allowedTargets, remappedExternalTargets, rpRenameMap) {
  const parsed = parseRuleLine(line);
  if (!parsed || parsed.error) return null;
  const segments = splitRuleSegments(line).map((seg) => seg.trim());
  const nsRpPrefix = "u_" + memberId + "__";

  if (parsed.match) {
    const origTarget = segments[1] || parsed.target;
    let nextTarget = BUILTIN_POLICY_TARGETS.has(origTarget) ? origTarget : stripMemberGroupPrefix(origTarget, memberPrefixes);
    if (!BUILTIN_POLICY_TARGETS.has(nextTarget) && !allowedTargets.has(nextTarget)) {
      remappedExternalTargets.add(origTarget);
      nextTarget = ENTRY_GROUP_LABEL;
    }
    return "MATCH," + nextTarget;
  }

  const targetIdx = rewriteTargetIndex(segments);
  if (parsed.type === "RULE-SET" && segments.length >= 2) {
    segments[1] = remapRuleSetRefForPull(segments[1], nsRpPrefix, rpRenameMap);
  } else if ((parsed.type === "AND" || parsed.type === "OR" || parsed.type === "NOT") && targetIdx >= 2) {
    const expr = segments.slice(1, targetIdx).join(",");
    const rewritten = rewriteNestedRuleSets(expr, (ref) => remapRuleSetRefForPull(ref, nsRpPrefix, rpRenameMap));
    segments.splice(1, targetIdx - 1, rewritten);
  }

  const finalTargetIdx = rewriteTargetIndex(segments);
  if (finalTargetIdx >= 0) {
    const origTarget = segments[finalTargetIdx];
    let nextTarget = BUILTIN_POLICY_TARGETS.has(origTarget) ? origTarget : stripMemberGroupPrefix(origTarget, memberPrefixes);
    if (!BUILTIN_POLICY_TARGETS.has(nextTarget) && !allowedTargets.has(nextTarget)) {
      remappedExternalTargets.add(origTarget);
      nextTarget = ENTRY_GROUP_LABEL;
    }
    segments[finalTargetIdx] = nextTarget;
  }
  return segments.join(",");
}

function buildRuleItemsFromLines(lines, allowedTargets, remappedExternalTargets, stripPrefixes, rpRenameMap) {
  const prefixes = Array.isArray(stripPrefixes) ? stripPrefixes : [];
  const items = [];
  let matchLine = "";
  for (const raw of lines || []) {
    const text = String(raw == null ? "" : raw).trim();
    if (!text) continue;
    const parsed = parseRuleLine(text);
    if (!parsed || parsed.error) continue;
    if (parsed.type === "SUB-RULE") continue;
    if (parsed.match) {
      let target = parsed.target;
      if (!BUILTIN_POLICY_TARGETS.has(target) && prefixes.length > 0) {
        target = stripMemberGroupPrefix(target, prefixes);
      }
      if (!BUILTIN_POLICY_TARGETS.has(target) && !allowedTargets.has(target)) {
        remappedExternalTargets.add(target);
        target = ENTRY_GROUP_LABEL;
      }
      matchLine = "MATCH," + target;
      continue;
    }
    const segments = splitRuleSegments(text).map((seg) => seg.trim());
    const targetIdx = rewriteTargetIndex(segments);
    if (parsed.type === "RULE-SET" && segments.length >= 2 && rpRenameMap && rpRenameMap.has(segments[1])) {
      segments[1] = rpRenameMap.get(segments[1]);
    } else if ((parsed.type === "AND" || parsed.type === "OR" || parsed.type === "NOT") && targetIdx >= 2 && rpRenameMap && rpRenameMap.size > 0) {
      const expr = segments.slice(1, targetIdx).join(",");
      const rewritten = rewriteNestedRuleSets(expr, (ref) => (rpRenameMap.has(ref) ? rpRenameMap.get(ref) : ref));
      segments.splice(1, targetIdx - 1, rewritten);
    }
    const finalTargetIdx = rewriteTargetIndex(segments);
    if (finalTargetIdx >= 0) {
      let target = segments[finalTargetIdx];
      if (!BUILTIN_POLICY_TARGETS.has(target) && prefixes.length > 0) {
        target = stripMemberGroupPrefix(target, prefixes);
        segments[finalTargetIdx] = target;
      }
      if (!BUILTIN_POLICY_TARGETS.has(target) && !allowedTargets.has(target)) {
        remappedExternalTargets.add(target);
        segments[finalTargetIdx] = ENTRY_GROUP_LABEL;
      }
    }
    const finalLine = segments.join(",");
    items.push(ruleItem(finalLine, DEFAULT_RULE_SET.has(finalLine) ? "default" : "custom", false, false));
  }
  const finalMatch = matchLine || MATCH_RULE;
  items.push(ruleItem(finalMatch, finalMatch === MATCH_RULE ? "default" : "custom", false, false));
  return items;
}

function reconstructCustomGroupFromYaml(g, unprefixedName, memberId, isOwner, memberPrefixes, entryProxiesSet, carrierId, allMemberProviderIds, allowedGroupRefs, inlineProxyNameSet) {
  const rawType = String(g.type || "select").trim();
  const type = CUSTOM_GROUP_TYPES.indexOf(rawType) >= 0 ? rawType : "select";
  const rawProxies = toStringArray(g.proxies);
  const proxies = [];
  for (const rawPx of rawProxies) {
    if (inlineProxyNameSet && inlineProxyNameSet.has(rawPx)) continue;
    const px = BUILTIN_POLICY_TARGETS.has(rawPx) ? rawPx : stripMemberGroupPrefix(rawPx, memberPrefixes);
    if (!px || px === unprefixedName || px === INFO_GROUP_LABEL) continue;
    if (CUSTOM_GROUP_BUILTIN_PROXIES.indexOf(px) >= 0 || (allowedGroupRefs && allowedGroupRefs.has(px))) {
      proxies.push(px);
    }
  }
  const nsPrefix = "u_" + memberId + "__";
  const providers = toStringArray(g.use).map((pid) => {
    if (!isOwner && pid === nsPrefix + "custom") return "p_custom";
    if (!isOwner && pid.startsWith(nsPrefix)) return pid.slice(nsPrefix.length);
    return pid;
  });
  if (g["include-all-proxies"] === true && carrierId && providers.indexOf(carrierId) < 0) {
    providers.unshift(carrierId);
  }
  const dedupedProviders = dedupe(providers);
  const filter = typeof g.filter === "string" ? g.filter : "";
  const coversAllMemberProvs = filter.trim() !== "" &&
    Array.isArray(allMemberProviderIds) &&
    allMemberProviderIds.length > 0 &&
    allMemberProviderIds.every((pid) => dedupedProviders.indexOf(pid) >= 0);
  const dedupedProxies = dedupe(proxies);
  const hasFilter = filter.trim() !== "";
  const effectiveProviders = (dedupedProviders.length > 0 && !coversAllMemberProvs) ? dedupedProviders : [];

  // 若原配置为扁平化产物（无 filter/use，且 proxies 全是底层节点名被过滤为空），跳过失真分组避免二次校验报错
  if (!hasFilter && dedupedProxies.length === 0 && dedupedProviders.length === 0) {
    return null;
  }

  const out = {
    name: unprefixedName,
    type,
    filter,
    excludeFilter: typeof g["exclude-filter"] === "string" ? g["exclude-filter"] : "",
    includeInEntry: entryProxiesSet.has(String(g.name || "").trim()),
    url: typeof g.url === "string" && /^https?:\/\/\S+$/i.test(g.url.trim()) ? g.url.trim() : TEST_URL,
    interval: Number.isFinite(Number(g.interval)) && Number(g.interval) > 0 ? Math.trunc(Number(g.interval)) : CUSTOM_GROUP_INTERVAL,
    tolerance: Number.isFinite(Number(g.tolerance)) && Number(g.tolerance) >= 0 ? Math.trunc(Number(g.tolerance)) : CUSTOM_GROUP_TOLERANCE
  };
  if (dedupedProxies.length > 0) out.proxies = dedupedProxies;
  if (effectiveProviders.length > 0) out.providers = effectiveProviders;
  if (typeof g.strategy === "string" && g.strategy.trim()) out.strategy = g.strategy.trim();
  return out;
}

// ============================================================
// §3 主入口：parsePulledNikkiState
// ============================================================

export function parsePulledNikkiState(input) {
  const opts = input && typeof input === "object" ? input : {};
  const profileYaml = typeof opts.profileYaml === "string" ? opts.profileYaml : "";
  const mixinYaml = typeof opts.mixinYaml === "string" ? opts.mixinYaml : "";
  const uciState = opts.uciState && typeof opts.uciState === "object" && !Array.isArray(opts.uciState) ? opts.uciState : {};
  const dhcpHosts = Array.isArray(opts.dhcpHosts) ? opts.dhcpHosts : [];
  const warnings = [];

  const profileDoc = parseNikkiYamlDocument(profileYaml);
  const mixinDoc = parseNikkiYamlDocument(mixinYaml);

  const hasUciData = Object.keys(uciState).length > 0;
  if (profileDoc.empty && mixinDoc.empty && !hasUciData) {
    warnings.push("未拉取到有效的 Nikki 配置文件或 UCI 状态");
    const emptyNikki = normalizeNikkiConfig({ enabled: true }, { providers: [], customNodes: [] });
    return {
      ok: false,
      hasForgeMeta: false,
      nikki: emptyNikki,
      ownerProjectPatch: {
        providers: [],
        carrierProvider: "",
        customNodes: [],
        customRuleProviders: [],
        builtinRuleProviders: { private: true, reject: true, direct: true, proxy: true },
        ruleItems: defaultProject().rules.items
      },
      carrierYaml: "",
      summary: {
        memberCount: emptyNikki.members.length,
        deviceCount: 0,
        providerCount: 0,
        inlineProxyCount: 0,
        hostsCount: 0,
        ruleProviderCount: 0,
        ruleCount: 0,
        warnings
      }
    };
  }

  // 1) 提取无损结构元数据（若存在）
  const mixinMeta = extractForgeMeta(mixinYaml);
  const profileMeta = extractForgeMeta(profileYaml);
  const forgeMeta = mixinMeta || profileMeta || null;
  const hasForgeMeta = Boolean(forgeMeta);
  const metaSource = mixinMeta ? "mixin" : (profileMeta ? "profile" : "");

  if (!hasForgeMeta) {
    warnings.push("未检测到 Mihomo Forge 元数据注释，已采用启发式规则逆向解析配置；建议核对成员分组与分流规则");
  }

  // 2) 判断 profileMode（mixin vs standalone）并叠合有效视图
  const mixinHasStructure = !mixinDoc.empty && (
    Boolean(mixinMeta) ||
    Object.keys(mixinDoc.subRules).length > 0 ||
    mixinDoc.proxyGroups.length > 0 ||
    mixinDoc.rules.length > 0 ||
    Object.keys(mixinDoc.proxyProviders).length > 0
  );
  const isMixinMode = Boolean(
    (forgeMeta && forgeMeta.profileMode === "mixin") ||
    metaSource === "mixin" ||
    (uciState.mixinFileContent === true && !mixinDoc.empty) ||
    (typeof uciState.profile === "string" && uciState.profile.startsWith("subscription:") && !mixinDoc.empty) ||
    mixinHasStructure
  );

  // 叠合 profileDoc + mixinDoc 为 effectiveDoc
  const mergedHosts = Object.assign({}, profileDoc.hosts, isMixinMode ? mixinDoc.hosts : {});
  const mergedDns = Object.assign({}, profileDoc.dns, isMixinMode ? mixinDoc.dns : {});
  if (isMixinMode && profileDoc.dns["proxy-server-nameserver-policy"] && mixinDoc.dns["proxy-server-nameserver-policy"]) {
    mergedDns["proxy-server-nameserver-policy"] = Object.assign(
      {},
      profileDoc.dns["proxy-server-nameserver-policy"],
      mixinDoc.dns["proxy-server-nameserver-policy"]
    );
  }
  const mergedProxyProviders = Object.assign({}, profileDoc.proxyProviders, isMixinMode ? mixinDoc.proxyProviders : {});
  const mergedRuleProviders = Object.assign({}, profileDoc.ruleProviders, isMixinMode ? mixinDoc.ruleProviders : {});
  const effectiveDoc = {
    ipv6: isMixinMode && typeof mixinDoc.ipv6 === "boolean" ? mixinDoc.ipv6 : profileDoc.ipv6,
    geodataLoader: (isMixinMode && mixinDoc.geodataLoader) || profileDoc.geodataLoader,
    tun: (isMixinMode && Object.keys(mixinDoc.tun).length > 0) ? mixinDoc.tun : profileDoc.tun,
    dns: mergedDns,
    hosts: mergedHosts,
    proxies: profileDoc.proxies,
    proxyProviders: mergedProxyProviders,
    proxyGroups: (isMixinMode && mixinDoc.proxyGroups.length > 0) ? mixinDoc.proxyGroups : profileDoc.proxyGroups,
    ruleProviders: mergedRuleProviders,
    rules: (isMixinMode && mixinDoc.rules.length > 0) ? mixinDoc.rules : profileDoc.rules,
    subRules: (isMixinMode && Object.keys(mixinDoc.subRules).length > 0) ? mixinDoc.subRules : profileDoc.subRules
  };

  // 3) 还原路由器基础参数
  const proxyMode = (
    uciState.udpMode === "tun" ||
    uciState.tcpMode === "redirect" ||
    (effectiveDoc.tun && effectiveDoc.tun.enable === true)
  )
    ? "redirect-tun"
    : ((forgeMeta && forgeMeta.proxyMode === "redirect-tun") ? "redirect-tun" : "tproxy");

  const dnsListenPort =
    extractPortFromListen(uciState.dnsListen) ||
    extractPortFromListen(effectiveDoc.dns && effectiveDoc.dns.listen) ||
    (forgeMeta && Number.isInteger(forgeMeta.dnsListenPort) ? forgeMeta.dnsListenPort : null) ||
    DEFAULT_NIKKI_DNS_PORT;

  const ipv6 = typeof uciState.ipv6Proxy === "boolean"
    ? uciState.ipv6Proxy
    : (typeof effectiveDoc.ipv6 === "boolean"
      ? effectiveDoc.ipv6
      : (typeof effectiveDoc.dns.ipv6 === "boolean" ? effectiveDoc.dns.ipv6 : false));

  const routerProxy = uciState.routerProxy === true;

  const disableFlowOffload = (typeof uciState.flowOffloading === "boolean" || typeof uciState.flowOffloadingHw === "boolean")
    ? !(uciState.flowOffloading === true || uciState.flowOffloadingHw === true)
    : true;

  const rawLoader = String(uciState.geodataLoader || effectiveDoc.geodataLoader || "").trim().toLowerCase();
  const lowMemory = rawLoader ? rawLoader === "memconservative" : true;

  let fallbackAction = (forgeMeta && forgeMeta.fallbackAction === "REJECT") ? "REJECT" : "DIRECT";
  if (effectiveDoc.rules.length > 0) {
    const lastRule = parseRuleLine(effectiveDoc.rules[effectiveDoc.rules.length - 1]);
    if (lastRule && !lastRule.error && lastRule.match) {
      const t = lastRule.target.toUpperCase();
      if (t === "REJECT" || t === "DIRECT") fallbackAction = t;
    }
  }

  let resolvedFileName = typeof opts.profileFileName === "string" ? opts.profileFileName.trim() : "";
  if (!resolvedFileName && typeof uciState.profile === "string" && uciState.profile.startsWith("file:")) {
    resolvedFileName = uciState.profile.slice(5).trim();
  }
  resolvedFileName = resolvedFileName.replace(/^.*[\\/]/, "") || DEFAULT_NIKKI_PROFILE_FILE;

  // 4) 索引 DHCP 静态主机表（用于反查设备主机名与 MAC）
  const dhcpByIp = new Map();
  for (const h of dhcpHosts) {
    if (!h || typeof h !== "object") continue;
    const ip = stripCidr32(h.ip);
    if (!ip) continue;
    dhcpByIp.set(ip, {
      name: String(h.name == null ? "" : h.name).trim(),
      ip,
      mac: normalizeMacSimple(h.mac)
    });
  }

  // 5) 扫描顶层 SUB-RULE 与 sub-rules 还原成员列表与设备 IP
  const subRuleIpsByMember = new Map();
  const discoveredMemberIds = [];
  for (const r of effectiveDoc.rules) {
    const parsedSub = parseSubRuleDirective(r);
    if (!parsedSub) continue;
    if (!subRuleIpsByMember.has(parsedSub.memberId)) {
      subRuleIpsByMember.set(parsedSub.memberId, []);
      discoveredMemberIds.push(parsedSub.memberId);
    }
    const list = subRuleIpsByMember.get(parsedSub.memberId);
    if (list.indexOf(parsedSub.ip) < 0) list.push(parsedSub.ip);
  }
  for (const subKey of Object.keys(effectiveDoc.subRules)) {
    const mid = subKey.startsWith("user_") ? subKey.slice(5) : subKey;
    if (mid && discoveredMemberIds.indexOf(mid) < 0) discoveredMemberIds.push(mid);
  }

  // 合并元数据成员与 YAML 发现成员
  const rawMembers = [];
  const memberIdSet = new Set();

  if (hasForgeMeta && Array.isArray(forgeMeta.members) && forgeMeta.members.length > 0) {
    for (const mm of forgeMeta.members) {
      if (!mm || typeof mm !== "object" || !mm.id) continue;
      const id = String(mm.id).trim();
      if (!id || memberIdSet.has(id)) continue;
      memberIdSet.add(id);
      rawMembers.push({
        id,
        name: String(mm.name || id).trim(),
        role: mm.role === "owner" ? "owner" : "member",
        enabled: mm.enabled !== false,
        importMode: mm.importMode === "providers-only" ? "providers-only" : (mm.importMode === "full" ? "full" : ""),
        groupPreset: mm.groupPreset || (mm.role === "owner" ? "owner-full" : "simple"),
        rulePreset: mm.rulePreset || (mm.role === "owner" ? "owner-full" : "cn-direct"),
        includeDirectToggle: mm.includeDirectToggle !== false,
        sourceProfileName: typeof mm.sourceProfileName === "string" ? mm.sourceProfileName : ""
      });
    }
  }

  for (const mid of discoveredMemberIds) {
    if (memberIdSet.has(mid)) continue;
    memberIdSet.add(mid);
    const subLines = toStringArray(effectiveDoc.subRules["user_" + mid] || effectiveDoc.subRules[mid]);
    const infName = inferMemberNameFromSubRules(subLines, mid);
    rawMembers.push({
      id: mid,
      name: mid === "me" && infName === "me" ? "我" : infName,
      role: "member",
      enabled: true,
      importMode: "",
      groupPreset: "simple",
      rulePreset: inferMemberRulePreset(subLines),
      includeDirectToggle: true,
      sourceProfileName: ""
    });
  }

  // 确保有且仅有 1 个 owner
  if (!rawMembers.some((m) => m.role === "owner")) {
    if (rawMembers.length === 0) {
      rawMembers.push({
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        importMode: "",
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: true,
        sourceProfileName: ""
      });
    } else {
      let ownerIdx = rawMembers.findIndex((m) => m.id === "me" || m.id === "owner");
      if (ownerIdx < 0) {
        ownerIdx = rawMembers.findIndex((m) => {
          const lines = toStringArray(effectiveDoc.subRules["user_" + m.id] || effectiveDoc.subRules[m.id]);
          return lines.some((l) => l.includes(ENTRY_GROUP_LABEL) && !/\[[^\]]+\]\s+🚀/.test(l));
        });
      }
      if (ownerIdx < 0) ownerIdx = 0;
      rawMembers[ownerIdx].role = "owner";
      rawMembers[ownerIdx].groupPreset = "owner-full";
      rawMembers[ownerIdx].rulePreset = "owner-full";
      if (rawMembers[ownerIdx].name === rawMembers[ownerIdx].id && rawMembers[ownerIdx].id === "me") {
        rawMembers[ownerIdx].name = "我";
      }
    }
  }

  const ownerMeta = rawMembers.find((m) => m.role === "owner");
  const allMemberIds = rawMembers.map((m) => m.id);

  // 为成员装配设备并关联 DHCP 主机名与 MAC
  const assignedDeviceIps = new Set();
  const hasAnySubRuleDevices = subRuleIpsByMember.size > 0;
  const memberDevicesMap = new Map();

  function makeDeviceObj(ip) {
    const cleanIp = stripCidr32(ip);
    const dhcp = dhcpByIp.get(cleanIp);
    const defaultName = cleanIp.includes("/") ? ("Subnet-" + cleanIp) : ("Device-" + cleanIp.split(".").pop());
    return {
      name: (dhcp && dhcp.name) ? dhcp.name : defaultName,
      ip: cleanIp,
      mac: dhcp ? dhcp.mac : "",
      staticDhcp: Boolean(dhcp && dhcp.mac && !cleanIp.includes("/"))
    };
  }

  for (const m of rawMembers) {
    const ips = subRuleIpsByMember.get(m.id) || [];
    const devs = [];
    for (const ip of ips) {
      assignedDeviceIps.add(stripCidr32(ip));
      devs.push(makeDeviceObj(ip));
    }
    memberDevicesMap.set(m.id, devs);
  }

  const uciWhitelistIps = toStringArray(uciState.lanWhitelistIps).map(stripCidr32);
  if (!hasAnySubRuleDevices && uciWhitelistIps.length > 0) {
    const ownerDevs = memberDevicesMap.get(ownerMeta.id) || [];
    for (const ip of dedupe(uciWhitelistIps)) {
      if (!assignedDeviceIps.has(ip)) {
        assignedDeviceIps.add(ip);
        ownerDevs.push(makeDeviceObj(ip));
      }
    }
    memberDevicesMap.set(ownerMeta.id, ownerDevs);
  } else if (hasAnySubRuleDevices && uciWhitelistIps.length > 0) {
    const unassignedWhitelist = dedupe(uciWhitelistIps).filter((ip) => !assignedDeviceIps.has(ip));
    if (unassignedWhitelist.length > 0) {
      warnings.push(
        "路由器 lan_access_control 白名单中有 " + unassignedWhitelist.length +
        " 个 IP 未出现在任何 SUB-RULE 中（" + unassignedWhitelist.join(", ") + "），未自动分配给成员"
      );
    }
  }

  // 6) 提取主载体 carrierYaml（若顶层 proxies 非空）
  const inlineProxyCount = effectiveDoc.proxies.length;
  const carrierYaml = inlineProxyCount > 0 ? extractCarrierYamlFromProfile(profileDoc) : "";
  const detectedCarrierPrefix = inlineProxyCount > 0 ? detectCommonBracketPrefix(effectiveDoc.proxies) : "";

  // 7) 按命名空间拆分 proxy-providers -> owner vs member.importedProject
  const ownerProviders = [];
  let ownerCustomNodes = [];
  const memberImportedProviders = new Map();
  const memberImportedCustomNodes = new Map();

  for (const [pid, rawDef] of Object.entries(effectiveDoc.proxyProviders)) {
    const nsMatch = matchNamespacedKey(pid, allMemberIds);
    if (nsMatch && memberIdSet.has(nsMatch.memberId)) {
      const targetMid = nsMatch.memberId;
      if (nsMatch.origId === "custom" && String(rawDef && rawDef.type || "").toLowerCase() === "inline") {
        memberImportedCustomNodes.set(targetMid, Array.isArray(rawDef.payload) ? rawDef.payload : []);
      } else if (String(rawDef && rawDef.type || "http").toLowerCase() !== "inline") {
        if (!memberImportedProviders.has(targetMid)) memberImportedProviders.set(targetMid, []);
        memberImportedProviders.get(targetMid).push(toForgeProvider(nsMatch.origId, rawDef));
      }
      continue;
    }

    if (pid === "p_custom" && String(rawDef && rawDef.type || "").toLowerCase() === "inline") {
      ownerCustomNodes = Array.isArray(rawDef.payload) ? rawDef.payload : [];
    } else if (String(rawDef && rawDef.type || "http").toLowerCase() !== "inline") {
      ownerProviders.push(toForgeProvider(pid, rawDef));
    }
  }

  // 若存在顶层内联 proxies，构造唯一 ID 与唯一前缀的占位主订阅以保持主载体关联并确保重新生成无损
  let ownerCarrierId = "";
  if (inlineProxyCount > 0) {
    const existingIds = new Set(ownerProviders.map((pr) => pr.id));
    if (!existingIds.has("01_carrier")) ownerCarrierId = "01_carrier";
    else if (!existingIds.has("00_carrier")) ownerCarrierId = "00_carrier";
    else {
      let seq = 2;
      while (existingIds.has("carrier_" + seq)) seq += 1;
      ownerCarrierId = "carrier_" + seq;
    }
    const existingPrefixes = new Set(ownerProviders.map((pr) => pr.prefix));
    let carrierPrefix = detectedCarrierPrefix || "[Carrier] ";
    if (existingPrefixes.has(carrierPrefix)) {
      carrierPrefix = "[Carrier] ";
      let seq = 1;
      while (existingPrefixes.has(carrierPrefix)) {
        seq += 1;
        carrierPrefix = "[Carrier-" + seq + "] ";
      }
    }
    ownerProviders.unshift({
      id: ownerCarrierId,
      name: "主载体订阅（路由器内联）",
      url: "https://carrier.local.invalid/inline-pulled",
      ua: DEFAULT_UA,
      interval: DEFAULT_INTERVAL,
      prefix: carrierPrefix,
      excludeFilter: ""
    });
    warnings.push(
      "检测到顶层内联 proxies（" + inlineProxyCount + " 个节点）与 " + Object.keys(effectiveDoc.hosts).length +
      " 条 hosts，已提取至内存 carrierYaml 并创建占位主订阅 " + ownerCarrierId + "；重新生成将完整保留内联节点与 hosts"
    );
  }

  // 纯 provider 模式下保留非回环的 extraHosts / extraProxyDns 到主用户首个 HTTP provider（确保往返不丢失）
  if (inlineProxyCount === 0 && ownerProviders.length > 0) {
    const cleanHosts = {};
    for (const [hk, hv] of Object.entries(effectiveDoc.hosts)) {
      if (typeof hv === "string" && hv.trim()) cleanHosts[hk] = hv.trim();
      else if (Array.isArray(hv) && hv.length > 0) cleanHosts[hk] = hv.map(String);
    }
    if (Object.keys(cleanHosts).length > 0) {
      ownerProviders[0].extraHosts = cleanHosts;
    }
    const rawPol = effectiveDoc.dns && effectiveDoc.dns["proxy-server-nameserver-policy"];
    if (rawPol && typeof rawPol === "object" && !Array.isArray(rawPol)) {
      const cleanPol = {};
      for (const [pk, pv] of Object.entries(rawPol)) {
        const nonLoop = toStringArray(pv).filter((s) => !isLoopbackDnsServer(s));
        if (nonLoop.length > 0) cleanPol[pk] = nonLoop;
      }
      if (Object.keys(cleanPol).length > 0) {
        ownerProviders[0].extraProxyDns = cleanPol;
      }
    }
  }

  // 8) 分类 proxy-groups：识别每个成员的 use 引用、regions、customGroups（兼容新版 [用户名] 前缀与旧版无前缀/👤 入口）
  const memberGroupPrefixes = new Map();
  const usedDisplayPrefixes = new Set();
  for (const m of rawMembers) {
    const disp = m.name || m.id;
    const primary = "[" + disp + "] ";
    const disambig = "[" + disp + "·" + m.id + "] ";
    const list = [disambig];
    if (!usedDisplayPrefixes.has(primary)) {
      list.push(primary);
      usedDisplayPrefixes.add(primary);
    }
    memberGroupPrefixes.set(m.id, list);
  }

  const rootProviderIds = new Set(ownerProviders.map((pr) => pr.id));
  if (ownerCustomNodes.length > 0) rootProviderIds.add("p_custom");

  const memberUsedRootProviders = new Map();
  const memberMatchedGroups = new Map();
  const ownerMatchedGroups = [];

  for (const g of effectiveDoc.proxyGroups) {
    const gName = String(g && g.name != null ? g.name : "").trim();
    if (!gName) continue;
    let matchedMember = null;
    // 先匹配带 id 消歧的精确前缀（防止同名成员互相抢占）
    for (const m of rawMembers) {
      const disp = m.name || m.id;
      const disambig = "[" + disp + "·" + m.id + "] ";
      if (gName === "👤 " + disp + " (" + m.id + ") · 节点选择" || gName.startsWith(disambig)) {
        matchedMember = m;
        break;
      }
    }
    if (!matchedMember) {
      for (const m of rawMembers) {
        const disp = m.name || m.id;
        const prefixes = memberGroupPrefixes.get(m.id) || [];
        if (
          gName === "👤 " + disp + " · 节点选择" ||
          prefixes.some((pref) => gName.startsWith(pref))
        ) {
          matchedMember = m;
          break;
        }
      }
    }
    if (matchedMember && matchedMember.role !== "owner") {
      if (!memberMatchedGroups.has(matchedMember.id)) memberMatchedGroups.set(matchedMember.id, []);
      memberMatchedGroups.get(matchedMember.id).push(g);
      const usedList = toStringArray(g.use).filter((pid) => rootProviderIds.has(pid));
      if (usedList.length > 0) {
        if (!memberUsedRootProviders.has(matchedMember.id)) memberUsedRootProviders.set(matchedMember.id, []);
        memberUsedRootProviders.get(matchedMember.id).push.apply(memberUsedRootProviders.get(matchedMember.id), usedList);
      }
    } else {
      ownerMatchedGroups.push(g);
      const usedList = toStringArray(g.use).filter((pid) => rootProviderIds.has(pid));
      if (usedList.length > 0) {
        if (!memberUsedRootProviders.has(ownerMeta.id)) memberUsedRootProviders.set(ownerMeta.id, []);
        memberUsedRootProviders.get(ownerMeta.id).push.apply(memberUsedRootProviders.get(ownerMeta.id), usedList);
      }
    }
  }

  // 9) 分类 rule-providers（内置 4 项 / 共享自定义 / 成员命名空间，并清洗 imp_* 与非法字符名以通过二次校验）
  const rpKeys = Object.keys(effectiveDoc.ruleProviders);
  const builtinRuleProviders = {};
  for (const bid of BUILTIN_RULE_PROVIDER_IDS) {
    builtinRuleProviders[bid] = rpKeys.length === 0 ? true : hasOwn(effectiveDoc.ruleProviders, bid);
  }
  const sharedCustomRpMap = new Map();
  const sharedRpRenameMap = new Map();
  const sharedUsedRpNames = new Set(BUILTIN_RULE_PROVIDER_IDS);
  const memberNsRpMap = new Map();
  const memberRpRenameMaps = new Map();
  const memberUsedRpNames = new Map();

  for (const [rpName, rpDef] of Object.entries(effectiveDoc.ruleProviders)) {
    if (BUILTIN_RULE_PROVIDER_IDS.indexOf(rpName) >= 0) continue;
    const nsMatch = matchNamespacedKey(rpName, allMemberIds);
    if (nsMatch && memberIdSet.has(nsMatch.memberId)) {
      if (!memberNsRpMap.has(nsMatch.memberId)) memberNsRpMap.set(nsMatch.memberId, []);
      if (!memberRpRenameMaps.has(nsMatch.memberId)) memberRpRenameMaps.set(nsMatch.memberId, new Map());
      if (!memberUsedRpNames.has(nsMatch.memberId)) memberUsedRpNames.set(nsMatch.memberId, new Set(BUILTIN_RULE_PROVIDER_IDS));
      const safeName = sanitizePulledRuleProviderName(nsMatch.origId, memberUsedRpNames.get(nsMatch.memberId));
      if (safeName !== nsMatch.origId) memberRpRenameMaps.get(nsMatch.memberId).set(nsMatch.origId, safeName);
      memberNsRpMap.get(nsMatch.memberId).push(toForgeCustomRuleProvider(safeName, rpDef));
    } else {
      const safeName = sanitizePulledRuleProviderName(rpName, sharedUsedRpNames);
      if (safeName !== rpName) sharedRpRenameMap.set(rpName, safeName);
      sharedCustomRpMap.set(safeName, toForgeCustomRuleProvider(safeName, rpDef));
    }
  }

  const inlineProxyNameSet = new Set(
    effectiveDoc.proxies.map((n) => (n && n.name != null ? String(n.name).trim() : "")).filter(Boolean)
  );

  // 10) 还原 owner 地区、自定义分组、规则与自定义规则集（自动兼容带 [用户名] 前缀与历史无前缀配置）
  const ownerSubLines = toStringArray(effectiveDoc.subRules["user_" + ownerMeta.id] || effectiveDoc.subRules[ownerMeta.id]);
  const ownerRawRules = ownerSubLines.length > 0 ? ownerSubLines : effectiveDoc.rules;
  const ownerPrefixes = memberGroupPrefixes.get(ownerMeta.id) || [];

  const ownerDetectedRegions = [];
  const ownerCustomGroups = [];
  const ownerEntryGroup = ownerMatchedGroups.find((g) => {
    const rawGn = String(g && g.name || "").trim();
    return stripMemberGroupPrefix(rawGn, ownerPrefixes) === ENTRY_GROUP_LABEL;
  });
  const ownerEntryProxiesSet = new Set(toStringArray(ownerEntryGroup && ownerEntryGroup.proxies));

  const ownerAllProvIds = ownerProviders.map((pr) => pr.id).concat(ownerCustomNodes.length > 0 ? ["p_custom"] : []);
  const ownerCandidateGroupNames = new Set([ENTRY_GROUP_LABEL]);
  for (const g of ownerMatchedGroups) {
    const rawGn = String(g && g.name != null ? g.name : "").trim();
    const gn = stripMemberGroupPrefix(rawGn, ownerPrefixes);
    if (!gn || gn === INFO_GROUP_LABEL) continue;
    if (hasOwn(REGION_LABEL_TO_CODE, gn)) ownerDetectedRegions.push(REGION_LABEL_TO_CODE[gn]);
    ownerCandidateGroupNames.add(gn);
  }
  const skippedFlattenedOwnerGroups = [];
  for (const g of ownerMatchedGroups) {
    const rawGn = String(g && g.name != null ? g.name : "").trim();
    const gn = stripMemberGroupPrefix(rawGn, ownerPrefixes);
    if (!gn || gn === ENTRY_GROUP_LABEL || gn === OTHER_GROUP_LABEL || gn === INFO_GROUP_LABEL) continue;
    if (hasOwn(REGION_LABEL_TO_CODE, gn)) continue;
    if (hasForgeMeta) {
      const rebuilt = reconstructCustomGroupFromYaml(
        g, gn, ownerMeta.id, true, ownerPrefixes, ownerEntryProxiesSet,
        ownerCarrierId, ownerAllProvIds, ownerCandidateGroupNames, inlineProxyNameSet
      );
      if (rebuilt) ownerCustomGroups.push(rebuilt);
      else skippedFlattenedOwnerGroups.push(gn);
    }
  }
  if (skippedFlattenedOwnerGroups.length > 0) {
    warnings.push(
      "检测到扁平化自定义分组（" + skippedFlattenedOwnerGroups.join(", ") +
      "）未保留原始筛选正则，已跳过重建并将相关规则目标映射回 " + ENTRY_GROUP_LABEL
    );
  }

  const ownerHasExactRegions = ownerDetectedRegions.length > 0 || Boolean(hasForgeMeta && ownerEntryGroup);
  const ownerAllowedTargets = new Set([ENTRY_GROUP_LABEL]);
  if (ownerHasExactRegions) {
    for (const code of dedupe(ownerDetectedRegions)) ownerAllowedTargets.add(REGIONS[code].label);
    if (ownerDetectedRegions.length > 0) ownerAllowedTargets.add(OTHER_GROUP_LABEL);
  } else {
    ownerAllowedTargets.add(OTHER_GROUP_LABEL);
    for (const code of REGION_ORDER) ownerAllowedTargets.add(REGIONS[code].label);
  }
  if (hasForgeMeta) {
    for (const cg of ownerCustomGroups) ownerAllowedTargets.add(cg.name);
  }

  const remappedOwnerTargets = new Set();
  const ownerRuleItems = buildRuleItemsFromLines(ownerRawRules, ownerAllowedTargets, remappedOwnerTargets, ownerPrefixes, sharedRpRenameMap);
  if (remappedOwnerTargets.size > 0) {
    warnings.push(
      "主用户规则中包含外部自定义策略组（" + Array.from(remappedOwnerTargets).join(", ") +
      "），已映射回 " + ENTRY_GROUP_LABEL
    );
  }

  // 收集主用户规则引用的共享自定义 rule-providers（含 AND/OR/NOT 内嵌 RULE-SET）
  const ownerReferencedRps = new Set();
  for (const item of ownerRuleItems) {
    const parsed = parseRuleLine(item.raw);
    if (!parsed || parsed.error) continue;
    if (parsed.type === "RULE-SET") {
      ownerReferencedRps.add(parsed.content.trim());
    } else if (parsed.type === "AND" || parsed.type === "OR" || parsed.type === "NOT") {
      rewriteNestedRuleSets(parsed.content, (ref) => {
        ownerReferencedRps.add(String(ref || "").trim());
        return ref;
      });
    }
  }
  const ownerCustomRuleProviders = [];
  for (const [rpName, rpObj] of sharedCustomRpMap.entries()) {
    if (ownerReferencedRps.has(rpName) || ownerSubLines.length === 0) {
      ownerCustomRuleProviders.push(rpObj);
    }
  }

  function buildMemberImportedProject(m, impProvs, impNodes, mGroups, prefixes, memberSubLines, effectiveImportMode) {
    const impProj = defaultProject();
    impProj.providers = impProvs;
    impProj.customNodes = impNodes;

    if (effectiveImportMode === "full") {
      const detectedRegions = [];
      let hasInfoGroup = false;
      const entryGroupObj = mGroups.find((g) => {
        const gn = String(g && g.name || "").trim();
        return prefixes.some((pref) => gn === pref + ENTRY_GROUP_LABEL) || stripMemberGroupPrefix(gn, prefixes) === ENTRY_GROUP_LABEL;
      });
      const entryProxiesSet = new Set(toStringArray(entryGroupObj && entryGroupObj.proxies));
      const candidateNames = new Set([ENTRY_GROUP_LABEL]);
      for (const g of mGroups) {
        const gn = String(g && g.name || "").trim();
        const stripped = stripMemberGroupPrefix(gn, prefixes);
        if (!stripped || stripped === INFO_GROUP_LABEL) continue;
        if (hasOwn(REGION_LABEL_TO_CODE, stripped)) detectedRegions.push(REGION_LABEL_TO_CODE[stripped]);
        candidateNames.add(stripped);
      }

      const customGroups = [];
      const memberAllProvIds = impProvs.map((pr) => pr.id).concat(impNodes.length > 0 ? ["p_custom"] : []);
      for (const g of mGroups) {
        const gn = String(g && g.name || "").trim();
        const stripped = stripMemberGroupPrefix(gn, prefixes);
        if (stripped === ENTRY_GROUP_LABEL || stripped === OTHER_GROUP_LABEL) continue;
        if (stripped === INFO_GROUP_LABEL) {
          hasInfoGroup = true;
          continue;
        }
        if (hasOwn(REGION_LABEL_TO_CODE, stripped)) continue;
        if (gn !== stripped || m.role === "owner") {
          const rebuilt = reconstructCustomGroupFromYaml(
            g, stripped, m.id, false, prefixes, entryProxiesSet,
            "", memberAllProvIds, candidateNames, inlineProxyNameSet
          );
          if (rebuilt) customGroups.push(rebuilt);
        }
      }

      if (detectedRegions.length > 0) impProj.regions = dedupe(detectedRegions);
      else if (hasForgeMeta && entryGroupObj) impProj.regions = [];
      impProj.infoGroup = hasInfoGroup;
      impProj.customGroups = customGroups;

      const memberAllowedTargets = new Set([ENTRY_GROUP_LABEL]);
      for (const code of impProj.regions) memberAllowedTargets.add(REGIONS[code].label);
      if (impProj.regions.length > 0) memberAllowedTargets.add(OTHER_GROUP_LABEL);
      for (const cg of customGroups) memberAllowedTargets.add(cg.name);

      const combinedRpRename = new Map(sharedRpRenameMap);
      const localRpRename = memberRpRenameMaps.get(m.id);
      if (localRpRename) {
        for (const [k, v] of localRpRename.entries()) combinedRpRename.set(k, v);
      }

      const remappedMemberTargets = new Set();
      const rewrittenMemberLines = [];
      for (const line of memberSubLines) {
        const rw = rewriteMemberRuleForImported(line, prefixes, m.id, memberAllowedTargets, remappedMemberTargets, combinedRpRename);
        if (rw) rewrittenMemberLines.push(rw);
      }
      if (remappedMemberTargets.size > 0) {
        warnings.push(
          "成员 " + JSON.stringify(m.name || m.id) + " 的规则包含未识别目标（" +
          Array.from(remappedMemberTargets).join(", ") + "），已映射回 " + ENTRY_GROUP_LABEL
        );
      }

      if (rewrittenMemberLines.length > 0) {
        impProj.rules.items = buildRuleItemsFromLines(rewrittenMemberLines, memberAllowedTargets, remappedMemberTargets, [], combinedRpRename);
      }

      const memberCustomRps = (memberNsRpMap.get(m.id) || []).slice();
      const existingMemberRpNames = new Set(memberCustomRps.map((r) => r.name));
      const memberBuiltinMap = {};
      for (const bid of BUILTIN_RULE_PROVIDER_IDS) memberBuiltinMap[bid] = builtinRuleProviders[bid];

      const collectMemberRpRef = (rpRef) => {
        if (BUILTIN_RULE_PROVIDER_IDS.indexOf(rpRef) >= 0) {
          memberBuiltinMap[rpRef] = true;
        } else if (!existingMemberRpNames.has(rpRef) && sharedCustomRpMap.has(rpRef)) {
          memberCustomRps.push(sharedCustomRpMap.get(rpRef));
          existingMemberRpNames.add(rpRef);
        }
      };
      for (const item of impProj.rules.items) {
        const parsed = parseRuleLine(item.raw);
        if (!parsed || parsed.error) continue;
        if (parsed.type === "RULE-SET") {
          collectMemberRpRef(parsed.content.trim());
        } else if (parsed.type === "AND" || parsed.type === "OR" || parsed.type === "NOT") {
          rewriteNestedRuleSets(parsed.content, (ref) => {
            collectMemberRpRef(String(ref || "").trim());
            return ref;
          });
        }
      }
      impProj.builtinRuleProviders = memberBuiltinMap;
      impProj.customRuleProviders = memberCustomRps;
    }

    return normalizeProject(impProj);
  }

  // 11) 组装最终 Nikki members（含主用户及普通成员 importedProject 完整还原）
  const finalMembers = [];
  let totalRuleCount = ownerRuleItems.length;

  for (const m of rawMembers) {
    const devices = memberDevicesMap.get(m.id) || [];
    const impProvs = memberImportedProviders.get(m.id) || [];
    const impNodes = memberImportedCustomNodes.get(m.id) || [];
    const hasImportedData = impProvs.length > 0 || impNodes.length > 0;
    const mGroups = m.role === "owner" ? ownerMatchedGroups : (memberMatchedGroups.get(m.id) || []);
    const prefixes = memberGroupPrefixes.get(m.id) || [];

    if (m.role === "owner") {
      if (hasImportedData) {
        const effectiveOwnerImportMode = m.importMode === "providers-only" ? "providers-only" : "full";
        const ownerMember = {
          id: m.id,
          name: m.name || "我",
          role: "owner",
          enabled: m.enabled !== false,
          devices,
          providers: [],
          groupPreset: "owner-full",
          rulePreset: "owner-full",
          includeDirectToggle: m.includeDirectToggle !== false,
          importMode: effectiveOwnerImportMode,
          importedProject: buildMemberImportedProject(m, impProvs, impNodes, mGroups, prefixes, ownerSubLines, effectiveOwnerImportMode)
        };
        if (m.sourceProfileName) ownerMember.sourceProfileName = m.sourceProfileName;
        finalMembers.push(ownerMember);
        continue;
      }

      let ownerProvIds = dedupe(memberUsedRootProviders.get(m.id) || []);
      if (ownerProvIds.length === 0) {
        // 启发式兜底：未在非主用户组中独占的根订阅全部归 owner
        const claimedByOthers = new Set();
        for (const [otherId, pids] of memberUsedRootProviders.entries()) {
          if (otherId !== m.id) {
            for (const pid of pids) claimedByOthers.add(pid);
          }
        }
        for (const pr of ownerProviders) {
          if (!claimedByOthers.has(pr.id)) ownerProvIds.push(pr.id);
        }
        if (ownerCustomNodes.length > 0 && !claimedByOthers.has("p_custom")) {
          ownerProvIds.push("p_custom");
        }
      }
      if (ownerCarrierId && ownerProvIds.indexOf(ownerCarrierId) < 0) {
        ownerProvIds.unshift(ownerCarrierId);
      }
      const ownerMember = {
        id: m.id,
        name: m.name || "我",
        role: "owner",
        enabled: m.enabled !== false,
        devices,
        providers: dedupe(ownerProvIds),
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: m.includeDirectToggle !== false
      };
      if (m.sourceProfileName) ownerMember.sourceProfileName = m.sourceProfileName;
      finalMembers.push(ownerMember);
      continue;
    }

    // 非主用户成员
    const memberSubLines = toStringArray(effectiveDoc.subRules["user_" + m.id] || effectiveDoc.subRules[m.id]);
    totalRuleCount += memberSubLines.length;

    const hasPrefixedRegions = mGroups.some((g) => {
      const gn = String(g && g.name || "").trim();
      const stripped = stripMemberGroupPrefix(gn, prefixes);
      return hasOwn(REGION_LABEL_TO_CODE, stripped);
    });

    const hasFullImportSignals = mGroups.some((g) => {
      const gn = String(g && g.name || "").trim();
      const stripped = stripMemberGroupPrefix(gn, prefixes);
      if (stripped === INFO_GROUP_LABEL) return true;
      return stripped !== gn &&
        stripped !== ENTRY_GROUP_LABEL &&
        stripped !== OTHER_GROUP_LABEL &&
        !hasOwn(REGION_LABEL_TO_CODE, stripped);
    }) || (memberNsRpMap.get(m.id) || []).length > 0;

    const effectiveImportMode = hasImportedData
      ? (m.importMode === "providers-only" ? "providers-only" : (m.importMode === "full" || hasFullImportSignals ? "full" : "providers-only"))
      : "";

    const memberObj = {
      id: m.id,
      name: m.name || m.id,
      role: "member",
      enabled: m.enabled !== false,
      devices,
      providers: hasImportedData ? [] : dedupe(memberUsedRootProviders.get(m.id) || []),
      groupPreset: NIKKI_MEMBER_GROUP_PRESETS.indexOf(m.groupPreset) >= 0
        ? m.groupPreset
        : (hasPrefixedRegions ? "regions" : "simple"),
      rulePreset: NIKKI_MEMBER_RULE_PRESETS.indexOf(m.rulePreset) >= 0
        ? m.rulePreset
        : inferMemberRulePreset(memberSubLines),
      includeDirectToggle: m.includeDirectToggle !== false
    };
    if (m.sourceProfileName) memberObj.sourceProfileName = m.sourceProfileName;

    if (hasImportedData) {
      memberObj.importMode = effectiveImportMode;
      memberObj.importedProject = buildMemberImportedProject(m, impProvs, impNodes, mGroups, prefixes, memberSubLines, effectiveImportMode);
    }

    finalMembers.push(memberObj);
  }

  const normalizedNikki = normalizeNikkiConfig(
    {
      enabled: true,
      profileMode: isMixinMode ? "mixin" : "standalone",
      proxyMode,
      dnsListenPort,
      ipv6,
      routerProxy,
      disableFlowOffload,
      lowMemory,
      fallbackAction,
      profileFileName: resolvedFileName,
      members: finalMembers
    },
    { providers: ownerProviders, customNodes: ownerCustomNodes }
  );

  const totalDeviceCount = normalizedNikki.members.reduce(
    (sum, m) => sum + (Array.isArray(m.devices) ? m.devices.length : 0),
    0
  );
  const totalProviderCount =
    Object.keys(effectiveDoc.proxyProviders).length +
    (inlineProxyCount > 0 ? 1 : 0);

  return {
    ok: true,
    hasForgeMeta,
    nikki: normalizedNikki,
    ownerProjectPatch: {
      providers: ownerProviders,
      carrierProvider: ownerCarrierId,
      customNodes: ownerCustomNodes,
      customRuleProviders: ownerCustomRuleProviders,
      builtinRuleProviders,
      ruleItems: ownerRuleItems,
      regions: ownerDetectedRegions.length > 0
        ? dedupe(ownerDetectedRegions)
        : (hasForgeMeta && ownerEntryGroup ? [] : undefined),
      customGroups: ownerCustomGroups.length > 0 ? ownerCustomGroups : undefined
    },
    carrierYaml,
    summary: {
      memberCount: normalizedNikki.members.length,
      deviceCount: totalDeviceCount,
      providerCount: totalProviderCount,
      inlineProxyCount,
      hostsCount: Object.keys(effectiveDoc.hosts).length,
      ruleProviderCount: Object.keys(effectiveDoc.ruleProviders).length,
      ruleCount: totalRuleCount,
      warnings: dedupe(warnings)
    }
  };
}
