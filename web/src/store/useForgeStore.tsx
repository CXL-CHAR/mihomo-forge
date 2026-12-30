import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  buildArtifacts,
  buildFullConfig,
  buildNikkiConfig,
  buildNikkiDeclarativeSpec,
  buildNikkiDeployScript,
  buildNikkiMixin,
  CUSTOM_GROUP_INTERVAL,
  CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
  CUSTOM_GROUP_TOLERANCE,
  decodeLegacyUnicodeEscapes,
  DEFAULT_FULL_CONFIG_PORT,
  DEFAULT_NIKKI_CONFIG,
  DEFAULT_NIKKI_DNS_PORT,
  DEFAULT_NIKKI_PROFILE_FILE,
  defaultProject,
  defaultRuleItems,
  effectiveRegionOrder,
  INFO_FILTER,
  inspectSubscriptionPayload,
  normalizeBuiltinRuleProviders,
  normalizeCustomRuleProviders,
  normalizeProject,
  normalizeRegionOrder,
  parsePulledNikkiState,
  REGION_ORDER,
  REGIONS,
  simulateNodeClassification,
  TEST_URL,
  validateProject,
  VERSION,
  type ParsedPulledNikkiState
} from "@engine";
import type {
  DesktopInboundMessage,
  DesktopOutboundMessage,
  RouterBackupEntryWire,
  RouterConnConfigWire
} from "../bridge/desktop";
import {
  hasHostBridge,
  postHostMessage,
  subscribeHostMessages
} from "../bridge/transport";
import {
  applyM3Theme,
  DEFAULT_THEME_SEED,
  normalizeSeedHex,
  REDUCED_MOTION_KEY,
  THEME_MODE_KEY,
  THEME_SEED_KEY,
  type ThemeMode
} from "../theme/m3";
import { createRuleUid } from "../features/rules/ruleHelpers";
import { regexToJs } from "./regexUtils";
import { formatUserinfoSummary, OUTPUT_FILE_NAMES, resolveOutputFileName } from "./formatters";
import type {
  AppMode,
  CarrierYamlCache,
  ExtraHostsMap,
  ExtraProxyDnsMap,
  FetchedSubEntry,
  FetchSettings,
  GeneratedArtifacts,
  LiveNodeEntry,
  NavSection,
  NikkiMemberImportMode,
  NikkiOwnerSourceMode,
  NikkiWorkspaceStore,
  OutputTabKey,
  ProfileItem,
  ProfileStore,
  RouterConnConfig,
  RouterDeviceEntry,
  RouterEphemeralSecret,
  RouterFingerprintPrompt,
  RouterHealthInfo,
  RouterPullPayload,
  RouterPushOptions,
  RouterPushState,
  ToastItem,
  UiCustomGroup,
  UiCustomNode,
  UiCustomRuleProvider,
  UiNikkiConfig,
  UiNikkiDevice,
  UiNikkiMember,
  UiProjectState,
  UiProvider,
  UiRegionConfig,
  UiRuleItem,
  UiRuleSource
} from "./types";

const NOOP = (..._args: unknown[]) => {};
const EMPTY_EXPORT_OUTPUT: { ok: boolean | null; text: string } = { ok: null, text: "" };
const EMPTY_ROUTER_SECRET: RouterEphemeralSecret = { password: "", keyPassphrase: "" };

const STORAGE_KEY = "mihomo-forge:v1:draft";
const PROFILES_KEY = "mihomo-forge:profiles:v1";
const NIKKI_WORKSPACE_KEY = "mihomo-forge:nikki-workspace:v1";
const APP_MODE_KEY = "mihomo-forge:app-mode:v1";
const ROUTER_DIRTY_KEY = "mihomo-forge:router-dirty:v1";

export function shouldPreserveLocalNikkiWorkspace(opts: {
  isRouterEdition: boolean;
  rawWs: string;
  rawNikkiWs: string;
  workspaceLoadBlocked: boolean;
}): boolean {
  if (opts.workspaceLoadBlocked && !opts.rawNikkiWs) return true;
  if (opts.isRouterEdition && !opts.rawWs && !opts.rawNikkiWs) return true;
  return false;
}

/**
 * 识别路由器端拉取时产生的占位或路由器内置路径 URL，防止污染客户端真实订阅链接。
 */
export function isRouterPlaceholderUrl(url: unknown): boolean {
  const s = String(url ?? "").trim().toLowerCase();
  if (!s) return true;
  return (
    /\.local\.invalid(?:\/|$)/i.test(s) ||
    s.startsWith("file:") ||
    s.startsWith("subscription:") ||
    s.startsWith("/etc/nikki/") ||
    s.startsWith("./providers/")
  );
}

/**
 * 当合并或从路由器拉取构造订阅列表时，优先保留参考客户端方案中对应的真实 https:// 订阅 URL，
 * 绝不用路由器占位 URL（如 carrier.local.invalid/inline-pulled）覆盖已有真实地址。
 */
function preserveRealProviderUrls(
  pulledProviders: UiProvider[],
  refProviders: UiProvider[],
  refCarrierId: string
): { providers: UiProvider[]; carrierProviderId: string } {
  const realById = new Map<string, UiProvider>();
  for (const p of refProviders) {
    const pid = p.id.trim();
    if (pid && !isRouterPlaceholderUrl(p.url)) {
      realById.set(pid, p);
    }
  }
  const refCarrier =
    (refCarrierId.trim() ? realById.get(refCarrierId.trim()) : undefined) ||
    (realById.size === 1 ? Array.from(realById.values())[0] : undefined);
  let resolvedCarrierId = "";

  const next = pulledProviders.map((p) => {
    const pid = p.id.trim();
    if (!isRouterPlaceholderUrl(p.url)) {
      return p;
    }
    const exact = pid ? realById.get(pid) : undefined;
    if (exact) {
      return {
        ...p,
        name: exact.name || p.name,
        url: exact.url,
        ua: exact.ua || p.ua,
        extraHosts: p.extraHosts || exact.extraHosts,
        extraProxyDns: p.extraProxyDns || exact.extraProxyDns
      };
    }
    const looksLikeInlineCarrier =
      /carrier\.local\.invalid/i.test(p.url) ||
      pid === "01_carrier" ||
      pid === "00_carrier";
    if (looksLikeInlineCarrier && refCarrier) {
      resolvedCarrierId = refCarrier.id.trim();
      return {
        ...p,
        id: refCarrier.id,
        name: refCarrier.name || p.name,
        url: refCarrier.url,
        ua: refCarrier.ua || p.ua,
        prefix: refCarrier.prefix || p.prefix,
        excludeFilter: refCarrier.excludeFilter || p.excludeFilter,
        extraHosts: p.extraHosts || refCarrier.extraHosts,
        extraProxyDns: p.extraProxyDns || refCarrier.extraProxyDns
      };
    }
    return p;
  });

  return { providers: next, carrierProviderId: resolvedCarrierId };
}

const NODE_STANDARD_KEYS = new Set([
  "name",
  "type",
  "server",
  "port",
  "udp",
  "skip-cert-verify",
  "dialer-proxy",
  "cipher",
  "password",
  "uuid",
  "alterId",
  "tls",
  "network",
  "servername",
  "sni",
  "alpn",
  "client-fingerprint",
  "ws-opts",
  "grpc-opts",
  "reality-opts",
  "flow",
  "obfs",
  "obfs-password",
  "congestion-controller",
  "udp-relay-mode",
  "username"
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function cloneExtraHosts(raw: unknown): ExtraHostsMap | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: ExtraHostsMap = {};
  let count = 0;
  for (const k of Object.keys(raw)) {
    const key = String(k || "").trim();
    if (!key) continue;
    const v = raw[k];
    if (typeof v === "string") {
      const sv = v.trim();
      if (sv) {
        out[key] = sv;
        count++;
      }
    } else if (Array.isArray(v)) {
      const arr = v.map((x) => String(x == null ? "" : x).trim()).filter(Boolean);
      if (arr.length === 1) {
        out[key] = arr[0];
        count++;
      } else if (arr.length > 1) {
        out[key] = arr;
        count++;
      }
    }
  }
  return count > 0 ? out : undefined;
}

function cloneExtraProxyDns(raw: unknown): ExtraProxyDnsMap | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: ExtraProxyDnsMap = {};
  let count = 0;
  for (const k of Object.keys(raw)) {
    const key = String(k || "").trim();
    if (!key) continue;
    const v = raw[k];
    const rawList = typeof v === "string" ? [v] : (Array.isArray(v) ? v : []);
    const seen = new Set<string>();
    const arr: string[] = [];
    for (const item of rawList) {
      const s = String(item == null ? "" : item).trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      arr.push(s);
    }
    if (arr.length > 0) {
      out[key] = arr;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

export function defaultRegionRegex(code: string): string {
  return REGIONS[code]?.regex || "";
}

function hydrateProvider(raw: unknown): UiProvider {
  const p = isPlainObject(raw) ? raw : {};
  const eh = cloneExtraHosts(p.extraHosts);
  const epd = cloneExtraProxyDns(p.extraProxyDns);
  const out: UiProvider = {
    id: String(p.id ?? ""),
    name: String(p.name ?? ""),
    url: String(p.url ?? ""),
    ua: String(p.ua ?? ""),
    interval: p.interval == null ? "" : String(p.interval),
    prefix: String(p.prefix ?? ""),
    excludeFilter: String(p.excludeFilter ?? "")
  };
  if (eh) out.extraHosts = eh;
  if (epd) out.extraProxyDns = epd;
  return out;
}

function hydrateCustomNode(raw: unknown): UiCustomNode {
  const src = isPlainObject(raw) ? raw : {};
  const extraObj: Record<string, unknown> = {};
  let advancedText = typeof src.advancedText === "string" ? src.advancedText : "";

  if (!advancedText && isPlainObject(src.advanced)) {
    advancedText = JSON.stringify(src.advanced, null, 2);
  }
  for (const k of Object.keys(src)) {
    if (k === "advanced" || k === "advancedText" || NODE_STANDARD_KEYS.has(k)) continue;
    extraObj[k] = src[k];
  }
  if (!advancedText && Object.keys(extraObj).length > 0) {
    advancedText = JSON.stringify(extraObj, null, 2);
  }

  const out: UiCustomNode = {
    name: String(src.name ?? ""),
    type: String(src.type ?? "ss") || "ss",
    server: String(src.server ?? ""),
    port: src.port == null ? 443 : String(src.port),
    udp: src.udp !== false,
    "skip-cert-verify": Boolean(src["skip-cert-verify"]),
    "dialer-proxy": String(src["dialer-proxy"] ?? ""),
    cipher: typeof src.cipher === "string" ? src.cipher : "aes-128-gcm",
    password: typeof src.password === "string" ? src.password : "",
    uuid: typeof src.uuid === "string" ? src.uuid : "",
    alterId: src.alterId == null ? 0 : String(src.alterId),
    tls: Boolean(src.tls),
    network: typeof src.network === "string" ? src.network : "",
    servername: typeof src.servername === "string" ? src.servername : "",
    sni: typeof src.sni === "string" ? src.sni : "",
    alpn: Array.isArray(src.alpn) ? src.alpn.join(",") : typeof src.alpn === "string" ? src.alpn : "",
    "client-fingerprint": typeof src["client-fingerprint"] === "string" ? src["client-fingerprint"] : "",
    "ws-opts": isPlainObject(src["ws-opts"])
      ? {
          path: String((src["ws-opts"] as Record<string, unknown>).path ?? "/"),
          headers: isPlainObject((src["ws-opts"] as Record<string, unknown>).headers)
            ? {
                Host: String(((src["ws-opts"] as Record<string, unknown>).headers as Record<string, unknown>).Host ?? "")
              }
            : { Host: "" }
        }
      : { path: "/", headers: { Host: "" } },
    "grpc-opts": isPlainObject(src["grpc-opts"])
      ? { "grpc-service-name": String((src["grpc-opts"] as Record<string, unknown>)["grpc-service-name"] ?? "") }
      : { "grpc-service-name": "" },
    "reality-opts": isPlainObject(src["reality-opts"])
      ? {
          "public-key": String((src["reality-opts"] as Record<string, unknown>)["public-key"] ?? ""),
          "short-id": String((src["reality-opts"] as Record<string, unknown>)["short-id"] ?? "")
        }
      : { "public-key": "", "short-id": "" },
    flow: typeof src.flow === "string" ? src.flow : "",
    obfs: typeof src.obfs === "string" ? src.obfs : "",
    "obfs-password": typeof src["obfs-password"] === "string" ? src["obfs-password"] : "",
    "congestion-controller":
      typeof src["congestion-controller"] === "string" ? src["congestion-controller"] : "",
    "udp-relay-mode": typeof src["udp-relay-mode"] === "string" ? src["udp-relay-mode"] : "",
    username: typeof src.username === "string" ? src.username : "",
    advancedText
  };
  return out;
}

function hydrateCustomGroup(raw: unknown): UiCustomGroup {
  const g = isPlainObject(raw) ? raw : {};
  const t = String(g.type || "select");
  const type = (
    t === "url-test" || t === "fallback" || t === "load-balance" ? t : "select"
  ) as UiCustomGroup["type"];
  return {
    name: String(g.name ?? ""),
    type,
    filter: String(g.filter ?? ""),
    excludeFilter: String(g.excludeFilter ?? ""),
    includeInEntry: Boolean(g.includeInEntry),
    url: String(g.url ?? TEST_URL) || TEST_URL,
    interval: g.interval == null ? String(CUSTOM_GROUP_INTERVAL) : String(g.interval),
    tolerance: g.tolerance == null ? String(CUSTOM_GROUP_TOLERANCE) : String(g.tolerance),
    strategy: String(g.strategy ?? CUSTOM_GROUP_LB_STRATEGY_DEFAULT) || CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
    proxies: Array.isArray(g.proxies) ? g.proxies.map((x) => String(x)).filter(Boolean) : [],
    providers: Array.isArray(g.providers) ? g.providers.map((x) => String(x)).filter(Boolean) : []
  };
}

function hydrateRuleItems(rawRules: unknown): UiRuleItem[] {
  const rObj = isPlainObject(rawRules) ? rawRules : {};
  if (Array.isArray(rObj.items) && rObj.items.length > 0) {
    return rObj.items
      .map((item): UiRuleItem | null => {
        if (typeof item === "string") {
          const s = item.trim();
          return s ? { uid: createRuleUid(), raw: s, source: "custom" } : null;
        }
        if (isPlainObject(item)) {
          const raw = String(item.raw ?? "").trim();
          if (!raw) return null;
          const src =
            item.source === "default" || item.source === "imported" ? item.source : "custom";
          const out: UiRuleItem = { uid: createRuleUid(), raw, source: src };
          if (item.modified) out.modified = true;
          if (item.disabled) out.disabled = true;
          return out;
        }
        return null;
      })
      .filter((x): x is UiRuleItem => x !== null);
  }
  return defaultRuleItems().map((x) => ({ ...x, uid: createRuleUid() }));
}

export function createDefaultNikkiUi(): UiNikkiConfig {
  return {
    enabled: Boolean(DEFAULT_NIKKI_CONFIG?.enabled),
    profileMode: DEFAULT_NIKKI_CONFIG?.profileMode === "mixin" ? "mixin" : "standalone",
    proxyMode: DEFAULT_NIKKI_CONFIG?.proxyMode === "redirect-tun" ? "redirect-tun" : "tproxy",
    dnsListenPort: String(DEFAULT_NIKKI_CONFIG?.dnsListenPort ?? DEFAULT_NIKKI_DNS_PORT),
    ipv6: Boolean(DEFAULT_NIKKI_CONFIG?.ipv6),
    routerProxy: Boolean(DEFAULT_NIKKI_CONFIG?.routerProxy),
    disableFlowOffload: DEFAULT_NIKKI_CONFIG?.disableFlowOffload !== false,
    lowMemory: DEFAULT_NIKKI_CONFIG?.lowMemory !== false,
    fallbackAction: DEFAULT_NIKKI_CONFIG?.fallbackAction === "REJECT" ? "REJECT" : "DIRECT",
    profileFileName: String(DEFAULT_NIKKI_CONFIG?.profileFileName || DEFAULT_NIKKI_PROFILE_FILE),
    members: []
  };
}

function hydrateNikkiDevice(raw: unknown): UiNikkiDevice {
  const d = isPlainObject(raw) ? raw : {};
  return {
    name: String(d.name ?? ""),
    ip: String(d.ip ?? ""),
    mac: String(d.mac ?? ""),
    staticDhcp: Boolean(d.staticDhcp)
  };
}

function cloneStripNikki(raw: unknown): Record<string, unknown> | null {
  if (!isPlainObject(raw)) return null;
  try {
    const cloned = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
    delete cloned.nikki;
    return cloned;
  } catch {
    return null;
  }
}

function hydrateNikkiMember(raw: unknown): UiNikkiMember {
  const m = isPlainObject(raw) ? raw : {};
  const role: UiNikkiMember["role"] = m.role === "owner" ? "owner" : "member";
  const rawGroup = String(m.groupPreset || "");
  const groupPreset: UiNikkiMember["groupPreset"] =
    role === "owner"
      ? "owner-full"
      : rawGroup === "regions"
        ? "regions"
        : "simple";
  const rawRule = String(m.rulePreset || "");
  const rulePreset: UiNikkiMember["rulePreset"] =
    role === "owner"
      ? "owner-full"
      : rawRule === "global" || rawRule === "gfw" || rawRule === "direct"
        ? rawRule
        : "cn-direct";
  const importedProject = cloneStripNikki(m.importedProject);
  const sourceProfileId =
    typeof m.sourceProfileId === "string" && m.sourceProfileId.trim()
      ? m.sourceProfileId.trim()
      : undefined;
  const sourceProfileName =
    typeof m.sourceProfileName === "string" && m.sourceProfileName.trim()
      ? m.sourceProfileName.trim()
      : undefined;
  const importMode: NikkiMemberImportMode | undefined = importedProject
    ? m.importMode === "providers-only"
      ? "providers-only"
      : "full"
    : undefined;
  return {
    id: String(m.id ?? ""),
    name: String(m.name ?? ""),
    role,
    enabled: m.enabled !== false,
    devices: Array.isArray(m.devices) ? m.devices.map(hydrateNikkiDevice) : [],
    providers: Array.isArray(m.providers)
      ? m.providers.map((x) => String(x || "").trim()).filter(Boolean)
      : [],
    groupPreset,
    rulePreset,
    includeDirectToggle: m.includeDirectToggle !== false,
    ...(sourceProfileId ? { sourceProfileId } : {}),
    ...(sourceProfileName ? { sourceProfileName } : {}),
    ...(importMode ? { importMode } : {}),
    ...(importedProject ? { importedProject } : {})
  };
}

function ensureOwnerMember(
  members: UiNikkiMember[],
  providers: UiProvider[],
  customNodes: UiCustomNode[]
): UiNikkiMember[] {
  if (members.some((m) => m.role === "owner")) return members;
  const defaultProvs = providers.map((p) => p.id.trim()).filter(Boolean);
  if (customNodes.length > 0) defaultProvs.push("p_custom");
  const owner: UiNikkiMember = {
    id: "me",
    name: "我",
    role: "owner",
    enabled: true,
    devices: [],
    providers: defaultProvs,
    groupPreset: "owner-full",
    rulePreset: "owner-full",
    includeDirectToggle: true
  };
  return [owner, ...members];
}

function hydrateNikkiConfig(
  raw: unknown,
  providers: UiProvider[],
  customNodes: UiCustomNode[]
): UiNikkiConfig {
  const def = createDefaultNikkiUi();
  if (!isPlainObject(raw)) return def;
  const enabled = Boolean(raw.enabled);
  const rawMembers = Array.isArray(raw.members) ? raw.members.map(hydrateNikkiMember) : [];
  const members = enabled ? ensureOwnerMember(rawMembers, providers, customNodes) : rawMembers;
  return {
    enabled,
    profileMode: raw.profileMode === "mixin" ? "mixin" : "standalone",
    proxyMode: raw.proxyMode === "redirect-tun" ? "redirect-tun" : "tproxy",
    dnsListenPort:
      raw.dnsListenPort != null && String(raw.dnsListenPort).trim() !== ""
        ? String(raw.dnsListenPort)
        : def.dnsListenPort,
    ipv6: Boolean(raw.ipv6),
    routerProxy: Boolean(raw.routerProxy),
    disableFlowOffload: raw.disableFlowOffload !== false,
    lowMemory: raw.lowMemory !== false,
    fallbackAction: raw.fallbackAction === "REJECT" ? "REJECT" : "DIRECT",
    profileFileName:
      typeof raw.profileFileName === "string" && raw.profileFileName.trim()
        ? raw.profileFileName.trim()
        : def.profileFileName,
    members
  };
}

function suggestNextMemberIp(members: UiNikkiMember[]): string {
  let subnetPrefix = "192.168.10";
  const usedOctetsBySubnet: Record<string, Set<number>> = {};
  let firstValidPrefix = "";
  let maxOctet = 209;

  for (const m of members) {
    for (const d of m.devices) {
      const ipOnly = String(d.ip || "").trim().split("/")[0];
      const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})$/.exec(ipOnly);
      if (!match) continue;
      const prefix = match[1];
      const last = parseInt(match[2], 10);
      if (!Number.isFinite(last) || last < 0 || last > 255) continue;
      if (!firstValidPrefix) firstValidPrefix = prefix;
      if (!usedOctetsBySubnet[prefix]) usedOctetsBySubnet[prefix] = new Set();
      usedOctetsBySubnet[prefix].add(last);
      if (prefix === firstValidPrefix && last > maxOctet && last < 254) {
        maxOctet = last;
      }
    }
  }

  if (firstValidPrefix) subnetPrefix = firstValidPrefix;
  const used = usedOctetsBySubnet[subnetPrefix] || new Set<number>();
  let candidate = used.size === 0 ? 210 : Math.min(254, maxOctet + 1);
  for (let i = 0; i < 245; i++) {
    if (!used.has(candidate) && candidate >= 2 && candidate <= 254) {
      return `${subnetPrefix}.${candidate}`;
    }
    candidate = candidate >= 254 ? 100 : candidate + 1;
  }
  return `${subnetPrefix}.210`;
}

function buildUniqueMemberIdentity(
  members: UiNikkiMember[],
  preferredName?: string
): { id: string; name: string } {
  const existing = new Set(members.map((m) => m.id.trim().toLowerCase()));
  const pref = String(preferredName || "").trim();
  if (pref) {
    const ascii = pref
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (ascii.length >= 2 && /^[a-zA-Z0-9_-]+$/.test(ascii)) {
      let cand = ascii;
      let suffix = 2;
      while (existing.has(cand.toLowerCase())) {
        cand = `${ascii}_${suffix++}`;
      }
      return { id: cand, name: pref };
    }
  }
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i];
    const slug = `roommate_${ch}`;
    if (!existing.has(slug)) {
      return { id: slug, name: pref || `室友 ${ch.toUpperCase()}` };
    }
  }
  let n = members.length + 1;
  while (existing.has(`member_${n}`)) n++;
  return { id: `member_${n}`, name: pref || `成员 ${n}` };
}

function hydrateRuleSource(raw: unknown): UiRuleSource {
  if (!isPlainObject(raw)) return { base: "fastly", custom: "" };
  const b = String(raw.base || "").trim();
  const base: UiRuleSource["base"] =
    b === "fastly" || b === "jsdelivr" || b === "github" || b === "custom" ? b : "fastly";
  const custom = typeof raw.custom === "string" ? raw.custom : "";
  return { base, custom };
}

export function createFreshUi(): UiProjectState {
  const base = defaultProject();
  const regions: Record<string, UiRegionConfig> = {};
  const checkedSet = new Set(Array.isArray(base.regions) ? (base.regions as string[]) : []);
  for (const code of REGION_ORDER) {
    regions[code] = {
      checked: checkedSet.has(code),
      regex: defaultRegionRegex(code),
      override: false
    };
  }
  const builtin = normalizeBuiltinRuleProviders(base.builtinRuleProviders);
  return {
    providers: [],
    carrierProvider: "",
    customNodes: [],
    customGroups: [],
    regions,
    regionOrder: REGION_ORDER.slice(),
    builtinRuleProviders: builtin,
    customRuleProviders: [],
    ruleSource: { base: "fastly", custom: "" },
    ruleItems: hydrateRuleItems(base.rules),
    ruleProviders: "",
    importText: "",
    infoGroup: base.infoGroup !== false,
    fullBase: "verge",
    fullTun: false,
    fullMixedPort: String(DEFAULT_FULL_CONFIG_PORT),
    fullAllowLan: false,
    fullIpv6: false,
    fullEnhancedMode: "fake-ip",
    fullDnsCn: "",
    fullDnsForeign: "",
    nikki: createDefaultNikkiUi()
  };
}

