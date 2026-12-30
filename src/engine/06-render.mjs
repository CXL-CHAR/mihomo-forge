// ============================================================
// Mihomo Forge — 引擎模块 06：YAML / Script / 完整配置渲染
// ============================================================
import {
  VERSION, REGIONS, OTHER_GROUP_LABEL, ENTRY_GROUP_LABEL, INFO_GROUP_LABEL,
  INFO_FILTER, TEST_URL, CUSTOM_GROUP_TYPES, CUSTOM_GROUP_BUILTIN_PROXIES, CUSTOM_GROUP_LB_STRATEGIES, CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
  CUSTOM_GROUP_INTERVAL, CUSTOM_GROUP_TOLERANCE,
  DEFAULT_FULL_CONFIG_PORT, DEFAULT_DNS_CN, DEFAULT_DNS_FOREIGN, DEFAULT_BOOTSTRAP_DNS,
  DEFAULT_FAKE_IP_FILTER, DEFAULT_SNIFFER_LINES,
  RULE_PROVIDER_DEFS, BASE_RULES, MATCH_RULE
} from "./01-constants.mjs";
import {
  q, safeYamlKey, renderDnsEntry, yamlScalar, renderPort, renderInterval, utf8Length, dedupe, hasOwn,
  selectedRegionCodes, effectiveRegex, unionExcludeFilter, customGroupsOf,
  groupNameList, providerExcludeFilter, ruleProviderUrl, ruleProviderPath, parseRuleLine,
  splitLines, indentOf, stripInlineComment, unquoteYaml, extractDnsServerHost, compileFilter,
  isIpLiteral, isLoopbackDnsServer, fakeIpFilterCovers
} from "./02-helpers.mjs";
import { normalizeProject, enabledBuiltinRuleProviders } from "./04-normalize.mjs";

// ============================================================
// §4 Merge 渲染
// ============================================================

function renderProviderBlock(prov, project) {
  const lines = [
    "  " + prov.id + ":",
    "    type: http",
    "    url: " + q(prov.url),
    "    interval: " + renderInterval(prov.interval),
    "    path: ./providers/" + prov.id + ".yaml",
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

// 自定义节点字段渲染：标量一行；普通对象递归成块（空对象显式 {}，键名统一安全转义）
function renderYamlFieldLines(key, value, indent) {
  if (value === undefined) return [];
  const k = safeYamlKey(key);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value).filter((child) => value[child] !== undefined);
    if (keys.length === 0) return [indent + k + ": {}"];
    const lines = [indent + k + ":"];
    for (const child of keys) {
      lines.push.apply(lines, renderYamlFieldLines(child, value[child], indent + "  "));
    }
    return lines;
  }
  return [indent + k + ": " + yamlScalar(value)];
}

