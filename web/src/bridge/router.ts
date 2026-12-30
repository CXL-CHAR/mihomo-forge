import type {
  DesktopInboundMessage,
  DesktopOutboundMessage,
  RouterBackupEntryWire,
  RouterDeviceWire,
  RouterHealthWire,
  RouterPullDataWire,
  RouterPushStage,
  RouterPushStageStatus,
  RouterPushVerificationWire,
  SubscriptionUserinfo
} from "./desktop";

const SESSION_NODE_CACHE_KEY = "mihomo-forge:router:node-cache:v1";

type Listener = (msg: DesktopInboundMessage) => void;

const listeners = new Set<Listener>();
let csrfToken = "";

function apiBase(): string {
  const win = window as unknown as { __FORGE_API_BASE__?: string };
  if (typeof win.__FORGE_API_BASE__ === "string" && win.__FORGE_API_BASE__) {
    return win.__FORGE_API_BASE__.replace(/\/+$/, "");
  }
  return "/mihomo-forge/api";
}

function emit(msg: DesktopInboundMessage): void {
  listeners.forEach((fn) => {
    try {
      fn(msg);
    } catch {
      /* ignore listener errors */
    }
  });
}

function readSessionNodeCache(): string {
  try {
    return sessionStorage.getItem(SESSION_NODE_CACHE_KEY) || "";
  } catch {
    return "";
  }
}

function writeSessionNodeCache(raw: string): void {
  try {
    sessionStorage.setItem(SESSION_NODE_CACHE_KEY, raw);
  } catch {
    /* ignore storage quota */
  }
}

interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  authRequired?: boolean;
}

async function requestJson<T>(
  path: string,
  opts?: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number }
): Promise<ApiResponse<T>> {
  const method = opts?.method || "GET";
  const controller = new AbortController();
  const timeoutMs = opts?.timeoutMs ?? 60_000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      Accept: "application/json"
    };
    let body: string | undefined;
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
      if (csrfToken) {
        headers["X-Forge-Token"] = csrfToken;
      }
      body = JSON.stringify(opts?.body ?? {});
    }
    const res = await fetch(`${apiBase()}${path}`, {
      method,
      credentials: "same-origin",
      headers,
      body,
      signal: controller.signal
    });
    if (res.status === 401 || res.status === 403) {
      let msg = "LuCI 会话已过期或无权访问，请重新登录路由器管理界面。";
      try {
        const parsed = (await res.json()) as { error?: string; loginUrl?: string };
        if (parsed?.error) msg = parsed.error;
        emit({
          type: "router-auth-required",
          message: msg,
          loginUrl: parsed?.loginUrl || "/cgi-bin/luci/"
        });
      } catch {
        emit({
          type: "router-auth-required",
          message: msg,
          loginUrl: "/cgi-bin/luci/"
        });
      }
      return { ok: false, status: res.status, error: msg, authRequired: true };
    }
    const text = await res.text();
    let parsed: T | undefined;
    try {
      parsed = text ? (JSON.parse(text) as T) : undefined;
    } catch {
      return {
        ok: false,
        status: res.status,
        error: `路由器接口返回了非 JSON 响应 (HTTP ${res.status}): ${text.slice(0, 160)}`
      };
    }
    if (!res.ok) {
      const errMsg =
        (parsed as { error?: string } | undefined)?.error ||
        `HTTP ${res.status} 请求失败`;
      return { ok: false, status: res.status, data: parsed, error: errMsg };
    }
    return { ok: true, status: res.status, data: parsed };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      error: isAbort
        ? "请求路由器接口超时，请检查路由器连接或稍后重试"
        : err instanceof Error
          ? err.message
          : String(err)
    };
  } finally {
    window.clearTimeout(timer);
  }
}

interface BootstrapApiData {
  ok?: boolean;
  csrfToken?: string;
  workspaceJson?: string;
  health?: RouterHealthWire;
  devices?: RouterDeviceWire[];
  backups?: RouterBackupEntryWire[];
  mihomoPath?: string;
  error?: string;
}

async function handleBootstrap(healthOnly: boolean, requestId?: string): Promise<void> {
  const query = healthOnly ? "?healthOnly=1" : "";
  const res = await requestJson<BootstrapApiData>(`/bootstrap${query}`, {
    method: "GET",
    timeoutMs: 15_000
  });
  if (!res.ok || !res.data) {
    if (requestId) {
      emit({
        type: "router-test-result",
        requestId,
        ok: false,
        error: res.error || "读取路由器状态失败"
      });
    } else if (!res.authRequired) {
      emit({
        type: "workspace-error",
        message: res.error || "初始化路由器状态失败"
      });
    }
    return;
  }

  const d = res.data;
  if (typeof d.csrfToken === "string" && d.csrfToken) {
    csrfToken = d.csrfToken;
  }

  if (!healthOnly) {
    emit({
      type: "workspace-loaded",
      workspaceJson: typeof d.workspaceJson === "string" ? d.workspaceJson : "",
      nodeCacheJson: readSessionNodeCache(),
      dataDir: "/etc/mihomo-forge"
    });
    emit({
      type: "mihomo-path",
      path: d.mihomoPath || "/usr/libexec/mihomo"
    });
  }

  if (d.health) {
    emit({
      type: "router-test-result",
      requestId: requestId || "bootstrap-health",
      ok: true,
      health: d.health
    });
  }

  if (!healthOnly && Array.isArray(d.devices)) {
    emit({
      type: "router-devices-result",
      requestId: "bootstrap-devices",
      ok: true,
      devices: d.devices
    });
  }

  if (Array.isArray(d.backups)) {
    emit({
      type: "router-backups-loaded",
      backups: d.backups
    });
  }
}