export function hydrateUiState(raw: unknown): UiProjectState | null {
  if (!isPlainObject(raw)) return null;
  // Detect whether raw is a draft snapshot (regions object) or project.json (regions string[])
  const fresh = createFreshUi();

  const providers = Array.isArray(raw.providers) ? raw.providers.map(hydrateProvider) : [];
  const customNodes = Array.isArray(raw.customNodes) ? raw.customNodes.map(hydrateCustomNode) : [];
  const customGroups = Array.isArray(raw.customGroups) ? raw.customGroups.map(hydrateCustomGroup) : [];

  const regions: Record<string, UiRegionConfig> = {};
  const rawRegions = raw.regions;
  const rawRegex = isPlainObject(raw.regionRegex) ? raw.regionRegex : {};
  const arrayMode = Array.isArray(rawRegions);
  const arraySet = arrayMode ? new Set(rawRegions.map((x) => String(x))) : null;
  const objRegions = !arrayMode && isPlainObject(rawRegions) ? rawRegions : null;

  for (const code of REGION_ORDER) {
    const defRegex = defaultRegionRegex(code);
    const customRe = typeof rawRegex[code] === "string" ? String(rawRegex[code]) : "";
    const hasCustom = customRe.trim() !== "" && customRe !== defRegex;
    let checked = fresh.regions[code].checked;
    if (arraySet) checked = arraySet.has(code);
    else if (objRegions && typeof objRegions[code] === "boolean") checked = objRegions[code] as boolean;
    regions[code] = {
      checked,
      regex: hasCustom ? customRe : defRegex,
      override: hasCustom
    };
  }

  const regionOrder = effectiveRegionOrder(raw);
  const builtinRuleProviders = normalizeBuiltinRuleProviders(raw.builtinRuleProviders);
  const customRuleProviders = normalizeCustomRuleProviders(raw.customRuleProviders).map((x) => ({
    name: String(x.name ?? ""),
    behavior: (x.behavior === "ipcidr" || x.behavior === "classical" ? x.behavior : "domain") as UiCustomRuleProvider["behavior"],
    format: (x.format === "yaml" || x.format === "text" ? x.format : "mrs") as UiCustomRuleProvider["format"],
    url: String(x.url ?? ""),
    interval: String(x.interval ?? 86400)
  }));
  const ruleSource = hydrateRuleSource(raw.ruleSource);

  // Migrate legacy B/A/C project if rules.items isn't present
  let rulesPayload: unknown = raw.rules;
  if (arrayMode && (!isPlainObject(raw.rules) || !Array.isArray((raw.rules as Record<string, unknown>).items))) {
    const normalized = normalizeProject(raw);
    rulesPayload = normalized.rules;
  }
  const ruleItems = hydrateRuleItems(rulesPayload);
  const ruleProviders = isPlainObject(rulesPayload) && typeof rulesPayload.ruleProviders === "string"
    ? rulesPayload.ruleProviders
    : isPlainObject(raw.rules) && typeof raw.rules.ruleProviders === "string"
      ? raw.rules.ruleProviders
      : "";

  const fc = isPlainObject(raw.fullConfig) ? raw.fullConfig : {};
  const fullBase =
    raw.fullBase === "mihomo" || fc.base === "mihomo" ? "mihomo" : "verge";
  const fullTun = raw.fullTun === true || fc.tun === true;
  const fullMixedPort =
    raw.fullMixedPort != null && String(raw.fullMixedPort).trim() !== ""
      ? String(raw.fullMixedPort)
      : fc.mixedPort != null
        ? String(fc.mixedPort)
        : String(DEFAULT_FULL_CONFIG_PORT);
  const fullAllowLan = raw.fullAllowLan === true || fc.allowLan === true;
  const fullIpv6 = raw.fullIpv6 === true || fc.ipv6 === true;
  const fullEnhancedMode =
    raw.fullEnhancedMode === "redir-host" || fc.enhancedMode === "redir-host"
      ? "redir-host"
      : "fake-ip";
  const fullDnsCn =
    typeof raw.fullDnsCn === "string"
      ? raw.fullDnsCn
      : Array.isArray(fc.dnsCn)
        ? fc.dnsCn.map(String).join("\n")
        : "";
  const fullDnsForeign =
    typeof raw.fullDnsForeign === "string"
      ? raw.fullDnsForeign
      : Array.isArray(fc.dnsForeign)
        ? fc.dnsForeign.map(String).join("\n")
        : "";

  const nikki = hydrateNikkiConfig(raw.nikki, providers, customNodes);

  return {
    providers,
    carrierProvider: typeof raw.carrierProvider === "string" ? raw.carrierProvider.trim() : "",
    customNodes,
    customGroups,
    regions,
    regionOrder,
    builtinRuleProviders,
    customRuleProviders,
    ruleSource,
    ruleItems,
    ruleProviders,
    importText: typeof raw.importText === "string" ? raw.importText : "",
    infoGroup: raw.infoGroup !== false,
    fullBase,
    fullTun,
    fullMixedPort,
    fullAllowLan,
    fullIpv6,
    fullEnhancedMode,
    fullDnsCn,
    fullDnsForeign,
    nikki,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : undefined
  };
}

export function serializeNikkiConfig(nikki: UiNikkiConfig): Record<string, unknown> {
  return {
    enabled: !!nikki.enabled,
    profileMode: nikki.profileMode,
    proxyMode: nikki.proxyMode,
    dnsListenPort: nikki.dnsListenPort,
    ipv6: !!nikki.ipv6,
    routerProxy: !!nikki.routerProxy,
    disableFlowOffload: !!nikki.disableFlowOffload,
    lowMemory: !!nikki.lowMemory,
    fallbackAction: nikki.fallbackAction,
    profileFileName: nikki.profileFileName,
    members: nikki.members.map((m) => {
      const cleanImported = cloneStripNikki(m.importedProject);
      return {
        id: m.id,
        name: m.name,
        role: m.role,
        enabled: !!m.enabled,
        devices: m.devices.map((d) => ({
          name: d.name,
          ip: d.ip,
          mac: d.mac,
          staticDhcp: !!d.staticDhcp
        })),
        providers: [...m.providers],
        groupPreset: m.groupPreset,
        rulePreset: m.rulePreset,
        includeDirectToggle: !!m.includeDirectToggle,
        ...(m.sourceProfileId ? { sourceProfileId: m.sourceProfileId } : {}),
        ...(m.sourceProfileName ? { sourceProfileName: m.sourceProfileName } : {}),
        ...(cleanImported
          ? { importMode: m.importMode === "providers-only" ? "providers-only" : "full" }
          : {}),
        ...(cleanImported ? { importedProject: cleanImported } : {})
      };
    })
  };
}

function serializeNikkiWorkspace(ws: NikkiWorkspaceStore): Record<string, unknown> {
  const cleanSnapshot = cloneStripNikki(ws.ownerPulledSnapshot);
  return {
    v: 1,
    updatedAt: ws.updatedAt || new Date().toISOString(),
    ownerProfileId: ws.ownerProfileId || "default",
    ownerSourceMode:
      ws.ownerSourceMode === "pulled-snapshot" && cleanSnapshot
        ? "pulled-snapshot"
        : "profile-ref",
    ...(cleanSnapshot ? { ownerPulledSnapshot: cleanSnapshot } : {}),
    nikki: serializeNikkiConfig(ws.nikki)
  };
}

function serializeDraftSnapshot(ui: UiProjectState): Record<string, unknown> {
  const regions: Record<string, boolean> = {};
  const regionRegex: Record<string, string> = {};
  for (const code of REGION_ORDER) {
    const r = ui.regions[code];
    if (!r) continue;
    regions[code] = !!r.checked;
    if (r.regex && r.regex !== defaultRegionRegex(code)) {
      regionRegex[code] = r.regex;
    }
  }
  const defaultOrder = normalizeRegionOrder(ui.regionOrder);
  const isCustomOrder =
    defaultOrder.length === REGION_ORDER.length &&
    defaultOrder.some((c, i) => c !== REGION_ORDER[i]);

  // 客户端工程快照不再写入 nikki（Nikki 配置独立持久化于 nikki-workspace.json）
  return {
    v: 1,
    savedAt: new Date().toISOString(),
    providers: ui.providers.map((p) => {
      const row: Record<string, unknown> = {
        id: p.id,
        name: p.name,
        url: p.url,
        ua: p.ua,
        interval: p.interval,
        prefix: p.prefix,
        excludeFilter: p.excludeFilter
      };
      const eh = cloneExtraHosts(p.extraHosts);
      if (eh) row.extraHosts = eh;
      const epd = cloneExtraProxyDns(p.extraProxyDns);
      if (epd) row.extraProxyDns = epd;
      return row;
    }),
    carrierProvider: ui.carrierProvider.trim() || undefined,
    customNodes: ui.customNodes.map((n) => ({ ...n })),
    customGroups: ui.customGroups.map((g) => ({
      name: g.name,
      type: g.type,
      filter: g.filter,
      excludeFilter: g.excludeFilter,
      includeInEntry: !!g.includeInEntry,
      url: g.url,
      interval: g.interval,
      tolerance: g.tolerance,
      strategy: g.strategy,
      proxies: [...g.proxies],
      providers: [...g.providers]
    })),
    regions,
    regionOrder: isCustomOrder ? ui.regionOrder : undefined,
    regionRegex,
    builtinRuleProviders: { ...ui.builtinRuleProviders },
    customRuleProviders: ui.customRuleProviders.map((rp) => ({ ...rp })),
    ruleSource: { base: ui.ruleSource.base, custom: ui.ruleSource.custom },
    rules: {
      items: ui.ruleItems.map(({ uid: _uid, ...rest }) => rest),
      ruleProviders: ui.ruleProviders
    },
    importText: ui.importText,
    infoGroup: !!ui.infoGroup,
    fullBase: ui.fullBase,
    fullTun: !!ui.fullTun,
    fullMixedPort: ui.fullMixedPort,
    fullAllowLan: !!ui.fullAllowLan,
    fullIpv6: !!ui.fullIpv6,
    fullEnhancedMode: ui.fullEnhancedMode,
    fullDnsCn: ui.fullDnsCn,
    fullDnsForeign: ui.fullDnsForeign
  };
}

export function assembleProjectFromUi(
  ui: UiProjectState,
  opts?: {
    includeNikki?: boolean;
    nikkiOverride?: UiNikkiConfig;
    forceNikkiEnabled?: boolean;
  }
): {
  project: Record<string, unknown>;
  badAdvancedErrors: Record<number, string>;
} {
  const badAdvancedErrors: Record<number, string> = {};
  const regionRegex: Record<string, string> = {};
  const checkedRegions: string[] = [];

  for (const code of ui.regionOrder) {
    const r = ui.regions[code];
    if (!r) continue;
    if (r.checked) checkedRegions.push(code);
    if (r.override && r.regex.trim() && r.regex !== defaultRegionRegex(code)) {
      regionRegex[code] = r.regex;
    }
  }

  const isCustomOrder =
    ui.regionOrder.length === REGION_ORDER.length &&
    ui.regionOrder.some((c, i) => c !== REGION_ORDER[i]);

  const customNodes = ui.customNodes.map((n, idx) => {
    const node: Record<string, unknown> = {
      name: String(n.name || "").trim(),
      type: String(n.type || "ss").trim(),
      server: String(n.server || "").trim(),
      port: Number(n.port) || 443,
      udp: n.udp !== false
    };
    if (n["skip-cert-verify"]) node["skip-cert-verify"] = true;
    if (String(n["dialer-proxy"] || "").trim()) node["dialer-proxy"] = String(n["dialer-proxy"]).trim();

    const t = node.type as string;
    if (t === "ss") {
      if (n.cipher) node.cipher = n.cipher;
      if (n.password != null) node.password = n.password;
    } else if (t === "vmess" || t === "vless") {
      if (n.uuid != null) node.uuid = n.uuid;
      if (t === "vmess") node.alterId = Number(n.alterId) || 0;
      if (t === "vmess" && n.cipher) node.cipher = n.cipher;
      if (t === "vless" && n.flow) node.flow = n.flow;
      if (n.tls) node.tls = true;
      if (n.network) node.network = n.network;
      if (n.servername) node.servername = n.servername;
      if (n["client-fingerprint"]) node["client-fingerprint"] = n["client-fingerprint"];
      if (n.network === "ws" && n["ws-opts"]) {
        const host = n["ws-opts"].headers?.Host?.trim();
        node["ws-opts"] = {
          path: n["ws-opts"].path || "/",
          ...(host ? { headers: { Host: host } } : {})
        };
      }
      if (n.network === "grpc" && n["grpc-opts"]?.["grpc-service-name"]) {
        node["grpc-opts"] = { "grpc-service-name": n["grpc-opts"]["grpc-service-name"] };
      }
      if (n["reality-opts"]?.["public-key"]) {
        node["reality-opts"] = {
          "public-key": n["reality-opts"]["public-key"],
          ...(n["reality-opts"]["short-id"] ? { "short-id": n["reality-opts"]["short-id"] } : {})
        };
      }
    } else if (t === "trojan") {
      if (n.password != null) node.password = n.password;
      if (n.sni) node.sni = n.sni;
      if (n.network) node.network = n.network;
      if (n.network === "ws" && n["ws-opts"]) {
        const host = n["ws-opts"].headers?.Host?.trim();
        node["ws-opts"] = {
          path: n["ws-opts"].path || "/",
          ...(host ? { headers: { Host: host } } : {})
        };
      }
      if (n.network === "grpc" && n["grpc-opts"]?.["grpc-service-name"]) {
        node["grpc-opts"] = { "grpc-service-name": n["grpc-opts"]["grpc-service-name"] };
      }
    } else if (t === "hysteria2") {
      if (n.password != null) node.password = n.password;
      if (n.sni) node.sni = n.sni;
      if (n.obfs) node.obfs = n.obfs;
      if (n["obfs-password"]) node["obfs-password"] = n["obfs-password"];
    } else if (t === "tuic") {
      if (n.uuid != null) node.uuid = n.uuid;
      if (n.password != null) node.password = n.password;
      if (n.sni) node.sni = n.sni;
      if (n["congestion-controller"]) node["congestion-controller"] = n["congestion-controller"];
      if (n["udp-relay-mode"]) node["udp-relay-mode"] = n["udp-relay-mode"];
    } else if (t === "anytls") {
      if (n.password != null) node.password = n.password;
      if (n.sni) node.sni = n.sni;
      if (n["client-fingerprint"]) node["client-fingerprint"] = n["client-fingerprint"];
      const alpn = String(n.alpn || "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      if (alpn.length > 0) node.alpn = alpn;
    } else if (t === "socks5" || t === "http") {
      if (n.tls) node.tls = true;
      if (n.username) node.username = n.username;
      if (n.password) node.password = n.password;
    }

    const advRaw = String(n.advancedText || "").trim();
    if (advRaw) {
      try {
        const parsed = JSON.parse(advRaw);
        if (!isPlainObject(parsed)) {
          badAdvancedErrors[idx] = "advanced JSON 必须是对象 {}";
          node.advanced = advRaw;
        } else {
          node.advanced = parsed;
        }
      } catch (e) {
        badAdvancedErrors[idx] = e instanceof Error ? e.message : "非法 JSON";
        node.advanced = advRaw;
      }
    }
    return node;
  });

  const dnsCnList = ui.fullDnsCn
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
  const dnsForeignList = ui.fullDnsForeign
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);

  const project: Record<string, unknown> = {
    version: VERSION,
    providers: ui.providers.map((p) => {
      const iv = parseInt(String(p.interval || "").trim(), 10);
      const item: Record<string, unknown> = {
        id: p.id.trim(),
        name: p.name.trim(),
        url: p.url.trim(),
        ua: p.ua.trim(),
        interval: Number.isFinite(iv) && iv > 0 ? iv : 3600,
        prefix: p.prefix,
        excludeFilter: p.excludeFilter
      };
      const eh = cloneExtraHosts(p.extraHosts);
      if (eh) item.extraHosts = eh;
      const epd = cloneExtraProxyDns(p.extraProxyDns);
      if (epd) item.extraProxyDns = epd;
      return item;
    }),
    ...(ui.carrierProvider.trim() ? { carrierProvider: ui.carrierProvider.trim() } : {}),
    customNodes,
    customGroups: ui.customGroups.map((g) => {
      const iv = parseInt(String(g.interval || "").trim(), 10);
      const tol = parseInt(String(g.tolerance || "").trim(), 10);
      const row: Record<string, unknown> = {
        name: g.name.trim(),
        type: g.type,
        filter: g.filter,
        excludeFilter: g.excludeFilter,
        includeInEntry: !!g.includeInEntry,
        url: g.url.trim() || TEST_URL,
        interval: Number.isFinite(iv) && iv > 0 ? iv : CUSTOM_GROUP_INTERVAL,
        tolerance: Number.isFinite(tol) && tol >= 0 ? tol : CUSTOM_GROUP_TOLERANCE
      };
      if (g.type === "load-balance") row.strategy = g.strategy || CUSTOM_GROUP_LB_STRATEGY_DEFAULT;
      if (g.proxies.length) row.proxies = [...g.proxies];
      if (g.providers.length) row.providers = [...g.providers];
      return row;
    }),
    regions: checkedRegions,
    ...(isCustomOrder ? { regionOrder: ui.regionOrder } : {}),
    regionRegex,
    builtinRuleProviders: { ...ui.builtinRuleProviders },
    customRuleProviders: ui.customRuleProviders.map((rp) => ({
      name: rp.name.trim(),
      behavior: rp.behavior,
      format: rp.format,
      url: rp.url.trim(),
      interval: parseInt(String(rp.interval || "").trim(), 10) || 86400
    })),
    ruleSource: {
      base: ui.ruleSource.base,
      custom: ui.ruleSource.base === "custom" ? ui.ruleSource.custom.trim() : ""
    },
    rules: {
      items: ui.ruleItems.map((it) => {
        const row: Record<string, unknown> = { raw: it.raw, source: it.source };
        if (it.modified) row.modified = true;
        if (it.disabled) row.disabled = true;
        return row;
      }),
      ruleProviders: ui.ruleProviders
    },
    infoGroup: !!ui.infoGroup,
    fullConfig: {
      base: ui.fullBase,
      tun: ui.fullBase === "mihomo" ? !!ui.fullTun : false,
      mixedPort: parseInt(String(ui.fullMixedPort || "").trim(), 10) || DEFAULT_FULL_CONFIG_PORT,
      allowLan: !!ui.fullAllowLan,
      ipv6: !!ui.fullIpv6,
      enhancedMode: ui.fullEnhancedMode,
      ...(dnsCnList.length ? { dnsCn: dnsCnList } : {}),
      ...(dnsForeignList.length ? { dnsForeign: dnsForeignList } : {})
    }
  };

  const includeNikki = opts?.includeNikki !== false;
  const effectiveNikki = opts?.nikkiOverride ?? ui.nikki;
  const nikkiEnabledFlag = opts?.forceNikkiEnabled ? true : !!effectiveNikki.enabled;

  if (includeNikki && (nikkiEnabledFlag || effectiveNikki.members.length > 0)) {
    const rawPort = String(effectiveNikki.dnsListenPort || "").trim();
    const parsedPort =
      rawPort === ""
        ? DEFAULT_NIKKI_DNS_PORT
        : /^-?\d+$/.test(rawPort)
          ? parseInt(rawPort, 10)
          : rawPort;
    project.nikki = {
      enabled: nikkiEnabledFlag,
      profileMode: effectiveNikki.profileMode,
      proxyMode: effectiveNikki.proxyMode,
      dnsListenPort: parsedPort,
      ipv6: !!effectiveNikki.ipv6,
      routerProxy: !!effectiveNikki.routerProxy,
      disableFlowOffload: !!effectiveNikki.disableFlowOffload,
      lowMemory: !!effectiveNikki.lowMemory,
      fallbackAction: effectiveNikki.fallbackAction,
      profileFileName: effectiveNikki.profileFileName.trim() || DEFAULT_NIKKI_PROFILE_FILE,
      members: effectiveNikki.members.map((m) => {
        const cleanImported = cloneStripNikki(m.importedProject);
        return {
          id: m.id.trim(),
          name: m.name.trim(),
          role: m.role,
          enabled: !!m.enabled,
          devices: m.devices.map((d) => ({
            name: d.name.trim(),
            ip: d.ip.trim(),
            mac: d.mac.trim(),
            staticDhcp: !!d.staticDhcp
          })),
          providers: m.providers.map((pid) => pid.trim()).filter(Boolean),
          groupPreset:
            m.role === "owner" ? "owner-full" : m.groupPreset === "regions" ? "regions" : "simple",
          rulePreset: m.role === "owner" ? "owner-full" : m.rulePreset,
          includeDirectToggle: !!m.includeDirectToggle,
          ...(m.sourceProfileId?.trim() ? { sourceProfileId: m.sourceProfileId.trim() } : {}),
          ...(m.sourceProfileName?.trim() ? { sourceProfileName: m.sourceProfileName.trim() } : {}),
          ...(cleanImported
            ? { importMode: m.importMode === "providers-only" ? "providers-only" : "full" }
            : {}),
          ...(cleanImported ? { importedProject: cleanImported } : {})
        };
      })
    };
  }

  return { project, badAdvancedErrors };
}

export function extractNormalizedProjectSnapshot(raw: unknown): Record<string, unknown> | null {
  if (!isPlainObject(raw)) return null;
  // Already a Mihomo Forge project.json (regions is array) -> normalize directly to keep ruleSource etc.
  if (Array.isArray(raw.regions)) {
    const clean = cloneStripNikki(raw);
    if (!clean) return null;
    const normalized = normalizeProject(clean);
    delete normalized.nikki;
    return normalized;
  }
  // Draft snapshot saved in ProfileStore (regions is boolean map) -> hydrate then assemble
  const hydrated = hydrateUiState(raw);
  if (!hydrated) return null;
  const { project } = assembleProjectFromUi(hydrated);
  if (raw.ruleSource !== undefined) project.ruleSource = raw.ruleSource;
  delete project.nikki;
  const normalized = normalizeProject(project);
  delete normalized.nikki;
  return normalized;
}

function loadInitialProfileStore(): { store: ProfileStore; ui: UiProjectState } {
  let store: ProfileStore | null = null;
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.v === 1 && Array.isArray(parsed.items) && parsed.items.length > 0) {
        store = parsed as ProfileStore;
      }
    }
  } catch {
    /* ignore */
  }
  let legacy: Record<string, unknown> | null = null;
  try {
    const rawDraft = localStorage.getItem(STORAGE_KEY);
    if (rawDraft) {
      const p = JSON.parse(rawDraft);
      if (isPlainObject(p)) legacy = p;
    }
  } catch {
    /* ignore */
  }
  if (!store) {
    store = {
      v: 1,
      activeId: "default",
      items: [
        {
          id: "default",
          name: "默认方案",
          data: legacy,
          updatedAt: String((legacy && legacy.savedAt) || new Date().toISOString())
        }
      ]
    };
  }
  const active =
    store.items.find((x) => x.id === store!.activeId) || store.items[0];
  store.activeId = active ? active.id : "default";
  const ui = (active?.data ? hydrateUiState(active.data) : null) || createFreshUi();
  return { store, ui };
}

function reconcileOwnerProviders(nikki: UiNikkiConfig, baseUi: UiProjectState): UiNikkiConfig {
  const valid = new Set(baseUi.providers.map((p) => p.id.trim()).filter(Boolean));
  if (baseUi.customNodes.length > 0) valid.add("p_custom");
  const all = Array.from(valid);
  return {
    ...nikki,
    members: nikki.members.map((m) => {
      if (m.role !== "owner") return m;
      const kept = m.providers.filter((pid) => valid.has(pid));
      return { ...m, providers: kept.length > 0 ? kept : all };
    })
  };
}

function hydrateNikkiWorkspace(
  raw: unknown,
  fallbackStore: ProfileStore,
  fallbackUi: UiProjectState
): NikkiWorkspaceStore | null {
  if (!isPlainObject(raw)) return null;
  const rawNikki = isPlainObject(raw.nikki) ? raw.nikki : null;
  if (!rawNikki) return null;

  const rawOwnerId = typeof raw.ownerProfileId === "string" ? raw.ownerProfileId.trim() : "";
  const validOwner = fallbackStore.items.find((x) => x.id === rawOwnerId);
  const ownerProfileId = validOwner ? validOwner.id : fallbackStore.activeId;

  const cleanSnapshot = cloneStripNikki(raw.ownerPulledSnapshot);
  const ownerSourceMode: NikkiOwnerSourceMode =
    raw.ownerSourceMode === "pulled-snapshot" && cleanSnapshot ? "pulled-snapshot" : "profile-ref";

  const ownerUi =
    ownerSourceMode === "pulled-snapshot" && cleanSnapshot
      ? hydrateUiState(cleanSnapshot) || fallbackUi
      : ownerProfileId === fallbackStore.activeId
        ? fallbackUi
        : (validOwner?.data ? hydrateUiState(validOwner.data) : null) || fallbackUi;

  return {
    v: 1,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    ownerProfileId,
    ownerSourceMode,
    ownerPulledSnapshot: cleanSnapshot || null,
    nikki: hydrateNikkiConfig(rawNikki, ownerUi.providers, ownerUi.customNodes)
  };
}

