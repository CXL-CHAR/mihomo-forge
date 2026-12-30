// ============================================================
// Mihomo Forge — 引擎模块 08：Nikki 路由器与多人隔离模式渲染、部署与自检
// 纯函数、零外部依赖（Node / 浏览器共用）
// ============================================================
import {
  VERSION, REGIONS, OTHER_GROUP_LABEL, ENTRY_GROUP_LABEL, INFO_GROUP_LABEL,
  DEFAULT_EXCLUDE_FILTER, INFO_FILTER, TEST_URL,
  CUSTOM_GROUP_TYPES, CUSTOM_GROUP_BUILTIN_PROXIES, CUSTOM_GROUP_LB_STRATEGIES,
  CUSTOM_GROUP_LB_STRATEGY_DEFAULT, CUSTOM_GROUP_INTERVAL, CUSTOM_GROUP_TOLERANCE,
  DEFAULT_DNS_CN, DEFAULT_DNS_FOREIGN, DEFAULT_BOOTSTRAP_DNS,
  DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER, DEFAULT_FAKE_IP_FILTER, DEFAULT_SNIFFER_LINES,
  RULE_PROVIDER_DEFS, RESERVED_YAML_WORDS, NIKKI_FALLBACK_ACTIONS, DEFAULT_NIKKI_DNS_PORT
} from "./01-constants.mjs";
import {
  q, safeYamlKey, renderDnsEntry, yamlScalar, renderPort, renderInterval, dedupe, hasOwn,
  selectedRegionCodes, effectiveRegex, unionExcludeFilter, customGroupsOf,
  providerExcludeFilter, ruleProviderUrl, ruleProviderPath, parseImportedRuleProviderBlocks,
  parseRuleLine, splitRuleSegments, rewriteTargetIndex, rewriteNestedRuleSets,
  compileFilter, splitLines, indentOf, isTopLevelKeyLine, stripInlineComment,
  unquoteYaml, findTopLevelBlock, isIpLiteral, isLoopbackDnsServer, extractDnsServerHost,
  fakeIpFilterCovers
} from "./02-helpers.mjs";
import { normalizeProject, normalizeNikkiConfig, enabledBuiltinRuleProviders } from "./04-normalize.mjs";
import {
  collectRuleLines,
  normalizeLogLevel,
  buildDomainAliasMap,
  expandProxyServerFromHosts,
  renderFlattenedProxyBlock,
  mergeHostsMaps,
  mergeProxyDnsMaps,
  collectDirectHostsFromPolicy,
  buildCustomNodeObject
} from "./06-render.mjs";
import { parseClashYamlNodes } from "./07-nodes.mjs";

// ============================================================
// §1 通用时间 / YAML / 镜像工具
// ============================================================

function resolveNow(value) {
  if (value === undefined || value === null) return new Date();
  if (value instanceof Date) {
    const d = new Date(value.getTime());
    if (Number.isNaN(d.getTime())) throw new Error("options.now 不是合法时间");
    return d;
  }
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new Error("options.now 不是合法时间: " + String(value));
  return d;
}

function geoxBaseUrl(ruleSource) {
  const base = ruleSource && typeof ruleSource === "object" ? String(ruleSource.base || "fastly") : "fastly";
  if (base === "jsdelivr") return "https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/";
  if (base === "github") return "https://github.com/MetaCubeX/meta-rules-dat/releases/latest/download/";
  return "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/";
}

function isStrictPlainString(s) {
  if (s === "") return false;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(s)) return false;
  if (RESERVED_YAML_WORDS.test(s)) return false;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return false;
  if (/^0[xXoObB][0-9a-fA-F_]+$/.test(s)) return false;
  if (/^(?:\.?inf|\.?nan)$/i.test(s)) return false;
  return true;
}

function safeYamlScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : q(String(value));
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return isStrictPlainString(value) ? value : q(value);
  return yamlScalar(value);
}

function renderYamlEntryLines(key, value, indent) {
  const kStr = safeYamlKey(key);
  if (Array.isArray(value)) {
    if (value.length === 0) return [indent + kStr + ": []"];
    const lines = [indent + kStr + ":"];
    for (const item of value) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const keys = Object.keys(item);
        if (keys.length === 0) {
          lines.push(indent + "  - {}");
        } else {
          const firstLines = renderYamlEntryLines(keys[0], item[keys[0]], indent + "    ");
          lines.push(indent + "  - " + firstLines[0].slice((indent + "    ").length));
          for (let f = 1; f < firstLines.length; f++) lines.push(firstLines[f]);
          for (let j = 1; j < keys.length; j++) {
            lines.push.apply(lines, renderYamlEntryLines(keys[j], item[keys[j]], indent + "    "));
          }
        }
      } else if (Array.isArray(item)) {
        lines.push(indent + "  - " + JSON.stringify(item));
      } else {
        lines.push(indent + "  - " + safeYamlScalar(item));
      }
    }
    return lines;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 0) return [indent + kStr + ": {}"];
    const lines = [indent + kStr + ":"];
    for (const child of keys) {
      lines.push.apply(lines, renderYamlEntryLines(child, value[child], indent + "  "));
    }
    return lines;
  }
  return [indent + kStr + ": " + safeYamlScalar(value)];
}

function renderProxyItemLines(node, baseIndent) {
  const inner = baseIndent + "  ";
  const lines = [
    baseIndent + "- name: " + safeYamlScalar(node.name == null ? "" : String(node.name)),
    inner + "type: " + safeYamlScalar(node.type == null ? "" : String(node.type)),
    inner + "server: " + safeYamlScalar(node.server == null ? "" : String(node.server)),
    inner + "port: " + renderPort(node.port)
  ];
  const advanced = node.advanced && typeof node.advanced === "object" && !Array.isArray(node.advanced)
    ? node.advanced
    : null;
  const overridden = new Set(advanced ? Object.keys(advanced) : []);
  for (const key of Object.keys(node)) {
    if (key === "name" || key === "type" || key === "server" || key === "port" || key === "advanced") continue;
    if (overridden.has(key)) continue;
    if (node[key] === undefined) continue;
    lines.push.apply(lines, renderYamlEntryLines(key, node[key], inner));
  }
  if (advanced) {
    for (const key of Object.keys(advanced)) {
      if (key === "name" || key === "type" || key === "server" || key === "port") continue;
      if (advanced[key] === undefined) continue;
      lines.push.apply(lines, renderYamlEntryLines(key, advanced[key], inner));
    }
  }
  return lines;
}

