// ============================================================
// Mihomo Forge — 引擎模块 07：分享链接 / Clash YAML 节点解析与分类模拟
// ============================================================
import {
  REGIONS, OTHER_GROUP_LABEL, INFO_GROUP_LABEL, INFO_FILTER
} from "./01-constants.mjs";
import {
  dedupe, splitLines, indentOf, isTopLevelKeyLine, stripInlineComment, unquoteYaml,
  findTopLevelBlock, compileFilter, selectedRegionCodes, effectiveRegex, unionExcludeFilter, customGroupsOf
} from "./02-helpers.mjs";
import { normalizeProject } from "./04-normalize.mjs";

// ============================================================
// v0.13 自定义节点分享链接解析（离线零依赖）
// ============================================================

function decodeBase64Utf8(input) {
  let s = String(input == null ? "" : input).trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  if (!s) return "";
  while (s.length % 4 !== 0) s += "=";
  if (typeof Buffer !== "undefined") {
    return Buffer.from(s, "base64").toString("utf8");
  }
  const binary = atob(s);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += "%" + bytes[i].toString(16).padStart(2, "0");
  return decodeURIComponent(out);
}

function safeDecodeUri(s) {
  const raw = String(s == null ? "" : s);
  try { return decodeURIComponent(raw.replace(/\+/g, "%20")); } catch { return raw; }
}

function parseBoolParam(val) {
  const s = String(val == null ? "" : val).trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes";
}

function parseHostPort(authority) {
  const raw = String(authority || "").trim();
  if (!raw) return { server: "", port: NaN };
  if (raw.startsWith("[")) {
    const close = raw.indexOf("]");
    if (close < 0) return { server: "", port: NaN };
    const server = raw.slice(1, close);
    const rest = raw.slice(close + 1);
    const port = rest.startsWith(":") ? parseInt(rest.slice(1), 10) : NaN;
    return { server, port };
  }
  const colon = raw.lastIndexOf(":");
  if (colon < 0) return { server: raw, port: NaN };
  return { server: raw.slice(0, colon), port: parseInt(raw.slice(colon + 1), 10) };
}

function parseUrlParts(link) {
  const schemeEnd = link.indexOf("://");
  if (schemeEnd < 0) return null;
  const scheme = link.slice(0, schemeEnd).toLowerCase();
  let rest = link.slice(schemeEnd + 3);
  let hash = "";
  const hashIdx = rest.indexOf("#");
  if (hashIdx >= 0) {
    hash = safeDecodeUri(rest.slice(hashIdx + 1)).trim();
    rest = rest.slice(0, hashIdx);
  }
  let queryStr = "";
  const qIdx = rest.indexOf("?");
  if (qIdx >= 0) {
    queryStr = rest.slice(qIdx + 1);
    rest = rest.slice(0, qIdx);
  }
  const slashIdx = rest.indexOf("/");
  let auth = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
  const pathStr = slashIdx >= 0 ? rest.slice(slashIdx) : "";
  let userinfo = "";
  const atIdx = auth.lastIndexOf("@");
  if (atIdx >= 0) {
    userinfo = auth.slice(0, atIdx);
    auth = auth.slice(atIdx + 1);
  }
  const params = {};
  if (queryStr) {
    for (const pair of queryStr.split("&")) {
      if (!pair) continue;
      const eq = pair.indexOf("=");
      const k = eq >= 0 ? safeDecodeUri(pair.slice(0, eq)).toLowerCase() : safeDecodeUri(pair).toLowerCase();
      const v = eq >= 0 ? safeDecodeUri(pair.slice(eq + 1)) : "";
      params[k] = v;
    }
  }
  const hp = parseHostPort(auth);
  return { scheme, userinfo, server: hp.server, port: hp.port, path: pathStr, params, hash };
}

