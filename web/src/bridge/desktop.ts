export type RouterAuthMode = "password" | "key" | "none";
export type RouterPushStage = "backup" | "upload" | "precheck" | "apply" | "verify";
export type RouterPushStageStatus = "idle" | "running" | "done" | "error";

export interface RouterConnConfigWire {
  host: string;
  port: number;
  username: string;
  authMode: RouterAuthMode;
  password?: string;
  keyPath?: string;
  keyPassphrase?: string;
  rememberSecret: boolean;
  hasSavedSecret?: boolean;
  trustedFingerprint?: string;
}

export interface RouterHealthWire {
  host?: string;
  firmware?: string;
  kernel?: string;
  mihomoVersion?: string;
  nikkiStatus?: string;
  activeProfile?: string;
  overlayAvail?: string;
  overlayAvailKb?: number;
  overlayUsePct?: string;
  memAvailMb?: number | string;
  memTotalMb?: number;
  zramTotalMb?: number;
  zramUsedMb?: number;
  zramComp?: string;
  flowOffloading?: boolean;
  flowOffloadingHw?: boolean;
  ppeStatus?: string;
  hookInstalled?: boolean;
  hookAttached?: boolean;
  hookHostsCount?: number;
  nikkiDnsListen?: string;
  nikkiMixedPort?: number;
  rootPasswordEmpty?: boolean;
  fingerprint?: string;
}

export interface RouterBackupEntryWire {
  id: string;
  createdAt: string;
  sizeBytes: number;
}