function isSafeDnsFragmentOutbound(name) {
  const s = String(name == null ? "" : name).trim();
  return Boolean(s) && !/[#&=%\r\n]/.test(s);
}

function dnsServerHasExplicitOutbound(rawServer) {
  const s = String(rawServer == null ? "" : rawServer).trim();
  const hashIdx = s.indexOf("#");
  if (hashIdx < 0) return false;
  const frag = s.slice(hashIdx + 1).trim();
  if (!frag) return false;
  if (/^https?:\/\//i.test(s)) {
    return frag.split("&").some((part) => {
      const t = part.trim();
      return Boolean(t) && t.indexOf("=") < 0;
    });
  }
  return true;
}

function attachDnsProxyOutbound(rawServer, outboundName) {
  const s = String(rawServer == null ? "" : rawServer).trim();
  const target = String(outboundName == null ? "" : outboundName).trim();
  if (!s || !target || !isSafeDnsFragmentOutbound(target)) return s;
  if (/^(?:system|dhcp:\/\/|rcode:\/\/)/i.test(s)) return s;
  if (dnsServerHasExplicitOutbound(s)) return s;
  const hashIdx = s.indexOf("#");
  if (hashIdx >= 0) {
    const frag = s.slice(hashIdx + 1).trim();
    return frag ? (s + "&" + target) : (s.slice(0, hashIdx) + "#" + target);
  }
  return s + "#" + target;
}

function extractDnsServerEndpoint(rawServer) {
  let s = String(rawServer == null ? "" : rawServer).trim();
  const hashIdx = s.indexOf("#");
  if (hashIdx >= 0) s = s.slice(0, hashIdx).trim();
  if (!s || /^(?:system|dhcp:\/\/|rcode:\/\/)/i.test(s)) return null;
  s = s.replace(/^[a-z0-9+.-]+:\/\//i, "");
  s = s.split(/[\/?]/)[0].trim();
  const atIdx = s.lastIndexOf("@");
  if (atIdx >= 0) s = s.slice(atIdx + 1).trim();
  if (!s) return null;
  if (s.charAt(0) === "[") {
    const closeIdx = s.indexOf("]");
    const v6 = (closeIdx > 1 ? s.slice(1, closeIdx) : s.slice(1)).trim().toLowerCase();
    return v6 ? { type: "ipv6", host: v6 } : null;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(s)) {
    return { type: "ipv4", host: s.replace(/:\d+$/, "") };
  }
  if (s.indexOf(":") >= 0 && !/^[^:]+:\d+$/.test(s)) {
    return { type: "ipv6", host: s.toLowerCase() };
  }
  const host = s.replace(/:\d+$/, "").replace(/\.+$/, "").toLowerCase();
  if (!host || host === "localhost") return null;
  if (isIpLiteral(host)) return { type: host.indexOf(":") >= 0 ? "ipv6" : "ipv4", host };
  return { type: "domain", host };
}

function buildForeignDnsFallbackRules(servers, outboundName) {
  const target = String(outboundName == null ? "" : outboundName).trim();
  if (!target || !Array.isArray(servers)) return [];
  const rules = [];
  for (const srv of servers) {
    if (dnsServerHasExplicitOutbound(srv)) continue;
    const ep = extractDnsServerEndpoint(srv);
    if (!ep) continue;
    if (ep.type === "ipv4") rules.push("IP-CIDR," + ep.host + "/32," + target + ",no-resolve");
    else if (ep.type === "ipv6") rules.push("IP-CIDR6," + ep.host + "/128," + target + ",no-resolve");
    else rules.push("DOMAIN," + ep.host + "," + target);
  }
  return dedupe(rules);
}

function resolveNikkiForeignDnsProxyGroup(compiledPlan) {
  const plans = compiledPlan && Array.isArray(compiledPlan.memberPlans) ? compiledPlan.memberPlans : [];
  for (const plan of plans) {
    if (plan && plan.member && plan.member.enabled === true && plan.member.role === "owner" && plan.hasProxySource && plan.entryGroupName) {
      return plan.entryGroupName;
    }
  }
  for (const plan of plans) {
    if (plan && plan.member && plan.member.enabled === true && plan.hasProxySource && plan.entryGroupName) {
      return plan.entryGroupName;
    }
  }
  return "";
}

function buildNikkiDnsBlock(cfg) {
  const cleanDirectDns = dedupe(
    (Array.isArray(cfg.dnsCn) ? cfg.dnsCn : DEFAULT_DNS_CN)
      .filter((s) => typeof s === "string" && s.trim() && !isLoopbackDnsServer(s))
  );
  const directNameservers = cleanDirectDns.length > 0 ? cleanDirectDns : DEFAULT_DNS_CN.slice();
  const foreignProxyGroup = String(cfg.foreignDnsProxyGroup || "").trim();
  const respectRules = Boolean(foreignProxyGroup);
  const fallbackAction = cfg.fallbackAction === "REJECT" ? "REJECT" : "DIRECT";

  let effectiveForeignDns;
  let foreignDnsFallbackRules = [];
  if (!respectRules) {
    effectiveForeignDns = directNameservers.slice();
  } else if (isSafeDnsFragmentOutbound(foreignProxyGroup)) {
    effectiveForeignDns = cfg.dnsForeign.map((addr) => attachDnsProxyOutbound(addr, foreignProxyGroup));
  } else {
    effectiveForeignDns = cfg.dnsForeign.slice();
    foreignDnsFallbackRules = buildForeignDnsFallbackRules(cfg.dnsForeign, foreignProxyGroup);
  }

  const cnOutbound = respectRules ? "DIRECT" : "";
  const effectiveCnPolicyDns = cnOutbound
    ? cfg.dnsCn.map((addr) => attachDnsProxyOutbound(addr, cnOutbound))
    : cfg.dnsCn.slice();
  const effectiveMainDns = cnOutbound
    ? cfg.mainNameservers.map((addr) => attachDnsProxyOutbound(addr, cnOutbound))
    : cfg.mainNameservers.slice();

  const dnsLines = [
    "dns:",
    "  enable: true",
    "  listen: " + q("[::]:" + cfg.dnsPort),
    "  ipv6: " + cfg.ipv6Flag,
    "  prefer-h3: true",
    "  enhanced-mode: " + cfg.enhancedMode,
    "  fake-ip-range: " + cfg.fakeIpRange,
    "  respect-rules: " + (respectRules ? "true" : "false")
  ];
  if (cfg.hasHosts) {
    dnsLines.push("  use-hosts: true");
  }
  if (
    hasDomainDnsServer(cfg.mergedPolicy, [
      cfg.proxyServerNameservers,
      directNameservers,
      effectiveMainDns,
      effectiveForeignDns
    ]) ||
    cfg.defaultNameservers.length > 0
  ) {
    dnsLines.push("  default-nameserver:");
    for (const addr of cfg.defaultNameservers) dnsLines.push("    - " + renderDnsEntry(addr, false));
  }
  if (String(cfg.fakeIpFilterMode || "").toLowerCase() === "whitelist") {
    dnsLines.push("  fake-ip-filter-mode: whitelist");
  }
  dnsLines.push("  fake-ip-filter:");
  for (const pat of cfg.fakeIpFilters) dnsLines.push("    - " + q(pat));

  dnsLines.push("  proxy-server-nameserver:");
  for (const addr of cfg.proxyServerNameservers) dnsLines.push("    - " + renderDnsEntry(addr, true));

  const policyLines = renderPolicyLines(cfg.mergedPolicy);
  if (policyLines.length > 0) dnsLines.push.apply(dnsLines, policyLines);

  dnsLines.push("  direct-nameserver:");
  for (const addr of directNameservers) dnsLines.push("    - " + renderDnsEntry(addr, false));
  dnsLines.push("  direct-nameserver-follow-policy: false");

  dnsLines.push("  nameserver-policy:");
  dnsLines.push('    "geosite:cn,private":');
  for (const addr of effectiveCnPolicyDns) dnsLines.push("      - " + renderDnsEntry(addr, false));
  dnsLines.push('    "geosite:geolocation-!cn":');
  for (const addr of effectiveForeignDns) dnsLines.push("      - " + renderDnsEntry(addr, true));

  dnsLines.push("  nameserver:");
  for (const addr of effectiveMainDns) dnsLines.push("    - " + renderDnsEntry(addr, false));

  return { dnsLines, foreignDnsFallbackRules, respectRules, fallbackAction };
}

// ============================================================
// §2 纯 JS 主载体 YAML 解析器（proxies / hosts / dns / rules）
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

function findFlowColon(pair, requireSpaceOrEnd) {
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
      const idx = findFlowColon(pair, false);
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

// 解析缩进式 YAML 映射段（兼容与父键同缩进或深缩进的 `- ` 列表项）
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
      if (indent <= top.indent) {
        stack.pop();
      } else {
        break;
      }
    }
    const top = stack[stack.length - 1];

    if (isListItem) {
      if (top.isArray && Array.isArray(top.container)) {
        const rest = trimmed.length > 1 ? trimmed.slice(1).trim() : "";
        if (rest !== "") top.container.push(parseYamlFlowValue(rest));
      }
      continue;
    }

    const colon = findFlowColon(trimmed, true);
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

function parseYamlSectionList(sectionLines) {
  const out = [];
  for (const line of sectionLines) {
    const cleaned = stripInlineComment(line).trim();
    if (!cleaned || !cleaned.startsWith("-")) continue;
    const item = cleaned.replace(/^-\s*/, "").trim();
    if (!item) continue;
    const val = unquoteYaml(item);
    if (val) out.push(String(val));
  }
  return out;
}

function tryParseJsonCarrier(text) {
  const s = String(text == null ? "" : text).trim();
  if (!s || s[0] !== "{") return null;
  try {
    const doc = JSON.parse(s);
    return doc && typeof doc === "object" && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

function parseCarrierYaml(text) {
  const raw = String(text == null ? "" : text);
  if (!raw.trim()) return { proxies: [], hosts: {}, dns: {}, rules: [] };

  const jsonDoc = tryParseJsonCarrier(raw);
  if (jsonDoc) {
    return {
      proxies: Array.isArray(jsonDoc.proxies) ? jsonDoc.proxies.filter((n) => n && typeof n === "object" && !Array.isArray(n)) : [],
      hosts: jsonDoc.hosts && typeof jsonDoc.hosts === "object" && !Array.isArray(jsonDoc.hosts) ? jsonDoc.hosts : {},
      dns: jsonDoc.dns && typeof jsonDoc.dns === "object" && !Array.isArray(jsonDoc.dns) ? jsonDoc.dns : {},
      rules: Array.isArray(jsonDoc.rules) ? jsonDoc.rules.filter((r) => typeof r === "string") : []
    };
  }

  const lines = splitLines(raw);
  const parsedNodes = parseClashYamlNodes(raw);
  const hostsLines = sliceTopLevelSection(lines, "hosts");
  const dnsLines = sliceTopLevelSection(lines, "dns");
  const rulesLines = sliceTopLevelSection(lines, "rules");

  return {
    proxies: Array.isArray(parsedNodes.nodes) ? parsedNodes.nodes : [],
    hosts: hostsLines.length ? parseYamlSectionMap(hostsLines) : {},
    dns: dnsLines.length ? parseYamlSectionMap(dnsLines) : {},
    rules: rulesLines.length ? parseYamlSectionList(rulesLines) : []
  };
}

// ============================================================
// §3 主载体节点筛选、前缀与 dialer-proxy 同步重命名
// ============================================================

function compileExcludeRegexList(pattern) {
  const src = String(pattern == null ? "" : pattern).trim();
  if (!src) return [];
  try {
    const compiled = compileFilter(src);
    return [compiled];
  } catch {
    const parts = src.split("`").filter(Boolean);
    const regs = [];
    for (const part of parts) {
      let body = part;
      let flags = "";
      if (body.startsWith("(?i)")) {
        flags = "i";
        body = body.slice(4);
      }
      try {
        regs.push(new RegExp(body, flags));
      } catch {
        // 忽略非法子表达式，避免中断渲染
      }
    }
    return regs;
  }
}

function processCarrierProxies(rawProxies, carrierProv, project) {
  if (!Array.isArray(rawProxies) || rawProxies.length === 0) return [];
  const excludePattern = carrierProv
    ? providerExcludeFilter(project, carrierProv)
    : (project.infoGroup !== false ? "" : DEFAULT_EXCLUDE_FILTER);
  const excludeRegs = compileExcludeRegexList(excludePattern);

  const kept = [];
  for (const node of rawProxies) {
    if (!node || typeof node !== "object" || Array.isArray(node)) continue;
    const nodeName = node.name == null ? "" : String(node.name);
    if (excludeRegs.some((re) => re.test(nodeName))) continue;
    kept.push(node);
  }

  const prefix = carrierProv ? String(carrierProv.prefix == null ? "" : carrierProv.prefix) : "";
  const renameMap = {};
  if (prefix) {
    for (const node of kept) {
      const orig = node.name == null ? "" : String(node.name);
      if (orig) {
        renameMap[orig] = orig.startsWith(prefix) ? orig : (prefix + orig);
      }
    }
  }

  return kept.map((node) => {
    const copy = JSON.parse(JSON.stringify(node));
    if (prefix && copy.name != null) {
      const orig = String(copy.name);
      if (orig && hasOwn(renameMap, orig)) copy.name = renameMap[orig];
    }
    if (prefix && typeof copy["dialer-proxy"] === "string" && hasOwn(renameMap, copy["dialer-proxy"])) {
      copy["dialer-proxy"] = renameMap[copy["dialer-proxy"]];
    }
    return copy;
  });
}

// ============================================================
// §4 Hosts、回环 DNS 端口重写与专属 DoH 合并
// ============================================================

function normalizeHostsObject(rawHosts) {
  const out = {};
  if (!rawHosts || typeof rawHosts !== "object" || Array.isArray(rawHosts)) return out;
  for (const rawKey of Object.keys(rawHosts)) {
    const k = String(rawKey == null ? "" : rawKey).trim();
    if (!k) continue;
    const v = rawHosts[rawKey];
    if (typeof v === "string") {
      const sv = v.trim();
      if (sv) out[k] = sv;
    } else if (Array.isArray(v)) {
      const list = dedupe(v.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean));
      if (list.length === 1) out[k] = list[0];
      else if (list.length > 1) out[k] = list;
    }
  }
  return out;
}

function rewriteLoopbackDnsEntry(entry, port) {
  const s = String(entry == null ? "" : entry).trim();
  if (!s || !isLoopbackDnsServer(s)) return s;
  const scheme = /^tcp:\/\//i.test(s) ? "tcp://" : "udp://";
  return scheme + "127.0.0.1:" + port;
}

function toStringArray(val) {
  if (Array.isArray(val)) return val.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean);
  if (typeof val === "string" && val.trim()) return [val.trim()];
  return [];
}

function hostValueHasNonIpCname(val) {
  const list = Array.isArray(val) ? val : [val];
  return list.some((item) => {
    if (typeof item !== "string") return false;
    const t = item.trim().replace(/^domain:/i, "");
    return t !== "" && !isIpLiteral(t);
  });
}

function collectCarrierDohDirectHosts(carrierRules, carrierDns) {
  if (!Array.isArray(carrierRules) || carrierRules.length === 0) return [];
  const dnsHosts = new Set();
  const psnList = toStringArray(carrierDns && carrierDns["proxy-server-nameserver"]);
  for (const srv of psnList) {
    const h = extractDnsServerHost(srv);
    if (h) dnsHosts.add(h);
  }
  const rawPol = carrierDns && carrierDns["proxy-server-nameserver-policy"];
  if (rawPol && typeof rawPol === "object" && !Array.isArray(rawPol)) {
    for (const k of Object.keys(rawPol)) {
      for (const srv of toStringArray(rawPol[k])) {
        const h = extractDnsServerHost(srv);
        if (h) dnsHosts.add(h);
      }
    }
  }
  if (dnsHosts.size === 0) return [];
  const out = [];
  for (const line of carrierRules) {
    const parsed = parseRuleLine(line);
    if (!parsed || parsed.error) continue;
    if (parsed.type === "DOMAIN" && parsed.target.toUpperCase() === "DIRECT") {
      const host = String(parsed.content || "").trim().replace(/\.+$/, "").toLowerCase();
      if (host && dnsHosts.has(host)) out.push(host);
    }
  }
  return dedupe(out);
}

function hasDomainDnsServer(policyMap, extraLists) {
  for (const k of Object.keys(policyMap || {})) {
    for (const srv of toStringArray(policyMap[k])) {
      if (extractDnsServerHost(srv)) return true;
    }
  }
  for (const list of extraLists || []) {
    for (const srv of list || []) {
      if (extractDnsServerHost(srv)) return true;
    }
  }
  return false;
}

function renderHostsLines(hostsMap) {
  const keys = Object.keys(hostsMap || {});
  if (keys.length === 0) return [];
  const lines = ["hosts:"];
  for (const k of keys) {
    const val = hostsMap[k];
    if (Array.isArray(val)) {
      lines.push("  " + q(k) + ":");
      for (const item of val) lines.push("    - " + q(item));
    } else {
      lines.push("  " + q(k) + ": " + q(val));
    }
  }
  return lines;
}

function renderPolicyLines(policyMap) {
  const keys = Object.keys(policyMap || {});
  if (keys.length === 0) return [];
  const lines = ["  proxy-server-nameserver-policy:"];
  for (const k of keys) {
    const servers = toStringArray(policyMap[k]);
    if (servers.length === 0) continue;
    lines.push("    " + q(k) + ":");
    for (const srv of servers) lines.push("      - " + renderDnsEntry(srv, true));
  }
  return lines.length > 1 ? lines : [];
}

// ============================================================
// §5 Provider / Rule-Provider 块渲染（支持多方案零冲突命名空间与去重）
// ============================================================

function renderProviderBlock(prov, project, overrideId) {
  const id = overrideId || prov.id;
  const lines = [
    "  " + id + ":",
    "    type: http",
    "    url: " + q(prov.url),
    "    interval: " + renderInterval(prov.interval),
    "    path: ./providers/" + id + ".yaml",
    "    header:",
    "      User-Agent:",
    "        - " + q(prov.ua),
    "      Accept:",
    "        - " + q("*/*"),
    "    health-check:",
    "      enable: true",
    "      url: " + TEST_URL,
    "      interval: 300",
    "      timeout: 5000",
    "      lazy: true",
    "    override:",
    "      additional-prefix: " + q(prov.prefix)
  ];
  const exclude = providerExcludeFilter(project, prov);
  if (exclude) lines.push("    exclude-filter: " + q(exclude));
  return lines.join("\n");
}

function renderCustomProviderBlock(nodes, overrideId) {
  const id = overrideId || "p_custom";
  const lines = ["  " + id + ":", "    type: inline", "    payload:"];
  for (const node of nodes) {
    lines.push.apply(lines, renderProxyItemLines(node, "      "));
  }
  return lines.join("\n");
}

function renderStructuredRuleProviderBlock(name, entry) {
  const format = String(entry.format || "mrs").trim() || "mrs";
  return [
    "  " + name + ":",
    "    type: " + (entry.type || "http"),
    "    behavior: " + entry.behavior,
    "    format: " + format,
    "    url: " + q(entry.url),
    "    interval: " + (entry.interval || 86400),
    "    path: " + (entry.path || ruleProviderPath(name, format))
  ].join("\n");
}

function renameImportedRuleProviderLines(rawLines, origName, newName, format) {
  const out = [];
  const nextPath = ruleProviderPath(newName, format || "yaml");
  let sawPath = false;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (i === 0 && /^ {2}[A-Za-z0-9_.-]+:[ \t]*(?:#.*)?$/.test(line)) {
      out.push("  " + newName + ":");
      continue;
    }
    if (/^ {4}path:\s*/.test(line)) {
      out.push("    path: " + nextPath);
      sawPath = true;
      continue;
    }
    out.push(line);
  }
  if (!sawPath && newName !== origName) {
    out.push("    path: " + nextPath);
  }
  return out.join("\n");
}

function ruleProviderSignature(entry) {
  const behavior = String(entry && entry.behavior ? entry.behavior : "").trim().toLowerCase();
  const format = String(entry && entry.format ? entry.format : "yaml").trim().toLowerCase() || "yaml";
  const url = String(entry && entry.url ? entry.url : "").trim();
  if (!behavior || !url) return "";
  return behavior + "\u0000" + format + "\u0000" + url;
}

function collectRuleProviderEntriesFromProject(project) {
  const entries = [];
  for (const name of enabledBuiltinRuleProviders(project)) {
    const def = RULE_PROVIDER_DEFS[name];
    entries.push({
      kind: "structured",
      name,
      type: def.type,
      behavior: def.behavior,
      format: def.format,
      url: ruleProviderUrl(project.ruleSource, def.file),
      interval: def.interval,
      path: def.path
    });
  }
  for (const prov of project.customRuleProviders || []) {
    const name = String(prov.name == null ? "" : prov.name).trim();
    if (!name) continue;
    const format = String(prov.format == null ? "" : prov.format).trim() || "mrs";
    entries.push({
      kind: "structured",
      name,
      type: "http",
      behavior: prov.behavior,
      format,
      url: prov.url,
      interval: prov.interval,
      path: ruleProviderPath(name, format)
    });
  }
  const importedBlocks = parseImportedRuleProviderBlocks(project.rules && project.rules.ruleProviders);
  for (const block of importedBlocks) {
    entries.push({
      kind: "imported",
      name: block.name,
      behavior: block.behavior,
      format: block.format || "yaml",
      url: block.url,
      interval: block.interval,
      rawLines: block.lines
    });
  }
  return entries;
}

function buildMergedRuleProviders(rootProject, memberPlans) {
  const byName = new Map();
  const bySig = new Map();
  const orderedBlocks = [];

  function registerEntry(entry, memberIdForNs) {
    const sig = ruleProviderSignature(entry);
    if (sig && bySig.has(sig)) {
      return bySig.get(sig);
    }
    let finalName = entry.name;
    if (byName.has(finalName)) {
      const baseNs = "u_" + memberIdForNs + "__" + entry.name;
      finalName = baseNs;
      let seq = 2;
      while (byName.has(finalName)) {
        finalName = baseNs + "_" + seq;
        seq += 1;
      }
    }
    let blockText;
    if (entry.kind === "imported") {
      blockText = finalName === entry.name
        ? entry.rawLines.join("\n")
        : renameImportedRuleProviderLines(entry.rawLines, entry.name, finalName, entry.format);
    } else {
      const pathValue = finalName === entry.name ? entry.path : ruleProviderPath(finalName, entry.format);
      blockText = renderStructuredRuleProviderBlock(finalName, Object.assign({}, entry, { path: pathValue }));
    }
    byName.set(finalName, blockText);
    if (sig) bySig.set(sig, finalName);
    orderedBlocks.push(blockText);
    return finalName;
  }

  // 优先注册根工程规则集，确保主用户与预设成员直接复用干净的内置名（并记录同签名去重映射防悬空 RULE-SET）
  const rootRuleProviderMap = new Map();
  for (const entry of collectRuleProviderEntriesFromProject(rootProject)) {
    const finalName = registerEntry(entry, "root");
    rootRuleProviderMap.set(entry.name, finalName);
  }

  for (const plan of memberPlans) {
    if (!plan.hasImported || plan.importMode !== "full") {
      plan.ruleProviderMap = rootRuleProviderMap;
      continue;
    }
    plan.ruleProviderMap = new Map();
    for (const entry of collectRuleProviderEntriesFromProject(plan.sourceProj)) {
      const finalName = registerEntry(entry, plan.member.id);
      plan.ruleProviderMap.set(entry.name, finalName);
    }
  }

  return {
    sectionText: orderedBlocks.length > 0 ? ("rule-providers:\n" + orderedBlocks.join("\n")) : "",
    registeredNames: new Set(byName.keys()),
    rootRuleProviderMap
  };
}

// ============================================================
// §6 严格多人隔离策略组与多方案零冲突编译规划
// ============================================================

function memberDisplayName(member) {
  return String(member.name || member.id || "成员").trim();
}

function memberEntryGroupName(member) {
  return "[" + memberDisplayName(member) + "] " + ENTRY_GROUP_LABEL;
}

function buildMemberCarrierCandidates(p, nikki) {
  const list = [];
  for (const member of nikki.members) {
    if (!member || member.enabled !== true) continue;
    const hasImported = Boolean(member.importedProject && typeof member.importedProject === "object" && !Array.isArray(member.importedProject));
    const sourceProj = hasImported ? normalizeProject(member.importedProject) : p;
    let carrierProv = null;
    if (hasImported) {
      if (sourceProj.carrierProvider) {
        carrierProv = sourceProj.providers.find((pr) => pr.id === sourceProj.carrierProvider) || null;
      }
    } else if (p.carrierProvider && (member.providers || []).includes(p.carrierProvider)) {
      carrierProv = p.providers.find((pr) => pr.id === p.carrierProvider) || null;
    }
    if (carrierProv) {
      list.push({
        memberId: member.id,
        role: member.role,
        origProviderId: carrierProv.id,
        provider: carrierProv,
        sourceProj,
        fromImported: hasImported
      });
    }
  }
  return list;
}

function selectPrimaryCarrier(p, nikki) {
  const candidates = buildMemberCarrierCandidates(p, nikki);
  if (candidates.length > 0) {
    return candidates.find((c) => c.role === "owner") || candidates[0];
  }
  if (p.carrierProvider) {
    const rootProv = p.providers.find((pr) => pr.id === p.carrierProvider) || null;
    if (rootProv) {
      return {
        memberId: "",
        role: "owner",
        origProviderId: rootProv.id,
        provider: rootProv,
        sourceProj: p,
        fromImported: false
      };
    }
  }
  return null;
}

function validCustomGroupProxies(group, name, allowedRefs) {
  if (!group || !Array.isArray(group.proxies)) return [];
  const out = [];
  const seen = new Set();
  for (const item of group.proxies) {
    const px = String(item == null ? "" : item).trim();
    if (!px || px === name || px === INFO_GROUP_LABEL || seen.has(px)) continue;
    if (CUSTOM_GROUP_BUILTIN_PROXIES.indexOf(px) >= 0 || (allowedRefs && allowedRefs.has(px))) {
      seen.add(px);
      out.push(px);
    }
  }
  return out;
}

function renderScopedCustomGroup(group, origName, finalName, allowedOrigRefs, groupNameMap, origToNs, nsProviderIds, usesInlineCarrier, inlineCarrierOrigId) {
  const type = CUSTOM_GROUP_TYPES.indexOf(group.type) >= 0 ? group.type : "select";
  const isUrlTest = type === "url-test";
  const isFallback = type === "fallback";
  const isLoadBalance = type === "load-balance";
  const isAuto = isUrlTest || isFallback || isLoadBalance;
  const url = String(group.url == null ? "" : group.url).trim() || TEST_URL;
  const intervalRaw = Number(group.interval);
  const interval = Number.isFinite(intervalRaw) && intervalRaw > 0 ? Math.trunc(intervalRaw) : CUSTOM_GROUP_INTERVAL;
  const toleranceRaw = Number(group.tolerance);
  const tolerance = Number.isFinite(toleranceRaw) && toleranceRaw >= 0 ? Math.trunc(toleranceRaw) : CUSTOM_GROUP_TOLERANCE;
  const strategy = CUSTOM_GROUP_LB_STRATEGIES.indexOf(group.strategy) >= 0 ? group.strategy : CUSTOM_GROUP_LB_STRATEGY_DEFAULT;

  const origProxies = validCustomGroupProxies(group, origName, allowedOrigRefs);
  const mappedProxies = origProxies.map((px) => (
    CUSTOM_GROUP_BUILTIN_PROXIES.indexOf(px) >= 0 ? px : (groupNameMap.get(px) || px)
  ));

  const requestedProviders = Array.isArray(group.providers)
    ? dedupe(group.providers.map((v) => String(v == null ? "" : v).trim()).filter(Boolean))
    : [];
  const hasExplicitProviders = requestedProviders.length > 0;

  let groupUsesInlineCarrier = false;
  let useProviderList = [];
  if (hasExplicitProviders) {
    for (const origPid of requestedProviders) {
      if (usesInlineCarrier && inlineCarrierOrigId && origPid === inlineCarrierOrigId) {
        groupUsesInlineCarrier = true;
      } else if (origToNs.has(origPid)) {
        useProviderList.push(origToNs.get(origPid));
      }
    }
    useProviderList = dedupe(useProviderList);
  } else {
    groupUsesInlineCarrier = usesInlineCarrier;
    useProviderList = nsProviderIds.slice();
  }

  const filter = String(group.filter == null ? "" : group.filter);
  const exclude = String(group.excludeFilter == null ? "" : group.excludeFilter).trim();
  const hasFilter = filter.trim() !== "";
  const hasProxies = mappedProxies.length > 0;
  const usesDynamic = hasFilter || hasExplicitProviders;

  const lines = [
    "  - name: " + q(finalName),
    "    type: " + type
  ];

  if (!usesDynamic && hasProxies) {
    lines.push("    proxies:");
    for (const px of mappedProxies) lines.push("      - " + q(px));
    if (isAuto) {
      lines.push("    url: " + q(url));
      lines.push("    interval: " + interval);
      if (isUrlTest) lines.push("    tolerance: " + tolerance);
      if (isLoadBalance) lines.push("    strategy: " + strategy);
      lines.push("    lazy: true");
    }
    return lines.join("\n");
  }

  const hasAnyNodeSource = groupUsesInlineCarrier || useProviderList.length > 0;
  if (hasProxies) {
    lines.push("    proxies:");
    for (const px of mappedProxies) lines.push("      - " + q(px));
  } else if (!hasAnyNodeSource) {
    lines.push("    proxies:");
    lines.push("      - " + q("DIRECT"));
    return lines.join("\n");
  }

  lines.push("    url: " + q(url));
  if (isAuto) {
    lines.push("    interval: " + interval);
    if (isUrlTest) lines.push("    tolerance: " + tolerance);
    if (isLoadBalance) lines.push("    strategy: " + strategy);
  } else {
    lines.push("    interval: " + CUSTOM_GROUP_INTERVAL);
  }
  lines.push("    lazy: true");
  if (groupUsesInlineCarrier) lines.push("    include-all-proxies: true");
  if (useProviderList.length > 0) {
    lines.push("    use:");
    for (const pid of useProviderList) lines.push("      - " + pid);
  }
  if (hasFilter) lines.push("    filter: " + q(filter));
  if (exclude) lines.push("    exclude-filter: " + q(exclude));
  lines.push("    empty-fallback: DIRECT");
  return lines.join("\n");
}

function chooseGroupPrefix(member, usedGroupNames) {
  const display = memberDisplayName(member);
  const candidate = "[" + display + "] ";
  if (!usedGroupNames.has(candidate + ENTRY_GROUP_LABEL)) return candidate;
  const fallback = "[" + display + "·" + member.id + "] ";
  if (!usedGroupNames.has(fallback + ENTRY_GROUP_LABEL)) return fallback;
  let seq = 2;
  while (usedGroupNames.has("[" + display + "·" + member.id + "_" + seq + "] " + ENTRY_GROUP_LABEL)) {
    seq += 1;
  }
  return "[" + display + "·" + member.id + "_" + seq + "] ";
}

function renderFullProfileGroups(srcProj, plan, usedGroupNames) {
  const codes = selectedRegionCodes(srcProj);
  const groups = customGroupsOf(srcProj);
  const blocks = [];
  const prefix = chooseGroupPrefix(plan.member, usedGroupNames);

  const origGroupNames = [ENTRY_GROUP_LABEL];
  for (const code of codes) origGroupNames.push(REGIONS[code].label);
  if (codes.length > 0) origGroupNames.push(OTHER_GROUP_LABEL);
  for (const item of groups) origGroupNames.push(item.name);
  if (srcProj.infoGroup !== false) origGroupNames.push(INFO_GROUP_LABEL);

  const groupNameMap = new Map();
  for (const orig of origGroupNames) {
    let mapped = orig.startsWith(prefix) ? orig : (prefix + orig);
    if (usedGroupNames.has(mapped)) {
      let seq = 2;
      while (usedGroupNames.has(mapped + " #" + seq)) seq += 1;
      mapped = mapped + " #" + seq;
    }
    groupNameMap.set(orig, mapped);
    usedGroupNames.add(mapped);
  }
  plan.groupNameMap = groupNameMap;

  const hasSource = plan.usesInlineCarrier || plan.nsProviderIds.length > 0;

  // 1) 入口组
  const entryName = groupNameMap.get(ENTRY_GROUP_LABEL);
  plan.entryGroupName = entryName;
  plan.hasProxySource = hasSource;
  const entry = ["  - name: " + q(entryName), "    type: select", "    proxies:"];
  for (const code of codes) entry.push("      - " + q(groupNameMap.get(REGIONS[code].label)));
  if (codes.length > 0) entry.push("      - " + q(groupNameMap.get(OTHER_GROUP_LABEL)));
  for (const item of groups) {
    if (item.group.includeInEntry === true) entry.push("      - " + q(groupNameMap.get(item.name)));
  }
  if (plan.member.includeDirectToggle !== false || (codes.length === 0 && !groups.some((g) => g.group.includeInEntry === true))) {
    entry.push("      - " + q("DIRECT"));
  }
  blocks.push(entry.join("\n"));

  // 2) 地区组
  for (const code of codes) {
    const lines = [
      "  - name: " + q(groupNameMap.get(REGIONS[code].label)),
      "    type: select"
    ];
    if (!hasSource) {
      lines.push("    proxies:", "      - " + q("DIRECT"));
    } else {
      lines.push("    url: " + TEST_URL, "    interval: 300", "    lazy: true");
      if (plan.usesInlineCarrier) lines.push("    include-all-proxies: true");
      if (plan.nsProviderIds.length > 0) {
        lines.push("    use:");
        for (const pid of plan.nsProviderIds) lines.push("      - " + pid);
      }
      lines.push("    filter: " + q(effectiveRegex(srcProj, code)));
      if (srcProj.infoGroup !== false) lines.push("    exclude-filter: " + q(INFO_FILTER));
      lines.push("    empty-fallback: DIRECT");
    }
    blocks.push(lines.join("\n"));
  }

  // 3) 其他地区组
  if (codes.length > 0) {
    const lines = [
      "  - name: " + q(groupNameMap.get(OTHER_GROUP_LABEL)),
      "    type: select"
    ];
    if (!hasSource) {
      lines.push("    proxies:", "      - " + q("DIRECT"));
    } else {
      lines.push("    url: " + TEST_URL, "    interval: 300", "    lazy: true");
      if (plan.usesInlineCarrier) lines.push("    include-all-proxies: true");
      if (plan.nsProviderIds.length > 0) {
        lines.push("    use:");
        for (const pid of plan.nsProviderIds) lines.push("      - " + pid);
      }
      lines.push("    exclude-filter: " + q(unionExcludeFilter(srcProj)));
      lines.push("    empty-fallback: DIRECT");
    }
    blocks.push(lines.join("\n"));
  }

  // 4) 自定义分组（组内引用与指定机场均严格映射至该成员隔离命名空间）
  const allowedOrigRefs = new Set([ENTRY_GROUP_LABEL]);
  for (const code of codes) allowedOrigRefs.add(REGIONS[code].label);
  if (codes.length > 0) allowedOrigRefs.add(OTHER_GROUP_LABEL);
  for (const item of groups) allowedOrigRefs.add(item.name);
  for (const item of groups) {
    blocks.push(
      renderScopedCustomGroup(
        item.group,
        item.name,
        groupNameMap.get(item.name),
        allowedOrigRefs,
        groupNameMap,
        plan.origToNs,
        plan.nsProviderIds,
        plan.usesInlineCarrier,
        plan.inlineCarrierOrigId
      )
    );
  }

  // 5) 机场信息组
  if (srcProj.infoGroup !== false) {
    const lines = [
      "  - name: " + q(groupNameMap.get(INFO_GROUP_LABEL)),
      "    type: select"
    ];
    if (!hasSource) {
      lines.push("    proxies:", "      - " + q("DIRECT"));
    } else {
      if (plan.usesInlineCarrier) lines.push("    include-all-proxies: true");
      if (plan.nsProviderIds.length > 0) {
        lines.push("    use:");
        for (const pid of plan.nsProviderIds) lines.push("      - " + pid);
      }
      lines.push("    filter: " + q(INFO_FILTER));
      lines.push("    empty-fallback: DIRECT");
    }
    blocks.push(lines.join("\n"));
  }

  return blocks;
}

function renderPresetMemberGroups(rootProject, plan, usedGroupNames) {
  const member = plan.member;
  const hasSource = plan.usesInlineCarrier || plan.nsProviderIds.length > 0;
  if (member.rulePreset === "direct" && !hasSource) {
    plan.presetEntryName = memberEntryGroupName(member);
    plan.entryGroupName = "";
    plan.hasProxySource = false;
    return [];
  }

  const prefix = chooseGroupPrefix(member, usedGroupNames);
  const entryName = prefix + ENTRY_GROUP_LABEL;
  usedGroupNames.add(entryName);
  plan.presetEntryName = entryName;
  plan.entryGroupName = entryName;
  plan.hasProxySource = hasSource;
  plan.jpGroupName = "";
  plan.jpGroupHasNodes = false;
  plan.customJpGroupName = "";
  plan.autoSelectGroupName = "";

  const codes = selectedRegionCodes(rootProject);
  const useRegions = member.groupPreset === "regions" && codes.length > 0;
  const blocks = [];

  if (!useRegions) {
    const lines = [
      "  - name: " + q(entryName),
      "    type: select"
    ];
    if (member.includeDirectToggle !== false || !hasSource) {
      lines.push("    proxies:", "      - " + q("DIRECT"));
    }
    if (hasSource) {
      lines.push("    url: " + TEST_URL, "    interval: 300", "    lazy: true");
      if (plan.usesInlineCarrier) lines.push("    include-all-proxies: true");
      if (plan.nsProviderIds.length > 0) {
        lines.push("    use:");
        for (const pid of plan.nsProviderIds) lines.push("      - " + pid);
      }
      lines.push("    exclude-filter: " + q(INFO_FILTER));
      lines.push("    empty-fallback: DIRECT");
    }
    blocks.push(lines.join("\n"));
    return blocks;
  }

  // regions 预设：生成带 [<成员>] 前缀的独立地区组与专属入口组
  const entryLines = [
    "  - name: " + q(entryName),
    "    type: select",
    "    proxies:"
  ];
  for (const code of codes) {
    const rName = prefix + REGIONS[code].label;
    usedGroupNames.add(rName);
    entryLines.push("      - " + q(rName));
  }
  const otherName = prefix + OTHER_GROUP_LABEL;
  usedGroupNames.add(otherName);
  entryLines.push("      - " + q(otherName));
  if (member.includeDirectToggle !== false) entryLines.push("      - " + q("DIRECT"));
  blocks.push(entryLines.join("\n"));

  for (const code of codes) {
    const lines = [
      "  - name: " + q(prefix + REGIONS[code].label),
      "    type: select"
    ];
    if (!hasSource) {
      lines.push("    proxies:", "      - " + q("DIRECT"));
    } else {
      lines.push("    url: " + TEST_URL, "    interval: 300", "    lazy: true");
      if (plan.usesInlineCarrier) lines.push("    include-all-proxies: true");
      if (plan.nsProviderIds.length > 0) {
        lines.push("    use:");
        for (const pid of plan.nsProviderIds) lines.push("      - " + pid);
      }
      lines.push("    filter: " + q(effectiveRegex(rootProject, code)));
      lines.push("    exclude-filter: " + q(INFO_FILTER));
      lines.push("    empty-fallback: DIRECT");
    }
    blocks.push(lines.join("\n"));
  }

  const otherLines = [
    "  - name: " + q(otherName),
    "    type: select"
  ];
  if (!hasSource) {
    otherLines.push("    proxies:", "      - " + q("DIRECT"));
  } else {
    otherLines.push("    url: " + TEST_URL, "    interval: 300", "    lazy: true");
    if (plan.usesInlineCarrier) otherLines.push("    include-all-proxies: true");
    if (plan.nsProviderIds.length > 0) {
      otherLines.push("    use:");
      for (const pid of plan.nsProviderIds) otherLines.push("      - " + pid);
    }
    otherLines.push("    exclude-filter: " + q(unionExcludeFilter(rootProject)));
    otherLines.push("    empty-fallback: DIRECT");
  }
  blocks.push(otherLines.join("\n"));

  return blocks;
}

function remapNodeDialerProxy(node, groupNameMap, nodeNameMap) {
  if (!node || typeof node !== "object") return node;
  const remapVal = (raw) => {
    if (typeof raw !== "string") return raw;
    const d = raw.trim();
    if (!d) return raw;
    if (nodeNameMap && nodeNameMap.has(d)) return nodeNameMap.get(d);
    if (groupNameMap && groupNameMap.has(d)) return groupNameMap.get(d);
    return raw;
  };
  let next = node;
  if (typeof node["dialer-proxy"] === "string") {
    const mapped = remapVal(node["dialer-proxy"]);
    if (mapped !== node["dialer-proxy"]) next = Object.assign({}, next, { "dialer-proxy": mapped });
  }
  if (node.advanced && typeof node.advanced === "object" && !Array.isArray(node.advanced) && typeof node.advanced["dialer-proxy"] === "string") {
    const mappedAdv = remapVal(node.advanced["dialer-proxy"]);
    if (mappedAdv !== node.advanced["dialer-proxy"]) {
      next = next === node ? Object.assign({}, node) : next;
      next.advanced = Object.assign({}, node.advanced, { "dialer-proxy": mappedAdv });
    }
  }
  return next;
}

function compileMultiProfilePlan(rootProject, nikki, { inlineCarrierActive, mixinCarrierActive }) {
  const primaryCarrier = selectPrimaryCarrier(rootProject, nikki);
  const carrierInlineOrMixin = Boolean(inlineCarrierActive || (mixinCarrierActive && primaryCarrier));

  const memberPlans = [];
  for (const member of nikki.members) {
    if (!member || member.enabled !== true) continue;
    const hasImported = Boolean(member.importedProject && typeof member.importedProject === "object" && !Array.isArray(member.importedProject));
    const importMode = hasImported ? (member.importMode === "providers-only" ? "providers-only" : "full") : null;
    const sourceProj = hasImported ? normalizeProject(member.importedProject) : rootProject;
    memberPlans.push({
      member,
      hasImported,
      importMode,
      sourceProj,
      origToNs: new Map(),
      nsProviderIds: [],
      usesInlineCarrier: false,
      inlineCarrierOrigId: "",
      groupNameMap: new Map(),
      ruleProviderMap: new Map(),
      presetEntryName: memberEntryGroupName(member)
    });
  }

  // 1) proxy-providers 零冲突分配（自建节点块延后至策略组前缀映射完成再渲染，确保 dialer-proxy 同步重写）
  const providerSpecs = [];
  const emittedProviderIds = new Set();
  function allocateProviderId(preferredId, memberId) {
    if (!emittedProviderIds.has(preferredId)) return preferredId;
    const base = "u_" + memberId + "__" + preferredId;
    if (!emittedProviderIds.has(base)) return base;
    let seq = 2;
    while (emittedProviderIds.has(base + "_" + seq)) seq += 1;
    return base + "_" + seq;
  }

  const anyImportedEnabled = memberPlans.some((mp) => mp.hasImported);
  const anyNonImportedEnabled = memberPlans.some((mp) => !mp.hasImported);
  const emitRootProviders = !anyImportedEnabled || anyNonImportedEnabled;

  const aggregatedExtraHosts = {};
  const aggregatedExtraProxyDns = {};
  const aggregatedDohDirectHosts = [];

  function absorbProviderExtras(prov, skipHostsAndPolicy) {
    if (!prov) return;
    if (prov.extraProxyDns && typeof prov.extraProxyDns === "object" && !Array.isArray(prov.extraProxyDns)) {
      for (const k of Object.keys(prov.extraProxyDns)) {
        for (const srv of toStringArray(prov.extraProxyDns[k])) {
          const h = extractDnsServerHost(srv);
          if (h) aggregatedDohDirectHosts.push(h);
        }
      }
    }
    if (skipHostsAndPolicy) return;
    if (prov.extraHosts && typeof prov.extraHosts === "object" && !Array.isArray(prov.extraHosts)) {
      for (const k of Object.keys(prov.extraHosts)) {
        if (!hasOwn(aggregatedExtraHosts, k)) {
          aggregatedExtraHosts[k] = Array.isArray(prov.extraHosts[k]) ? prov.extraHosts[k].slice() : prov.extraHosts[k];
        }
      }
    }
    if (prov.extraProxyDns && typeof prov.extraProxyDns === "object" && !Array.isArray(prov.extraProxyDns)) {
      for (const k of Object.keys(prov.extraProxyDns)) {
        if (!hasOwn(aggregatedExtraProxyDns, k)) {
          const servers = toStringArray(prov.extraProxyDns[k]);
          if (servers.length > 0) aggregatedExtraProxyDns[k] = servers;
        }
      }
    }
  }

  if (emitRootProviders) {
    for (const prov of rootProject.providers) {
      const isSkippedPrimaryCarrier = Boolean(
        carrierInlineOrMixin && primaryCarrier && !primaryCarrier.fromImported && prov.id === primaryCarrier.origProviderId
      );
      absorbProviderExtras(prov, isSkippedPrimaryCarrier);
      if (isSkippedPrimaryCarrier) continue;
      providerSpecs.push({ kind: "raw", text: renderProviderBlock(prov, rootProject, prov.id) });
      if (prov.id) emittedProviderIds.add(prov.id);
    }
    if (rootProject.customNodes.length > 0) {
      providerSpecs.push({ kind: "custom", nodes: rootProject.customNodes, overrideId: "p_custom", plan: null });
      emittedProviderIds.add("p_custom");
    }
  }

  for (const plan of memberPlans) {
    const isThisHolder = Boolean(
      carrierInlineOrMixin && (
        (primaryCarrier && primaryCarrier.memberId === plan.member.id) ||
        (!primaryCarrier && inlineCarrierActive && plan.member.role === "owner")
      )
    );
    plan.usesInlineCarrier = isThisHolder;
    plan.inlineCarrierOrigId = isThisHolder && primaryCarrier ? primaryCarrier.origProviderId : "";

    if (!plan.hasImported) {
      for (const pid of plan.member.providers || []) {
        if (plan.usesInlineCarrier && plan.inlineCarrierOrigId && pid === plan.inlineCarrierOrigId) continue;
        if (emittedProviderIds.has(pid)) {
          plan.origToNs.set(pid, pid);
          plan.nsProviderIds.push(pid);
        }
      }
      plan.nsProviderIds = dedupe(plan.nsProviderIds);
    } else {
      for (const prov of plan.sourceProj.providers) {
        const isSkippedPrimaryCarrier = Boolean(
          plan.usesInlineCarrier && plan.inlineCarrierOrigId && prov.id === plan.inlineCarrierOrigId
        );
        absorbProviderExtras(prov, isSkippedPrimaryCarrier);
        if (isSkippedPrimaryCarrier) continue;
        const nsId = allocateProviderId("u_" + plan.member.id + "__" + prov.id, plan.member.id);
        providerSpecs.push({ kind: "raw", text: renderProviderBlock(prov, plan.sourceProj, nsId) });
        emittedProviderIds.add(nsId);
        plan.origToNs.set(prov.id, nsId);
        plan.nsProviderIds.push(nsId);
      }
      if (plan.sourceProj.customNodes.length > 0) {
        const nsCustom = allocateProviderId("u_" + plan.member.id + "__custom", plan.member.id);
        providerSpecs.push({ kind: "custom", nodes: plan.sourceProj.customNodes, overrideId: nsCustom, plan });
        emittedProviderIds.add(nsCustom);
        plan.origToNs.set("p_custom", nsCustom);
        plan.nsProviderIds.push(nsCustom);
      }
    }
  }

  // 2) rule-providers 跨方案去重与按需命名空间
  const mergedRuleProviders = buildMergedRuleProviders(rootProject, memberPlans);

  // 3) 策略组渲染
  const usedGroupNames = new Set();
  const groupBlocks = [];
  for (const plan of memberPlans) {
    if (plan.hasImported && plan.importMode === "full") {
      groupBlocks.push.apply(groupBlocks, renderFullProfileGroups(plan.sourceProj, plan, usedGroupNames));
    } else if (plan.member.role === "owner") {
      groupBlocks.push.apply(groupBlocks, renderFullProfileGroups(rootProject, plan, usedGroupNames));
    } else {
      groupBlocks.push.apply(groupBlocks, renderPresetMemberGroups(rootProject, plan, usedGroupNames));
    }
  }

  // 4) 完成自建节点块渲染：按所属成员 groupNameMap 重写 dialer-proxy 指向带前缀的策略组
  const rootCustomOwnerPlan = memberPlans.find((mp) => mp.member.role === "owner" && !mp.hasImported)
    || memberPlans.find((mp) => !mp.hasImported)
    || null;
  const providerBlocks = providerSpecs.map((spec) => {
    if (spec.kind === "raw") return spec.text;
    const ownerPlan = spec.plan || rootCustomOwnerPlan;
    const mappedNodes = ownerPlan && ownerPlan.groupNameMap && ownerPlan.groupNameMap.size > 0
      ? spec.nodes.map((node) => remapNodeDialerProxy(node, ownerPlan.groupNameMap, null))
      : spec.nodes;
    return renderCustomProviderBlock(mappedNodes, spec.overrideId);
  });

  return {
    primaryCarrier,
    memberPlans,
    providerBlocks,
    groupBlocks,
    ruleProvidersPart: mergedRuleProviders.sectionText,
    extraHosts: aggregatedExtraHosts,
    extraProxyDns: aggregatedExtraProxyDns,
    dohDirectHosts: dedupe(aggregatedDohDirectHosts)
  };
}

// ============================================================
// §7 顶层 rules 与 sub-rules 渲染
// ============================================================

function formatIpCidr(ip) {
  const s = String(ip == null ? "" : ip).trim();
  if (!s) return "";
  return s.indexOf("/") >= 0 ? s : (s + "/32");
}

function remapRuleLine(line, groupNameMap, ruleProviderMap) {
  const parsed = parseRuleLine(line);
  if (!parsed || parsed.error) return line;
  const segments = splitRuleSegments(line).map((seg) => seg.trim());
  if (parsed.match) {
    const target = segments[1] || parsed.target;
    const mappedTarget = groupNameMap && groupNameMap.has(target) ? groupNameMap.get(target) : target;
    return parsed.type + "," + mappedTarget;
  }
  const targetIdx = rewriteTargetIndex(segments);
  if (parsed.type === "RULE-SET" && segments.length >= 2 && ruleProviderMap && ruleProviderMap.has(segments[1])) {
    segments[1] = ruleProviderMap.get(segments[1]);
  } else if ((parsed.type === "AND" || parsed.type === "OR" || parsed.type === "NOT") && targetIdx >= 2 && ruleProviderMap && ruleProviderMap.size > 0) {
    const expr = segments.slice(1, targetIdx).join(",");
    const rewritten = rewriteNestedRuleSets(expr, (ref) => (ruleProviderMap.has(ref) ? ruleProviderMap.get(ref) : ref));
    segments.splice(1, targetIdx - 1, rewritten);
  }
  const finalTargetIdx = rewriteTargetIndex(segments);
  if (finalTargetIdx >= 0 && groupNameMap && groupNameMap.has(segments[finalTargetIdx])) {
    segments[finalTargetIdx] = groupNameMap.get(segments[finalTargetIdx]);
  }
  return segments.join(",");
}

function buildMemberSubRuleLines(rootProject, plan, hoistedDirectDomains) {
  const member = plan.member;
  if (plan.hasImported && plan.importMode === "full") {
    const rawRules = collectRuleLines(plan.sourceProj);
    const out = [];
    for (const line of rawRules) {
      const parsed = parseRuleLine(line);
      if (parsed && !parsed.error && parsed.type === "DOMAIN" && parsed.target.toUpperCase() === "DIRECT") {
        const host = String(parsed.content || "").trim().replace(/\.+$/, "").toLowerCase();
        if (hoistedDirectDomains.has(host)) continue;
      }
      out.push(remapRuleLine(line, plan.groupNameMap, plan.ruleProviderMap));
    }
    return out;
  }

  if (member.role === "owner") {
    const allOwnerRules = collectRuleLines(rootProject);
    const out = [];
    for (const line of allOwnerRules) {
      const parsed = parseRuleLine(line);
      if (parsed && !parsed.error && parsed.type === "DOMAIN" && parsed.target.toUpperCase() === "DIRECT") {
        const host = String(parsed.content || "").trim().replace(/\.+$/, "").toLowerCase();
        if (hoistedDirectDomains.has(host)) continue;
      }
      out.push(remapRuleLine(line, plan.groupNameMap, plan.ruleProviderMap));
    }
    return out;
  }

  const entry = plan.presetEntryName || memberEntryGroupName(member);
  const builtins = new Set(enabledBuiltinRuleProviders(rootProject));
  const preset = member.rulePreset || "cn-direct";

  if (preset === "direct") {
    return ["MATCH,DIRECT"];
  }
  if (preset === "global") {
    const rules = [];
    if (builtins.has("private")) rules.push("RULE-SET,private,DIRECT");
    rules.push("GEOIP,LAN,DIRECT,no-resolve");
    rules.push("MATCH," + entry);
    return rules;
  }
  if (preset === "gfw") {
    const rules = [];
    if (builtins.has("private")) rules.push("RULE-SET,private,DIRECT");
    if (builtins.has("reject")) rules.push("RULE-SET,reject,REJECT");
    if (builtins.has("proxy")) rules.push("RULE-SET,proxy," + entry);
    rules.push("GEOIP,LAN,DIRECT,no-resolve");
    rules.push("MATCH,DIRECT");
    return rules;
  }
  // 默认 cn-direct
  const rules = [];
  if (builtins.has("private")) rules.push("RULE-SET,private,DIRECT");
  if (builtins.has("reject")) rules.push("RULE-SET,reject,REJECT");
  if (builtins.has("direct")) rules.push("RULE-SET,direct,DIRECT");
  if (builtins.has("proxy")) rules.push("RULE-SET,proxy," + entry);
  rules.push("GEOIP,LAN,DIRECT,no-resolve");
  rules.push("GEOIP,CN,DIRECT");
  rules.push("MATCH," + entry);
  return rules;
}

function renderTopRulesAndSubRules(rootProject, nikki, compiledPlan, carrierDohHosts, extraTopRules, fallbackTopRules) {
  const topDohHosts = dedupe(
    (compiledPlan.dohDirectHosts || []).concat(Array.isArray(carrierDohHosts) ? carrierDohHosts : [])
  );
  const hoistedSet = new Set(topDohHosts);

  const topRules = [];
  const seenTopRules = new Set();
  for (const host of topDohHosts) {
    const line = "DOMAIN," + host + ",DIRECT";
    if (!seenTopRules.has(line)) {
      seenTopRules.add(line);
      topRules.push(line);
    }
  }
  if (Array.isArray(extraTopRules)) {
    for (const rawRule of extraTopRules) {
      const line = String(rawRule == null ? "" : rawRule).trim();
      if (!line || seenTopRules.has(line)) continue;
      seenTopRules.add(line);
      topRules.push(line);
    }
  }

  const seenSubRuleLines = new Set();
  const subRuleSections = [];
  for (const plan of compiledPlan.memberPlans) {
    const member = plan.member;
    if (!member || member.enabled !== true || !member.id) continue;
    const subName = "user_" + member.id;
    for (const dev of member.devices || []) {
      const cidr = formatIpCidr(dev.ip);
      if (!cidr) continue;
      const ruleLine = "SUB-RULE,(SRC-IP-CIDR," + cidr + ")," + subName;
      if (!seenSubRuleLines.has(ruleLine)) {
        seenSubRuleLines.add(ruleLine);
        topRules.push(ruleLine);
      }
    }
    const memberRules = buildMemberSubRuleLines(rootProject, plan, hoistedSet);
    const blockLines = ["  " + subName + ":"];
    for (const r of memberRules) blockLines.push("    - " + q(r));
    subRuleSections.push(blockLines.join("\n"));
  }

  if (Array.isArray(fallbackTopRules)) {
    for (const rawRule of fallbackTopRules) {
      const line = String(rawRule == null ? "" : rawRule).trim();
      if (!line || seenTopRules.has(line)) continue;
      seenTopRules.add(line);
      topRules.push(line);
    }
  }

  const fallbackAction = NIKKI_FALLBACK_ACTIONS.indexOf(nikki.fallbackAction) >= 0 ? nikki.fallbackAction : "DIRECT";
  topRules.push("MATCH," + fallbackAction);

  const rulesPart = "rules:\n" + topRules.map((r) => "  - " + q(r)).join("\n");
  const subRulesPart = subRuleSections.length > 0
    ? "sub-rules:\n" + subRuleSections.join("\n\n")
    : "sub-rules: {}";

  return { rulesPart, subRulesPart };
}

// ============================================================
// §8 buildNikkiConfig（Standalone 单文件：支持纯 provider 或合体主载体 YAML）
// ============================================================

function resolveEffectiveNikki(p) {
  const raw = p.nikki && typeof p.nikki === "object"
    ? Object.assign({}, p.nikki, { enabled: true })
    : { enabled: true };
  return normalizeNikkiConfig(raw, p);
}

function renderNikkiMetaComment(nikki, effectiveProfileMode) {
  const payload = {
    v: 1,
    profileMode: effectiveProfileMode,
    proxyMode: nikki.proxyMode,
    dnsListenPort: nikki.dnsListenPort,
    fallbackAction: nikki.fallbackAction,
    members: (nikki.members || []).map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      enabled: m.enabled === true,
      importMode: m.importMode || (m.importedProject ? "full" : ""),
      groupPreset: m.groupPreset,
      rulePreset: m.rulePreset,
      includeDirectToggle: m.includeDirectToggle !== false,
      sourceProfileName: m.sourceProfileName || ""
    }))
  };
  return "# mihomo-forge-nikki-meta: " + JSON.stringify(payload);
}

