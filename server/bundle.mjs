// ============================================================
// Mihomo Forge Server — 订阅三级无损解析、逐源流式整合与低内存快照降级
// ============================================================
import yaml from "yaml";
import {
  DEFAULT_UA,
  compileFilter,
  inspectSubscriptionPayload,
  parseNodeImportText,
  collectNikkiFetchSources,
  DEFAULT_EXCLUDE_FILTER
} from "../src/engine.mjs";
import {
  fetchSubscriptionText,
  readProviderSnapshot,
  writeProviderSnapshot
} from "./fetcher.mjs";

function isValidProxyObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const name = String(obj.name == null ? "" : obj.name).trim();
  const type = String(obj.type == null ? "" : obj.type).trim();
  const server = String(obj.server == null ? "" : obj.server).trim();
  if (!name || !type || !server) return false;
  return true;
}

/**
 * 三级兜底无损解析上游订阅：
 * 1. 标准 YAML 解析（完整保留 reality-opts / ws-opts / smux / alpn / anytls 等任意嵌套字段）
 * 2. 标准 JSON 解析
 * 3. 回退到引擎的 parseNodeImportText（兼容 Base64 分享链接与非规范行）
 */
export function parseUpstreamProxiesLossless(rawText) {
  const text = String(rawText == null ? "" : rawText).trim();
  if (!text) return { proxies: [], parser: "empty" };

  try {
    const doc = yaml.parse(text);
    if (doc && typeof doc === "object" && Array.isArray(doc.proxies)) {
      const valid = doc.proxies.filter(isValidProxyObject);
      if (valid.length > 0) {
        return { proxies: valid, parser: "yaml" };
      }
    }
    if (Array.isArray(doc)) {
      const valid = doc.filter(isValidProxyObject);
      if (valid.length > 0) {
        return { proxies: valid, parser: "yaml-array" };
      }
    }
  } catch {
    // 继续走 JSON / 分享链接兜底
  }

  try {
    const doc = JSON.parse(text);
    if (doc && typeof doc === "object" && Array.isArray(doc.proxies)) {
      const valid = doc.proxies.filter(isValidProxyObject);
      if (valid.length > 0) {
        return { proxies: valid, parser: "json" };
      }
    }
  } catch {
    // 继续走分享链接兜底
  }

  const fallback = parseNodeImportText(text);
  const valid = (fallback && Array.isArray(fallback.nodes) ? fallback.nodes : []).filter(isValidProxyObject);
  return { proxies: valid, parser: valid.length > 0 ? "share-links" : "failed" };
}

function effectiveExcludeRegex(project, prov) {
  const raw = prov && prov.excludeFilter !== undefined
    ? String(prov.excludeFilter == null ? "" : prov.excludeFilter).trim()
    : "";
  const pattern = raw || (project && project.infoGroup === false ? DEFAULT_EXCLUDE_FILTER : "");
  if (!pattern) return null;
  try {
    return compileFilter(pattern);
  } catch {
    return null;
  }
}

function applyPrefix(nodeName, prefix) {
  const pfx = String(prefix == null ? "" : prefix);
  if (!pfx) return nodeName;
  if (nodeName.startsWith(pfx)) return nodeName;
  return pfx + nodeName;
}

export function aggregateUserinfo(providerStatuses, mode = "sum", primaryProviderId = "") {
  if (mode === "off") return null;

  if (mode === "primary") {
    const target = primaryProviderId
      ? providerStatuses.find((s) => s.providerId === primaryProviderId && s.userinfo)
      : providerStatuses.find((s) => s.userinfo);
    return target ? target.userinfo : null;
  }

  let upload = 0;
  let download = 0;
  let total = 0;
  let minExpire = 0;
  let hasAny = false;

  for (const s of providerStatuses) {
    const u = s.userinfo;
    if (!u || typeof u !== "object") continue;
    hasAny = true;
    if (typeof u.upload === "number") upload += u.upload;
    if (typeof u.download === "number") download += u.download;
    if (typeof u.total === "number") total += u.total;
    if (typeof u.expire === "number" && u.expire > 0) {
      if (minExpire === 0 || u.expire < minExpire) minExpire = u.expire;
    }
  }
  if (!hasAny) return null;
  const result = { upload, download, total };
  if (minExpire > 0) result.expire = minExpire;
  return result;
}