function parseVmessLink(link) {
  const body = link.slice("vmess://".length).trim();
  let json;
  try {
    json = JSON.parse(decodeBase64Utf8(body));
  } catch {
    throw new Error("VMess Base64/JSON 解析失败");
  }
  const server = String(json.add || "").trim();
  const port = parseInt(json.port, 10);
  const uuid = String(json.id || "").trim();
  if (!server || !Number.isInteger(port) || port < 1 || port > 65535 || !uuid) {
    throw new Error("VMess 缺少必填字段（add / port / id）");
  }
  const node = {
    name: String(json.ps || "").trim() || ("vmess-" + server + ":" + port),
    type: "vmess",
    server,
    port,
    uuid,
    alterId: Number.isFinite(Number(json.aid)) ? Math.trunc(Number(json.aid)) : 0,
    cipher: String(json.scy || "auto").trim() || "auto",
    udp: true
  };
  const net = String(json.net || "tcp").trim().toLowerCase();
  if (net && net !== "tcp") node.network = net;
  const tls = String(json.tls || "").trim().toLowerCase();
  if (tls === "tls" || tls === "1" || tls === "true") {
    node.tls = true;
    const sni = String(json.sni || json.host || "").trim();
    if (sni) node.servername = sni;
  }
  if (net === "ws") {
    const wsOpts = {};
    if (String(json.path || "").trim()) wsOpts.path = String(json.path).trim();
    if (String(json.host || "").trim()) wsOpts.headers = { Host: String(json.host).trim() };
    if (Object.keys(wsOpts).length) node["ws-opts"] = wsOpts;
  } else if (net === "grpc" && String(json.path || "").trim()) {
    node["grpc-opts"] = { "grpc-service-name": String(json.path).trim() };
  }
  if (parseBoolParam(json["skip-cert-verify"]) || parseBoolParam(json.allowInsecure)) {
    node["skip-cert-verify"] = true;
  }
  return node;
}

function parseVlessLink(link) {
  const u = parseUrlParts(link);
  if (!u || !u.server || !Number.isInteger(u.port) || u.port < 1 || u.port > 65535 || !u.userinfo) {
    throw new Error("VLESS 链接缺少 uuid / server / port");
  }
  const p = u.params;
  const node = {
    name: u.hash || ("vless-" + u.server + ":" + u.port),
    type: "vless",
    server: u.server,
    port: u.port,
    uuid: safeDecodeUri(u.userinfo),
    udp: true
  };
  const sec = (p.security || "").toLowerCase();
  if (sec === "tls" || sec === "reality") node.tls = true;
  if (p.flow) node.flow = p.flow;
  if (p.sni) node.servername = p.sni;
  if (p.fp) node["client-fingerprint"] = p.fp;
  const net = (p.type || "tcp").toLowerCase();
  if (net && net !== "tcp") node.network = net;
  if (net === "ws") {
    const wsOpts = {};
    if (p.path) wsOpts.path = p.path;
    if (p.host) wsOpts.headers = { Host: p.host };
    if (Object.keys(wsOpts).length) node["ws-opts"] = wsOpts;
  } else if (net === "grpc" && p.servicename) {
    node["grpc-opts"] = { "grpc-service-name": p.servicename };
  }
  if (sec === "reality" || p.pbk) {
    const ro = {};
    if (p.pbk) ro["public-key"] = p.pbk;
    if (p.sid) ro["short-id"] = p.sid;
    if (Object.keys(ro).length) node["reality-opts"] = ro;
  }
  if (parseBoolParam(p.allowinsecure) || parseBoolParam(p.insecure) || parseBoolParam(p["skip-cert-verify"])) {
    node["skip-cert-verify"] = true;
  }
  return node;
}