export function buildNikkiConfig(project, options = {}) {
  const p = normalizeProject(project);
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);
  const nikki = resolveEffectiveNikki(p);

  const primaryCandidate = selectPrimaryCarrier(p, nikki);
  const hasCarrierYaml = typeof opts.carrierYaml === "string" && opts.carrierYaml.trim() !== "";
  const isCarrierInline = hasCarrierYaml;

  const dnsPort = nikki.dnsListenPort;
  const loopbackTarget = "udp://127.0.0.1:" + dnsPort;
  const fc = p.fullConfig || {};
  const rawDnsCn = Array.isArray(fc.dnsCn) && fc.dnsCn.length ? fc.dnsCn : DEFAULT_DNS_CN;
  const cleanDnsCn = dedupe(rawDnsCn.filter((s) => typeof s === "string" && s.trim() && !isLoopbackDnsServer(s)));
  const dnsCn = cleanDnsCn.length > 0 ? cleanDnsCn : DEFAULT_DNS_CN.slice();
  const dnsForeign = Array.isArray(fc.dnsForeign) && fc.dnsForeign.length ? fc.dnsForeign : DEFAULT_DNS_FOREIGN;
  const enhancedMode = fc.enhancedMode === "redir-host" ? "redir-host" : "fake-ip";

  let parsedCarrier = null;
  let inlineProxies = [];
  if (isCarrierInline) {
    parsedCarrier = parseCarrierYaml(opts.carrierYaml);
    inlineProxies = processCarrierProxies(
      parsedCarrier.proxies,
      primaryCandidate ? primaryCandidate.provider : null,
      primaryCandidate ? primaryCandidate.sourceProj : p
    );
  }

  const inlineCarrierActive = isCarrierInline && inlineProxies.length > 0;
  const compiled = compileMultiProfilePlan(p, nikki, {
    inlineCarrierActive,
    mixinCarrierActive: false
  });
  const carrierId = compiled.primaryCarrier ? compiled.primaryCarrier.origProviderId : "";

  let mergedHosts = {};
  const mergedPolicy = {};
  let proxyServerNameservers = dnsCn.slice();
  let carrierDohHosts = [];
  let fakeIpFilters = DEFAULT_FAKE_IP_FILTER.slice();
  let fakeIpRange = "198.18.0.1/16";
  let fakeIpFilterMode = "";
  let defaultNameservers = DEFAULT_BOOTSTRAP_DNS.slice();
  let mainNameservers = dnsCn.slice();

  if (isCarrierInline && parsedCarrier) {
    const carrierHosts = normalizeHostsObject(parsedCarrier.hosts);
    mergedHosts = Object.assign({}, carrierHosts);
    for (const k of Object.keys(compiled.extraHosts)) {
      if (!hasOwn(mergedHosts, k)) mergedHosts[k] = compiled.extraHosts[k];
    }

    const cDns = parsedCarrier.dns || {};
    if (typeof cDns["fake-ip-range"] === "string" && cDns["fake-ip-range"].trim()) {
      fakeIpRange = cDns["fake-ip-range"].trim();
    }
    if (typeof cDns["fake-ip-filter-mode"] === "string" && cDns["fake-ip-filter-mode"].trim()) {
      fakeIpFilterMode = cDns["fake-ip-filter-mode"].trim();
    }
    if (fakeIpFilterMode.toLowerCase() === "whitelist") {
      fakeIpFilters = dedupe(toStringArray(cDns["fake-ip-filter"]));
    } else {
      for (const f of toStringArray(cDns["fake-ip-filter"])) {
        if (fakeIpFilters.indexOf(f) < 0) fakeIpFilters.push(f);
      }
    }

    const carrierDefaultNs = toStringArray(cDns["default-nameserver"]).filter((s) => !isLoopbackDnsServer(s));
    if (carrierDefaultNs.length > 0) defaultNameservers = dedupe(carrierDefaultNs);

    const carrierMainNs = toStringArray(cDns["nameserver"]).filter(
      (s) => !isLoopbackDnsServer(s) && s.toLowerCase() !== "system"
    );
    if (carrierMainNs.length > 0) mainNameservers = dedupe(carrierMainNs);

    // 保留并改写主载体原有 proxy-server-nameserver-policy 中的回环端口
    const rawCarrierPol = cDns["proxy-server-nameserver-policy"];
    if (rawCarrierPol && typeof rawCarrierPol === "object" && !Array.isArray(rawCarrierPol)) {
      for (const k of Object.keys(rawCarrierPol)) {
        const key = String(k || "").trim();
        if (!key) continue;
        const servers = dedupe(toStringArray(rawCarrierPol[k]).map((s) => rewriteLoopbackDnsEntry(s, dnsPort)));
        if (servers.length > 0) mergedPolicy[key] = servers;
      }
    }

    // 分流主载体 proxy-server-nameserver 中的回环地址（例如 udp://127.0.0.1:7874 -> 1053）
    const rawPsn = toStringArray(cDns["proxy-server-nameserver"]);
    const loopbackPsn = [];
    const realPsn = [];
    for (const srv of rawPsn) {
      if (isLoopbackDnsServer(srv)) {
        loopbackPsn.push(rewriteLoopbackDnsEntry(srv, dnsPort));
      } else {
        realPsn.push(srv);
      }
    }
    const rewrittenLoopbacks = dedupe(loopbackPsn);
    if (realPsn.length > 0) {
      proxyServerNameservers = dedupe(realPsn);
    } else {
      proxyServerNameservers = dnsCn.slice();
    }

    // 主载体含回环 DNS 时，按 hosts 逐域名分流到对齐端口后的本机回环；
    // 对于无回环的 CNAME host 也同样补充本机解析策略
    for (const hk of Object.keys(mergedHosts)) {
      if (isIpLiteral(hk)) continue;
      if (rewrittenLoopbacks.length > 0) {
        if (!hasOwn(mergedPolicy, hk)) mergedPolicy[hk] = rewrittenLoopbacks.slice();
      } else if (hostValueHasNonIpCname(mergedHosts[hk])) {
        if (!hasOwn(mergedPolicy, hk)) mergedPolicy[hk] = [loopbackTarget];
      }
    }

    // 合并所有成员聚合的 extraProxyDns（同样重写可能出现的回环端口）
    for (const k of Object.keys(compiled.extraProxyDns)) {
      if (!hasOwn(mergedPolicy, k)) {
        mergedPolicy[k] = dedupe(compiled.extraProxyDns[k].map((s) => rewriteLoopbackDnsEntry(s, dnsPort)));
      }
    }

    carrierDohHosts = collectCarrierDohDirectHosts(parsedCarrier.rules, cDns);
  } else {
    mergedHosts = Object.assign({}, compiled.extraHosts);
    for (const k of Object.keys(compiled.extraProxyDns)) {
      mergedPolicy[k] = dedupe(compiled.extraProxyDns[k].map((s) => rewriteLoopbackDnsEntry(s, dnsPort)));
    }
    // 纯 provider 模式下，若聚合 extraHosts 包含非 IP 的 CNAME 值，自动为该域名补充本机回环解析策略
    for (const hk of Object.keys(mergedHosts)) {
      if (isIpLiteral(hk)) continue;
      if (hostValueHasNonIpCname(mergedHosts[hk]) && !hasOwn(mergedPolicy, hk)) {
        mergedPolicy[hk] = [loopbackTarget];
      }
    }
  }

  // fake-ip 模式下保护 hosts 的非 IP CNAME 目标域名不被回填成 Fake-IP（兼容 domain: 前缀）
  if (enhancedMode === "fake-ip" && fakeIpFilterMode.toLowerCase() !== "whitelist") {
    for (const hk of Object.keys(mergedHosts)) {
      const targets = Array.isArray(mergedHosts[hk]) ? mergedHosts[hk] : [mergedHosts[hk]];
      for (const target of targets) {
        if (typeof target !== "string") continue;
        const t = target.trim().replace(/^domain:/i, "");
        if (!t || isIpLiteral(t)) continue;
        if (!fakeIpFilterCovers(fakeIpFilters, t)) fakeIpFilters.push(t);
      }
    }
  }

  // 1) 头部与 Nikki 路由器基础段
  const geoxBase = geoxBaseUrl(p.ruleSource);
  const ipv6Flag = nikki.ipv6 === true ? "true" : "false";
  const mixedPort = Number.isInteger(fc.mixedPort) && fc.mixedPort >= 1 && fc.mixedPort <= 65535 ? fc.mixedPort : 7890;

  const header = [
    "# " + "=".repeat(60),
    "# Mihomo Forge v" + VERSION + " — Nikki 路由器多人隔离配置（Standalone）",
    "# 生成时间: " + now.toISOString(),
    "# 模式: " + (isCarrierInline ? "standalone + 主载体合体 (" + (carrierId || "inline") + ")" : "standalone 纯 proxy-providers") +
      " | 代理模式: " + nikki.proxyMode + " | DNS 端口: " + dnsPort,
    "# 部署位置: /etc/nikki/profiles/" + String(nikki.profileFileName || "").replace(/[\r\n]+/g, " "),
    "# 注意: 含订阅 URL / 节点凭据，请勿公开分享",
    renderNikkiMetaComment(nikki, "standalone"),
    "# " + "=".repeat(60)
  ].join("\n");

  const baseLines = [
    "mixed-port: " + mixedPort,
    "redir-port: 7891",
    "tproxy-port: 7892",
    "allow-lan: true",
    "mode: rule",
    "log-level: " + normalizeLogLevel(opts.logLevel, "warning"),
    "ipv6: " + ipv6Flag,
    'external-controller: "[::]:9090"',
    "external-ui: ui",
    "find-process-mode: off",
    "unified-delay: true",
    "tcp-concurrent: true",
    "keep-alive-interval: 30",
    "keep-alive-idle: 600"
  ];
  if (nikki.lowMemory !== false) {
    baseLines.push("geodata-loader: memconservative");
  }
  baseLines.push(
    "profile:",
    "  store-selected: true",
    "  store-fake-ip: true",
    "geox-url:",
    "  geoip: " + geoxBase + "geoip.dat",
    "  geosite: " + geoxBase + "geosite.dat",
    "  mmdb: " + geoxBase + "country.mmdb"
  );

  // TUN 段：tproxy 模式显式禁用，redirect-tun 模式启用
  if (nikki.proxyMode === "redirect-tun") {
    baseLines.push(
      "tun:",
      "  enable: true",
      "  stack: mixed",
      "  device: nikki",
      '  dns-hijack: ["any:53", "tcp://any:53"]',
      "  auto-route: true",
      "  auto-detect-interface: true",
      "  strict-route: false",
      "  mtu: 1500"
    );
  } else {
    baseLines.push(
      "tun:",
      "  enable: false"
    );
  }

  // Sniffer 段
  baseLines.push.apply(baseLines, DEFAULT_SNIFFER_LINES);

  // Hosts 段
  const hostLines = renderHostsLines(mergedHosts);
  if (hostLines.length > 0) baseLines.push.apply(baseLines, hostLines);

  // DNS 段（含 direct-nameserver 防止 DIRECT 出站走海外 DNS 超时，及海外 DNS 显式代理出站防 SUB-RULE 死锁）
  const fallbackAction = NIKKI_FALLBACK_ACTIONS.indexOf(nikki.fallbackAction) >= 0 ? nikki.fallbackAction : "DIRECT";
  const foreignDnsProxyGroup = resolveNikkiForeignDnsProxyGroup(compiled);
  const { dnsLines, foreignDnsFallbackRules } = buildNikkiDnsBlock({
    dnsPort,
    ipv6Flag,
    enhancedMode,
    fakeIpRange,
    fakeIpFilterMode,
    hasHosts: hostLines.length > 0,
    defaultNameservers,
    fakeIpFilters,
    proxyServerNameservers,
    mergedPolicy,
    dnsCn,
    dnsForeign,
    mainNameservers,
    foreignDnsProxyGroup,
    fallbackAction
  });

  baseLines.push.apply(baseLines, dnsLines);

  // 2) proxy-providers 与 proxies
  const parts = [header, baseLines.join("\n")];
  if (compiled.providerBlocks.length > 0) {
    parts.push("proxy-providers:\n" + compiled.providerBlocks.join("\n\n"));
  }
  if (inlineCarrierActive) {
    const proxyLines = ["proxies:"];
    for (const node of inlineProxies) {
      proxyLines.push.apply(proxyLines, renderProxyItemLines(node, "  "));
    }
    parts.push(proxyLines.join("\n"));
  } else {
    parts.push("proxies: []");
  }

  // 3) proxy-groups（严格多人隔离）
  parts.push(compiled.groupBlocks.length > 0 ? ("proxy-groups:\n" + compiled.groupBlocks.join("\n\n")) : "proxy-groups: []");

  // 4) rule-providers（全员去重共享，零内存倍增）
  if (compiled.ruleProvidersPart) parts.push(compiled.ruleProvidersPart);

  // 5) rules 与 sub-rules
  const { rulesPart, subRulesPart } = renderTopRulesAndSubRules(
    p,
    nikki,
    compiled,
    carrierDohHosts,
    null,
    foreignDnsFallbackRules
  );
  parts.push(rulesPart, subRulesPart);

  const output = parts.join("\n\n") + "\n";
  verifyNikkiConfig(output, Object.assign({}, p, { nikki: Object.assign({}, nikki, { profileMode: "standalone" }) }));
  return output;
}

