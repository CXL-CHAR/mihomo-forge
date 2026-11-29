// ============================================================
// Mihomo Forge — 引擎模块 05：工程校验（按模块拆分，零副作用）
// ============================================================
import {
  REGION_ORDER, DEFAULT_REGIONS, REGIONS, OTHER_GROUP_LABEL, ENTRY_GROUP_LABEL, INFO_GROUP_LABEL,
  CUSTOM_GROUP_TYPES, CUSTOM_GROUP_BUILTIN_PROXIES, CUSTOM_GROUP_LB_STRATEGIES, CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
  FULL_CONFIG_ENHANCED_MODES, RULE_SOURCE_IDS, RULE_PROVIDER_DEFS, BUILTIN_RULE_PROVIDER_IDS,
  RULE_SET_BEHAVIORS, RULE_SET_FORMATS, MATCH_RULE, RULE_SOURCES, RULE_TYPE_MAP,
  NO_RESOLVE_TYPES, ILLEGAL_GROUP_NAMES, CUSTOM_PROTOCOL_REQUIRED
} from "./01-constants.mjs";
import {
  dedupe, hasOwn, selectedRegionCodes, customGroupsOf, groupNameList, compileFilter, parseRuleLine
} from "./02-helpers.mjs";
import { normalizeProject, collectRuleProviderNames } from "./04-normalize.mjs";

function validateRegionsSection(raw, p, errors, warnings) {
  // regions（用原始输入，避免 normalize 把未知代码过滤掉后漏报）
  const rawRegions = Array.isArray(raw.regions) ? raw.regions : DEFAULT_REGIONS;
  const seenRegions = new Set();
  for (const code of rawRegions) {
    const c = String(code);
    if (REGION_ORDER.indexOf(c) < 0) {
      errors.push('regions 含未知地区代码: "' + c + '"');
    } else if (seenRegions.has(c)) {
      warnings.push('regions 中地区 "' + c + '" 重复，已忽略重复项');
    }
    seenRegions.add(c);
  }

  // regionOrder（v0.14：自定义地区排列顺序）
  if (raw.regionOrder !== undefined && raw.regionOrder !== null) {
    if (!Array.isArray(raw.regionOrder)) {
      errors.push("regionOrder 必须是数组");
    } else {
      const seenOrder = new Set();
      for (const code of raw.regionOrder) {
        const c = String(code);
        if (REGION_ORDER.indexOf(c) < 0) {
          errors.push('regionOrder 含未知地区代码: "' + c + '"');
        } else if (seenOrder.has(c)) {
          warnings.push('regionOrder 中地区 "' + c + '" 重复，已忽略重复项');
        }
        seenOrder.add(c);
      }
    }
  }

  // 地区 regex（含覆盖值）
  for (const code of REGION_ORDER) {
    const hasOverride = hasOwn(p.regionRegex, code);
    if (!hasOverride && p.regions.indexOf(code) < 0) continue;
    const filter = hasOverride ? p.regionRegex[code] : REGIONS[code].regex;
    try {
      compileFilter(filter);
    } catch (err) {
      errors.push("地区 " + code + " 的 filter 正则非法: " + (err && err.message ? err.message : String(err)));
    }
    if (String(filter).length < 8) {
      warnings.push("地区 " + code + " 的 filter 正则过短（< 8 字符），可能误匹配");
    }
  }
}

