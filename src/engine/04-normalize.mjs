// ============================================================
// Mihomo Forge — 引擎模块 04：默认工程与工程规范化
// ============================================================
import {
  VERSION, REGION_ORDER, DEFAULT_REGIONS, DEFAULT_UA, TEST_URL,
  CUSTOM_GROUP_LB_STRATEGY_DEFAULT, CUSTOM_GROUP_INTERVAL, CUSTOM_GROUP_TOLERANCE,
  DEFAULT_FULL_CONFIG_PORT, DEFAULT_DNS_CN, DEFAULT_DNS_FOREIGN,
  DEFAULT_RULE_SOURCE, BUILTIN_RULE_PROVIDER_IDS, RULE_PROVIDER_INTERVAL,
  BASE_RULES, MATCH_RULE, RULE_SOURCES,
  NIKKI_PROFILE_MODES, NIKKI_PROXY_MODES, NIKKI_MEMBER_GROUP_PRESETS,
  NIKKI_MEMBER_RULE_PRESETS, NIKKI_FALLBACK_ACTIONS,
  DEFAULT_NIKKI_DNS_PORT, DEFAULT_NIKKI_PROFILE_FILE, DEFAULT_NIKKI_CONFIG
} from "./01-constants.mjs";
import {
  dedupe, hasOwn, normalizeInterval, normalizeRegionOrder, normalizeRuleSource,
  parseImportedRuleProviderNames, ruleItem, defaultRuleItems
} from "./02-helpers.mjs";
import { mapImportedRules } from "./03-import.mjs";

export function normalizeCustomRuleProviders(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rawInterval = item.interval;
    const interval = rawInterval === undefined || rawInterval === null || rawInterval === ""
      ? RULE_PROVIDER_INTERVAL
      : Number(rawInterval);
    out.push({
      name: item.name == null ? "" : String(item.name).trim(),
      behavior: item.behavior == null ? "domain" : String(item.behavior).trim(),
      format: item.format == null ? "mrs" : String(item.format).trim(),
      url: item.url == null ? "" : String(item.url).trim(),
      interval
    });
  }
  return out;
}


export function normalizeBuiltinRuleProviders(value) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  for (const name of BUILTIN_RULE_PROVIDER_IDS) {
    out[name] = raw[name] !== false;
  }
  return out;
}

export function enabledBuiltinRuleProviders(project) {
  const map = normalizeBuiltinRuleProviders(project && project.builtinRuleProviders);
  return BUILTIN_RULE_PROVIDER_IDS.filter((name) => map[name] !== false);
}

export function collectRuleProviderNames(p) {
  const names = enabledBuiltinRuleProviders(p);
  for (const prov of p.customRuleProviders || []) {
    if (prov && prov.name) names.push(prov.name);
  }
  for (const name of parseImportedRuleProviderNames(p.rules && p.rules.ruleProviders)) names.push(name);
  return dedupe(names);
}

// 当前工程可被 RULE-SET 引用的全部规则集名：内置 4 + 自定义 + 导入的 imp_*（去重、保序）。
export function ruleProviderNames(project) {
  return collectRuleProviderNames(normalizeProject(project));
}

// ============================================================
// §6 defaultProject / normalizeProject
// ============================================================

export function defaultProject() {
  return {
    version: VERSION,
    providers: [],
    customNodes: [],
    customGroups: [],
    customRuleProviders: [],
    regions: DEFAULT_REGIONS.slice(),
    regionRegex: {},
    rules: { items: defaultRuleItems(), ruleProviders: "" },
    ruleSource: { base: DEFAULT_RULE_SOURCE.base, custom: DEFAULT_RULE_SOURCE.custom },
    infoGroup: true,
    fullConfig: { base: "verge", tun: false }
  };
}

function normalizeDnsList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const s = String(item == null ? "" : item).trim();
    if (s !== "" && out.indexOf(s) < 0) out.push(s);
  }
  return out;
}

