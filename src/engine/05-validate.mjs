// ============================================================
// Mihomo Forge — 引擎模块 05：工程校验（按模块拆分，零副作用）
// ============================================================
import {
  REGION_ORDER, DEFAULT_REGIONS, REGIONS, OTHER_GROUP_LABEL, ENTRY_GROUP_LABEL, INFO_GROUP_LABEL,
  CUSTOM_GROUP_TYPES, CUSTOM_GROUP_BUILTIN_PROXIES, CUSTOM_GROUP_LB_STRATEGIES, CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
  FULL_CONFIG_ENHANCED_MODES, RULE_SOURCE_IDS, RULE_PROVIDER_DEFS, BUILTIN_RULE_PROVIDER_IDS,
  RULE_SET_BEHAVIORS, RULE_SET_FORMATS, MATCH_RULE, RULE_SOURCES, RULE_TYPE_MAP,
  NO_RESOLVE_TYPES, ILLEGAL_GROUP_NAMES, CUSTOM_PROTOCOL_REQUIRED,
  NIKKI_PROFILE_MODES, NIKKI_PROXY_MODES, NIKKI_MEMBER_GROUP_PRESETS,
  NIKKI_MEMBER_RULE_PRESETS, NIKKI_FALLBACK_ACTIONS
} from "./01-constants.mjs";
import {
  dedupe, hasOwn, selectedRegionCodes, customGroupsOf, groupNameList, compileFilter, parseRuleLine,
  rewriteNestedRuleSets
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
    } else if (/[\r\n]/.test(String(prov.prefix))) {
      errors.push(tag + " prefix 不得包含换行: " + JSON.stringify(prov.prefix));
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
  const seenNodeNames = new Set();
  p.customNodes.forEach((node, i) => {
    const tag = "customNodes[" + i + "]";
    const missing = [];
    const selfName = node.name == null ? "" : String(node.name).trim();
    if (selfName === "") missing.push("name");
    else if (seenNodeNames.has(selfName)) errors.push(tag + " name 重复: " + JSON.stringify(selfName));
    else seenNodeNames.add(selfName);
    if (node.type == null || String(node.type).trim() === "") missing.push("type");
    if (node.server == null || String(node.server).trim() === "") missing.push("server");
    if (node.port == null || String(node.port).trim() === "") {
      missing.push("port");
    } else {
      const portNum = Number(node.port);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        errors.push(tag + " port 非法: " + JSON.stringify(node.port));
      }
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

    // advanced 逃生口：必须是普通对象，且不得覆盖保留键
    const advObj = hasOwn(node, "advanced") && node.advanced && typeof node.advanced === "object" && !Array.isArray(node.advanced)
      ? node.advanced
      : null;

    // dialer-proxy（v0.14：链式代理前置组/节点校验，同步检查 advanced["dialer-proxy"]）
    const effectiveDialer = advObj && hasOwn(advObj, "dialer-proxy")
      ? advObj["dialer-proxy"]
      : node["dialer-proxy"];
    const dialerRaw = effectiveDialer != null ? String(effectiveDialer).trim() : "";
    if (dialerRaw !== "") {
      if (selfName && dialerRaw === selfName) {
        errors.push(tag + " dialer-proxy 不能指向节点自身: " + JSON.stringify(dialerRaw));
      } else if (dialerRaw === INFO_GROUP_LABEL) {
        errors.push(tag + " dialer-proxy 不能指向机场信息组");
      } else if (!validDialerTargets.has(dialerRaw)) {
        errors.push(tag + " dialer-proxy 指向的前置代理组/节点不存在: " + JSON.stringify(dialerRaw));
      }
    }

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
  const ruleTargetSet = new Set(groupNameList(p).concat(["DIRECT", "REJECT", "REJECT-DROP", "PASS"]));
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
      errors.push(tag + " 目标不存在: " + JSON.stringify(parsed.target) + "（可用组：入口组 / 地区组 / 其他地区 / 自定义分组 / DIRECT / REJECT / REJECT-DROP / PASS）");
    }
    if (parsed.noResolve && !noResolveSet.has(parsed.type)) {
      errors.push(tag + " " + parsed.type + " 不支持 no-resolve");
    }
    const checkRuleSetRef = (rawRef) => {
      const ref = String(rawRef == null ? "" : rawRef).trim();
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
    };
    if (parsed.type === "RULE-SET") {
      checkRuleSetRef(parsed.content);
    } else if (parsed.type === "AND" || parsed.type === "OR" || parsed.type === "NOT") {
      rewriteNestedRuleSets(parsed.content, (ref) => {
        checkRuleSetRef(ref);
        return ref;
      });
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

function parseIpv4Cidr(input) {
  const s = String(input == null ? "" : input).trim();
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  const prefix = m[5] === undefined ? 32 : Number(m[5]);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const ipInt = (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
  const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
  const start = (ipInt & mask) >>> 0;
  const hostMask = (~mask) >>> 0;
  const end = (start | hostMask) >>> 0;
  return { ip: octets.join("."), prefix, start, end };
}

function validateNikkiSection(raw, p, errors, warnings) {
  if (raw.nikki === undefined || raw.nikki === null) return;
  if (typeof raw.nikki !== "object" || Array.isArray(raw.nikki)) {
    errors.push("nikki 必须是对象");
    return;
  }
  const rawNikki = raw.nikki;
  if (hasOwn(rawNikki, "enabled") && rawNikki.enabled !== undefined && typeof rawNikki.enabled !== "boolean") {
    errors.push("nikki.enabled 必须是布尔值: " + JSON.stringify(rawNikki.enabled));
  }
  if (!p.nikki || p.nikki.enabled !== true) return;

  if (hasOwn(rawNikki, "profileMode") && rawNikki.profileMode !== undefined && NIKKI_PROFILE_MODES.indexOf(rawNikki.profileMode) < 0) {
    errors.push("nikki.profileMode 只能是 " + NIKKI_PROFILE_MODES.join(" / ") + ": " + JSON.stringify(rawNikki.profileMode));
  }
  if (hasOwn(rawNikki, "proxyMode") && rawNikki.proxyMode !== undefined && NIKKI_PROXY_MODES.indexOf(rawNikki.proxyMode) < 0) {
    errors.push("nikki.proxyMode 只能是 " + NIKKI_PROXY_MODES.join(" / ") + ": " + JSON.stringify(rawNikki.proxyMode));
  }
  if (hasOwn(rawNikki, "fallbackAction") && rawNikki.fallbackAction !== undefined && NIKKI_FALLBACK_ACTIONS.indexOf(rawNikki.fallbackAction) < 0) {
    errors.push("nikki.fallbackAction 只能是 " + NIKKI_FALLBACK_ACTIONS.join(" / ") + ": " + JSON.stringify(rawNikki.fallbackAction));
  }
  if (hasOwn(rawNikki, "dnsListenPort") && rawNikki.dnsListenPort !== undefined && rawNikki.dnsListenPort !== null && rawNikki.dnsListenPort !== "") {
    const port = Number(rawNikki.dnsListenPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push("nikki.dnsListenPort 必须是 1..65535 整数: " + JSON.stringify(rawNikki.dnsListenPort));
    }
  }
  if (hasOwn(rawNikki, "profileFileName") && rawNikki.profileFileName !== undefined && rawNikki.profileFileName !== null) {
    if (typeof rawNikki.profileFileName !== "string") {
      errors.push("nikki.profileFileName 必须是字符串");
    } else {
      const fn = rawNikki.profileFileName.trim();
      if (fn !== "" && (fn === "." || /[\\/\r\n\0]/.test(fn) || fn.indexOf("..") >= 0)) {
        errors.push("nikki.profileFileName 不能包含路径分隔符或控制字符: " + JSON.stringify(fn));
      }
    }
  }
  if (p.nikki.ipv6 === true) {
    warnings.push("nikki.ipv6 已开启：多人分流依赖 IPv4 SRC-IP-CIDR，IPv6 双栈流量可能绕过成员子规则");
  }

  if (hasOwn(rawNikki, "members") && rawNikki.members !== undefined && !Array.isArray(rawNikki.members)) {
    errors.push("nikki.members 必须是数组");
  } else if (Array.isArray(rawNikki.members)) {
    rawNikki.members.forEach((rm, idx) => {
      const rTag = "nikki.members[" + idx + "]";
      if (!rm || typeof rm !== "object" || Array.isArray(rm)) {
        errors.push(rTag + " 必须是对象");
        return;
      }
      if (hasOwn(rm, "role") && rm.role !== undefined && rm.role !== "owner" && rm.role !== "member") {
        errors.push(rTag + ' role 只能是 "owner" 或 "member": ' + JSON.stringify(rm.role));
      }
      if (rm.role !== "owner") {
        if (hasOwn(rm, "groupPreset") && rm.groupPreset !== undefined && NIKKI_MEMBER_GROUP_PRESETS.indexOf(rm.groupPreset) < 0) {
          errors.push(rTag + " groupPreset 只能是 " + NIKKI_MEMBER_GROUP_PRESETS.join(" / ") + ": " + JSON.stringify(rm.groupPreset));
        }
        if (hasOwn(rm, "rulePreset") && rm.rulePreset !== undefined && NIKKI_MEMBER_RULE_PRESETS.indexOf(rm.rulePreset) < 0) {
          errors.push(rTag + " rulePreset 只能是 " + NIKKI_MEMBER_RULE_PRESETS.join(" / ") + ": " + JSON.stringify(rm.rulePreset));
        }
      }
      if (hasOwn(rm, "devices") && rm.devices !== undefined && !Array.isArray(rm.devices)) {
        errors.push(rTag + " devices 必须是数组");
      }
      if (hasOwn(rm, "providers") && rm.providers !== undefined && !Array.isArray(rm.providers)) {
        errors.push(rTag + " providers 必须是数组");
      }
      if (hasOwn(rm, "importMode") && rm.importMode !== undefined && rm.importMode !== null && rm.importMode !== "") {
        if (rm.importMode !== "full" && rm.importMode !== "providers-only") {
          errors.push(rTag + ' importMode 只能是 "full" 或 "providers-only": ' + JSON.stringify(rm.importMode));
        }
      }
      if (hasOwn(rm, "importedProject") && rm.importedProject !== undefined && rm.importedProject !== null) {
        if (typeof rm.importedProject !== "object" || Array.isArray(rm.importedProject)) {
          errors.push(rTag + " importedProject 必须是工程对象");
        }
      }
    });
  }

  const rawMembersArr = Array.isArray(rawNikki.members)
    ? rawNikki.members.filter((rm) => rm && typeof rm === "object" && !Array.isArray(rm))
    : [];
  const rawHadOwner = rawMembersArr.some((rm) => rm.role === "owner");
  const rawMemberOffset = rawHadOwner ? 0 : 1;

  const availableProviderIds = new Set(p.providers.map((prov) => prov.id).filter(Boolean));
  if (p.customNodes.length > 0) availableProviderIds.add("p_custom");

  const seenMemberIds = new Set();
  const cidrEntries = [];
  const rootCarrierHolders = [];
  const allCarrierHolders = [];
  let ownerCount = 0;

  p.nikki.members.forEach((member, i) => {
    const tag = "nikki.members[" + i + "]";
    const memberLabel = member.name || member.id || ("#" + (i + 1));
    const rawMember = i >= rawMemberOffset ? rawMembersArr[i - rawMemberOffset] : null;
    if (member.role === "owner") ownerCount += 1;

    if (!member.id || !/^[a-zA-Z0-9_-]+$/.test(member.id)) {
      errors.push(tag + " id 非法（仅允许字母 / 数字 / _ / -）: " + JSON.stringify(member.id));
    } else if (seenMemberIds.has(member.id)) {
      errors.push(tag + " id 重复: " + JSON.stringify(member.id));
    } else {
      seenMemberIds.add(member.id);
    }

    if (member.name && member.name.indexOf(",") >= 0) {
      errors.push(tag + " name 不得包含逗号: " + JSON.stringify(member.name));
    }
    if (member.name && /[\r\n]/.test(member.name)) {
      errors.push(tag + " name 不得包含换行: " + JSON.stringify(member.name));
    }

    member.devices.forEach((dev, j) => {
      const dTag = tag + ".devices[" + j + "]";
      const parsed = parseIpv4Cidr(dev.ip);
      if (!parsed) {
        errors.push(dTag + " ip 格式非法（需为合法 IPv4 或 IPv4/CIDR）: " + JSON.stringify(dev.ip));
      } else {
        for (const prev of cidrEntries) {
          if (parsed.start <= prev.end && prev.start <= parsed.end) {
            if (prev.memberIndex === i) {
              errors.push(dTag + " IP/CIDR (" + dev.ip + ") 与同一成员下的 " + prev.rawIp + " 重复或重叠");
            } else {
              errors.push(dTag + " IP/CIDR (" + dev.ip + ") 与成员 " + JSON.stringify(prev.memberLabel) + " 的 " + prev.rawIp + " 重复或重叠");
            }
          }
        }
        cidrEntries.push({
          start: parsed.start,
          end: parsed.end,
          rawIp: dev.ip,
          memberIndex: i,
          memberLabel
        });
      }

      if (dev.mac !== "" && !/^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/.test(dev.mac)) {
        errors.push(dTag + " MAC 地址格式非法: " + JSON.stringify(dev.mac));
      }
      if (dev.staticDhcp === true && dev.mac === "") {
        warnings.push(dTag + " 启用了静态 DHCP 但未填写 MAC 地址，部署脚本将跳过该设备静态租约");
      }
      if (dev.staticDhcp === true && parsed && parsed.prefix < 32) {
        warnings.push(dTag + " 启用了静态 DHCP 但 IP 为网段 CIDR (" + dev.ip + ")，仅单主机 IPv4 可写静态租约");
      }
    });

    const hasImported = Boolean(member.importedProject && typeof member.importedProject === "object" && !Array.isArray(member.importedProject));
    let effectiveProviderCount = 0;

    if (hasImported) {
      const subSource = (rawMember && rawMember.importedProject && typeof rawMember.importedProject === "object" && !Array.isArray(rawMember.importedProject))
        ? Object.assign({}, rawMember.importedProject)
        : Object.assign({}, member.importedProject);
      delete subSource.nikki;
      const subReport = validateProject(subSource);
      for (const subErr of subReport.errors) {
        errors.push(tag + "（" + memberLabel + "）导入方案校验失败: " + subErr);
      }
      for (const subWarn of subReport.warnings) {
        warnings.push(tag + "（" + memberLabel + "）导入方案提示: " + subWarn);
      }

      const impProj = member.importedProject;
      effectiveProviderCount = (impProj.providers || []).length + ((impProj.customNodes || []).length > 0 ? 1 : 0);

      if (impProj.carrierProvider && (impProj.providers || []).some((prov) => prov && prov.id === impProj.carrierProvider)) {
        if (member.enabled === true) {
          allCarrierHolders.push({
            member,
            memberLabel,
            carrierId: impProj.carrierProvider,
            fromImported: true
          });
        }
      }

      if (member.enabled === true && member.importMode !== "providers-only") {
        for (const prov of impProj.customRuleProviders || []) {
          const url = String(prov && prov.url ? prov.url : "").trim();
          if (/^https?:\/\/(?:www\.|raw\.)?github(?:usercontent)?\.com\//i.test(url)) {
            warnings.push(
              tag + "（" + memberLabel + "）导入方案的 customRuleProviders " + JSON.stringify(prov.name || url) +
              " 使用了直连 GitHub 链接，路由器国内首次拉取可能超时，建议改用 CDN 镜像（如 fastly.jsdelivr.net）"
            );
          }
        }
      }
    } else {
      effectiveProviderCount = member.providers.length;
      for (const pid of member.providers) {
        if (!availableProviderIds.has(pid)) {
          errors.push(tag + " providers 引用的机场不存在: " + JSON.stringify(pid));
        }
        if (p.carrierProvider && pid === p.carrierProvider) {
          rootCarrierHolders.push(member);
          if (member.enabled === true) {
            allCarrierHolders.push({
              member,
              memberLabel,
              carrierId: p.carrierProvider,
              fromImported: false
            });
          }
        }
      }
    }

    if (member.enabled === true) {
      if (member.devices.length === 0) {
        warnings.push("nikki 成员 " + JSON.stringify(memberLabel) + " 已启用但未配置任何设备 IP/CIDR");
      }
      if (effectiveProviderCount === 0 && (hasImported ? (member.importMode === "providers-only" ? member.rulePreset !== "direct" : true) : member.rulePreset !== "direct")) {
        warnings.push("nikki 成员 " + JSON.stringify(memberLabel) + " 已启用但未绑定任何机场订阅");
      }
    }
  });

  if (ownerCount > 1) {
    errors.push("nikki.members 最多只能有 1 个主用户（role: owner），当前有 " + ownerCount + " 个");
  }
  if (rootCarrierHolders.length > 1) {
    errors.push(
      "nikki.members 有 " + rootCarrierHolders.length + " 个成员同时引用主订阅 " +
      JSON.stringify(p.carrierProvider) + "（主订阅顶层 proxies 仅允许归属 1 名成员）"
    );
  } else if (rootCarrierHolders.length === 1 && rootCarrierHolders[0].role !== "owner" && p.nikki.profileMode === "mixin") {
    warnings.push("nikki.profileMode 为 mixin 时，主订阅 " + JSON.stringify(p.carrierProvider) + " 仅应归属主用户（owner）");
  }

  // 多方案各自声明 carrierProvider 时不硬报错：择优主载体，其余作为普通命名空间 proxy-provider 渲染并提醒同步 hosts/DNS
  if (allCarrierHolders.length > 1 && allCarrierHolders.some((h) => h.fromImported)) {
    const primary = allCarrierHolders.find((h) => h.member.role === "owner") || allCarrierHolders[0];
    for (const holder of allCarrierHolders) {
      if (holder === primary) continue;
      warnings.push(
        "nikki：多个成员配置了主订阅（主载体优先归属 " + JSON.stringify(primary.memberLabel) +
        "），成员 " + JSON.stringify(holder.memberLabel) + " 的主订阅 " + JSON.stringify(holder.carrierId) +
        " 将作为普通命名空间 proxy-provider 渲染；若需自定义 hosts 或专属 DNS，请同步 extraHosts / extraProxyDns"
      );
    }
  }

  for (const prov of p.customRuleProviders || []) {
    const url = String(prov && prov.url ? prov.url : "").trim();
    if (/^https?:\/\/(?:www\.|raw\.)?github(?:usercontent)?\.com\//i.test(url)) {
      warnings.push(
        "nikki：customRuleProviders 中的 " + JSON.stringify(prov.name || url) +
        " 使用了直连 GitHub 链接，路由器国内首次拉取可能超时，建议改用 CDN 镜像（如 fastly.jsdelivr.net）"
      );
    }
  }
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
  validateNikkiSection(raw, p, errors, warnings);

  return { errors: dedupe(errors), warnings: dedupe(warnings) };
}