function validateFullConfigSection(raw, errors, warnings) {
  if (raw.fullConfig === undefined || raw.fullConfig === null) return;
  if (typeof raw.fullConfig !== "object" || Array.isArray(raw.fullConfig)) {
    errors.push("fullConfig 必须是对象");
    return;
  }
  const fc = raw.fullConfig;
  if (hasOwn(fc, "base") && fc.base !== "verge" && fc.base !== "mihomo") {
    errors.push('fullConfig.base 只能是 "verge" 或 "mihomo": ' + JSON.stringify(fc.base));
  }
  if (hasOwn(fc, "tun") && typeof fc.tun !== "boolean") {
    errors.push("fullConfig.tun 必须是布尔值: " + JSON.stringify(fc.tun));
  }
  if (fc.base === "verge" && fc.tun === true) {
    warnings.push('fullConfig.base 为 "verge" 时 tun 被忽略（TUN 由 Clash Verge 接管）');
  }
  if (hasOwn(fc, "mixedPort") && fc.mixedPort !== undefined && fc.mixedPort !== null && fc.mixedPort !== "") {
    const port = Number(fc.mixedPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push("fullConfig.mixedPort 必须是 1..65535 整数: " + JSON.stringify(fc.mixedPort));
    }
  }
  if (hasOwn(fc, "allowLan") && fc.allowLan !== undefined && typeof fc.allowLan !== "boolean") {
    errors.push("fullConfig.allowLan 必须是布尔值: " + JSON.stringify(fc.allowLan));
  }
  if (hasOwn(fc, "ipv6") && fc.ipv6 !== undefined && typeof fc.ipv6 !== "boolean") {
    errors.push("fullConfig.ipv6 必须是布尔值: " + JSON.stringify(fc.ipv6));
  }
  if (hasOwn(fc, "enhancedMode") && fc.enhancedMode !== undefined && FULL_CONFIG_ENHANCED_MODES.indexOf(fc.enhancedMode) < 0) {
    errors.push('fullConfig.enhancedMode 只能是 "fake-ip" 或 "redir-host": ' + JSON.stringify(fc.enhancedMode));
  }
  if (hasOwn(fc, "dnsCn") && fc.dnsCn !== undefined && !Array.isArray(fc.dnsCn)) {
    errors.push("fullConfig.dnsCn 必须是数组");
  }
  if (hasOwn(fc, "dnsForeign") && fc.dnsForeign !== undefined && !Array.isArray(fc.dnsForeign)) {
    errors.push("fullConfig.dnsForeign 必须是数组");
  }
}

function validateProvidersSection(raw, p, errors, warnings) {
  const rawProviders = Array.isArray(raw && raw.providers) ? raw.providers : [];
  const seenIds = new Set();
  const seenPrefixes = new Set();
  p.providers.forEach((prov, i) => {
    const tag = "providers[" + i + "]";
    const rawProv = rawProviders[i];
    if (!/^[A-Za-z0-9_]+$/.test(prov.id)) {
      errors.push(tag + ' id 非法（只允许 A-Za-z0-9_）: "' + prov.id + '"');
    } else if (seenIds.has(prov.id)) {
      errors.push(tag + ' id 重复: "' + prov.id + '"');
    }
    if (prov.id) seenIds.add(prov.id);

    if (!/^https?:\/\/\S+$/i.test(prov.url)) {
      errors.push(tag + " url 必须是 http(s) 地址: " + JSON.stringify(prov.url));
    }

    if (String(prov.prefix).trim() === "") {
      errors.push(tag + " prefix 不能为空");
    } else if (seenPrefixes.has(prov.prefix)) {
      errors.push(tag + " prefix 重复: " + JSON.stringify(prov.prefix));
    }
    if (String(prov.prefix).trim() !== "") seenPrefixes.add(prov.prefix);

    const iv = Number(prov.interval);
    if (!Number.isFinite(iv) || iv <= 0) {
      errors.push(tag + " interval 必须大于 0: " + JSON.stringify(prov.interval));
    }

    if (rawProv && typeof rawProv === "object" && hasOwn(rawProv, "extraHosts") && rawProv.extraHosts !== undefined && rawProv.extraHosts !== null) {
      const eh = rawProv.extraHosts;
      if (typeof eh !== "object" || Array.isArray(eh)) {
        errors.push(tag + " extraHosts 必须是对象（域名 -> 目标映射）");
      } else {
        for (const k of Object.keys(eh)) {
          if (String(k == null ? "" : k).trim() === "") {
            errors.push(tag + " extraHosts 包含空域名键");
            continue;
          }
          const v = eh[k];
          if (typeof v === "string") {
            if (v.trim() === "") errors.push(tag + " extraHosts[" + JSON.stringify(k) + "] 值不能为空字符串");
          } else if (Array.isArray(v)) {
            if (v.length === 0 || !v.every((x) => typeof x === "string" && x.trim() !== "")) {
              errors.push(tag + " extraHosts[" + JSON.stringify(k) + "] 数组每一项都必须是非空字符串");
            }
          } else {
            errors.push(tag + " extraHosts[" + JSON.stringify(k) + "] 必须是字符串或字符串数组");
          }
        }
      }
    }

    if (rawProv && typeof rawProv === "object" && hasOwn(rawProv, "extraProxyDns") && rawProv.extraProxyDns !== undefined && rawProv.extraProxyDns !== null) {
      const epd = rawProv.extraProxyDns;
      if (typeof epd !== "object" || Array.isArray(epd)) {
        errors.push(tag + " extraProxyDns 必须是对象（域名 -> DNS 服务器映射）");
      } else {
        for (const k of Object.keys(epd)) {
          if (String(k == null ? "" : k).trim() === "") {
            errors.push(tag + " extraProxyDns 包含空域名键");
            continue;
          }
          const v = epd[k];
          if (typeof v === "string") {
            if (v.trim() === "") errors.push(tag + " extraProxyDns[" + JSON.stringify(k) + "] 值不能为空字符串");
          } else if (Array.isArray(v)) {
            if (v.length === 0 || !v.every((x) => typeof x === "string" && x.trim() !== "")) {
              errors.push(tag + " extraProxyDns[" + JSON.stringify(k) + "] 数组每一项都必须是非空字符串");
            }
          } else {
            errors.push(tag + " extraProxyDns[" + JSON.stringify(k) + "] 必须是字符串或字符串数组");
          }
        }
      }
    }
  });
  if (p.providers.length > 8) {
    warnings.push("provider 数量 " + p.providers.length + " > 8，面板可能过长");
  }
}

