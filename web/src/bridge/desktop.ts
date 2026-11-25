export type DesktopOutboundMessage =
  | { type: "workspace-init" }
  | { type: "workspace-save"; json: string }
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
  | { type: "mihomo-test"; yaml: string }
  | { type: "export-init" }
  | { type: "export-pick"; fileName: string }
  | { type: "export-overwrite"; content: string; fileName: string }
  | { type: "theme-change"; dark: boolean; mode: string; bg?: string };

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
      nodeCacheJson?: string;
      dataDir?: string;
    }
  | { type: "workspace-error"; message?: string }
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