export interface RouterDeclarativeSpecWire {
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

export interface RouterDeviceWire {
  name: string;
  ip: string;
  mac: string;
  online: boolean;
  neighState: string;
  isStaticDhcp: boolean;
  inNikkiWhitelist: boolean;
}

export interface RouterPullUciStateWire {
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

export interface RouterPullDataWire {
  profileFileName: string;
  profileSource: "file" | "subscription" | "none";
  profileYaml: string;
  mixinYaml: string;
  uciState: RouterPullUciStateWire;
  dhcpHosts: Array<{ name: string; ip: string; mac: string }>;
}

export interface RouterPushPayloadWire {
  profileMode: "standalone" | "mixin";
  profileFileName: string;
  yamlContent: string;
  deployScript: string;
  declarativeSpec?: RouterDeclarativeSpecWire;
  applyUci: boolean;
  applyStaticDhcp: boolean;
  disableFlowOffload: boolean;
  restartNikki: boolean;
}

export interface RouterPushVerificationWire {
  nikkiStatus?: string;
  nftSummary?: string;
  overlayAvail?: string;
  memAvailMb?: number | string;
  appLogTail?: string;
}

export type DesktopOutboundMessage =
  | { type: "workspace-init" }
  | { type: "workspace-save"; json: string }
  | { type: "nikki-workspace-save"; json: string }
  | { type: "node-cache-save"; json: string }
  | { type: "open-data-dir" }
  | {
      type: "sub-fetch";
      requestId: string;
      providerId: string;
      url: string;
      ua: string;
      proxyMode: string;
      proxyUrl: string;
    }
  | { type: "mihomo-init" }
  | { type: "mihomo-pick" }
  | { type: "mihomo-test"; yaml: string; profileMode?: "standalone" | "mixin" }
  | { type: "export-init" }
  | { type: "export-pick"; fileName: string }
  | { type: "export-overwrite"; content: string; fileName: string }
  | { type: "theme-change"; dark: boolean; mode: string; bg?: string }
  | { type: "router-config-init" }
  | { type: "router-config-save"; config: RouterConnConfigWire; clearSavedSecret?: boolean }
  | { type: "router-pick-key" }
  | {
      type: "router-test";
      requestId: string;
      config: RouterConnConfigWire;
      trustFingerprint?: string;
    }
  | {
      type: "router-fetch-devices";
      requestId: string;
      config: RouterConnConfigWire;
      trustFingerprint?: string;
    }
  | {
      type: "router-pull-config";
      requestId: string;
      config: RouterConnConfigWire;
      trustFingerprint?: string;
    }
  | {
      type: "router-push-deploy";
      requestId: string;
      config: RouterConnConfigWire;
      trustFingerprint?: string;
      payload: RouterPushPayloadWire;
    }
  | {
      type: "router-rollback";
      requestId: string;
      config: RouterConnConfigWire;
      backupId: string;
      trustFingerprint?: string;
    };

export interface SubscriptionUserinfo {
  upload?: number;
  download?: number;
  total?: number;
  expire?: number;
}

export type DesktopInboundMessage =
  | {
      type: "workspace-loaded";
      workspaceJson?: string;
      nikkiWorkspaceJson?: string;
      nodeCacheJson?: string;
      dataDir?: string;
    }
  | { type: "workspace-error"; error?: string; message?: string }
  | {
      type: "sub-fetch-result";
      requestId?: string;
      providerId?: string;
      ok?: boolean;
      httpStatus?: number;
      elapsedMs?: number;
      content?: string;
      userinfo?: SubscriptionUserinfo | null;
      error?: string;
    }
  | { type: "mihomo-path"; path?: string }
  | { type: "mihomo-result"; ok?: boolean; exitCode?: number; output?: string; path?: string }
  | { type: "export-path"; path?: string }
  | {
      type: "export-result";
      ok?: boolean;
      path?: string;
      bytes?: number;
      backupPath?: string;
      message?: string;
    }
  | { type: "router-config-loaded"; config?: Partial<RouterConnConfigWire> }
  | { type: "router-key-path"; path?: string }
  | {
      type: "router-fingerprint-prompt";
      requestId?: string;
      host?: string;
      port?: number;
      fingerprint?: string;
      previousFingerprint?: string;
      keyType?: string;
      action?: string;
    }
  | {
      type: "router-test-result";
      requestId?: string;
      ok?: boolean;
      error?: string;
      health?: RouterHealthWire;
    }
  | {
      type: "router-devices-result";
      requestId?: string;
      ok?: boolean;
      error?: string;
      devices?: RouterDeviceWire[];
    }
  | {
      type: "router-pull-result";
      requestId?: string;
      ok?: boolean;
      error?: string;
      data?: RouterPullDataWire;
    }
  | {
      type: "router-push-progress";
      requestId?: string;
      stage?: RouterPushStage;
      status?: Exclude<RouterPushStageStatus, "idle">;
      message?: string;
    }
  | {
      type: "router-push-result";
      requestId?: string;
      ok?: boolean;
      abortedAtPrecheck?: boolean;
      backupId?: string;
      error?: string;
      log?: string;
      verification?: RouterPushVerificationWire;
    }
  | {
      type: "router-rollback-result";
      requestId?: string;
      ok?: boolean;
      error?: string;
      log?: string;
      nikkiStatus?: string;
    }
  | {
      type: "router-backups-loaded";
      backups?: RouterBackupEntryWire[];
    }
  | {
      type: "router-workspace-saved";
      ok?: boolean;
      savedAt?: string;
      bytes?: number;
      error?: string;
    }
  | {
      type: "router-auth-required";
      message?: string;
      loginUrl?: string;
    };

interface WebViewBridgeApi {
  postMessage: (raw: string) => void;
  addEventListener: (type: "message", fn: (ev: { data: unknown }) => void) => void;
  removeEventListener?: (type: "message", fn: (ev: { data: unknown }) => void) => void;
}

function getWebView(): WebViewBridgeApi | null {
  try {
    const win = window as unknown as { chrome?: { webview?: WebViewBridgeApi } };
    if (win.chrome && win.chrome.webview && typeof win.chrome.webview.postMessage === "function") {
      return win.chrome.webview;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function hasWebViewBridge(): boolean {
  return getWebView() !== null;
}

export function postDesktopMessage(msg: DesktopOutboundMessage): boolean {
  const wv = getWebView();
  if (!wv) return false;
  try {
    wv.postMessage(JSON.stringify(msg));
    return true;
  } catch {
    return false;
  }
}

export function subscribeDesktopMessages(
  handler: (msg: DesktopInboundMessage) => void
): () => void {
  const wv = getWebView();
  if (!wv) return () => {};
  const listener = (ev: { data: unknown }) => {
    let payload: unknown = ev?.data;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return;
      }
    }
    if (!payload || typeof payload !== "object") return;
    handler(payload as DesktopInboundMessage);
  };
  try {
    wv.addEventListener("message", listener);
  } catch {
    return () => {};
  }
  return () => {
    try {
      wv.removeEventListener?.("message", listener);
    } catch {
      /* ignore */
    }
  };
}
