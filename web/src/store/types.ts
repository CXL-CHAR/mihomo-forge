import type {
  RouterAuthMode,
  RouterDeviceWire,
  RouterHealthWire,
  RouterPullDataWire,
  RouterPushStage,
  RouterPushStageStatus,
  RouterPushVerificationWire,
  SubscriptionUserinfo
} from "../bridge/desktop";

export type ExtraHostsMap = Record<string, string | string[]>;
export type ExtraProxyDnsMap = Record<string, string[]>;

export interface UiProvider {
  id: string;
  name: string;
  url: string;
  ua: string;
  interval: string;
  prefix: string;
  excludeFilter: string;
  extraHosts?: ExtraHostsMap;
  extraProxyDns?: ExtraProxyDnsMap;
}

export interface UiCustomNode {
  name: string;
  type: string;
  server: string;
  port: string | number;
  udp: boolean;
  "skip-cert-verify": boolean;
  "dialer-proxy": string;
  cipher?: string;
  password?: string;
  uuid?: string;
  alterId?: string | number;
  tls?: boolean;
  network?: string;
  servername?: string;
  sni?: string;
  alpn?: string;
  "client-fingerprint"?: string;
  "ws-opts"?: { path?: string; headers?: { Host?: string } };
  "grpc-opts"?: { "grpc-service-name"?: string };
  "reality-opts"?: { "public-key"?: string; "short-id"?: string };
  flow?: string;
  obfs?: string;
  "obfs-password"?: string;
  "congestion-controller"?: string;
  "udp-relay-mode"?: string;
  username?: string;
  advancedText: string;
  [key: string]: unknown;
}

export interface UiCustomGroup {
  name: string;
  type: "select" | "url-test" | "fallback" | "load-balance";
  filter: string;
  excludeFilter: string;
  includeInEntry: boolean;
  url: string;
  interval: string;
  tolerance: string;
  strategy: string;
  proxies: string[];
  providers: string[];
}

export interface UiRegionConfig {
  checked: boolean;
  regex: string;
  override: boolean;
}

export interface UiCustomRuleProvider {
  name: string;
  behavior: "domain" | "ipcidr" | "classical";
  format: "mrs" | "yaml" | "text";
  url: string;
  interval: string;
}

export interface UiRuleItem {
  uid?: string;
  raw: string;
  source: "default" | "custom" | "imported";
  modified?: boolean;
  disabled?: boolean;
}

export interface UiRuleSource {
  base: "fastly" | "jsdelivr" | "github" | "custom";
  custom: string;
}

export type NikkiProfileMode = "standalone" | "mixin";
export type NikkiProxyMode = "tproxy" | "redirect-tun";
export type NikkiMemberRole = "owner" | "member";
export type NikkiMemberGroupPreset = "owner-full" | "simple" | "regions";
export type NikkiMemberRulePreset = "owner-full" | "cn-direct" | "global" | "gfw" | "direct";
export type NikkiMemberImportMode = "full" | "providers-only";
export type NikkiFallbackAction = "DIRECT" | "REJECT";
export type AppMode = "standard" | "nikki";

export interface UiNikkiDevice {
  name: string;
  ip: string;
  mac: string;
  staticDhcp: boolean;
}

export interface UiNikkiMember {
  id: string;
  name: string;
  role: NikkiMemberRole;
  enabled: boolean;
  devices: UiNikkiDevice[];
  providers: string[];
  groupPreset: NikkiMemberGroupPreset;
  rulePreset: NikkiMemberRulePreset;
  includeDirectToggle: boolean;
  sourceProfileId?: string;
  sourceProfileName?: string;
  importMode?: NikkiMemberImportMode;
  importedProject?: Record<string, unknown> | null;
}

export interface UiNikkiConfig {
  enabled: boolean;
  profileMode: NikkiProfileMode;
  proxyMode: NikkiProxyMode;
  dnsListenPort: string;
  ipv6: boolean;
  routerProxy: boolean;
  disableFlowOffload: boolean;
  lowMemory: boolean;
  fallbackAction: NikkiFallbackAction;
  profileFileName: string;
  members: UiNikkiMember[];
}

export type NikkiOwnerSourceMode = "profile-ref" | "pulled-snapshot";

export interface NikkiWorkspaceStore {
  v: 1;
  updatedAt: string;
  /** 主用户只读引用的客户端方案 ID（绝不反向写回客户端方案） */
  ownerProfileId: string;
  /** 主用户来源：profile-ref（引用客户端方案，默认推荐）| pulled-snapshot（独立保存的路由器拉取快照） */
  ownerSourceMode: NikkiOwnerSourceMode;
  /** 独立保存的主用户路由器拉取快照（仅在 pulled-snapshot 模式启用，不触碰任何客户端方案） */
  ownerPulledSnapshot?: Record<string, unknown> | null;
  /** 独立保存的 Nikki 路由器配置（成员/设备/白名单/网络参数） */
  nikki: UiNikkiConfig;
}