function migrateLegacyNikkiWorkspace(
  store: ProfileStore,
  activeUi: UiProjectState
): NikkiWorkspaceStore {
  // 优先从当前方案或历史上含 Nikki 成员/设备的旧客户端方案中迁移一次，零丢失升级
  let bestOwnerId = store.activeId;
  let bestNikki: UiNikkiConfig | null = null;

  const hasMeaningfulNikki = (n: UiNikkiConfig) =>
    n.enabled ||
    n.members.length > 1 ||
    n.members.some((m) => m.devices.length > 0 || Boolean(m.importedProject));

  if (hasMeaningfulNikki(activeUi.nikki)) {
    bestNikki = activeUi.nikki;
  } else {
    for (const item of store.items) {
      if (!item.data || !isPlainObject(item.data.nikki)) continue;
      const hydrated = hydrateUiState(item.data);
      if (hydrated && hasMeaningfulNikki(hydrated.nikki)) {
        bestOwnerId = item.id;
        bestNikki = hydrated.nikki;
        break;
      }
    }
  }

  return {
    v: 1,
    updatedAt: new Date().toISOString(),
    ownerProfileId: bestOwnerId,
    ownerSourceMode: "profile-ref",
    ownerPulledSnapshot: null,
    nikki:
      bestNikki ||
      hydrateNikkiConfig(DEFAULT_NIKKI_CONFIG, activeUi.providers, activeUi.customNodes)
  };
}

function loadInitialNikkiWorkspace(
  store: ProfileStore,
  activeUi: UiProjectState
): NikkiWorkspaceStore {
  try {
    const raw = localStorage.getItem(NIKKI_WORKSPACE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const hydrated = hydrateNikkiWorkspace(parsed, store, activeUi);
      if (hydrated) return hydrated;
    }
  } catch {
    /* ignore */
  }
  return migrateLegacyNikkiWorkspace(store, activeUi);
}

export interface RegexOpenRequest {
  kind: "region" | "customGroup" | "provider";
  index?: number;
  code?: string;
  field?: "filter" | "excludeFilter";
  label: string;
  value: string;
  appendAvailable?: boolean;
  defaultBase?: string;
}

interface ForgeContextValue {
  hasBridge: boolean;
  ui: UiProjectState;
  profileStore: ProfileStore;
  activeProfileId: string;
  activeProfile: ProfileItem;
  fetchedSubs: Record<string, FetchedSubEntry>;
  fetchSettings: FetchSettings;
  fetchInFlight: Record<string, boolean>;
  desktopDataDir: string;
  desktopMihomoPath: string;
  desktopMihomoOutput: { ok: boolean | null; text: string };
  desktopExportPath: string;
  desktopExportOutput: { ok: boolean | null; text: string };

  appMode: AppMode;
  setAppMode: (mode: AppMode) => void;
  activeNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  activeOutTab: OutputTabKey;
  setActiveOutTab: (tab: OutputTabKey) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;

  themeMode: ThemeMode;
  themeSeed: string;
  reducedMotion: boolean;
  setTheme: (seedHex: string, mode: ThemeMode, origin?: { x: number; y: number }) => void;
  setReducedMotion: (val: boolean) => void;

  assembled: ReturnType<typeof assembleProjectFromUi>;
  validation: { errors: string[]; warnings: string[]; ok: boolean };
  liveNodePool: LiveNodeEntry[];
  liveClassification: ReturnType<typeof simulateNodeClassification> | null;
  regionLiveCounts: Record<string, number>;
  otherLiveCount: number | null;
  generated: GeneratedArtifacts | null;
  dirty: boolean;

  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;

  regexRequest: RegexOpenRequest | null;
  openRegex: (req: RegexOpenRequest) => void;
  closeRegex: () => void;

  updateUi: (updater: (prev: UiProjectState) => UiProjectState) => void;
  replaceUi: (next: UiProjectState, opts?: { clearGen?: boolean; saveImmediate?: boolean }) => void;
  generate: (opts?: { navigateToExport?: boolean }) => boolean;

  // Providers & Nodes helpers
  addProvider: () => number;
  updateProvider: (index: number, patch: Partial<UiProvider>) => void;
  removeProvider: (index: number) => void;
  cloneProvider: (index: number) => void;
  moveProvider: (index: number, dir: -1 | 1) => void;
  renumberProviders: () => void;
  toggleCarrierProvider: (index: number) => void;
  setFetchSettings: (patch: Partial<FetchSettings>) => void;
  fetchProvider: (index: number) => void;
  fetchAllProviders: () => void;
  syncProviderExtraHosts: (index: number) => void;
  clearProviderExtraHosts: (index: number) => void;
  syncProviderExtraProxyDns: (index: number) => void;
  clearProviderExtraProxyDns: (index: number) => void;

  // Custom Nodes helpers
  addCustomNode: () => number;
  updateCustomNode: (index: number, patch: Partial<UiCustomNode>) => void;
  removeCustomNode: (index: number) => void;
  cloneCustomNode: (index: number) => void;
  importCustomNodes: (nodes: Record<string, unknown>[], replace?: boolean) => void;

  // Custom Groups helpers
  addCustomGroup: (initial?: Partial<UiCustomGroup>) => number;
  updateCustomGroup: (index: number, patch: Partial<UiCustomGroup>) => void;
  removeCustomGroup: (index: number) => void;
  cloneCustomGroup: (index: number) => void;
  moveCustomGroup: (index: number, dir: -1 | 1) => void;

  // Nikki router & multi-user helpers (standalone nikki-workspace.json, read-only reference to client profile)
  nikkiWorkspace: NikkiWorkspaceStore;
  nikki: UiNikkiConfig;
  nikkiOwnerUi: UiProjectState;
  nikkiOwnerProfile: ProfileItem | null;
  nikkiAssembled: ReturnType<typeof assembleProjectFromUi>;
  setNikkiOwnerProfileId: (profileId: string) => void;
  setNikkiOwnerSourceMode: (mode: NikkiOwnerSourceMode) => void;
  clearNikkiPulledSnapshot: () => void;
  exportNikkiProjectJson: (useActiveClient?: boolean) => string;
  importNikkiWorkspaceJson: (raw: unknown) => { ok: boolean; error?: string };
  nikkiCarrierYaml: CarrierYamlCache | null;
  hasFetchedCarrierRaw: boolean;
  updateNikki: (patch: Partial<UiNikkiConfig>) => void;
  setNikkiEnabled: (enabled: boolean) => void;
  addNikkiMember: () => number;
  updateNikkiMember: (index: number, patch: Partial<UiNikkiMember>) => void;
  moveNikkiDevice: (fromMemberIndex: number, deviceIndex: number, toMemberIndex: number) => void;
  removeNikkiMember: (index: number) => void;
  addMemberFromLocalProfile: (profileId: string, importMode?: NikkiMemberImportMode) => number;
  importLocalProfileToMember: (
    memberRef: number | string,
    profileId: string,
    importMode?: NikkiMemberImportMode
  ) => boolean;
  syncMemberFromLocalProfile: (memberRef: number | string) => boolean;
  importJsonFileToMember: (
    memberRef: number | string | null,
    rawJson: unknown,
    fileName: string,
    importMode?: NikkiMemberImportMode
  ) => { ok: boolean; index?: number; error?: string };
  clearMemberImportedProfile: (memberRef: number | string) => void;
  setNikkiCarrierYamlFile: (name: string, content: string) => void;
  useFetchedCarrierYaml: () => void;
  clearNikkiCarrierYaml: () => void;

  // Profiles helpers
  switchProfile: (id: string) => void;
  createProfile: (cloneCurrent: boolean, name?: string) => void;
  renameProfile: (id: string, name: string) => void;
  deleteProfile: (id: string) => void;
  importProjectJson: (raw: unknown) => { ok: boolean; error?: string };
  resetProject: () => void;

  // Desktop bridge actions
  openDesktopDataDir: () => void;
  pickDesktopMihomo: () => void;
  runDesktopMihomoVerify: () => void;
  pickDesktopExportPath: (tab?: OutputTabKey) => void;
  runDesktopExportOverwrite: (tab?: OutputTabKey) => void;

  // Router direct SSH bridge state & actions (v1.3.0 — secrets NEVER persisted in web/workspace JSON)
  routerConnectOpen: boolean;
  setRouterConnectOpen: (open: boolean) => void;
  routerConfig: RouterConnConfig;
  routerSecret: RouterEphemeralSecret;
  routerHealth: RouterHealthInfo | null;
  routerConnected: boolean;
  routerTesting: boolean;
  routerTestError: string;
  routerFingerprintPrompt: RouterFingerprintPrompt | null;
  routerDevices: RouterDeviceEntry[];
  routerDevicesLoading: boolean;
  routerDevicesError: string;
  routerPullLoading: boolean;
  routerPullError: string;
  routerPullPayload: RouterPullPayload | null;
  routerPullParsed: ParsedPulledNikkiState | null;
  routerPushState: RouterPushState;
  updateRouterConfigDraft: (patch: Partial<RouterConnConfig>) => void;
  updateRouterSecret: (patch: Partial<RouterEphemeralSecret>) => void;
  saveRouterConfig: (
    patch?: Partial<RouterConnConfig>,
    opts?: { clearSavedSecret?: boolean; silent?: boolean }
  ) => void;
  pickRouterKey: () => void;
  testRouterConnection: (override?: Partial<RouterConnConfig>) => void;
  confirmRouterFingerprint: (trust: boolean) => void;
  fetchRouterDevices: () => void;
  pullRouterConfig: () => void;
  clearRouterPullState: () => void;
  applyPulledRouterState: (
    parsed: ParsedPulledNikkiState,
    opts: {
      mode: "update-current" | "new-profile";
      syncOwnerProject?: boolean;
      newProfileName?: string;
    }
  ) => void;
  pushRouterDeploy: (options: RouterPushOptions) => boolean;
  rollbackRouterDeploy: (backupId?: string) => void;
  resetRouterPushState: () => void;

  // Router-native edition state & actions (0 NAND wear auto-save, LuCI auth, snapshots)
  isRouterEdition: boolean;
  routerWorkspaceDirty: boolean;
  routerWorkspaceSaving: boolean;
  routerWorkspaceSavedAt: string;
  routerBackups: RouterBackupEntryWire[];
  routerAuthRequired: { message: string; loginUrl: string } | null;
  saveWorkspaceToRouter: () => void;
}

const DEFAULT_ROUTER_CONFIG: RouterConnConfig = {
  host: "192.168.10.1",
  port: 22,
  username: "root",
  authMode: "password",
  keyPath: "",
  rememberSecret: true,
  hasSavedSecret: false,
  trustedFingerprint: ""
};

function createIdlePushStages(): RouterPushState["stages"] {
  return {
    backup: { status: "idle", message: "" },
    upload: { status: "idle", message: "" },
    precheck: { status: "idle", message: "" },
    apply: { status: "idle", message: "" },
    verify: { status: "idle", message: "" }
  };
}

function createInitialPushState(lastBackupId = ""): RouterPushState {
  return {
    inFlight: false,
    stages: createIdlePushStages(),
    result: null,
    lastBackupId,
    rollingBack: false,
    rollbackResult: null
  };
}

const ForgeContext = createContext<ForgeContextValue | null>(null);

