// ============================================================
// Mihomo Forge — 路由器专版精简引擎入口（ESM barrel）
// 仅导出路由器编排与 Nikki 编译所需符号；剔除 PC 客户端渲染与 Shell 部署脚本生成，
// 供 Vite/Rollup Tree-Shaking 极致裁切包体积。
// ============================================================

export {
  VERSION,
  REGION_ORDER,
  DEFAULT_REGIONS,
  REGIONS,
  OTHER_GROUP_LABEL,
  ENTRY_GROUP_LABEL,
  INFO_GROUP_LABEL,
  DEFAULT_EXCLUDE_FILTER,
  INFO_FILTER,
  DEFAULT_UA,
  DEFAULT_INTERVAL,
  TEST_URL,
  CUSTOM_GROUP_TYPES,
  CUSTOM_GROUP_BUILTIN_PROXIES,
  CUSTOM_GROUP_LB_STRATEGIES,
  CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
  CUSTOM_GROUP_INTERVAL,
  CUSTOM_GROUP_TOLERANCE,
  FULL_CONFIG_BASES,
  FULL_CONFIG_ENHANCED_MODES,
  DEFAULT_FULL_CONFIG_PORT,
  DEFAULT_DNS_CN,
  DEFAULT_DNS_FOREIGN,
  DEFAULT_BOOTSTRAP_DNS,
  DEFAULT_FULL_CONFIG,
  RULE_SOURCE_BASES,
  RULE_SOURCE_IDS,
  DEFAULT_RULE_SOURCE,
  DEFAULT_GHPROXY_PREFIX,
  RULE_MIRROR_PRESETS,
  RULE_PROVIDER_DEFS,
  BUILTIN_RULE_PROVIDER_IDS,
  RULE_SET_BEHAVIORS,
  RULE_SET_FORMATS,
  RULE_PROVIDER_INTERVAL,
  BASE_RULES,
  MATCH_RULE,
  RULE_SOURCES,
  RULE_TYPES,
  NO_RESOLVE_TYPES,
  RULE_TEMPLATES,
  ALIAS_TARGETS,
  IMPORT_GROUP_CATEGORIES,
  CUSTOM_PROTOCOL_REQUIRED,
  COMMUNITY_RULE_PROVIDER_PRESETS,
  NIKKI_PROFILE_MODES,
  NIKKI_PROXY_MODES,
  NIKKI_MEMBER_GROUP_PRESETS,
  NIKKI_MEMBER_RULE_PRESETS,
  NIKKI_FALLBACK_ACTIONS,
  DEFAULT_NIKKI_DNS_PORT,
  DEFAULT_NIKKI_PROFILE_FILE,
  DEFAULT_NIKKI_CONFIG
} from "./engine/01-constants.mjs";

export {
  ruleSourceBaseUrl,
  ruleProviderUrl,
  ruleProviderPath,
  parseImportedRuleProviderNames,
  parseImportedRuleProviderBlocks,
  removeImportedRuleProvider,
  updateImportedRuleProvider,
  rewriteRuleProviderMirrorUrl,
  rewriteImportedRuleProvidersMirror,
  decodeLegacyUnicodeEscapes,
  defaultRuleItems,
  DEFAULT_RULE_ITEMS,
  normalizeRegionOrder,
  effectiveRegionOrder,
  compileFilter,
  parseRuleLine,
  splitRuleSegments,
  extractRuleTarget,
  isIpLiteral,
  isLoopbackDnsServer,
  extractDnsServerHost
} from "./engine/02-helpers.mjs";

export {
  parseImportedRules,
  suggestImportedTarget,
  suggestImportedTargetMap,
  mapImportedRules,
  parseBatchRuleProviders
} from "./engine/03-import.mjs";

export {
  normalizeCustomRuleProviders,
  normalizeBuiltinRuleProviders,
  enabledBuiltinRuleProviders,
  ruleProviderNames,
  defaultProject,
  normalizeCustomGroups,
  normalizeNikkiConfig,
  normalizeProject
} from "./engine/04-normalize.mjs";

export {
  validateProject
} from "./engine/05-validate.mjs";

export {
  collectRuleLines
} from "./engine/06-render.mjs";

export {
  parseClashYamlNodes,
  parseNodeImportText,
  parseShareLinks,
  extractNodeNamesFromText,
  inspectSubscriptionPayload,
  simulateNodeClassification
} from "./engine/07-nodes.mjs";

export {
  buildNikkiConfig,
  buildNikkiMixin,
  buildNikkiDeclarativeSpec,
  verifyNikkiConfig
} from "./engine/08-nikki.mjs";

export {
  parsePulledNikkiState
} from "./engine/09-nikki-pull.mjs";

// PC-only stubs so shared store code compiles cleanly while Rollup eliminates dead branches
export function buildFullConfig() {
  return "";
}
export function buildMerge() {
  return "";
}
export function buildScript() {
  return "";
}
export function buildOverrideScript() {
  return "";
}
export function buildNikkiDeployScript() {
  return "";
}
export function buildArtifacts() {
  return {
    merge: "",
    script: "",
    override: "",
    meta: { providers: 0, regions: 0, groups: [], rules: 0, carrierProvider: "", bytes: 0 }
  };
}