// ============================================================
// §8.5 服务端扁平化 Nikki 配置渲染（顶层 proxies + 严格多人隔离分组）
// ============================================================

function safeCompileNikkiRegex(pattern) {
  if (!pattern || !String(pattern).trim()) return null;
  try {
    return compileFilter(String(pattern));
  } catch {
    return null;
  }
}

/**
 * 收集 Nikki 工程中所有需要由服务端抓取的上游订阅源（根工程 + 启用成员的 importedProject），
 * 并分配与 compileMultiProfilePlan 完全一致的隔离命名空间 ID。
 */
export function collectNikkiFetchSources(project) {
  const p = normalizeProject(project);
  const nikki = resolveEffectiveNikki(p);

  const memberPlans = [];
  for (const member of nikki.members) {
    if (!member || member.enabled !== true) continue;
    const hasImported = Boolean(member.importedProject && typeof member.importedProject === "object" && !Array.isArray(member.importedProject));
    const sourceProj = hasImported ? normalizeProject(member.importedProject) : p;
    memberPlans.push({ member, hasImported, sourceProj });
  }

  const emittedProviderIds = new Set();
  function allocateProviderId(preferredId, memberId) {
    if (!emittedProviderIds.has(preferredId)) return preferredId;
    const base = "u_" + memberId + "__" + preferredId;
    if (!emittedProviderIds.has(base)) return base;
    let seq = 2;
    while (emittedProviderIds.has(base + "_" + seq)) seq += 1;
    return base + "_" + seq;
  }

  const anyImportedEnabled = memberPlans.some((mp) => mp.hasImported);
  const anyNonImportedEnabled = memberPlans.some((mp) => !mp.hasImported);
  const emitRootProviders = !anyImportedEnabled || anyNonImportedEnabled;

  const sources = [];
  if (emitRootProviders) {
    for (const prov of p.providers) {
      if (!prov || !prov.id) continue;
      emittedProviderIds.add(prov.id);
      sources.push({
        namespaceId: prov.id,
        origProviderId: prov.id,
        memberId: "",
        memberName: "",
        isRoot: true,
        sourceProject: p,
        provider: prov
      });
    }
    if (p.customNodes.length > 0) emittedProviderIds.add("p_custom");
  }

  for (const plan of memberPlans) {
    if (!plan.hasImported) continue;
    for (const prov of plan.sourceProj.providers) {
      if (!prov || !prov.id) continue;
      const nsId = allocateProviderId("u_" + plan.member.id + "__" + prov.id, plan.member.id);
      emittedProviderIds.add(nsId);
      sources.push({
        namespaceId: nsId,
        origProviderId: prov.id,
        memberId: plan.member.id,
        memberName: memberDisplayName(plan.member),
        isRoot: false,
        sourceProject: plan.sourceProj,
        provider: prov
      });
    }
    if (plan.sourceProj.customNodes.length > 0) {
      const nsCustom = allocateProviderId("u_" + plan.member.id + "__custom", plan.member.id);
      emittedProviderIds.add(nsCustom);
    }
  }

  return sources;
}