function validateCarrierProviderSection(raw, p, errors) {
  if (raw.carrierProvider === undefined || raw.carrierProvider === null || raw.carrierProvider === "") return;
  if (typeof raw.carrierProvider !== "string") {
    errors.push("carrierProvider 必须是字符串（主订阅的 id）");
    return;
  }
  const cid = raw.carrierProvider.trim();
  if (!cid) return;
  const providerIds = new Set(p.providers.map((prov) => prov.id).filter(Boolean));
  if (!providerIds.has(cid)) {
    errors.push("carrierProvider 引用的主订阅不存在: " + JSON.stringify(cid));
  }
}

function validateCustomNodesSection(p, errors, warnings) {
  const validDialerTargets = new Set(
    groupNameList(p).filter((g) => g !== INFO_GROUP_LABEL)
      .concat(p.customNodes.map((n) => String(n && n.name != null ? n.name : "").trim()).filter(Boolean))
  );
  p.customNodes.forEach((node, i) => {
    const tag = "customNodes[" + i + "]";
    const missing = [];
    if (node.name == null || String(node.name).trim() === "") missing.push("name");
    if (node.type == null || String(node.type).trim() === "") missing.push("type");
    if (node.server == null || String(node.server).trim() === "") missing.push("server");
    if (node.port == null || String(node.port).trim() === "") {
      missing.push("port");
    } else if (!Number.isFinite(Number(node.port)) || Number(node.port) <= 0 || Number(node.port) > 65535) {
      errors.push(tag + " port 非法: " + JSON.stringify(node.port));
    }
    if (missing.length > 0) errors.push(tag + " 缺少字段: " + missing.join(", "));

    const type = String(node.type == null ? "" : node.type).trim().toLowerCase();
    if (type && hasOwn(CUSTOM_PROTOCOL_REQUIRED, type)) {
      const required = CUSTOM_PROTOCOL_REQUIRED[type];
      const missingProto = required.filter((key) => node[key] == null || String(node[key]).trim() === "");
      if (missingProto.length > 0) {
        errors.push(tag + " " + type + " 缺少字段: " + missingProto.join(", "));
      }
    } else if (type) {
      warnings.push(tag + ' 协议 "' + type + '" 未内置校验，字段按原样输出');
    }

    // dialer-proxy（v0.14：链式代理前置组/节点校验）
    const dialerRaw = node["dialer-proxy"] != null ? String(node["dialer-proxy"]).trim() : "";
    if (dialerRaw !== "") {
      const selfName = String(node.name == null ? "" : node.name).trim();
      if (selfName && dialerRaw === selfName) {
        errors.push(tag + " dialer-proxy 不能指向节点自身: " + JSON.stringify(dialerRaw));
      } else if (dialerRaw === INFO_GROUP_LABEL) {
        errors.push(tag + " dialer-proxy 不能指向机场信息组");
      } else if (!validDialerTargets.has(dialerRaw)) {
        errors.push(tag + " dialer-proxy 指向的前置代理组/节点不存在: " + JSON.stringify(dialerRaw));
      }
    }

    // advanced 逃生口：必须是普通对象，且不得覆盖保留键
    if (hasOwn(node, "advanced") && node.advanced !== undefined && node.advanced !== null) {
      const adv = node.advanced;
      if (typeof adv !== "object" || Array.isArray(adv)) {
        errors.push(tag + " advanced 必须是 JSON 对象");
      } else {
        for (const key of ["name", "type", "server", "port"]) {
          if (hasOwn(adv, key)) errors.push(tag + ' advanced 不得包含保留键 "' + key + '"');
        }
      }
    }
  });
}