function parseSsLink(link) {
  let rest = link.slice("ss://".length).trim();
  let name = "";
  const hashIdx = rest.indexOf("#");
  if (hashIdx >= 0) {
    name = safeDecodeUri(rest.slice(hashIdx + 1)).trim();
    rest = rest.slice(0, hashIdx);
  }
  let queryStr = "";
  const qIdx = rest.indexOf("?");
  if (qIdx >= 0) {
    queryStr = rest.slice(qIdx + 1);
    rest = rest.slice(0, qIdx);
  }
  let cipher = "";
  let password = "";
  let server = "";
  let port = NaN;
  if (rest.indexOf("@") >= 0) {
    // SIP002: base64(method:password)@host:port 或 method:password@host:port
    const at = rest.lastIndexOf("@");
    const rawUser = safeDecodeUri(rest.slice(0, at));
    const hostPart = rest.slice(at + 1).replace(/\/$/, "");
    const hp = parseHostPort(hostPart);
    server = hp.server;
    port = hp.port;
    const decoded = rawUser.indexOf(":") >= 0 ? rawUser : decodeBase64Utf8(rawUser);
    const colon = decoded.indexOf(":");
    if (colon < 0) throw new Error("SS 用户信息缺少 method:password");
    cipher = decoded.slice(0, colon);
    password = decoded.slice(colon + 1);
  } else {
    // Legacy: ss://base64(method:password@host:port)
    const decoded = decodeBase64Utf8(rest.replace(/\/$/, ""));
    const at = decoded.lastIndexOf("@");
    if (at < 0) throw new Error("SS Base64 内容缺少 @host:port");
    const userPart = decoded.slice(0, at);
    const colon = userPart.indexOf(":");
    if (colon < 0) throw new Error("SS Base64 内容缺少 method:password");
    cipher = userPart.slice(0, colon);
    password = userPart.slice(colon + 1);
    const hp = parseHostPort(decoded.slice(at + 1));
    server = hp.server;
    port = hp.port;
  }
  if (!server || !Number.isInteger(port) || port < 1 || port > 65535 || !cipher || !password) {
    throw new Error("SS 缺少必填字段（server / port / cipher / password）");
  }
  const node = {
    name: name || ("ss-" + server + ":" + port),
    type: "ss",
    server,
    port,
    cipher,
    password,
    udp: true
  };
  if (queryStr) {
    for (const pair of queryStr.split("&")) {
      const eq = pair.indexOf("=");
      if (eq < 0) continue;
      const k = safeDecodeUri(pair.slice(0, eq)).toLowerCase();
      const v = safeDecodeUri(pair.slice(eq + 1));
      if (k === "plugin" && v) {
        const segs = v.split(";");
        const pluginName = segs[0] === "simple-obfs" ? "obfs" : segs[0];
        const pluginOpts = {};
        for (let i = 1; i < segs.length; i++) {
          const kv = segs[i].indexOf("=");
          if (kv > 0) {
            let ok = segs[i].slice(0, kv).trim();
            const ov = segs[i].slice(kv + 1).trim();
            if (pluginName === "obfs" && ok === "obfs") ok = "mode";
            if (pluginName === "obfs" && ok === "obfs-host") ok = "host";
            pluginOpts[ok] = ov;
          }
        }
        node.advanced = { plugin: pluginName };
        if (Object.keys(pluginOpts).length) node.advanced["plugin-opts"] = pluginOpts;
      }
    }
  }
  return node;
}

function parseTrojanLink(link) {
  const u = parseUrlParts(link);
  if (!u || !u.server || !Number.isInteger(u.port) || u.port < 1 || u.port > 65535 || !u.userinfo) {
    throw new Error("Trojan 链接缺少 password / server / port");
  }
  const p = u.params;
  const node = {
    name: u.hash || ("trojan-" + u.server + ":" + u.port),
    type: "trojan",
    server: u.server,
    port: u.port,
    password: safeDecodeUri(u.userinfo),
    udp: true
  };
  if (p.sni) node.sni = p.sni;
  const net = (p.type || "tcp").toLowerCase();
  if (net === "ws" || net === "grpc") node.network = net;
  if (net === "ws") {
    const wsOpts = {};
    if (p.path) wsOpts.path = p.path;
    if (p.host) wsOpts.headers = { Host: p.host };
    if (Object.keys(wsOpts).length) node["ws-opts"] = wsOpts;
  } else if (net === "grpc" && p.servicename) {
    node["grpc-opts"] = { "grpc-service-name": p.servicename };
  }
  if (parseBoolParam(p.allowinsecure) || parseBoolParam(p.insecure) || parseBoolParam(p["skip-cert-verify"])) {
    node["skip-cert-verify"] = true;
  }
  return node;
}