function sameStringList(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function normalizeFullConfig(value) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {
    base: raw.base === "mihomo" ? "mihomo" : "verge",
    tun: raw.tun === true
  };
  if (hasOwn(raw, "mixedPort") && raw.mixedPort !== undefined && raw.mixedPort !== null && raw.mixedPort !== "") {
    const port = Number(raw.mixedPort);
    if (Number.isInteger(port) && port >= 1 && port <= 65535 && port !== DEFAULT_FULL_CONFIG_PORT) {
      out.mixedPort = port;
    }
  }
  if (raw.allowLan === true) out.allowLan = true;
  if (raw.ipv6 === true) out.ipv6 = true;
  if (raw.enhancedMode === "redir-host") out.enhancedMode = "redir-host";
  if (Array.isArray(raw.dnsCn)) {
    const list = normalizeDnsList(raw.dnsCn);
    if (list.length > 0 && !sameStringList(list, DEFAULT_DNS_CN)) out.dnsCn = list;
  }
  if (Array.isArray(raw.dnsForeign)) {
    const list = normalizeDnsList(raw.dnsForeign);
    if (list.length > 0 && !sameStringList(list, DEFAULT_DNS_FOREIGN)) out.dnsForeign = list;
  }
  return out;
}

function normalizeExtraHosts(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  let count = 0;
  for (const rawKey of Object.keys(value)) {
    const k = String(rawKey == null ? "" : rawKey).trim();
    if (!k) continue;
    const rawVal = value[rawKey];
    if (typeof rawVal === "string") {
      const v = rawVal.trim();
      if (v) {
        out[k] = v;
        count++;
      }
    } else if (Array.isArray(rawVal)) {
      const list = rawVal
        .filter((x) => typeof x === "string")
        .map((x) => x.trim())
        .filter((x) => x !== "");
      if (list.length === 1) {
        out[k] = list[0];
        count++;
      } else if (list.length > 1) {
        out[k] = dedupe(list);
        count++;
      }
    }
  }
  return count > 0 ? out : null;
}

function normalizeExtraProxyDns(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  let count = 0;
  for (const rawKey of Object.keys(value)) {
    const k = String(rawKey == null ? "" : rawKey).trim();
    if (!k) continue;
    const rawVal = value[rawKey];
    let list = [];
    if (typeof rawVal === "string") {
      const v = rawVal.trim();
      if (v) list = [v];
    } else if (Array.isArray(rawVal)) {
      list = dedupe(
        rawVal
          .filter((x) => typeof x === "string")
          .map((x) => x.trim())
          .filter((x) => x !== "")
      );
    }
    if (list.length > 0) {
      out[k] = list;
      count++;
    }
  }
  return count > 0 ? out : null;
}

function normalizeProvider(raw, index) {
  const p = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const ua = typeof p.ua === "string" && p.ua.trim() !== "" ? p.ua : DEFAULT_UA;
  const out = {
    id: p.id == null ? "" : String(p.id).trim(),
    name: p.name == null ? "" : String(p.name).trim(),
    url: p.url == null ? "" : String(p.url).trim(),
    ua,
    interval: normalizeInterval(p.interval),
    prefix: p.prefix == null ? "" : String(p.prefix),
    // 这里只保留用户填写的「额外排除」；默认词表由 buildMerge 按 infoGroup 语义决定
    excludeFilter: typeof p.excludeFilter === "string" ? p.excludeFilter : ""
  };
  const extraHosts = normalizeExtraHosts(p.extraHosts);
  if (extraHosts) out.extraHosts = extraHosts;
  const extraProxyDns = normalizeExtraProxyDns(p.extraProxyDns);
  if (extraProxyDns) out.extraProxyDns = extraProxyDns;
  return out;
}

function normalizeCustomNodes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const node = {};
    for (const key of Object.keys(item)) {
      if (item[key] === undefined) continue;
      node[key] = item[key];
    }
    out.push(node);
  }
  return out;
}

function normalizeCustomGroupNumber(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return Number(value);
}

// customGroups（v0.7）：
// - name / filter / excludeFilter / url 统一转字符串并去掉首尾空白（filter 保留原文，正则里的空格有意义）
// - type 保留原始字符串，非法值交给 validateProject 报错（不静默改成 select）
// - includeInEntry 只认 true；URL / interval / tolerance 缺省时补默认值
export function normalizeCustomGroups(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rawType = item.type == null ? "" : String(item.type).trim();
    const rawUrl = item.url == null ? "" : String(item.url).trim();
    const rawStrategy = item.strategy == null ? "" : String(item.strategy).trim();
    const proxies = Array.isArray(item.proxies)
      ? item.proxies.map((v) => (v == null ? "" : String(v).trim())).filter((v) => v !== "")
      : [];
    const providers = Array.isArray(item.providers)
      ? item.providers.map((v) => (v == null ? "" : String(v).trim())).filter((v) => v !== "")
      : [];
    const normalized = {
      name: item.name == null ? "" : String(item.name).trim(),
      type: rawType === "" ? "select" : rawType,
      filter: item.filter == null ? "" : String(item.filter),
      excludeFilter: item.excludeFilter == null ? "" : String(item.excludeFilter).trim(),
      includeInEntry: item.includeInEntry === true,
      url: rawUrl === "" ? TEST_URL : rawUrl,
      interval: normalizeCustomGroupNumber(item.interval, CUSTOM_GROUP_INTERVAL),
      tolerance: normalizeCustomGroupNumber(item.tolerance, CUSTOM_GROUP_TOLERANCE)
    };
    if (proxies.length > 0) normalized.proxies = proxies;
    if (providers.length > 0) normalized.providers = providers;
    if (rawStrategy !== "" || normalized.type === "load-balance") {
      normalized.strategy = rawStrategy === "" ? CUSTOM_GROUP_LB_STRATEGY_DEFAULT : rawStrategy;
    }
    out.push(normalized);
  }
  return out;
}