function validateRulesSection(raw, p, errors, warnings) {
  if (raw.rules !== undefined && raw.rules !== null) {
    if (typeof raw.rules !== "object" || Array.isArray(raw.rules)) {
      errors.push("rules 必须是对象");
    } else {
      if (hasOwn(raw.rules, "items") && !Array.isArray(raw.rules.items)) {
        errors.push("rules.items 必须是数组");
      } else if (Array.isArray(raw.rules.items)) {
        raw.rules.items.forEach((entry, i) => {
          const tag = "rules.items[" + i + "]";
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            errors.push(tag + " 必须是对象（{ raw, source }）");
            return;
          }
          const rawText = entry.raw == null ? "" : String(entry.raw);
          if (rawText.trim() === "") {
            errors.push(tag + " raw 不能为空");
            return;
          }
          if (entry.source !== undefined && entry.source !== null) {
            const source = String(entry.source);
            if (RULE_SOURCES.indexOf(source) < 0) {
              errors.push(tag + " source 只能是 default/custom/imported: " + JSON.stringify(entry.source));
            }
          }
          if (entry.disabled !== undefined && typeof entry.disabled !== "boolean") {
            errors.push(tag + " disabled 必须是布尔值");
          }
        });
      }
      if (hasOwn(raw.rules, "ruleProviders") && typeof raw.rules.ruleProviders !== "string") {
        errors.push("rules.ruleProviders 必须是字符串（导入的 rule-providers YAML 片段）");
      }
    }
  }

  // builtinRuleProviders（v0.13.1）：控制内置 4 个规则集是否启用
  if (raw.builtinRuleProviders !== undefined && raw.builtinRuleProviders !== null) {
    if (typeof raw.builtinRuleProviders !== "object" || Array.isArray(raw.builtinRuleProviders)) {
      errors.push("builtinRuleProviders 必须是对象");
    } else {
      for (const k of Object.keys(raw.builtinRuleProviders)) {
        if (BUILTIN_RULE_PROVIDER_IDS.indexOf(k) < 0) {
          warnings.push("builtinRuleProviders 含未知内置规则集名: " + JSON.stringify(k));
        } else if (typeof raw.builtinRuleProviders[k] !== "boolean") {
          errors.push("builtinRuleProviders." + k + " 必须是布尔值: " + JSON.stringify(raw.builtinRuleProviders[k]));
        }
      }
    }
  }

  // 规范化后的规则链校验：类型 / 目标 / MATCH / no-resolve / 重复与遮蔽
  const ruleProviderList = collectRuleProviderNames(p);
  const ruleProviderNameSet = new Set(ruleProviderList);
  const ruleProviderListText = ruleProviderList.length ? ruleProviderList.join(" / ") : "无";
  const usedRuleProviders = new Set();
  const ruleTargetSet = new Set(groupNameList(p).concat(["DIRECT", "REJECT", "REJECT-DROP"]));
  const noResolveSet = new Set(NO_RESOLVE_TYPES);
  const ruleItems = p.rules.items;
  const matchIndexes = [];
  const seenRules = new Map();
  const seenTypeContent = new Map();

  ruleItems.forEach((item, i) => {
    const tag = "rules.items[" + i + "]";
    const text = String(item.raw == null ? "" : item.raw).trim();
    if (text === "") return;

    const parsed = parseRuleLine(text);
    if (parsed.error) {
      errors.push(tag + " " + parsed.error + ": " + JSON.stringify(text));
      return;
    }
    if (parsed.match) {
      matchIndexes.push(i);
      if (item.disabled === true) {
        errors.push(tag + " MATCH 兜底规则不能被停用");
      }
      if (!ruleTargetSet.has(parsed.target)) {
        errors.push(tag + " MATCH 目标不存在: " + JSON.stringify(parsed.target));
      }
      return;
    }
    // v0.14：已临时停用的规则不参与生成，跳过目标/规则集与冲突遮蔽校验
    if (item.disabled === true) return;

    const meta = RULE_TYPE_MAP[parsed.type];
    if (!meta) {
      errors.push(tag + " 规则类型不支持: " + JSON.stringify(parsed.type));
    }
    if (!ruleTargetSet.has(parsed.target)) {
      errors.push(tag + " 目标不存在: " + JSON.stringify(parsed.target) + "（可用组：入口组 / 地区组 / 其他地区 / 自定义分组 / DIRECT / REJECT / REJECT-DROP）");
    }
    if (parsed.noResolve && !noResolveSet.has(parsed.type)) {
      errors.push(tag + " " + parsed.type + " 不支持 no-resolve");
    }
    if (parsed.type === "RULE-SET") {
      const ref = String(parsed.content == null ? "" : parsed.content).trim();
      if (ruleProviderNameSet.has(ref)) {
        usedRuleProviders.add(ref);
      } else if (BUILTIN_RULE_PROVIDER_IDS.indexOf(ref) >= 0) {
        errors.push(
          tag + " RULE-SET 引用的内置规则集已停用: " + JSON.stringify(ref) +
          "（请在「规则集」重新启用，或删除/修改该规则）"
        );
      } else {
        errors.push(
          tag + " RULE-SET 引用的规则集不存在: " + JSON.stringify(ref) +
          "（可用: " + ruleProviderListText + "）"
        );
      }
    }

    if (seenRules.has(text)) {
      warnings.push(tag + " 与 rules.items[" + seenRules.get(text) + "] 完全重复: " + JSON.stringify(text));
    } else {
      seenRules.set(text, i);
    }
    const key = parsed.type + "\u0000" + parsed.content;
    const prev = seenTypeContent.get(key);
    if (prev && prev.target !== parsed.target) {
      warnings.push(
        tag + " 与 rules.items[" + prev.index + "] 类型+内容相同但目标不同（" + prev.target + " → " + parsed.target + "），前者可能遮蔽后者"
      );
    } else if (!prev) {
      seenTypeContent.set(key, { index: i, target: parsed.target });
    }
  });

  if (matchIndexes.length === 0) {
    errors.push("rules 缺少 MATCH 兜底规则（最后一条必须是 MATCH；生成时会自动补 " + MATCH_RULE + "）");
  } else {
    if (matchIndexes.length > 1) {
      errors.push("rules 只能有一条 MATCH（发现 " + matchIndexes.length + " 条）");
    }
    if (matchIndexes[matchIndexes.length - 1] !== ruleItems.length - 1) {
      errors.push("MATCH 必须是最后一条规则");
    }
  }
  return usedRuleProviders;
}