function parseHysteria2Link(link) {
  const u = parseUrlParts(link);
  if (!u || !u.server || !Number.isInteger(u.port) || u.port < 1 || u.port > 65535 || !u.userinfo) {
    throw new Error("Hysteria2 链接缺少 password / server / port");
  }
  const p = u.params;
  const node = {
    name: u.hash || ("hy2-" + u.server + ":" + u.port),
    type: "hysteria2",
    server: u.server,
    port: u.port,
    password: safeDecodeUri(u.userinfo)
  };
  if (p.sni) node.sni = p.sni;
  if (p.obfs && p.obfs !== "none") {
    node.obfs = p.obfs;
    if (p["obfs-password"]) node["obfs-password"] = p["obfs-password"];
  }
  if (parseBoolParam(p.insecure) || parseBoolParam(p.allowinsecure) || parseBoolParam(p["skip-cert-verify"])) {
    node["skip-cert-verify"] = true;
  }
  return node;
}

function parseTuicLink(link) {
  const u = parseUrlParts(link);
  if (!u || !u.server || !Number.isInteger(u.port) || u.port < 1 || u.port > 65535 || !u.userinfo) {
    throw new Error("TUIC 链接缺少 uuid:password / server / port");
  }
  const rawUser = safeDecodeUri(u.userinfo);
  const colon = rawUser.indexOf(":");
  if (colon < 0) throw new Error("TUIC 用户信息必须为 uuid:password");
  const p = u.params;
  const node = {
    name: u.hash || ("tuic-" + u.server + ":" + u.port),
    type: "tuic",
    server: u.server,
    port: u.port,
    uuid: rawUser.slice(0, colon),
    password: rawUser.slice(colon + 1)
  };
  if (p.sni) node.sni = p.sni;
  if (p.congestion_control || p["congestion-controller"]) {
    node["congestion-controller"] = p.congestion_control || p["congestion-controller"];
  }
  if (parseBoolParam(p.allow_insecure) || parseBoolParam(p.insecure) || parseBoolParam(p["skip-cert-verify"])) {
    node["skip-cert-verify"] = true;
  }
  return node;
}

function parseSocksOrHttpLink(link, type) {
  const u = parseUrlParts(link);
  if (!u || !u.server || !Number.isInteger(u.port) || u.port < 1 || u.port > 65535) {
    throw new Error(type.toUpperCase() + " 链接缺少 server / port");
  }
  const node = {
    name: u.hash || (type + "-" + u.server + ":" + u.port),
    type,
    server: u.server,
    port: u.port
  };
  if (u.userinfo) {
    const raw = safeDecodeUri(u.userinfo);
    const colon = raw.indexOf(":");
    if (colon >= 0) {
      node.username = raw.slice(0, colon);
      node.password = raw.slice(colon + 1);
    } else {
      node.username = raw;
    }
  }
  if (type === "socks5") node.udp = true;
  if (u.scheme === "https") node.tls = true;
  return node;
}

const SHARE_SCHEME_RE = /^(vless|vmess|ss|trojan|hy2|hysteria2|tuic|socks5|socks|http|https):\/\//i;

// ------------------------------------------------------------
// v0.14 Clash YAML 节点片段解析（支持 flow `{ ... }` 与 block 多行节点块）
// ------------------------------------------------------------

function parseYamlPrimitive(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (s === "" || s === "~" || s === "null") return null;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return unquoteYaml(s);
  }
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  return s;
}

function splitTopFlow(str, sep) {
  const parts = [];
  let cur = "";
  let quote = null;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === "\\" && i + 1 < str.length) { cur += str[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "{") brace++;
    else if (ch === "}") brace--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (ch === sep && brace === 0 && bracket === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") parts.push(cur);
  return parts;
}

function parseYamlFlowValue(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTopFlow(inner, ",")) {
      const idx = findFlowColon(pair);
      if (idx < 0) continue;
      const k = unquoteYaml(pair.slice(0, idx).trim()).trim();
      const v = parseYamlFlowValue(pair.slice(idx + 1));
      if (k) obj[k] = v;
    }
    return obj;
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopFlow(inner, ",").map((item) => parseYamlFlowValue(item));
  }
  return parseYamlPrimitive(s);
}

function findFlowColon(pair) {
  let quote = null;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < pair.length; i++) {
    const ch = pair[i];
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < pair.length) { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "{") brace++;
    else if (ch === "}") brace--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (ch === ":" && brace === 0 && bracket === 0) return i;
  }
  return -1;
}

