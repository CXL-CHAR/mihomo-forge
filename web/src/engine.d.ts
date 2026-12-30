declare module "@engine" {
  export const VERSION: string;
  export const REGION_ORDER: string[];
  export const DEFAULT_REGIONS: string[];
  export const REGIONS: Record<string, { label: string; regex: string }>;
  export const OTHER_GROUP_LABEL: string;
  export const ENTRY_GROUP_LABEL: string;
  export const INFO_GROUP_LABEL: string;
  export const DEFAULT_EXCLUDE_FILTER: string;
  export const INFO_FILTER: string;
  export const DEFAULT_UA: string;
  export const DEFAULT_INTERVAL: number;
  export const TEST_URL: string;

  export const CUSTOM_GROUP_TYPES: readonly ["select", "url-test", "fallback", "load-balance"];
  export const CUSTOM_GROUP_BUILTIN_PROXIES: readonly ["DIRECT", "REJECT", "REJECT-DROP", "PASS"];
  export const CUSTOM_GROUP_LB_STRATEGIES: readonly ["consistent-hashing", "round-robin"];
  export const CUSTOM_GROUP_LB_STRATEGY_DEFAULT: string;
  export const CUSTOM_GROUP_INTERVAL: number;
  export const CUSTOM_GROUP_TOLERANCE: number;

  export const FULL_CONFIG_BASES: readonly ["verge", "mihomo"];
  export const FULL_CONFIG_ENHANCED_MODES: readonly ["fake-ip", "redir-host"];
  export const DEFAULT_FULL_CONFIG_PORT: number;
  export const DEFAULT_DNS_CN: string[];
  export const DEFAULT_DNS_FOREIGN: string[];
  export const DEFAULT_BOOTSTRAP_DNS: string[];
  export const DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER: string[];
  export const DEFAULT_FAKE_IP_FILTER: string[];
  export const DEFAULT_SNIFFER_LINES: string[];
  export const DEFAULT_FULL_CONFIG: { base: "verge" | "mihomo"; tun: boolean };

  export const NIKKI_PROFILE_MODES: readonly ["standalone", "mixin"];
  export const NIKKI_PROXY_MODES: readonly ["tproxy", "redirect-tun"];
  export const NIKKI_MEMBER_GROUP_PRESETS: readonly ["simple", "regions"];
  export const NIKKI_MEMBER_RULE_PRESETS: readonly ["cn-direct", "global", "gfw", "direct"];
  export const NIKKI_FALLBACK_ACTIONS: readonly ["DIRECT", "REJECT"];
  export const DEFAULT_NIKKI_DNS_PORT: number;
  export const DEFAULT_NIKKI_PROFILE_FILE: string;
  export interface NikkiDevice {
    name: string;
    ip: string;
    mac: string;
    staticDhcp: boolean;
  }
  export interface NikkiMember {
    id: string;
    name: string;
    role: "owner" | "member";
    enabled: boolean;
    devices: NikkiDevice[];
    providers: string[];
    groupPreset: "owner-full" | "simple" | "regions";
    rulePreset: "owner-full" | "cn-direct" | "global" | "gfw" | "direct";
    includeDirectToggle: boolean;
    sourceProfileId?: string;
    sourceProfileName?: string;
    importMode?: "full" | "providers-only";
    importedProject?: Record<string, unknown> | null;
  }
  export interface NikkiConfig {
    enabled: boolean;
    profileMode: "standalone" | "mixin";
    proxyMode: "tproxy" | "redirect-tun";
    dnsListenPort: number;
    ipv6: boolean;
    routerProxy: boolean;
    disableFlowOffload: boolean;
    lowMemory: boolean;
    fallbackAction: "DIRECT" | "REJECT";
    profileFileName: string;
    members: NikkiMember[];
  }
  export const DEFAULT_NIKKI_CONFIG: NikkiConfig;

  export const BUILTIN_RULE_PROVIDER_IDS: string[];
  export const RULE_PROVIDER_DEFS: Record<string, {
    type: string;
    behavior: string;
    format: string;
    file: string;
    interval: number;
    path: string;
  }>;
  export const RULE_SET_BEHAVIORS: readonly ["domain", "ipcidr", "classical"];
  export const RULE_SET_FORMATS: readonly ["mrs", "yaml", "text"];
  export const RULE_PROVIDER_INTERVAL: number;

  export const BASE_RULES: string[];
  export const MATCH_RULE: string;
  export const RULE_SOURCES: readonly ["default", "custom", "imported"];
  export const RULE_TYPES: Array<{
    type: string;
    label: string;
    needsContent: boolean;
    noResolve: boolean;
    placeholder: string;
  }>;
  export const NO_RESOLVE_TYPES: string[];
  export const RULE_TEMPLATES: Array<{
    id: string;
    label: string;
    items: Array<{ type: string; content: string; defaultTarget: string }>;
  }>;
  export const ALIAS_TARGETS: Array<{ test: RegExp; target: string }>;
  export const IMPORT_GROUP_CATEGORIES: Array<{
    id: string;
    label: string;
    parent?: string;
    nameTest: RegExp;
    contentTest?: RegExp;
  }>;
  export const CUSTOM_PROTOCOL_REQUIRED: Record<string, string[]>;
  export const COMMUNITY_RULE_PROVIDER_PRESETS: Array<{
    name: string;
    label: string;
    behavior: "domain" | "ipcidr" | "classical";
    format: "mrs" | "yaml" | "text";
    url: string;
    interval: number;
  }>;

  export type RuleMirrorPresetId = "fastly" | "jsdelivr" | "github" | "ghproxy" | "custom";
  export interface RuleMirrorPreset {
    id: RuleMirrorPresetId;
    label: string;
    desc: string;
  }
  export const RULE_SOURCE_BASES: Record<"fastly" | "jsdelivr" | "github", string>;
  export const RULE_SOURCE_IDS: readonly ["fastly", "jsdelivr", "github", "custom"];
  export const DEFAULT_RULE_SOURCE: { base: "fastly" | "jsdelivr" | "github" | "custom"; custom: string };
  export const DEFAULT_GHPROXY_PREFIX: string;
  export const RULE_MIRROR_PRESETS: RuleMirrorPreset[];

  export interface ImportedRuleProviderBlock {
    name: string;
    behavior: string;
    format: string;
    url: string;
    interval: string;
    lines: string[];
    text: string;
  }
  export interface ImportedRuleProviderPatch {
    name?: string;
    url?: string;
    behavior?: string;
    format?: string;
    interval?: number | string | null;
  }
  export interface RewriteRuleProviderMirrorResult {
    url: string;
    changed: boolean;
    supported: boolean;
  }
  export interface RewriteImportedRuleProvidersResult {
    text: string;
    changedCount: number;
    matchedCount: number;
  }

  export function ruleSourceBaseUrl(source: unknown): string;
  export function ruleProviderUrl(source: unknown, name: string): string;
  export function ruleProviderPath(name: string, format: string): string;
  export function parseImportedRuleProviderNames(text: string): string[];
  export function parseImportedRuleProviderBlocks(text: string): ImportedRuleProviderBlock[];
  export function removeImportedRuleProvider(text: string, name: string | string[]): string;
  export function updateImportedRuleProvider(
    text: string,
    targetName: string,
    patch: ImportedRuleProviderPatch
  ): string;
  export function rewriteRuleProviderMirrorUrl(
    url: string,
    mirrorId: RuleMirrorPresetId | string,
    customPrefix?: string
  ): RewriteRuleProviderMirrorResult;
  export function rewriteImportedRuleProvidersMirror(
    text: string,
    mirrorId: RuleMirrorPresetId | string,
    customPrefix?: string
  ): RewriteImportedRuleProvidersResult;
  export function decodeLegacyUnicodeEscapes(text: string | null | undefined): string;
  export function defaultRuleItems(): Array<{ raw: string; source: "default"; modified?: boolean }>;
  export const DEFAULT_RULE_ITEMS: Array<{ raw: string; source: "default" }>;
  export function normalizeRegionOrder(order: unknown): string[];
  export function effectiveRegionOrder(projectOrOrder: unknown): string[];
  export interface MultiFilterMatcher {
    source: string;
    parts: RegExp[];
    test(value: unknown): boolean;
  }
  export function compileFilter(pattern: string): RegExp | MultiFilterMatcher;
  export function parseRuleLine(line: string): {
    raw: string;
    type: string;
    content: string;
    target: string;
    noResolve: boolean;
    match: boolean;
    segments: string[];
    error?: string;
  };
  export function splitRuleSegments(line: string): string[];
  export function extractRuleTarget(line: string): string;
  export function isIpLiteral(val: unknown): boolean;
  export function isLoopbackDnsServer(entry: unknown): boolean;
  export function extractDnsServerHost(entry: unknown): string;

  export interface ImportedTargetSuggestion {
    target: string;
    reason: "exact" | "normalized" | "custom" | "region" | "builtin" | "content" | "fallback";
    detail: string;
    confidence: "high" | "medium" | "low";
  }

  export function parseImportedRules(text: string): {
    rules: string[];
    ruleProviders: Array<{ name: string; lines: string[] }>;
    targets: string[];
    targetCounts: Record<string, number>;
    warnings: string[];
  };
  export function suggestImportedTarget(
    rawTarget: string,
    legalTargets?: string[],
    options?: { sampleRules?: string[] }
  ): ImportedTargetSuggestion;
  export function suggestImportedTargetMap(
    parsed: ReturnType<typeof parseImportedRules>,
    legalTargets?: string[]
  ): Record<string, ImportedTargetSuggestion>;
  export interface ParsedBatchRuleProvider {
    name: string;
    url: string;
    behavior: "domain" | "ipcidr" | "classical";
    format: "mrs" | "yaml" | "text";
    interval: number;
    rawTarget: string;
    sourceType: "subconverter" | "yaml" | "url";
    duplicateUrl: boolean;
    existingName: string;
    note: string;
  }

  export interface ParsedBatchInlineRule {
    raw: string;
    type: string;
    content: string;
    noResolve: boolean;
    rawTarget: string;
  }

  export function parseBatchRuleProviders(
    text: string,
    options?: {
      existingNames?: string[];
      existingUrls?: Record<string, string>;
      defaultInterval?: number;
    }
  ): {
    providers: ParsedBatchRuleProvider[];
    inlineRules: ParsedBatchInlineRule[];
    detectedFormat: "subconverter" | "yaml" | "url" | "mixed" | "empty";
    ignoredCount: number;
    warnings: string[];
  };

  export function mapImportedRules(
    parsed: ReturnType<typeof parseImportedRules>,
    mapping?: Record<string, string>,
    options?: {
      extraTargets?: string[];
      existingRuleProviders?: string[];
      keepMissingRuleSets?: boolean;
    }
  ): {
    rules: string[];
    ruleProviders: string;
    missingRuleProviders: string[];
    warnings: string[];
  };

  export function normalizeCustomRuleProviders(raw: unknown): Array<Record<string, unknown>>;
  export function normalizeBuiltinRuleProviders(raw: unknown): Record<string, boolean>;
  export function enabledBuiltinRuleProviders(raw: unknown): string[];
  export function ruleProviderNames(project: unknown): string[];
  export function defaultProject(): Record<string, unknown>;
  export function normalizeCustomGroups(raw: unknown): Array<Record<string, unknown>>;
  export function normalizeNikkiConfig(raw: unknown, project?: unknown): NikkiConfig;
  export function normalizeProject(project: unknown): Record<string, unknown>;

  export function validateProject(project: unknown): {
    errors: string[];
    warnings: string[];
  };

  export function collectRuleLines(project: unknown): string[];
  export function buildMerge(project: unknown, options?: { now?: Date }): string;
  export function buildFullConfig(project: unknown, options?: { now?: Date; base?: string; tun?: boolean }): string;
  export function buildFlattenedFullConfig(
    project: unknown,
    bundle?: {
      nodes?: Array<Record<string, unknown>>;
      extraHosts?: Record<string, string | string[]>;
      extraProxyDns?: Record<string, string | string[]>;
      proxyDnsDirectDomains?: string[];
    },
    options?: { now?: Date; base?: string; tun?: boolean; logLevel?: string }
  ): string;
  export function buildScript(project: unknown): string;
  export function buildOverrideScript(project: unknown, options?: { now?: Date }): string;
  export function buildNikkiConfig(
    project: unknown,
    options?: { now?: Date; carrierYaml?: string; logLevel?: string }
  ): string;
  export function buildFlattenedNikkiConfig(
    project: unknown,
    bundle?: {
      nodes?: Array<Record<string, unknown>>;
      extraHosts?: Record<string, string | string[]>;
      extraProxyDns?: Record<string, string | string[]>;
      proxyDnsDirectDomains?: string[];
    },
    options?: { now?: Date; logLevel?: string; topProxyDomains?: string[] }
  ): string;
  export interface NikkiFetchSource {
    namespaceId: string;
    origProviderId: string;
    memberId: string;
    memberName: string;
    isRoot: boolean;
    sourceProject: Record<string, unknown>;
    provider: Record<string, unknown>;
  }
  export function collectNikkiFetchSources(project: unknown): NikkiFetchSource[];
  export function buildNikkiMixin(project: unknown, options?: { now?: Date }): string;
  export interface NikkiDeclarativeSpec {
    profileMode: "standalone" | "mixin";
    proxyMode: "tproxy" | "redirect-tun";
    dnsListenPort: number;
    ipv6: boolean;
    routerProxy: boolean;
    disableFlowOffload: boolean;
    profileFileName: string;
    geoipMmdbUrl: string;
    hookFallbackDns: string[];
    bootstrapDns: string[];
    staticDhcpEntries: Array<{ name: string; mac: string; ip: string }>;
    memberWhitelists: Array<{ id: string; name: string; ips: string[] }>;
  }
  export function buildNikkiDeclarativeSpec(project: unknown): NikkiDeclarativeSpec;
  export function buildNikkiDeployScript(project: unknown, options?: { now?: Date }): string;
  export function verifyNikkiConfig(yamlText: string, project: unknown): boolean;

  export interface PulledNikkiUciState {
    enabled?: boolean;
    profile?: string;
    tcpMode?: string;
    udpMode?: string;
    ipv4Proxy?: boolean;
    ipv6Proxy?: boolean;
    ipv4DnsHijack?: boolean;
    ipv6DnsHijack?: boolean;
    routerProxy?: boolean;
    dnsListen?: string;
    mixinFileContent?: boolean;
    geodataLoader?: string;
    flowOffloading?: boolean;
    flowOffloadingHw?: boolean;
    lanWhitelistIps?: string[];
    lanWhitelistMacs?: string[];
  }

  export interface PulledDhcpHost {
    name: string;
    ip: string;
    mac: string;
  }

  export interface ParsePulledNikkiInput {
    profileYaml?: string;
    mixinYaml?: string;
    profileFileName?: string;
    uciState?: PulledNikkiUciState;
    dhcpHosts?: PulledDhcpHost[];
  }

  export interface ParsedPulledNikkiState {
    ok: boolean;
    hasForgeMeta: boolean;
    nikki: NikkiConfig;
    ownerProjectPatch: {
      providers: Array<Record<string, unknown>>;
      carrierProvider: string;
      customNodes: Array<Record<string, unknown>>;
      customRuleProviders: Array<Record<string, unknown>>;
      builtinRuleProviders: Record<string, boolean>;
      ruleItems: Array<{
        raw: string;
        source: "default" | "custom" | "imported";
        modified?: boolean;
        disabled?: boolean;
      }>;
      regions?: string[];
      customGroups?: Array<Record<string, unknown>>;
    };
    carrierYaml: string;
    summary: {
      memberCount: number;
      deviceCount: number;
      providerCount: number;
      inlineProxyCount: number;
      hostsCount: number;
      ruleProviderCount: number;
      ruleCount: number;
      warnings: string[];
    };
  }

  export function parsePulledNikkiState(input: ParsePulledNikkiInput): ParsedPulledNikkiState;
  export function buildArtifacts(
    project: unknown,
    options?: { now?: Date; carrierYaml?: string }
  ): {
    merge: string;
    script: string;
    override: string;
    nikki?: string;
    nikkiDeploy?: string;
    meta: {
      providers: number;
      regions: number;
      groups: string[];
      rules: number;
      carrierProvider: string;
      bytes: number;
    };
  };

  export function parseClashYamlNodes(text: string): {
    nodes: Array<Record<string, unknown>>;
    errors: string[];
    warnings: string[];
  };
  export function parseNodeImportText(text: string): {
    nodes: Array<Record<string, unknown>>;
    errors: string[];
    warnings: string[];
  };
  export function parseShareLinks(text: string): {
    nodes: Array<Record<string, unknown>>;
    errors: string[];
    warnings: string[];
  };
  export function extractNodeNamesFromText(text: string): string[];
  export function inspectSubscriptionPayload(text: string): {
    nodes: Array<{ name: string; type: string }>;
    nodeCount: number;
    hosts: Record<string, string | string[]>;
    hostsCount: number;
    hasLoopbackProxyDns: boolean;
    hasCustomHosts: boolean;
    protocolCounts: Record<string, number>;
    proxyDnsPolicy: Record<string, string[]>;
    proxyDnsCount: number;
    hasCustomProxyDns: boolean;
    proxyDnsDirectDomains: string[];
  };
  export function simulateNodeClassification(
    project: unknown,
    input: string | Array<{ name: string; providerId?: string } | string>
  ): {
    totalNodes: number;
    groups: Array<{
      kind: "region" | "other" | "custom" | "info";
      code?: string;
      name: string;
      type?: string;
      proxies?: string[];
      providers?: string[];
      nodes: string[];
    }>;
  };
}