function validateRuleProvidersSection(raw, p, usedRuleProviders, errors, warnings) {
  const rawCustomProviders = Array.isArray(raw.customRuleProviders) ? raw.customRuleProviders : [];
  const builtinProviderNames = Object.keys(RULE_PROVIDER_DEFS);
  const seenRuleProviderNames = new Set();
  p.customRuleProviders.forEach((prov, i) => {
    const tag = "customRuleProviders[" + i + "]";
    const rawProv = rawCustomProviders[i] && typeof rawCustomProviders[i] === "object" && !Array.isArray(rawCustomProviders[i])
      ? rawCustomProviders[i]
      : {};
    const name = String(prov.name == null ? "" : prov.name).trim();
    if (!name) {
      errors.push(tag + " name 不能为空");
    } else {
      if (!/^[A-Za-z0-9_]+$/.test(name)) {
        errors.push(tag + " name 只能包含字母 / 数字 / 下划线: " + JSON.stringify(name));
      } else if (builtinProviderNames.indexOf(name) >= 0) {
        errors.push(tag + " name 与内置规则集重名: " + JSON.stringify(name));
      } else if (/^imp_/.test(name)) {
        errors.push(tag + " name 不能以 imp_ 开头（导入规则集保留前缀）: " + JSON.stringify(name));
      } else if (seenRuleProviderNames.has(name)) {
        errors.push(tag + " name 重复: " + JSON.stringify(name));
      }
      seenRuleProviderNames.add(name);
    }
    if (RULE_SET_BEHAVIORS.indexOf(prov.behavior) < 0) {
      errors.push(tag + " behavior 只能是 domain / ipcidr / classical: " + JSON.stringify(prov.behavior));
    }
    if (RULE_SET_FORMATS.indexOf(prov.format) < 0) {
      errors.push(tag + " format 只能是 mrs / yaml / text: " + JSON.stringify(prov.format));
    }
    if (!/^https?:\/\/\S+$/i.test(prov.url)) {
      errors.push(tag + " url 必须是 http(s) 地址: " + JSON.stringify(prov.url));
    }
    const interval = Number(prov.interval);
    if (!Number.isFinite(interval) || !Number.isInteger(interval) || interval <= 0) {
      errors.push(tag + " interval 必须是正整数（秒）: " + JSON.stringify(rawProv.interval));
    }
  });
  for (const prov of p.customRuleProviders) {
    const name = String(prov.name == null ? "" : prov.name).trim();
    if (name && !usedRuleProviders.has(name)) {
      warnings.push("customRuleProviders 中的 " + JSON.stringify(name) + " 未被任何 RULE-SET 规则引用");
    }
  }

  // ruleSource（P2）：规则集下载源
  if (raw.ruleSource !== undefined && raw.ruleSource !== null) {
    if (typeof raw.ruleSource !== "object" || Array.isArray(raw.ruleSource)) {
      errors.push("ruleSource 必须是对象");
    } else {
      const base = hasOwn(raw.ruleSource, "base") ? raw.ruleSource.base : undefined;
      if (base !== undefined && RULE_SOURCE_IDS.indexOf(String(base)) < 0) {
        errors.push("ruleSource.base 只能是 fastly / jsdelivr / github / custom: " + JSON.stringify(base));
      }
      if (String(base) === "custom") {
        const custom = raw.ruleSource.custom == null ? "" : String(raw.ruleSource.custom).trim();
        if (custom === "") {
          errors.push("ruleSource.base 为 custom 时 ruleSource.custom 不能为空");
        } else if (!/^https?:\/\/\S+$/i.test(custom) || custom.charAt(custom.length - 1) !== "/") {
          errors.push("ruleSource.custom 必须是 http(s) 地址且以 / 结尾: " + JSON.stringify(custom));
        }
      }
      if (hasOwn(raw.ruleSource, "custom") && typeof raw.ruleSource.custom !== "string") {
        errors.push("ruleSource.custom 必须是字符串");
      } else if (String(base) !== "custom" && String(raw.ruleSource.custom == null ? "" : raw.ruleSource.custom).trim() !== "") {
        warnings.push("ruleSource.base 不是 custom 时 custom 前缀不生效");
      }
    }
  }
}

