import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  buildArtifacts,
  buildFullConfig,
  CUSTOM_GROUP_INTERVAL,
  CUSTOM_GROUP_LB_STRATEGY_DEFAULT,
  CUSTOM_GROUP_TOLERANCE,
  DEFAULT_FULL_CONFIG_PORT,
  defaultProject,
  defaultRuleItems,
  effectiveRegionOrder,
  INFO_FILTER,
  inspectSubscriptionPayload,
  normalizeBuiltinRuleProviders,
  normalizeCustomRuleProviders,
  normalizeProject,
  normalizeRegionOrder,
  REGION_ORDER,
  REGIONS,
  simulateNodeClassification,
  TEST_URL,
  validateProject,
  VERSION
} from "@engine";
import {
  hasWebViewBridge,
  postDesktopMessage,
  subscribeDesktopMessages,
  type DesktopInboundMessage
} from "../bridge/desktop";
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
import { formatUserinfoSummary, OUTPUT_FILE_NAMES } from "./formatters";
import type {
  ExtraHostsMap,
  ExtraProxyDnsMap,
  FetchedSubEntry,
  FetchSettings,
  GeneratedArtifacts,
  LiveNodeEntry,
  NavSection,
  OutputTabKey,
  ProfileItem,
  ProfileStore,
  ToastItem,
  UiCustomGroup,
  UiCustomNode,
  UiCustomRuleProvider,
  UiProjectState,
  UiProvider,
  UiRegionConfig,
  UiRuleItem
} from "./types";

const STORAGE_KEY = "mihomo-forge:v1:draft";
const PROFILES_KEY = "mihomo-forge:profiles:v1";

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
    fullDnsForeign: ""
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

  const regionOrder = effectiveRegionOrder(raw.regionOrder);
  const builtinRuleProviders = normalizeBuiltinRuleProviders(raw.builtinRuleProviders);
  const customRuleProviders = normalizeCustomRuleProviders(raw.customRuleProviders).map((x) => ({
    name: String(x.name ?? ""),
    behavior: (x.behavior === "ipcidr" || x.behavior === "classical" ? x.behavior : "domain") as UiCustomRuleProvider["behavior"],
    format: (x.format === "yaml" || x.format === "text" ? x.format : "mrs") as UiCustomRuleProvider["format"],
    url: String(x.url ?? ""),
    interval: String(x.interval ?? 86400)
  }));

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

  return {
    providers,
    carrierProvider: typeof raw.carrierProvider === "string" ? raw.carrierProvider.trim() : "",
    customNodes,
    customGroups,
    regions,
    regionOrder,
    builtinRuleProviders,
    customRuleProviders,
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
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : undefined
  };
}