function resolveSnapshotForProvider(cacheDir, cacheKey, provUrl) {
  if (!cacheDir) return null;
  const snap = readProviderSnapshot(cacheDir, cacheKey);
  if (!snap) return null;
  // 若快照记录了 url，则避免不同 URL 误复用同名缓存；兼容历史无 url 字段的快照
  if (snap.url && provUrl && snap.url !== provUrl) return null;
  return snap;
}

function processSingleProviderResult(state, project, prov, res, options) {
  const { cacheDir, nowIso, namespaceId, cacheKey, memberName } = options;
  const pid = namespaceId || prov.id;
  const snapKey = cacheKey || pid;
  const sharedFetchCache = options.sharedFetchCache instanceof Map ? options.sharedFetchCache : null;
  const fetchCacheKey = `${prov.url || ""}\0${prov.ua || DEFAULT_UA}`;

  let parsedProxies = [];
  let parser = "none";
  let userinfo = null;
  let status = "fresh";
  let fetchedAt = nowIso;
  let errorMessage = "";
  let hosts = {};
  let proxyDnsPolicy = {};
  let proxyDnsDirectDomains = [];

  if (res && res.__fromSharedCache === true) {
    parsedProxies = Array.isArray(res.proxies) ? res.proxies.filter(isValidProxyObject) : [];
    parser = res.parser || "cache";
    userinfo = res.userinfo || null;
    hosts = res.hosts || {};
    proxyDnsPolicy = res.proxyDnsPolicy || {};
    proxyDnsDirectDomains = Array.isArray(res.proxyDnsDirectDomains) ? res.proxyDnsDirectDomains : [];
    fetchedAt = res.fetchedAt || nowIso;
    status = res.status || "fresh";
    errorMessage = res.errorMessage || "";
  } else if (res && res.ok && res.content) {
    const parsed = parseUpstreamProxiesLossless(res.content);
    if (parsed.proxies.length > 0) {
      parsedProxies = parsed.proxies;
      parser = parsed.parser;
      userinfo = res.userinfo || null;
      const inspected = inspectSubscriptionPayload(res.content);
      hosts = (inspected && inspected.hosts) || {};
      proxyDnsPolicy = (inspected && inspected.proxyDnsPolicy) || {};
      proxyDnsDirectDomains = (inspected && Array.isArray(inspected.proxyDnsDirectDomains))
        ? inspected.proxyDnsDirectDomains
        : [];
      // 仅持久化解析后的紧凑结构快照，不重复存整份数 MB 原始 YAML
      if (cacheDir) {
        writeProviderSnapshot(cacheDir, snapKey, {
          providerId: pid,
          url: prov.url || "",
          fetchedAt: nowIso,
          parser,
          userinfo,
          proxies: parsedProxies,
          hosts,
          proxyDnsPolicy,
          proxyDnsDirectDomains
        });
      }
      if (sharedFetchCache && prov.url) {
        sharedFetchCache.set(fetchCacheKey, {
          __fromSharedCache: true,
          status: "fresh",
          fetchedAt: nowIso,
          parser,
          userinfo,
          proxies: parsedProxies,
          hosts,
          proxyDnsPolicy,
          proxyDnsDirectDomains,
          errorMessage: ""
        });
      }
    } else {
      errorMessage = "拉取成功但未解析到有效代理节点";
    }
  } else {
    errorMessage = (res && res.error) || "上游拉取失败";
  }

  // 单源 Last-Known-Good 快照降级（兼容新紧凑快照与旧 content 快照）
  if (parsedProxies.length === 0) {
    const snap = resolveSnapshotForProvider(cacheDir, snapKey, prov.url || "");
    if (snap && Array.isArray(snap.proxies) && snap.proxies.length > 0) {
      parsedProxies = snap.proxies.filter(isValidProxyObject);
      parser = snap.parser || "snapshot";
      userinfo = snap.userinfo || null;
      hosts = snap.hosts || {};
      proxyDnsPolicy = snap.proxyDnsPolicy || {};
      proxyDnsDirectDomains = Array.isArray(snap.proxyDnsDirectDomains) ? snap.proxyDnsDirectDomains : [];
      fetchedAt = snap.fetchedAt || nowIso;
      status = "stale";
      state.warnings.push(`[${pid}] ${errorMessage}，已降级复用 ${fetchedAt} 的缓存快照 (${parsedProxies.length} 个节点)`);
      if (sharedFetchCache && prov.url && !sharedFetchCache.has(fetchCacheKey)) {
        sharedFetchCache.set(fetchCacheKey, {
          __fromSharedCache: true,
          status: "stale",
          fetchedAt,
          parser,
          userinfo,
          proxies: parsedProxies,
          hosts,
          proxyDnsPolicy,
          proxyDnsDirectDomains,
          errorMessage
        });
      }
    } else if (snap && snap.content) {
      const snapParsed = parseUpstreamProxiesLossless(snap.content);
      if (snapParsed.proxies.length > 0) {
        parsedProxies = snapParsed.proxies;
        parser = snapParsed.parser;
        userinfo = snap.userinfo || null;
        const inspected = inspectSubscriptionPayload(snap.content);
        hosts = (inspected && inspected.hosts) || {};
        proxyDnsPolicy = (inspected && inspected.proxyDnsPolicy) || {};
        proxyDnsDirectDomains = (inspected && Array.isArray(inspected.proxyDnsDirectDomains))
          ? inspected.proxyDnsDirectDomains
          : [];
        fetchedAt = snap.fetchedAt || nowIso;
        status = "stale";
        state.warnings.push(`[${pid}] ${errorMessage}，已降级复用 ${fetchedAt} 的缓存快照 (${parsedProxies.length} 个节点)`);
      }
    }

    if (parsedProxies.length === 0) {
      status = "failed";
      state.warnings.push(`[${pid}] ${errorMessage}，且无可用历史快照`);
      state.providerStatuses.push({
        providerId: pid,
        name: memberName ? `[${memberName}] ${prov.name || prov.id}` : (prov.name || pid),
        status,
        nodeCount: 0,
        parser,
        fetchedAt: null,
        userinfo: null,
        error: errorMessage
      });
      return;
    }
  } else if (res && res.__fromSharedCache === true && status === "stale" && errorMessage) {
    state.warnings.push(`[${pid}] ${errorMessage}，已复用本轮缓存快照 (${parsedProxies.length} 个节点)`);
  }

  // 1) 汇总 hosts 与节点专属 DoH/DoT
  for (const domain of Object.keys(hosts)) {
    const val = hosts[domain];
    if (Object.prototype.hasOwnProperty.call(state.extraHosts, domain)) {
      const prev = JSON.stringify(state.extraHosts[domain]);
      const next = JSON.stringify(val);
      if (prev !== next) {
        state.warnings.push(`hosts 域名冲突 [${domain}]：订阅 ${pid} 覆盖了先前映射 (${prev} -> ${next})`);
      }
    }
    state.extraHosts[domain] = val;
  }
  for (const domain of Object.keys(proxyDnsPolicy)) {
    state.extraProxyDns[domain] = proxyDnsPolicy[domain];
  }
  for (const d of proxyDnsDirectDomains) {
    if (d) state.directDomainsSet.add(String(d).toLowerCase());
  }

  // 2) 单源排除过滤 + 前缀拼接 + 全局重名消歧
  const excludeRe = effectiveExcludeRegex(project, prov);
  let keptCount = 0;
  for (const rawProxy of parsedProxies) {
    const origName = String(rawProxy.name).trim();
    if (excludeRe && excludeRe.test(origName)) continue;

    const prefixed = applyPrefix(origName, prov.prefix);
    let finalName = prefixed;
    let seq = 2;
    while (state.usedNames.has(finalName)) {
      finalName = `${prefixed} #${seq}`;
      seq += 1;
    }
    state.usedNames.add(finalName);
    state.nodes.push({
      providerId: pid,
      proxy: Object.assign({}, rawProxy, { name: finalName })
    });
    keptCount += 1;
  }

  state.providerStatuses.push({
    providerId: pid,
    name: memberName ? `[${memberName}] ${prov.name || prov.id}` : (prov.name || pid),
    status,
    nodeCount: keptCount,
    rawNodeCount: parsedProxies.length,
    parser,
    fetchedAt,
    userinfo,
    error: status === "stale" ? errorMessage : ""
  });
}