function normalizeRegions(value, order) {
  const ord = Array.isArray(order) && order.length ? order : REGION_ORDER;
  if (!Array.isArray(value)) return ord.filter((code) => DEFAULT_REGIONS.indexOf(code) >= 0);
  const set = new Set(value.map((v) => String(v)));
  return ord.filter((code) => set.has(code));
}

function normalizeRegionRegex(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const code of REGION_ORDER) {
    if (hasOwn(value, code) && typeof value[code] === "string" && value[code].trim() !== "") {
      out[code] = value[code];
    }
  }
  return out;
}

// 规则条目：保留空白 raw 占位（validateProject 用原始下标报错），生成时忽略空行。
function normalizeRuleItem(value) {
  if (typeof value === "string") return ruleItem(value, "custom", false, false);
  if (!value || typeof value !== "object" || Array.isArray(value)) return ruleItem("", "custom", false, false);
  const source = value.source == null ? "custom" : String(value.source).trim();
  return ruleItem(value.raw, RULE_SOURCES.indexOf(source) >= 0 ? source : "custom", value.modified, value.disabled === true);
}

function normalizeRuleItems(value) {
  if (!Array.isArray(value)) return null;
  return value.map((entry) => normalizeRuleItem(entry));
}

// 旧工程迁移（v0.10 及更早：rules.preset A/B/C + rules.extra + importedRules）。
// 保证迁移后生成结果与旧版本逐条等价：
//   A: extra(custom) + BASE(default) + MATCH(default)
//   B: extra(custom) + imported(imported) + MATCH(default)
//   C: extra(custom) + imported(imported) + BASE(default) + MATCH(default)
function migrateLegacyRules(rulesValue, importedRules) {
  const r = rulesValue && typeof rulesValue === "object" && !Array.isArray(rulesValue) ? rulesValue : {};
  const presetRaw = typeof r.preset === "string" ? r.preset.trim().toUpperCase() : "A";
  const preset = presetRaw === "B" || presetRaw === "C" ? presetRaw : "A";
  const items = [];

  const extra = Array.isArray(r.extra) ? r.extra : [];
  for (const line of extra) {
    const text = line == null ? "" : String(line);
    if (text.trim() !== "") items.push(ruleItem(text, "custom", false));
  }

  const imported = importedRules && Array.isArray(importedRules.rules) ? importedRules.rules : [];
  if (preset !== "A") {
    for (const line of imported) {
      const text = line == null ? "" : String(line);
      if (text.trim() !== "") items.push(ruleItem(text, "imported", false));
    }
  }

  if (preset !== "B") {
    for (const line of BASE_RULES) items.push(ruleItem(line, "default", false));
  }

  items.push(ruleItem(MATCH_RULE, "default", false));

  let ruleProviders = "";
  if (preset !== "A" && importedRules && typeof importedRules.ruleProviders === "string") {
    ruleProviders = importedRules.ruleProviders.replace(/\s+$/, "");
  }
  return { items, ruleProviders };
}

// 新模型优先 rules.items；没有 items 才按旧模型迁移；显式空数组回落到默认规则链。
function normalizeProjectRules(rulesValue, importedRules) {
  const r = rulesValue && typeof rulesValue === "object" && !Array.isArray(rulesValue) ? rulesValue : {};
  let items = normalizeRuleItems(r.items);
  let ruleProviders = typeof r.ruleProviders === "string" ? r.ruleProviders.replace(/\s+$/, "") : "";
  if (items === null) {
    const migrated = migrateLegacyRules(r, importedRules);
    items = migrated.items;
    ruleProviders = migrated.ruleProviders || ruleProviders;
  } else if (items.length === 0) {
    items = defaultRuleItems();
  }
  return { items, ruleProviders };
}

