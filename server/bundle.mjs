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

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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
    // 命中本轮跨目标共享缓存且数据新鲜时，同步落盘当前 snapKey 快照，避免后续独立降级无盘可用
    if (cacheDir && status === "fresh" && parsedProxies.length > 0) {
      writeProviderSnapshot(cacheDir, snapKey, {
        providerId: pid,
        url: prov.url || "",
        fetchedAt,
        parser,
        userinfo,
        proxies: parsedProxies,
        hosts,
        proxyDnsPolicy,
        proxyDnsDirectDomains
      });
    }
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

  // 1) 汇总 hosts 与节点专属 DoH/DoT（过滤原型污染键）
  for (const domain of Object.keys(hosts)) {
    if (FORBIDDEN_OBJECT_KEYS.has(domain)) continue;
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
    if (FORBIDDEN_OBJECT_KEYS.has(domain)) continue;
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
    extraHosts: Object.create(null),
    extraProxyDns: Object.create(null),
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

async function fetchOneSource(prov, customFetch, options, inFlightMap = null) {
  const sharedFetchCache = options.sharedFetchCache instanceof Map ? options.sharedFetchCache : null;
  const fetchCacheKey = `${prov.url || ""}\0${prov.ua || DEFAULT_UA}`;
  if (sharedFetchCache && prov.url && sharedFetchCache.has(fetchCacheKey)) {
    return sharedFetchCache.get(fetchCacheKey);
  }
  if (inFlightMap && prov.url && inFlightMap.has(fetchCacheKey)) {
    const rawRes = await inFlightMap.get(fetchCacheKey);
    if (sharedFetchCache && sharedFetchCache.has(fetchCacheKey)) {
      return sharedFetchCache.get(fetchCacheKey);
    }
    return rawRes;
  }
  const p = Promise.resolve(customFetch(prov.url, {
    ua: prov.ua || DEFAULT_UA,
    timeoutMs: options.timeoutMs,
    maxPayloadBytes: options.maxPayloadBytes,
    retries: options.retries,
    proxyUrl: options.proxyUrl,
    allowPrivateFetch: options.allowPrivateFetch
  }));
  if (inFlightMap && prov.url) inFlightMap.set(fetchCacheKey, p);
  try {
    return await p;
  } finally {
    if (inFlightMap && prov.url) inFlightMap.delete(fetchCacheKey);
  }
}

async function runWithBoundedConcurrency(items, getProv, customFetch, options, processItem) {
  const concurrency = Math.max(1, Number(options.concurrency || 1));
  if (concurrency <= 1) {
    for (const item of items) {
      const res = await fetchOneSource(getProv(item), customFetch, options);
      processItem(item, res);
      if (res && typeof res === "object" && !res.__fromSharedCache) res.content = "";
    }
    return;
  }

  for (let start = 0; start < items.length; start += concurrency) {
    const batch = items.slice(start, start + concurrency);
    const inFlightMap = new Map();
    const batchResults = await Promise.all(
      batch.map((item) => fetchOneSource(getProv(item), customFetch, options, inFlightMap))
    );
    for (let i = 0; i < batch.length; i += 1) {
      const item = batch[i];
      const prov = getProv(item);
      const sharedFetchCache = options.sharedFetchCache instanceof Map ? options.sharedFetchCache : null;
      const fetchCacheKey = `${prov.url || ""}\0${prov.ua || DEFAULT_UA}`;
      let res = batchResults[i];
      // 若同批前一个相同 URL 已经解析并写入 sharedFetchCache，直接复用解析结果
      if (res && !res.__fromSharedCache && sharedFetchCache && prov.url && sharedFetchCache.has(fetchCacheKey)) {
        res = sharedFetchCache.get(fetchCacheKey);
      }
      processItem(item, res);
      if (res && typeof res === "object" && !res.__fromSharedCache) res.content = "";
    }
  }
}

/**
 * 低内存逐源拉取并即时解析整合（客户端工程）：
 * 默认 FETCH_CONCURRENCY=1 时逐源流式拉取，支持配置并发度按批拉取并保持确定性顺序。
 */
export async function fetchAndAssembleBundle(project, options = {}) {
  const providers = Array.isArray(project && project.providers) ? project.providers : [];
  const customFetch = typeof options.fetchFn === "function" ? options.fetchFn : fetchSubscriptionText;
  const nowIso = (options.now instanceof Date ? options.now : new Date()).toISOString();
  const state = createAssembleState();

  await runWithBoundedConcurrency(
    providers,
    (prov) => prov,
    customFetch,
    options,
    (prov, res) => {
      processSingleProviderResult(state, project, prov, res, {
        cacheDir: options.cacheDir || "",
        nowIso,
        namespaceId: prov.id,
        cacheKey: prov.id,
        sharedFetchCache: options.sharedFetchCache
      });
    }
  );

  return finalizeAssembleState(state, options);
}

/**
 * 低内存逐源拉取并即时解析整合（Nikki 专用工程：包含根工程与所有启用成员的 importedProject 订阅源）。
 * 根订阅使用独立缓存前缀 nikki_root__，避免与客户端 project.json 的同名 provider ID 互相覆写磁盘快照。
 */
export async function fetchAndAssembleNikkiBundle(nikkiProject, options = {}) {
  const sources = collectNikkiFetchSources(nikkiProject);
  const customFetch = typeof options.fetchFn === "function" ? options.fetchFn : fetchSubscriptionText;
  const nowIso = (options.now instanceof Date ? options.now : new Date()).toISOString();
  const state = createAssembleState();

  await runWithBoundedConcurrency(
    sources,
    (src) => src.provider,
    customFetch,
    options,
    (src, res) => {
      const prov = src.provider;
      const cacheKey = src.isRoot ? `nikki_root__${src.namespaceId}` : `nikki__${src.namespaceId}`;
      processSingleProviderResult(state, src.sourceProject, prov, res, {
        cacheDir: options.cacheDir || "",
        nowIso,
        namespaceId: src.namespaceId,
        cacheKey,
        memberName: src.memberName || "",
        sharedFetchCache: options.sharedFetchCache
      });
    }
  );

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