function renderFlattenedScopedCustomGroup(group, origName, finalName, allowedOrigRefs, groupNameMap, origToNs, memberEntries) {
  const type = CUSTOM_GROUP_TYPES.indexOf(group.type) >= 0 ? group.type : "select";
  const isUrlTest = type === "url-test";
  const isFallback = type === "fallback";
  const isLoadBalance = type === "load-balance";
  const isAuto = isUrlTest || isFallback || isLoadBalance;
  const url = String(group.url == null ? "" : group.url).trim() || TEST_URL;
  const intervalRaw = Number(group.interval);
  const interval = Number.isFinite(intervalRaw) && intervalRaw > 0 ? Math.trunc(intervalRaw) : CUSTOM_GROUP_INTERVAL;
  const toleranceRaw = Number(group.tolerance);
  const tolerance = Number.isFinite(toleranceRaw) && toleranceRaw >= 0 ? Math.trunc(toleranceRaw) : CUSTOM_GROUP_TOLERANCE;
  const strategy = CUSTOM_GROUP_LB_STRATEGIES.indexOf(group.strategy) >= 0 ? group.strategy : CUSTOM_GROUP_LB_STRATEGY_DEFAULT;

  const origProxies = validCustomGroupProxies(group, origName, allowedOrigRefs);
  const mappedProxies = origProxies.map((px) => (
    CUSTOM_GROUP_BUILTIN_PROXIES.indexOf(px) >= 0 ? px : (groupNameMap.get(px) || px)
  ));

  const requestedProviders = Array.isArray(group.providers)
    ? dedupe(group.providers.map((v) => String(v == null ? "" : v).trim()).filter(Boolean))
    : [];
  const hasExplicitProviders = requestedProviders.length > 0;
  let scopeNsSet = null;
  if (hasExplicitProviders) {
    scopeNsSet = new Set();
    for (const origPid of requestedProviders) {
      if (origToNs.has(origPid)) scopeNsSet.add(origToNs.get(origPid));
    }
  }

  const filter = String(group.filter == null ? "" : group.filter);
  const exclude = String(group.excludeFilter == null ? "" : group.excludeFilter).trim();
  const hasFilter = filter.trim() !== "";
  const usesDynamic = hasFilter || hasExplicitProviders;

  const matchedNodes = [];
  if (usesDynamic || mappedProxies.length === 0) {
    const inc = hasFilter ? safeCompileNikkiRegex(filter) : null;
    const exc = safeCompileNikkiRegex(exclude);
    for (const item of memberEntries) {
      if (scopeNsSet && !scopeNsSet.has(item.providerId)) continue;
      if (hasFilter && !(inc && inc.test(item.name))) continue;
      if (exc && exc.test(item.name)) continue;
      matchedNodes.push(item.name);
    }
  }

  const combined = dedupe(mappedProxies.concat(matchedNodes));
  const members = combined.length > 0 ? combined : ["DIRECT"];
  const lines = [
    "  - name: " + q(finalName),
    "    type: " + type,
    "    proxies:"
  ];
  for (const m of members) lines.push("      - " + q(m));
  if (isAuto || usesDynamic) {
    lines.push("    url: " + q(url));
    lines.push("    interval: " + (isAuto ? interval : CUSTOM_GROUP_INTERVAL));
    if (isUrlTest) lines.push("    tolerance: " + tolerance);
    if (isLoadBalance) lines.push("    strategy: " + strategy);
    lines.push("    lazy: true");
  }
  return lines.join("\n");
}