function parseYamlBlockNodeLines(blockLines) {
  // blockLines: 第 0 行已去掉 `- ` 前缀，其余行为该节点的后续属性行（支持最多 3 层嵌套对象/数组）
  const root = {};
  const stack = [{ indent: -1, container: root, isArray: false }];
  for (let i = 0; i < blockLines.length; i++) {
    const rawLine = stripInlineComment(blockLines[i]);
    if (!rawLine.trim()) continue;
    const indent = indentOf(rawLine);
    const trimmed = rawLine.trim();

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const top = stack[stack.length - 1];

    if (trimmed.startsWith("- ")) {
      if (top.isArray && Array.isArray(top.container)) {
        top.container.push(parseYamlFlowValue(trimmed.slice(2)));
      }
      continue;
    }

    const colon = findFlowColon(trimmed);
    if (colon < 0) continue;
    const key = unquoteYaml(trimmed.slice(0, colon).trim()).trim();
    const valStr = trimmed.slice(colon + 1).trim();
    if (!key) continue;

    if (valStr === "") {
      // 探测下一条非空行是数组还是嵌套对象
      let nextIsArray = false;
      for (let j = i + 1; j < blockLines.length; j++) {
        const nt = stripInlineComment(blockLines[j]).trim();
        if (!nt) continue;
        nextIsArray = nt.startsWith("- ");
        break;
      }
      const child = nextIsArray ? [] : {};
      top.container[key] = child;
      stack.push({ indent, container: child, isArray: nextIsArray });
    } else {
      top.container[key] = parseYamlFlowValue(valStr);
    }
  }
  return root;
}

export function parseClashYamlNodes(text) {
  const raw = String(text == null ? "" : text);
  const nodes = [];
  const errors = [];
  const warnings = [];
  if (!raw.trim()) return { nodes, errors, warnings };

  let lines = splitLines(raw);
  // 若包含顶层 proxies: 块，只截取 proxies: 段
  const proxiesIdx = findTopLevelBlock(lines, "proxies");
  if (proxiesIdx >= 0) {
    const sliced = [];
    for (let i = proxiesIdx + 1; i < lines.length; i++) {
      if (isTopLevelKeyLine(lines[i])) break;
      sliced.push(lines[i]);
    }
    lines = sliced;
  }

  // 按列表项（同一基准缩进下的 `- `）切分每个节点
  let baseIndent = -1;
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    if (t.startsWith("-")) { baseIndent = indentOf(line); break; }
  }
  if (baseIndent < 0) {
    // 也兼容用户直接粘贴单个无 `- ` 前缀的节点块（含 name: / type: / server:）
    const single = parseYamlBlockNodeLines(lines);
    if (single && single.type && single.server) {
      if (!single.name) single.name = single.type + "-" + single.server + ":" + (single.port || "");
      nodes.push(single);
      return { nodes, errors, warnings };
    }
    return { nodes, errors, warnings };
  }

  const itemChunks = [];
  let cur = null;
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const ind = indentOf(line);
    if (ind === baseIndent && /^-\s*/.test(t)) {
      if (cur) itemChunks.push(cur);
      cur = [line];
    } else if (cur) {
      cur.push(line);
    }
  }
  if (cur) itemChunks.push(cur);

  itemChunks.forEach((chunk, idx) => {
    const tag = "YAML 节点 #" + (idx + 1);
    const first = stripInlineComment(chunk[0]).trim().replace(/^-\s*/, "");
    try {
      let obj;
      if (first.startsWith("{")) {
        const merged = first + (chunk.length > 1 ? " " + chunk.slice(1).map((l) => stripInlineComment(l).trim()).join(" ") : "");
        obj = parseYamlFlowValue(merged);
      } else {
        const normLines = [];
        const firstIndent = indentOf(chunk[0]) + 2;
        if (first) normLines.push(" ".repeat(firstIndent) + first);
        for (let k = 1; k < chunk.length; k++) normLines.push(chunk[k]);
        obj = parseYamlBlockNodeLines(normLines);
      }
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        errors.push(tag + " 无法解析为节点对象");
        return;
      }
      if (!obj.type || !obj.server || !obj.port) {
        errors.push(tag + " 缺少必填字段（type / server / port）");
        return;
      }
      if (!obj.name) obj.name = obj.type + "-" + obj.server + ":" + obj.port;
      obj.port = Number(obj.port);
      nodes.push(obj);
    } catch (err) {
      errors.push(tag + " 解析失败：" + (err && err.message ? err.message : String(err)));
    }
  });

  return { nodes, errors, warnings };
}

