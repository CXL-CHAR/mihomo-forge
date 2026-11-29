import type { SubscriptionUserinfo } from "../bridge/desktop";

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

export interface UiProjectState {
  providers: UiProvider[];
  carrierProvider: string;
  customNodes: UiCustomNode[];
  customGroups: UiCustomGroup[];
  regions: Record<string, UiRegionConfig>;
  regionOrder: string[];
  builtinRuleProviders: Record<string, boolean>;
  customRuleProviders: UiCustomRuleProvider[];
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
  proxyMode: "system" | "direct" | "custom";
  proxyUrl: string;
}

export type NavSection = "sources" | "nodes" | "groups" | "rules" | "export";
export type OutputTabKey = "full" | "override" | "merge" | "script";

export interface GeneratedArtifacts {
  full: string;
  merge: string;
  script: string;
  override: string;
  meta: {
    providers: number;
    groups: number;
    rules: number;
    carrierProvider: string;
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