export function serializeDraftSnapshot(ui: UiProjectState): Record<string, unknown> {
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

export function assembleProjectFromUi(ui: UiProjectState): {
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

  return { project, badAdvancedErrors };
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
  activeProfile: ProfileItem;
  fetchedSubs: Record<string, FetchedSubEntry>;
  fetchSettings: FetchSettings;
  fetchInFlight: Record<string, boolean>;
  desktopDataDir: string;
  desktopMihomoPath: string;
  desktopMihomoOutput: { ok: boolean | null; text: string };
  desktopExportPath: string;
  desktopExportOutput: { ok: boolean | null; text: string };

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
}

const ForgeContext = createContext<ForgeContextValue | null>(null);

export const ForgeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialRef = useRef<{ store: ProfileStore; ui: UiProjectState } | null>(null);
  if (!initialRef.current) initialRef.current = loadInitialProfileStore();

  const hasBridge = useMemo(() => hasWebViewBridge(), []);
  const [ui, setUi] = useState<UiProjectState>(initialRef.current.ui);
  const [profileStore, setProfileStore] = useState<ProfileStore>(initialRef.current.store);
  const [fetchedSubs, setFetchedSubs] = useState<Record<string, FetchedSubEntry>>({});
  const [fetchSettings, setFetchSettingsState] = useState<FetchSettings>({
    proxyMode: "system",
    proxyUrl: "http://127.0.0.1:7897"
  });
  const [fetchInFlight, setFetchInFlight] = useState<Record<string, boolean>>({});
  const [desktopDataDir, setDesktopDataDir] = useState("");
  const [desktopMihomoPath, setDesktopMihomoPath] = useState("");
  const [desktopMihomoOutput, setDesktopMihomoOutput] = useState<{ ok: boolean | null; text: string }>({
    ok: null,
    text: ""
  });
  const [desktopExportPath, setDesktopExportPath] = useState("");
  const [desktopExportOutput, setDesktopExportOutput] = useState<{ ok: boolean | null; text: string }>({
    ok: null,
    text: ""
  });

  const [activeNav, setActiveNav] = useState<NavSection>("sources");
  const [activeOutTab, setActiveOutTab] = useState<OutputTabKey>("full");
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const m = localStorage.getItem(THEME_MODE_KEY);
      if (m === "dark" || m === "light" || m === "system") return m;
    } catch {
      /* ignore */
    }
    return "light";
  });
  const [themeSeed, setThemeSeed] = useState<string>(() => {
    try {
      return normalizeSeedHex(localStorage.getItem(THEME_SEED_KEY) || DEFAULT_THEME_SEED);
    } catch {
      return DEFAULT_THEME_SEED;
    }
  });
  const [reducedMotion, setReducedMotionState] = useState<boolean>(() => {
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

  const fetchReqSeq = useRef(0);
  const nativeWorkspaceTimer = useRef<number>(0);
  const nativeCacheTimer = useRef<number>(0);

  // Refs synced cleanly for async callbacks & desktop listener
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const profileStoreRef = useRef(profileStore);
  profileStoreRef.current = profileStore;
  const fetchSettingsRef = useRef(fetchSettings);
  fetchSettingsRef.current = fetchSettings;
  const themeRef = useRef({ mode: themeMode, seed: themeSeed });
  themeRef.current = { mode: themeMode, seed: themeSeed };
  const fetchedSubsRef = useRef(fetchedSubs);
  fetchedSubsRef.current = fetchedSubs;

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
      if (nativeWorkspaceTimer.current) {
        window.clearTimeout(nativeWorkspaceTimer.current);
        nativeWorkspaceTimer.current = 0;
      }
      const send = () => {
        nativeWorkspaceTimer.current = 0;
        postDesktopMessage({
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

  const persistNodeCache = useCallback(
    (subs: Record<string, FetchedSubEntry>, immediate = false) => {
      if (!hasBridge) return;
      if (nativeCacheTimer.current) {
        window.clearTimeout(nativeCacheTimer.current);
        nativeCacheTimer.current = 0;
      }
      const send = () => {
        nativeCacheTimer.current = 0;
        postDesktopMessage({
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
      const safeSeed = normalizeSeedHex(seedHex);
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

  const updateUi = useCallback(
    (updater: (prev: UiProjectState) => UiProjectState) => {
      setUi((prev) => {
        const next = updater(prev);
        setDirty(true);
        persistNativeWorkspace(
          next,
          profileStoreRef.current,
          fetchSettingsRef.current,
          themeRef.current
        );
        return next;
      });
    },
    [persistNativeWorkspace]
  );

  const replaceUi = useCallback(
    (next: UiProjectState, opts?: { clearGen?: boolean; saveImmediate?: boolean }) => {
      setUi(next);
      if (opts?.clearGen) {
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

  // Desktop bridge subscription
  useEffect(() => {
    if (!hasBridge) return;
    const unsub = subscribeDesktopMessages((msg: DesktopInboundMessage) => {
      if (msg.type === "workspace-loaded") {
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
                  clean[k] = {
                    ...(rec as unknown as FetchedSubEntry),
                    hasCustomHosts,
                    hasCustomProxyDns
                  };
                }
              }
              setFetchedSubs(clean);
            }
          } catch {
            /* ignore */
          }
        }

        const rawWs = String(msg.workspaceJson || "").trim();
        if (!rawWs) {
          // 首次迁移 localStorage -> workspace.json
          persistNativeWorkspace(
            uiRef.current,
            profileStoreRef.current,
            fetchSettingsRef.current,
            themeRef.current,
            true
          );
          return;
        }
        try {
          const ws = JSON.parse(rawWs);
          if (!isPlainObject(ws)) return;
          const nextMode =
            ws.theme === "dark" || ws.theme === "light" || ws.theme === "system"
              ? ws.theme
              : themeRef.current.mode;
          const nextSeed = ws.themeSeed ? normalizeSeedHex(ws.themeSeed) : themeRef.current.seed;
          setThemeMode(nextMode);
          setThemeSeed(nextSeed);
          applyM3Theme(nextSeed, nextMode);

          if (isPlainObject(ws.fetchSettings)) {
            const pm = ws.fetchSettings.proxyMode;
            const pu = String(ws.fetchSettings.proxyUrl || "").trim();
            setFetchSettingsState((prev) => ({
              proxyMode: pm === "direct" || pm === "custom" ? pm : "system",
              proxyUrl: pu || prev.proxyUrl
            }));
          }

          let nextStore = profileStoreRef.current;
          if (
            isPlainObject(ws.profileStore) &&
            ws.profileStore.v === 1 &&
            Array.isArray(ws.profileStore.items) &&
            ws.profileStore.items.length > 0
          ) {
            nextStore = ws.profileStore as unknown as ProfileStore;
            setProfileStore(nextStore);
            try {
              localStorage.setItem(PROFILES_KEY, JSON.stringify(nextStore));
            } catch {
              /* ignore */
            }
          }
          const active =
            nextStore.items.find((it) => it.id === nextStore.activeId) || nextStore.items[0];
          const draft = active?.data || ws.draft;
          const restored = hydrateUiState(draft);
          if (restored) {
            setUi(restored);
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
        } catch {
          /* ignore */
        }
        return;
      }

      if (msg.type === "workspace-error") {
        pushToast({
          level: "warn",
          title: "本机工作区读写提示",
          detail: msg.message || "读写失败"
        });
        return;
      }

      if (msg.type === "sub-fetch-result") {
        const pid = String(msg.providerId || "").trim();
        if (pid) {
          setFetchInFlight((prev) => {
            const copy = { ...prev };
            delete copy[pid];
            return copy;
          });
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

        const parsed = inspectSubscriptionPayload(String(msg.content || ""));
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
          setFetchedSubs(nextSubs);
          persistNodeCache(nextSubs, true);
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

      if (msg.type === "mihomo-path") {
        setDesktopMihomoPath(String(msg.path || "").trim());
        return;
      }

      if (msg.type === "mihomo-result") {
        if (msg.path) setDesktopMihomoPath(String(msg.path).trim());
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

      if (msg.type === "export-path") {
        setDesktopExportPath(String(msg.path || "").trim());
        return;
      }

      if (msg.type === "export-result") {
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
      }
    });

    postDesktopMessage({ type: "workspace-init" });
    postDesktopMessage({ type: "mihomo-init" });
    postDesktopMessage({ type: "export-init" });
    return unsub;
  }, [hasBridge, persistNativeWorkspace, persistNodeCache, pushToast]);

  // Global Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const assembled = useMemo(() => assembleProjectFromUi(ui), [ui]);
  const validation = useMemo(() => {
    const res = validateProject(assembled.project);
    const errors = [...(res.errors || [])];
    for (const [idxStr, err] of Object.entries(assembled.badAdvancedErrors)) {
      const idx = Number(idxStr);
      const nm = ui.customNodes[idx]?.name || `#${idx + 1}`;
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
  }, [assembled, ui.customNodes]);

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
        const rawName = String(item?.name || "").trim();
        if (!rawName) continue;
        if (excRe && excRe.test(rawName)) continue;
        const name = prefix && !rawName.startsWith(prefix) ? prefix + rawName : rawName;
        pool.push({ name, rawName, providerId: pid, providerName: pname, type: item.type || "" });
      }
    }
    for (const n of ui.customNodes) {
      const name = String(n.name || "").trim();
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

  const activeProfile = useMemo(
    () => profileStore.items.find((x) => x.id === profileStore.activeId) || profileStore.items[0],
    [profileStore]
  );

  const generate = useCallback(
    (opts?: { navigateToExport?: boolean }) => {
      if (!validation.ok) {
        pushToast({
          level: "error",
          title: `配置存在 ${validation.errors.length} 项错误，无法生成`,
          detail: validation.errors[0]
        });
        if (opts?.navigateToExport) setActiveNav("export");
        return false;
      }
      const now = new Date();
      const full = buildFullConfig(assembled.project, { now });
      const arts = buildArtifacts(assembled.project, { now });
      const groupCount = Array.isArray(arts.meta.groups) ? arts.meta.groups.length : 0;
      setGenerated({
        full,
        merge: arts.merge,
        script: arts.script,
        override: arts.override,
        meta: {
          providers: arts.meta.providers,
          groups: groupCount,
          rules: arts.meta.rules,
          carrierProvider: arts.meta.carrierProvider
        },
        generatedAt: now.toISOString()
      });
      setDirty(false);
      if (ui.carrierProvider.trim()) setActiveOutTab("override");
      else if (activeOutTab === "override") setActiveOutTab("full");
      if (opts?.navigateToExport !== false) setActiveNav("export");
      pushToast({
        level: validation.warnings.length > 0 ? "warn" : "ok",
        title: `生成成功：${groupCount} 个策略组 · ${arts.meta.rules} 条规则`,
        detail:
          validation.warnings.length > 0
            ? `有 ${validation.warnings.length} 条建议提示，可在部署页查看。`
            : undefined
      });
      return true;
    },
    [activeOutTab, assembled.project, pushToast, ui.carrierProvider, validation]
  );

  // Provider CRUD & Fetching
  const addProvider = useCallback(() => {
    let nextIdx = 0;
    updateUi((prev) => {
      nextIdx = prev.providers.length;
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
      return { ...prev, providers: [...prev.providers, newProv] };
    });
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
        setFetchedSubs((prev) => {
          if (!prev[oldPid] || prev[newPid]) return prev;
          const next = { ...prev, [newPid]: prev[oldPid] };
          delete next[oldPid];
          persistNodeCache(next, false);
          return next;
        });
        setFetchInFlight((prev) => {
          if (!prev[oldPid]) return prev;
          const next = { ...prev, [newPid]: true };
          delete next[oldPid];
          return next;
        });
      }
    },
    [persistNodeCache, updateUi]
  );

  const removeProvider = useCallback(
    (index: number) => {
      updateUi((prev) => {
        const target = prev.providers[index];
        const removedId = target?.id.trim();
        const providers = prev.providers.filter((_, i) => i !== index);
        const carrierProvider = removedId && prev.carrierProvider.trim() === removedId ? "" : prev.carrierProvider;
        const customGroups = removedId
          ? prev.customGroups.map((g) => ({
              ...g,
              providers: g.providers.filter((id) => id !== removedId)
            }))
          : prev.customGroups;
        return { ...prev, providers, carrierProvider, customGroups };
      });
    },
    [updateUi]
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
    updateUi((prev) => {
      let carrierProvider = prev.carrierProvider.trim();
      const providers = prev.providers.map((p, i) => {
        const oldId = p.id.trim();
        const m = /^\d{1,3}_(.+)$/.exec(oldId);
        const newId = `${String(i + 1).padStart(2, "0")}_${m ? m[1] : oldId || "provider"}`;
        if (oldId && oldId !== newId) idMap[oldId] = newId;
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
      setFetchedSubs((prev) => {
        const next: Record<string, FetchedSubEntry> = {};
        for (const k of Object.keys(prev)) next[idMap[k] || k] = prev[k];
        persistNodeCache(next, false);
        return next;
      });
    }
    pushToast({ level: "ok", title: "已按当前顺序重编号机场 ID" });
  }, [persistNodeCache, pushToast, updateUi]);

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
      pushToast({
        level: "info",
        title: off ? `已取消主订阅「${target.name || pid}」` : `已设「${target.name || pid}」为主订阅`,
        detail: off
          ? undefined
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
      setFetchInFlight((prev) => ({ ...prev, [pid]: true }));
      const reqId = `fetch-${++fetchReqSeq.current}-${Date.now()}`;
      postDesktopMessage({
        type: "sub-fetch",
        requestId: reqId,
        providerId: pid,
        url,
        ua: p.ua.trim() || "clash-verge/v2.0.0",
        proxyMode: fetchSettingsRef.current.proxyMode,
        proxyUrl: fetchSettingsRef.current.proxyUrl || "http://127.0.0.1:7897"
      });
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
        detail: "生成配置时将自动合并写入 forge-override.js 与 mihomo 完整配置。"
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
    let idx = 0;
    updateUi((prev) => {
      idx = prev.customNodes.length;
      const node = hydrateCustomNode({
        name: `自建节点 ${idx + 1}`,
        type: "ss",
        server: "",
        port: 443,
        cipher: "aes-256-gcm",
        password: "",
        udp: true
      });
      return { ...prev, customNodes: [...prev.customNodes, node] };
    });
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
      let idx = 0;
      updateUi((prev) => {
        idx = prev.customGroups.length;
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
        return { ...prev, customGroups: [...prev.customGroups, base] };
      });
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

  // Profiles CRUD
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
      setProfileStore(nextStore);
      setUi(nextUi);
      setGenerated(null);
      setDirty(false);
      persistNativeWorkspace(nextUi, nextStore, fetchSettingsRef.current, themeRef.current, true);
      pushToast({ level: "info", title: `已切换到方案「${target.name}」` });
    },
    [persistNativeWorkspace, pushToast]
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
      setProfileStore(nextStore);
      setUi(nextUi);
      setGenerated(null);
      setDirty(false);
      persistNativeWorkspace(nextUi, nextStore, fetchSettingsRef.current, themeRef.current, true);
      pushToast({ level: "ok", title: `已创建方案「${newItem.name}」` });
    },
    [persistNativeWorkspace, pushToast]
  );

  const renameProfile = useCallback(
    (id: string, name: string) => {
      const safe = name.trim();
      if (!safe) return;
      setProfileStore((prev) => {
        const next: ProfileStore = {
          ...prev,
          items: prev.items.map((x) => (x.id === id ? { ...x, name: safe } : x))
        };
        persistNativeWorkspace(uiRef.current, next, fetchSettingsRef.current, themeRef.current, true);
        return next;
      });
    },
    [persistNativeWorkspace]
  );

  const deleteProfile = useCallback(
    (id: string) => {
      if (profileStoreRef.current.items.length <= 1) return;
      const nextItems = profileStoreRef.current.items.filter((x) => x.id !== id);
      const nextActiveId =
        profileStoreRef.current.activeId === id ? nextItems[0].id : profileStoreRef.current.activeId;
      const nextStore: ProfileStore = { v: 1, activeId: nextActiveId, items: nextItems };
      setProfileStore(nextStore);
      let nextUi = uiRef.current;
      if (profileStoreRef.current.activeId === id) {
        const active = nextItems[0];
        nextUi = (active?.data ? hydrateUiState(active.data) : null) || createFreshUi();
        setUi(nextUi);
        setGenerated(null);
        setDirty(false);
      }
      persistNativeWorkspace(nextUi, nextStore, fetchSettingsRef.current, themeRef.current, true);
    },
    [persistNativeWorkspace]
  );

  const importProjectJson = useCallback(
    (raw: unknown) => {
      const hydrated = hydrateUiState(raw);
      if (!hydrated) return { ok: false, error: "JSON 格式无法识别为 Mihomo Forge 工程" };
      replaceUi(hydrated, { clearGen: true, saveImmediate: true });
      pushToast({ level: "ok", title: "已导入工程配置" });
      return { ok: true };
    },
    [pushToast, replaceUi]
  );

  const resetProject = useCallback(() => {
    const fresh = createFreshUi();
    replaceUi(fresh, { clearGen: true, saveImmediate: true });
    pushToast({ level: "info", title: "已恢复默认工程配置" });
  }, [pushToast, replaceUi]);

  // Desktop actions
  const openDesktopDataDir = useCallback(() => {
    postDesktopMessage({ type: "open-data-dir" });
  }, []);

  const pickDesktopMihomo = useCallback(() => {
    postDesktopMessage({ type: "mihomo-pick" });
  }, []);

  const runDesktopMihomoVerify = useCallback(() => {
    if (!hasBridge) return;
    if (!generated?.full) {
      pushToast({ level: "warn", title: "请先生成配置后再进行内核校验" });
      return;
    }
    setDesktopMihomoOutput({ ok: null, text: "正在调用本机内核 -t 检验，请稍候…" });
    postDesktopMessage({ type: "mihomo-test", yaml: generated.full });
  }, [generated, hasBridge, pushToast]);

  const pickDesktopExportPath = useCallback(
    (tab?: OutputTabKey) => {
      const t = tab || activeOutTab;
      postDesktopMessage({ type: "export-pick", fileName: OUTPUT_FILE_NAMES[t] || "forge-config.yaml" });
    },
    [activeOutTab]
  );

  const runDesktopExportOverwrite = useCallback(
    (tab?: OutputTabKey) => {
      if (!hasBridge) return;
      const t = tab || activeOutTab;
      const fileName = OUTPUT_FILE_NAMES[t] || "forge-config.yaml";
      const content = generated ? generated[t] : "";
      if (!content) {
        pushToast({ level: "warn", title: `请先生成 ${fileName} 后再覆盖导出` });
        return;
      }
      setDesktopExportOutput({ ok: null, text: `正在备份并写入 ${fileName}…` });
      postDesktopMessage({ type: "export-overwrite", content, fileName });
    },
    [activeOutTab, generated, hasBridge, pushToast]
  );

  const value: ForgeContextValue = {
    hasBridge,
    ui,
    profileStore,
    activeProfile,
    fetchedSubs,
    fetchSettings,
    fetchInFlight,
    desktopDataDir,
    desktopMihomoPath,
    desktopMihomoOutput,
    desktopExportPath,
    desktopExportOutput,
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
    runDesktopExportOverwrite
  };

  return <ForgeContext.Provider value={value}>{children}</ForgeContext.Provider>;
};

export function useForge(): ForgeContextValue {
  const ctx = useContext(ForgeContext);
  if (!ctx) throw new Error("useForge must be used inside ForgeProvider");
  return ctx;
}