export const ForgeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialRef = useRef<{
    store: ProfileStore;
    ui: UiProjectState;
    nikkiWs: NikkiWorkspaceStore;
  } | null>(null);
  if (!initialRef.current) {
    const loaded = loadInitialProfileStore();
    initialRef.current = {
      ...loaded,
      nikkiWs: loadInitialNikkiWorkspace(loaded.store, loaded.ui)
    };
  }

  const hostBridge = useMemo(() => (__ROUTER_EDITION__ ? true : hasHostBridge()), []);
  const hasBridge = __ROUTER_EDITION__ || hostBridge;
  const [ui, setUi] = useState<UiProjectState>(initialRef.current.ui);
  const [profileStore, setProfileStore] = useState<ProfileStore>(initialRef.current.store);
  const [nikkiWorkspace, setNikkiWorkspace] = useState<NikkiWorkspaceStore>(
    initialRef.current.nikkiWs
  );
  const [fetchedSubs, setFetchedSubs] = useState<Record<string, FetchedSubEntry>>({});
  const [fetchSettings, setFetchSettingsState] = useState<FetchSettings>({
    proxyMode: __ROUTER_EDITION__ ? "local-cache" : "system",
    proxyUrl: __ROUTER_EDITION__ ? "" : "http://127.0.0.1:7897"
  });
  const [fetchInFlight, setFetchInFlight] = useState<Record<string, boolean>>({});
  const [desktopDataDir, setDesktopDataDir] = useState("");
  const [desktopMihomoPath, setDesktopMihomoPath] = __ROUTER_EDITION__
    ? (["", NOOP as React.Dispatch<React.SetStateAction<string>>] as const)
    : useState("");
  const [desktopMihomoOutput, setDesktopMihomoOutput] = useState<{ ok: boolean | null; text: string }>({
    ok: null,
    text: ""
  });
  const [desktopExportPath, setDesktopExportPath] = __ROUTER_EDITION__
    ? (["", NOOP as React.Dispatch<React.SetStateAction<string>>] as const)
    : useState("");
  const [desktopExportOutput, setDesktopExportOutput] = __ROUTER_EDITION__
    ? ([
        EMPTY_EXPORT_OUTPUT,
        NOOP as React.Dispatch<React.SetStateAction<{ ok: boolean | null; text: string }>>
      ] as const)
    : useState<{ ok: boolean | null; text: string }>({
        ok: null,
        text: ""
      });

  const [appMode, setAppModeState] = __ROUTER_EDITION__
    ? (["nikki" as AppMode, NOOP as React.Dispatch<React.SetStateAction<AppMode>>] as const)
    : useState<AppMode>(() => {
        try {
          const saved = localStorage.getItem(APP_MODE_KEY);
          if (saved === "nikki" || saved === "standard") return saved;
        } catch {
          /* ignore */
        }
        return "standard";
      });
  const [activeNav, setActiveNav] = useState<NavSection>(() => {
    if (__ROUTER_EDITION__) return "sources";
    try {
      return localStorage.getItem(APP_MODE_KEY) === "nikki" ? "nikki-members" : "sources";
    } catch {
      return "sources";
    }
  });
  const [activeOutTab, setActiveOutTab] = useState<OutputTabKey>(() => {
    if (__ROUTER_EDITION__) return "nikki";
    try {
      return localStorage.getItem(APP_MODE_KEY) === "nikki" ? "nikki" : "full";
    } catch {
      return "full";
    }
  });
  const [commandPaletteOpen, setCommandPaletteOpen] = __ROUTER_EDITION__
    ? ([false, NOOP as React.Dispatch<React.SetStateAction<boolean>>] as const)
    : useState(false);
  const [routerWorkspaceDirty, setRouterWorkspaceDirty] = useState(() => {
    if (!__ROUTER_EDITION__) return false;
    try {
      return localStorage.getItem(ROUTER_DIRTY_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [routerWorkspaceSaving, setRouterWorkspaceSaving] = useState(false);
  const [routerWorkspaceSavedAt, setRouterWorkspaceSavedAt] = useState("");
  const [routerBackups, setRouterBackups] = useState<RouterBackupEntryWire[]>([]);
  const [routerAuthRequired, setRouterAuthRequired] = useState<{
    message: string;
    loginUrl: string;
  } | null>(null);
  const routerFetchQueueRef = useRef<number[]>([]);
  const workspaceLoadBlockedRef = useRef(false);
  const renamedFetchPidRef = useRef<Record<string, string>>({});
  const latestRouterTestReqRef = useRef("");
  const latestRouterDevicesReqRef = useRef("");
  const latestRouterPullReqRef = useRef("");

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const m = localStorage.getItem(THEME_MODE_KEY);
      if (m === "dark" || m === "light" || m === "system") return m;
    } catch {
      /* ignore */
    }
    return "light";
  });
  const [themeSeed, setThemeSeed] = __ROUTER_EDITION__
    ? ([DEFAULT_THEME_SEED, NOOP as React.Dispatch<React.SetStateAction<string>>] as const)
    : useState<string>(() => {
        try {
          return normalizeSeedHex(localStorage.getItem(THEME_SEED_KEY) || DEFAULT_THEME_SEED);
        } catch {
          return DEFAULT_THEME_SEED;
        }
      });
  const [reducedMotion, setReducedMotionState] = __ROUTER_EDITION__
    ? ([true, NOOP as React.Dispatch<React.SetStateAction<boolean>>] as const)
    : useState<boolean>(() => {
        try {
          return localStorage.getItem(REDUCED_MOTION_KEY) === "true";
        } catch {
          return false;
        }
      });

  const [generated, setGenerated] = useState<GeneratedArtifacts | null>(null);
  const [dirty, setDirty] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [regexRequest, setRegexRequest] = useState<RegexOpenRequest | null>(null);
  // In-memory only: raw fetched subscription payloads & active Nikki carrier YAML (never persisted to JSON)
  const [rawFetchedSubs, setRawFetchedSubs] = useState<Record<string, string>>({});
  const [nikkiCarrierYaml, setNikkiCarrierYaml] = useState<CarrierYamlCache | null>(null);

  // Router direct SSH state (secrets stay ephemeral in React state; DPAPI handled solely in desktop C#)
  const [routerConnectOpen, setRouterConnectOpen] = __ROUTER_EDITION__
    ? ([false, NOOP as React.Dispatch<React.SetStateAction<boolean>>] as const)
    : useState(false);
  const [routerConfig, setRouterConfig] = __ROUTER_EDITION__
    ? ([
        DEFAULT_ROUTER_CONFIG,
        NOOP as React.Dispatch<React.SetStateAction<RouterConnConfig>>
      ] as const)
    : useState<RouterConnConfig>(DEFAULT_ROUTER_CONFIG);
  const [routerSecret, setRouterSecret] = __ROUTER_EDITION__
    ? ([
        EMPTY_ROUTER_SECRET,
        NOOP as React.Dispatch<React.SetStateAction<RouterEphemeralSecret>>
      ] as const)
    : useState<RouterEphemeralSecret>({
        password: "",
        keyPassphrase: ""
      });
  const [routerHealth, setRouterHealth] = useState<RouterHealthInfo | null>(null);
  const [routerTesting, setRouterTesting] = useState(false);
  const [routerTestError, setRouterTestError] = useState("");
  const [routerFingerprintPrompt, setRouterFingerprintPrompt] = __ROUTER_EDITION__
    ? ([
        null as RouterFingerprintPrompt | null,
        NOOP as React.Dispatch<React.SetStateAction<RouterFingerprintPrompt | null>>
      ] as const)
    : useState<RouterFingerprintPrompt | null>(null);
  const [routerDevices, setRouterDevices] = useState<RouterDeviceEntry[]>([]);
  const [routerDevicesLoading, setRouterDevicesLoading] = useState(false);
  const [routerDevicesError, setRouterDevicesError] = useState("");
  const [routerPullLoading, setRouterPullLoading] = useState(false);
  const [routerPullError, setRouterPullError] = useState("");
  const [routerPullPayload, setRouterPullPayload] = useState<RouterPullPayload | null>(null);
  const [routerPullParsed, setRouterPullParsed] = useState<ParsedPulledNikkiState | null>(null);
  const [routerPushState, setRouterPushState] = useState<RouterPushState>(() =>
    createInitialPushState()
  );

  const fetchReqSeq = useRef(0);
  const routerReqSeq = useRef(0);
  const pendingRouterOpsRef = useRef<Record<string, DesktopOutboundMessage>>({});
  const nativeWorkspaceTimer = useRef<number>(0);
  const nativeCacheTimer = useRef<number>(0);

  // Refs synced cleanly for async callbacks & desktop listener
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const profileStoreRef = useRef(profileStore);
  profileStoreRef.current = profileStore;
  const nikkiWorkspaceRef = useRef(nikkiWorkspace);
  nikkiWorkspaceRef.current = nikkiWorkspace;
  const nativeNikkiTimer = useRef<number>(0);
  const fetchSettingsRef = useRef(fetchSettings);
  fetchSettingsRef.current = fetchSettings;
  const themeRef = useRef({ mode: themeMode, seed: themeSeed });
  themeRef.current = { mode: themeMode, seed: themeSeed };
  const fetchedSubsRef = useRef(fetchedSubs);
  fetchedSubsRef.current = fetchedSubs;
  const rawFetchedSubsRef = useRef(rawFetchedSubs);
  rawFetchedSubsRef.current = rawFetchedSubs;
  const nikkiCarrierYamlRef = useRef(nikkiCarrierYaml);
  nikkiCarrierYamlRef.current = nikkiCarrierYaml;
  const routerConfigRef = useRef(routerConfig);
  routerConfigRef.current = routerConfig;
  const routerSecretRef = useRef(routerSecret);
  routerSecretRef.current = routerSecret;
  const routerPushStateRef = useRef(routerPushState);
  routerPushStateRef.current = routerPushState;
  const generatedRef = useRef(generated);
  generatedRef.current = generated;
  const fetchInFlightRef = useRef(fetchInFlight);
  fetchInFlightRef.current = fetchInFlight;
  const commandPaletteOpenRef = useRef(commandPaletteOpen);
  commandPaletteOpenRef.current = commandPaletteOpen;

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastItem, "id">) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const persistNativeWorkspace = useCallback(
    (
      nextUi: UiProjectState,
      nextStore: ProfileStore,
      nextFetch: FetchSettings,
      nextTheme: { mode: ThemeMode; seed: string },
      immediate = false
    ) => {
      const snap = serializeDraftSnapshot(nextUi);
      const updatedStore: ProfileStore = {
        v: 1,
        activeId: nextStore.activeId,
        items: nextStore.items.map((it) =>
          it.id === nextStore.activeId
            ? { ...it, data: snap, updatedAt: String(snap.savedAt) }
            : it
        )
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
        localStorage.setItem(PROFILES_KEY, JSON.stringify(updatedStore));
      } catch {
        /* ignore */
      }

      if (!hasBridge) return;
      if (__ROUTER_EDITION__) {
        // 路由器专版保护 SPI-NAND 寿命：日常编辑仅暂存浏览器 localStorage，不自动写 /overlay
        try {
          localStorage.setItem(ROUTER_DIRTY_KEY, "1");
        } catch {
          /* ignore */
        }
        setRouterWorkspaceDirty(true);
        return;
      }
      if (nativeWorkspaceTimer.current) {
        window.clearTimeout(nativeWorkspaceTimer.current);
        nativeWorkspaceTimer.current = 0;
      }
      const send = () => {
        nativeWorkspaceTimer.current = 0;
        postHostMessage({
          type: "workspace-save",
          json: JSON.stringify({
            v: 1,
            updatedAt: new Date().toISOString(),
            theme: nextTheme.mode,
            themeSeed: nextTheme.seed,
            fetchSettings: nextFetch,
            profileStore: updatedStore,
            draft: snap
          })
        });
      };
      if (immediate) send();
      else nativeWorkspaceTimer.current = window.setTimeout(send, 320);
    },
    [hasBridge]
  );

  const persistNikkiWorkspace = useCallback(
    (nextWs: NikkiWorkspaceStore, immediate = false) => {
      const payload = serializeNikkiWorkspace(nextWs);
      try {
        localStorage.setItem(NIKKI_WORKSPACE_KEY, JSON.stringify(payload));
      } catch {
        /* ignore */
      }
      if (!hasBridge) return;
      if (__ROUTER_EDITION__) {
        try {
          localStorage.setItem(ROUTER_DIRTY_KEY, "1");
        } catch {
          /* ignore */
        }
        setRouterWorkspaceDirty(true);
        return;
      }
      if (nativeNikkiTimer.current) {
        window.clearTimeout(nativeNikkiTimer.current);
        nativeNikkiTimer.current = 0;
      }
      const send = () => {
        nativeNikkiTimer.current = 0;
        postHostMessage({
          type: "nikki-workspace-save",
          json: JSON.stringify(payload)
        });
      };
      if (immediate) send();
      else nativeNikkiTimer.current = window.setTimeout(send, 240);
    },
    [hasBridge]
  );

  const updateNikkiWorkspace = useCallback(
    (
      updater: (prev: NikkiWorkspaceStore) => NikkiWorkspaceStore,
      opts?: { saveImmediate?: boolean; clearGen?: boolean }
    ) => {
      const rawNext = updater(nikkiWorkspaceRef.current);
      const next: NikkiWorkspaceStore = {
        ...rawNext,
        v: 1,
        updatedAt: new Date().toISOString()
      };
      nikkiWorkspaceRef.current = next;
      setNikkiWorkspace(next);
      persistNikkiWorkspace(next, Boolean(opts?.saveImmediate));
      if (opts?.clearGen) {
        generatedRef.current = null;
        setGenerated(null);
      }
      setDirty(true);
    },
    [persistNikkiWorkspace]
  );

  const saveWorkspaceToRouter = useCallback(() => {
    if (!hasBridge) return;
    const snap = serializeDraftSnapshot(uiRef.current);
    const nextStore = profileStoreRef.current;
    const updatedStore: ProfileStore = {
      v: 1,
      activeId: nextStore.activeId,
      items: nextStore.items.map((it) =>
        it.id === nextStore.activeId
          ? { ...it, data: snap, updatedAt: String(snap.savedAt) }
          : it
      )
    };
    setRouterWorkspaceSaving(true);
    const sent = postHostMessage({
      type: "workspace-save",
      json: JSON.stringify({
        v: 1,
        updatedAt: new Date().toISOString(),
        theme: themeRef.current.mode,
        themeSeed: themeRef.current.seed,
        fetchSettings: fetchSettingsRef.current,
        profileStore: updatedStore,
        draft: snap,
        nikkiWorkspace: serializeNikkiWorkspace(nikkiWorkspaceRef.current)
      })
    });
    if (!sent) {
      setRouterWorkspaceSaving(false);
      pushToast({ level: "error", title: "保存工作区请求发送失败" });
    }
  }, [hasBridge, pushToast]);

  const persistNodeCache = useCallback(
    (subs: Record<string, FetchedSubEntry>, immediate = false) => {
      if (__ROUTER_EDITION__) {
        postHostMessage({
          type: "node-cache-save",
          json: JSON.stringify({
            v: 1,
            updatedAt: new Date().toISOString(),
            subs
          })
        });
        return;
      }
      if (!hasBridge) return;
      if (nativeCacheTimer.current) {
        window.clearTimeout(nativeCacheTimer.current);
        nativeCacheTimer.current = 0;
      }
      const send = () => {
        nativeCacheTimer.current = 0;
        postHostMessage({
          type: "node-cache-save",
          json: JSON.stringify({
            v: 1,
            updatedAt: new Date().toISOString(),
            subs
          })
        });
      };
      if (immediate) send();
      else nativeCacheTimer.current = window.setTimeout(send, 200);
    },
    [hasBridge]
  );

  const setTheme = useCallback(
    (seedHex: string, mode: ThemeMode, origin?: { x: number; y: number }) => {
      const safeSeed = __ROUTER_EDITION__ ? DEFAULT_THEME_SEED : normalizeSeedHex(seedHex);
      setThemeSeed(safeSeed);
      setThemeMode(mode);
      applyM3Theme(safeSeed, mode, origin, reducedMotion);
      persistNativeWorkspace(
        uiRef.current,
        profileStoreRef.current,
        fetchSettingsRef.current,
        { mode, seed: safeSeed }
      );
    },
    [persistNativeWorkspace, reducedMotion]
  );

  const setReducedMotion = useCallback((val: boolean) => {
    if (__ROUTER_EDITION__) return;
    setReducedMotionState(val);
    try {
      localStorage.setItem(REDUCED_MOTION_KEY, String(val));
    } catch {
      /* ignore */
    }
  }, []);

  // Apply M3 theme initially & follow OS color-scheme when mode === "system"
  useEffect(() => {
    applyM3Theme(themeSeed, themeMode);
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      if (themeRef.current.mode === "system") {
        applyM3Theme(themeRef.current.seed, "system");
      }
    };
    mq.addEventListener?.("change", listener);
    return () => mq.removeEventListener?.("change", listener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!__ROUTER_EDITION__ || !routerWorkspaceDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [routerWorkspaceDirty]);

  const updateUi = useCallback(
    (updater: (prev: UiProjectState) => UiProjectState) => {
      const next = updater(uiRef.current);
      uiRef.current = next;
      setUi(next);
      setDirty(true);
      persistNativeWorkspace(
        next,
        profileStoreRef.current,
        fetchSettingsRef.current,
        themeRef.current
      );
    },
    [persistNativeWorkspace]
  );

  const replaceUi = useCallback(
    (next: UiProjectState, opts?: { clearGen?: boolean; saveImmediate?: boolean }) => {
      uiRef.current = next;
      setUi(next);
      if (opts?.clearGen) {
        generatedRef.current = null;
        setGenerated(null);
        setDirty(false);
      } else {
        setDirty(true);
      }
      persistNativeWorkspace(
        next,
        profileStoreRef.current,
        fetchSettingsRef.current,
        themeRef.current,
        opts?.saveImmediate
      );
    },
    [persistNativeWorkspace]
  );

  // Host bridge subscription (Desktop WebView2 or Router uhttpd-mod-ucode)
  useEffect(() => {
    if (!hasBridge) return;
    const unsub = subscribeHostMessages((msg: DesktopInboundMessage) => {
      if (msg.type === "router-auth-required") {
        setRouterAuthRequired({
          message: msg.message || "LuCI 会话已过期，请重新登录路由器。",
          loginUrl: msg.loginUrl || "/cgi-bin/luci/"
        });
        return;
      }

      if (msg.type === "router-backups-loaded") {
        const list = Array.isArray(msg.backups) ? msg.backups : [];
        setRouterBackups(list);
        if (list.length > 0 && !routerPushStateRef.current.lastBackupId) {
          setRouterPushState((prev) =>
            prev.lastBackupId ? prev : { ...prev, lastBackupId: list[0].id }
          );
        }
        return;
      }

      if (msg.type === "router-workspace-saved") {
        setRouterWorkspaceSaving(false);
        if (msg.ok) {
          setRouterAuthRequired(null);
          try {
            localStorage.removeItem(ROUTER_DIRTY_KEY);
          } catch {
            /* ignore */
          }
          setRouterWorkspaceDirty(false);
          setRouterWorkspaceSavedAt(msg.savedAt || new Date().toISOString());
          pushToast({
            level: "ok",
            title: "已保存到路由器工作区",
            detail: msg.bytes ? `压缩写入 ${(msg.bytes / 1024).toFixed(1)} KB 至 /etc/mihomo-forge` : undefined
          });
        }
        return;
      }

      if (msg.type === "workspace-loaded") {
        if (__ROUTER_EDITION__) setRouterAuthRequired(null);
        const dataDir = String(msg.dataDir || "").trim();
        setDesktopDataDir(dataDir);

        if (msg.nodeCacheJson) {
          try {
            const parsed = JSON.parse(msg.nodeCacheJson);
            const subs = isPlainObject(parsed?.subs)
              ? parsed.subs
              : isPlainObject(parsed)
                ? parsed
                : null;
            if (subs) {
              const clean: Record<string, FetchedSubEntry> = {};
              for (const k of Object.keys(subs)) {
                if (isPlainObject(subs[k])) {
                  const rec = subs[k] as Record<string, unknown>;
                  const hasCustomHosts =
                    typeof rec.hasCustomHosts === "boolean"
                      ? rec.hasCustomHosts
                      : Number(rec.hostsCount || 0) > 0;
                  const hasCustomProxyDns =
                    typeof rec.hasCustomProxyDns === "boolean"
                      ? rec.hasCustomProxyDns
                      : Number(rec.proxyDnsCount || 0) > 0;
                  const normalizedNodes = Array.isArray(rec.nodes)
                    ? rec.nodes.map((item) => {
                        if (!item || typeof item !== "object") return item;
                        const nodeItem = item as { name?: unknown; type?: unknown };
                        const orig = String(nodeItem.name || "");
                        const decoded = decodeLegacyUnicodeEscapes(orig);
                        return decoded !== orig ? { ...nodeItem, name: decoded } : item;
                      })
                    : [];
                  clean[k] = {
                    ...(rec as unknown as FetchedSubEntry),
                    nodes: normalizedNodes as FetchedSubEntry["nodes"],
                    hasCustomHosts,
                    hasCustomProxyDns
                  };
                }
              }
              fetchedSubsRef.current = clean;
              setFetchedSubs(clean);
            }
          } catch {
            /* ignore */
          }
        }

        const rawWs = String(msg.workspaceJson || "").trim();
        const rawNikkiWs = String(msg.nikkiWorkspaceJson || "").trim();
        let loadedStore = profileStoreRef.current;
        let loadedUi = uiRef.current;
        let embeddedNikkiRaw: unknown = null;

        let hasLocalRouterDraft = false;
        if (__ROUTER_EDITION__) {
          try {
            hasLocalRouterDraft = localStorage.getItem(ROUTER_DIRTY_KEY) === "1";
          } catch {
            hasLocalRouterDraft = false;
          }
        }
        if (__ROUTER_EDITION__ && hasLocalRouterDraft) {
          setRouterWorkspaceDirty(true);
          pushToast({
            level: "info",
            title: "已保留浏览器未保存草稿",
            detail: "尚未覆盖路由器闪存中的旧副本，确认无误后请点击「保存到路由器」。"
          });
          return;
        }

        if (!rawWs) {
          if (!__ROUTER_EDITION__) {
            // 桌面端首次迁移 localStorage -> workspace.json（若读盘曾出错则严禁空迁移覆写）
            if (!workspaceLoadBlockedRef.current) {
              persistNativeWorkspace(
                uiRef.current,
                profileStoreRef.current,
                fetchSettingsRef.current,
                themeRef.current,
                true
              );
            }
          } else {
            setRouterWorkspaceDirty(false);
          }
        } else {
          try {
            const ws = JSON.parse(rawWs);
            if (isPlainObject(ws)) {
              embeddedNikkiRaw = ws.nikkiWorkspace ?? null;
              const nextMode =
                ws.theme === "dark" || ws.theme === "light" || ws.theme === "system"
                  ? ws.theme
                  : themeRef.current.mode;
              const nextSeed = __ROUTER_EDITION__
                ? DEFAULT_THEME_SEED
                : ws.themeSeed
                  ? normalizeSeedHex(ws.themeSeed)
                  : themeRef.current.seed;
              setThemeMode(nextMode);
              setThemeSeed(nextSeed);
              applyM3Theme(nextSeed, nextMode);

              if (isPlainObject(ws.fetchSettings)) {
                const pm = ws.fetchSettings.proxyMode;
                const pu = String(ws.fetchSettings.proxyUrl || "").trim();
                const resolvedProxyMode: FetchSettings["proxyMode"] = __ROUTER_EDITION__
                  ? pm === "direct" || pm === "custom" || pm === "local-cache" || pm === "nikki"
                    ? pm
                    : "local-cache"
                  : pm === "direct" || pm === "custom" || pm === "system"
                    ? pm
                    : "system";
                setFetchSettingsState((prev) => ({
                  proxyMode: resolvedProxyMode,
                  proxyUrl: pu || prev.proxyUrl
                }));
              }

              if (
                isPlainObject(ws.profileStore) &&
                ws.profileStore.v === 1 &&
                Array.isArray(ws.profileStore.items) &&
                ws.profileStore.items.length > 0
              ) {
                loadedStore = ws.profileStore as unknown as ProfileStore;
                setProfileStore(loadedStore);
                profileStoreRef.current = loadedStore;
                try {
                  localStorage.setItem(PROFILES_KEY, JSON.stringify(loadedStore));
                } catch {
                  /* ignore */
                }
              }
              const active =
                loadedStore.items.find((it) => it.id === loadedStore.activeId) || loadedStore.items[0];
              const draft = active?.data || ws.draft;
              const restored = hydrateUiState(draft);
              if (restored) {
                loadedUi = restored;
                setUi(restored);
                uiRef.current = restored;
                generatedRef.current = null;
                setGenerated(null);
                setDirty(false);
                try {
                  localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeDraftSnapshot(restored)));
                } catch {
                  /* ignore */
                }
                pushToast({
                  level: "ok",
                  title: "已从本机工作区恢复配置",
                  detail: dataDir ? `目录：${dataDir}` : undefined
                });
              }
            }
          } catch {
            /* ignore */
          }
        }

        // 加载独立 Nikki 配置文件（桌面端 nikki-workspace.json / 路由器端 embedded nikkiWorkspace），缺失时从旧数据无损迁移
        let restoredNikkiWs: NikkiWorkspaceStore | null = null;
        if (!__ROUTER_EDITION__ && rawNikkiWs) {
          try {
            restoredNikkiWs = hydrateNikkiWorkspace(JSON.parse(rawNikkiWs), loadedStore, loadedUi);
          } catch {
            /* ignore */
          }
        }
        if (!restoredNikkiWs && embeddedNikkiRaw) {
          restoredNikkiWs = hydrateNikkiWorkspace(embeddedNikkiRaw, loadedStore, loadedUi);
        }
        if (restoredNikkiWs) {
          setNikkiWorkspace(restoredNikkiWs);
          nikkiWorkspaceRef.current = restoredNikkiWs;
          try {
            localStorage.setItem(
              NIKKI_WORKSPACE_KEY,
              JSON.stringify(serializeNikkiWorkspace(restoredNikkiWs))
            );
          } catch {
            /* ignore */
          }
        } else if (
          shouldPreserveLocalNikkiWorkspace({
            isRouterEdition: __ROUTER_EDITION__,
            rawWs,
            rawNikkiWs,
            workspaceLoadBlocked: workspaceLoadBlockedRef.current
          })
        ) {
          // 路由器端首次未写入闪存或桌面端读盘出错时，保留本地已加载的 nikkiWorkspace，绝不重置清空
        } else {
          const migrated = migrateLegacyNikkiWorkspace(loadedStore, loadedUi);
          setNikkiWorkspace(migrated);
          nikkiWorkspaceRef.current = migrated;
          if (!__ROUTER_EDITION__) {
            if (!workspaceLoadBlockedRef.current) {
              persistNikkiWorkspace(migrated, true);
            }
          } else {
            try {
              localStorage.setItem(
                NIKKI_WORKSPACE_KEY,
                JSON.stringify(serializeNikkiWorkspace(migrated))
              );
            } catch {
              /* ignore */
            }
          }
        }
        return;
      }

      if (msg.type === "workspace-error") {
        const detail = String(msg.error || msg.message || "读取或写入失败");
        if (msg.error) {
          workspaceLoadBlockedRef.current = true;
        }
        pushToast({
          level: "error",
          title: msg.error ? "读取本机工作区失败（已阻止覆写）" : "本机工作区读写失败",
          detail
        });
        return;
      }

      if (msg.type === "sub-fetch-result") {
        const rawPid = String(msg.providerId || "").trim();
        let pid = rawPid;
        const visitedPids = new Set<string>();
        while (pid && renamedFetchPidRef.current[pid] && !visitedPids.has(pid)) {
          visitedPids.add(pid);
          const mapped = renamedFetchPidRef.current[pid];
          delete renamedFetchPidRef.current[pid];
          pid = mapped;
        }
        if (rawPid || pid) {
          setFetchInFlight((prev) => {
            const copy = { ...prev };
            if (rawPid) delete copy[rawPid];
            if (pid) delete copy[pid];
            fetchInFlightRef.current = copy;
            return copy;
          });
        }
        if (__ROUTER_EDITION__ && routerFetchQueueRef.current.length > 0) {
          while (routerFetchQueueRef.current.length > 0) {
            const nextIdx = routerFetchQueueRef.current.shift();
            if (typeof nextIdx !== "number") continue;
            const nextProv = uiRef.current.providers[nextIdx];
            const nextPid = nextProv?.id.trim() || "";
            const nextUrl = nextProv?.url.trim() || "";
            if (!nextProv || !nextUrl) continue;
            const nextInFlight = { ...fetchInFlightRef.current, [nextPid]: true };
            fetchInFlightRef.current = nextInFlight;
            setFetchInFlight(nextInFlight);
            const nextReqId = `fetch-${++fetchReqSeq.current}-${Date.now()}`;
            const sent = postHostMessage({
              type: "sub-fetch",
              requestId: nextReqId,
              providerId: nextPid,
              url: nextUrl,
              ua: nextProv.ua.trim() || "clash-verge/v2.0.0",
              proxyMode: fetchSettingsRef.current.proxyMode,
              proxyUrl: fetchSettingsRef.current.proxyUrl || ""
            });
            if (sent) break;
            const cleared = { ...fetchInFlightRef.current };
            delete cleared[nextPid];
            fetchInFlightRef.current = cleared;
            setFetchInFlight(cleared);
          }
        }
        const prov = uiRef.current.providers.find((p) => p.id.trim() === pid);
        const pname = prov?.name?.trim() || pid;

        if (!msg.ok) {
          const errMsg = String(msg.error || `HTTP ${msg.httpStatus || 0}`);
          if (pid) {
            const nextSubs: Record<string, FetchedSubEntry> = {
              ...fetchedSubsRef.current,
              [pid]: {
                ok: false,
                fetchedAt: new Date().toISOString(),
                httpStatus: msg.httpStatus || 0,
                elapsedMs: msg.elapsedMs || 0,
                nodeCount: 0,
                nodes: [],
                hosts: {},
                hostsCount: 0,
                hasLoopbackProxyDns: false,
                hasCustomHosts: false,
                protocolCounts: {},
                proxyDnsPolicy: {},
                proxyDnsCount: 0,
                hasCustomProxyDns: false,
                proxyDnsDirectDomains: [],
                userinfo: msg.userinfo || null,
                error: errMsg
              }
            };
            fetchedSubsRef.current = nextSubs;
            setFetchedSubs(nextSubs);
            persistNodeCache(nextSubs, true);
          }
          pushToast({
            level: "error",
            title: `订阅拉取失败：${pname}`,
            detail: `${errMsg}（若代理冲突可在「拉取网络」切到「直连」）`
          });
          return;
        }

        const rawContent = String(msg.content || "");
        const parsed = inspectSubscriptionPayload(rawContent);
        const entry: FetchedSubEntry = {
          ok: true,
          fetchedAt: new Date().toISOString(),
          httpStatus: msg.httpStatus || 200,
          elapsedMs: msg.elapsedMs || 0,
          nodeCount: parsed.nodes.length,
          nodes: parsed.nodes,
          hosts: parsed.hosts as ExtraHostsMap,
          hostsCount: parsed.hostsCount,
          hasLoopbackProxyDns: parsed.hasLoopbackProxyDns,
          hasCustomHosts: parsed.hasCustomHosts,
          protocolCounts: parsed.protocolCounts,
          proxyDnsPolicy: parsed.proxyDnsPolicy,
          proxyDnsCount: parsed.proxyDnsCount,
          hasCustomProxyDns: parsed.hasCustomProxyDns,
          proxyDnsDirectDomains: parsed.proxyDnsDirectDomains,
          userinfo: msg.userinfo || null,
          error: ""
        };
        if (pid) {
          const nextSubs = { ...fetchedSubsRef.current, [pid]: entry };
          fetchedSubsRef.current = nextSubs;
          setFetchedSubs(nextSubs);
          persistNodeCache(nextSubs, true);
          if (rawContent.trim()) {
            const nextRaw = { ...rawFetchedSubsRef.current, [pid]: rawContent };
            rawFetchedSubsRef.current = nextRaw;
            setRawFetchedSubs(nextRaw);
            const ownerCarrierId = nikkiOwnerUiRef.current.carrierProvider.trim();
            const ownerCarrierProv = ownerCarrierId
              ? nikkiOwnerUiRef.current.providers.find((p) => p.id.trim() === ownerCarrierId)
              : undefined;
            const matchesOwnerCarrier =
              Boolean(ownerCarrierId && ownerCarrierId === pid) &&
              (!prov?.url?.trim() ||
                !ownerCarrierProv?.url?.trim() ||
                prov.url.trim() === ownerCarrierProv.url.trim());
            if (matchesOwnerCarrier && nikkiCarrierYamlRef.current?.source !== "file") {
              setNikkiCarrierYaml({
                source: "fetched",
                name: pname,
                providerId: pid,
                content: rawContent,
                updatedAt: new Date().toISOString()
              });
            }
          }
        }

        const carrierId = uiRef.current.carrierProvider.trim();
        const hasSpecial = entry.hasCustomHosts || Boolean(entry.hasCustomProxyDns);
        if (hasSpecial && carrierId && carrierId !== pid) {
          const tags: string[] = [];
          const actions: string[] = [];
          if (entry.hasCustomHosts) {
            tags.push(`自定义 hosts (${entry.hostsCount} 条)`);
            actions.push("「同步 hosts」");
          }
          if (entry.hasCustomProxyDns) {
            tags.push(`专属 DNS (${entry.proxyDnsCount ?? 0} 条)`);
            actions.push("「同步专属 DNS」");
          }
          pushToast({
            level: "warn",
            title: `检测到${tags.join("与")}：${pname}（${entry.nodeCount} 节点）`,
            detail: `请点击该订阅${actions.join("、")}即可与主订阅 ${carrierId} 合并生效。`
          });
        } else if (hasSpecial && !carrierId) {
          const features: string[] = [];
          if (entry.hasCustomHosts) features.push(`${entry.hostsCount} 条 hosts`);
          if (entry.hasCustomProxyDns) features.push(`${entry.proxyDnsCount ?? 0} 条专属 DNS`);
          pushToast({
            level: "ok",
            title: `已拉取 ${pname}（${entry.nodeCount} 节点 · 含特殊解析）`,
            detail: `含 ${features.join("、")}；可设为主订阅保留原 DNS/hosts，或作为副订阅一键同步后与主订阅合并。`
          });
        } else {
          const uiBrief = formatUserinfoSummary(entry.userinfo);
          pushToast({
            level: "ok",
            title: `已拉取「${pname}」${entry.nodeCount} 个节点（${entry.elapsedMs} ms）`,
            detail: uiBrief || "节点池、地区计数、自定义分组与正则测试已自动更新。"
          });
        }
        return;
      }

      if (!__ROUTER_EDITION__ && msg.type === "mihomo-path") {
        setDesktopMihomoPath(String(msg.path || "").trim());
        return;
      }

      if (msg.type === "mihomo-result") {
        if (!__ROUTER_EDITION__ && msg.path) setDesktopMihomoPath(String(msg.path).trim());
        const text =
          String(msg.output || "").trim() ||
          (msg.ok ? "内核 -t 校验通过 (exit 0)" : `校验失败 (exit ${msg.exitCode ?? -1})`);
        setDesktopMihomoOutput({ ok: !!msg.ok, text });
        pushToast({
          level: msg.ok ? "ok" : "error",
          title: msg.ok ? "内核真机校验通过" : `内核校验失败 (exit ${msg.exitCode ?? -1})`,
          detail: text.slice(0, 180)
        });
        return;
      }

      if (!__ROUTER_EDITION__ && msg.type === "export-path") {
        setDesktopExportPath(String(msg.path || "").trim());
        return;
      }

      if (!__ROUTER_EDITION__ && msg.type === "export-result") {
        if (msg.path) setDesktopExportPath(String(msg.path).trim());
        let text = String(msg.message || "");
        if (msg.ok && typeof msg.bytes === "number" && msg.bytes > 0) {
          text += ` (${msg.bytes} B)`;
        }
        if (msg.ok && msg.backupPath) {
          text += `\n已备份旧文件至：${msg.backupPath}`;
        }
        setDesktopExportOutput({ ok: !!msg.ok, text });
        pushToast({
          level: msg.ok ? "ok" : "error",
          title: msg.ok ? "一键覆盖导出成功" : "覆盖导出失败",
          detail: msg.backupPath ? `已轮转备份到 ${msg.backupPath}` : msg.message
        });
        return;
      }

      if (!__ROUTER_EDITION__ && msg.type === "router-config-loaded") {
        const c = msg.config;
        if (c && typeof c === "object") {
          setRouterConfig((prev) => ({
            host: typeof c.host === "string" && c.host.trim() ? c.host.trim() : prev.host,
            port: typeof c.port === "number" && c.port > 0 ? c.port : prev.port,
            username:
              typeof c.username === "string" && c.username.trim()
                ? c.username.trim()
                : prev.username,
            authMode:
              c.authMode === "key" || c.authMode === "none" || c.authMode === "password"
                ? c.authMode
                : prev.authMode,
            keyPath: typeof c.keyPath === "string" ? c.keyPath : prev.keyPath,
            rememberSecret:
              typeof c.rememberSecret === "boolean" ? c.rememberSecret : prev.rememberSecret,
            hasSavedSecret: Boolean(c.hasSavedSecret),
            trustedFingerprint:
              typeof c.trustedFingerprint === "string" ? c.trustedFingerprint : prev.trustedFingerprint
          }));
        }
        return;
      }

      if (!__ROUTER_EDITION__ && msg.type === "router-key-path") {
        const kp = String(msg.path || "").trim();
        if (kp) {
          setRouterConfig((prev) => ({ ...prev, keyPath: kp, authMode: "key" }));
        }
        return;
      }

      if (!__ROUTER_EDITION__ && msg.type === "router-fingerprint-prompt") {
        const reqId = String(msg.requestId || "");
        setRouterTesting(false);
        setRouterDevicesLoading(false);
        setRouterPullLoading(false);
        setRouterPushState((prev) => ({ ...prev, inFlight: false, rollingBack: false }));
        setRouterFingerprintPrompt({
          requestId: reqId,
          host: String(msg.host || routerConfigRef.current.host),
          port: Number(msg.port || routerConfigRef.current.port || 22),
          fingerprint: String(msg.fingerprint || ""),
          previousFingerprint: String(msg.previousFingerprint || ""),
          keyType: String(msg.keyType || ""),
          action: String(msg.action || "")
        });
        return;
      }

      if (msg.type === "router-test-result") {
        const reqId = String(msg.requestId || "");
        if (!__ROUTER_EDITION__ && reqId) delete pendingRouterOpsRef.current[reqId];
        const isUnsolicited =
          !reqId ||
          reqId === "bootstrap-health" ||
          reqId.startsWith("apply-health-") ||
          reqId.startsWith("rollback-health-");
        if (
          !isUnsolicited &&
          latestRouterTestReqRef.current &&
          reqId !== latestRouterTestReqRef.current
        ) {
          return;
        }
        if (!isUnsolicited || reqId === latestRouterTestReqRef.current) {
          setRouterTesting(false);
        }
        if (msg.ok && msg.health) {
          if (__ROUTER_EDITION__) setRouterAuthRequired(null);
          setRouterHealth(msg.health);
          setRouterTestError("");
          if (!__ROUTER_EDITION__ && msg.health.fingerprint) {
            setRouterConfig((prev) => ({
              ...prev,
              trustedFingerprint: msg.health?.fingerprint || prev.trustedFingerprint
            }));
          }
          if (!isUnsolicited || !__ROUTER_EDITION__) {
            pushToast({
              level: "ok",
              title: `已连接路由器 ${msg.health.host || routerConfigRef.current.host}`,
              detail: `${msg.health.mihomoVersion || "Mihomo"} · Nikki ${msg.health.nikkiStatus || "ok"}`
            });
          }
        } else {
          const err = String(msg.error || "连接路由器失败");
          setRouterTestError(err);
          pushToast({ level: "error", title: "路由器连接测试失败", detail: err });
        }
        return;
      }

      if (msg.type === "router-devices-result") {
        const reqId = String(msg.requestId || "");
        if (!__ROUTER_EDITION__ && reqId) delete pendingRouterOpsRef.current[reqId];
        const isBootstrap = reqId === "bootstrap-devices";
        if (
          !isBootstrap &&
          reqId &&
          latestRouterDevicesReqRef.current &&
          reqId !== latestRouterDevicesReqRef.current
        ) {
          return;
        }
        setRouterDevicesLoading(false);
        if (msg.ok && Array.isArray(msg.devices)) {
          if (__ROUTER_EDITION__) setRouterAuthRequired(null);
          setRouterDevices(msg.devices);
          setRouterDevicesError("");
          if (!isBootstrap) {
            pushToast({
              level: "ok",
              title: `已拉取路由器设备 ${msg.devices.length} 台`
            });
          }
        } else {
          const err = String(msg.error || "拉取在线设备失败");
          setRouterDevicesError(err);
          pushToast({ level: "error", title: "读取路由器设备失败", detail: err });
        }
        return;
      }

      if (msg.type === "router-pull-result") {
        const reqId = String(msg.requestId || "");
        if (!__ROUTER_EDITION__ && reqId) delete pendingRouterOpsRef.current[reqId];
        if (reqId && latestRouterPullReqRef.current && reqId !== latestRouterPullReqRef.current) {
          return;
        }
        setRouterPullLoading(false);
        if (msg.ok && msg.data) {
          if (__ROUTER_EDITION__) setRouterAuthRequired(null);
          setRouterPullPayload(msg.data);
          try {
            const parsed = parsePulledNikkiState({
              profileYaml: msg.data.profileYaml,
              mixinYaml: msg.data.mixinYaml,
              profileFileName: msg.data.profileFileName,
              uciState: msg.data.uciState,
              dhcpHosts: msg.data.dhcpHosts
            });
            setRouterPullParsed(parsed);
            setRouterPullError("");
            pushToast({
              level: parsed.summary.warnings.length > 0 ? "warn" : "ok",
              title: `已拉取并解析路由器配置（${parsed.summary.memberCount} 成员 · ${parsed.summary.deviceCount} 设备）`
            });
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            setRouterPullParsed(null);
            setRouterPullError(`配置解析失败：${errMsg}`);
            pushToast({ level: "error", title: "路由器配置解析失败", detail: errMsg });
          }
        } else {
          const err = String(msg.error || "拉取路由器配置失败");
          setRouterPullError(err);
          pushToast({ level: "error", title: "拉取路由器配置失败", detail: err });
        }
        return;
      }

      if (msg.type === "router-push-progress") {
        const stg = msg.stage;
        if (stg) {
          setRouterPushState((prev) => ({
            ...prev,
            inFlight: true,
            stages: {
              ...prev.stages,
              [stg]: {
                status: msg.status || "running",
                message: String(msg.message || "")
              }
            }
          }));
        }
        return;
      }

      if (msg.type === "router-push-result") {
        if (!__ROUTER_EDITION__ && msg.requestId) delete pendingRouterOpsRef.current[msg.requestId];
        const ok = Boolean(msg.ok);
        const backupId = String(msg.backupId || "");
        setRouterPushState((prev) => ({
          ...prev,
          inFlight: false,
          lastBackupId: backupId || prev.lastBackupId,
          result: {
            ok,
            abortedAtPrecheck: Boolean(msg.abortedAtPrecheck),
            backupId: backupId || undefined,
            error: msg.error ? String(msg.error) : undefined,
            log: msg.log ? String(msg.log) : undefined,
            verification: msg.verification
          }
        }));
        if (ok) {
          if (msg.verification) {
            setRouterHealth((prev) =>
              prev
                ? {
                    ...prev,
                    nikkiStatus: msg.verification?.nikkiStatus || prev.nikkiStatus,
                    overlayAvail: msg.verification?.overlayAvail || prev.overlayAvail,
                    memAvailMb: msg.verification?.memAvailMb ?? prev.memAvailMb
                  }
                : prev
            );
          }
          pushToast({
            level: "ok",
            title: "已安全推送并应用到路由器",
            detail: backupId ? `备份编号 ${backupId}，支持一键回滚。` : undefined
          });
        } else {
          pushToast({
            level: "error",
            title: msg.abortedAtPrecheck
              ? "远端 mihomo -t 预检失败，已中止（线上未改动）"
              : "推送到路由器失败",
            detail: msg.error ? String(msg.error) : undefined
          });
        }
        return;
      }

      if (msg.type === "router-rollback-result") {
        if (!__ROUTER_EDITION__ && msg.requestId) delete pendingRouterOpsRef.current[msg.requestId];
        const ok = Boolean(msg.ok);
        setRouterPushState((prev) => ({
          ...prev,
          rollingBack: false,
          rollbackResult: {
            ok,
            error: msg.error ? String(msg.error) : undefined,
            log: msg.log ? String(msg.log) : undefined,
            nikkiStatus: msg.nikkiStatus ? String(msg.nikkiStatus) : undefined
          }
        }));
        pushToast({
          level: ok ? "ok" : "error",
          title: ok ? "已回滚到推送前配置并重启 Nikki" : "回滚失败",
          detail: ok ? msg.nikkiStatus : msg.error
        });
      }
    });

    postHostMessage({ type: "workspace-init" });
    if (!__ROUTER_EDITION__) {
      postHostMessage({ type: "mihomo-init" });
      postHostMessage({ type: "export-init" });
      postHostMessage({ type: "router-config-init" });
    }
    return unsub;
  }, [hasBridge, persistNativeWorkspace, persistNikkiWorkspace, persistNodeCache, pushToast]);

  // Global Ctrl+K shortcut for Command Palette (Desktop only)
  useEffect(() => {
    if (__ROUTER_EDITION__) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        const target = e.target as HTMLElement | null;
        if (target && target.closest(".cm-editor")) return;
        if (!commandPaletteOpenRef.current && document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeProfile = useMemo(
    () => profileStore.items.find((x) => x.id === profileStore.activeId) || profileStore.items[0],
    [profileStore]
  );

  // Nikki 独立配置的主用户客户端方案只读引用解析（绝不修改任何客户端方案）
  const nikkiOwnerProfile = useMemo(
    () =>
      profileStore.items.find((x) => x.id === nikkiWorkspace.ownerProfileId) ||
      activeProfile ||
      null,
    [activeProfile, nikkiWorkspace.ownerProfileId, profileStore.items]
  );

  const nikkiOwnerUi = useMemo<UiProjectState>(() => {
    if (
      nikkiWorkspace.ownerSourceMode === "pulled-snapshot" &&
      nikkiWorkspace.ownerPulledSnapshot
    ) {
      return hydrateUiState(nikkiWorkspace.ownerPulledSnapshot) || ui;
    }
    if (!nikkiOwnerProfile || nikkiOwnerProfile.id === profileStore.activeId) {
      return ui;
    }
    return (nikkiOwnerProfile.data ? hydrateUiState(nikkiOwnerProfile.data) : null) || ui;
  }, [
    nikkiOwnerProfile,
    nikkiWorkspace.ownerPulledSnapshot,
    nikkiWorkspace.ownerSourceMode,
    profileStore.activeId,
    ui
  ]);
  const nikkiOwnerUiRef = useRef(nikkiOwnerUi);
  nikkiOwnerUiRef.current = nikkiOwnerUi;

  // 客户端工程（纯净无 Nikki 干扰）
  const assembled = useMemo(
    () => assembleProjectFromUi(ui, { includeNikki: false }),
    [ui]
  );

  // Nikki 路由器工程（只读引用客户端主用户方案 + 独立保存的 nikkiWorkspace.nikki）
  const nikkiAssembled = useMemo(
    () =>
      assembleProjectFromUi(nikkiOwnerUi, {
        includeNikki: true,
        nikkiOverride: nikkiWorkspace.nikki,
        forceNikkiEnabled: __ROUTER_EDITION__ || appMode === "nikki"
      }),
    [appMode, nikkiOwnerUi, nikkiWorkspace.nikki]
  );

  const validation = useMemo(() => {
    const isNikkiActive = __ROUTER_EDITION__ || appMode === "nikki";
    const targetAssembled = isNikkiActive ? nikkiAssembled : assembled;
    const targetNodes = isNikkiActive ? nikkiOwnerUi.customNodes : ui.customNodes;
    const res = validateProject(targetAssembled.project);
    const errors = [...(res.errors || [])];
    for (const [idxStr, err] of Object.entries(targetAssembled.badAdvancedErrors)) {
      const idx = Number(idxStr);
      const nm = targetNodes[idx]?.name || `#${idx + 1}`;
      const msg = `自定义节点「${nm}」高级 JSON 格式有误：${err}`;
      if (!errors.some((e) => e.includes(nm) && e.includes("advanced"))) {
        errors.push(msg);
      }
    }
    return {
      errors,
      warnings: res.warnings || [],
      ok: errors.length === 0
    };
  }, [appMode, assembled, nikkiAssembled, nikkiOwnerUi.customNodes, ui.customNodes]);

  const liveNodePool = useMemo<LiveNodeEntry[]>(() => {
    const pool: LiveNodeEntry[] = [];
    for (const p of ui.providers) {
      const pid = p.id.trim();
      const cache = pid ? fetchedSubs[pid] : null;
      if (!cache || !cache.ok || !Array.isArray(cache.nodes)) continue;
      const customExc = p.excludeFilter.trim();
      const effectiveExc = customExc || (!ui.infoGroup ? INFO_FILTER : "");
      const excRe = effectiveExc ? regexToJs(effectiveExc).re : null;
      const prefix = p.prefix;
      const pname = p.name.trim() || pid;
      for (const item of cache.nodes) {
        const rawName = decodeLegacyUnicodeEscapes(String(item?.name || "")).trim();
        if (!rawName) continue;
        if (excRe && excRe.test(rawName)) continue;
        const name = prefix && !rawName.startsWith(prefix) ? prefix + rawName : rawName;
        pool.push({ name, rawName, providerId: pid, providerName: pname, type: item.type || "" });
      }
    }
    for (const n of ui.customNodes) {
      const name = decodeLegacyUnicodeEscapes(String(n.name || "")).trim();
      const server = String(n.server || "").trim();
      if (!name || !server) continue;
      pool.push({
        name,
        rawName: name,
        providerId: "p_custom",
        providerName: "自定义节点",
        type: String(n.type || "")
      });
    }
    return pool;
  }, [fetchedSubs, ui.customNodes, ui.infoGroup, ui.providers]);

  const liveClassification = useMemo(() => {
    if (liveNodePool.length === 0) return null;
    try {
      return simulateNodeClassification(assembled.project, liveNodePool);
    } catch {
      return null;
    }
  }, [assembled.project, liveNodePool]);

  const { regionLiveCounts, otherLiveCount } = useMemo(() => {
    const counts: Record<string, number> = {};
    let other: number | null = null;
    if (liveClassification) {
      for (const gr of liveClassification.groups) {
        if (gr.kind === "region" && gr.code) counts[gr.code] = gr.nodes.length;
        else if (gr.kind === "other") other = gr.nodes.length;
      }
    }
    return { regionLiveCounts: counts, otherLiveCount: other };
  }, [liveClassification]);

  const generate = useCallback(
    (opts?: { navigateToExport?: boolean }) => {
      if (!validation.ok) {
        pushToast({
          level: "error",
          title: `配置存在 ${validation.errors.length} 项错误，无法生成`,
          detail: validation.errors[0]
        });
        if (opts?.navigateToExport) {
          setActiveNav(__ROUTER_EDITION__ || appMode === "nikki" ? "nikki-export" : "export");
        }
        return false;
      }
      const now = new Date();
      const nikkiCfg = nikkiWorkspaceRef.current.nikki;
      if (__ROUTER_EDITION__) {
        let nikkiYaml = "";
        try {
          const useInlineCarrier =
            nikkiCfg.profileMode === "standalone" && Boolean(nikkiCarrierYaml?.content);
          nikkiYaml =
            nikkiCfg.profileMode === "mixin"
              ? buildNikkiMixin(nikkiAssembled.project, { now })
              : buildNikkiConfig(nikkiAssembled.project, {
                  now,
                  carrierYaml: useInlineCarrier ? nikkiCarrierYaml?.content : undefined
                });
        } catch (err) {
          pushToast({
            level: "error",
            title: "配置编译失败",
            detail: err instanceof Error ? err.message : String(err)
          });
          return false;
        }
        const ownerUi = nikkiOwnerUiRef.current;
        const nextGen: GeneratedArtifacts = {
          full: "",
          merge: "",
          script: "",
          override: "",
          nikki: nikkiYaml,
          nikkiDeploy: "",
          nikkiFileName: resolveOutputFileName("nikki", nikkiCfg),
          meta: {
            providers: ownerUi.providers.length,
            groups: 0,
            rules: ownerUi.ruleItems.length,
            carrierProvider: ownerUi.carrierProvider.trim(),
            nikkiEnabled: true,
            nikkiProfileMode: nikkiCfg.profileMode
          },
          generatedAt: now.toISOString()
        };
        generatedRef.current = nextGen;
        setGenerated(nextGen);
        setDirty(false);
        setActiveOutTab("nikki");
        if (opts?.navigateToExport !== false) setActiveNav("nikki-export");
        pushToast({
          level: validation.warnings.length > 0 ? "warn" : "ok",
          title: "已生成 Nikki 路由器配置文件",
          detail:
            validation.warnings.length > 0
              ? `含 ${validation.warnings.length} 条提醒（不影响生成）`
              : `${nextGen.meta.providers} 个订阅 · ${nextGen.meta.rules} 条规则`
        });
        return true;
      }

      const isNikkiMode = appMode === "nikki";
      let full = "";
      let arts: {
        merge: string;
        script: string;
        override: string;
        meta: { providers: number; groups: unknown[]; rules: number; carrierProvider: string };
      } = {
        merge: "",
        script: "",
        override: "",
        meta: {
          providers: isNikkiMode ? nikkiOwnerUiRef.current.providers.length : ui.providers.length,
          groups: [],
          rules: isNikkiMode ? nikkiOwnerUiRef.current.ruleItems.length : ui.ruleItems.length,
          carrierProvider: (isNikkiMode
            ? nikkiOwnerUiRef.current.carrierProvider
            : ui.carrierProvider
          ).trim()
        }
      };

      const buildNikkiOutputs = isNikkiMode;
      let nikki: string | undefined;
      let nikkiDeploy: string | undefined;
      let nikkiFileName: string | undefined;

      try {
        if (!__ROUTER_EDITION__ && !isNikkiMode) {
          full = buildFullConfig(assembled.project, { now });
          arts = buildArtifacts(assembled.project, { now });
        }
        if (buildNikkiOutputs) {
          const useInlineCarrier =
            nikkiCfg.profileMode === "standalone" && Boolean(nikkiCarrierYaml?.content);
          nikki =
            nikkiCfg.profileMode === "mixin"
              ? buildNikkiMixin(nikkiAssembled.project, { now })
              : buildNikkiConfig(nikkiAssembled.project, {
                  now,
                  carrierYaml: useInlineCarrier ? nikkiCarrierYaml?.content : undefined
                });
          nikkiDeploy = __ROUTER_EDITION__
            ? ""
            : buildNikkiDeployScript(nikkiAssembled.project, { now });
          nikkiFileName = resolveOutputFileName("nikki", nikkiCfg);
        }
      } catch (err) {
        pushToast({
          level: "error",
          title: "配置编译失败",
          detail: err instanceof Error ? err.message : String(err)
        });
        return false;
      }

      const groupCount = Array.isArray(arts.meta.groups) ? arts.meta.groups.length : 0;
      const nextGen: GeneratedArtifacts = {
        full,
        merge: arts.merge,
        script: arts.script,
        override: arts.override,
        ...(buildNikkiOutputs ? { nikki, nikkiDeploy, nikkiFileName } : {}),
        meta: {
          providers: arts.meta.providers,
          groups: groupCount,
          rules: arts.meta.rules,
          carrierProvider: arts.meta.carrierProvider,
          nikkiEnabled: buildNikkiOutputs,
          nikkiProfileMode: nikkiCfg.profileMode
        },
        generatedAt: now.toISOString()
      };
      generatedRef.current = nextGen;
      setGenerated(nextGen);
      setDirty(false);
      if (__ROUTER_EDITION__) {
        setActiveOutTab("nikki");
        if (opts?.navigateToExport !== false) setActiveNav("nikki-export");
      } else if (appMode === "nikki") {
        if (activeOutTab !== "nikki" && activeOutTab !== "nikkiDeploy") {
          setActiveOutTab("nikki");
        }
        if (opts?.navigateToExport !== false) setActiveNav("nikki-export");
      } else {
        if (activeOutTab === "nikki" || activeOutTab === "nikkiDeploy") {
          setActiveOutTab(ui.carrierProvider.trim() ? "override" : "full");
        } else if (ui.carrierProvider.trim()) {
          setActiveOutTab("override");
        } else if (activeOutTab === "override") {
          setActiveOutTab("full");
        }
        if (opts?.navigateToExport !== false) setActiveNav("export");
      }
      pushToast({
        level: validation.warnings.length > 0 ? "warn" : "ok",
        title: __ROUTER_EDITION__
          ? `Nikki 配置已编译：${nikkiFileName || resolveOutputFileName("nikki", nikkiCfg)}`
          : appMode === "nikki"
            ? `Nikki 路由产物已生成：${nikkiFileName || resolveOutputFileName("nikki", nikkiCfg)} & nikki-deploy.sh`
            : `生成成功：${groupCount} 个策略组 · ${arts.meta.rules} 条规则`,
        detail:
          validation.warnings.length > 0
            ? `有 ${validation.warnings.length} 条建议提示，可在部署页查看。`
            : undefined
      });
      return true;
    },
    [
      activeOutTab,
      appMode,
      assembled.project,
      nikkiAssembled.project,
      nikkiCarrierYaml,
      pushToast,
      ui.carrierProvider,
      ui.providers.length,
      ui.ruleItems.length,
      validation
    ]
  );

  // Provider CRUD & Fetching
  const addProvider = useCallback(() => {
    const nextIdx = uiRef.current.providers.length;
    const num = String(nextIdx + 1).padStart(2, "0");
    const newProv: UiProvider = {
      id: `${num}_provider`,
      name: `机场 ${nextIdx + 1}`,
      url: "",
      ua: "",
      interval: "3600",
      prefix: `[机场${nextIdx + 1}] `,
      excludeFilter: ""
    };
    updateUi((prev) => ({ ...prev, providers: [...prev.providers, newProv] }));
    return nextIdx;
  }, [updateUi]);

  const updateProvider = useCallback(
    (index: number, patch: Partial<UiProvider>) => {
      const oldPid = uiRef.current.providers[index]?.id.trim() || "";
      const newPid = patch.id !== undefined ? patch.id.trim() : oldPid;
      updateUi((prev) => {
        if (!prev.providers[index]) return prev;
        const providers = prev.providers.map((p, i) => (i === index ? { ...p, ...patch } : p));
        let carrierProvider = prev.carrierProvider;
        let customGroups = prev.customGroups;
        if (patch.id !== undefined && oldPid && newPid && oldPid !== newPid) {
          if (carrierProvider.trim() === oldPid) carrierProvider = newPid;
          customGroups = prev.customGroups.map((g) => ({
            ...g,
            providers: g.providers.map((id) => (id === oldPid ? newPid : id))
          }));
        }
        return { ...prev, providers, carrierProvider, customGroups };
      });
      if (patch.id !== undefined && oldPid && newPid && oldPid !== newPid) {
        if (
          nikkiWorkspaceRef.current.ownerSourceMode === "profile-ref" &&
          nikkiWorkspaceRef.current.ownerProfileId === profileStoreRef.current.activeId
        ) {
          updateNikkiWorkspace((prevWs) => ({
            ...prevWs,
            nikki: {
              ...prevWs.nikki,
              members: prevWs.nikki.members.map((m) => ({
                ...m,
                providers: m.providers.map((id) => (id === oldPid ? newPid : id))
              }))
            }
          }));
        }
        if (fetchedSubsRef.current[oldPid] && !fetchedSubsRef.current[newPid]) {
          const next = { ...fetchedSubsRef.current, [newPid]: fetchedSubsRef.current[oldPid] };
          delete next[oldPid];
          fetchedSubsRef.current = next;
          setFetchedSubs(next);
          persistNodeCache(next, false);
        }
        if (rawFetchedSubsRef.current[oldPid] && !rawFetchedSubsRef.current[newPid]) {
          const next = { ...rawFetchedSubsRef.current, [newPid]: rawFetchedSubsRef.current[oldPid] };
          delete next[oldPid];
          rawFetchedSubsRef.current = next;
          setRawFetchedSubs(next);
        }
        if (fetchInFlightRef.current[oldPid]) {
          renamedFetchPidRef.current[oldPid] = newPid;
          const next = { ...fetchInFlightRef.current, [newPid]: true };
          delete next[oldPid];
          fetchInFlightRef.current = next;
          setFetchInFlight(next);
        }
      }
    },
    [persistNodeCache, updateNikkiWorkspace, updateUi]
  );

  const removeProvider = useCallback(
    (index: number) => {
      const removedId = uiRef.current.providers[index]?.id.trim() || "";
      updateUi((prev) => {
        const target = prev.providers[index];
        const rid = target?.id.trim();
        const providers = prev.providers.filter((_, i) => i !== index);
        const carrierProvider = rid && prev.carrierProvider.trim() === rid ? "" : prev.carrierProvider;
        const customGroups = rid
          ? prev.customGroups.map((g) => ({
              ...g,
              providers: g.providers.filter((id) => id !== rid)
            }))
          : prev.customGroups;
        return { ...prev, providers, carrierProvider, customGroups };
      });
      if (removedId) {
        if (
          nikkiWorkspaceRef.current.ownerSourceMode === "profile-ref" &&
          nikkiWorkspaceRef.current.ownerProfileId === profileStoreRef.current.activeId
        ) {
          updateNikkiWorkspace((prevWs) => ({
            ...prevWs,
            nikki: {
              ...prevWs.nikki,
              members: prevWs.nikki.members.map((m) => ({
                ...m,
                providers: m.providers.filter((id) => id !== removedId)
              }))
            }
          }));
        }
        setRawFetchedSubs((prev) => {
          if (!prev[removedId]) return prev;
          const next = { ...prev };
          delete next[removedId];
          return next;
        });
      }
    },
    [updateNikkiWorkspace, updateUi]
  );

  const cloneProvider = useCallback(
    (index: number) => {
      updateUi((prev) => {
        const src = prev.providers[index];
        if (!src) return prev;
        const num = String(prev.providers.length + 1).padStart(2, "0");
        const clone: UiProvider = {
          ...src,
          id: `${num}_${src.id.replace(/^\d+_/, "") || "copy"}`,
          name: `${src.name || "机场"} 副本`,
          prefix: src.prefix ? `${src.prefix.trimEnd()}2 ` : `[副本${num}] `,
          extraHosts: src.extraHosts ? { ...src.extraHosts } : undefined,
          extraProxyDns: cloneExtraProxyDns(src.extraProxyDns)
        };
        const providers = [...prev.providers];
        providers.splice(index + 1, 0, clone);
        return { ...prev, providers };
      });
    },
    [updateUi]
  );

  const moveProvider = useCallback(
    (index: number, dir: -1 | 1) => {
      updateUi((prev) => {
        const to = index + dir;
        if (to < 0 || to >= prev.providers.length) return prev;
        const providers = [...prev.providers];
        const [item] = providers.splice(index, 1);
        providers.splice(to, 0, item);
        return { ...prev, providers };
      });
    },
    [updateUi]
  );

  const renumberProviders = useCallback(() => {
    const idMap: Record<string, string> = {};
    const curProviders = uiRef.current.providers;
    curProviders.forEach((p, i) => {
      const oldId = p.id.trim();
      const m = /^\d{1,3}_(.+)$/.exec(oldId);
      const newId = `${String(i + 1).padStart(2, "0")}_${m ? m[1] : oldId || "provider"}`;
      if (oldId && oldId !== newId) idMap[oldId] = newId;
    });
    updateUi((prev) => {
      let carrierProvider = prev.carrierProvider.trim();
      const providers = prev.providers.map((p, i) => {
        const oldId = p.id.trim();
        const m = /^\d{1,3}_(.+)$/.exec(oldId);
        const newId = `${String(i + 1).padStart(2, "0")}_${m ? m[1] : oldId || "provider"}`;
        if (carrierProvider && oldId === carrierProvider) carrierProvider = newId;
        return { ...p, id: newId };
      });
      const customGroups = Object.keys(idMap).length
        ? prev.customGroups.map((g) => ({
            ...g,
            providers: g.providers.map((pid) => idMap[pid] || pid)
          }))
        : prev.customGroups;
      return { ...prev, providers, carrierProvider, customGroups };
    });
    if (Object.keys(idMap).length) {
      if (
        nikkiWorkspaceRef.current.ownerSourceMode === "profile-ref" &&
        nikkiWorkspaceRef.current.ownerProfileId === profileStoreRef.current.activeId
      ) {
        updateNikkiWorkspace((prevWs) => ({
          ...prevWs,
          nikki: {
            ...prevWs.nikki,
            members: prevWs.nikki.members.map((m) => ({
              ...m,
              providers: m.providers.map((pid) => idMap[pid] || pid)
            }))
          }
        }));
      }
      const nextSubs: Record<string, FetchedSubEntry> = {};
      for (const k of Object.keys(fetchedSubsRef.current)) nextSubs[idMap[k] || k] = fetchedSubsRef.current[k];
      fetchedSubsRef.current = nextSubs;
      setFetchedSubs(nextSubs);
      persistNodeCache(nextSubs, false);

      const nextRaw: Record<string, string> = {};
      for (const k of Object.keys(rawFetchedSubsRef.current)) nextRaw[idMap[k] || k] = rawFetchedSubsRef.current[k];
      rawFetchedSubsRef.current = nextRaw;
      setRawFetchedSubs(nextRaw);
    }
    pushToast({ level: "ok", title: "已按当前顺序重编号机场 ID" });
  }, [persistNodeCache, pushToast, updateNikkiWorkspace, updateUi]);

  const toggleCarrierProvider = useCallback(
    (index: number) => {
      const target = uiRef.current.providers[index];
      const pid = target?.id.trim();
      if (!pid) {
        pushToast({ level: "warn", title: "请先为该订阅填写唯一 id 再设为主订阅" });
        return;
      }
      const off = uiRef.current.carrierProvider.trim() === pid;
      updateUi((prev) => ({
        ...prev,
        carrierProvider: off ? "" : pid
      }));
      const nikkiFollowsActiveProfile =
        nikkiWorkspaceRef.current.ownerSourceMode === "profile-ref" &&
        nikkiWorkspaceRef.current.ownerProfileId === profileStoreRef.current.activeId;
      if (nikkiFollowsActiveProfile) {
        if (off) {
          setNikkiCarrierYaml((cur) => (cur?.source === "fetched" ? null : cur));
        } else {
          const cachedRaw = rawFetchedSubsRef.current[pid];
          if (cachedRaw && cachedRaw.trim() && nikkiCarrierYamlRef.current?.source !== "file") {
            setNikkiCarrierYaml({
              source: "fetched",
              name: target.name || pid,
              providerId: pid,
              content: cachedRaw,
              updatedAt: new Date().toISOString()
            });
          } else {
            setNikkiCarrierYaml((cur) =>
              cur?.source === "fetched" && cur.providerId !== pid ? null : cur
            );
          }
        }
      }
      pushToast({
        level: "info",
        title: off ? `已取消主订阅「${target.name || pid}」` : `已设「${target.name || pid}」为主订阅`,
        detail: off
          ? undefined
          : __ROUTER_EDITION__
            ? "Mixin 模式将保留该订阅原有 hosts/DNS，并由动态 .hosts Hook 自动处理回环分流。"
            : "部署页将生成 forge-override.js，保留该订阅原有 hosts/DNS 并自动处理回环 DNS 分流。"
      });
    },
    [pushToast, updateUi]
  );

  const setFetchSettings = useCallback(
    (patch: Partial<FetchSettings>) => {
      setFetchSettingsState((prev) => {
        const next = { ...prev, ...patch };
        persistNativeWorkspace(
          uiRef.current,
          profileStoreRef.current,
          next,
          themeRef.current
        );
        return next;
      });
    },
    [persistNativeWorkspace]
  );

  const fetchProvider = useCallback(
    (index: number) => {
      if (!hasBridge) return;
      const p = uiRef.current.providers[index];
      if (!p) return;
      const pid = p.id.trim();
      const url = p.url.trim();
      if (!url) {
        pushToast({ level: "warn", title: `机场「${p.name || pid}」未填写订阅 URL` });
        return;
      }
      const nextInFlight = { ...fetchInFlightRef.current, [pid]: true };
      fetchInFlightRef.current = nextInFlight;
      setFetchInFlight(nextInFlight);
      const reqId = `fetch-${++fetchReqSeq.current}-${Date.now()}`;
      const sent = postHostMessage({
        type: "sub-fetch",
        requestId: reqId,
        providerId: pid,
        url,
        ua: p.ua.trim() || "clash-verge/v2.0.0",
        proxyMode: fetchSettingsRef.current.proxyMode,
        proxyUrl: fetchSettingsRef.current.proxyUrl || (__ROUTER_EDITION__ ? "" : "http://127.0.0.1:7897")
      });
      if (!sent) {
        const cleared = { ...fetchInFlightRef.current };
        delete cleared[pid];
        fetchInFlightRef.current = cleared;
        setFetchInFlight(cleared);
        pushToast({ level: "error", title: `订阅拉取请求发送失败：${p.name || pid}` });
      }
    },
    [hasBridge, pushToast]
  );

  const fetchAllProviders = useCallback(() => {
    if (!hasBridge) return;
    const indices = uiRef.current.providers
      .map((p, i) => (p.url.trim() ? i : -1))
      .filter((i) => i >= 0);
    if (indices.length === 0) {
      pushToast({ level: "warn", title: "请至少为一个机场填写订阅 URL" });
      return;
    }
    if (__ROUTER_EDITION__) {
      if (
        Object.keys(fetchInFlightRef.current).length > 0 ||
        routerFetchQueueRef.current.length > 0
      ) {
        pushToast({ level: "info", title: "已有订阅拉取正在执行，请稍候" });
        return;
      }
      // 路由器端顺序串行拉取，避免占满 uhttpd max_requests=3 槽位及内存峰值
      const [first, ...rest] = indices;
      routerFetchQueueRef.current = rest;
      fetchProvider(first);
      pushToast({ level: "info", title: `正在按顺序刷新 ${indices.length} 个订阅（低内存串行模式）` });
      return;
    }
    indices.forEach((idx) => fetchProvider(idx));
    pushToast({ level: "info", title: `已发起 ${indices.length} 个订阅并发拉取` });
  }, [fetchProvider, hasBridge, pushToast]);

  const syncProviderExtraHosts = useCallback(
    (index: number) => {
      const p = uiRef.current.providers[index];
      if (!p) return;
      const pid = p.id.trim();
      const cache = fetchedSubsRef.current[pid];
      const map = cache && cache.ok ? cloneExtraHosts(cache.hosts) : undefined;
      if (!map) {
        pushToast({ level: "warn", title: "该机场暂无可同步的 hosts 映射（请先拉取订阅）" });
        return;
      }
      updateUi((prev) => ({
        ...prev,
        providers: prev.providers.map((row, i) => (i === index ? { ...row, extraHosts: map } : row))
      }));
      pushToast({
        level: "ok",
        title: `已同步 ${Object.keys(map).length} 条 hosts 到「${p.name || pid}」`,
        detail: __ROUTER_EDITION__
          ? "编译 Nikki 配置时将自动合并写入路由配置文件。"
          : "生成配置时将自动合并写入 forge-override.js 与 mihomo 完整配置。"
      });
    },
    [pushToast, updateUi]
  );

  const clearProviderExtraHosts = useCallback(
    (index: number) => {
      updateUi((prev) => ({
        ...prev,
        providers: prev.providers.map((row, i) => {
          if (i !== index) return row;
          const copy = { ...row };
          delete copy.extraHosts;
          return copy;
        })
      }));
      pushToast({ level: "info", title: "已清空附加 hosts 映射" });
    },
    [pushToast, updateUi]
  );

  const syncProviderExtraProxyDns = useCallback(
    (index: number) => {
      const p = uiRef.current.providers[index];
      if (!p) return;
      const pid = p.id.trim();
      const cache = fetchedSubsRef.current[pid];
      const map = cache && cache.ok ? cloneExtraProxyDns(cache.proxyDnsPolicy) : undefined;
      if (!map) {
        pushToast({ level: "warn", title: "该机场暂无可同步的专属 DNS 策略（请先拉取订阅）" });
        return;
      }
      updateUi((prev) => ({
        ...prev,
        providers: prev.providers.map((row, i) => (i === index ? { ...row, extraProxyDns: map } : row))
      }));
      pushToast({
        level: "ok",
        title: `已同步 ${Object.keys(map).length} 条专属 DNS 到「${p.name || pid}」`,
        detail: "生成配置时将自动合并 proxy-server-nameserver-policy 并补全 DoH 直连规则。"
      });
    },
    [pushToast, updateUi]
  );

  const clearProviderExtraProxyDns = useCallback(
    (index: number) => {
      updateUi((prev) => ({
        ...prev,
        providers: prev.providers.map((row, i) => {
          if (i !== index) return row;
          const copy = { ...row };
          delete copy.extraProxyDns;
          return copy;
        })
      }));
      pushToast({ level: "info", title: "已清空节点专属 DNS 策略" });
    },
    [pushToast, updateUi]
  );

  // Custom Nodes CRUD
  const addCustomNode = useCallback(() => {
    const idx = uiRef.current.customNodes.length;
    const node = hydrateCustomNode({
      name: `自建节点 ${idx + 1}`,
      type: "ss",
      server: "",
      port: 443,
      cipher: "aes-256-gcm",
      password: "",
      udp: true
    });
    updateUi((prev) => ({ ...prev, customNodes: [...prev.customNodes, node] }));
    return idx;
  }, [updateUi]);

  const updateCustomNode = useCallback(
    (index: number, patch: Partial<UiCustomNode>) => {
      updateUi((prev) => ({
        ...prev,
        customNodes: prev.customNodes.map((n, i) => (i === index ? { ...n, ...patch } : n))
      }));
    },
    [updateUi]
  );

  const removeCustomNode = useCallback(
    (index: number) => {
      updateUi((prev) => ({
        ...prev,
        customNodes: prev.customNodes.filter((_, i) => i !== index)
      }));
    },
    [updateUi]
  );

  const cloneCustomNode = useCallback(
    (index: number) => {
      updateUi((prev) => {
        const src = prev.customNodes[index];
        if (!src) return prev;
        const copy: UiCustomNode = { ...src, name: `${src.name || "节点"} 副本` };
        const customNodes = [...prev.customNodes];
        customNodes.splice(index + 1, 0, copy);
        return { ...prev, customNodes };
      });
    },
    [updateUi]
  );

  const importCustomNodes = useCallback(
    (nodes: Record<string, unknown>[], replace = false) => {
      const hydrated = nodes.map(hydrateCustomNode);
      updateUi((prev) => ({
        ...prev,
        customNodes: replace ? hydrated : [...prev.customNodes, ...hydrated]
      }));
      pushToast({ level: "ok", title: `已导入 ${hydrated.length} 个自定义节点` });
    },
    [pushToast, updateUi]
  );

  // Custom Groups CRUD
  const addCustomGroup = useCallback(
    (initial?: Partial<UiCustomGroup>) => {
      const idx = uiRef.current.customGroups.length;
      const base: UiCustomGroup = {
        name: initial?.name || `✨ 自定义分组 ${idx + 1}`,
        type: initial?.type || "select",
        filter: initial?.filter || "",
        excludeFilter: initial?.excludeFilter || "",
        includeInEntry: initial?.includeInEntry ?? false,
        url: initial?.url || TEST_URL,
        interval: initial?.interval || String(CUSTOM_GROUP_INTERVAL),
        tolerance: initial?.tolerance || String(CUSTOM_GROUP_TOLERANCE),
        strategy: initial?.strategy || CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
        proxies: initial?.proxies ? [...initial.proxies] : [],
        providers: initial?.providers ? [...initial.providers] : []
      };
      updateUi((prev) => ({ ...prev, customGroups: [...prev.customGroups, base] }));
      return idx;
    },
    [updateUi]
  );

  const updateCustomGroup = useCallback(
    (index: number, patch: Partial<UiCustomGroup>) => {
      updateUi((prev) => {
        const prevGroup = prev.customGroups[index];
        if (!prevGroup) return prev;
        const oldName = prevGroup.name.trim();
        const newName = patch.name !== undefined ? patch.name.trim() : oldName;
        const renamed = patch.name !== undefined && oldName !== "" && newName !== "" && oldName !== newName;
        const customGroups = prev.customGroups.map((g, i) => {
          if (i === index) return { ...g, ...patch };
          if (!renamed || !g.proxies.includes(oldName)) return g;
          const mapped = g.proxies.map((x) => (x === oldName ? newName : x));
          return { ...g, proxies: Array.from(new Set(mapped)) };
        });
        return { ...prev, customGroups };
      });
    },
    [updateUi]
  );

  const removeCustomGroup = useCallback(
    (index: number) => {
      updateUi((prev) => {
        const removedName = prev.customGroups[index]?.name.trim();
        const customGroups = prev.customGroups
          .filter((_, i) => i !== index)
          .map((g) =>
            removedName && g.proxies.includes(removedName)
              ? { ...g, proxies: g.proxies.filter((x) => x !== removedName) }
              : g
          );
        return { ...prev, customGroups };
      });
    },
    [updateUi]
  );

  const cloneCustomGroup = useCallback(
    (index: number) => {
      updateUi((prev) => {
        const src = prev.customGroups[index];
        if (!src) return prev;
        const copy: UiCustomGroup = { ...src, name: `${src.name || "分组"} 副本` };
        const customGroups = [...prev.customGroups];
        customGroups.splice(index + 1, 0, copy);
        return { ...prev, customGroups };
      });
    },
    [updateUi]
  );

  const moveCustomGroup = useCallback(
    (index: number, dir: -1 | 1) => {
      updateUi((prev) => {
        const to = index + dir;
        if (to < 0 || to >= prev.customGroups.length) return prev;
        const customGroups = [...prev.customGroups];
        const [item] = customGroups.splice(index, 1);
        customGroups.splice(to, 0, item);
        return { ...prev, customGroups };
      });
    },
    [updateUi]
  );

  // Nikki Router & Multi-user CRUD（独立持久化于 nikki-workspace.json，绝不修改客户端方案）
  const setNikkiOwnerProfileId = useCallback(
    (profileId: string) => {
      const target = profileStoreRef.current.items.find((x) => x.id === profileId);
      if (!target) return;
      const targetUi =
        target.id === profileStoreRef.current.activeId
          ? uiRef.current
          : (target.data ? hydrateUiState(target.data) : null) || createFreshUi();

      updateNikkiWorkspace(
        (prev) => ({
          ...prev,
          ownerProfileId: target.id,
          ownerSourceMode: "profile-ref",
          nikki: reconcileOwnerProviders(prev.nikki, targetUi)
        }),
        { saveImmediate: true, clearGen: true }
      );
      const nextCarrierId = targetUi.carrierProvider.trim();
      const cachedRaw = nextCarrierId ? rawFetchedSubsRef.current[nextCarrierId] : "";
      if (nikkiCarrierYamlRef.current?.source !== "file") {
        if (nextCarrierId && cachedRaw && cachedRaw.trim()) {
          const prov = targetUi.providers.find((p) => p.id.trim() === nextCarrierId);
          setNikkiCarrierYaml({
            source: "fetched",
            name: prov?.name || nextCarrierId,
            providerId: nextCarrierId,
            content: cachedRaw,
            updatedAt: new Date().toISOString()
          });
        } else if (nikkiCarrierYamlRef.current?.source === "fetched") {
          setNikkiCarrierYaml(null);
        }
      }
      pushToast({
        level: "ok",
        title: `主用户已切换引用客户端方案「${target.name}」`,
        detail: "Nikki 仅只读引用该方案，绝不修改原客户端配置。"
      });
    },
    [pushToast, updateNikkiWorkspace]
  );

  const setNikkiOwnerSourceMode = useCallback(
    (mode: NikkiOwnerSourceMode) => {
      if (mode === "pulled-snapshot" && !nikkiWorkspaceRef.current.ownerPulledSnapshot) {
        pushToast({ level: "warn", title: "当前没有可用的路由器拉取快照" });
        return;
      }
      updateNikkiWorkspace(
        (prev) => ({
          ...prev,
          ownerSourceMode: mode
        }),
        { saveImmediate: true, clearGen: true }
      );
      pushToast({
        level: "info",
        title:
          mode === "profile-ref"
            ? "主用户已切回引用本地客户端方案"
            : "主用户已切换为独立保存的路由器拉取快照"
      });
    },
    [pushToast, updateNikkiWorkspace]
  );

  const clearNikkiPulledSnapshot = useCallback(() => {
    updateNikkiWorkspace(
      (prev) => ({
        ...prev,
        ownerSourceMode: "profile-ref",
        ownerPulledSnapshot: null
      }),
      { saveImmediate: true, clearGen: true }
    );
    pushToast({ level: "info", title: "已清除独立路由器快照，主用户恢复引用客户端方案" });
  }, [pushToast, updateNikkiWorkspace]);

  const exportNikkiProjectJson = useCallback((useActiveClient = false) => {
    const baseUi = useActiveClient ? uiRef.current : nikkiOwnerUiRef.current;
    const bundled = assembleProjectFromUi(baseUi, {
      includeNikki: true,
      nikkiOverride: reconcileOwnerProviders({ ...nikkiWorkspaceRef.current.nikki, enabled: true }, baseUi),
      forceNikkiEnabled: true
    });
    return JSON.stringify(bundled.project, null, 2);
  }, []);

  const importNikkiWorkspaceJson = useCallback(
    (raw: unknown): { ok: boolean; error?: string } => {
      let parsed: unknown = raw;
      if (typeof raw === "string") {
        try {
          parsed = JSON.parse(raw);
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : "JSON 解析失败" };
        }
      }
      if (!isPlainObject(parsed) || !isPlainObject(parsed.nikki)) {
        return { ok: false, error: "文件内容不是有效的 Nikki 配置 JSON" };
      }

      const isBundled =
        Array.isArray(parsed.providers) ||
        isPlainObject(parsed.rules) ||
        typeof parsed.version === "string";

      let nextWs: NikkiWorkspaceStore | null = null;
      if (isBundled) {
        const bundledClient = hydrateUiState(parsed);
        if (!bundledClient) return { ok: false, error: "Nikki 工程文件中的客户端配置无法解析" };
        nextWs = {
          v: 1,
          updatedAt: new Date().toISOString(),
          ownerProfileId: nikkiWorkspaceRef.current.ownerProfileId || profileStoreRef.current.activeId,
          ownerSourceMode: "pulled-snapshot",
          ownerPulledSnapshot: serializeDraftSnapshot(bundledClient),
          nikki: hydrateNikkiConfig(parsed.nikki, bundledClient.providers, bundledClient.customNodes)
        };
      } else {
        nextWs = hydrateNikkiWorkspace(parsed, profileStoreRef.current, uiRef.current);
      }
      if (!nextWs) return { ok: false, error: "文件内容不是有效的 Nikki 配置 JSON" };
      setNikkiWorkspace(nextWs);
      nikkiWorkspaceRef.current = nextWs;
      persistNikkiWorkspace(nextWs, true);
      setGenerated(null);
      setDirty(true);
      pushToast({
        level: "ok",
        title: isBundled ? "已导入 Nikki 完整工程单文件" : "已导入独立 Nikki 配置",
        detail: "本地客户端方案未受改动。"
      });
      return { ok: true };
    },
    [persistNikkiWorkspace, pushToast]
  );

  const updateNikki = useCallback(
    (patch: Partial<UiNikkiConfig>) => {
      updateNikkiWorkspace((prev) => ({
        ...prev,
        nikki: { ...prev.nikki, ...patch }
      }));
    },
    [updateNikkiWorkspace]
  );

  const setNikkiEnabled = useCallback(
    (enabled: boolean) => {
      if (__ROUTER_EDITION__) return;
      const ownerUi = nikkiOwnerUiRef.current;
      updateNikkiWorkspace((prev) => {
        let members = enabled
          ? ensureOwnerMember(prev.nikki.members, ownerUi.providers, ownerUi.customNodes)
          : prev.nikki.members;
        if (enabled && !prev.nikki.enabled) {
          const allProvs = ownerUi.providers.map((p) => p.id.trim()).filter(Boolean);
          if (ownerUi.customNodes.length > 0) allProvs.push("p_custom");
          members = members.map((m) =>
            m.role === "owner" && m.providers.length === 0 && !m.importedProject && allProvs.length > 0
              ? { ...m, providers: allProvs }
              : m
          );
        }
        return {
          ...prev,
          nikki: {
            ...prev.nikki,
            enabled,
            members
          }
        };
      });
      if (!enabled) {
        setActiveOutTab((cur) =>
          cur === "nikki" || cur === "nikkiDeploy"
            ? uiRef.current.carrierProvider.trim()
              ? "override"
              : "full"
            : cur
        );
      }
    },
    [updateNikkiWorkspace]
  );

  const setAppMode = useCallback(
    (mode: AppMode) => {
      if (__ROUTER_EDITION__) return;
      setAppModeState(mode);
      try {
        localStorage.setItem(APP_MODE_KEY, mode);
      } catch {
        /* ignore */
      }
      if (mode === "nikki") {
        // Entering Nikki mode auto-enables nikki & ensures default owner exists (never mutates client profile)
        setNikkiEnabled(true);
        setActiveNav((cur) => (cur.startsWith("nikki-") ? cur : "nikki-members"));
        setActiveOutTab((cur) => (cur === "nikki" || cur === "nikkiDeploy" ? cur : "nikki"));
      } else {
        // Returning to standard mode preserves all standalone Nikki data untouched
        setActiveNav((cur) => (cur.startsWith("nikki-") ? "sources" : cur));
        setActiveOutTab((cur) =>
          cur === "nikki" || cur === "nikkiDeploy"
            ? uiRef.current.carrierProvider.trim()
              ? "override"
              : "full"
            : cur
        );
      }
    },
    [setNikkiEnabled]
  );

  const addNikkiMember = useCallback(() => {
    const curMembers = nikkiWorkspaceRef.current.nikki.members;
    const hasOwner = curMembers.some((m) => m.role === "owner");
    const expectedIdx = curMembers.length + (hasOwner ? 0 : 1);
    const ownerUi = nikkiOwnerUiRef.current;
    updateNikkiWorkspace((prev) => {
      const baseMembers = ensureOwnerMember(prev.nikki.members, ownerUi.providers, ownerUi.customNodes);
      const { id, name } = buildUniqueMemberIdentity(baseMembers);
      const suggestedIp = suggestNextMemberIp(baseMembers);
      const newMember: UiNikkiMember = {
        id,
        name,
        role: "member",
        enabled: true,
        devices: [
          {
            name: `${name}-Device`,
            ip: suggestedIp,
            mac: "",
            staticDhcp: false
          }
        ],
        providers: [],
        groupPreset: "simple",
        rulePreset: "cn-direct",
        includeDirectToggle: true
      };
      const members = [...baseMembers, newMember];
      return {
        ...prev,
        nikki: {
          ...prev.nikki,
          members
        }
      };
    });
    return expectedIdx;
  }, [updateNikkiWorkspace]);

  const updateNikkiMember = useCallback(
    (index: number, patch: Partial<UiNikkiMember>) => {
      updateNikkiWorkspace((prev) => {
        const current = prev.nikki.members[index];
        if (!current) return prev;
        const isOwner = current.role === "owner";
        const merged: UiNikkiMember = {
          ...current,
          ...patch,
          role: current.role,
          groupPreset: isOwner ? "owner-full" : patch.groupPreset ?? current.groupPreset,
          rulePreset: isOwner ? "owner-full" : patch.rulePreset ?? current.rulePreset
        };
        const members = prev.nikki.members.map((m, i) => (i === index ? merged : m));
        return {
          ...prev,
          nikki: {
            ...prev.nikki,
            members
          }
        };
      });
    },
    [updateNikkiWorkspace]
  );

  const moveNikkiDevice = useCallback(
    (fromMemberIndex: number, deviceIndex: number, toMemberIndex: number) => {
      if (fromMemberIndex === toMemberIndex) return;
      updateNikkiWorkspace((prev) => {
        const src = prev.nikki.members[fromMemberIndex];
        const dst = prev.nikki.members[toMemberIndex];
        if (!src || !dst || !src.devices[deviceIndex]) return prev;
        const moved = src.devices[deviceIndex];
        const nextMembers = prev.nikki.members.map((m, idx) => {
          if (idx === fromMemberIndex) {
            return { ...m, devices: m.devices.filter((_, i) => i !== deviceIndex) };
          }
          if (idx === toMemberIndex) {
            return { ...m, devices: [...m.devices, moved] };
          }
          return m;
        });
        return {
          ...prev,
          nikki: {
            ...prev.nikki,
            members: nextMembers
          }
        };
      });
    },
    [updateNikkiWorkspace]
  );

  const removeNikkiMember = useCallback(
    (index: number) => {
      const target = nikkiWorkspaceRef.current.nikki.members[index];
      if (!target || target.role === "owner") return;
      updateNikkiWorkspace((prev) => ({
        ...prev,
        nikki: {
          ...prev.nikki,
          members: prev.nikki.members.filter((_, i) => i !== index)
        }
      }));
    },
    [updateNikkiWorkspace]
  );

  const resolveLocalProfileSnapshot = useCallback((profileId: string) => {
    const store = profileStoreRef.current;
    const item = store.items.find((x) => x.id === profileId);
    if (!item) return null;
    if (profileId === store.activeId) {
      const { project } = assembleProjectFromUi(uiRef.current);
      delete project.nikki;
      const normalized = normalizeProject(project);
      delete normalized.nikki;
      return { item, snapshot: normalized };
    }
    const snapshot = extractNormalizedProjectSnapshot(item.data);
    if (!snapshot) return null;
    return { item, snapshot };
  }, []);

  const addMemberFromLocalProfile = useCallback(
    (profileId: string, importMode: NikkiMemberImportMode = "full") => {
      const resolved = resolveLocalProfileSnapshot(profileId);
      if (!resolved) {
        pushToast({ level: "error", title: "无法读取所选本地方案" });
        return -1;
      }
      const { item, snapshot } = resolved;
      const curMembers = nikkiWorkspaceRef.current.nikki.members;
      const hasOwner = curMembers.some((m) => m.role === "owner");
      const expectedIdx = curMembers.length + (hasOwner ? 0 : 1);
      const ownerUi = nikkiOwnerUiRef.current;
      updateNikkiWorkspace((prev) => {
        const baseMembers = ensureOwnerMember(prev.nikki.members, ownerUi.providers, ownerUi.customNodes);
        const { id, name } = buildUniqueMemberIdentity(baseMembers, item.name);
        const suggestedIp = suggestNextMemberIp(baseMembers);
        const newMember: UiNikkiMember = {
          id,
          name,
          role: "member",
          enabled: true,
          devices: [
            {
              name: `${name}-Device`,
              ip: suggestedIp,
              mac: "",
              staticDhcp: false
            }
          ],
          providers: [],
          groupPreset: "simple",
          rulePreset: "cn-direct",
          includeDirectToggle: true,
          sourceProfileId: item.id,
          sourceProfileName: item.name,
          importMode,
          importedProject: snapshot
        };
        return {
          ...prev,
          nikki: {
            ...prev.nikki,
            enabled: true,
            members: [...baseMembers, newMember]
          }
        };
      });
      pushToast({
        level: "ok",
        title: `已从本地方案导入成员「${item.name}」`,
        detail:
          importMode === "full"
            ? "完整方案模式：自动隔离订阅、分组与规则链，防命名冲突与串流。"
            : "仅导入订阅源模式：配合轻量分组/规则预设。"
      });
      return expectedIdx;
    },
    [pushToast, resolveLocalProfileSnapshot, updateNikkiWorkspace]
  );

  const resolveMemberIdx = (members: UiNikkiMember[], ref: number | string): number => {
    if (typeof ref === "number") return ref >= 0 && ref < members.length ? ref : -1;
    return members.findIndex((m) => m.id === ref);
  };

  const importLocalProfileToMember = useCallback(
    (memberRef: number | string, profileId: string, importMode?: NikkiMemberImportMode) => {
      const resolved = resolveLocalProfileSnapshot(profileId);
      if (!resolved) {
        pushToast({ level: "error", title: "无法读取所选本地方案" });
        return false;
      }
      const { item, snapshot } = resolved;
      const targetIdx = resolveMemberIdx(nikkiWorkspaceRef.current.nikki.members, memberRef);
      if (targetIdx < 0) return false;
      const target = nikkiWorkspaceRef.current.nikki.members[targetIdx];
      const mode: NikkiMemberImportMode = importMode ?? target.importMode ?? "full";
      updateNikkiWorkspace((prev) => ({
        ...prev,
        nikki: {
          ...prev.nikki,
          members: prev.nikki.members.map((m, idx) =>
            idx === targetIdx
              ? {
                  ...m,
                  sourceProfileId: item.id,
                  sourceProfileName: item.name,
                  importMode: mode,
                  importedProject: snapshot
                }
              : m
          )
        }
      }));
      pushToast({
        level: "ok",
        title: `已将本地方案「${item.name}」导入成员「${target.name || target.id}」`
      });
      return true;
    },
    [pushToast, resolveLocalProfileSnapshot, updateNikkiWorkspace]
  );

  const syncMemberFromLocalProfile = useCallback(
    (memberRef: number | string) => {
      const targetIdx = resolveMemberIdx(nikkiWorkspaceRef.current.nikki.members, memberRef);
      const target = targetIdx >= 0 ? nikkiWorkspaceRef.current.nikki.members[targetIdx] : null;
      if (!target?.sourceProfileId) {
        pushToast({ level: "warn", title: "该成员未关联本地方案" });
        return false;
      }
      const resolved = resolveLocalProfileSnapshot(target.sourceProfileId);
      if (!resolved) {
        pushToast({
          level: "warn",
          title: "关联的本地方案已不存在",
          detail: "请重新选择其他本地方案或导入工程 JSON 文件。"
        });
        return false;
      }
      const { item, snapshot } = resolved;
      updateNikkiWorkspace((prev) => ({
        ...prev,
        nikki: {
          ...prev.nikki,
          members: prev.nikki.members.map((m, idx) =>
            idx === targetIdx
              ? {
                  ...m,
                  sourceProfileName: item.name,
                  importedProject: snapshot
                }
              : m
          )
        }
      }));
      pushToast({
        level: "ok",
        title: `已同步最新方案「${item.name}」至「${target.name || target.id}」`
      });
      return true;
    },
    [pushToast, resolveLocalProfileSnapshot, updateNikkiWorkspace]
  );

  const importJsonFileToMember = useCallback(
    (
      memberRef: number | string | null,
      rawJson: unknown,
      fileName: string,
      importMode: NikkiMemberImportMode = "full"
    ): { ok: boolean; index?: number; error?: string } => {
      let parsed: unknown = rawJson;
      if (typeof rawJson === "string") {
        try {
          parsed = JSON.parse(rawJson);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "JSON 解析失败";
          pushToast({ level: "error", title: "导入工程 JSON 失败", detail: msg });
          return { ok: false, error: msg };
        }
      }
      if (
        !isPlainObject(parsed) ||
        (!Array.isArray(parsed.providers) &&
          !Array.isArray(parsed.customNodes) &&
          !parsed.rules &&
          !parsed.regions)
      ) {
        const msg = "文件内容不是有效的 Mihomo Forge 工程 JSON";
        pushToast({ level: "error", title: "导入工程 JSON 失败", detail: msg });
        return { ok: false, error: msg };
      }
      const snapshot = extractNormalizedProjectSnapshot(parsed);
      if (!snapshot) {
        const msg = "工程 JSON 规范化失败";
        pushToast({ level: "error", title: "导入工程 JSON 失败", detail: msg });
        return { ok: false, error: msg };
      }
      const cleanLabel =
        String(fileName || "imported.json")
          .replace(/\.json$/i, "")
          .trim() || "导入方案";

      if (memberRef === null) {
        const curMembers = nikkiWorkspaceRef.current.nikki.members;
        const hasOwner = curMembers.some((m) => m.role === "owner");
        const expectedIdx = curMembers.length + (hasOwner ? 0 : 1);
        const ownerUi = nikkiOwnerUiRef.current;
        updateNikkiWorkspace((prev) => {
          const baseMembers = ensureOwnerMember(prev.nikki.members, ownerUi.providers, ownerUi.customNodes);
          const { id, name } = buildUniqueMemberIdentity(baseMembers, cleanLabel);
          const suggestedIp = suggestNextMemberIp(baseMembers);
          const newMember: UiNikkiMember = {
            id,
            name,
            role: "member",
            enabled: true,
            devices: [
              {
                name: `${name}-Device`,
                ip: suggestedIp,
                mac: "",
                staticDhcp: false
              }
            ],
            providers: [],
            groupPreset: "simple",
            rulePreset: "cn-direct",
            includeDirectToggle: true,
            sourceProfileName: fileName || cleanLabel,
            importMode,
            importedProject: snapshot
          };
          return {
            ...prev,
            nikki: {
              ...prev.nikki,
              enabled: true,
              members: [...baseMembers, newMember]
            }
          };
        });
        pushToast({
          level: "ok",
          title: `已从 JSON 文件导入新成员「${cleanLabel}」`
        });
        return { ok: true, index: expectedIdx };
      }

      const idx = resolveMemberIdx(nikkiWorkspaceRef.current.nikki.members, memberRef);
      if (idx < 0) return { ok: false, error: "目标成员不存在" };
      const target = nikkiWorkspaceRef.current.nikki.members[idx];
      updateNikkiWorkspace((prev) => ({
        ...prev,
        nikki: {
          ...prev.nikki,
          members: prev.nikki.members.map((m, i) =>
            i === idx
              ? {
                  ...m,
                  sourceProfileId: undefined,
                  sourceProfileName: fileName || cleanLabel,
                  importMode,
                  importedProject: snapshot
                }
              : m
          )
        }
      }));
      pushToast({
        level: "ok",
        title: `已为「${target.name || target.id}」导入 JSON 方案「${fileName || cleanLabel}」`
      });
      return { ok: true, index: idx };
    },
    [pushToast, updateNikkiWorkspace]
  );

  const clearMemberImportedProfile = useCallback(
    (memberRef: number | string) => {
      const targetIdx = resolveMemberIdx(nikkiWorkspaceRef.current.nikki.members, memberRef);
      if (targetIdx < 0) return;
      updateNikkiWorkspace((prev) => ({
        ...prev,
        nikki: {
          ...prev.nikki,
          members: prev.nikki.members.map((m, idx) => {
            if (idx !== targetIdx) return m;
            const next = { ...m };
            delete next.sourceProfileId;
            delete next.sourceProfileName;
            delete next.importMode;
            delete next.importedProject;
            return next;
          })
        }
      }));
      pushToast({ level: "info", title: "已解除导入方案，恢复手动勾选引用方案订阅" });
    },
    [pushToast, updateNikkiWorkspace]
  );

  const setNikkiCarrierYamlFile = useCallback(
    (name: string, content: string) => {
      if (__ROUTER_EDITION__) return;
      const trimmed = String(content || "");
      if (!trimmed.trim()) {
        pushToast({ level: "warn", title: "导入的主载体 YAML 文件为空" });
        return;
      }
      setNikkiCarrierYaml({
        source: "file",
        name: name || "carrier.yaml",
        content: trimmed,
        updatedAt: new Date().toISOString()
      });
      setDirty(true);
      pushToast({
        level: "ok",
        title: `已载入主载体 YAML（仅内存缓存）：${name || "carrier.yaml"}`,
        detail: "重新生成后将自动合体节点、保留 hosts 并改写回环 DNS 端口。"
      });
    },
    [pushToast]
  );

  const useFetchedCarrierYaml = useCallback(() => {
    if (__ROUTER_EDITION__) return;
    const ownerUi = nikkiOwnerUiRef.current;
    const carrierId = ownerUi.carrierProvider.trim();
    if (!carrierId) {
      pushToast({ level: "warn", title: "尚未指定主载体订阅" });
      return;
    }
    const raw = rawFetchedSubsRef.current[carrierId];
    if (!raw || !raw.trim()) {
      pushToast({
        level: "warn",
        title: "当前会话尚无已拉取的主订阅原文",
        detail: "请先在桌面端点击「拉取」主订阅，或直接从本地选择 YAML 文件导入。"
      });
      return;
    }
    const prov = ownerUi.providers.find((p) => p.id.trim() === carrierId);
    setNikkiCarrierYaml({
      source: "fetched",
      name: prov?.name?.trim() || carrierId,
      providerId: carrierId,
      content: raw,
      updatedAt: new Date().toISOString()
    });
    setDirty(true);
    pushToast({
      level: "ok",
      title: `已复用桌面端拉取的主订阅：${prov?.name?.trim() || carrierId}`
    });
  }, [pushToast]);

  const clearNikkiCarrierYaml = useCallback(() => {
    if (__ROUTER_EDITION__) return;
    setNikkiCarrierYaml(null);
    setDirty(true);
    pushToast({ level: "info", title: "已清除内存中的主载体 YAML" });
  }, [pushToast]);

  const hasFetchedCarrierRaw = Boolean(
    nikkiOwnerUi.carrierProvider.trim() && rawFetchedSubs[nikkiOwnerUi.carrierProvider.trim()]?.trim()
  );

  // Profiles CRUD（桌面端仅操作客户端方案；路由器端同步对齐主用户引用方案防编辑与部署错配）
  const switchProfile = useCallback(
    (id: string) => {
      const target = profileStoreRef.current.items.find((x) => x.id === id);
      if (!target) return;
      const curSnap = serializeDraftSnapshot(uiRef.current);
      const nextStore: ProfileStore = {
        v: 1,
        activeId: id,
        items: profileStoreRef.current.items.map((x) =>
          x.id === profileStoreRef.current.activeId
            ? { ...x, data: curSnap, updatedAt: String(curSnap.savedAt) }
            : x
        )
      };
      const nextUi = (target.data ? hydrateUiState(target.data) : null) || createFreshUi();
      profileStoreRef.current = nextStore;
      uiRef.current = nextUi;
      generatedRef.current = null;
      setProfileStore(nextStore);
      setUi(nextUi);
      setGenerated(null);
      setDirty(false);
      persistNativeWorkspace(nextUi, nextStore, fetchSettingsRef.current, themeRef.current, true);
      if (__ROUTER_EDITION__) {
        updateNikkiWorkspace(
          (prevWs) => ({
            ...prevWs,
            ownerProfileId: id,
            ownerSourceMode: "profile-ref",
            nikki: reconcileOwnerProviders(prevWs.nikki, nextUi)
          }),
          { saveImmediate: true, clearGen: true }
        );
      }
      pushToast({ level: "info", title: `已切换到客户端方案「${target.name}」` });
    },
    [persistNativeWorkspace, pushToast, updateNikkiWorkspace]
  );

  const createProfile = useCallback(
    (cloneCurrent: boolean, name?: string) => {
      const curSnap = serializeDraftSnapshot(uiRef.current);
      const id = `prof_${Date.now().toString(36)}`;
      const count = profileStoreRef.current.items.length + 1;
      const nextUi = cloneCurrent
        ? hydrateUiState(curSnap) || createFreshUi()
        : createFreshUi();
      const snap = serializeDraftSnapshot(nextUi);
      const newItem: ProfileItem = {
        id,
        name: (name || "").trim() || (cloneCurrent ? `方案副本 ${count}` : `新方案 ${count}`),
        data: snap,
        updatedAt: String(snap.savedAt)
      };
      const nextStore: ProfileStore = {
        v: 1,
        activeId: id,
        items: [
          ...profileStoreRef.current.items.map((x) =>
            x.id === profileStoreRef.current.activeId
              ? { ...x, data: curSnap, updatedAt: String(curSnap.savedAt) }
              : x
          ),
          newItem
        ]
      };
      profileStoreRef.current = nextStore;
      uiRef.current = nextUi;
      generatedRef.current = null;
      setProfileStore(nextStore);
      setUi(nextUi);
      setGenerated(null);
      setDirty(false);
      persistNativeWorkspace(nextUi, nextStore, fetchSettingsRef.current, themeRef.current, true);
      if (__ROUTER_EDITION__) {
        updateNikkiWorkspace(
          (prevWs) => ({
            ...prevWs,
            ownerProfileId: id,
            ownerSourceMode: "profile-ref",
            nikki: reconcileOwnerProviders(prevWs.nikki, nextUi)
          }),
          { saveImmediate: true, clearGen: true }
        );
      }
      pushToast({ level: "ok", title: `已创建方案「${newItem.name}」` });
    },
    [persistNativeWorkspace, pushToast, updateNikkiWorkspace]
  );

  const renameProfile = useCallback(
    (id: string, name: string) => {
      const safe = name.trim();
      if (!safe) return;
      const next: ProfileStore = {
        ...profileStoreRef.current,
        items: profileStoreRef.current.items.map((x) => (x.id === id ? { ...x, name: safe } : x))
      };
      profileStoreRef.current = next;
      setProfileStore(next);
      persistNativeWorkspace(uiRef.current, next, fetchSettingsRef.current, themeRef.current, true);
    },
    [persistNativeWorkspace]
  );

  const deleteProfile = useCallback(
    (id: string) => {
      if (profileStoreRef.current.items.length <= 1) return;
      const wasActive = profileStoreRef.current.activeId === id;
      const nextItems = profileStoreRef.current.items.filter((x) => x.id !== id);
      const nextActiveId = wasActive ? nextItems[0].id : profileStoreRef.current.activeId;
      const nextStore: ProfileStore = { v: 1, activeId: nextActiveId, items: nextItems };
      profileStoreRef.current = nextStore;
      setProfileStore(nextStore);
      let nextUi = uiRef.current;
      if (wasActive) {
        const active = nextItems[0];
        nextUi = (active?.data ? hydrateUiState(active.data) : null) || createFreshUi();
        uiRef.current = nextUi;
        generatedRef.current = null;
        setUi(nextUi);
        setGenerated(null);
        setDirty(false);
      }
      persistNativeWorkspace(nextUi, nextStore, fetchSettingsRef.current, themeRef.current, true);
      if (nikkiWorkspaceRef.current.ownerProfileId === id || (__ROUTER_EDITION__ && wasActive)) {
        setNikkiCarrierYaml((cur) => (cur?.source === "fetched" ? null : cur));
        const nextOwnerItem = nextItems.find((x) => x.id === nextActiveId) || nextItems[0];
        const nextOwnerUi =
          nextActiveId === nextStore.activeId
            ? nextUi
            : (nextOwnerItem?.data ? hydrateUiState(nextOwnerItem.data) : null) || createFreshUi();
        updateNikkiWorkspace(
          (prevWs) => ({
            ...prevWs,
            ownerProfileId: nextActiveId,
            ...(__ROUTER_EDITION__ ? { ownerSourceMode: "profile-ref" as const } : {}),
            nikki: reconcileOwnerProviders(prevWs.nikki, nextOwnerUi)
          }),
          { saveImmediate: true, clearGen: true }
        );
      }
    },
    [persistNativeWorkspace, updateNikkiWorkspace]
  );

  const importProjectJson = useCallback(
    (raw: unknown) => {
      if (
        isPlainObject(raw) &&
        isPlainObject(raw.nikki) &&
        !Array.isArray(raw.providers) &&
        !isPlainObject(raw.rules) &&
        typeof raw.version !== "string"
      ) {
        return importNikkiWorkspaceJson(raw);
      }
      const hydrated = hydrateUiState(raw);
      if (!hydrated) return { ok: false, error: "JSON 格式无法识别为 Mihomo Forge 工程" };
      const hasBundledNikki = isPlainObject(raw) && isPlainObject(raw.nikki);
      if (
        hasBundledNikki ||
        (nikkiWorkspaceRef.current.ownerSourceMode === "profile-ref" &&
          nikkiWorkspaceRef.current.ownerProfileId === profileStoreRef.current.activeId)
      ) {
        setNikkiCarrierYaml((cur) => (cur?.source === "fetched" ? null : cur));
      }
      replaceUi(hydrated, { clearGen: true, saveImmediate: true });
      if (hasBundledNikki) {
        const hydratedNikki = hydrateNikkiConfig(
          raw.nikki,
          hydrated.providers,
          hydrated.customNodes
        );
        updateNikkiWorkspace(
          (prev) => ({
            ...prev,
            ownerProfileId: profileStoreRef.current.activeId,
            ownerSourceMode: "profile-ref",
            ownerPulledSnapshot: null,
            nikki: hydratedNikki
          }),
          { saveImmediate: true, clearGen: true }
        );
        pushToast({
          level: "ok",
          title: "已导入 Nikki 完整工程",
          detail: "客户端部分已载入当前方案，Nikki 路由配置已独立保存。"
        });
      } else {
        pushToast({ level: "ok", title: "已导入客户端工程配置" });
      }
      return { ok: true };
    },
    [importNikkiWorkspaceJson, pushToast, replaceUi, updateNikkiWorkspace]
  );

  const resetProject = useCallback(() => {
    const fresh = createFreshUi();
    if (
      nikkiWorkspaceRef.current.ownerSourceMode === "profile-ref" &&
      nikkiWorkspaceRef.current.ownerProfileId === profileStoreRef.current.activeId
    ) {
      setNikkiCarrierYaml((cur) => (cur?.source === "fetched" ? null : cur));
    }
    replaceUi(fresh, { clearGen: true, saveImmediate: true });
    pushToast({ level: "info", title: "已恢复默认工程配置" });
  }, [pushToast, replaceUi]);

  // Desktop actions
  const openDesktopDataDir = useCallback(() => {
    if (__ROUTER_EDITION__) return;
    postHostMessage({ type: "open-data-dir" });
  }, []);

  const pickDesktopMihomo = useCallback(() => {
    if (__ROUTER_EDITION__) return;
    postHostMessage({ type: "mihomo-pick" });
  }, []);

  const runDesktopMihomoVerify = useCallback(() => {
    if (!__ROUTER_EDITION__ && !hasBridge) return;
    const nikkiCfg = nikkiWorkspaceRef.current.nikki;
    const verifyingNikki = __ROUTER_EDITION__ || appMode === "nikki" || activeOutTab === "nikki";
    const curGen = generatedRef.current;
    const targetYaml = verifyingNikki ? curGen?.nikki : curGen?.full;
    if (!targetYaml) {
      pushToast({ level: "warn", title: "请先生成配置后再进行内核校验" });
      return;
    }
    const targetName = verifyingNikki
      ? curGen?.nikkiFileName || resolveOutputFileName("nikki", nikkiCfg)
      : OUTPUT_FILE_NAMES.full;
    setDesktopMihomoOutput({
      ok: null,
      text: `正在调用本机内核 -t 检验 ${targetName}，请稍候…`
    });
    const sent = postHostMessage({
      type: "mihomo-test",
      yaml: targetYaml,
      ...(__ROUTER_EDITION__ ? { profileMode: nikkiCfg.profileMode } : {})
    });
    if (!sent) {
      setDesktopMihomoOutput({ ok: false, text: "无法发送内核校验请求（宿主桥接不可用）" });
      pushToast({ level: "error", title: "内核校验请求发送失败" });
    }
  }, [activeOutTab, appMode, hasBridge, pushToast]);

  const pickDesktopExportPath = useCallback(
    (tab?: OutputTabKey) => {
      if (__ROUTER_EDITION__) return;
      const t = tab || activeOutTab;
      const fileName = resolveOutputFileName(t, nikkiWorkspaceRef.current.nikki);
      postHostMessage({ type: "export-pick", fileName });
    },
    [activeOutTab]
  );

  const runDesktopExportOverwrite = useCallback(
    (tab?: OutputTabKey) => {
      if (__ROUTER_EDITION__ || !hasBridge) return;
      const t = tab || activeOutTab;
      const fileName = resolveOutputFileName(t, nikkiWorkspaceRef.current.nikki);
      const content = generatedRef.current ? generatedRef.current[t] || "" : "";
      if (!content) {
        pushToast({ level: "warn", title: `请先生成 ${fileName} 后再覆盖导出` });
        return;
      }
      setDesktopExportOutput({ ok: null, text: `正在备份并写入 ${fileName}…` });
      const sent = postHostMessage({ type: "export-overwrite", content, fileName });
      if (!sent) {
        setDesktopExportOutput({ ok: false, text: "无法发送覆盖导出请求（宿主桥接不可用）" });
        pushToast({ level: "error", title: "覆盖导出请求发送失败" });
      }
    },
    [activeOutTab, hasBridge, pushToast]
  );

  // Router Direct SSH Bridge Actions (v1.3.0)
  const buildRouterWireConfig = useCallback(
    (override?: Partial<RouterConnConfig>): RouterConnConfigWire => {
      if (__ROUTER_EDITION__) {
        return {
          host: "",
          port: 22,
          username: "root",
          authMode: "none",
          keyPath: "",
          rememberSecret: false
        };
      }
      const cfg = { ...routerConfigRef.current, ...override };
      const sec = routerSecretRef.current;
      const wire: RouterConnConfigWire = {
        host: cfg.host.trim() || "192.168.10.1",
        port: Number(cfg.port) > 0 ? Number(cfg.port) : 22,
        username: cfg.username.trim() || "root",
        authMode: cfg.authMode,
        keyPath: cfg.keyPath.trim(),
        rememberSecret: !!cfg.rememberSecret
      };
      if (cfg.authMode === "password" && sec.password !== "") {
        wire.password = sec.password;
      }
      if (cfg.authMode === "key" && sec.keyPassphrase !== "") {
        wire.keyPassphrase = sec.keyPassphrase;
      }
      return wire;
    },
    []
  );

  const updateRouterConfigDraft = useCallback((patch: Partial<RouterConnConfig>) => {
    if (__ROUTER_EDITION__) return;
    setRouterConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateRouterSecret = useCallback((patch: Partial<RouterEphemeralSecret>) => {
    if (__ROUTER_EDITION__) return;
    setRouterSecret((prev) => ({ ...prev, ...patch }));
  }, []);

  const saveRouterConfig = useCallback(
    (
      patch?: Partial<RouterConnConfig>,
      opts?: { clearSavedSecret?: boolean; silent?: boolean }
    ) => {
      if (__ROUTER_EDITION__) return;
      const nextCfg: RouterConnConfig = { ...routerConfigRef.current, ...patch };
      setRouterConfig(nextCfg);
      if (opts?.clearSavedSecret) {
        setRouterSecret({ password: "", keyPassphrase: "" });
      }
      if (!hasBridge) return;
      const wire = buildRouterWireConfig(patch);
      postHostMessage({
        type: "router-config-save",
        config: wire,
        ...(opts?.clearSavedSecret ? { clearSavedSecret: true } : {})
      });
      if (!opts?.silent) {
        pushToast({
          level: "ok",
          title: opts?.clearSavedSecret
            ? "已清除本机保存的路由器凭据"
            : "已保存路由器连接配置"
        });
      }
    },
    [buildRouterWireConfig, hasBridge, pushToast]
  );

  const pickRouterKey = useCallback(() => {
    if (__ROUTER_EDITION__ || !hasBridge) return;
    postHostMessage({ type: "router-pick-key" });
  }, [hasBridge]);

  const sendRouterRequest = useCallback(
    (
      makeMsg: (requestId: string, config: RouterConnConfigWire) => DesktopOutboundMessage,
      override?: Partial<RouterConnConfig>
    ) => {
      if (!__ROUTER_EDITION__ && !hasBridge) {
        pushToast({
          level: "warn",
          title: "离线网页版不支持直连路由器",
          detail: "请使用 Windows 桌面版 MihomoForge.exe 进行 SSH 直连，离线版仍可手动生成与下载脚本。"
        });
        return "";
      }
      const reqId = `router-${++routerReqSeq.current}-${Date.now()}`;
      const wire = buildRouterWireConfig(override);
      const msg = makeMsg(reqId, wire);
      if (!__ROUTER_EDITION__) pendingRouterOpsRef.current[reqId] = msg;
      const sent = postHostMessage(msg);
      if (!sent) {
        if (!__ROUTER_EDITION__) delete pendingRouterOpsRef.current[reqId];
        pushToast({ level: "error", title: "路由器请求发送失败（宿主桥接不可用）" });
        return "";
      }
      return reqId;
    },
    [buildRouterWireConfig, hasBridge, pushToast]
  );

  const testRouterConnection = useCallback(
    (override?: Partial<RouterConnConfig>) => {
      if (!hasBridge) return;
      if (override && !__ROUTER_EDITION__) setRouterConfig((prev) => ({ ...prev, ...override }));
      setRouterTesting(true);
      setRouterTestError("");
      const reqId = sendRouterRequest(
        (requestId, config) => ({
          type: "router-test",
          requestId,
          config
        }),
        override
      );
      if (reqId) latestRouterTestReqRef.current = reqId;
      else setRouterTesting(false);
    },
    [hasBridge, sendRouterRequest]
  );

  const confirmRouterFingerprint = useCallback(
    (trust: boolean) => {
      if (__ROUTER_EDITION__) return;
      const prompt = routerFingerprintPrompt;
      if (!prompt) return;
      const orig = pendingRouterOpsRef.current[prompt.requestId];
      delete pendingRouterOpsRef.current[prompt.requestId];
      setRouterFingerprintPrompt(null);

      if (!trust || !orig) {
        pushToast({
          level: "warn",
          title: "已拒绝未知路由器指纹",
          detail: "SSH 连接已中止，未执行任何远端操作。"
        });
        return;
      }

      const nextReqId = `router-${++routerReqSeq.current}-${Date.now()}`;
      setRouterConfig((prev) => ({ ...prev, trustedFingerprint: prompt.fingerprint }));

      if (orig.type === "router-test") {
        setRouterTesting(true);
        setRouterTestError("");
        latestRouterTestReqRef.current = nextReqId;
        const retryMsg: DesktopOutboundMessage = {
          ...orig,
          requestId: nextReqId,
          trustFingerprint: prompt.fingerprint
        };
        pendingRouterOpsRef.current[nextReqId] = retryMsg;
        if (!postHostMessage(retryMsg)) {
          delete pendingRouterOpsRef.current[nextReqId];
          setRouterTesting(false);
        }
      } else if (orig.type === "router-fetch-devices") {
        setRouterDevicesLoading(true);
        setRouterDevicesError("");
        latestRouterDevicesReqRef.current = nextReqId;
        const retryMsg: DesktopOutboundMessage = {
          ...orig,
          requestId: nextReqId,
          trustFingerprint: prompt.fingerprint
        };
        pendingRouterOpsRef.current[nextReqId] = retryMsg;
        if (!postHostMessage(retryMsg)) {
          delete pendingRouterOpsRef.current[nextReqId];
          setRouterDevicesLoading(false);
        }
      } else if (orig.type === "router-pull-config") {
        setRouterPullLoading(true);
        setRouterPullError("");
        latestRouterPullReqRef.current = nextReqId;
        const retryMsg: DesktopOutboundMessage = {
          ...orig,
          requestId: nextReqId,
          trustFingerprint: prompt.fingerprint
        };
        pendingRouterOpsRef.current[nextReqId] = retryMsg;
        if (!postHostMessage(retryMsg)) {
          delete pendingRouterOpsRef.current[nextReqId];
          setRouterPullLoading(false);
        }
      } else if (orig.type === "router-push-deploy") {
        setRouterPushState((prev) => ({
          ...createInitialPushState(prev.lastBackupId),
          inFlight: true
        }));
        const retryMsg: DesktopOutboundMessage = {
          ...orig,
          requestId: nextReqId,
          trustFingerprint: prompt.fingerprint
        };
        pendingRouterOpsRef.current[nextReqId] = retryMsg;
        if (!postHostMessage(retryMsg)) {
          delete pendingRouterOpsRef.current[nextReqId];
          setRouterPushState((prev) => ({ ...prev, inFlight: false }));
        }
      } else if (orig.type === "router-rollback") {
        setRouterPushState((prev) => ({ ...prev, rollingBack: true, rollbackResult: null }));
        const retryMsg: DesktopOutboundMessage = {
          ...orig,
          requestId: nextReqId,
          trustFingerprint: prompt.fingerprint
        };
        pendingRouterOpsRef.current[nextReqId] = retryMsg;
        if (!postHostMessage(retryMsg)) {
          delete pendingRouterOpsRef.current[nextReqId];
          setRouterPushState((prev) => ({ ...prev, rollingBack: false }));
        }
      }
    },
    [pushToast, routerFingerprintPrompt]
  );

  const fetchRouterDevices = useCallback(() => {
    if (!hasBridge) return;
    setRouterDevicesLoading(true);
    setRouterDevicesError("");
    const reqId = sendRouterRequest((requestId, config) => ({
      type: "router-fetch-devices",
      requestId,
      config
    }));
    if (reqId) latestRouterDevicesReqRef.current = reqId;
    else setRouterDevicesLoading(false);
  }, [hasBridge, sendRouterRequest]);

  const pullRouterConfig = useCallback(() => {
    if (!hasBridge) return;
    setRouterPullLoading(true);
    setRouterPullError("");
    const reqId = sendRouterRequest((requestId, config) => ({
      type: "router-pull-config",
      requestId,
      config
    }));
    if (reqId) latestRouterPullReqRef.current = reqId;
    else setRouterPullLoading(false);
  }, [hasBridge, sendRouterRequest]);

  const clearRouterPullState = useCallback(() => {
    setRouterPullPayload(null);
    setRouterPullParsed(null);
    setRouterPullError("");
  }, []);

  const applyPulledRouterState = useCallback(
    (
      parsed: ParsedPulledNikkiState,
      opts: {
        mode: "update-current" | "new-profile";
        syncOwnerProject?: boolean;
        newProfileName?: string;
      }
    ) => {
      const patch = parsed.ownerProjectPatch;
      const usePulledSnapshot = opts.syncOwnerProject === true;
      const refOwnerUi = nikkiOwnerUiRef.current;

      const buildPulledOwnerUi = (
        base: UiProjectState,
        refProviders: UiProvider[],
        refCarrierId: string
      ): UiProjectState => {
        let nextProviders = base.providers;
        let nextCarrier = base.carrierProvider;
        if (patch.providers.length > 0) {
          const rawPulled = patch.providers.map(hydrateProvider);
          const preserved = preserveRealProviderUrls(rawPulled, refProviders, refCarrierId);
          nextProviders = preserved.providers;
          nextCarrier = preserved.carrierProviderId || patch.carrierProvider || "";
        } else if (patch.carrierProvider) {
          nextCarrier = patch.carrierProvider;
        }
        const nextCustomNodes =
          patch.customNodes.length > 0
            ? patch.customNodes.map(hydrateCustomNode)
            : base.customNodes;
        const nextCustomRps =
          patch.customRuleProviders.length > 0
            ? normalizeCustomRuleProviders(patch.customRuleProviders).map((x) => ({
                name: String(x.name ?? ""),
                behavior: (x.behavior === "ipcidr" || x.behavior === "classical"
                  ? x.behavior
                  : "domain") as UiCustomRuleProvider["behavior"],
                format: (x.format === "yaml" || x.format === "text"
                  ? x.format
                  : "mrs") as UiCustomRuleProvider["format"],
                url: String(x.url ?? ""),
                interval: String(x.interval ?? 86400)
              }))
            : base.customRuleProviders;
        const nextBuiltinRps =
          Object.keys(patch.builtinRuleProviders || {}).length > 0
            ? normalizeBuiltinRuleProviders(patch.builtinRuleProviders)
            : base.builtinRuleProviders;
        const nextRuleItems =
          patch.ruleItems.length > 0
            ? hydrateRuleItems({ items: patch.ruleItems })
            : base.ruleItems;

        return {
          ...base,
          providers: nextProviders,
          carrierProvider: nextCarrier,
          customNodes: nextCustomNodes,
          customRuleProviders: nextCustomRps,
          builtinRuleProviders: nextBuiltinRps,
          ruleItems: nextRuleItems
        };
      };

      if (opts.mode === "new-profile") {
        // 新建独立客户端方案（绝不覆盖现有客户端方案，且自动保留匹配到的真实订阅 URL），并让独立 Nikki 引用该新方案
        const curSnap = serializeDraftSnapshot(uiRef.current);
        const fresh = createFreshUi();
        const nextClientUi = buildPulledOwnerUi(
          fresh,
          refOwnerUi.providers,
          refOwnerUi.carrierProvider
        );
        const snap = serializeDraftSnapshot(nextClientUi);
        const id = `prof_${Date.now().toString(36)}`;
        const name =
          (opts.newProfileName || "").trim() ||
          `路由器配置 (${routerConfigRef.current.host || "Nikki"})`;
        const newItem: ProfileItem = {
          id,
          name,
          data: snap,
          updatedAt: String(snap.savedAt)
        };
        const nextStore: ProfileStore = {
          v: 1,
          activeId: __ROUTER_EDITION__ ? id : profileStoreRef.current.activeId,
          items: [
            ...profileStoreRef.current.items.map((x) =>
              x.id === profileStoreRef.current.activeId
                ? { ...x, data: curSnap, updatedAt: String(curSnap.savedAt) }
                : x
            ),
            newItem
          ]
        };
        profileStoreRef.current = nextStore;
        setProfileStore(nextStore);
        if (__ROUTER_EDITION__) {
          uiRef.current = nextClientUi;
          setUi(nextClientUi);
        }
        persistNativeWorkspace(
          __ROUTER_EDITION__ ? nextClientUi : uiRef.current,
          nextStore,
          fetchSettingsRef.current,
          themeRef.current,
          true
        );

        const hydratedNikki = hydrateNikkiConfig(
          { ...parsed.nikki, enabled: true },
          nextClientUi.providers,
          nextClientUi.customNodes
        );
        updateNikkiWorkspace(
          (prev) => ({
            ...prev,
            ownerProfileId: id,
            ownerSourceMode: "profile-ref",
            ownerPulledSnapshot: null,
            nikki: hydratedNikki
          }),
          { saveImmediate: true, clearGen: true }
        );

        if (parsed.carrierYaml && parsed.carrierYaml.trim()) {
          setNikkiCarrierYaml({
            source: "file",
            name: `router:${routerPullPayload?.profileFileName || "carrier.yaml"}`,
            content: parsed.carrierYaml,
            updatedAt: new Date().toISOString()
          });
        } else {
          setNikkiCarrierYaml(null);
        }
        pushToast({
          level: "ok",
          title: `已另存为新客户端方案「${name}」并由独立 Nikki 引用`,
          detail: "原有客户端方案与订阅链接保持原样未改动。"
        });
        return;
      }

      // 方式 A（默认）：仅更新独立的 nikki-workspace.json，绝对不修改任何客户端方案
      if (usePulledSnapshot) {
        const pulledOwnerUi = buildPulledOwnerUi(
          refOwnerUi,
          refOwnerUi.providers,
          refOwnerUi.carrierProvider
        );
        const snapshot = serializeDraftSnapshot(pulledOwnerUi);
        const hydratedNikki = hydrateNikkiConfig(
          { ...parsed.nikki, enabled: true },
          pulledOwnerUi.providers,
          pulledOwnerUi.customNodes
        );
        updateNikkiWorkspace(
          (prev) => ({
            ...prev,
            ownerSourceMode: "pulled-snapshot",
            ownerPulledSnapshot: snapshot,
            nikki: hydratedNikki
          }),
          { saveImmediate: true, clearGen: true }
        );
      } else {
        const rawHydrated = hydrateNikkiConfig(
          { ...parsed.nikki, enabled: true },
          refOwnerUi.providers,
          refOwnerUi.customNodes
        );
        updateNikkiWorkspace(
          (prev) => ({
            ...prev,
            ownerSourceMode: "profile-ref",
            nikki: reconcileOwnerProviders(rawHydrated, refOwnerUi)
          }),
          { saveImmediate: true, clearGen: true }
        );
      }

      if (parsed.carrierYaml && parsed.carrierYaml.trim()) {
        setNikkiCarrierYaml({
          source: "file",
          name: `router:${routerPullPayload?.profileFileName || "carrier.yaml"}`,
          content: parsed.carrierYaml,
          updatedAt: new Date().toISOString()
        });
      }
      pushToast({
        level: "ok",
        title: "已将路由器配置更新到独立 Nikki 配置",
        detail: usePulledSnapshot
          ? "主用户拉取快照仅保存在独立 Nikki 配置中，客户端方案与真实订阅链接未受任何改动。"
          : "已更新成员、设备与网络参数，主用户继续只读引用本地客户端方案（真实订阅链接完好无损）。"
      });
    },
    [persistNativeWorkspace, pushToast, routerPullPayload?.profileFileName, updateNikkiWorkspace]
  );

  const pushRouterDeploy = useCallback(
    (options: RouterPushOptions): boolean => {
      if (!__ROUTER_EDITION__ && !hasBridge) {
        pushToast({
          level: "warn",
          title: "离线网页版不支持一键推送",
          detail: "请使用桌面版 MihomoForge.exe，或手动下载配置与部署脚本。"
        });
        return false;
      }
      if (!validation.ok) {
        pushToast({
          level: "error",
          title: `配置存在 ${validation.errors.length} 项错误，无法推送`,
          detail: validation.errors[0]
        });
        return false;
      }

      const now = new Date();
      const nikkiCfg = nikkiWorkspaceRef.current.nikki;
      const ownerUi = nikkiOwnerUiRef.current;
      const useInlineCarrier =
        nikkiCfg.profileMode === "standalone" && Boolean(nikkiCarrierYaml?.content);
      let yamlContent = "";
      let deployScript = "";
      let declarativeSpec: ReturnType<typeof buildNikkiDeclarativeSpec> | undefined;
      try {
        yamlContent =
          nikkiCfg.profileMode === "mixin"
            ? buildNikkiMixin(nikkiAssembled.project, { now })
            : buildNikkiConfig(nikkiAssembled.project, {
                now,
                carrierYaml: useInlineCarrier ? nikkiCarrierYaml?.content : undefined
              });
        deployScript = __ROUTER_EDITION__
          ? ""
          : buildNikkiDeployScript(nikkiAssembled.project, { now });
        declarativeSpec = __ROUTER_EDITION__
          ? buildNikkiDeclarativeSpec(nikkiAssembled.project)
          : undefined;
      } catch (err) {
        pushToast({
          level: "error",
          title: "Nikki 配置编译失败，已取消推送",
          detail: err instanceof Error ? err.message : String(err)
        });
        return false;
      }
      const profileFileName = resolveOutputFileName("nikki", nikkiCfg);

      // Keep preview in sync with pushed artifacts (never mutates client profiles)
      const prevGen = generatedRef.current;
      const nextGen: GeneratedArtifacts = {
        full: prevGen?.full || "",
        merge: prevGen?.merge || "",
        script: prevGen?.script || "",
        override: prevGen?.override || "",
        nikki: yamlContent,
        nikkiDeploy: deployScript,
        nikkiFileName: profileFileName,
        meta: {
          providers: prevGen?.meta.providers ?? ownerUi.providers.length,
          groups: prevGen?.meta.groups ?? 0,
          rules: prevGen?.meta.rules ?? ownerUi.ruleItems.length,
          carrierProvider: ownerUi.carrierProvider.trim(),
          nikkiEnabled: true,
          nikkiProfileMode: nikkiCfg.profileMode
        },
        generatedAt: now.toISOString()
      };
      generatedRef.current = nextGen;
      setGenerated(nextGen);
      setDirty(false);

      if (__ROUTER_EDITION__ && routerWorkspaceDirty) {
        saveWorkspaceToRouter();
      }

      setRouterPushState((prev) => ({
        ...createInitialPushState(prev.lastBackupId),
        inFlight: true
      }));

      const reqId = sendRouterRequest((requestId, config) => ({
        type: "router-push-deploy",
        requestId,
        config,
        payload: {
          profileMode: nikkiCfg.profileMode,
          profileFileName,
          yamlContent,
          deployScript,
          ...(declarativeSpec ? { declarativeSpec } : {}),
          applyUci: options.applyUci,
          applyStaticDhcp: options.applyStaticDhcp,
          disableFlowOffload: options.disableFlowOffload,
          restartNikki: options.restartNikki
        }
      }));
      if (!reqId) {
        setRouterPushState((prev) => ({ ...prev, inFlight: false }));
        return false;
      }
      return true;
    },
    [
      hasBridge,
      nikkiAssembled.project,
      nikkiCarrierYaml?.content,
      pushToast,
      routerWorkspaceDirty,
      saveWorkspaceToRouter,
      sendRouterRequest,
      validation
    ]
  );

  const rollbackRouterDeploy = useCallback(
    (backupId?: string) => {
      if (!hasBridge) return;
      const targetId = String(backupId || routerPushStateRef.current.lastBackupId || "").trim();
      if (!targetId) {
        pushToast({ level: "warn", title: "没有可回滚的远端备份编号" });
        return;
      }
      setRouterPushState((prev) => ({ ...prev, rollingBack: true, rollbackResult: null }));
      const reqId = sendRouterRequest((requestId, config) => ({
        type: "router-rollback",
        requestId,
        config,
        backupId: targetId
      }));
      if (!reqId) {
        setRouterPushState((prev) => ({ ...prev, rollingBack: false }));
      }
    },
    [hasBridge, pushToast, sendRouterRequest]
  );

  const resetRouterPushState = useCallback(() => {
    setRouterPushState((prev) => createInitialPushState(prev.lastBackupId));
  }, []);

  const routerConnected = Boolean(hasBridge && routerHealth);

  // 向后兼容投影：ui.nikki 反映独立保存的 nikkiWorkspace.nikki，同时内部 ui 保持纯净客户端状态
  const uiWithNikki = useMemo<UiProjectState>(
    () => ({ ...ui, nikki: nikkiWorkspace.nikki }),
    [nikkiWorkspace.nikki, ui]
  );

  const value: ForgeContextValue = {
    hasBridge,
    ui: uiWithNikki,
    profileStore,
    activeProfileId: profileStore.activeId,
    activeProfile,
    fetchedSubs,
    fetchSettings,
    fetchInFlight,
    desktopDataDir,
    desktopMihomoPath,
    desktopMihomoOutput,
    desktopExportPath,
    desktopExportOutput,
    appMode,
    setAppMode,
    activeNav,
    setActiveNav,
    activeOutTab,
    setActiveOutTab,
    commandPaletteOpen,
    setCommandPaletteOpen,
    themeMode,
    themeSeed,
    reducedMotion,
    setTheme,
    setReducedMotion,
    assembled,
    validation,
    liveNodePool,
    liveClassification,
    regionLiveCounts,
    otherLiveCount,
    generated,
    dirty,
    toasts,
    pushToast,
    dismissToast,
    regexRequest,
    openRegex: setRegexRequest,
    closeRegex: () => setRegexRequest(null),
    updateUi,
    replaceUi,
    generate,
    addProvider,
    updateProvider,
    removeProvider,
    cloneProvider,
    moveProvider,
    renumberProviders,
    toggleCarrierProvider,
    setFetchSettings,
    fetchProvider,
    fetchAllProviders,
    syncProviderExtraHosts,
    clearProviderExtraHosts,
    syncProviderExtraProxyDns,
    clearProviderExtraProxyDns,
    addCustomNode,
    updateCustomNode,
    removeCustomNode,
    cloneCustomNode,
    importCustomNodes,
    addCustomGroup,
    updateCustomGroup,
    removeCustomGroup,
    cloneCustomGroup,
    moveCustomGroup,
    nikkiWorkspace,
    nikki: nikkiWorkspace.nikki,
    nikkiOwnerUi,
    nikkiOwnerProfile,
    nikkiAssembled,
    setNikkiOwnerProfileId,
    setNikkiOwnerSourceMode,
    clearNikkiPulledSnapshot,
    exportNikkiProjectJson,
    importNikkiWorkspaceJson,
    nikkiCarrierYaml,
    hasFetchedCarrierRaw,
    updateNikki,
    setNikkiEnabled,
    addNikkiMember,
    updateNikkiMember,
    moveNikkiDevice,
    removeNikkiMember,
    addMemberFromLocalProfile,
    importLocalProfileToMember,
    syncMemberFromLocalProfile,
    importJsonFileToMember,
    clearMemberImportedProfile,
    setNikkiCarrierYamlFile,
    useFetchedCarrierYaml,
    clearNikkiCarrierYaml,
    switchProfile,
    createProfile,
    renameProfile,
    deleteProfile,
    importProjectJson,
    resetProject,
    openDesktopDataDir,
    pickDesktopMihomo,
    runDesktopMihomoVerify,
    pickDesktopExportPath,
    runDesktopExportOverwrite,
    routerConnectOpen,
    setRouterConnectOpen,
    routerConfig,
    routerSecret,
    routerHealth,
    routerConnected,
    routerTesting,
    routerTestError,
    routerFingerprintPrompt,
    routerDevices,
    routerDevicesLoading,
    routerDevicesError,
    routerPullLoading,
    routerPullError,
    routerPullPayload,
    routerPullParsed,
    routerPushState,
    updateRouterConfigDraft,
    updateRouterSecret,
    saveRouterConfig,
    pickRouterKey,
    testRouterConnection,
    confirmRouterFingerprint,
    fetchRouterDevices,
    pullRouterConfig,
    clearRouterPullState,
    applyPulledRouterState,
    pushRouterDeploy,
    rollbackRouterDeploy,
    resetRouterPushState,
    isRouterEdition: __ROUTER_EDITION__,
    routerWorkspaceDirty,
    routerWorkspaceSaving,
    routerWorkspaceSavedAt,
    routerBackups,
    routerAuthRequired,
    saveWorkspaceToRouter
  };

  return <ForgeContext.Provider value={value}>{children}</ForgeContext.Provider>;
};

export function useForge(): ForgeContextValue {
  const ctx = useContext(ForgeContext);
  if (!ctx) throw new Error("useForge must be used inside ForgeProvider");
  return ctx;
}