// importedRules 的兼容形态：
//   A) mapImportedRules 的输出：{ rules: string[], ruleProviders: string, warnings?: string[] }
//   B) parseImportedRules 的输出：{ rules, ruleProviders: Array<{name,lines}>, targets, warnings }
//      → 自动调用 mapImportedRules 完成重命名与目标映射
// extraTargets 为自定义组名（v0.7），B 形态映射时允许把目标保留为自定义组。
function normalizeImportedRules(value, extraTargets) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  let source = value;
  if (Array.isArray(source.ruleProviders)) {
    const mapped = mapImportedRules(source, undefined, { extraTargets });
    source = { rules: mapped.rules, ruleProviders: mapped.ruleProviders, warnings: mapped.warnings };
  }
  const rules = Array.isArray(source.rules) ? source.rules.filter((r) => typeof r === "string") : [];
  const ruleProviders = typeof source.ruleProviders === "string" ? source.ruleProviders : "";
  const warnings = Array.isArray(source.warnings) ? source.warnings.filter((w) => typeof w === "string") : [];
  return { rules, ruleProviders, warnings };
}

function normalizeMac(value) {
  const s = value == null ? "" : String(value).trim();
  if (!s) return "";
  if (/^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/.test(s)) {
    return s.replace(/-/g, ":").toLowerCase();
  }
  return s;
}

function normalizeNikkiDevice(raw) {
  const d = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    name: d.name == null ? "" : String(d.name).trim(),
    ip: d.ip == null ? "" : String(d.ip).trim(),
    mac: normalizeMac(d.mac),
    staticDhcp: d.staticDhcp === true
  };
}

function normalizeNikkiMember(raw) {
  const m = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const role = m.role === "owner" ? "owner" : "member";
  const id = m.id === undefined || m.id === null
    ? (role === "owner" ? "me" : "")
    : String(m.id).trim();
  const name = m.name === undefined || m.name === null
    ? (role === "owner" ? "我" : "")
    : String(m.name).trim();
  const devices = Array.isArray(m.devices)
    ? m.devices
        .filter((item) => item && typeof item === "object" && !Array.isArray(item))
        .map((item) => normalizeNikkiDevice(item))
    : [];
  const providers = Array.isArray(m.providers)
    ? dedupe(m.providers.map((v) => (v == null ? "" : String(v).trim())).filter((v) => v !== ""))
    : [];
  const rawGroupPreset = m.groupPreset == null ? "" : String(m.groupPreset).trim();
  const rawRulePreset = m.rulePreset == null ? "" : String(m.rulePreset).trim();
  const groupPreset = role === "owner"
    ? "owner-full"
    : (NIKKI_MEMBER_GROUP_PRESETS.indexOf(rawGroupPreset) >= 0 ? rawGroupPreset : "simple");
  const rulePreset = role === "owner"
    ? "owner-full"
    : (NIKKI_MEMBER_RULE_PRESETS.indexOf(rawRulePreset) >= 0 ? rawRulePreset : "cn-direct");
  const out = {
    id,
    name,
    role,
    enabled: m.enabled !== false,
    devices,
    providers,
    groupPreset,
    rulePreset,
    includeDirectToggle: m.includeDirectToggle !== false
  };
  if (typeof m.sourceProfileId === "string" && m.sourceProfileId.trim() !== "") {
    out.sourceProfileId = m.sourceProfileId.trim();
  }
  if (typeof m.sourceProfileName === "string" && m.sourceProfileName.trim() !== "") {
    out.sourceProfileName = m.sourceProfileName.trim();
  }
  const rawImportMode = m.importMode == null ? "" : String(m.importMode).trim();
  if (m.importedProject && typeof m.importedProject === "object" && !Array.isArray(m.importedProject)) {
    // 强制剥离嵌套 nikki 字段防止递归
    const stripped = Object.assign({}, m.importedProject);
    delete stripped.nikki;
    out.importedProject = normalizeProject(stripped);
    out.importMode = rawImportMode === "providers-only" ? "providers-only" : "full";
  } else if (rawImportMode === "full" || rawImportMode === "providers-only") {
    out.importMode = rawImportMode;
  }
  return out;
}