export interface CarrierYamlCache {
  source: "file" | "fetched";
  name: string;
  providerId?: string;
  content: string;
  updatedAt: string;
}

export interface UiProjectState {
  providers: UiProvider[];
  carrierProvider: string;
  customNodes: UiCustomNode[];
  customGroups: UiCustomGroup[];
  regions: Record<string, UiRegionConfig>;
  regionOrder: string[];
  builtinRuleProviders: Record<string, boolean>;
  customRuleProviders: UiCustomRuleProvider[];
  ruleSource: UiRuleSource;
  ruleItems: UiRuleItem[];
  ruleProviders: string;
  importText: string;
  infoGroup: boolean;
  fullBase: "verge" | "mihomo";
  fullTun: boolean;
  fullMixedPort: string;
  fullAllowLan: boolean;
  fullIpv6: boolean;
  fullEnhancedMode: "fake-ip" | "redir-host";
  fullDnsCn: string;
  fullDnsForeign: string;
  nikki: UiNikkiConfig;
  savedAt?: string;
}

export interface ProfileItem {
  id: string;
  name: string;
  data: Record<string, unknown> | null;
  updatedAt: string;
}

export interface ProfileStore {
  v: 1;
  activeId: string;
  items: ProfileItem[];
}

export interface FetchedSubEntry {
  ok: boolean;
  fetchedAt: string;
  httpStatus: number;
  elapsedMs: number;
  nodeCount: number;
  nodes: Array<{ name: string; type: string }>;
  hosts: ExtraHostsMap;
  hostsCount: number;
  hasLoopbackProxyDns: boolean;
  hasCustomHosts: boolean;
  protocolCounts: Record<string, number>;
  proxyDnsPolicy?: ExtraProxyDnsMap;
  proxyDnsCount?: number;
  hasCustomProxyDns?: boolean;
  proxyDnsDirectDomains?: string[];
  userinfo: SubscriptionUserinfo | null;
  error: string;
}

export interface LiveNodeEntry {
  name: string;
  rawName: string;
  providerId: string;
  providerName: string;
  type: string;
}

export interface FetchSettings {
  proxyMode: "system" | "direct" | "custom" | "local-cache" | "nikki";
  proxyUrl: string;
}

export type StandardNavSection = "sources" | "nodes" | "groups" | "rules" | "export";
export type NikkiNavSection = "nikki-members" | "nikki-devices" | "nikki-network" | "nikki-export";
export type NavSection = StandardNavSection | NikkiNavSection;
export type OutputTabKey = "full" | "override" | "merge" | "script" | "nikki" | "nikkiDeploy";

export interface GeneratedArtifacts {
  full: string;
  merge: string;
  script: string;
  override: string;
  nikki?: string;
  nikkiDeploy?: string;
  nikkiFileName?: string;
  meta: {
    providers: number;
    groups: number;
    rules: number;
    carrierProvider: string;
    nikkiEnabled?: boolean;
    nikkiProfileMode?: NikkiProfileMode;
  };
  generatedAt: string;
}

export interface ToastItem {
  id: string;
  level: "info" | "ok" | "warn" | "error";
  title: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface RouterConnConfig {
  host: string;
  port: number;
  username: string;
  authMode: RouterAuthMode;
  keyPath: string;
  rememberSecret: boolean;
  hasSavedSecret: boolean;
  trustedFingerprint: string;
}

export interface RouterEphemeralSecret {
  password: string;
  keyPassphrase: string;
}

export type RouterHealthInfo = RouterHealthWire;
export type RouterDeviceEntry = RouterDeviceWire;
export type RouterPullPayload = RouterPullDataWire;
export type RouterPushVerification = RouterPushVerificationWire;

export interface RouterPushProgress {
  stage: RouterPushStage;
  status: RouterPushStageStatus;
  message: string;
}

export interface RouterFingerprintPrompt {
  requestId: string;
  host: string;
  port: number;
  fingerprint: string;
  previousFingerprint: string;
  keyType: string;
  action: string;
}

export interface RouterPushOptions {
  applyUci: boolean;
  applyStaticDhcp: boolean;
  disableFlowOffload: boolean;
  restartNikki: boolean;
}

export interface RouterPushState {
  inFlight: boolean;
  stages: Record<RouterPushStage, { status: RouterPushStageStatus; message: string }>;
  result: {
    ok: boolean;
    abortedAtPrecheck?: boolean;
    backupId?: string;
    error?: string;
    log?: string;
    verification?: RouterPushVerification;
  } | null;
  lastBackupId: string;
  rollingBack: boolean;
  rollbackResult: {
    ok: boolean;
    error?: string;
    log?: string;
    nikkiStatus?: string;
  } | null;
}