function renderCustomProviderBlock(nodes) {
  const lines = ["  p_custom:", "    type: inline", "    payload:"];
  for (const node of nodes) {
    lines.push("      - name: " + yamlScalar(node.name == null ? "" : String(node.name)));
    lines.push("        type: " + yamlScalar(node.type == null ? "" : String(node.type)));
    lines.push("        server: " + yamlScalar(node.server == null ? "" : String(node.server)));
    lines.push("        port: " + renderPort(node.port));

    // advanced 在标准字段之后合并：同名标准字段让位，避免 YAML 出现重复键。
    const advanced = node.advanced && typeof node.advanced === "object" && !Array.isArray(node.advanced)
      ? node.advanced
      : null;
    const overridden = new Set(advanced ? Object.keys(advanced) : []);
    for (const key of Object.keys(node)) {
      if (key === "name" || key === "type" || key === "server" || key === "port" || key === "advanced") continue;
      if (overridden.has(key)) continue;
      lines.push.apply(lines, renderYamlFieldLines(key, node[key], "        "));
    }
    if (advanced) {
      for (const key of Object.keys(advanced)) {
        if (key === "name" || key === "type" || key === "server" || key === "port") continue;
        lines.push.apply(lines, renderYamlFieldLines(key, advanced[key], "        "));
      }
    }
  }
  return lines.join("\n");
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

function validCustomGroupProviders(group, allowedProviderIds) {
  if (!group || !Array.isArray(group.providers)) return [];
  const out = [];
  const seen = new Set();
  for (const item of group.providers) {
    const pid = String(item == null ? "" : item).trim();
    if (!pid || seen.has(pid)) continue;
    if (!allowedProviderIds || allowedProviderIds.has(pid)) {
      seen.add(pid);
      out.push(pid);
    }
  }
  return out;
}

// 自定义分组块（v0.7；v0.13 支持 select / url-test / fallback / load-balance、置顶策略/引用组、指定机场 use）
function renderCustomGroupBlock(group, name, allowedRefs, allowedProviderIds) {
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
  const proxies = validCustomGroupProxies(group, name, allowedRefs);
  const providers = validCustomGroupProviders(group, allowedProviderIds);
  const filter = String(group.filter == null ? "" : group.filter);
  const exclude = String(group.excludeFilter == null ? "" : group.excludeFilter).trim();
  const hasFilter = filter.trim() !== "";
  const hasProxies = proxies.length > 0;
  const hasProviders = providers.length > 0;
  const usesDynamic = hasFilter || hasProviders;

  const lines = [
    "  - name: " + q(name),
    "    type: " + type
  ];
  if (hasProxies) {
    lines.push("    proxies:");
    for (const px of proxies) lines.push("      - " + q(px));
  }
  if (!usesDynamic && hasProxies) {
    if (isAuto) {
      lines.push("    url: " + q(url));
      lines.push("    interval: " + interval);
      if (isUrlTest) lines.push("    tolerance: " + tolerance);
      if (isLoadBalance) lines.push("    strategy: " + strategy);
      lines.push("    lazy: true");
    }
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
  if (hasProviders) {
    lines.push("    use:");
    for (const pid of providers) lines.push("      - " + pid);
  } else {
    lines.push("    include-all-providers: true");
  }
  if (hasFilter) lines.push("    filter: " + q(filter));
  if (exclude) lines.push("    exclude-filter: " + q(exclude));
  lines.push("    empty-fallback: DIRECT");
  return lines.join("\n");
}

function renderGroupBlocks(project) {
  const codes = selectedRegionCodes(project);
  const groups = customGroupsOf(project);
  const blocks = [];

  // 入口组：勾选 includeInEntry 的自定义组排在「其他地区」之后、DIRECT 之前
  const entry = ["  - name: " + q(ENTRY_GROUP_LABEL), "    type: select", "    proxies:"];
  for (const code of codes) entry.push("      - " + q(REGIONS[code].label));
  if (codes.length > 0) entry.push("      - " + q(OTHER_GROUP_LABEL));
  for (const item of groups) {
    if (item.group.includeInEntry === true) entry.push("      - " + q(item.name));
  }
  entry.push("      - " + q("DIRECT"));
  blocks.push(entry.join("\n"));

  // 地区组（仅勾选的，按 REGION_ORDER）
  for (const code of codes) {
    const lines = [
      "  - name: " + q(REGIONS[code].label),
      "    type: select",
      "    url: " + TEST_URL,
      "    interval: 300",
      "    lazy: true",
      "    include-all-providers: true",
      "    filter: " + q(effectiveRegex(project, code))
    ];
    // 信息组开启时，防止名字带地区词的信息节点混进地区组
    if (project.infoGroup !== false) lines.push("    exclude-filter: " + q(INFO_FILTER));
    lines.push("    empty-fallback: DIRECT");
    blocks.push(lines.join("\n"));
  }

  // 其他地区组（无地区组时不生成）
  if (codes.length > 0) {
    blocks.push(
      [
        "  - name: " + q(OTHER_GROUP_LABEL),
        "    type: select",
        "    url: " + TEST_URL,
        "    interval: 300",
        "    lazy: true",
        "    include-all-providers: true",
        "    exclude-filter: " + q(unionExcludeFilter(project)),
        "    empty-fallback: DIRECT"
      ].join("\n")
    );
  }

  // 自定义分组：排在「其他地区」之后、「机场信息」之前（数组顺序）
  const allowedRefs = new Set([ENTRY_GROUP_LABEL]);
  for (const code of codes) allowedRefs.add(REGIONS[code].label);
  if (codes.length > 0) allowedRefs.add(OTHER_GROUP_LABEL);
  for (const item of groups) allowedRefs.add(item.name);
  const allowedProviderIds = new Set(project.providers.map((prov) => prov.id).filter(Boolean));
  if (project.customNodes.length > 0) allowedProviderIds.add("p_custom");
  for (const item of groups) {
    blocks.push(renderCustomGroupBlock(item.group, item.name, allowedRefs, allowedProviderIds));
  }

  // 机场信息组（只做展示：剩余流量 / 到期时间；不参与分流，不加入入口组）
  if (project.infoGroup !== false) {
    blocks.push(
      [
        "  - name: " + q(INFO_GROUP_LABEL),
        "    type: select",
        "    include-all-providers: true",
        "    filter: " + q(INFO_FILTER)
      ].join("\n")
    );
  }

  return blocks;
}

function renderFixedRuleProviderBlocks(project) {
  const blocks = [];
  for (const name of enabledBuiltinRuleProviders(project)) {
    const def = RULE_PROVIDER_DEFS[name];
    blocks.push(
      [
        "  " + name + ":",
        "    type: " + def.type,
        "    behavior: " + def.behavior,
        "    format: " + def.format,
        "    url: " + q(ruleProviderUrl(project.ruleSource, def.file)),
        "    interval: " + def.interval,
        "    path: " + def.path
      ].join("\n")
    );
  }
  return blocks.join("\n");
}

// v0.12：自定义规则集（type 固定 http，path 由 name/format 自动生成）。
function renderCustomRuleProviderBlocks(project) {
  const blocks = [];
  for (const prov of project.customRuleProviders || []) {
    const name = String(prov.name == null ? "" : prov.name).trim();
    if (!name) continue;
    const format = String(prov.format == null ? "" : prov.format).trim() || "mrs";
    blocks.push(
      [
        "  " + name + ":",
        "    type: http",
        "    behavior: " + prov.behavior,
        "    format: " + format,
        "    url: " + q(prov.url),
        "    interval: " + prov.interval,
        "    path: " + ruleProviderPath(name, format)
      ].join("\n")
    );
  }
  return blocks.join("\n");
}

// v0.11：单一规则列表。输出所有非空规则；剔除全部 MATCH/FINAL 后，
// 把「最后一条 MATCH」补到末尾（没有则用 MATCH_RULE），保证产物永远合法。
export function collectRuleLines(project) {
  const p = normalizeProject(project);
  const lines = [];
  let matchLine = "";
  for (const item of p.rules.items) {
    const text = String(item.raw == null ? "" : item.raw).trim();
    if (text === "") continue;
    const parsed = parseRuleLine(text);
    if (parsed.match) {
      matchLine = text;
      continue;
    }
    if (item.disabled === true) continue;
    lines.push(text);
  }
  lines.push(matchLine || MATCH_RULE);
  const directHosts = collectExtraProxyDnsDirectHosts(p);
  if (directHosts.length > 0) {
    const coveredDomains = new Set();
    for (const line of lines) {
      const parsed = parseRuleLine(line);
      if (parsed && !parsed.error && parsed.type === "DOMAIN") {
        coveredDomains.add(String(parsed.content || "").trim().toLowerCase());
      }
    }
    const prepend = [];
    for (const host of directHosts) {
      if (!coveredDomains.has(host)) {
        prepend.push("DOMAIN," + host + ",DIRECT");
        coveredDomains.add(host);
      }
    }
    if (prepend.length > 0) return prepend.concat(lines);
  }
  return lines;
}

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

// Merge 与完整配置共用同一套 section 渲染，避免两套 provider/group/rules 逻辑漂移。
function renderForgeSections(p) {
  const parts = [];

  // §4.2 proxy-providers
  const providerBlocks = [];
  for (const prov of p.providers) providerBlocks.push(renderProviderBlock(prov, p));
  if (p.customNodes.length > 0) providerBlocks.push(renderCustomProviderBlock(p.customNodes));
  if (providerBlocks.length > 0) {
    parts.push("proxy-providers:\n" + providerBlocks.join("\n\n"));
  }

  // §4.3 清空载体
  parts.push("proxies: []");

  // §4.4 proxy-groups
  parts.push("proxy-groups:\n" + renderGroupBlocks(p).join("\n\n"));

  // §4.5 rule-providers（已启用的内置规则集 → 自定义（数组顺序）→ 合并导入片段）
  const rpChunks = [];
  const fixedRuleProviderText = renderFixedRuleProviderBlocks(p);
  if (fixedRuleProviderText) rpChunks.push(fixedRuleProviderText);
  const customRuleProviderText = renderCustomRuleProviderBlocks(p);
  if (customRuleProviderText) rpChunks.push(customRuleProviderText);
  if (typeof p.rules.ruleProviders === "string") {
    // 只去掉尾部空白，保留片段首行的 2 空格缩进（挂在 rule-providers: 下）
    const fragment = p.rules.ruleProviders.replace(/\s+$/, "");
    if (fragment) rpChunks.push(fragment);
  }
  if (rpChunks.length > 0) {
    parts.push("rule-providers:\n" + rpChunks.join("\n"));
  }

  // §4.6 rules
  const ruleLines = collectRuleLines(p);
  parts.push("rules:\n" + ruleLines.map((line) => "  - " + q(line)).join("\n"));

  return parts;
}

export function buildMerge(project, options) {
  const p = normalizeProject(project);
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);

  // §4.1 头部
  const header = [
    "# " + "=".repeat(60),
    "# Mihomo Forge v" + VERSION + " — 扩展配置（Merge）",
    "# 生成时间: " + now.toISOString(),
    "# 粘贴位置: Clash Verge → 配置 → Forge 卡片右键 → 编辑扩展",
    "# 说明: 端口 / TUN / DNS / mode 等由 Verge 接管，本文件不写",
    "# " + "=".repeat(60)
  ].join("\n");

  return [header].concat(renderForgeSections(p)).join("\n\n") + "\n";
}

// ------------------------------------------------------------
// §4.7 完整配置（单文件）：文件头 + 基础段 + 复用 Merge sections
// ------------------------------------------------------------

const VERGE_BASE_LINES = [
  "# Clash Verge 本地配置：端口 / TUN / DNS / 系统代理由 Verge 接管",
  "mixed-port: 7890",
  "mode: rule",
  "log-level: warning",
  "ipv6: false"
];

const TUN_LINES = [
  "tun:",
  "  enable: true",
  "  stack: mixed",
  "  device: mihomo",
  '  dns-hijack: ["any:53", "tcp://any:53"]',
  "  auto-detect-interface: true",
  "  auto-route: true",
  "  strict-route: false",
  "  mtu: 1500",
  "  route-exclude-address:",
  "    - 192.168.0.0/16",
  "    - 10.0.0.0/8",
  "    - 172.16.0.0/12"
];

function collectExtraHostsMap(project, excludeCarrierId) {
  const out = {};
  const list = Array.isArray(project && project.providers) ? project.providers : [];
  for (const prov of list) {
    if (!prov || (excludeCarrierId && prov.id === excludeCarrierId)) continue;
    const eh = prov.extraHosts;
    if (!eh || typeof eh !== "object" || Array.isArray(eh)) continue;
    for (const key of Object.keys(eh)) {
      if (!hasOwn(out, key)) out[key] = eh[key];
    }
  }
  return out;
}

function renderHostsSectionLines(hostsMap) {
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

function collectExtraProxyDnsMap(project, excludeCarrierId) {
  const out = {};
  const list = Array.isArray(project && project.providers) ? project.providers : [];
  for (const prov of list) {
    if (!prov || (excludeCarrierId && prov.id === excludeCarrierId)) continue;
    const epd = prov.extraProxyDns;
    if (!epd || typeof epd !== "object" || Array.isArray(epd)) continue;
    for (const key of Object.keys(epd)) {
      if (hasOwn(out, key)) continue;
      const val = epd[key];
      const servers = Array.isArray(val) ? val.slice() : (typeof val === "string" ? [val] : []);
      if (servers.length > 0) out[key] = servers;
    }
  }
  return out;
}

function collectExtraProxyDnsDirectHosts(project) {
  const hosts = [];
  const list = Array.isArray(project && project.providers) ? project.providers : [];
  for (const prov of list) {
    const epd = prov && prov.extraProxyDns;
    if (!epd || typeof epd !== "object" || Array.isArray(epd)) continue;
    for (const key of Object.keys(epd)) {
      const val = epd[key];
      const servers = Array.isArray(val) ? val : (typeof val === "string" ? [val] : []);
      for (const srv of servers) {
        const h = extractDnsServerHost(srv);
        if (h) hosts.push(h);
      }
    }
  }
  return dedupe(hosts);
}

function hasDomainDnsServer(policyMap, extraLists) {
  if (policyMap && typeof policyMap === "object") {
    for (const key of Object.keys(policyMap)) {
      const val = policyMap[key];
      const servers = Array.isArray(val) ? val : (typeof val === "string" ? [val] : []);
      if (servers.some((srv) => Boolean(extractDnsServerHost(srv)))) return true;
    }
  }
  for (const list of extraLists || []) {
    if (Array.isArray(list) && list.some((srv) => Boolean(extractDnsServerHost(srv)))) return true;
  }
  return false;
}

function renderProxyDnsPolicyLines(policyMap) {
  const keys = Object.keys(policyMap || {});
  if (keys.length === 0) return [];
  const lines = ["  proxy-server-nameserver-policy:"];
  for (const k of keys) {
    const val = policyMap[k];
    const servers = Array.isArray(val) ? val : (typeof val === "string" ? [val] : []);
    if (servers.length === 0) continue;
    lines.push("    " + q(k) + ":");
    for (const srv of servers) lines.push("      - " + renderDnsEntry(srv, true));
  }
  return lines.length > 1 ? lines : [];
}

const VALID_LOG_LEVELS = ["silent", "error", "warning", "info", "debug"];

export function normalizeLogLevel(value, fallback = "warning") {
  const s = String(value == null ? "" : value).trim().toLowerCase();
  return VALID_LOG_LEVELS.includes(s) ? s : fallback;
}

function isIpHostTarget(val) {
  const s = String(val == null ? "" : val).trim();
  if (!s) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) return true;
  if (s.includes(":")) return true;
  return false;
}

export function buildDomainAliasMap(hostsMap) {
  const map = new Map();
  if (!hostsMap || typeof hostsMap !== "object") return map;
  for (const key of Object.keys(hostsMap)) {
    const k = String(key || "").trim().toLowerCase();
    if (!k) continue;
    const rawVal = hostsMap[key];
    const first = Array.isArray(rawVal) ? rawVal.find((x) => typeof x === "string" && x.trim()) : rawVal;
    const v = typeof first === "string" ? first.trim().replace(/^domain:/i, "") : "";
    if (!v || isIpHostTarget(v)) continue;
    map.set(k, v);
  }
  return map;
}

function resolveDomainAliasFromHosts(server, aliasMap) {
  let cur = String(server == null ? "" : server).trim();
  if (!cur || !aliasMap || aliasMap.size === 0) return cur;
  const visited = new Set([cur.toLowerCase()]);
  for (let hop = 0; hop < 5; hop++) {
    const next = aliasMap.get(cur.toLowerCase());
    if (!next) break;
    const nextLower = next.toLowerCase();
    if (visited.has(nextLower)) break;
    visited.add(nextLower);
    cur = next;
  }
  return cur;
}

export function expandProxyServerFromHosts(proxyObj, aliasMap) {
  if (!proxyObj || typeof proxyObj !== "object" || !aliasMap || aliasMap.size === 0) return proxyObj;
  const origServer = String(proxyObj.server == null ? "" : proxyObj.server).trim();
  if (!origServer) return proxyObj;
  const resolved = resolveDomainAliasFromHosts(origServer, aliasMap);
  if (!resolved || resolved === origServer) return proxyObj;
  const next = Object.assign({}, proxyObj, { server: resolved });
  const t = String(proxyObj.type == null ? "" : proxyObj.type).trim().toLowerCase();
  const hasExplicitSni = Boolean(
    (proxyObj.sni != null && String(proxyObj.sni).trim() !== "") ||
    (proxyObj.servername != null && String(proxyObj.servername).trim() !== "")
  );
  if (!hasExplicitSni) {
    if ((t === "vmess" || t === "vless") && proxyObj.tls === true) {
      next.servername = origServer;
    } else if (t === "trojan" || t === "hysteria2" || t === "hy2" || t === "tuic" || t === "anytls") {
      next.sni = origServer;
    }
  }
  return next;
}

function renderMihomoBaseLines(fc, extraHosts, extraProxyDns, logLevel = "warning") {
  const port = Number.isInteger(fc.mixedPort) && fc.mixedPort >= 1 && fc.mixedPort <= 65535
    ? fc.mixedPort
    : DEFAULT_FULL_CONFIG_PORT;
  const allowLan = fc.allowLan === true;
  const ipv6 = fc.ipv6 === true;
  const enhancedMode = fc.enhancedMode === "redir-host" ? "redir-host" : "fake-ip";
  const dnsCn = Array.isArray(fc.dnsCn) && fc.dnsCn.length ? fc.dnsCn : DEFAULT_DNS_CN;
  const dnsForeign = Array.isArray(fc.dnsForeign) && fc.dnsForeign.length ? fc.dnsForeign : DEFAULT_DNS_FOREIGN;
  const hostLines = renderHostsSectionLines(extraHosts);
  const effectiveProxyDns = Object.assign({}, extraProxyDns || {});
  const domainAliases = buildDomainAliasMap(extraHosts);
  for (const hostKey of Object.keys(extraHosts || {})) {
    const k = String(hostKey || "").trim();
    if (k && domainAliases.has(k.toLowerCase()) && !hasOwn(effectiveProxyDns, k)) {
      effectiveProxyDns[k] = ["127.0.0.1:1053"];
    }
  }
  const policyLines = renderProxyDnsPolicyLines(effectiveProxyDns);
  const effectiveLogLevel = normalizeLogLevel(logLevel, "warning");

  const lines = [
    "mixed-port: " + port,
    "allow-lan: " + (allowLan ? "true" : "false"),
    "mode: rule",
    "log-level: " + effectiveLogLevel,
    "ipv6: " + (ipv6 ? "true" : "false"),
    "unified-delay: true",
    "tcp-concurrent: true",
    "keep-alive-interval: 30",
    "keep-alive-idle: 600",
    "profile:",
    "  store-selected: true",
    "  store-fake-ip: true",
    "geox-url:",
    "  geoip: https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.dat",
    "  geosite: https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geosite.dat",
    "  mmdb: https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/country.mmdb",
    "dns:",
    "  enable: true",
    "  listen: 127.0.0.1:1053",
    "  ipv6: " + (ipv6 ? "true" : "false"),
    "  prefer-h3: true",
    "  enhanced-mode: " + enhancedMode,
    "  fake-ip-range: 198.18.0.1/16",
    "  respect-rules: true"
  ];
  const cleanDirectDns = dedupe(
    dnsCn.filter((s) => typeof s === "string" && s.trim() && !isLoopbackDnsServer(s))
  );
  const directNameservers = cleanDirectDns.length > 0 ? cleanDirectDns : DEFAULT_DNS_CN;
  if (hasDomainDnsServer(effectiveProxyDns, [dnsCn, dnsForeign, directNameservers])) {
    lines.push("  default-nameserver:");
    for (const addr of DEFAULT_BOOTSTRAP_DNS) lines.push("    - " + renderDnsEntry(addr, false));
  }
  if (hostLines.length > 0) {
    lines.push("  use-hosts: true");
  }
  const fakeIpFilters = DEFAULT_FAKE_IP_FILTER.slice();
  if (enhancedMode === "fake-ip" && extraHosts && typeof extraHosts === "object") {
    for (const hk of Object.keys(extraHosts)) {
      const targets = Array.isArray(extraHosts[hk]) ? extraHosts[hk] : [extraHosts[hk]];
      for (const target of targets) {
        if (typeof target !== "string") continue;
        const t = target.trim().replace(/^domain:/i, "");
        if (!t || isIpLiteral(t)) continue;
        if (!fakeIpFilterCovers(fakeIpFilters, t)) fakeIpFilters.push(t);
      }
    }
  }
  lines.push("  fake-ip-filter:");
  for (const pat of fakeIpFilters) lines.push("    - " + q(pat));
  lines.push("  proxy-server-nameserver:");
  for (const addr of dnsCn) lines.push("    - " + renderDnsEntry(addr, false));
  if (policyLines.length > 0) {
    lines.push.apply(lines, policyLines);
  }
  lines.push("  direct-nameserver:");
  for (const addr of directNameservers) lines.push("    - " + renderDnsEntry(addr, false));
  lines.push("  direct-nameserver-follow-policy: false");
  lines.push("  nameserver-policy:");
  lines.push('    "geosite:cn,private":');
  for (const addr of dnsCn) lines.push("      - " + renderDnsEntry(addr, false));
  lines.push('    "geosite:geolocation-!cn":');
  for (const addr of dnsForeign) lines.push("      - " + renderDnsEntry(addr, true));
  lines.push("  nameserver:");
  lines.push("    - system");
  for (const addr of dnsCn) lines.push("    - " + renderDnsEntry(addr, false));
  if (hostLines.length > 0) {
    lines.push.apply(lines, hostLines);
  }
  lines.push.apply(lines, DEFAULT_SNIFFER_LINES);
  return lines;
}

function renderBaseSection(base, tun, fullConfig, extraHosts, extraProxyDns, logLevel = "warning") {
  const fc = fullConfig && typeof fullConfig === "object" ? fullConfig : {};
  const effectiveLogLevel = normalizeLogLevel(logLevel, "warning");
  const lines = base === "mihomo"
    ? renderMihomoBaseLines(fc, extraHosts, extraProxyDns, effectiveLogLevel)
    : VERGE_BASE_LINES.map((l) => (l.startsWith("log-level:") ? "log-level: " + effectiveLogLevel : l));
  if (base === "mihomo" && tun) lines.push.apply(lines, TUN_LINES);
  return lines.join("\n");
}

function isValidMatchRuleLine(line) {
  if (!line.startsWith('  - "') || !line.endsWith('"')) return false;
  const parsed = parseRuleLine(unquoteYaml(line.slice(4)));
  return Boolean(parsed && !parsed.error && parsed.match && parsed.target);
}

// 静态兜底自检：proxies: [] 必须存在，最后一条规则必须是 MATCH/FINAL（允许用户自定义目标与转义引号）。
function verifyFullConfig(text) {
  if (!/(^|\n)proxies: \[\](\n|$)/.test(text)) {
    throw new Error("完整配置自检失败：缺少 proxies: []");
  }
  if (!text.endsWith("\n")) {
    throw new Error("完整配置自检失败：缺少结尾换行");
  }
  const trimmedLines = text.replace(/\s+$/, "").split("\n");
  const lastLine = trimmedLines[trimmedLines.length - 1] || "";
  if (!isValidMatchRuleLine(lastLine)) {
    throw new Error("完整配置自检失败：最后一条规则不是合法 MATCH 规则（实际：" + lastLine + "）");
  }
  return text;
}

export function buildFullConfig(project, options = {}) {
  const p = normalizeProject(project);
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);

  const base = (opts.base === "verge" || opts.base === "mihomo") ? opts.base : p.fullConfig.base;
  const tun = base === "mihomo"
    ? (typeof opts.tun === "boolean" ? opts.tun : p.fullConfig.tun)
    : false;

  const header = [
    "# " + "=".repeat(60),
    "# Mihomo Forge v" + VERSION + " — 完整配置（单文件）",
    "# 生成时间: " + now.toISOString(),
    "# 用法: Clash Verge → 配置 → 新建本地配置，直接导入本文件",
    "# 说明: 已包含代理、组、规则与基础设置，无需再叠加扩展或脚本",
    "# 注意: 本文件含订阅 token，请勿公开分享",
    "# " + "=".repeat(60)
  ].join("\n");

  const allExtraHosts = base === "mihomo" ? collectExtraHostsMap(p, "") : null;
  const allExtraProxyDns = base === "mihomo" ? collectExtraProxyDnsMap(p, "") : null;
  const parts = [header, renderBaseSection(base, tun, p.fullConfig, allExtraHosts, allExtraProxyDns)];
  for (const section of renderForgeSections(p)) parts.push(section);
  return verifyFullConfig(parts.join("\n\n") + "\n");
}