function looksLikeClashYamlNodes(text) {
  const s = String(text == null ? "" : text);
  if (/^\s*proxies:\s*$/m.test(s)) return true;
  if (/^\s*-\s*\{[^}]*\btype\s*:/m.test(s)) return true;
  if (/^\s*(?:-\s*)?name\s*:/m.test(s) && /^\s*type\s*:/m.test(s) && /^\s*server\s*:/m.test(s)) return true;
  return false;
}

export function parseNodeImportText(text) {
  const raw = String(text == null ? "" : text).trim();
  if (!raw) return { nodes: [], errors: [], warnings: [] };
  const lines = splitLines(raw).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
  if (!lines.some((l) => SHARE_SCHEME_RE.test(l)) && looksLikeClashYamlNodes(raw)) {
    return parseClashYamlNodes(raw);
  }
  return parseShareLinks(raw);
}

export function parseShareLinks(text) {
  const raw = String(text == null ? "" : text).trim();
  const nodes = [];
  const errors = [];
  const warnings = [];
  if (!raw) return { nodes, errors, warnings };

  let lines = splitLines(raw).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
  // 如果没有直接识别出协议前缀，优先检测 Clash YAML 节点片段，再尝试 Base64 订阅解码
  if (!lines.some((l) => SHARE_SCHEME_RE.test(l))) {
    if (looksLikeClashYamlNodes(raw)) {
      return parseClashYamlNodes(raw);
    }
    if (/^[A-Za-z0-9+/=_\-\s]+$/.test(raw)) {
      try {
        const decoded = decodeBase64Utf8(raw);
        const decodedLines = splitLines(decoded).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
        if (decodedLines.some((l) => SHARE_SCHEME_RE.test(l))) {
          lines = decodedLines;
        }
      } catch {
        // 不是合法 Base64，保留原行按错误提示
      }
    }
  }

  lines.forEach((line, idx) => {
    const tag = "第 " + (idx + 1) + " 行";
    const m = SHARE_SCHEME_RE.exec(line);
    if (!m) {
      errors.push(tag + " 未识别的分享链接协议: " + line.slice(0, 48));
      return;
    }
    const scheme = m[1].toLowerCase();
    try {
      let node;
      if (scheme === "vmess") node = parseVmessLink(line);
      else if (scheme === "vless") node = parseVlessLink(line);
      else if (scheme === "ss") node = parseSsLink(line);
      else if (scheme === "trojan") node = parseTrojanLink(line);
      else if (scheme === "hy2" || scheme === "hysteria2") node = parseHysteria2Link(line);
      else if (scheme === "tuic") node = parseTuicLink(line);
      else if (scheme === "socks5" || scheme === "socks") node = parseSocksOrHttpLink(line, "socks5");
      else node = parseSocksOrHttpLink(line, "http");
      nodes.push(node);
    } catch (err) {
      errors.push(tag + "（" + scheme + "）" + (err && err.message ? err.message : String(err)));
    }
  });

  return { nodes, errors, warnings };
}

// ============================================================
// v0.13 节点分类模拟（离线试分：地区组 / 其他地区 / 自定义分组 / 信息组）
// ============================================================