function createAssembleState() {
  return {
    nodes: [],
    usedNames: new Set(),
    extraHosts: {},
    extraProxyDns: {},
    directDomainsSet: new Set(),
    warnings: [],
    providerStatuses: []
  };
}

function finalizeAssembleState(state, options) {
  return {
    bundle: {
      nodes: state.nodes,
      extraHosts: state.extraHosts,
      extraProxyDns: state.extraProxyDns,
      proxyDnsDirectDomains: Array.from(state.directDomainsSet)
    },
    providerStatuses: state.providerStatuses,
    warnings: state.warnings,
    userinfo: aggregateUserinfo(
      state.providerStatuses,
      options.userinfoMode || "sum",
      options.primaryProviderId || ""
    )
  };
}

async function fetchOneSource(prov, customFetch, options) {
  const sharedFetchCache = options.sharedFetchCache instanceof Map ? options.sharedFetchCache : null;
  const fetchCacheKey = `${prov.url || ""}\0${prov.ua || DEFAULT_UA}`;
  if (sharedFetchCache && prov.url && sharedFetchCache.has(fetchCacheKey)) {
    return sharedFetchCache.get(fetchCacheKey);
  }
  return customFetch(prov.url, {
    ua: prov.ua || DEFAULT_UA,
    timeoutMs: options.timeoutMs,
    maxPayloadBytes: options.maxPayloadBytes,
    retries: options.retries,
    proxyUrl: options.proxyUrl
  });
}