function detectGroupReferenceCycles(groupEdges, errors) {
  const visitState = new Map(); // 0/undefined=未访问, 1=访问中, 2=已完成
  const pathStack = [];
  function dfsCycle(node) {
    visitState.set(node, 1);
    pathStack.push(node);
    const nextList = groupEdges.get(node) || [];
    for (const next of nextList) {
      const st = visitState.get(next);
      if (st === 1) {
        const start = pathStack.indexOf(next);
        const cycle = pathStack.slice(start).concat([next]).join(" → ");
        errors.push("customGroups 存在代理组循环引用: " + cycle);
      } else if (!st && groupEdges.has(next)) {
        dfsCycle(next);
      }
    }
    pathStack.pop();
    visitState.set(node, 2);
  }
  for (const node of groupEdges.keys()) {
    if (!visitState.get(node)) dfsCycle(node);
  }
}

function validateCustomGroupsSection(raw, p, errors, warnings) {
  const rawCustomGroups = Array.isArray(raw.customGroups) ? raw.customGroups : [];
  const builtinNames = new Set([ENTRY_GROUP_LABEL, OTHER_GROUP_LABEL, INFO_GROUP_LABEL]);
  for (const code of REGION_ORDER) builtinNames.add(REGIONS[code].label);
  const availableGroupRefs = new Set([ENTRY_GROUP_LABEL]);
  const selectedCodesForRef = selectedRegionCodes(p);
  for (const code of selectedCodesForRef) availableGroupRefs.add(REGIONS[code].label);
  if (selectedCodesForRef.length > 0) availableGroupRefs.add(OTHER_GROUP_LABEL);
  for (const item of customGroupsOf(p)) availableGroupRefs.add(item.name);
  const availableProviderIds = new Set(p.providers.map((prov) => prov.id).filter(Boolean));
  if (p.customNodes.length > 0) availableProviderIds.add("p_custom");

  const seenCustomNames = new Set();
  const groupEdges = new Map();
  const entryEdges = [];
  for (const code of selectedCodesForRef) entryEdges.push(REGIONS[code].label);
  if (selectedCodesForRef.length > 0) entryEdges.push(OTHER_GROUP_LABEL);

  p.customGroups.forEach((group, i) => {
    const tag = "customGroups[" + i + "]";
    const rawGroup = rawCustomGroups[i] && typeof rawCustomGroups[i] === "object" && !Array.isArray(rawCustomGroups[i])
      ? rawCustomGroups[i]
      : {};
    const name = String(group.name == null ? "" : group.name).trim();

    if (!name) {
      errors.push(tag + " name 不能为空");
    } else {
      if (name.indexOf(",") >= 0) errors.push(tag + " name 不得包含逗号: " + JSON.stringify(name));
      if (/[\r\n]/.test(name)) errors.push(tag + " name 不得包含换行: " + JSON.stringify(name));
      if (ILLEGAL_GROUP_NAMES.indexOf(name) >= 0) {
        errors.push(tag + " name 不得为 " + name + "（mihomo 保留名）");
      } else if (builtinNames.has(name)) {
        errors.push(tag + " name 与内建组重名: " + JSON.stringify(name));
      } else if (seenCustomNames.has(name)) {
        errors.push(tag + " name 重复: " + JSON.stringify(name));
      }
      seenCustomNames.add(name);
    }

    if (CUSTOM_GROUP_TYPES.indexOf(group.type) < 0) {
      errors.push(tag + " type 只能是 " + CUSTOM_GROUP_TYPES.join(" / ") + ": " + JSON.stringify(group.type));
    }
    if (group.type === "load-balance") {
      const strat = group.strategy == null ? CUSTOM_GROUP_LB_STRATEGY_DEFAULT : String(group.strategy).trim();
      if (CUSTOM_GROUP_LB_STRATEGIES.indexOf(strat) < 0) {
        errors.push(tag + " strategy 只能是 " + CUSTOM_GROUP_LB_STRATEGIES.join(" / ") + ": " + JSON.stringify(strat));
      }
    }

    const validProxies = [];
    const referencedGroups = [];
    if (hasOwn(rawGroup, "proxies") && rawGroup.proxies !== undefined && rawGroup.proxies !== null && !Array.isArray(rawGroup.proxies)) {
      errors.push(tag + " proxies 必须是数组");
    } else if (Array.isArray(group.proxies)) {
      const seenProxies = new Set();
      for (const px of group.proxies) {
        const isBuiltin = CUSTOM_GROUP_BUILTIN_PROXIES.indexOf(px) >= 0;
        const isSelf = name && px === name;
        const isInfo = px === INFO_GROUP_LABEL;
        const isGroupRef = !isBuiltin && !isSelf && !isInfo && availableGroupRefs.has(px);
        if (isSelf) {
          errors.push(tag + " proxies 不能引用自身: " + JSON.stringify(px));
        } else if (isInfo) {
          errors.push(tag + " proxies 不能引用机场信息组: " + JSON.stringify(px));
        } else if (!isBuiltin && !isGroupRef) {
          errors.push(tag + " proxies 仅支持内置策略（" + CUSTOM_GROUP_BUILTIN_PROXIES.join(" / ") + "）或当前已启用的代理组: " + JSON.stringify(px));
        } else if (seenProxies.has(px)) {
          warnings.push(tag + " proxies 包含重复项: " + JSON.stringify(px));
        } else {
          seenProxies.add(px);
          validProxies.push(px);
          if (isGroupRef) referencedGroups.push(px);
        }
      }
    }
    if (name) {
      if (group.includeInEntry === true) entryEdges.push(name);
      groupEdges.set(name, referencedGroups);
    }

    const validProviders = [];
    if (hasOwn(rawGroup, "providers") && rawGroup.providers !== undefined && rawGroup.providers !== null && !Array.isArray(rawGroup.providers)) {
      errors.push(tag + " providers 必须是数组");
    } else if (Array.isArray(group.providers)) {
      const seenProvs = new Set();
      for (const pid of group.providers) {
        if (!availableProviderIds.has(pid)) {
          errors.push(tag + " providers 引用的机场不存在: " + JSON.stringify(pid));
        } else if (seenProvs.has(pid)) {
          warnings.push(tag + " providers 包含重复项: " + JSON.stringify(pid));
        } else {
          seenProvs.add(pid);
          validProviders.push(pid);
        }
      }
    }

    const filter = String(group.filter == null ? "" : group.filter);
    const hasFilter = filter.trim() !== "";
    if (!hasFilter && validProxies.length === 0 && validProviders.length === 0) {
      errors.push(tag + " filter 不能为空（除非已选择内置策略/引用分组或指定机场来源）");
    } else if (hasFilter) {
      try {
        compileFilter(filter);
      } catch (err) {
        errors.push(tag + " filter 正则非法: " + (err && err.message ? err.message : String(err)));
      }
      if (filter.length < 8) warnings.push(tag + " filter 正则过短（< 8 字符），可能误匹配");
    }

    const exclude = String(group.excludeFilter == null ? "" : group.excludeFilter).trim();
    if (exclude !== "") {
      try {
        compileFilter(exclude);
      } catch (err) {
        errors.push(tag + " excludeFilter 正则非法: " + (err && err.message ? err.message : String(err)));
      }
      if (!hasFilter && validProviders.length === 0) {
        warnings.push(tag + " 未设置包含正则或机场来源，排除正则不生效");
      }
    }

    const isAutoType = group.type === "url-test" || group.type === "fallback" || group.type === "load-balance";
    if (isAutoType && validProxies.length > 0) {
      if (validProxies.some((px) => px === "REJECT" || px === "REJECT-DROP" || px === "PASS")) {
        warnings.push(tag + " " + group.type + " 类型包含不可测速的内置策略（REJECT / REJECT-DROP / PASS），建议改为 select");
      } else if (!hasFilter && validProviders.length === 0 && validProxies.every((px) => CUSTOM_GROUP_BUILTIN_PROXIES.indexOf(px) >= 0)) {
        warnings.push(tag + " " + group.type + " 仅含内置策略且未设置包含正则，建议改为 select");
      }
    }

    const url = String(group.url == null ? "" : group.url);
    if (!/^https?:\/\/\S+$/i.test(url)) {
      errors.push(tag + " url 必须是 http(s) 地址: " + JSON.stringify(url));
    }

    const interval = Number(group.interval);
    if (!Number.isFinite(interval) || interval <= 0) {
      errors.push(tag + " interval 必须大于 0: " + JSON.stringify(group.interval));
    }

    const tolerance = Number(group.tolerance);
    if (!Number.isFinite(tolerance) || tolerance < 0) {
      errors.push(tag + " tolerance 不能为负: " + JSON.stringify(group.tolerance));
    }

    if (hasOwn(rawGroup, "includeInEntry") && typeof rawGroup.includeInEntry !== "boolean") {
      warnings.push(tag + " includeInEntry 不是布尔值，已按 false 处理");
    }
  });

  groupEdges.set(ENTRY_GROUP_LABEL, entryEdges);
  detectGroupReferenceCycles(groupEdges, errors);
}

export function validateProject(project) {
  const errors = [];
  const warnings = [];
  const raw = project && typeof project === "object" && !Array.isArray(project) ? project : {};
  const p = normalizeProject(project);

  validateRegionsSection(raw, p, errors, warnings);
  validateFullConfigSection(raw, errors, warnings);
  validateProvidersSection(raw, p, errors, warnings);
  validateCarrierProviderSection(raw, p, errors);
  validateCustomNodesSection(p, errors, warnings);
  const usedRuleProviders = validateRulesSection(raw, p, errors, warnings);
  validateRuleProvidersSection(raw, p, usedRuleProviders, errors, warnings);
  validateCustomGroupsSection(raw, p, errors, warnings);

  return { errors: dedupe(errors), warnings: dedupe(warnings) };
}