// ============================================================
// §5 Script 渲染（逐字使用契约文本，仅替换 VERSION）
// ============================================================

export function buildScript(project) {
  const lines = [
    "// " + "=".repeat(60),
    "// Mihomo Forge v" + VERSION + " — 扩展脚本（Script）",
    "// 与 forge-merge.yaml 成对使用；职责：兜底与清理",
    "// 沙箱无网络/文件 IO；入口 main(config, profileName)",
    "// " + "=".repeat(60),
    "",
    "function main(config, profileName) {",
    '  const providers = config["proxy-providers"] || {};',
    "  const names = Object.keys(providers);",
    "  if (names.length === 0) {",
    '    console.warn("[forge] " + profileName + ": no proxy-providers, skip");',
    "    return config;",
    "  }",
    '  config["proxies"] = [];',
    '  const rules = (config["rules"] || []).filter(function (r) {',
    '    return typeof r === "string" && r.trim().length > 0;',
    "  });",
    "  const hasMatch = rules.some(function (r) {",
    '    return r.trim().toUpperCase().indexOf("MATCH") === 0;',
    "  });",
    '  if (!hasMatch) rules.push("MATCH,🚀 节点选择");',
    '  config["rules"] = rules;',
    '  console.log("[forge] profile=" + profileName + " providers=" + names.length + " rules=" + rules.length);',
    "  return config;",
    "}"
  ];
  return lines.join("\n") + "\n";
}

// ============================================================
// §5.5 主订阅覆写脚本渲染（forge-override.js，兼容 Clash Verge 与 FlClash）
// ============================================================