function renderFlattenedFullProfileGroups(srcProj, plan, memberEntries, usedGroupNames) {
  const codes = selectedRegionCodes(srcProj);
  const groups = customGroupsOf(srcProj);
  const blocks = [];
  const prefix = chooseGroupPrefix(plan.member, usedGroupNames);
  const infoRe = safeCompileNikkiRegex(INFO_FILTER);

  const origGroupNames = [ENTRY_GROUP_LABEL];
  for (const code of codes) origGroupNames.push(REGIONS[code].label);
  if (codes.length > 0) origGroupNames.push(OTHER_GROUP_LABEL);
  for (const item of groups) origGroupNames.push(item.name);
  if (srcProj.infoGroup !== false) origGroupNames.push(INFO_GROUP_LABEL);

  const groupNameMap = new Map();
  for (const orig of origGroupNames) {
    let mapped = orig.startsWith(prefix) ? orig : (prefix + orig);
    if (usedGroupNames.has(mapped)) {
      let seq = 2;
      while (usedGroupNames.has(mapped + " #" + seq)) seq += 1;
      mapped = mapped + " #" + seq;
    }
    groupNameMap.set(orig, mapped);
    usedGroupNames.add(mapped);
  }
  plan.groupNameMap = groupNameMap;

  // 1) 入口组
  const entryName = groupNameMap.get(ENTRY_GROUP_LABEL);
  plan.entryGroupName = entryName;
  plan.hasProxySource = memberEntries.length > 0;
  plan.jpGroupName = "";
  plan.jpGroupHasNodes = false;
  plan.customJpGroupName = "";
  plan.autoSelectGroupName = "";
  const entry = ["  - name: " + q(entryName), "    type: select", "    proxies:"];
  for (const code of codes) entry.push("      - " + q(groupNameMap.get(REGIONS[code].label)));
  if (codes.length > 0) entry.push("      - " + q(groupNameMap.get(OTHER_GROUP_LABEL)));
  for (const item of groups) {
    if (item.group.includeInEntry === true) entry.push("      - " + q(groupNameMap.get(item.name)));
  }
  if (plan.member.includeDirectToggle !== false || (codes.length === 0 && !groups.some((g) => g.group.includeInEntry === true))) {
    entry.push("      - " + q("DIRECT"));
  }
  blocks.push(entry.join("\n"));

  // 2) 地区组（严格限定在本成员允许的节点池内预分类）
  for (const code of codes) {
    const inc = safeCompileNikkiRegex(effectiveRegex(srcProj, code));
    const exc = srcProj.infoGroup !== false ? infoRe : null;
    const matched = [];
    for (const item of memberEntries) {
      if (inc && inc.test(item.name) && !(exc && exc.test(item.name))) {
        matched.push(item.name);
      }
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const regionGroupName = groupNameMap.get(REGIONS[code].label);
    if (code === "JP") {
      plan.jpGroupName = regionGroupName;
      plan.jpGroupHasNodes = matched.length > 0;
    }
    const lines = [
      "  - name: " + q(regionGroupName),
      "    type: select",
      "    url: " + TEST_URL,
      "    interval: 300",
      "    lazy: true",
      "    proxies:"
    ];
    for (const m of members) lines.push("      - " + q(m));
    blocks.push(lines.join("\n"));
  }

  // 3) 其他地区组
  if (codes.length > 0) {
    const otherExc = safeCompileNikkiRegex(unionExcludeFilter(srcProj));
    const matched = [];
    for (const item of memberEntries) {
      if (!(otherExc && otherExc.test(item.name))) matched.push(item.name);
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const lines = [
      "  - name: " + q(groupNameMap.get(OTHER_GROUP_LABEL)),
      "    type: select",
      "    url: " + TEST_URL,
      "    interval: 300",
      "    lazy: true",
      "    proxies:"
    ];
    for (const m of members) lines.push("      - " + q(m));
    blocks.push(lines.join("\n"));
  }

  // 4) 自定义分组
  const allowedOrigRefs = new Set([ENTRY_GROUP_LABEL]);
  for (const code of codes) allowedOrigRefs.add(REGIONS[code].label);
  if (codes.length > 0) allowedOrigRefs.add(OTHER_GROUP_LABEL);
  for (const item of groups) allowedOrigRefs.add(item.name);
  for (const item of groups) {
    const mappedCustomName = groupNameMap.get(item.name);
    if (!plan.customJpGroupName && /(?:日本|japan|\bjp\b)/i.test(item.name)) {
      plan.customJpGroupName = mappedCustomName;
    }
    if (!plan.autoSelectGroupName && (/(?:自动选择|自动测速|\bauto\b)/i.test(item.name) || item.group.type === "url-test")) {
      plan.autoSelectGroupName = mappedCustomName;
    }
    blocks.push(
      renderFlattenedScopedCustomGroup(
        item.group,
        item.name,
        mappedCustomName,
        allowedOrigRefs,
        groupNameMap,
        plan.origToNs,
        memberEntries
      )
    );
  }

  // 5) 机场信息组
  if (srcProj.infoGroup !== false) {
    const matched = [];
    for (const item of memberEntries) {
      if (infoRe && infoRe.test(item.name)) matched.push(item.name);
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const lines = [
      "  - name: " + q(groupNameMap.get(INFO_GROUP_LABEL)),
      "    type: select",
      "    proxies:"
    ];
    for (const m of members) lines.push("      - " + q(m));
    blocks.push(lines.join("\n"));
  }

  return blocks;
}

function renderFlattenedPresetMemberGroups(rootProject, plan, memberEntries, usedGroupNames) {
  const member = plan.member;
  const infoRe = safeCompileNikkiRegex(INFO_FILTER);
  const hasSource = memberEntries.length > 0 || plan.nsProviderIds.length > 0;
  if (member.rulePreset === "direct" && !hasSource) {
    plan.presetEntryName = memberEntryGroupName(member);
    plan.entryGroupName = "";
    plan.hasProxySource = false;
    return [];
  }

  const prefix = chooseGroupPrefix(member, usedGroupNames);
  const entryName = prefix + ENTRY_GROUP_LABEL;
  usedGroupNames.add(entryName);
  plan.presetEntryName = entryName;
  plan.entryGroupName = entryName;
  plan.hasProxySource = memberEntries.length > 0;
  plan.jpGroupName = "";
  plan.jpGroupHasNodes = false;
  plan.customJpGroupName = "";
  plan.autoSelectGroupName = "";

  const codes = selectedRegionCodes(rootProject);
  const useRegions = member.groupPreset === "regions" && codes.length > 0;
  const blocks = [];

  if (!useRegions) {
    const list = [];
    if (member.includeDirectToggle !== false) list.push("DIRECT");
    for (const item of memberEntries) {
      if (infoRe && infoRe.test(item.name)) continue;
      list.push(item.name);
    }
    const members = list.length > 0 ? dedupe(list) : ["DIRECT"];
    const lines = [
      "  - name: " + q(entryName),
      "    type: select",
      "    url: " + TEST_URL,
      "    interval: 300",
      "    lazy: true",
      "    proxies:"
    ];
    for (const m of members) lines.push("      - " + q(m));
    blocks.push(lines.join("\n"));
    return blocks;
  }

  const entryLines = [
    "  - name: " + q(entryName),
    "    type: select",
    "    proxies:"
  ];
  for (const code of codes) {
    const rName = prefix + REGIONS[code].label;
    usedGroupNames.add(rName);
    entryLines.push("      - " + q(rName));
  }
  const otherName = prefix + OTHER_GROUP_LABEL;
  usedGroupNames.add(otherName);
  entryLines.push("      - " + q(otherName));
  if (member.includeDirectToggle !== false) entryLines.push("      - " + q("DIRECT"));
  blocks.push(entryLines.join("\n"));

  for (const code of codes) {
    const inc = safeCompileNikkiRegex(effectiveRegex(rootProject, code));
    const matched = [];
    for (const item of memberEntries) {
      if (inc && inc.test(item.name) && !(infoRe && infoRe.test(item.name))) {
        matched.push(item.name);
      }
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const regionGroupName = prefix + REGIONS[code].label;
    if (code === "JP") {
      plan.jpGroupName = regionGroupName;
      plan.jpGroupHasNodes = matched.length > 0;
    }
    const lines = [
      "  - name: " + q(regionGroupName),
      "    type: select",
      "    url: " + TEST_URL,
      "    interval: 300",
      "    lazy: true",
      "    proxies:"
    ];
    for (const m of members) lines.push("      - " + q(m));
    blocks.push(lines.join("\n"));
  }

  const otherExc = safeCompileNikkiRegex(unionExcludeFilter(rootProject));
  const otherMatched = [];
  for (const item of memberEntries) {
    if (!(otherExc && otherExc.test(item.name))) otherMatched.push(item.name);
  }
  const otherMembers = otherMatched.length > 0 ? otherMatched : ["DIRECT"];
  const otherLines = [
    "  - name: " + q(otherName),
    "    type: select",
    "    url: " + TEST_URL,
    "    interval: 300",
    "    lazy: true",
    "    proxies:"
  ];
  for (const m of otherMembers) otherLines.push("      - " + q(m));
  blocks.push(otherLines.join("\n"));

  return blocks;
}

/**
 * 为 Nikki 顶层代理域名自动选择目标策略组：
 * 1. 按成员顺序优先选择带真实节点的「🇯🇵 日本」地区组；
 * 2. 若无，再按成员顺序匹配自定义日本组（名称含 日本 / Japan / JP）；
 * 3. 若无，再按成员顺序回退至任意「🇯🇵 日本」地区组；
 * 4. 若全部成员均无日本节点组，则归入第一个成员的自动选择组（或入口节点选择组）。
 */
function resolveNikkiTopProxyTarget(compiledPlan) {
  const plans = compiledPlan && Array.isArray(compiledPlan.memberPlans) ? compiledPlan.memberPlans : [];
  for (const plan of plans) {
    if (plan.jpGroupName && plan.jpGroupHasNodes) return plan.jpGroupName;
  }
  for (const plan of plans) {
    if (plan.customJpGroupName) return plan.customJpGroupName;
  }
  for (const plan of plans) {
    if (plan.jpGroupName) return plan.jpGroupName;
  }
  const first = plans[0];
  if (first) {
    if (first.autoSelectGroupName) return first.autoSelectGroupName;
    if (first.entryGroupName) return first.entryGroupName;
  }
  for (const plan of plans) {
    if (plan.autoSelectGroupName) return plan.autoSelectGroupName;
    if (plan.entryGroupName) return plan.entryGroupName;
  }
  return "DIRECT";
}

export function buildFlattenedNikkiConfig(project, bundle = {}, options = {}) {
  const p = normalizeProject(project);
  const b = bundle && typeof bundle === "object" ? bundle : {};
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);
  const nikki = resolveEffectiveNikki(p);

  const dnsPort = nikki.dnsListenPort;
  const loopbackTarget = "udp://127.0.0.1:" + dnsPort;
  const fc = p.fullConfig || {};
  const rawDnsCn = Array.isArray(fc.dnsCn) && fc.dnsCn.length ? fc.dnsCn : DEFAULT_DNS_CN;
  const cleanDnsCn = dedupe(rawDnsCn.filter((s) => typeof s === "string" && s.trim() && !isLoopbackDnsServer(s)));
  const dnsCn = cleanDnsCn.length > 0 ? cleanDnsCn : DEFAULT_DNS_CN.slice();
  const dnsForeign = Array.isArray(fc.dnsForeign) && fc.dnsForeign.length ? fc.dnsForeign : DEFAULT_DNS_FOREIGN;
  const enhancedMode = fc.enhancedMode === "redir-host" ? "redir-host" : "fake-ip";
  const effectiveLogLevel = normalizeLogLevel(opts.logLevel, "warning");

  // 复用多人隔离编译结果（命名空间分配、rule-providers 跨方案去重、extraHosts/extraProxyDns 聚合）
  const compiled = compileMultiProfilePlan(p, nikki, {
    inlineCarrierActive: false,
    mixinCarrierActive: false
  });

  // 1) 汇总全部扁平化节点（上游抓取节点 + 根自建节点 + 各成员导入工程自建节点），追踪每成员自建节点重命名防跨用户串线
  const entries = [];
  const usedNames = new Set();
  const pushUniqueProxy = (rawProxy, providerId, customOwnerPlan, customNodeNameMap) => {
    if (!rawProxy || typeof rawProxy !== "object") return;
    const baseName = String(rawProxy.name == null ? "" : rawProxy.name).trim();
    const type = String(rawProxy.type == null ? "" : rawProxy.type).trim();
    const server = String(rawProxy.server == null ? "" : rawProxy.server).trim();
    if (!baseName || !type || !server) return;
    let finalName = baseName;
    let seq = 2;
    while (usedNames.has(finalName)) {
      finalName = baseName + " #" + seq;
      seq += 1;
    }
    usedNames.add(finalName);
    if (customNodeNameMap && !customNodeNameMap.has(baseName)) {
      customNodeNameMap.set(baseName, finalName);
    }
    const cloned = Object.assign({}, rawProxy, { name: finalName });
    entries.push({
      name: finalName,
      providerId: String(providerId || ""),
      proxy: cloned,
      customOwnerPlan: customOwnerPlan || null,
      customNodeNameMap: customNodeNameMap || null
    });
  };

  if (Array.isArray(b.nodes)) {
    for (const item of b.nodes) {
      if (!item || typeof item !== "object") continue;
      const proxyObj = item.proxy && typeof item.proxy === "object" ? item.proxy : item;
      pushUniqueProxy(proxyObj, item.providerId || "", null, null);
    }
  }

  const anyImportedEnabled = compiled.memberPlans.some((mp) => mp.hasImported);
  const anyNonImportedEnabled = compiled.memberPlans.some((mp) => !mp.hasImported);
  const emitRootProviders = !anyImportedEnabled || anyNonImportedEnabled;
  const rootCustomOwnerPlan = compiled.memberPlans.find((mp) => mp.member.role === "owner" && !mp.hasImported)
    || compiled.memberPlans.find((mp) => !mp.hasImported)
    || null;
  if (emitRootProviders) {
    const rootCustomNodeMap = new Map();
    for (const node of p.customNodes) {
      pushUniqueProxy(buildCustomNodeObject(node), "p_custom", rootCustomOwnerPlan, rootCustomNodeMap);
    }
  }
  for (const plan of compiled.memberPlans) {
    if (!plan.hasImported || !plan.sourceProj.customNodes.length) continue;
    const nsCustom = plan.origToNs.get("p_custom");
    if (!nsCustom) continue;
    const memberCustomNodeMap = new Map();
    for (const node of plan.sourceProj.customNodes) {
      pushUniqueProxy(buildCustomNodeObject(node), nsCustom, plan, memberCustomNodeMap);
    }
  }

  // 2) 合并 hosts 与 proxy-server-nameserver-policy（手动优先，回环端口统一对齐 dnsListenPort）
  const mergedHosts = mergeHostsMaps(compiled.extraHosts, b.extraHosts);
  const rawMergedPolicy = mergeProxyDnsMaps(compiled.extraProxyDns, b.extraProxyDns);
  const mergedPolicy = {};
  for (const k of Object.keys(rawMergedPolicy)) {
    const servers = dedupe(rawMergedPolicy[k].map((s) => rewriteLoopbackDnsEntry(s, dnsPort)));
    if (servers.length > 0) mergedPolicy[k] = servers;
  }
  for (const hk of Object.keys(mergedHosts)) {
    if (isIpLiteral(hk)) continue;
    if (hostValueHasNonIpCname(mergedHosts[hk]) && !hasOwn(mergedPolicy, hk)) {
      mergedPolicy[hk] = [loopbackTarget];
    }
  }

  const fakeIpFilters = DEFAULT_FAKE_IP_FILTER.slice();
  if (enhancedMode === "fake-ip") {
    for (const hk of Object.keys(mergedHosts)) {
      const targets = Array.isArray(mergedHosts[hk]) ? mergedHosts[hk] : [mergedHosts[hk]];
      for (const target of targets) {
        if (typeof target !== "string") continue;
        const t = target.trim().replace(/^domain:/i, "");
        if (!t || isIpLiteral(t)) continue;
        if (!fakeIpFilterCovers(fakeIpFilters, t)) fakeIpFilters.push(t);
      }
    }
  }

  const defaultNameservers = DEFAULT_BOOTSTRAP_DNS.slice();
  const mainNameservers = dnsCn.slice();
  const proxyServerNameservers = dnsCn.slice();

  // 3) 头部与 Nikki 路由器基础段
  const geoxBase = geoxBaseUrl(p.ruleSource);
  const ipv6Flag = nikki.ipv6 === true ? "true" : "false";
  const mixedPort = Number.isInteger(fc.mixedPort) && fc.mixedPort >= 1 && fc.mixedPort <= 65535 ? fc.mixedPort : 7890;

  const header = [
    "# " + "=".repeat(60),
    "# Mihomo Forge v" + VERSION + " — Nikki 路由器多人隔离配置（服务端扁平化单文件）",
    "# 生成时间: " + now.toISOString(),
    "# 整合节点数: " + entries.length + " | 代理模式: " + nikki.proxyMode + " | DNS 端口: " + dnsPort,
    "# 部署位置: /etc/nikki/profiles/" + String(nikki.profileFileName || "").replace(/[\r\n]+/g, " "),
    "# 注意: 含真实代理节点凭据，请勿公开分享",
    renderNikkiMetaComment(nikki, "standalone"),
    "# " + "=".repeat(60)
  ].join("\n");

  const baseLines = [
    "mixed-port: " + mixedPort,
    "redir-port: 7891",
    "tproxy-port: 7892",
    "allow-lan: true",
    "mode: rule",
    "log-level: " + effectiveLogLevel,
    "ipv6: " + ipv6Flag,
    'external-controller: "[::]:9090"',
    "external-ui: ui",
    "find-process-mode: off",
    "unified-delay: true",
    "tcp-concurrent: true",
    "keep-alive-interval: 30",
    "keep-alive-idle: 600"
  ];
  if (nikki.lowMemory !== false) {
    baseLines.push("geodata-loader: memconservative");
  }
  baseLines.push(
    "profile:",
    "  store-selected: true",
    "  store-fake-ip: true",
    "geox-url:",
    "  geoip: " + geoxBase + "geoip.dat",
    "  geosite: " + geoxBase + "geosite.dat",
    "  mmdb: " + geoxBase + "country.mmdb"
  );

  if (nikki.proxyMode === "redirect-tun") {
    baseLines.push(
      "tun:",
      "  enable: true",
      "  stack: mixed",
      "  device: nikki",
      '  dns-hijack: ["any:53", "tcp://any:53"]',
      "  auto-route: true",
      "  auto-detect-interface: true",
      "  strict-route: false",
      "  mtu: 1500"
    );
  } else {
    baseLines.push(
      "tun:",
      "  enable: false"
    );
  }

  baseLines.push.apply(baseLines, DEFAULT_SNIFFER_LINES);

  const hostLines = renderHostsLines(mergedHosts);
  if (hostLines.length > 0) baseLines.push.apply(baseLines, hostLines);

  // 先渲染扁平化策略组以确认各成员真实节点与最终组名，再渲染 DNS 段（输出顺序不变）
  const usedGroupNames = new Set();
  const groupBlocks = [];
  for (const plan of compiled.memberPlans) {
    const allowedSet = new Set(plan.nsProviderIds);
    const memberEntries = entries.filter((e) => allowedSet.has(e.providerId));
    if (plan.hasImported && plan.importMode === "full") {
      groupBlocks.push.apply(groupBlocks, renderFlattenedFullProfileGroups(plan.sourceProj, plan, memberEntries, usedGroupNames));
    } else if (plan.member.role === "owner") {
      groupBlocks.push.apply(groupBlocks, renderFlattenedFullProfileGroups(p, plan, memberEntries, usedGroupNames));
    } else {
      groupBlocks.push.apply(groupBlocks, renderFlattenedPresetMemberGroups(p, plan, memberEntries, usedGroupNames));
    }
  }

  const fallbackAction = NIKKI_FALLBACK_ACTIONS.indexOf(nikki.fallbackAction) >= 0 ? nikki.fallbackAction : "DIRECT";
  const foreignDnsProxyGroup = resolveNikkiForeignDnsProxyGroup(compiled);
  const { dnsLines, foreignDnsFallbackRules } = buildNikkiDnsBlock({
    dnsPort,
    ipv6Flag,
    enhancedMode,
    fakeIpRange: "198.18.0.1/16",
    hasHosts: hostLines.length > 0,
    defaultNameservers,
    fakeIpFilters,
    proxyServerNameservers,
    mergedPolicy,
    dnsCn,
    dnsForeign,
    mainNameservers,
    foreignDnsProxyGroup,
    fallbackAction
  });

  baseLines.push.apply(baseLines, dnsLines);

  // 4) 顶层 proxies（重写自建节点 dialer-proxy 防组名失效/跨用户串线，并展开 hosts 域名别名）
  const parts = [header, baseLines.join("\n")];
  const aliasMap = buildDomainAliasMap(mergedHosts);
  if (entries.length === 0) {
    parts.push("proxies: []");
  } else {
    parts.push("proxies:\n" + entries.map((e) => {
      const dialerFixed = (e.customOwnerPlan || e.customNodeNameMap)
        ? remapNodeDialerProxy(e.proxy, e.customOwnerPlan ? e.customOwnerPlan.groupNameMap : null, e.customNodeNameMap)
        : e.proxy;
      return renderFlattenedProxyBlock(expandProxyServerFromHosts(dialerFixed, aliasMap));
    }).join("\n\n"));
  }

  // 5) 严格多人隔离的扁平化 proxy-groups（使用 v1.3.4 [<username>] 前缀与重名消歧）
  parts.push(groupBlocks.length > 0 ? ("proxy-groups:\n" + groupBlocks.join("\n\n")) : "proxy-groups: []");

  // 6) rule-providers（全员去重共享）
  if (compiled.ruleProvidersPart) parts.push(compiled.ruleProvidersPart);

  // 7) rules 与 sub-rules（自动注入 DoH 防回环直连规则 + 可选顶层域名代理规则）
  const extraDohHosts = collectDirectHostsFromPolicy(mergedPolicy, b.proxyDnsDirectDomains);
  const topProxyDomains = dedupe(
    (Array.isArray(opts.topProxyDomains) ? opts.topProxyDomains : [])
      .map((d) => String(d == null ? "" : d).trim().toLowerCase())
      .filter(Boolean)
  );
  const extraTopRules = [];
  if (topProxyDomains.length > 0) {
    const targetGroup = resolveNikkiTopProxyTarget(compiled);
    for (const domain of topProxyDomains) {
      extraTopRules.push("DOMAIN," + domain + "," + targetGroup);
    }
  }
  const { rulesPart, subRulesPart } = renderTopRulesAndSubRules(
    p,
    nikki,
    compiled,
    extraDohHosts,
    extraTopRules,
    foreignDnsFallbackRules
  );
  parts.push(rulesPart, subRulesPart);

  const output = parts.join("\n\n") + "\n";
  if (/(^|\n)proxy-providers:(\n|$)/.test(output)) {
    throw new Error("Nikki 扁平化配置自检失败：不应包含 proxy-providers 段");
  }
  verifyNikkiConfig(output, Object.assign({}, p, { nikki: Object.assign({}, nikki, { profileMode: "standalone" }) }));
  return output;
}

// ============================================================
// §9 buildNikkiMixin（/etc/nikki/mixin.yaml，供 Nikki 远程主订阅 yq 合并）
// ============================================================

export function buildNikkiMixin(project, options = {}) {
  const p = normalizeProject(project);
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);
  const nikki = resolveEffectiveNikki(p);

  const compiled = compileMultiProfilePlan(p, nikki, {
    inlineCarrierActive: false,
    mixinCarrierActive: true
  });
  const carrierId = compiled.primaryCarrier ? compiled.primaryCarrier.origProviderId : "";
  const dnsPort = nikki.dnsListenPort;
  const loopbackTarget = "udp://127.0.0.1:" + dnsPort;
  const ipv6Flag = nikki.ipv6 === true ? "true" : "false";
  const fc = p.fullConfig || {};
  const rawDnsCn = Array.isArray(fc.dnsCn) && fc.dnsCn.length ? fc.dnsCn : DEFAULT_DNS_CN;
  const cleanDnsCn = dedupe(rawDnsCn.filter((s) => typeof s === "string" && s.trim() && !isLoopbackDnsServer(s)));
  const proxyServerNameservers = cleanDnsCn.length > 0 ? cleanDnsCn : DEFAULT_DNS_CN.slice();

  const extraHosts = compiled.extraHosts;
  const mergedPolicy = {};
  for (const k of Object.keys(compiled.extraProxyDns)) {
    mergedPolicy[k] = dedupe(compiled.extraProxyDns[k].map((s) => rewriteLoopbackDnsEntry(s, dnsPort)));
  }
  for (const hk of Object.keys(extraHosts)) {
    if (isIpLiteral(hk)) continue;
    if (hostValueHasNonIpCname(extraHosts[hk]) && !hasOwn(mergedPolicy, hk)) {
      mergedPolicy[hk] = [loopbackTarget];
    }
  }

  const header = [
    "# " + "=".repeat(60),
    "# Mihomo Forge v" + VERSION + " — Nikki Mixin 多人隔离叠层 (/etc/nikki/mixin.yaml)",
    "# 生成时间: " + now.toISOString(),
    "# 主订阅: " + (carrierId || "未指定（全部走 proxy-providers）") +
      " | 代理模式: " + nikki.proxyMode + " | DNS 端口: " + dnsPort,
    "# 用法: 上传到路由器 /etc/nikki/mixin.yaml，并在 Nikki 中启用远程主订阅 + Mixin",
    "# 注意: 含其余订阅 URL / 节点凭据，请勿公开分享",
    renderNikkiMetaComment(nikki, "mixin"),
    "# " + "=".repeat(60)
  ].join("\n");

  const baseLines = [
    "ipv6: " + ipv6Flag,
    "find-process-mode: off"
  ];
  if (nikki.lowMemory !== false) {
    baseLines.push("geodata-loader: memconservative");
  }
  if (nikki.proxyMode === "redirect-tun") {
    baseLines.push(
      "tun:",
      "  enable: true",
      "  stack: mixed",
      "  device: nikki"
    );
  } else {
    baseLines.push(
      "tun:",
      "  enable: false"
    );
  }

  baseLines.push.apply(baseLines, DEFAULT_SNIFFER_LINES);

  const hostLines = renderHostsLines(extraHosts);
  if (hostLines.length > 0) baseLines.push.apply(baseLines, hostLines);

  const dnsLines = [
    "dns:",
    "  listen: " + q("[::]:" + dnsPort),
    "  ipv6: " + ipv6Flag
  ];
  if (hostLines.length > 0) {
    dnsLines.push("  use-hosts: true");
  }
  if (hasDomainDnsServer(mergedPolicy, [proxyServerNameservers])) {
    dnsLines.push("  default-nameserver:");
    for (const addr of DEFAULT_BOOTSTRAP_DNS) dnsLines.push("    - " + renderDnsEntry(addr, false));
  }
  // 显式覆盖远程主订阅可能携带的回环 proxy-server-nameserver（如 udp://127.0.0.1:7874），
  // 避免其余订阅节点域名命中 Fake-IP 或死端口；主订阅自身 hosts 由部署 Hook 动态按实测端口分流。
  dnsLines.push("  proxy-server-nameserver:");
  for (const addr of proxyServerNameservers) dnsLines.push("    - " + renderDnsEntry(addr, false));
  const policyLines = renderPolicyLines(mergedPolicy);
  if (policyLines.length > 0) {
    dnsLines.push.apply(dnsLines, policyLines);
  }
  dnsLines.push("  direct-nameserver:");
  for (const addr of proxyServerNameservers) dnsLines.push("    - " + renderDnsEntry(addr, false));
  dnsLines.push("  direct-nameserver-follow-policy: false");
  baseLines.push.apply(baseLines, dnsLines);

  const parts = [header, baseLines.join("\n")];
  if (compiled.providerBlocks.length > 0) {
    parts.push("proxy-providers:\n" + compiled.providerBlocks.join("\n\n"));
  }

  parts.push(compiled.groupBlocks.length > 0 ? ("proxy-groups:\n" + compiled.groupBlocks.join("\n\n")) : "proxy-groups: []");

  if (compiled.ruleProvidersPart) parts.push(compiled.ruleProvidersPart);

  const { rulesPart, subRulesPart } = renderTopRulesAndSubRules(p, nikki, compiled, []);
  parts.push(rulesPart, subRulesPart);

  const output = parts.join("\n\n") + "\n";
  verifyNikkiConfig(output, Object.assign({}, p, { nikki: Object.assign({}, nikki, { profileMode: "mixin" }) }));
  return output;
}

// ============================================================
// §10 buildNikkiDeployScript（幂等 OpenWrt Shell 部署脚本）
// ============================================================

function shQuote(value) {
  return "'" + String(value == null ? "" : value).replace(/'/g, "'\\''") + "'";
}

function isSingleHostIpv4(ip) {
  const s = String(ip == null ? "" : ip).trim();
  return /^\d{1,3}(?:\.\d{1,3}){3}(?:\/32)?$/.test(s);
}

function stripHostCidr32(ip) {
  const s = String(ip == null ? "" : ip).trim();
  return s.endsWith("/32") ? s.slice(0, -3) : s;
}

function buildMixinHostsDnsHookLines(proxyServerNameservers) {
  const safeDns = dedupe(
    (Array.isArray(proxyServerNameservers) ? proxyServerNameservers : [])
      .map((s) => String(s == null ? "" : s).trim().replace(/'/g, ""))
      .filter((s) => s && !isLoopbackDnsServer(s))
  );
  const fallbackDnsJson = JSON.stringify(safeDns.length > 0 ? safeDns : DEFAULT_DNS_CN);
  const bootstrapDnsJson = JSON.stringify(DEFAULT_BOOTSTRAP_DNS);
  const steamFilterJson = JSON.stringify(DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER);

  return [
    "#!/bin/sh",
    "# Mihomo Forge — Nikki Mixin 动态 hosts / 回环 DNS 分流 Hook",
    "# 每次 Nikki 启动或自动更新远程主订阅并合并 /etc/nikki/mixin.yaml 后自动执行：",
    "#   1) 读取合并后生效的 dns.listen 端口（兼容 1053 / 7874 等任意端口）",
    "#   2) 剥离顶层 dns.proxy-server-nameserver 中的回环地址（清空时补国内 DoH），避免其余订阅撞 Fake-IP 或死端口",
    "#   3) 重写 proxy-server-nameserver-policy 中旧回环端口，并将最新主订阅 .hosts 全部非 IP 域名动态分流至本机端口（保留已有专属 DoH）",
    "#   4) 在 fake-ip 黑名单模式下将 Steam 国内 CDN 域名与 .hosts 的非 IP CNAME 目标补入 dns.fake-ip-filter",
    "set -eu",
    "",
    'CFG="${1:-/etc/nikki/run/config.yaml}"',
    '[ -f "$CFG" ] || exit 0',
    "command -v yq >/dev/null 2>&1 || exit 0",
    "",
    "LISTEN_RAW=$(yq -r '.dns.listen // \"\"' \"$CFG\" 2>/dev/null || true)",
    "DNS_PORT=$(printf '%s\\n' \"$LISTEN_RAW\" | sed -n 's/.*:\\([0-9][0-9]*\\)$/\\1/p' | head -n 1)",
    '[ -n "$DNS_PORT" ] || DNS_PORT="1053"',
    'LOOPBACK="udp://127.0.0.1:${DNS_PORT}"',
    "",
    'HAS_HOSTS=$(yq -r \'((.hosts // {}) | length) > 0\' "$CFG" 2>/dev/null || echo "false")',
    'HAS_LOOP_PSN=$(yq -r \'((.dns."proxy-server-nameserver" // []) | any_c(test("(?i)(127\\\\.|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\])")))\' "$CFG" 2>/dev/null || echo "false")',
    'HAS_LOOP_POL=$(yq -r \'((.dns."proxy-server-nameserver-policy" // {}) | to_entries | map(.value) | flatten | any_c(test("(?i)(127\\\\.|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\])")))\' "$CFG" 2>/dev/null || echo "false")',
    'NEED_STEAM_FILTER=$(yq -r \'((.dns."enhanced-mode" // "fake-ip") == "fake-ip") and (((.dns."fake-ip-filter-mode" // "blacklist") | downcase) != "whitelist") and (((' + steamFilterJson + ' - (.dns."fake-ip-filter" // [])) | length) > 0)\' "$CFG" 2>/dev/null || echo "false")',
    'if [ "$HAS_HOSTS" != "true" ] && [ "$HAS_LOOP_PSN" != "true" ] && [ "$HAS_LOOP_POL" != "true" ] && [ "$NEED_STEAM_FILTER" != "true" ]; then',
    "  exit 0",
    "fi",
    "",
    'LOOPBACK="$LOOPBACK" yq -M -i \'',
    '  .dns."proxy-server-nameserver" = (',
    '    (.dns."proxy-server-nameserver" // [])',
    '    | map(select(test("(?i)(127\\\\.|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\])") | not))',
    "  ) |",
    '  if (.dns."proxy-server-nameserver" | length) == 0 then',
    '    .dns."proxy-server-nameserver" = ' + fallbackDnsJson,
    "  else . end |",
    '  if ((.dns."default-nameserver" // []) | length) == 0 then',
    '    .dns."default-nameserver" = ' + bootstrapDnsJson,
    "  else . end |",
    '  if ((.dns."proxy-server-nameserver-policy" // {}) | length) > 0 then',
    '    .dns."proxy-server-nameserver-policy" |= with_entries(',
    "      .value = (",
    "        [.value] | flatten",
    '        | map(if test("(?i)^((udp|tcp)://)?(127\\\\.[0-9.]+|localhost|0\\\\.0\\\\.0\\\\.0|\\\\[::1\\\\]):[0-9]+$") then strenv(LOOPBACK) else . end)',
    "        | unique",
    "      )",
    "    )",
    "  else . end |",
    "  if ((.hosts // {}) | length) > 0 then",
    '    .dns."use-hosts" = true |',
    '    .dns."proxy-server-nameserver-policy" = (',
    '      (.dns."proxy-server-nameserver-policy" // {}) as $existing |',
    "      (",
    "        (.hosts // {})",
    "        | to_entries",
    '        | map(select(.key | test("^([0-9]{1,3}\\\\.){3}[0-9]{1,3}$|:") | not))',
    '        | map({"key": .key, "value": [strenv(LOOPBACK)]})',
    "        | from_entries",
    "      ) * $existing",
    "    )",
    "  else . end |",
    '  if ((.dns."enhanced-mode" // "fake-ip") == "fake-ip") and (((.dns."fake-ip-filter-mode" // "blacklist") | downcase) != "whitelist") then',
    '    .dns."fake-ip-filter" = (',
    '      ((.dns."fake-ip-filter" // []) + ' + steamFilterJson + ' + (',
    "        (.hosts // {})",
    "        | to_entries",
    "        | map(.value)",
    "        | flatten",
    '        | map(select(tag == "!!str"))',
    '        | map(sub("(?i)^domain:"; ""))',
    '        | map(select(test("^([0-9]{1,3}\\\\.){3}[0-9]{1,3}$|:") | not))',
    "      )) | unique",
    "    )",
    "  else . end",
    '\' "$CFG"'
  ];
}

/**
 * 生成声明式路由器部署规格（供路由器原生 ucode 后端直接经 uci/fs 模块安全执行，避免下发任意 Shell 脚本）。
 */
export function buildNikkiDeclarativeSpec(project) {
  const p = normalizeProject(project);
  const nikki = resolveEffectiveNikki(p);

  const profileMode = nikki.profileMode === "mixin" ? "mixin" : "standalone";
  const proxyMode = nikki.proxyMode === "redirect-tun" ? "redirect-tun" : "tproxy";
  const dnsListenPort = Number(nikki.dnsListenPort) || DEFAULT_NIKKI_DNS_PORT;
  const ipv6 = nikki.ipv6 === true;
  const routerProxy = nikki.routerProxy === true;
  const disableFlowOffload = nikki.disableFlowOffload !== false;
  const profileFileName = nikki.profileFileName || "forge-nikki.yaml";
  const geoipMmdbUrl = geoxBaseUrl(p.ruleSource) + "country.mmdb";
  const fc = p.fullConfig || {};
  const rawDnsCn = Array.isArray(fc.dnsCn) && fc.dnsCn.length ? fc.dnsCn : DEFAULT_DNS_CN;
  const cleanDnsCn = dedupe(rawDnsCn.filter((s) => typeof s === "string" && s.trim() && !isLoopbackDnsServer(s)));
  const hookFallbackDns = cleanDnsCn.length > 0 ? cleanDnsCn : DEFAULT_DNS_CN.slice();

  const staticDhcpEntries = [];
  const memberWhitelists = [];
  const seenWhitelistIps = new Set();

  for (const member of nikki.members) {
    if (!member || member.enabled !== true) continue;
    const memberIps = [];
    for (const dev of member.devices || []) {
      const rawIp = String(dev.ip == null ? "" : dev.ip).trim();
      if (!rawIp) continue;
      const aclIp = stripHostCidr32(rawIp);
      if (!seenWhitelistIps.has(aclIp)) {
        seenWhitelistIps.add(aclIp);
        memberIps.push(aclIp);
      }
      if (dev.staticDhcp === true && dev.mac && isSingleHostIpv4(rawIp)) {
        staticDhcpEntries.push({
          name: dev.name || (member.id + "-" + aclIp.split(".").pop()),
          mac: String(dev.mac).trim().toLowerCase(),
          ip: aclIp
        });
      }
    }
    if (memberIps.length > 0) {
      memberWhitelists.push({
        id: member.id,
        name: memberDisplayName(member),
        ips: memberIps
      });
    }
  }

  return {
    profileMode,
    proxyMode,
    dnsListenPort,
    ipv6,
    routerProxy,
    disableFlowOffload,
    profileFileName,
    geoipMmdbUrl,
    hookFallbackDns,
    bootstrapDns: DEFAULT_BOOTSTRAP_DNS.slice(),
    staticDhcpEntries,
    memberWhitelists
  };
}

export function buildNikkiDeployScript(project, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);
  const spec = buildNikkiDeclarativeSpec(project);

  const profileMode = spec.profileMode;
  const proxyMode = spec.proxyMode;
  const dnsPort = spec.dnsListenPort;
  const ipv6Int = spec.ipv6 ? "1" : "0";
  const routerProxyInt = spec.routerProxy ? "1" : "0";
  const profileFileName = spec.profileFileName;
  const geoipMmdbUrl = spec.geoipMmdbUrl;
  const hookFallbackDns = spec.hookFallbackDns;
  const staticDhcpEntries = spec.staticDhcpEntries;
  const memberWhitelists = spec.memberWhitelists;
  const nikki = { disableFlowOffload: spec.disableFlowOffload };

  const lines = [
    "#!/bin/sh",
    "# ============================================================",
    "# Mihomo Forge v" + VERSION + " — OpenWrt / Nikki 一键部署脚本 (nikki-deploy.sh)",
    "# 生成时间: " + now.toISOString(),
    "# 模式: " + profileMode + " | 代理方式: " + proxyMode + " | DNS 监听: [::]:" + dnsPort,
    "# 幂等脚本：重复执行不会产生重复的静态 DHCP 或重复白名单条目",
    "# ============================================================",
    "set -eu",
    "",
    "PROFILE_MODE=" + shQuote(profileMode),
    "PROFILE_FILE=" + shQuote(profileFileName),
    "DNS_LISTEN=" + shQuote("[::]:" + dnsPort),
    "GEOIP_MMDB_URL=" + shQuote(geoipMmdbUrl),
    'APPLY_STATIC_DHCP="${APPLY_STATIC_DHCP:-1}"',
    'APPLY_FLOW_OFFLOAD="${APPLY_FLOW_OFFLOAD:-1}"',
    'APPLY_UCI="${APPLY_UCI:-1}"',
    'APPLY_RESTART="${APPLY_RESTART:-1}"',
    "",
    'echo "[forge-nikki] 开始应用 Mihomo Forge v' + VERSION + ' 路由器配置..."'
  ];

  // Step 1: 静态 DHCP 绑定（先检查现有 MAC/IP，避免重复追加）
  lines.push("");
  if (staticDhcpEntries.length > 0) {
    lines.push(
      "# 1) 幂等写入 OpenWrt 静态 DHCP 租约（先按 MAC / IP 查重）",
      "ensure_static_dhcp() {",
      '  _name="$1"',
      '  _mac="$2"',
      '  _ip="$3"',
      '  _found=""',
      "  for _sec in $(uci show dhcp 2>/dev/null | sed -n 's/^dhcp\\.\\([^.=]*\\)=host$/\\1/p'); do",
      "    _cur_mac=$(uci -q get \"dhcp.${_sec}.mac\" | tr 'A-Z' 'a-z' || true)",
      '    _cur_ip=$(uci -q get "dhcp.${_sec}.ip" || true)',
      '    if [ "$_cur_mac" = "$_mac" ] || [ "$_cur_ip" = "$_ip" ]; then',
      '      _found="$_sec"',
      "      break",
      "    fi",
      "  done",
      '  if [ -n "$_found" ]; then',
      '    echo "[forge-nikki] 更新已有静态 DHCP: ${_name} (${_mac} -> ${_ip}) [dhcp.${_found}]"',
      '    uci set "dhcp.${_found}.name=${_name}"',
      '    uci set "dhcp.${_found}.mac=${_mac}"',
      '    uci set "dhcp.${_found}.ip=${_ip}"',
      "  else",
      '    echo "[forge-nikki] 新增静态 DHCP: ${_name} (${_mac} -> ${_ip})"',
      "    _new=$(uci add dhcp host)",
      '    uci set "dhcp.${_new}.name=${_name}"',
      '    uci set "dhcp.${_new}.mac=${_mac}"',
      '    uci set "dhcp.${_new}.ip=${_ip}"',
      "  fi",
      "}",
      'if [ "${APPLY_STATIC_DHCP}" = "1" ]; then'
    );
    for (const entry of staticDhcpEntries) {
      lines.push("  ensure_static_dhcp " + shQuote(entry.name) + " " + shQuote(entry.mac) + " " + shQuote(entry.ip));
    }
    lines.push(
      "  uci commit dhcp",
      "  /etc/init.d/dnsmasq reload",
      "else",
      '  echo "[forge-nikki] 跳过静态 DHCP 写入 (APPLY_STATIC_DHCP=${APPLY_STATIC_DHCP})"',
      "fi"
    );
  } else {
    lines.push("# 1) 无已启用的静态 DHCP 设备条目，跳过 dhcp 配置");
  }

  // Step 2: 关闭防火墙软件/硬件流卸载
  lines.push("");
  if (nikki.disableFlowOffload !== false) {
    lines.push(
      "# 2) 关闭防火墙软件/硬件流卸载（防止与 TProxy 透明代理冲突）",
      'if [ "${APPLY_FLOW_OFFLOAD}" = "1" ]; then',
      '  echo "[forge-nikki] 关闭 firewall flow_offloading / flow_offloading_hw"',
      "  uci set firewall.@defaults[0].flow_offloading='0'",
      "  uci set firewall.@defaults[0].flow_offloading_hw='0'",
      "  uci commit firewall",
      "  /etc/init.d/firewall reload",
      "else",
      '  echo "[forge-nikki] 跳过防火墙流卸载修改 (APPLY_FLOW_OFFLOAD=${APPLY_FLOW_OFFLOAD})"',
      "fi"
    );
  } else {
    lines.push("# 2) 按配置保留防火墙流卸载设置（disableFlowOffload=false）");
  }

  // Step 3 & Step 4: 配置 Nikki Profile / Mixin / 代理模式 / DNS / 保护标志与严格白名单
  lines.push(
    "",
    "# 3) 配置 Nikki 主配置、代理模式、Mixin 防覆盖保护项与白名单",
    'if [ "${APPLY_UCI}" = "1" ]; then',
    '  if [ ! -f /etc/config/nikki ]; then',
    '    echo "[forge-nikki] 错误：未找到 /etc/config/nikki，请先安装 luci-app-nikki" >&2',
    "    exit 1",
    "  fi"
  );

  if (profileMode === "standalone") {
    lines.push(
      '  if [ ! -f "/etc/nikki/profiles/${PROFILE_FILE}" ]; then',
      '    echo "[forge-nikki] 提示：尚未检测到 /etc/nikki/profiles/${PROFILE_FILE}，请记得上传配置文件后再启动"',
      "  fi",
      '  uci set nikki.config.profile="file:${PROFILE_FILE}"',
      "  uci set nikki.config.mixin='1'",
      "  uci set nikki.mixin.mixin_file_content='0'"
    );
  } else {
    lines.push(
      '  if [ ! -f /etc/nikki/mixin.yaml ]; then',
      '    echo "[forge-nikki] 提示：尚未检测到 /etc/nikki/mixin.yaml，请记得上传 Mixin 叠层文件"',
      "  fi",
      "  # Mixin 模式保留现有远程主订阅，启用 /etc/nikki/mixin.yaml 叠加",
      "  uci set nikki.config.mixin='1'",
      "  uci set nikki.mixin.mixin_file_content='1'",
      "",
      "  # 安装/更新 Mihomo Forge 动态 hosts/DNS 分流 Hook（主订阅自动更新后自动同步 .hosts -> 本机 DNS 端口）",
      "  mkdir -p /etc/nikki/scripts",
      "  _mf_hook_tmp=\"/etc/nikki/scripts/forge-mixin-hook.sh.mf-tmp.$$\"",
      "  cat << 'MF_HOOK_EOF' > \"$_mf_hook_tmp\""
    );
    lines.push.apply(lines, buildMixinHostsDnsHookLines(hookFallbackDns));
    lines.push(
      "MF_HOOK_EOF",
      '  if sh -n "$_mf_hook_tmp" 2>/dev/null; then',
      '    chmod 755 "$_mf_hook_tmp"',
      '    mv -f "$_mf_hook_tmp" /etc/nikki/scripts/forge-mixin-hook.sh',
      '    echo "[forge-nikki] 已更新动态 hosts/DNS Hook：/etc/nikki/scripts/forge-mixin-hook.sh"',
      "  else",
      '    rm -f -- "$_mf_hook_tmp"',
      '    echo "[forge-nikki] 警告：动态 Hook 语法检查未通过，已跳过写入" >&2',
      "  fi",
      '  if [ -f /etc/init.d/nikki ] && ! grep -q "mihomo-forge-mixin-hook" /etc/init.d/nikki; then',
      '    _mf_init_tmp="/etc/init.d/.nikki.mf-tmp.$$"',
      "    awk '",
      "      { print }",
      '      !done && index($0, "$MIXIN_FILE_PATH") > 0 && index($0, "yq") > 0 {',
      '        print "\\t\\t\\t[ -x /etc/nikki/scripts/forge-mixin-hook.sh ] && /etc/nikki/scripts/forge-mixin-hook.sh \\"$RUN_PROFILE_PATH\\" # mihomo-forge-mixin-hook"',
      "        done = 1",
      "      }",
      '    \' /etc/init.d/nikki > "$_mf_init_tmp"',
      '    if grep -q "mihomo-forge-mixin-hook" "$_mf_init_tmp" && sh -n "$_mf_init_tmp" 2>/dev/null; then',
      '      chmod 755 "$_mf_init_tmp"',
      '      mv -f "$_mf_init_tmp" /etc/init.d/nikki',
      '      echo "[forge-nikki] 已在 /etc/init.d/nikki 挂接动态 hosts/DNS Hook（主订阅自动更新后自动生效）"',
      "    else",
      '      rm -f -- "$_mf_init_tmp"',
      '      echo "[forge-nikki] 提示：未在 /etc/init.d/nikki 匹配到标准 Mixin 合并行，跳过 Hook 挂接"',
      "    fi",
      "  fi"
    );
  }

  lines.push("  uci set nikki.config.enabled='1'");
  if (proxyMode === "tproxy") {
    lines.push(
      "  uci set nikki.proxy.tcp_mode='tproxy'",
      "  uci set nikki.proxy.udp_mode='tproxy'"
    );
  } else {
    lines.push(
      "  uci set nikki.proxy.tcp_mode='redirect'",
      "  uci set nikki.proxy.udp_mode='tun'"
    );
  }

  lines.push(
    "  uci set nikki.proxy.enabled='1'",
    "  uci set nikki.proxy.ipv4_proxy='1'",
    "  uci set nikki.proxy.ipv6_proxy=" + shQuote(ipv6Int),
    "  uci set nikki.proxy.ipv4_dns_hijack='1'",
    "  uci set nikki.proxy.ipv6_dns_hijack=" + shQuote(ipv6Int),
    "  uci set nikki.proxy.router_proxy=" + shQuote(routerProxyInt),
    "",
    "  # 保护项：对齐 DNS 端口与国内 GeoIP 镜像，禁止 LuCI Mixin 覆盖核心路由/DNS 策略",
    '  uci set nikki.mixin.dns_listen="${DNS_LISTEN}"',
    '  uci set nikki.mixin.geoip_mmdb_url="${GEOIP_MMDB_URL}"',
    "  uci set nikki.mixin.ipv6=" + shQuote(ipv6Int),
    "  uci set nikki.mixin.dns_ipv6=" + shQuote(ipv6Int),
    "  uci set nikki.mixin.hosts='0'",
    "  uci set nikki.mixin.dns_nameserver='0'",
    "  uci set nikki.mixin.proxy_server_nameserver_policy='0'",
    "  uci set nikki.mixin.dns_proxy_server_nameserver_policy='0'",
    "  uci set nikki.mixin.dns_nameserver_policy='0'",
    "  uci set nikki.mixin.fake_ip_filter='0'",
    "  uci set nikki.mixin.sniffer_sniff='0'",
    "  uci set nikki.mixin.rule='0'",
    "  uci set nikki.mixin.rule_provider='0'"
  );

  // Step 4: 严格白名单 lan_access_control（先删默认全网通配项，再按成员写入设备 IP）
  lines.push(
    "",
    "  # 4) 重建严格白名单 lan_access_control（删除默认全网通配项，未登记设备 100% 旁路直连）",
    '  echo "[forge-nikki] 写入 lan_access_control 白名单"',
    "  while uci -q delete nikki.@lan_access_control[0]; do :; done"
  );

  if (memberWhitelists.length > 0) {
    for (const mw of memberWhitelists) {
      const safeCommentName = String(mw.name || "").replace(/[\r\n]+/g, " ");
      const safeCommentId = String(mw.id || "").replace(/[\r\n]+/g, " ");
      lines.push(
        "  # 成员: " + safeCommentName + " (" + safeCommentId + ")",
        "  _acl=$(uci add nikki lan_access_control)",
        '  uci set "nikki.${_acl}.enabled=1"',
        '  uci set "nikki.${_acl}.proxy=1"',
        '  uci set "nikki.${_acl}.dns=1"'
      );
      for (const ip of mw.ips) {
        lines.push('  uci add_list "nikki.${_acl}.ip="' + shQuote(ip));
      }
    }
  } else {
    lines.push('  echo "[forge-nikki] 警告：当前没有已启用成员的设备 IP，白名单为空（所有 LAN 设备均旁路直连）"');
  }

  lines.push(
    "  uci commit nikki",
    "else",
    '  echo "[forge-nikki] 跳过 Nikki UCI 与白名单写入 (APPLY_UCI=${APPLY_UCI})"',
    "fi"
  );

  // Step 5: 重启并输出 nft 透明代理核验
  lines.push(
    "",
    "# 5) 重启 Nikki 并核验 nftables 规则",
    'if [ "${APPLY_RESTART}" = "1" ]; then',
    '  echo "[forge-nikki] 重启 Nikki 服务..."',
    "  /etc/init.d/nikki restart",
    "  sleep 2",
    '  echo "[forge-nikki] === nftables 透明代理核验 ==="',
    "  if command -v nft >/dev/null 2>&1; then",
    "    nft list table inet nikki 2>/dev/null | head -n 60 || nft list chains inet nikki 2>/dev/null || true",
    "  else",
    '    echo "[forge-nikki] 未检测到 nft 命令，请在 LuCI 面板核验 Nikki 状态"',
    "  fi",
    "else",
    '  echo "[forge-nikki] 跳过重启 Nikki 服务 (APPLY_RESTART=${APPLY_RESTART})"',
    "fi",
    'echo "[forge-nikki] 部署完成。"'
  );

  return lines.join("\n") + "\n";
}

// ============================================================
// §11 verifyNikkiConfig（静态硬断言：隔离零泄露 / 端口对齐 / 兜底与子规则完整）
// ============================================================

export function verifyNikkiConfig(yamlText, project) {
  if (typeof yamlText !== "string" || yamlText.trim() === "") {
    throw new Error("Nikki 配置自检失败：配置内容为空");
  }
  const p = normalizeProject(project || {});
  const nikki = normalizeNikkiConfig(p.nikki, p);
  const isMixin = nikki.profileMode === "mixin";
  const lines = splitLines(yamlText);

  // 1) 必选顶层段检查
  const requiredTop = isMixin
    ? ["dns", "proxy-groups", "rules", "sub-rules"]
    : ["mixed-port", "sniffer", "dns", "proxies", "proxy-groups", "rules", "sub-rules"];
  for (const key of requiredTop) {
    if (findTopLevelBlock(lines, key) < 0 && !new RegExp("^" + key + ":\\s*\\S", "m").test(yamlText)) {
      throw new Error("Nikki 配置自检失败：缺少必要配置段 " + key);
    }
  }

  // 2) 策略组严格隔离硬断言：绝对禁止 include-all / include-all-providers
  const groupsSectionLines = sliceTopLevelSection(lines, "proxy-groups");
  const groupsText = groupsSectionLines.join("\n");
  if (/^\s*include-all\s*:\s*true\b/m.test(groupsText)) {
    throw new Error("Nikki 配置自检失败：proxy-groups 禁止使用 include-all: true（会破坏多人节点池隔离）");
  }
  if (/^\s*include-all-providers\s*:\s*true\b/m.test(groupsText)) {
    throw new Error("Nikki 配置自检失败：proxy-groups 禁止使用 include-all-providers: true（会破坏多人节点池隔离）");
  }

  const hasEmptyProxies = /(^|\n)proxies:\s*\[\](\n|$)/.test(yamlText);
  if (!isMixin && hasEmptyProxies && /^\s*include-all-proxies\s*:\s*true\b/m.test(groupsText)) {
    throw new Error("Nikki 配置自检失败：proxies 为空时不应出现 include-all-proxies: true");
  }

  // 检查仅单一主载体持有者可使用 include-all-proxies，其余成员分组严禁出现
  const primaryHolder = selectPrimaryCarrier(p, nikki);
  const allowedCarrierMemberId = primaryHolder && primaryHolder.memberId
    ? primaryHolder.memberId
    : ((nikki.members.find((m) => m && m.role === "owner") || {}).id || "");
  const simUsedNames = new Set();
  const disallowedEntryNames = new Set();
  const disallowedPrefixes = [];
  const orderedMembers = nikki.members.filter((m) => m && m.enabled !== false)
    .concat(nikki.members.filter((m) => m && m.enabled === false));
  for (const m of orderedMembers) {
    const isEnabled = m.enabled !== false;
    const hasImported = Boolean(m.importedProject && typeof m.importedProject === "object" && !Array.isArray(m.importedProject));
    const importMode = hasImported ? (m.importMode === "providers-only" ? "providers-only" : "full") : null;
    const isHolder = Boolean(
      (allowedCarrierMemberId && m.id === allowedCarrierMemberId) ||
      (!allowedCarrierMemberId && m.role === "owner")
    );
    let memberHasSource = isHolder;
    if (!memberHasSource) {
      if (hasImported) {
        const sp = normalizeProject(m.importedProject);
        memberHasSource = (sp.providers || []).length > 0 || (sp.customNodes || []).length > 0;
      } else {
        memberHasSource = Array.isArray(m.providers) && m.providers.length > 0;
      }
    }
    const emitsGroups = isEnabled && (
      m.role === "owner" ||
      (hasImported && importMode === "full") ||
      m.rulePreset !== "direct" ||
      memberHasSource
    );
    if (!emitsGroups) continue;
    const mPrefix = chooseGroupPrefix(m, simUsedNames);
    simUsedNames.add(mPrefix + ENTRY_GROUP_LABEL);
    if (isHolder) continue;
    disallowedEntryNames.add(mPrefix + ENTRY_GROUP_LABEL);
    disallowedEntryNames.add("👤 " + memberDisplayName(m) + " · 节点选择");
    disallowedEntryNames.add("👤 " + memberDisplayName(m) + " (" + m.id + ") · 节点选择");
    disallowedPrefixes.push(mPrefix);
  }
  const holderIsMemberPreset = Boolean(
    primaryHolder && primaryHolder.memberId && primaryHolder.role !== "owner"
  );
  if (holderIsMemberPreset) {
    disallowedEntryNames.add(ENTRY_GROUP_LABEL);
    disallowedEntryNames.add(OTHER_GROUP_LABEL);
    disallowedEntryNames.add(INFO_GROUP_LABEL);
    for (const code of Object.keys(REGIONS)) disallowedEntryNames.add(REGIONS[code].label);
    for (const item of customGroupsOf(p)) disallowedEntryNames.add(item.name);
  }
  let currentGroupName = "";
  for (const line of groupsSectionLines) {
    const t = stripInlineComment(line).trim();
    const nameMatch = /^-\s*name:\s*(.+)$/.exec(t);
    if (nameMatch) {
      currentGroupName = unquoteYaml(nameMatch[1].trim());
      continue;
    }
    if (/^include-all-proxies\s*:\s*true\b/.test(t)) {
      const isDisallowed =
        (!holderIsMemberPreset && currentGroupName.startsWith("👤 ")) ||
        disallowedEntryNames.has(currentGroupName) ||
        disallowedPrefixes.some((px) => currentGroupName.startsWith(px));
      if (isDisallowed) {
        throw new Error("Nikki 配置自检失败：成员分组 " + JSON.stringify(currentGroupName) + " 禁止使用 include-all-proxies: true");
      }
    }
  }

  // 3) DNS 回环端口对齐检查
  const expectedPort = String(nikki.dnsListenPort);
  const dnsLines = sliceTopLevelSection(lines, "dns");
  const dnsMap = parseYamlSectionMap(dnsLines);

  if (typeof dnsMap.listen === "string" && dnsMap.listen.trim() !== "") {
    const listenPortMatch = /:(\d+)$/.exec(dnsMap.listen.trim());
    if (!listenPortMatch || listenPortMatch[1] !== expectedPort) {
      throw new Error(
        "Nikki 配置自检失败：dns.listen 端口与预期不符（实际 " +
        JSON.stringify(dnsMap.listen) + "，预期 " + expectedPort + "）"
      );
    }
  }

  const topPsn = toStringArray(dnsMap["proxy-server-nameserver"]);
  if (isMixin && topPsn.length === 0) {
    throw new Error("Nikki 配置自检失败：Mixin 叠层必须声明顶层 dns.proxy-server-nameserver（避免残留远程主订阅回环端口）");
  }
  for (const srv of topPsn) {
    if (isLoopbackDnsServer(srv)) {
      throw new Error("Nikki 配置自检失败：顶层 dns.proxy-server-nameserver 不应残留回环地址 " + JSON.stringify(srv));
    }
  }

  const topDirectNs = toStringArray(dnsMap["direct-nameserver"]);
  if (topDirectNs.length === 0) {
    throw new Error("Nikki 配置自检失败：必须声明 dns.direct-nameserver（防止 DIRECT 出站走海外 DNS 超时）");
  }
  for (const srv of topDirectNs) {
    if (isLoopbackDnsServer(srv)) {
      throw new Error("Nikki 配置自检失败：dns.direct-nameserver 不应包含回环地址 " + JSON.stringify(srv));
    }
  }
  if (dnsMap["direct-nameserver-follow-policy"] !== false) {
    throw new Error("Nikki 配置自检失败：dns.direct-nameserver-follow-policy 必须显式设为 false");
  }

  const loopbackPortRe = /(?:(?:udp|tcp):\/\/)?(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|0\.0\.0\.0|\[::1\]):(\d+)/gi;
  for (const rawLine of dnsLines) {
    const cleaned = stripInlineComment(rawLine);
    if (!cleaned.trim()) continue;
    loopbackPortRe.lastIndex = 0;
    let m;
    while ((m = loopbackPortRe.exec(cleaned)) !== null) {
      if (m[1] !== expectedPort) {
        throw new Error(
          "Nikki 配置自检失败：检测到未对齐的回环 DNS 端口 " + m[1] + "（预期 " + expectedPort + "）"
        );
      }
    }
  }

  // 4) 顶层 rules 兜底与 sub-rules 完整性检查
  const ruleEntries = parseYamlSectionList(sliceTopLevelSection(lines, "rules"));
  if (ruleEntries.length === 0) {
    throw new Error("Nikki 配置自检失败：rules 不能为空");
  }
  const lastRule = ruleEntries[ruleEntries.length - 1];
  const expectedFallback = "MATCH," + (NIKKI_FALLBACK_ACTIONS.indexOf(nikki.fallbackAction) >= 0 ? nikki.fallbackAction : "DIRECT");
  if (lastRule !== expectedFallback) {
    throw new Error("Nikki 配置自检失败：顶层最后一条规则必须是 " + expectedFallback + "，实际为 " + JSON.stringify(lastRule));
  }

  const subRuleLines = sliceTopLevelSection(lines, "sub-rules");
  const definedSubRules = new Set();
  for (const line of subRuleLines) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*(?:#.*)?$/.exec(line);
    if (m) definedSubRules.add(m[1]);
  }
  for (const rule of ruleEntries) {
    const parsed = parseRuleLine(rule);
    if (parsed && !parsed.error && parsed.type === "SUB-RULE") {
      const target = String(parsed.target || "").trim();
      if (!definedSubRules.has(target)) {
        throw new Error("Nikki 配置自检失败：SUB-RULE 引用的 sub-rules 目标不存在: " + JSON.stringify(target));
      }
    }
  }

  // 5) SUB-RULE + respect-rules 防海外 DNS 掉入 MATCH,DIRECT/REJECT 死锁检查
  if (!isMixin && dnsMap["respect-rules"] === true) {
    const nsPolicy = dnsMap["nameserver-policy"] && typeof dnsMap["nameserver-policy"] === "object"
      ? dnsMap["nameserver-policy"]
      : {};
    const foreignNs = toStringArray(nsPolicy["geosite:geolocation-!cn"]);
    const topProxyRuleHosts = new Set();
    for (const rule of ruleEntries) {
      const parsed = parseRuleLine(rule);
      if (!parsed || parsed.error || parsed.match || parsed.type === "SUB-RULE") continue;
      const targetUpper = String(parsed.target || "").trim().toUpperCase();
      if (!targetUpper || targetUpper === "DIRECT" || targetUpper === "REJECT") continue;
      if (parsed.type === "IP-CIDR" || parsed.type === "IP-CIDR6") {
        topProxyRuleHosts.add(String(parsed.content || "").trim().replace(/\/(?:32|128)$/, "").toLowerCase());
      } else if (parsed.type === "DOMAIN") {
        topProxyRuleHosts.add(String(parsed.content || "").trim().replace(/\.+$/, "").toLowerCase());
      }
    }
    for (const srv of foreignNs) {
      if (dnsServerHasExplicitOutbound(srv)) continue;
      const ep = extractDnsServerEndpoint(srv);
      if (!ep || !topProxyRuleHosts.has(ep.host)) {
        throw new Error(
          "Nikki 配置自检失败：respect-rules 开启且顶层兜底为 " + expectedFallback +
          " 时，geosite:geolocation-!cn 上游 " + JSON.stringify(srv) + " 必须指定代理出站或顶层代理规则"
        );
      }
    }
  }

  return true;
}