/**
 * 低内存逐源拉取并即时解析整合（客户端工程）：
 * 每次仅在内存中保留当前单个订阅的原始文本，解析落盘后立即释放，防止多份大订阅同时常驻 V8 堆。
 */
export async function fetchAndAssembleBundle(project, options = {}) {
  const providers = Array.isArray(project && project.providers) ? project.providers : [];
  const customFetch = typeof options.fetchFn === "function" ? options.fetchFn : fetchSubscriptionText;
  const nowIso = (options.now instanceof Date ? options.now : new Date()).toISOString();
  const state = createAssembleState();

  for (const prov of providers) {
    const res = await fetchOneSource(prov, customFetch, options);
    processSingleProviderResult(state, project, prov, res, {
      cacheDir: options.cacheDir || "",
      nowIso,
      namespaceId: prov.id,
      cacheKey: prov.id,
      sharedFetchCache: options.sharedFetchCache
    });
    // 主动断开原始大字符串引用，便于 V8 立即回收
    if (res && typeof res === "object" && !res.__fromSharedCache) res.content = "";
  }

  return finalizeAssembleState(state, options);
}

/**
 * 低内存逐源拉取并即时解析整合（Nikki 专用工程：包含根工程与所有启用成员的 importedProject 订阅源）。
 * 若同一轮构建已拉取过相同 URL+UA（例如与客户端 project.json 共用的机场），直接复用紧凑解析结果，零重复请求。
 */
export async function fetchAndAssembleNikkiBundle(nikkiProject, options = {}) {
  const sources = collectNikkiFetchSources(nikkiProject);
  const customFetch = typeof options.fetchFn === "function" ? options.fetchFn : fetchSubscriptionText;
  const nowIso = (options.now instanceof Date ? options.now : new Date()).toISOString();
  const state = createAssembleState();

  for (const src of sources) {
    const prov = src.provider;
    const res = await fetchOneSource(prov, customFetch, options);
    const cacheKey = src.isRoot ? src.namespaceId : `nikki__${src.namespaceId}`;
    processSingleProviderResult(state, src.sourceProject, prov, res, {
      cacheDir: options.cacheDir || "",
      nowIso,
      namespaceId: src.namespaceId,
      cacheKey,
      memberName: src.memberName || "",
      sharedFetchCache: options.sharedFetchCache
    });
    if (res && typeof res === "object" && !res.__fromSharedCache) res.content = "";
  }

  return finalizeAssembleState(state, options);
}

/**
 * 保留既有批量整合入口以兼容直接传入 fetchEntries 的调用方/测试。
 */
export function assembleSubscriptionBundle(project, fetchEntries, options = {}) {
  const nowIso = (options.now instanceof Date ? options.now : new Date()).toISOString();
  const state = createAssembleState();
  for (const entry of fetchEntries) {
    processSingleProviderResult(state, project, entry.provider, entry.fetchResult, {
      cacheDir: options.cacheDir || "",
      nowIso,
      namespaceId: entry.provider && entry.provider.id
    });
  }
  return finalizeAssembleState(state, options);
}