function jsonLiteral(value) {
  return JSON.stringify(value, null, 2).replace(/<\//g, "<\\/");
}

export function buildCustomNodeObject(node) {
  const out = {
    name: node.name == null ? "" : String(node.name),
    type: node.type == null ? "" : String(node.type),
    server: node.server == null ? "" : String(node.server)
  };
  const portNum = typeof node.port === "number" && Number.isFinite(node.port)
    ? Math.trunc(node.port)
    : Number(String(node.port == null ? "" : node.port).trim());
  out.port = Number.isInteger(portNum) && portNum > 0 ? portNum : (node.port == null ? 0 : node.port);

  const advanced = node.advanced && typeof node.advanced === "object" && !Array.isArray(node.advanced)
    ? node.advanced
    : null;
  const overridden = new Set(advanced ? Object.keys(advanced) : []);
  for (const key of Object.keys(node)) {
    if (key === "name" || key === "type" || key === "server" || key === "port" || key === "advanced") continue;
    if (overridden.has(key)) continue;
    out[key] = node[key];
  }
  if (advanced) {
    for (const key of Object.keys(advanced)) {
      if (key === "name" || key === "type" || key === "server" || key === "port") continue;
      out[key] = advanced[key];
    }
  }
  return out;
}

function splitFlowItems(inner) {
  const items = [];
  let quote = null;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (quote === '"' && ch === "\\") { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "[" || ch === "{") { depth++; continue; }
    if ((ch === "]" || ch === "}") && depth > 0) { depth--; continue; }
    if (ch === "," && depth === 0) {
      items.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  items.push(inner.slice(start));
  return items;
}

function findFlowEntryColon(pair) {
  let quote = null;
  let depth = 0;
  for (let i = 0; i < pair.length; i++) {
    const ch = pair[i];
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < pair.length) { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "[" || ch === "{") { depth++; continue; }
    if ((ch === "]" || ch === "}") && depth > 0) { depth--; continue; }
    if (ch === ":" && depth === 0) return i;
  }
  return -1;
}

function parseYamlScalarValue(raw) {
  const s = stripInlineComment(String(raw == null ? "" : raw)).trim();
  if (s === "") return "";
  if ((s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') ||
      (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'")) {
    return unquoteYaml(s);
  }
  if (s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s[0] === "[" && s[s.length - 1] === "]") {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map((part) => parseYamlScalarValue(part)).filter((v, idx, arr) => !(v === "" && idx === arr.length - 1));
  }
  if (s[0] === "{" && s[s.length - 1] === "}") {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const part of splitFlowItems(inner)) {
      const idx = findFlowEntryColon(part);
      if (idx < 0) continue;
      const k = unquoteYaml(part.slice(0, idx).trim()).trim();
      if (k) obj[k] = parseYamlScalarValue(part.slice(idx + 1));
    }
    return obj;
  }
  return s;
}

function parseYamlEntries(entries, startIndex) {
  const first = entries[startIndex];
  const baseIndent = first.indent;
  if (/^-(?:\s|$)/.test(first.text)) {
    const arr = [];
    let i = startIndex;
    while (i < entries.length) {
      const cur = entries[i];
      if (cur.indent < baseIndent) break;
      if (cur.indent > baseIndent) { i++; continue; }
      if (!/^-(?:\s|$)/.test(cur.text)) break;
      const rest = cur.text.slice(1).trim();
      if (rest === "") {
        if (i + 1 < entries.length && entries[i + 1].indent > baseIndent) {
          const nested = parseYamlEntries(entries, i + 1);
          arr.push(nested.value);
          i = nested.nextIndex;
        } else {
          arr.push(null);
          i++;
        }
      } else {
        arr.push(parseYamlScalarValue(rest));
        i++;
      }
    }
    return { value: arr, nextIndex: i };
  }

  const obj = {};
  let i = startIndex;
  while (i < entries.length) {
    const cur = entries[i];
    if (cur.indent < baseIndent) break;
    if (cur.indent > baseIndent || /^-(?:\s|$)/.test(cur.text)) { i++; continue; }
    const kv = /^("[^"]*"|'[^']*'|[^:#][^:]*?):(?:\s+(.*))?$/.exec(cur.text);
    if (!kv) { i++; continue; }
    const key = unquoteYaml(kv[1].trim());
    const valText = (kv[2] == null ? "" : kv[2]).trim();
    if (valText !== "") {
      obj[key] = parseYamlScalarValue(valText);
      i++;
    } else if (i + 1 < entries.length && (entries[i + 1].indent > baseIndent || (entries[i + 1].indent === baseIndent && /^-(?:\s|$)/.test(entries[i + 1].text)))) {
      const child = parseYamlEntries(entries, i + 1);
      obj[key] = child.value;
      i = child.nextIndex;
    } else {
      obj[key] = {};
      i++;
    }
  }
  return { value: obj, nextIndex: i };
}

function parseImportedRuleProvidersToObjects(fragment) {
  const out = {};
  const text = typeof fragment === "string" ? fragment : "";
  if (!text.trim()) return out;
  const lines = splitLines(text);
  const blocks = [];
  let current = null;
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const flowHeader = /^ {2}([A-Za-z0-9_.-]+):[ \t]+(\{.*\})[ \t]*(?:#.*)?$/.exec(line);
    if (flowHeader) {
      if (current) blocks.push(current);
      current = null;
      const parsedFlow = parseYamlScalarValue(flowHeader[2]);
      if (parsedFlow && typeof parsedFlow === "object" && !Array.isArray(parsedFlow) && !hasOwn(out, flowHeader[1])) {
        out[flowHeader[1]] = parsedFlow;
      }
      continue;
    }
    const header = /^ {2}([A-Za-z0-9_.-]+):[ \t]*(?:#.*)?$/.exec(line);
    if (header) {
      if (current) blocks.push(current);
      current = { name: header[1], entries: [] };
      continue;
    }
    if (current && indentOf(line) >= 4) {
      const cleaned = stripInlineComment(line).trimEnd();
      if (!cleaned.trim()) continue;
      const indent = indentOf(cleaned);
      current.entries.push({ indent, text: cleaned.slice(indent) });
    }
  }
  if (current) blocks.push(current);

  for (const block of blocks) {
    if (!block.name || hasOwn(out, block.name) || block.entries.length === 0) continue;
    out[block.name] = parseYamlEntries(block.entries, 0).value;
  }
  return out;
}

function buildOverrideProviderMap(project, carrierProv) {
  const out = {};
  const carrierId = carrierProv ? carrierProv.id : "";
  for (const prov of project.providers) {
    if (carrierId && prov.id === carrierId) continue;
    const intervalNum = Number(prov.interval);
    const interval = Number.isFinite(intervalNum) && intervalNum > 0 ? Math.trunc(intervalNum) : 3600;
    const item = {
      type: "http",
      url: prov.url,
      interval,
      path: "./providers/" + prov.id + ".yaml",
      header: {
        "User-Agent": [prov.ua],
        "Accept": ["*/*"]
      },
      "health-check": {
        enable: true,
        url: TEST_URL,
        interval: 300,
        timeout: 5000,
        lazy: true
      },
      override: {
        "additional-prefix": prov.prefix
      }
    };
    const exclude = providerExcludeFilter(project, prov);
    if (exclude) item["exclude-filter"] = exclude;
    out[prov.id] = item;
  }
  if (project.customNodes.length > 0) {
    out.p_custom = {
      type: "inline",
      payload: project.customNodes.map(buildCustomNodeObject)
    };
  }
  return out;
}

function buildCustomGroupObject(group, name, allowedRefs, allowedProviderIds, carrierId) {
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
  const proxies = validCustomGroupProxies(group, name, allowedRefs);
  const providers = validCustomGroupProviders(group, allowedProviderIds);
  const filter = String(group.filter == null ? "" : group.filter);
  const exclude = String(group.excludeFilter == null ? "" : group.excludeFilter).trim();
  const hasFilter = filter.trim() !== "";
  const hasProxies = proxies.length > 0;
  const hasProviders = providers.length > 0;
  const usesDynamic = hasFilter || hasProviders;

  const obj = { name, type };
  if (hasProxies) obj.proxies = proxies;
  if (!usesDynamic && hasProxies) {
    if (isAuto) {
      obj.url = url;
      obj.interval = interval;
      if (isUrlTest) obj.tolerance = tolerance;
      if (isLoadBalance) obj.strategy = strategy;
      obj.lazy = true;
    }
    return obj;
  }
  obj.url = url;
  obj.interval = isAuto ? interval : CUSTOM_GROUP_INTERVAL;
  if (isAuto) {
    if (isUrlTest) obj.tolerance = tolerance;
    if (isLoadBalance) obj.strategy = strategy;
  }
  obj.lazy = true;
  if (hasProviders) {
    const usesCarrier = !!carrierId && providers.indexOf(carrierId) >= 0;
    const otherProviders = carrierId ? providers.filter((pid) => pid !== carrierId) : providers;
    if (usesCarrier) obj["include-all-proxies"] = true;
    if (otherProviders.length > 0) obj.use = otherProviders;
  } else {
    obj[carrierId ? "include-all" : "include-all-providers"] = true;
  }
  if (hasFilter) obj.filter = filter;
  if (exclude) obj["exclude-filter"] = exclude;
  obj["empty-fallback"] = "DIRECT";
  return obj;
}

function buildOverrideGroupObjects(project, carrierProv) {
  const codes = selectedRegionCodes(project);
  const groups = customGroupsOf(project);
  const carrierId = carrierProv ? carrierProv.id : "";
  const allFlagKey = carrierId ? "include-all" : "include-all-providers";
  const out = [];

  // 入口组
  const entryProxies = codes.map((code) => REGIONS[code].label);
  if (codes.length > 0) entryProxies.push(OTHER_GROUP_LABEL);
  for (const item of groups) {
    if (item.group.includeInEntry === true) entryProxies.push(item.name);
  }
  entryProxies.push("DIRECT");
  out.push({ name: ENTRY_GROUP_LABEL, type: "select", proxies: entryProxies });

  // 地区组
  for (const code of codes) {
    const g = {
      name: REGIONS[code].label,
      type: "select",
      url: TEST_URL,
      interval: 300,
      lazy: true,
      [allFlagKey]: true,
      filter: effectiveRegex(project, code)
    };
    if (project.infoGroup !== false) g["exclude-filter"] = INFO_FILTER;
    g["empty-fallback"] = "DIRECT";
    out.push(g);
  }

  // 其他地区组
  if (codes.length > 0) {
    out.push({
      name: OTHER_GROUP_LABEL,
      type: "select",
      url: TEST_URL,
      interval: 300,
      lazy: true,
      [allFlagKey]: true,
      "exclude-filter": unionExcludeFilter(project),
      "empty-fallback": "DIRECT"
    });
  }

  // 自定义分组
  const allowedRefs = new Set([ENTRY_GROUP_LABEL]);
  for (const code of codes) allowedRefs.add(REGIONS[code].label);
  if (codes.length > 0) allowedRefs.add(OTHER_GROUP_LABEL);
  for (const item of groups) allowedRefs.add(item.name);
  const allowedProviderIds = new Set(project.providers.map((prov) => prov.id).filter(Boolean));
  if (project.customNodes.length > 0) allowedProviderIds.add("p_custom");
  for (const item of groups) {
    out.push(buildCustomGroupObject(item.group, item.name, allowedRefs, allowedProviderIds, carrierId));
  }

  // 机场信息组
  if (project.infoGroup !== false) {
    out.push({
      name: INFO_GROUP_LABEL,
      type: "select",
      [allFlagKey]: true,
      filter: INFO_FILTER
    });
  }
  return out;
}

function buildOverrideRuleProviderMap(project) {
  const out = {};
  for (const name of enabledBuiltinRuleProviders(project)) {
    const def = RULE_PROVIDER_DEFS[name];
    out[name] = {
      type: def.type,
      behavior: def.behavior,
      format: def.format,
      url: ruleProviderUrl(project.ruleSource, def.file),
      interval: def.interval,
      path: def.path
    };
  }
  for (const prov of project.customRuleProviders || []) {
    const name = String(prov.name == null ? "" : prov.name).trim();
    if (!name) continue;
    const format = String(prov.format == null ? "" : prov.format).trim() || "mrs";
    out[name] = {
      type: "http",
      behavior: prov.behavior,
      format,
      url: prov.url,
      interval: prov.interval,
      path: ruleProviderPath(name, format)
    };
  }
  const imported = parseImportedRuleProvidersToObjects(project.rules && project.rules.ruleProviders);
  for (const name of Object.keys(imported)) {
    if (!hasOwn(out, name)) out[name] = imported[name];
  }
  return out;
}

export function buildOverrideScript(project, options) {
  const p = normalizeProject(project);
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);
  const carrierProv = p.carrierProvider
    ? (p.providers.find((prov) => prov.id === p.carrierProvider) || null)
    : null;
  const carrierData = carrierProv
    ? {
        id: carrierProv.id,
        name: carrierProv.name || carrierProv.id,
        prefix: String(carrierProv.prefix == null ? "" : carrierProv.prefix),
        excludeFilter: providerExcludeFilter(p, carrierProv)
      }
    : null;

  const extraHosts = collectExtraHostsMap(p, carrierProv ? carrierProv.id : "");
  const extraProxyDns = collectExtraProxyDnsMap(p, carrierProv ? carrierProv.id : "");
  const extraProviders = buildOverrideProviderMap(p, carrierProv);
  const proxyGroups = buildOverrideGroupObjects(p, carrierProv);
  const ruleProviders = buildOverrideRuleProviderMap(p);
  const rules = collectRuleLines(p);

  const carrierSummary = (carrierData
    ? (carrierData.id + (carrierData.name && carrierData.name !== carrierData.id ? " (" + carrierData.name + ")" : "") + (carrierData.prefix ? " | 前缀: " + carrierData.prefix : ""))
    : "未指定主订阅（脚本将清空原 proxies，全部走 proxy-providers）").replace(/[\r\n]+/g, " ");

  const lines = [
    "// " + "=".repeat(60),
    "// Mihomo Forge v" + VERSION + " — 主订阅覆写脚本（forge-override.js）",
    "// 生成时间: " + now.toISOString(),
    "// 主订阅: " + carrierSummary,
    "// 用法（FlClash）: 导入主订阅远程链接 -> 在该订阅绑定/启用覆写脚本 -> 粘贴本脚本",
    "// 用法（Clash Verge）: 导入主订阅远程链接 -> 右键配置 -> 编辑脚本 -> 粘贴本脚本",
    "// 说明: 保留主订阅原有的 hosts / dns / 延迟优化与节点；若检测到回环 proxy-server-nameserver 自动按 hosts 分流，并合并附加 hosts 与专属 DNS 策略，仅追加其余订阅、自建节点、策略组与规则",
    "// 注意: 本脚本含其余订阅 URL 与凭据，请勿公开分享",
    "// " + "=".repeat(60),
    "",
    "var FORGE_CARRIER = " + jsonLiteral(carrierData) + ";",
    "",
    "var FORGE_EXTRA_HOSTS = " + jsonLiteral(extraHosts) + ";",
    "",
    "var FORGE_EXTRA_PROXY_DNS = " + jsonLiteral(extraProxyDns) + ";",
    "",
    "var FORGE_BOOTSTRAP_DNS = " + jsonLiteral(DEFAULT_BOOTSTRAP_DNS) + ";",
    "",
    "var FORGE_EXTRA_PROVIDERS = " + jsonLiteral(extraProviders) + ";",
    "",
    "var FORGE_PROXY_GROUPS = " + jsonLiteral(proxyGroups) + ";",
    "",
    "var FORGE_RULE_PROVIDERS = " + jsonLiteral(ruleProviders) + ";",
    "",
    "var FORGE_RULES = " + jsonLiteral(rules) + ";",
    "",
    "var FORGE_FALLBACK_PROXY_DNS = " + jsonLiteral(DEFAULT_DNS_CN) + ";",
    "",
    "function forgeClone(val) {",
    "  return JSON.parse(JSON.stringify(val));",
    "}",
    "",
    "function forgeCompileFilter(pattern) {",
    '  if (!pattern || typeof pattern !== "string") return [];',
    '  var rawParts = pattern.split("`");',
    "  var compiled = [];",
    "  for (var i = 0; i < rawParts.length; i++) {",
    "    var src = rawParts[i];",
    "    if (!src) continue;",
    '    var flags = "";',
    '    if (src.indexOf("(?i)") === 0) {',
    '      flags = "i";',
    "      src = src.slice(4);",
    "    }",
    "    try {",
    "      compiled.push(new RegExp(src, flags));",
    "    } catch (e) {",
    '      console.warn("[forge-override] ignore invalid exclude-filter:", rawParts[i]);',
    "    }",
    "  }",
    "  return compiled;",
    "}",
    "",
    "function forgeMatchesAny(regs, name) {",
    "  for (var i = 0; i < regs.length; i++) {",
    "    regs[i].lastIndex = 0;",
    "    if (regs[i].test(name)) return true;",
    "  }",
    "  return false;",
    "}",
    "",
    "function forgeIsLoopbackDns(entry) {",
    '  if (typeof entry !== "string") return false;',
    '  var s = entry.trim().toLowerCase().replace(/^[a-z0-9+.-]+:\\/\\//, "");',
    "  s = s.split(/[\\/?#]/)[0];",
    "  if (!s) return false;",
    '  if (s.charAt(0) === "[") {',
    '    var end = s.indexOf("]");',
    "    var v6 = end > 0 ? s.slice(1, end) : s.slice(1);",
    '    return v6 === "::1" || v6 === "0:0:0:0:0:0:0:1" || v6 === "::";',
    "  }",
    '  if (s === "::1" || s === "0:0:0:0:0:0:0:1" || s === "::") return true;',
    '  var host = s.split(":")[0];',
    '  return host === "localhost" || host === "0.0.0.0" || /^127(?:\\.\\d{1,3}){3}$/.test(host);',
    "}",
    "",
    "function forgeIsIpLiteral(val) {",
    '  if (typeof val !== "string") return true;',
    '  var s = val.trim().replace(/^domain:/i, "");',
    "  if (!s) return true;",
    "  if (/^\\d{1,3}(?:\\.\\d{1,3}){3}(?:\\/\\d+)?$/.test(s)) return true;",
    '  return s.indexOf(":") >= 0 && /^[0-9a-fA-F:.\\[\\]]+(?:\\/\\d+)?$/.test(s);',
    "}",
    "",
    "function forgeCollectNonLoopbackDns(list) {",
    '  var arr = Array.isArray(list) ? list : (typeof list === "string" ? [list] : []);',
    "  var out = [];",
    "  var seen = {};",
    "  for (var i = 0; i < arr.length; i++) {",
    '    if (typeof arr[i] !== "string") continue;',
    "    var item = arr[i].trim();",
    "    if (!item || forgeIsLoopbackDns(item)) continue;",
    "    if (!Object.prototype.hasOwnProperty.call(seen, item)) {",
    "      seen[item] = true;",
    "      out.push(item);",
    "    }",
    "  }",
    "  return out;",
    "}",
    "",
    "function forgeFakeIpFilterCovers(filters, domain) {",
    '  var d = String(domain || "").trim().toLowerCase().replace(/\\.+$/, "");',
    "  if (!d) return true;",
    "  var list = Array.isArray(filters) ? filters : [];",
    "  for (var i = 0; i < list.length; i++) {",
    '    if (typeof list[i] !== "string") continue;',
    '    var pat = list[i].trim().toLowerCase().replace(/\\.+$/, "");',
    "    if (!pat) continue;",
    '    if (pat === d || pat === "*" || pat === "+.*") return true;',
    '    if (pat.indexOf("+.") === 0) {',
    "      var sfx = pat.slice(2);",
    '      if (sfx && (d === sfx || (d.length > sfx.length + 1 && d.slice(-(sfx.length + 1)) === "." + sfx))) return true;',
    '    } else if (pat.charAt(0) === ".") {',
    "      var sfx2 = pat.slice(1);",
    '      if (sfx2 && d.length > sfx2.length + 1 && d.slice(-(sfx2.length + 1)) === "." + sfx2) return true;',
    '    } else if (pat.indexOf("*.") === 0) {',
    "      var sfx3 = pat.slice(2);",
    '      if (sfx3 && d.length > sfx3.length + 1 && d.slice(-(sfx3.length + 1)) === "." + sfx3 && d.slice(0, -(sfx3.length + 1)).indexOf(".") < 0) return true;',
    "    }",
    "  }",
    "  return false;",
    "}",
    "",
    "// 部分自带自定义 hosts 的主订阅常将 proxy-server-nameserver 设为本机监听端口以展开 hosts CNAME；",
    "// 若直接保留会导致其它订阅节点域名落入 Fake-IP (198.18.x.x) 超时，按 hosts 动态分流可兼顾各方。",
    "function forgeFixCarrierLoopbackDns(config) {",
    '  if (!config || typeof config !== "object" || !config.dns || typeof config.dns !== "object" || Array.isArray(config.dns)) return 0;',
    '  var rawPsn = config.dns["proxy-server-nameserver"];',
    '  var psnArr = Array.isArray(rawPsn) ? rawPsn : (typeof rawPsn === "string" ? [rawPsn] : []);',
    "  if (psnArr.length === 0) return 0;",
    "  var loopbackServers = [];",
    "  var seenLoop = {};",
    "  var realServers = [];",
    "  var seenReal = {};",
    "  var i;",
    "  for (i = 0; i < psnArr.length; i++) {",
    '    if (typeof psnArr[i] !== "string") continue;',
    "    var item = psnArr[i].trim();",
    "    if (!item) continue;",
    "    if (forgeIsLoopbackDns(item)) {",
    "      if (!Object.prototype.hasOwnProperty.call(seenLoop, item)) { seenLoop[item] = true; loopbackServers.push(item); }",
    "    } else {",
    "      if (!Object.prototype.hasOwnProperty.call(seenReal, item)) { seenReal[item] = true; realServers.push(item); }",
    "    }",
    "  }",
    "  if (loopbackServers.length === 0) return 0;",
    "",
    "  var dns = forgeClone(config.dns);",
    "  if (realServers.length === 0) {",
    '    realServers = forgeCollectNonLoopbackDns(dns["nameserver"]);',
    '    if (realServers.length === 0) realServers = forgeCollectNonLoopbackDns(dns["default-nameserver"]);',
    "    if (realServers.length === 0) realServers = FORGE_FALLBACK_PROXY_DNS.slice();",
    "  }",
    '  dns["proxy-server-nameserver"] = realServers;',
    "",
    "  var splitCount = 0;",
    '  if (config.hosts && typeof config.hosts === "object" && !Array.isArray(config.hosts)) {',
    "    var allHostKeys = Object.keys(config.hosts);",
    "    var hostKeys = [];",
    "    for (i = 0; i < allHostKeys.length; i++) {",
    "      var hk = String(allHostKeys[i]).trim();",
    "      if (hk && !forgeIsIpLiteral(hk)) hostKeys.push(hk);",
    "    }",
    "    if (hostKeys.length > 0) {",
    '      var existingPolicy = dns["proxy-server-nameserver-policy"];',
    '      var policy = (existingPolicy && typeof existingPolicy === "object" && !Array.isArray(existingPolicy)) ? forgeClone(existingPolicy) : {};',
    "      for (i = 0; i < hostKeys.length; i++) {",
    "        var key = hostKeys[i];",
    "        if (!Object.prototype.hasOwnProperty.call(policy, key)) {",
    "          policy[key] = loopbackServers.slice();",
    "          splitCount++;",
    "        }",
    "      }",
    '      dns["proxy-server-nameserver-policy"] = policy;',
    "",
    '      if (dns["enhanced-mode"] === "fake-ip" && String(dns["fake-ip-filter-mode"] || "").toLowerCase() !== "whitelist") {',
    '        var filters = Array.isArray(dns["fake-ip-filter"]) ? dns["fake-ip-filter"].slice() : [];',
    "        var addedFilter = false;",
    "        for (i = 0; i < hostKeys.length; i++) {",
    "          var rawVal = config.hosts[hostKeys[i]];",
    "          var targets = Array.isArray(rawVal) ? rawVal : [rawVal];",
    "          for (var j = 0; j < targets.length; j++) {",
    '            if (typeof targets[j] !== "string") continue;',
    "            var target = targets[j].trim().replace(/^domain:/i, \"\");",
    "            if (!target || forgeIsIpLiteral(target)) continue;",
    "            if (!forgeFakeIpFilterCovers(filters, target)) {",
    "              filters.push(target);",
    "              addedFilter = true;",
    "            }",
    "          }",
    "        }",
    '        if (addedFilter) dns["fake-ip-filter"] = filters;',
    "      }",
    "    }",
    "  }",
    "  config.dns = dns;",
    "  return splitCount > 0 ? splitCount : -1;",
    "}",
    "",
    "function forgeMergeExtraHosts(config) {",
    "  var extraKeys = Object.keys(FORGE_EXTRA_HOSTS);",
    "  if (extraKeys.length === 0) return 0;",
    '  var hosts = (config.hosts && typeof config.hosts === "object" && !Array.isArray(config.hosts)) ? forgeClone(config.hosts) : {};',
    "  var added = 0;",
    "  for (var i = 0; i < extraKeys.length; i++) {",
    "    var k = extraKeys[i];",
    "    if (!Object.prototype.hasOwnProperty.call(hosts, k)) {",
    "      hosts[k] = forgeClone(FORGE_EXTRA_HOSTS[k]);",
    "      added++;",
    "    }",
    "  }",
    "  config.hosts = hosts;",
    '  if (added > 0 && config.dns && typeof config.dns === "object" && !Array.isArray(config.dns) && config.dns["use-hosts"] !== true) {',
    "    var dnsCopy = forgeClone(config.dns);",
    '    dnsCopy["use-hosts"] = true;',
    "    config.dns = dnsCopy;",
    "  }",
    "  return added;",
    "}",
    "",
    "function forgeExtractDnsHost(entry) {",
    '  if (typeof entry !== "string") return "";',
    "  var s = entry.trim();",
    '  var hashIdx = s.indexOf("#");',
    "  if (hashIdx >= 0) s = s.slice(0, hashIdx).trim();",
    '  if (!s || s.toLowerCase() === "system" || /^dhcp:\\/\\//i.test(s)) return "";',
    '  s = s.replace(/^[a-z0-9+.-]+:\\/\\//i, "");',
    "  s = s.split(/[\\/?]/)[0].trim();",
    '  var atIdx = s.lastIndexOf("@");',
    "  if (atIdx >= 0) s = s.slice(atIdx + 1).trim();",
    '  if (!s || s.charAt(0) === "[") return "";',
    "  var portMatch = /^([^:]+):(\\d+)$/.exec(s);",
    "  if (portMatch) s = portMatch[1];",
    '  s = s.replace(/\\.+$/, "").toLowerCase();',
    '  if (!s || s === "localhost" || forgeIsIpLiteral(s) || s.indexOf(".") < 0) return "";',
    "  return s;",
    "}",
    "",
    "function forgeMergeExtraProxyDns(config) {",
    "  var extraKeys = Object.keys(FORGE_EXTRA_PROXY_DNS);",
    "  if (extraKeys.length === 0) return 0;",
    '  var dns = (config.dns && typeof config.dns === "object" && !Array.isArray(config.dns)) ? forgeClone(config.dns) : { enable: true };',
    '  var existingPolicy = dns["proxy-server-nameserver-policy"];',
    '  var policy = (existingPolicy && typeof existingPolicy === "object" && !Array.isArray(existingPolicy)) ? forgeClone(existingPolicy) : {};',
    "  var added = 0;",
    "  var needsBootstrap = false;",
    "  var i, j;",
    "  for (i = 0; i < extraKeys.length; i++) {",
    "    var k = extraKeys[i];",
    "    var servers = FORGE_EXTRA_PROXY_DNS[k];",
    "    if (!Array.isArray(servers) || servers.length === 0) continue;",
    "    if (!Object.prototype.hasOwnProperty.call(policy, k)) {",
    "      policy[k] = forgeClone(servers);",
    "      added++;",
    "    }",
    "    for (j = 0; j < servers.length; j++) {",
    "      if (forgeExtractDnsHost(servers[j])) needsBootstrap = true;",
    "    }",
    "  }",
    '  dns["proxy-server-nameserver-policy"] = policy;',
    '  if (needsBootstrap && (!Array.isArray(dns["default-nameserver"]) || dns["default-nameserver"].length === 0)) {',
    '    dns["default-nameserver"] = FORGE_BOOTSTRAP_DNS.slice();',
    "  }",
    "  config.dns = dns;",
    "  return added;",
    "}",
    "",
    "function forgeCollectCarrierDnsDirectRules(origRules, dnsObj) {",
    '  if (!Array.isArray(origRules) || origRules.length === 0 || !dnsObj || typeof dnsObj !== "object" || Array.isArray(dnsObj)) return [];',
    '  var rawPsn = dnsObj["proxy-server-nameserver"];',
    '  var psnArr = Array.isArray(rawPsn) ? rawPsn : (typeof rawPsn === "string" ? [rawPsn] : []);',
    "  var dnsHosts = {};",
    "  var hasHost = false;",
    "  var i;",
    "  for (i = 0; i < psnArr.length; i++) {",
    "    var h = forgeExtractDnsHost(psnArr[i]);",
    "    if (h) {",
    "      dnsHosts[h] = true;",
    "      hasHost = true;",
    "    }",
    "  }",
    "  if (!hasHost) return [];",
    "  var out = [];",
    "  var seen = {};",
    "  for (i = 0; i < origRules.length; i++) {",
    '    if (typeof origRules[i] !== "string") continue;',
    "    var ruleStr = origRules[i].trim();",
    "    if (!ruleStr) continue;",
    '    var segs = ruleStr.split(",");',
    "    if (segs.length < 3) continue;",
    "    var rType = segs[0].trim().toUpperCase();",
    '    var rHost = segs[1].trim().replace(/\\.+$/, "").toLowerCase();',
    "    var rTarget = segs[2].trim().toUpperCase();",
    '    if (rType === "DOMAIN" && rTarget === "DIRECT" && Object.prototype.hasOwnProperty.call(dnsHosts, rHost) && !Object.prototype.hasOwnProperty.call(seen, rHost)) {',
    "      seen[rHost] = true;",
    '      out.push("DOMAIN," + rHost + ",DIRECT");',
    "    }",
    "  }",
    "  return out;",
    "}",
    "",
    "function main(config, profileName) {",
    '  if (!config || typeof config !== "object") config = {};',
    '  var origRules = Array.isArray(config["rules"]) ? config["rules"].slice() : [];',
    "",
    "  // 1) 保留主订阅的 hosts / dns / unified-delay / keep-alive-interval 与原始节点",
    "  if (FORGE_CARRIER) {",
    '    var rawProxies = Array.isArray(config["proxies"]) ? config["proxies"] : [];',
    "    if (rawProxies.length === 0) {",
    '      console.warn("[forge-override] " + (profileName || "") + ": config.proxies is empty; check carrier subscription");',
    "    }",
    "    var excludeRegs = forgeCompileFilter(FORGE_CARRIER.excludeFilter);",
    "    var kept = [];",
    "    var i;",
    "    for (i = 0; i < rawProxies.length; i++) {",
    "      var node = rawProxies[i];",
    '      if (!node || typeof node !== "object") continue;',
    '      var nodeName = node.name == null ? "" : String(node.name);',
    "      if (excludeRegs.length && forgeMatchesAny(excludeRegs, nodeName)) continue;",
    "      kept.push(node);",
    "    }",
    "    var prefix = FORGE_CARRIER.prefix || \"\";",
    "    var renameMap = {};",
    "    var nextProxies = [];",
    "    if (prefix) {",
    "      for (i = 0; i < kept.length; i++) {",
    '        var orig = kept[i].name == null ? "" : String(kept[i].name);',
    "        if (orig) {",
    "          renameMap[orig] = orig.indexOf(prefix) === 0 ? orig : (prefix + orig);",
    "        }",
    "      }",
    "    }",
    "    for (i = 0; i < kept.length; i++) {",
    "      var copy = forgeClone(kept[i]);",
    "      if (prefix && copy.name != null) {",
    "        var cname = String(copy.name);",
    "        if (cname && renameMap[cname]) copy.name = renameMap[cname];",
    "      }",
    '      if (prefix && typeof copy["dialer-proxy"] === "string" && Object.prototype.hasOwnProperty.call(renameMap, copy["dialer-proxy"])) {',
    '        copy["dialer-proxy"] = renameMap[copy["dialer-proxy"]];',
    "      }",
    "      nextProxies.push(copy);",
    "    }",
    '    config["proxies"] = nextProxies;',
    "  } else {",
    '    config["proxies"] = [];',
    "  }",
    "  var extraHostsAdded = forgeMergeExtraHosts(config);",
    "  var dnsSplit = forgeFixCarrierLoopbackDns(config);",
    "  var extraProxyDnsAdded = forgeMergeExtraProxyDns(config);",
    "",
    "  // 2) 写入其余订阅 proxy-providers（主订阅已走顶层 proxies，不重复挂载）",
    "  var extraProviders = forgeClone(FORGE_EXTRA_PROVIDERS);",
    "  var extraNames = Object.keys(extraProviders);",
    "  if (extraNames.length > 0) {",
    '    config["proxy-providers"] = extraProviders;',
    "  } else {",
    '    delete config["proxy-providers"];',
    "  }",
    "",
    "  // 3) 覆盖策略组、规则集与规则链",
    '  config["proxy-groups"] = forgeClone(FORGE_PROXY_GROUPS);',
    "  var ruleProviders = forgeClone(FORGE_RULE_PROVIDERS);",
    "  if (Object.keys(ruleProviders).length > 0) {",
    '    config["rule-providers"] = ruleProviders;',
    "  } else {",
    '    delete config["rule-providers"];',
    "  }",
    "  var nextRules = forgeClone(FORGE_RULES);",
    "  var carrierDirect = forgeCollectCarrierDnsDirectRules(origRules, config.dns);",
    "  if (carrierDirect.length > 0) {",
    "    var existingDomainRules = {};",
    "    for (var ri = 0; ri < nextRules.length; ri++) {",
    '      if (typeof nextRules[ri] !== "string") continue;',
    '      var rs = nextRules[ri].split(",");',
    '      if (rs.length >= 2 && rs[0].trim().toUpperCase() === "DOMAIN") {',
    '        existingDomainRules[rs[1].trim().replace(/\\.+$/, "").toLowerCase()] = true;',
    "      }",
    "    }",
    "    var prependRules = [];",
    "    for (var ci = 0; ci < carrierDirect.length; ci++) {",
    '      var chost = carrierDirect[ci].split(",")[1].trim().toLowerCase();',
    "      if (!Object.prototype.hasOwnProperty.call(existingDomainRules, chost)) {",
    "        existingDomainRules[chost] = true;",
    "        prependRules.push(carrierDirect[ci]);",
    "      }",
    "    }",
    "    if (prependRules.length > 0) nextRules = prependRules.concat(nextRules);",
    "  }",
    '  config["rules"] = nextRules;',
    "",
    '  console.log("[forge-override] profile=" + (profileName || "-") + " carrier=" + (FORGE_CARRIER ? FORGE_CARRIER.id : "none") + " proxies=" + config["proxies"].length + " extraProviders=" + extraNames.length + " groups=" + config["proxy-groups"].length + " rules=" + config["rules"].length + (extraHostsAdded > 0 ? " extraHosts=" + extraHostsAdded : "") + (dnsSplit !== 0 ? " dnsPolicy=" + (dnsSplit > 0 ? dnsSplit : "cleaned") : "") + (extraProxyDnsAdded > 0 ? " extraProxyDns=" + extraProxyDnsAdded : ""));',
    "  return config;",
    "}"
  ];

  return lines.join("\n") + "\n";
}

// ============================================================
// §4.8 服务端扁平化完整配置渲染（顶层 proxies + 服务端预分类）
// ============================================================

function renderYamlSequenceItemLines(item, indent) {
  if (item === null || item === undefined) {
    return [indent + "- null"];
  }
  if (Array.isArray(item)) {
    if (item.length === 0) return [indent + "- []"];
    const lines = [indent + "-"];
    for (const sub of item) {
      lines.push.apply(lines, renderYamlSequenceItemLines(sub, indent + "  "));
    }
    return lines;
  }
  if (typeof item === "object") {
    const keys = Object.keys(item).filter((k) => item[k] !== undefined);
    if (keys.length === 0) return [indent + "- {}"];
    const lines = [];
    keys.forEach((k, idx) => {
      const subLines = renderYamlAnyFieldLines(k, item[k], indent + "  ");
      if (idx === 0 && subLines.length > 0) {
        lines.push(indent + "- " + subLines[0].slice(indent.length + 2));
        for (let i = 1; i < subLines.length; i += 1) lines.push(subLines[i]);
      } else {
        lines.push.apply(lines, subLines);
      }
    });
    return lines;
  }
  return [indent + "- " + yamlScalar(item)];
}

function renderYamlAnyFieldLines(key, value, indent) {
  if (value === undefined) return [];
  const k = safeYamlKey(key);
  if (value === null) return [indent + k + ": null"];
  if (Array.isArray(value)) {
    if (value.length === 0) return [indent + k + ": []"];
    const lines = [indent + k + ":"];
    for (const item of value) {
      lines.push.apply(lines, renderYamlSequenceItemLines(item, indent + "  "));
    }
    return lines;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).filter((child) => value[child] !== undefined);
    if (keys.length === 0) return [indent + k + ": {}"];
    const lines = [indent + k + ":"];
    for (const child of keys) {
      lines.push.apply(lines, renderYamlAnyFieldLines(child, value[child], indent + "  "));
    }
    return lines;
  }
  return [indent + k + ": " + yamlScalar(value)];
}

export function renderFlattenedProxyBlock(proxyObj) {
  const obj = proxyObj && typeof proxyObj === "object" ? proxyObj : {};
  const lines = [
    "  - name: " + yamlScalar(obj.name == null ? "" : String(obj.name)),
    "    type: " + yamlScalar(obj.type == null ? "" : String(obj.type)),
    "    server: " + yamlScalar(obj.server == null ? "" : String(obj.server)),
    "    port: " + renderPort(obj.port)
  ];
  for (const key of Object.keys(obj)) {
    if (key === "name" || key === "type" || key === "server" || key === "port") continue;
    lines.push.apply(lines, renderYamlAnyFieldLines(key, obj[key], "    "));
  }
  return lines.join("\n");
}

function safeCompileRegex(pattern) {
  if (!pattern || !String(pattern).trim()) return null;
  try {
    return compileFilter(String(pattern));
  } catch {
    return null;
  }
}

export function mergeHostsMaps(primaryMap, secondaryMap) {
  const out = {};
  for (const src of [primaryMap, secondaryMap]) {
    if (!src || typeof src !== "object" || Array.isArray(src)) continue;
    for (const key of Object.keys(src)) {
      const k = String(key || "").trim();
      if (!k || hasOwn(out, k)) continue;
      const val = src[key];
      if (Array.isArray(val)) {
        const arr = val.map((v) => String(v == null ? "" : v).trim()).filter(Boolean);
        if (arr.length > 0) out[k] = arr;
      } else {
        const s = String(val == null ? "" : val).trim();
        if (s) out[k] = s;
      }
    }
  }
  return out;
}

export function mergeProxyDnsMaps(primaryMap, secondaryMap) {
  const out = {};
  for (const src of [primaryMap, secondaryMap]) {
    if (!src || typeof src !== "object" || Array.isArray(src)) continue;
    for (const key of Object.keys(src)) {
      const k = String(key || "").trim();
      if (!k || hasOwn(out, k)) continue;
      const val = src[key];
      const servers = (Array.isArray(val) ? val : (typeof val === "string" ? [val] : []))
        .map((s) => String(s == null ? "" : s).trim())
        .filter(Boolean);
      if (servers.length > 0) out[k] = servers;
    }
  }
  return out;
}

export function collectDirectHostsFromPolicy(policyMap, extraDirectDomains) {
  const hosts = [];
  if (policyMap && typeof policyMap === "object") {
    for (const key of Object.keys(policyMap)) {
      const val = policyMap[key];
      const servers = Array.isArray(val) ? val : (typeof val === "string" ? [val] : []);
      for (const srv of servers) {
        const h = extractDnsServerHost(srv);
        if (h) hosts.push(h);
      }
    }
  }
  if (Array.isArray(extraDirectDomains)) {
    for (const d of extraDirectDomains) {
      const s = String(d == null ? "" : d).trim().toLowerCase();
      if (s) hosts.push(s);
    }
  }
  return dedupe(hosts);
}

function renderFlattenedGroupBlocks(project, entries) {
  const codes = selectedRegionCodes(project);
  const groups = customGroupsOf(project);
  const blocks = [];
  const infoRe = safeCompileRegex(INFO_FILTER);

  // 1) 入口组
  const entry = ["  - name: " + q(ENTRY_GROUP_LABEL), "    type: select", "    proxies:"];
  for (const code of codes) entry.push("      - " + q(REGIONS[code].label));
  if (codes.length > 0) entry.push("      - " + q(OTHER_GROUP_LABEL));
  for (const item of groups) {
    if (item.group.includeInEntry === true) entry.push("      - " + q(item.name));
  }
  entry.push("      - " + q("DIRECT"));
  blocks.push(entry.join("\n"));

  // 2) 地区组（服务端预分类，空组自动兜底 DIRECT）
  for (const code of codes) {
    const inc = safeCompileRegex(effectiveRegex(project, code));
    const exc = project.infoGroup !== false ? infoRe : null;
    const matched = [];
    for (const item of entries) {
      if (inc && inc.test(item.name) && !(exc && exc.test(item.name))) {
        matched.push(item.name);
      }
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const lines = [
      "  - name: " + q(REGIONS[code].label),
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
    const otherExc = safeCompileRegex(unionExcludeFilter(project));
    const matched = [];
    for (const item of entries) {
      if (!(otherExc && otherExc.test(item.name))) matched.push(item.name);
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const lines = [
      "  - name: " + q(OTHER_GROUP_LABEL),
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
  const allowedRefs = new Set([ENTRY_GROUP_LABEL]);
  for (const code of codes) allowedRefs.add(REGIONS[code].label);
  if (codes.length > 0) allowedRefs.add(OTHER_GROUP_LABEL);
  for (const item of groups) allowedRefs.add(item.name);
  const allowedProviderIds = new Set(project.providers.map((prov) => prov.id).filter(Boolean));
  if (project.customNodes.length > 0) allowedProviderIds.add("p_custom");
  for (const item of entries) {
    if (item.providerId) allowedProviderIds.add(item.providerId);
  }

  for (const item of groups) {
    const g = item.group;
    const name = item.name;
    const type = CUSTOM_GROUP_TYPES.indexOf(g.type) >= 0 ? g.type : "select";
    const isUrlTest = type === "url-test";
    const isFallback = type === "fallback";
    const isLoadBalance = type === "load-balance";
    const isAuto = isUrlTest || isFallback || isLoadBalance;
    const url = String(g.url == null ? "" : g.url).trim() || TEST_URL;
    const intervalRaw = Number(g.interval);
    const interval = Number.isFinite(intervalRaw) && intervalRaw > 0 ? Math.trunc(intervalRaw) : CUSTOM_GROUP_INTERVAL;
    const toleranceRaw = Number(g.tolerance);
    const tolerance = Number.isFinite(toleranceRaw) && toleranceRaw >= 0 ? Math.trunc(toleranceRaw) : CUSTOM_GROUP_TOLERANCE;
    const strategy = CUSTOM_GROUP_LB_STRATEGIES.indexOf(g.strategy) >= 0 ? g.strategy : CUSTOM_GROUP_LB_STRATEGY_DEFAULT;

    const refProxies = validCustomGroupProxies(g, name, allowedRefs);
    const provScope = validCustomGroupProviders(g, allowedProviderIds);
    const filter = String(g.filter == null ? "" : g.filter);
    const exclude = String(g.excludeFilter == null ? "" : g.excludeFilter).trim();
    const hasFilter = filter.trim() !== "";
    const usesDynamic = hasFilter || provScope.length > 0;

    const matchedNodes = [];
    if (usesDynamic || refProxies.length === 0) {
      const inc = hasFilter ? safeCompileRegex(filter) : null;
      const exc = safeCompileRegex(exclude);
      const scopeSet = provScope.length > 0 ? new Set(provScope) : null;
      for (const nodeItem of entries) {
        if (scopeSet && !scopeSet.has(nodeItem.providerId)) continue;
        if (hasFilter && !(inc && inc.test(nodeItem.name))) continue;
        if (exc && exc.test(nodeItem.name)) continue;
        matchedNodes.push(nodeItem.name);
      }
    }

    const combined = dedupe(refProxies.concat(matchedNodes));
    const members = combined.length > 0 ? combined : ["DIRECT"];
    const lines = [
      "  - name: " + q(name),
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
    blocks.push(lines.join("\n"));
  }

  // 5) 机场信息组
  if (project.infoGroup !== false) {
    const matched = [];
    for (const item of entries) {
      if (infoRe && infoRe.test(item.name)) matched.push(item.name);
    }
    const members = matched.length > 0 ? matched : ["DIRECT"];
    const lines = [
      "  - name: " + q(INFO_GROUP_LABEL),
      "    type: select",
      "    proxies:"
    ];
    for (const m of members) lines.push("      - " + q(m));
    blocks.push(lines.join("\n"));
  }

  return blocks;
}

function verifyFlattenedConfig(text) {
  if (/(^|\n)proxy-providers:(\n|$)/.test(text)) {
    throw new Error("扁平化配置自检失败：不应包含 proxy-providers 段");
  }
  if (!/(^|\n)proxies:(\n| \[\](\n|$))/.test(text)) {
    throw new Error("扁平化配置自检失败：缺少 proxies 段");
  }
  if (!text.endsWith("\n")) {
    throw new Error("扁平化配置自检失败：缺少结尾换行");
  }
  const trimmedLines = text.replace(/\s+$/, "").split("\n");
  const lastLine = trimmedLines[trimmedLines.length - 1] || "";
  if (!isValidMatchRuleLine(lastLine)) {
    throw new Error("扁平化配置自检失败：最后一条规则不是合法 MATCH 规则（实际：" + lastLine + "）");
  }
  return text;
}

export function buildFlattenedFullConfig(project, bundle = {}, options = {}) {
  const p = normalizeProject(project);
  const b = bundle && typeof bundle === "object" ? bundle : {};
  const opts = options && typeof options === "object" ? options : {};
  const now = resolveNow(opts.now);

  const base = (opts.base === "verge" || opts.base === "mihomo") ? opts.base : p.fullConfig.base;
  const tun = base === "mihomo"
    ? (typeof opts.tun === "boolean" ? opts.tun : p.fullConfig.tun)
    : false;
  const logLevel = normalizeLogLevel(opts.logLevel, "warning");

  // 1) 汇总所有扁平化节点（上游抓取节点 + 自建节点），确保全局名称唯一
  const entries = [];
  const usedNames = new Set();
  const pushUniqueProxy = (rawProxy, providerId) => {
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
    const cloned = Object.assign({}, rawProxy, { name: finalName });
    entries.push({ name: finalName, providerId: String(providerId || ""), proxy: cloned });
  };

  if (Array.isArray(b.nodes)) {
    for (const item of b.nodes) {
      if (!item || typeof item !== "object") continue;
      const proxyObj = item.proxy && typeof item.proxy === "object" ? item.proxy : item;
      pushUniqueProxy(proxyObj, item.providerId || "");
    }
  }
  for (const node of p.customNodes) {
    pushUniqueProxy(buildCustomNodeObject(node), "p_custom");
  }

  // 2) 自动合并手动配置与上游抓取到的 hosts / extraProxyDns
  const allExtraHosts = mergeHostsMaps(collectExtraHostsMap(p, ""), b.extraHosts);
  const allExtraProxyDns = mergeProxyDnsMaps(collectExtraProxyDnsMap(p, ""), b.extraProxyDns);
  const baseHosts = base === "mihomo" ? allExtraHosts : null;
  const baseProxyDns = base === "mihomo" ? allExtraProxyDns : null;

  const header = [
    "# " + "=".repeat(60),
    "# Mihomo Forge v" + VERSION + " — 服务端全量整合配置（扁平化单文件）",
    "# 生成时间: " + now.toISOString(),
    "# 整合节点数: " + entries.length + "（不含 proxy-providers，所有节点与分组已由服务端预计算）",
    "# 注意: 本文件含真实代理节点凭据，请勿公开分享",
    "# " + "=".repeat(60)
  ].join("\n");

  const parts = [header, renderBaseSection(base, tun, p.fullConfig, baseHosts, baseProxyDns, logLevel)];

  // 3) 顶层 proxies（自动安全展开 hosts 中的域名别名，确保任意 Mihomo 客户端都能直连真实入口）
  const flattenedAliasMap = buildDomainAliasMap(allExtraHosts);
  if (entries.length === 0) {
    parts.push("proxies: []");
  } else {
    parts.push("proxies:\n" + entries.map((e) => renderFlattenedProxyBlock(expandProxyServerFromHosts(e.proxy, flattenedAliasMap))).join("\n\n"));
  }

  // 4) 预分类 proxy-groups
  parts.push("proxy-groups:\n" + renderFlattenedGroupBlocks(p, entries).join("\n\n"));

  // 5) rule-providers
  const rpChunks = [];
  const fixedRuleProviderText = renderFixedRuleProviderBlocks(p);
  if (fixedRuleProviderText) rpChunks.push(fixedRuleProviderText);
  const customRuleProviderText = renderCustomRuleProviderBlocks(p);
  if (customRuleProviderText) rpChunks.push(customRuleProviderText);
  if (typeof p.rules.ruleProviders === "string") {
    const fragment = p.rules.ruleProviders.replace(/\s+$/, "");
    if (fragment) rpChunks.push(fragment);
  }
  if (rpChunks.length > 0) {
    parts.push("rule-providers:\n" + rpChunks.join("\n"));
  }

  // 6) rules（包含自动收割的 DoH 防回环直连规则）
  let ruleLines = collectRuleLines(p);
  const extraDirectHosts = collectDirectHostsFromPolicy(allExtraProxyDns, b.proxyDnsDirectDomains);
  if (extraDirectHosts.length > 0) {
    const coveredDomains = new Set();
    for (const line of ruleLines) {
      const parsed = parseRuleLine(line);
      if (parsed && !parsed.error && parsed.type === "DOMAIN") {
        coveredDomains.add(String(parsed.content || "").trim().toLowerCase());
      }
    }
    const prepend = [];
    for (const host of extraDirectHosts) {
      if (!coveredDomains.has(host)) {
        prepend.push("DOMAIN," + host + ",DIRECT");
        coveredDomains.add(host);
      }
    }
    if (prepend.length > 0) ruleLines = prepend.concat(ruleLines);
  }
  parts.push("rules:\n" + ruleLines.map((line) => "  - " + q(line)).join("\n"));

  return verifyFlattenedConfig(parts.join("\n\n") + "\n");
}

// ============================================================
// §6 buildArtifacts
// ============================================================

export function buildArtifacts(project, options) {
  const p = normalizeProject(project);
  const merge = buildMerge(p, options);
  const script = buildScript(p);
  const override = buildOverrideScript(p, options);
  const groups = groupNameList(p);
  const rules = collectRuleLines(p).length;
  return {
    merge,
    script,
    override,
    meta: {
      providers: p.providers.length,
      regions: p.regions.length,
      groups,
      rules,
      carrierProvider: p.carrierProvider || "",
      bytes: utf8Length(merge) + utf8Length(script)
    }
  };
}
