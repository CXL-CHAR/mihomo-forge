// ============================================================
// Mihomo Forge — 纯函数配置渲染引擎（零依赖、无 I/O）
// 模块拆分在 src/engine/01..09-*.mjs；本文件为统一对外入口（ESM barrel）
// 供前端工作台、Node CLI 与测试套件统一导入
// ============================================================

import { normalizeProject } from "./engine/04-normalize.mjs";
import { buildArtifacts as buildBaseArtifacts } from "./engine/06-render.mjs";
import { buildNikkiConfig, buildNikkiMixin, buildNikkiDeployScript } from "./engine/08-nikki.mjs";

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
  DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER,
  DEFAULT_FAKE_IP_FILTER,
  DEFAULT_SNIFFER_LINES,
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
  collectRuleLines,
  buildMerge,
  buildFullConfig,
  buildFlattenedFullConfig,
  buildScript,
  buildOverrideScript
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
  buildFlattenedNikkiConfig,
  collectNikkiFetchSources,
  buildNikkiMixin,
  buildNikkiDeclarativeSpec,
  buildNikkiDeployScript,
  verifyNikkiConfig
} from "./engine/08-nikki.mjs";

export {
  parsePulledNikkiState
} from "./engine/09-nikki-pull.mjs";

export function buildArtifacts(project, options) {
  const p = normalizeProject(project);
  const result = buildBaseArtifacts(p, options);
  if (p.nikki && p.nikki.enabled === true) {
    result.nikki = p.nikki.profileMode === "mixin"
      ? buildNikkiMixin(p, options)
      : buildNikkiConfig(p, options);
    result.nikkiDeploy = buildNikkiDeployScript(p, options);
  }
  return result;
}