async function handleWorkspaceSave(json: string): Promise<void> {
  const res = await requestJson<{
    ok?: boolean;
    savedAt?: string;
    bytes?: number;
    error?: string;
  }>("/workspace", {
    method: "POST",
    body: { json },
    timeoutMs: 15_000
  });
  if (!res.ok || !res.data?.ok) {
    const err = res.data?.error || res.error || "保存工作区到路由器失败";
    emit({ type: "workspace-error", message: err });
    emit({ type: "router-workspace-saved", ok: false, error: err });
    return;
  }
  emit({
    type: "router-workspace-saved",
    ok: true,
    savedAt: res.data.savedAt || new Date().toISOString(),
    bytes: res.data.bytes
  });
}

async function handleSubFetch(
  msg: Extract<DesktopOutboundMessage, { type: "sub-fetch" }>
): Promise<void> {
  const res = await requestJson<{
    ok?: boolean;
    httpStatus?: number;
    elapsedMs?: number;
    content?: string;
    userinfo?: SubscriptionUserinfo | null;
    error?: string;
  }>("/sub-fetch", {
    method: "POST",
    body: {
      providerId: msg.providerId,
      url: msg.url,
      ua: msg.ua,
      proxyMode: msg.proxyMode || "local-cache",
      proxyUrl: msg.proxyUrl || ""
    },
    timeoutMs: 35_000
  });
  if (!res.ok || !res.data) {
    emit({
      type: "sub-fetch-result",
      requestId: msg.requestId,
      providerId: msg.providerId,
      ok: false,
      httpStatus: res.status,
      elapsedMs: 0,
      error: res.error || "拉取订阅失败"
    });
    return;
  }
  emit({
    type: "sub-fetch-result",
    requestId: msg.requestId,
    providerId: msg.providerId,
    ok: Boolean(res.data.ok),
    httpStatus: res.data.httpStatus ?? 200,
    elapsedMs: res.data.elapsedMs ?? 0,
    content: res.data.content || "",
    userinfo: res.data.userinfo ?? null,
    error: res.data.error || ""
  });
}

async function handleDevices(requestId: string): Promise<void> {
  const res = await requestJson<{
    ok?: boolean;
    devices?: RouterDeviceWire[];
    error?: string;
  }>("/devices", { method: "GET", timeoutMs: 15_000 });
  if (!res.ok || !res.data?.ok) {
    emit({
      type: "router-devices-result",
      requestId,
      ok: false,
      error: res.data?.error || res.error || "扫描在线设备失败"
    });
    return;
  }
  emit({
    type: "router-devices-result",
    requestId,
    ok: true,
    devices: res.data.devices || []
  });
}

async function handlePull(requestId: string): Promise<void> {
  const res = await requestJson<{
    ok?: boolean;
    data?: RouterPullDataWire;
    error?: string;
  }>("/pull", { method: "GET", timeoutMs: 20_000 });
  if (!res.ok || !res.data?.ok || !res.data.data) {
    emit({
      type: "router-pull-result",
      requestId,
      ok: false,
      error: res.data?.error || res.error || "读取路由器现役 Nikki 配置失败"
    });
    return;
  }
  emit({
    type: "router-pull-result",
    requestId,
    ok: true,
    data: res.data.data
  });
}

async function handleVerify(
  yaml: string,
  profileMode?: "standalone" | "mixin"
): Promise<void> {
  const res = await requestJson<{
    ok?: boolean;
    exitCode?: number;
    output?: string;
    path?: string;
    error?: string;
  }>("/verify", {
    method: "POST",
    body: {
      yaml,
      profileMode: profileMode || "mixin"
    },
    timeoutMs: 45_000
  });
  if (!res.ok || !res.data) {
    emit({
      type: "mihomo-result",
      ok: false,
      exitCode: res.status || -1,
      output: res.error || "调用路由器本机 mihomo -t 失败",
      path: "/usr/libexec/mihomo"
    });
    return;
  }
  emit({
    type: "mihomo-result",
    ok: Boolean(res.data.ok),
    exitCode: res.data.exitCode ?? (res.data.ok ? 0 : 1),
    output: res.data.output || res.data.error || "",
    path: res.data.path || "/usr/libexec/mihomo"
  });
}

interface ApplyStageWire {
  stage: RouterPushStage;
  status: Exclude<RouterPushStageStatus, "idle">;
  message: string;
}