export function extractNodeNamesFromText(text) {
  const raw = String(text == null ? "" : text);
  if (!raw.trim()) return [];
  const lines = splitLines(raw);
  // 识别是否为订阅 YAML（含 proxies: 块）：优先提取 proxies: 下的 name 字段
  let inProxies = false;
  const yamlNames = [];
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^proxies:\s*$/.test(line)) { inProxies = true; continue; }
    if (inProxies && isTopLevelKeyLine(line)) { inProxies = false; continue; }
    if (inProxies) {
      const mFlow = /^\s*-\s*\{[^}]*\bname\s*:\s*("([^"\\]|\\.)*"|'[^']*'|[^,}]+)/.exec(line);
      if (mFlow) {
        const val = unquoteYaml(mFlow[1]).trim();
        if (val) yamlNames.push(val);
        continue;
      }
      const mBlock = /^\s*(?:-\s*)?name\s*:\s*(.+)$/.exec(line);
      if (mBlock) {
        const val = unquoteYaml(stripInlineComment(mBlock[1])).trim();
        if (val) yamlNames.push(val);
      }
    }
  }
  if (yamlNames.length > 0) return yamlNames;
  return lines.map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
}

function sliceTopLevelSectionLines(lines, key) {
  const idx = findTopLevelBlock(lines, key);
  if (idx < 0) return [];
  const out = [];
  for (let i = idx + 1; i < lines.length; i++) {
    if (isTopLevelKeyLine(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

function isHostIpValue(val) {
  const s = String(val == null ? "" : val).trim();
  if (!s) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(s)) return true;
  return s.indexOf(":") >= 0;
}

function isLoopbackProxyDnsValue(entry) {
  if (typeof entry !== "string") return false;
  let s = entry.trim().toLowerCase().replace(/^[a-z0-9+.-]+:\/\//, "");
  s = s.split(/[\/?#]/)[0];
  if (!s) return false;
  if (s.charAt(0) === "[") {
    const end = s.indexOf("]");
    const v6 = end > 0 ? s.slice(1, end) : s.slice(1);
    return v6 === "::1" || v6 === "0:0:0:0:0:0:0:1" || v6 === "::";
  }
  if (s === "::1" || s === "0:0:0:0:0:0:0:1" || s === "::") return true;
  const host = s.split(":")[0];
  return host === "localhost" || host === "0.0.0.0" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

// 解析机场订阅原文（Clash/Mihomo YAML、Base64 批量或裸分享链接）：
// 提取节点名/协议统计、hosts 映射以及是否存在回环 proxy-server-nameserver（识别自带自定义 hosts 的订阅）。
export function inspectSubscriptionPayload(text) {
  const raw = String(text == null ? "" : text);
  const lines = splitLines(raw);
  let parsedNodes = [];
  const hasProxiesSection = findTopLevelBlock(lines, "proxies") >= 0;
  if (hasProxiesSection || looksLikeClashYamlNodes(raw)) {
    const yamlRes = parseClashYamlNodes(raw);
    parsedNodes = (yamlRes.nodes || []).map((n) => ({
      name: String(n && n.name != null ? n.name : "").trim(),
      type: String(n && n.type != null ? n.type : "").trim()
    })).filter((n) => n.name !== "");
    if (parsedNodes.length === 0 && hasProxiesSection) {
      parsedNodes = extractNodeNamesFromText(raw).map((name) => ({ name, type: "" }));
    }
  } else {
    const shareRes = parseShareLinks(raw);
    parsedNodes = (shareRes.nodes || []).map((n) => ({
      name: String(n && n.name != null ? n.name : "").trim(),
      type: String(n && n.type != null ? n.type : "").trim()
    })).filter((n) => n.name !== "");
  }

  const protocolCounts = {};
  for (const n of parsedNodes) {
    const t = n.type || "unknown";
    protocolCounts[t] = (protocolCounts[t] || 0) + 1;
  }

  const hostsLines = sliceTopLevelSectionLines(lines, "hosts");
  const rawHosts = hostsLines.length ? parseYamlBlockNodeLines(hostsLines) : {};
  const hosts = {};
  let hostsCount = 0;
  let domainTargetCount = 0;
  for (const k of Object.keys(rawHosts || {})) {
    const key = String(k || "").trim();
    if (!key) continue;
    const v = rawHosts[k];
    if (typeof v === "string") {
      const sv = v.trim();
      if (!sv) continue;
      hosts[key] = sv;
      hostsCount++;
      if (!isHostIpValue(sv)) domainTargetCount++;
    } else if (Array.isArray(v)) {
      const list = v.map((x) => (x == null ? "" : String(x).trim())).filter((x) => x !== "");
      if (list.length === 1) {
        hosts[key] = list[0];
        hostsCount++;
        if (!isHostIpValue(list[0])) domainTargetCount++;
      } else if (list.length > 1) {
        hosts[key] = list;
        hostsCount++;
        if (list.some((item) => !isHostIpValue(item))) domainTargetCount++;
      }
    }
  }

  const dnsLines = sliceTopLevelSectionLines(lines, "dns");
  const dnsObj = dnsLines.length ? parseYamlBlockNodeLines(dnsLines) : {};
  const rawPsn = dnsObj && dnsObj["proxy-server-nameserver"];
  const psnList = Array.isArray(rawPsn) ? rawPsn : (typeof rawPsn === "string" ? [rawPsn] : []);
  const hasLoopbackProxyDns = psnList.some((entry) => isLoopbackProxyDnsValue(entry));
  const hasCustomHosts = hostsCount > 0 && (hasLoopbackProxyDns || domainTargetCount > 0);

  return {
    nodes: parsedNodes,
    nodeCount: parsedNodes.length,
    hosts,
    hostsCount,
    hasLoopbackProxyDns,
    hasCustomHosts,
    protocolCounts
  };
}

export function simulateNodeClassification(project, input) {
  const p = normalizeProject(project);
  const rawList = typeof input === "string"
    ? extractNodeNamesFromText(input)
    : (Array.isArray(input) ? input : []);
  const nodes = rawList
    .map((item) => {
      if (typeof item === "string") return { name: item.trim(), providerId: "" };
      if (item && typeof item === "object") {
        return { name: String(item.name || "").trim(), providerId: String(item.providerId || "").trim() };
      }
      return { name: "", providerId: "" };
    })
    .filter((n) => n.name !== "");

  const safeCompile = (regex) => {
    if (!regex || !String(regex).trim()) return null;
    try { return compileFilter(String(regex)); } catch { return null; }
  };

  const infoRe = safeCompile(INFO_FILTER);
  const codes = selectedRegionCodes(p);
  const groups = [];

  // 1) 已勾选地区组
  for (const code of codes) {
    const inc = safeCompile(effectiveRegex(p, code));
    const exc = p.infoGroup !== false ? infoRe : null;
    const matched = [];
    for (const n of nodes) {
      if (inc && inc.test(n.name) && !(exc && exc.test(n.name))) matched.push(n.name);
    }
    groups.push({ kind: "region", code, name: REGIONS[code].label, nodes: matched });
  }

  // 2) 其他地区组
  if (codes.length > 0) {
    const otherExc = safeCompile(unionExcludeFilter(p));
    const matched = [];
    for (const n of nodes) {
      if (!(otherExc && otherExc.test(n.name))) matched.push(n.name);
    }
    groups.push({ kind: "other", name: OTHER_GROUP_LABEL, nodes: matched });
  }

  // 3) 自定义分组
  for (const item of customGroupsOf(p)) {
    const g = item.group;
    const hasFilter = String(g.filter || "").trim() !== "";
    const providers = Array.isArray(g.providers) ? g.providers : [];
    const proxies = Array.isArray(g.proxies) ? g.proxies : [];
    const inc = hasFilter ? safeCompile(g.filter) : null;
    const exc = safeCompile(g.excludeFilter);
    const matched = [];
    if (hasFilter || providers.length > 0) {
      for (const n of nodes) {
        if (providers.length > 0 && n.providerId && providers.indexOf(n.providerId) < 0) continue;
        if (hasFilter && !(inc && inc.test(n.name))) continue;
        if (exc && exc.test(n.name)) continue;
        matched.push(n.name);
      }
    }
    groups.push({
      kind: "custom",
      name: item.name,
      type: g.type,
      proxies,
      providers,
      nodes: matched
    });
  }

  // 4) 机场信息组
  if (p.infoGroup !== false) {
    const matched = [];
    for (const n of nodes) {
      if (infoRe && infoRe.test(n.name)) matched.push(n.name);
    }
    groups.push({ kind: "info", name: INFO_GROUP_LABEL, nodes: matched });
  }

  return { totalNodes: nodes.length, groups };
}