export function normalizeNikkiConfig(value, context) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const ctx = context && typeof context === "object" ? context : {};
  const enabled = raw.enabled === true;
  const rawProfileMode = raw.profileMode == null ? "" : String(raw.profileMode).trim();
  const rawProxyMode = raw.proxyMode == null ? "" : String(raw.proxyMode).trim();
  const rawFallback = raw.fallbackAction == null ? "" : String(raw.fallbackAction).trim();
  const rawPort = raw.dnsListenPort;
  const parsedPort = rawPort === undefined || rawPort === null || rawPort === "" ? DEFAULT_NIKKI_DNS_PORT : Number(rawPort);
  const dnsListenPort = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : DEFAULT_NIKKI_DNS_PORT;
  const rawFile = raw.profileFileName == null ? "" : String(raw.profileFileName).trim();

  const members = Array.isArray(raw.members)
    ? raw.members
        .filter((item) => item && typeof item === "object" && !Array.isArray(item))
        .map((item) => normalizeNikkiMember(item))
    : [];

  if (enabled && !members.some((m) => m.role === "owner")) {
    const ownerProviders = [];
    if (Array.isArray(ctx.providers)) {
      for (const prov of ctx.providers) {
        if (prov && prov.id) ownerProviders.push(String(prov.id).trim());
      }
    }
    if (Array.isArray(ctx.customNodes) && ctx.customNodes.length > 0) {
      ownerProviders.push("p_custom");
    }
    const usedIds = new Set(members.map((m) => m.id).filter(Boolean));
    let ownerId = "me";
    if (usedIds.has(ownerId)) {
      ownerId = "owner";
      let seq = 1;
      while (usedIds.has(ownerId)) {
        ownerId = "owner_" + seq;
        seq += 1;
      }
    }
    members.unshift({
      id: ownerId,
      name: "我",
      role: "owner",
      enabled: true,
      devices: [],
      providers: dedupe(ownerProviders.filter(Boolean)),
      groupPreset: "owner-full",
      rulePreset: "owner-full",
      includeDirectToggle: true
    });
  }

  return {
    enabled,
    profileMode: NIKKI_PROFILE_MODES.indexOf(rawProfileMode) >= 0 ? rawProfileMode : DEFAULT_NIKKI_CONFIG.profileMode,
    proxyMode: NIKKI_PROXY_MODES.indexOf(rawProxyMode) >= 0 ? rawProxyMode : DEFAULT_NIKKI_CONFIG.proxyMode,
    dnsListenPort,
    ipv6: raw.ipv6 === true,
    routerProxy: raw.routerProxy === true,
    disableFlowOffload: raw.disableFlowOffload !== false,
    lowMemory: raw.lowMemory !== false,
    fallbackAction: NIKKI_FALLBACK_ACTIONS.indexOf(rawFallback) >= 0 ? rawFallback : DEFAULT_NIKKI_CONFIG.fallbackAction,
    profileFileName: rawFile || DEFAULT_NIKKI_PROFILE_FILE,
    members
  };
}

export function normalizeProject(input) {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const providers = Array.isArray(raw.providers) ? raw.providers.map((p, i) => normalizeProvider(p, i)) : [];
  const customNodes = normalizeCustomNodes(raw.customNodes);
  const customGroups = normalizeCustomGroups(raw.customGroups);
  // 先规范化自定义组，再把组名作为旧版导入规则的额外合法目标（v0.7 迁移用）
  const extraTargets = customGroups.map((group) => group.name).filter((name) => name !== "");
  const importedRules = normalizeImportedRules(raw.importedRules, extraTargets);
  const regionOrder = normalizeRegionOrder(raw.regionOrder);
  const customOrder = Array.isArray(raw.regionOrder) && !sameStringList(regionOrder, REGION_ORDER);
  const carrierProvider = typeof raw.carrierProvider === "string" ? raw.carrierProvider.trim() : "";
  const out = {
    version: VERSION,
    providers,
    customNodes,
    customGroups,
    builtinRuleProviders: normalizeBuiltinRuleProviders(raw.builtinRuleProviders),
    customRuleProviders: normalizeCustomRuleProviders(raw.customRuleProviders),
    regions: normalizeRegions(raw.regions, regionOrder),
    regionRegex: normalizeRegionRegex(raw.regionRegex),
    rules: normalizeProjectRules(raw.rules, importedRules),
    ruleSource: normalizeRuleSource(raw.ruleSource),
    infoGroup: raw.infoGroup !== false,
    fullConfig: normalizeFullConfig(raw.fullConfig)
  };
  if (carrierProvider) out.carrierProvider = carrierProvider;
  if (customOrder) out.regionOrder = regionOrder;
  if (raw.nikki !== undefined && raw.nikki !== null) {
    out.nikki = normalizeNikkiConfig(raw.nikki, { providers, customNodes });
  }
  return out;
}