async function handleApply(
  msg: Extract<DesktopOutboundMessage, { type: "router-push-deploy" }>
): Promise<void> {
  emit({
    type: "router-push-progress",
    requestId: msg.requestId,
    stage: "backup",
    status: "running",
    message: "正在路由器本地执行备份、预检与原子应用…"
  });

  const p = msg.payload;
  const res = await requestJson<{
    ok?: boolean;
    abortedAtPrecheck?: boolean;
    backupId?: string;
    error?: string;
    log?: string;
    stages?: ApplyStageWire[];
    verification?: RouterPushVerificationWire;
    backups?: RouterBackupEntryWire[];
    health?: RouterHealthWire;
  }>("/apply", {
    method: "POST",
    body: {
      profileMode: p.profileMode,
      profileFileName: p.profileFileName,
      yamlContent: p.yamlContent,
      declarativeSpec: p.declarativeSpec,
      applyUci: p.applyUci,
      applyStaticDhcp: p.applyStaticDhcp,
      disableFlowOffload: p.disableFlowOffload,
      restartNikki: p.restartNikki
    },
    timeoutMs: 90_000
  });

  if (!res.ok || !res.data) {
    emit({
      type: "router-push-progress",
      requestId: msg.requestId,
      stage: "backup",
      status: "error",
      message: res.error || "应用到路由器失败"
    });
    emit({
      type: "router-push-result",
      requestId: msg.requestId,
      ok: false,
      error: res.error || "应用到路由器失败"
    });
    return;
  }

  const d = res.data;
  if (Array.isArray(d.stages) && d.stages.length > 0) {
    for (const s of d.stages) {
      emit({
        type: "router-push-progress",
        requestId: msg.requestId,
        stage: s.stage,
        status: s.status,
        message: s.message
      });
    }
  } else if (!d.ok) {
    emit({
      type: "router-push-progress",
      requestId: msg.requestId,
      stage: "backup",
      status: "error",
      message: d.error || "应用到路由器失败"
    });
  }
  if (Array.isArray(d.backups)) {
    emit({ type: "router-backups-loaded", backups: d.backups });
  }
  if (d.health) {
    emit({
      type: "router-test-result",
      requestId: `apply-health-${Date.now()}`,
      ok: true,
      health: d.health
    });
  }

  emit({
    type: "router-push-result",
    requestId: msg.requestId,
    ok: Boolean(d.ok),
    abortedAtPrecheck: Boolean(d.abortedAtPrecheck),
    backupId: d.backupId,
    error: d.error,
    log: d.log,
    verification: d.verification
  });
}

async function handleRollback(
  msg: Extract<DesktopOutboundMessage, { type: "router-rollback" }>
): Promise<void> {
  const res = await requestJson<{
    ok?: boolean;
    error?: string;
    log?: string;
    nikkiStatus?: string;
    health?: RouterHealthWire;
    backups?: RouterBackupEntryWire[];
  }>("/rollback", {
    method: "POST",
    body: { backupId: msg.backupId },
    timeoutMs: 45_000
  });

  if (!res.ok || !res.data) {
    emit({
      type: "router-rollback-result",
      requestId: msg.requestId,
      ok: false,
      error: res.error || "回滚快照失败"
    });
    return;
  }

  if (Array.isArray(res.data.backups)) {
    emit({ type: "router-backups-loaded", backups: res.data.backups });
  }
  if (res.data.health) {
    emit({
      type: "router-test-result",
      requestId: `rollback-health-${Date.now()}`,
      ok: true,
      health: res.data.health
    });
  }

  emit({
    type: "router-rollback-result",
    requestId: msg.requestId,
    ok: Boolean(res.data.ok),
    error: res.data.error,
    log: res.data.log,
    nikkiStatus: res.data.nikkiStatus
  });
}

export function hasRouterBridge(): boolean {
  return true;
}

export function postRouterMessage(msg: DesktopOutboundMessage): boolean {
  switch (msg.type) {
    case "workspace-init":
      void handleBootstrap(false);
      return true;
    case "workspace-save":
      void handleWorkspaceSave(msg.json);
      return true;
    case "nikki-workspace-save":
      // Router edition persists nikkiWorkspace together inside single explicit /api/workspace save (protects SPI-NAND)
      return true;
    case "node-cache-save":
      // Router edition NEVER persists node-cache to SPI-NAND /overlay; keep in browser sessionStorage only.
      writeSessionNodeCache(msg.json);
      return true;
    case "sub-fetch":
      void handleSubFetch(msg);
      return true;
    case "router-test":
      void handleBootstrap(true, msg.requestId);
      return true;
    case "router-fetch-devices":
      void handleDevices(msg.requestId);
      return true;
    case "router-pull-config":
      void handlePull(msg.requestId);
      return true;
    case "mihomo-test":
      void handleVerify(msg.yaml, msg.profileMode);
      return true;
    case "router-push-deploy":
      void handleApply(msg);
      return true;
    case "router-rollback":
      void handleRollback(msg);
      return true;
    default:
      return false;
  }
}

export function subscribeRouterMessages(handler: Listener): () => void {
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
  };
}
