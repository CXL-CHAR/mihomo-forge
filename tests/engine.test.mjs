// tests/engine.test.mjs — Mihomo Forge 引擎与 CLI 单元测试（node:test）
// 覆盖核心引擎契约断言（详见 docs/ARCHITECTURE.md）：
//   1 默认工程结构  2 地区子集  3 provider 顺序  4 校验
//   5 导入规则解析/映射  6 确定性  7 YAML 合法性

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

import {
  VERSION,
  REGION_ORDER,
  REGIONS,
  DEFAULT_REGIONS,
  RULE_SET_BEHAVIORS,
  RULE_SET_FORMATS,
  RULE_PROVIDER_INTERVAL,
  BUILTIN_RULE_PROVIDER_IDS,
  normalizeBuiltinRuleProviders,
  enabledBuiltinRuleProviders,
  normalizeCustomRuleProviders,
  ruleProviderNames,
  ruleProviderPath,
  parseImportedRuleProviderNames,
  parseImportedRuleProviderBlocks,
  removeImportedRuleProvider,
  normalizeRegionOrder,
  effectiveRegionOrder,
  parseClashYamlNodes,
  parseNodeImportText,
  inspectSubscriptionPayload,
  ENTRY_GROUP_LABEL,
  OTHER_GROUP_LABEL,
  INFO_GROUP_LABEL,
  INFO_FILTER,
  DEFAULT_EXCLUDE_FILTER,
  DEFAULT_DNS_CN,
  DEFAULT_BOOTSTRAP_DNS,
  DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER,
  DEFAULT_FAKE_IP_FILTER,
  TEST_URL,
  CUSTOM_GROUP_TYPES,
  CUSTOM_GROUP_BUILTIN_PROXIES,
  CUSTOM_GROUP_LB_STRATEGIES,
  COMMUNITY_RULE_PROVIDER_PRESETS,
  parseShareLinks,
  simulateNodeClassification,
  extractNodeNamesFromText,
  BASE_RULES,
  MATCH_RULE,
  DEFAULT_RULE_ITEMS,
  DEFAULT_RULE_SOURCE,
  RULE_SOURCES,
  RULE_SOURCE_BASES,
  RULE_SOURCE_IDS,
  RULE_TYPES,
  RULE_TEMPLATES,
  NO_RESOLVE_TYPES,
  collectRuleLines,
  parseRuleLine,
  ruleProviderUrl,
  ruleSourceBaseUrl,
  splitRuleSegments,
  extractRuleTarget,
  isIpLiteral,
  isLoopbackDnsServer,
  extractDnsServerHost,
  defaultProject,
  normalizeProject,
  normalizeCustomGroups,
  validateProject,
  buildMerge,
  buildScript,
  buildOverrideScript,
  buildArtifacts,
  buildFullConfig,
  compileFilter,
  parseImportedRules,
  suggestImportedTarget,
  suggestImportedTargetMap,
  mapImportedRules,
  parseBatchRuleProviders,
} from "../src/engine.mjs";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TESTS_DIR, "..");
const SAMPLE_FILE = path.join(ROOT, "examples", "project.sample.json");
const FIXTURE_FILE = path.join(TESTS_DIR, "fixtures", "subscription.yaml");

const FIXED_NOW = new Date("2026-11-05T00:00:00Z");
const FIXED_NOW_ISO = "2026-11-05T00:00:00.000Z";
const ALLOWED_TARGETS = new Set([ENTRY_GROUP_LABEL, "DIRECT", "REJECT"]);
const FIXTURE_TEXT = fs.readFileSync(FIXTURE_FILE, "utf8");

// ---------- 小工具 ----------

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sampleRaw() {
  return readJson(SAMPLE_FILE);
}

function sampleProject() {
  return normalizeProject(sampleRaw());
}

function build(project, now = FIXED_NOW) {
  return buildArtifacts(project, { now });
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

// 取 Merge 中某个顶层键的区块（从 "key:" 行到下一个顶格行为止）。
function topSection(merge, key) {
  const lines = merge.split("\n");
  const start = lines.findIndex((line) => line === key + ":");
  assert.notEqual(start, -1, `Merge 输出缺少顶层键 ${key}:`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 0 && !/^\s/.test(line)) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

// 取 proxy-groups 里某个组的区块（从 "- name:" 行到下一个 "- name:" 或区块结束）。
function groupSection(merge, name) {
  const lines = merge.split("\n");
  const start = lines.findIndex((line) => line === `  - name: "${name}"`);
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^ {2}- name: /.test(line) || (line.length > 0 && !/^\s/.test(line))) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

function groupNames(merge) {
  const section = topSection(merge, "proxy-groups");
  return [...section.matchAll(/^ {2}- name: "(.+)"$/gm)].map((match) => match[1]);
}

function ruleLines(merge) {
  const section = topSection(merge, "rules");
  return [...section.matchAll(/^ {2}- "(.*)"$/gm)].map((match) => match[1]);
}

// 按顶层逗号切分（忽略括号内逗号），用于从规则里取目标。
function splitTopLevel(rule) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of String(rule)) {
    if (ch === "(") depth += 1;
    if (ch === ")" && depth > 0) depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim());
}

function ruleTarget(rule) {
  const parts = splitTopLevel(rule);
  let index = parts[0].toUpperCase() === "MATCH" ? 1 : parts.length - 1;
  if (index < 1) return "";
  let target = parts[index];
  if (/^no-resolve$/i.test(target)) target = parts[index - 1] || "";
  return target;
}

// ---------- 1. 默认工程结构 ----------

test("示例工程：11 个组（含 1 个自定义组）、7 个地区组、10 次 include-all-providers、信息组垫底、MATCH 最后", () => {
  const { merge, script, meta } = build(sampleProject());

  assert.ok(!merge.includes("\r"), "Merge 必须使用 LF，不能含 CR");
  assert.ok(merge.endsWith("\n"), "Merge 必须以 \\n 结尾");
  assert.ok(script.endsWith("\n"), "Script 必须以 \\n 结尾");
  assert.ok(merge.includes(`Mihomo Forge v${VERSION}`), "Merge 头部应含 Mihomo Forge 与版本号");

  const groups = groupNames(merge);
  assert.equal(groups.length, 11, `示例工程应有 11 个组，实际 ${groups.length}: ${JSON.stringify(groups)}`);
  assert.equal(groups[0], ENTRY_GROUP_LABEL, "第一个组必须是入口组");
  assert.equal(groups[groups.length - 1], INFO_GROUP_LABEL, "最后一个组必须是「📊 机场信息」组");
  assert.equal(groups[groups.length - 2], "🤖 AI 服务", "信息组前一个必须是自定义组");
  assert.equal(groups[groups.length - 3], OTHER_GROUP_LABEL, "自定义组前一个必须是其他地区组");
  assert.deepEqual(
    groups.slice(1, -3),
    DEFAULT_REGIONS.map((code) => REGIONS[code].label),
    "地区组必须按 REGION_ORDER 排列（默认只勾选 7 个历史地区）"
  );

  assert.equal(
    countOccurrences(merge, "include-all-providers: true"),
    10,
    "7 个地区组 + 其他地区 + 1 个自定义组 + 信息组 = 10 次 include-all-providers"
  );

  const entry = groupSection(merge, ENTRY_GROUP_LABEL);
  assert.ok(entry.length > 0, "必须生成入口组");
  assert.ok(!entry.includes(INFO_GROUP_LABEL), "「📊 机场信息」只展示，不得加入入口组的 proxies");
  assert.ok(!entry.includes("🤖 AI 服务"), "includeInEntry=false 的自定义组不得加入入口组");

  const info = groupSection(merge, INFO_GROUP_LABEL);
  assert.ok(info.includes("type: select"), "信息组类型应为 select");
  assert.ok(info.includes("include-all-providers: true"), "信息组应含 include-all-providers");
  assert.ok(info.includes("filter: "), "信息组必须有 filter");
  assert.ok(info.includes("剩余") && info.includes("到期"), "信息组 filter 应匹配剩余流量 / 到期时间节点");
  assert.ok(!info.includes("proxies:"), "信息组不应写死 proxies 列表");

  const custom = groupSection(merge, "🤖 AI 服务");
  assert.ok(custom.includes("type: select"), "示例自定义组应为 select");
  assert.ok(custom.includes('filter: "(?i)(openai|chatgpt|claude|gemini)"'), "示例自定义组 filter 应输出原文");
  assert.ok(custom.includes('url: "' + TEST_URL + '"'), "自定义组应输出 url");
  assert.ok(custom.includes("interval: 300"), "select 自定义组 interval 固定 300");
  assert.ok(custom.includes("lazy: true"), "自定义组应 lazy: true");
  assert.ok(custom.includes("include-all-providers: true"), "自定义组应含 include-all-providers");
  assert.ok(custom.includes("empty-fallback: DIRECT"), "自定义组应含 empty-fallback: DIRECT");
  assert.ok(!custom.includes("tolerance:"), "select 自定义组不输出 tolerance");
  assert.ok(!custom.includes("exclude-filter:"), "excludeFilter 为空时不输出 exclude-filter");

  const hk = groupSection(merge, REGIONS.HK.label);
  assert.ok(
    hk.includes('exclude-filter: "' + INFO_FILTER + '"'),
    "infoGroup 开启时地区组必须用信息词表做 exclude-filter"
  );

  const rules = ruleLines(merge);
  assert.equal(rules.length, 9, `示例工程 2 条自定义 + 6 条内置 + MATCH = 9 条，实际 ${rules.length}`);
  assert.ok(rules.includes("GEOIP,LAN,DIRECT,no-resolve"), "默认规则必须包含 GEOIP,LAN,DIRECT,no-resolve");
  assert.ok(
    rules.indexOf("GEOIP,LAN,DIRECT,no-resolve") < rules.indexOf("GEOIP,CN,DIRECT"),
    "GEOIP,LAN 必须排在 GEOIP,CN 之前（LAN 优先直连）"
  );
  assert.equal(rules[rules.length - 1], MATCH_RULE, "最后一条规则必须是单独的 MATCH");

  assert.ok(script.includes("function main(config, profileName)"), "Script 必须含入口 main(config, profileName)");
  assert.ok(script.includes(VERSION), "Script 必须含版本号");

  assert.ok(Array.isArray(meta.groups), "meta.groups 必须是数组");
  assert.equal(meta.groups.length, 11, "meta.groups 数量应为 11（含自定义组）");
  assert.equal(meta.groups[meta.groups.length - 1], INFO_GROUP_LABEL, "meta.groups 最后一项应为信息组");
  assert.equal(meta.groups[meta.groups.length - 2], "🤖 AI 服务", "meta.groups 应含自定义组且位于信息组之前");
  assert.ok(Number.isInteger(meta.rules) && meta.rules === 9, `meta.rules 应为 9，实际 ${meta.rules}`);
  assert.ok(Number.isInteger(meta.bytes) && meta.bytes > 0, `meta.bytes 应 > 0，实际 ${meta.bytes}`);
  assert.ok(Number.isInteger(meta.regions) && meta.regions === 7, `meta.regions 应为 7，实际 ${meta.regions}`);
});

test("defaultProject：默认只勾选 7 个历史地区（共 15 个）、infoGroup 默认开启、customGroups 为空，可生成 10 个组", () => {
  const project = normalizeProject(defaultProject());
  assert.deepEqual(project.regions, DEFAULT_REGIONS, "defaultProject 默认应只勾选 7 个历史地区");
  assert.equal(project.infoGroup, true, "infoGroup 默认应为 true");
  assert.deepEqual(project.customGroups, [], "defaultProject 默认不应有自定义组");
  assert.deepEqual(project.customRuleProviders, [], "defaultProject 默认不应有自定义规则集");
  const { merge } = build(project);
  assert.equal(groupNames(merge).length, 10);

  const off = normalizeProject({ ...project, infoGroup: false });
  assert.equal(off.infoGroup, false, "infoGroup 显式 false 应被保留");
  const offGroups = groupNames(build(off).merge);
  assert.equal(offGroups.length, 9, "infoGroup=false 时应回退为 9 个组");
  assert.ok(!offGroups.includes(INFO_GROUP_LABEL), "infoGroup=false 时不应生成信息组");
});

test("默认规则：BASE_RULES 6 条 + MATCH = 7 条，LAN 在 CN 前且 CN 不带 no-resolve", () => {
  assert.equal(BASE_RULES.length, 6, "BASE_RULES 应为 6 条");
  assert.equal(BASE_RULES[4], "GEOIP,LAN,DIRECT,no-resolve", "第 5 条必须是 LAN 直连");
  assert.equal(BASE_RULES[5], "GEOIP,CN,DIRECT", "第 6 条必须是 CN 直连");
  assert.ok(!BASE_RULES[5].includes("no-resolve"), "GEOIP,CN 不应带 no-resolve");

  const project = normalizeProject(defaultProject());
  assert.equal(project.rules.items.length, 7, "默认工程应为 6 条内置 + MATCH = 7 条");
  assert.deepEqual(
    project.rules.items.map((item) => item.source),
    ["default", "default", "default", "default", "default", "default", "default"],
    "默认规则全部 source=default"
  );
  assert.equal(project.rules.ruleProviders, "", "默认工程没有导入的 rule-providers 片段");
  const rules = ruleLines(buildFullConfig(project, { now: FIXED_NOW }));
  assert.equal(rules.length, 7, `默认规则应为 6 + MATCH = 7 条，实际 ${rules.length}`);
  assert.equal(rules[6], MATCH_RULE, "最后一条必须是 MATCH");
  assert.equal(rules[4], "GEOIP,LAN,DIRECT,no-resolve");
  assert.equal(rules[5], "GEOIP,CN,DIRECT");
});

test("fullConfig 模型：默认 verge/tun=false，非法 base/tun 报错，verge+tun 警告", () => {
  const project = normalizeProject(defaultProject());
  assert.deepEqual(project.fullConfig, { base: "verge", tun: false }, "默认完整配置应为 verge + 关闭 TUN");

  const badBase = validateProject({ ...defaultProject(), fullConfig: { base: "clash", tun: false } });
  assert.ok(
    badBase.errors.some((e) => e.includes("fullConfig.base")),
    "非法 base 必须报 error，实际: " + JSON.stringify(badBase.errors)
  );

  const badTun = validateProject({ ...defaultProject(), fullConfig: { base: "mihomo", tun: "yes" } });
  assert.ok(
    badTun.errors.some((e) => e.includes("fullConfig.tun")),
    "非布尔 tun 必须报 error，实际: " + JSON.stringify(badTun.errors)
  );

  const notObject = validateProject({ ...defaultProject(), fullConfig: "verge" });
  assert.ok(
    notObject.errors.some((e) => e.includes("fullConfig 必须是对象")),
    "fullConfig 非对象必须报 error，实际: " + JSON.stringify(notObject.errors)
  );

  const warn = validateProject({ ...defaultProject(), fullConfig: { base: "verge", tun: true } });
  assert.ok(
    warn.warnings.some((w) => w.includes("tun") && w.includes("忽略")),
    "verge + tun=true 必须给 warning，实际: " + JSON.stringify(warn.warnings)
  );
  assert.deepEqual(warn.errors, [], "verge + tun=true 不应升级为 error");
});

// ---------- 1.1 完整配置（单文件） ----------

test("完整配置（verge）：基础段精简，复用组/规则，不写 dns/tun/sniffer/profile/geox-url", () => {
  const full = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "verge" });

  assert.ok(full.includes("完整配置（单文件）"), "头部应标明完整配置（单文件）");
  assert.ok(full.includes(`生成时间: ${FIXED_NOW_ISO}`), "头部应含固定生成时间");
  assert.ok(full.includes("新建本地配置"), "头部应说明作为本地配置导入");
  assert.ok(full.includes("无需再叠加扩展或脚本"), "头部应说明不需要再叠加 Merge/Script");
  assert.ok(full.includes("订阅 token"), "头部应提示文件含订阅 token");
  assert.ok(!full.includes("扩展配置（Merge）"), "完整配置不得复用 Merge 头部");
  assert.ok(!/function\s+main\s*\(/.test(full), "完整配置不得包含 Script 的 main()");
  assert.ok(!full.includes("forge-script"), "完整配置不得提到 forge-script");

  assert.ok(full.includes("mixed-port: 7890"), "基础段必须写 mixed-port");
  assert.ok(full.includes("mode: rule"), "基础段必须写 mode: rule");
  assert.ok(full.includes("log-level: warning"), "基础段必须写 log-level");
  for (const key of ["dns:", "tun:", "sniffer:", "profile:", "geox-url:", "external-controller:"]) {
    assert.ok(!new RegExp("(^|\\n)" + key.replace(":", "\\:"), "m").test(full), `verge 完整配置不应包含 ${key}`);
  }

  assert.ok(full.includes("proxy-groups:"), "完整配置必须复用 proxy-groups");
  assert.ok(full.includes("rule-providers:"), "完整配置必须复用 rule-providers");
  assert.ok(full.includes("proxies: []"), "完整配置必须保留 proxies: [] 载体");
  assert.ok(full.endsWith("\n"), "完整配置必须以换行结尾");

  const groups = groupNames(full);
  assert.equal(groups.length, 10, `默认完整配置应有 10 个组，实际 ${groups.length}`);
  const rules = ruleLines(full);
  assert.equal(rules.length, 7, `默认完整配置应有 7 条规则，实际 ${rules.length}`);
  assert.equal(rules[rules.length - 1], MATCH_RULE);

  const tunForcedOff = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "verge", tun: true });
  assert.ok(!new RegExp("(^|\\n)tun\\:", "m").test(tunForcedOff), "verge 即使传 tun=true 也不得输出 tun:");
});

test("完整配置（mihomo）：含 dns/sniffer/geox-url；tun 可选且参数安全", () => {
  const noTun = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "mihomo" });

  for (const marker of ["dns:", "sniffer:", "profile:", "geox-url:", "allow-lan: false", "unified-delay: true", "tcp-concurrent: true"]) {
    assert.ok(noTun.includes(marker), `mihomo 完整配置应包含 ${marker}`);
  }
  assert.ok(noTun.includes("listen: 127.0.0.1:1053"), "DNS 监听必须是本机 127.0.0.1:1053");
  assert.ok(!noTun.includes("0.0.0.0:1053"), "不允许监听 0.0.0.0:1053");
  assert.ok(noTun.includes("fake-ip-range: 198.18.0.1/16"), "fake-ip 网段必须正确");
  assert.ok(noTun.includes("respect-rules: true"), "DNS respect-rules 必须开启");
  assert.ok(noTun.includes("https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.dat"), "geox-url 必须指向 geoip.dat");
  assert.ok(!new RegExp("(^|\\n)tun\\:", "m").test(noTun), "tun=false 时不得输出 tun:");
  assert.ok(!noTun.includes("external-controller"), "不得写 external-controller");
  assert.ok(!noTun.includes("secret:"), "不得写 secret");

  const tun = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "mihomo", tun: true });
  assert.ok(/(^|\n)tun:\n/.test(tun), "tun=true 时必须输出 tun:");
  assert.ok(tun.includes("stack: mixed"), "TUN stack 应为 mixed");
  assert.ok(tun.includes("device: mihomo"), "TUN device 应为 mihomo");
  assert.ok(tun.includes("mtu: 1500"), "TUN mtu 应为 1500");
  assert.ok(!tun.includes("mtu: 9000"), "禁止 mtu: 9000");
  assert.ok(tun.includes("strict-route: false"), "TUN strict-route 必须为 false");
  assert.ok(!tun.includes("strict-route: true"), "禁止 strict-route: true");
  assert.ok(tun.includes("auto-route: true"), "TUN 默认应 auto-route");
  assert.ok(tun.includes("route-exclude-address:"), "TUN 应排除内网网段");
  assert.ok(tun.includes("192.168.0.0/16") && tun.includes("10.0.0.0/8") && tun.includes("172.16.0.0/12"));

  const projectTun = normalizeProject({ ...defaultProject(), fullConfig: { base: "mihomo", tun: true } });
  assert.ok(/(^|\n)tun:\n/.test(buildFullConfig(projectTun, { now: FIXED_NOW })), "无 options 时应使用工程 fullConfig");
  const projectVergeTun = normalizeProject({ ...defaultProject(), fullConfig: { base: "verge", tun: true } });
  assert.ok(!/(^|\n)tun:\n/.test(buildFullConfig(projectVergeTun, { now: FIXED_NOW })), "verge 工程即使 tun=true 也必须忽略 TUN");
});

test("高级字段：vless reality/ws host、trojan ws、hysteria2 obfs、advanced 覆盖与保留键校验", () => {
  const project = projectWithNodes([
    {
      name: "[自定] vless-reality",
      type: "vless",
      server: "v.example.com",
      port: 443,
      uuid: "11111111-1111-1111-1111-111111111111",
      tls: true,
      network: "ws",
      "ws-opts": { path: "/reality", headers: { Host: "cdn.example.com" } },
      "reality-opts": { "public-key": "PUB-STD", "short-id": "abcd" },
      "skip-cert-verify": true,
      advanced: {
        "client-fingerprint": "chrome",
        "reality-opts": { "public-key": "PUB-ADV", "short-id": "wxyz" }
      }
    },
    {
      name: "[自定] trojan-ws",
      type: "trojan",
      server: "t.example.com",
      port: 443,
      password: "pw",
      network: "ws",
      "ws-opts": { path: "/tj", headers: { Host: "t.example.com" } }
    },
    {
      name: "[自定] hy2-obfs",
      type: "hysteria2",
      server: "h.example.com",
      port: 443,
      password: "pw",
      obfs: "salamander",
      "obfs-password": "op"
    }
  ]);
  assert.deepEqual(validateProject(project).errors, [], "合法高级字段不应报 error");

  const merge = buildMerge(project, { now: FIXED_NOW });
  const section = topSection(merge, "proxy-providers");
  assert.ok(section.includes("reality-opts:"), "vless 应输出 reality-opts 块");
  assert.ok(section.includes('public-key: "PUB-ADV"') || section.includes("public-key: PUB-ADV"), "advanced 必须覆盖标准 reality public-key");
  assert.ok(!section.includes("PUB-STD"), "被 advanced 覆盖的标准字段不应重复输出");
  assert.ok(section.includes("short-id: wxyz") || section.includes('short-id: "wxyz"'), "reality short-id 应为 advanced 值");
  assert.ok(section.includes("headers:"), "ws-opts 应输出 headers 块");
  assert.ok(section.includes("Host: cdn.example.com") || section.includes('Host: "cdn.example.com"'), "ws Host 应输出到 headers.Host");
  assert.ok(section.includes("path: /reality") || section.includes('path: "/reality"'), "ws path 应输出");
  assert.ok(section.includes("client-fingerprint: chrome"), "advanced 的其他字段应合并输出");
  assert.ok(section.includes("skip-cert-verify: true"), "skip-cert-verify=true 应输出");
  assert.ok(!section.includes("advanced:"), "advanced 只是输入对象，不得作为字面键输出");
  assert.ok(section.includes("path: /tj") || section.includes('path: "/tj"'), "trojan 的 ws path 应输出");
  assert.ok(section.includes("obfs: salamander"), "hysteria2 应输出 obfs");
  assert.ok(section.includes("obfs-password: op"), "hysteria2 应输出 obfs-password");
  assert.equal(countOccurrences(section, "reality-opts:"), 1, "reality-opts 不能出现重复键");

  const reserved = validateProject(projectWithNodes([
    { name: "ss-1", type: "ss", server: "s.example.com", port: 8388, cipher: "aes-128-gcm", password: "pw", advanced: { name: "evil" } }
  ]));
  assert.ok(
    reserved.errors.some((e) => e.includes("advanced") && e.includes("name")),
    "advanced 含保留键 name 必须报 error，实际: " + JSON.stringify(reserved.errors)
  );

  const notObject = validateProject(projectWithNodes([
    { name: "ss-2", type: "ss", server: "s.example.com", port: 8388, cipher: "aes-128-gcm", password: "pw", advanced: "oops" }
  ]));
  assert.ok(
    notObject.errors.some((e) => e.includes("advanced 必须是 JSON 对象")),
    "advanced 非对象必须报 error，实际: " + JSON.stringify(notObject.errors)
  );
});

// ---------- 1.2 自定义分组（v0.7） ----------

function projectWithGroups(groups, overrides) {
  return normalizeProject({ ...defaultProject(), customGroups: groups, ...(overrides || {}) });
}

test("customGroups 模型：默认 []、补默认值、保留非法 type 原文", () => {
  assert.deepEqual(normalizeProject(defaultProject()).customGroups, [], "defaultProject 的 customGroups 应为 []");
  assert.deepEqual(normalizeProject({ providers: [], regions: ["HK"] }).customGroups, [], "旧工程缺 customGroups 时应补 []");

  const normalized = normalizeCustomGroups([
    { name: "  🤖 AI 服务  ", filter: "(?i)(openai|claude)", type: "URL-TEST", includeInEntry: "yes" },
    { name: "📺 流媒体", filter: "(?i)(netflix)", url: "", interval: "", tolerance: "" },
    "junk",
    null
  ]);
  assert.equal(normalized.length, 2, "非对象项应被忽略");
  assert.equal(normalized[0].name, "🤖 AI 服务", "组名应 trim");
  assert.equal(normalized[0].type, "URL-TEST", "非法 type 必须保留原文，交给 validateProject 报错");
  assert.equal(normalized[0].includeInEntry, false, "非 true 的 includeInEntry 按 false");
  assert.equal(normalized[0].url, TEST_URL, "url 缺省为 TEST_URL");
  assert.equal(normalized[0].interval, 300, "interval 缺省 300");
  assert.equal(normalized[0].tolerance, 50, "tolerance 缺省 50");
  assert.equal(normalized[1].type, "select", "type 缺省 select");
  assert.equal(normalized[1].excludeFilter, "", "excludeFilter 缺省空串");

  assert.deepEqual(
    CUSTOM_GROUP_TYPES,
    ["select", "url-test", "fallback", "load-balance"],
    "CUSTOM_GROUP_TYPES 应包含 select / url-test / fallback / load-balance"
  );
});

test("自定义组渲染：select / url-test 字段、exclude-filter 条件输出、排在信息组前", () => {
  const project = projectWithGroups([
    { name: "🤖 AI 服务", type: "select", filter: "(?i)(openai|claude)", excludeFilter: "(?i)(free)" },
    { name: "📺 流媒体", type: "url-test", filter: "(?i)(netflix|youtube)", url: "https://example.com/204", interval: 120, tolerance: 80 }
  ]);
  assert.deepEqual(validateProject(project).errors, [], "合法自定义组不应报 error");

  const merge = buildMerge(project, { now: FIXED_NOW });
  const groups = groupNames(merge);
  assert.deepEqual(
    groups.slice(-3),
    ["🤖 AI 服务", "📺 流媒体", INFO_GROUP_LABEL],
    "自定义组按数组顺序排在信息组之前"
  );
  assert.equal(groups[groups.length - 4], OTHER_GROUP_LABEL, "自定义组应紧跟在其他地区之后");

  const ai = groupSection(merge, "🤖 AI 服务");
  assert.ok(ai.includes("type: select"), "select 组类型应为 select");
  assert.ok(ai.includes('url: "' + TEST_URL + '"'), "select 组应输出 url");
  assert.ok(ai.includes("interval: 300"), "select 组 interval 固定 300");
  assert.ok(!ai.includes("tolerance:"), "select 组不输出 tolerance");
  assert.ok(ai.includes('filter: "(?i)(openai|claude)"'), "select 组应输出 filter 原文");
  assert.ok(ai.includes('exclude-filter: "(?i)(free)"'), "excludeFilter 非空时应输出 exclude-filter");
  assert.ok(ai.includes("empty-fallback: DIRECT"), "select 组应含 empty-fallback");

  const media = groupSection(merge, "📺 流媒体");
  assert.ok(media.includes("type: url-test"), "url-test 组类型应为 url-test");
  assert.ok(media.includes('url: "https://example.com/204"'), "url-test 组应输出自定义 url");
  assert.ok(media.includes("interval: 120"), "url-test 组应输出自定义 interval");
  assert.ok(media.includes("tolerance: 80"), "url-test 组应输出 tolerance");
  assert.ok(!media.includes("exclude-filter:"), "excludeFilter 为空时不输出 exclude-filter");
  assert.ok(media.includes("empty-fallback: DIRECT"), "url-test 组同样输出 empty-fallback（-t 实测可用）");
});

test("自定义组渲染：无地区组时紧随入口组", () => {
  const project = projectWithGroups([{ name: "🤖 AI 服务", filter: "(?i)(openai|claude)" }], {
    regions: [],
    infoGroup: false
  });
  const merge = buildMerge(project, { now: FIXED_NOW });
  assert.deepEqual(groupNames(merge), [ENTRY_GROUP_LABEL, "🤖 AI 服务"], "无地区组时只有入口组与自定义组");
  const entry = groupSection(merge, ENTRY_GROUP_LABEL);
  assert.ok(!entry.includes(OTHER_GROUP_LABEL), "无地区组时不应生成其他地区组");
  assert.ok(entry.includes('- "DIRECT"'), "入口组必须保留 DIRECT");
});

test("自定义组 includeInEntry：勾选后加入入口组，顺序在其他地区后、DIRECT 前", () => {
  const project = projectWithGroups([
    { name: "🤖 AI 服务", filter: "(?i)(openai|claude)", includeInEntry: true },
    { name: "📺 流媒体", filter: "(?i)(netflix)", includeInEntry: true },
    { name: "🎮 游戏", filter: "(?i)(steam)", includeInEntry: false }
  ]);
  const entry = groupSection(buildMerge(project, { now: FIXED_NOW }), ENTRY_GROUP_LABEL);
  assert.ok(entry.includes('- "🤖 AI 服务"'), "includeInEntry=true 的组应加入入口组");
  assert.ok(entry.includes('- "📺 流媒体"'), "第二个 includeInEntry 组也应加入入口组");
  assert.ok(!entry.includes("🎮 游戏"), "includeInEntry=false 的组不得进入入口组");
  assert.ok(entry.indexOf('- "🌐 其他地区"') < entry.indexOf('- "🤖 AI 服务"'), "自定义组排在其他地区之后");
  assert.ok(entry.indexOf('- "🤖 AI 服务"') < entry.indexOf('- "📺 流媒体"'), "入口组内按数组顺序");
  assert.ok(entry.indexOf('- "📺 流媒体"') < entry.indexOf('- "DIRECT"'), "自定义组排在 DIRECT 之前");
});

test("自定义组校验：重名 / 保留名 / 内建重名 / 逗号 / 空 filter / 非法正则 / 非法 type / 非法 url / interval / tolerance", () => {
  const ok = projectWithGroups([{ name: "🤖 AI 服务", type: "select", filter: "(?i)(openai|claude)" }]);
  assert.deepEqual(validateProject(ok).errors, [], "合法自定义组不应有 error");
  assert.deepEqual(validateProject(ok).warnings, [], "合法自定义组不应有 warning");

  const errorsOf = (groups) => validateProject(projectWithGroups(groups)).errors;

  assert.ok(
    errorsOf([{ name: "AI", filter: "(?i)abc" }, { name: "AI", filter: "(?i)abc" }]).some((e) => e.includes("name 重复")),
    "自定义组重名必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "DIRECT", filter: "(?i)abc" }]).some((e) => e.includes("保留名")),
    "保留名 DIRECT 必须报 error"
  );
  assert.ok(
    errorsOf([{ name: ENTRY_GROUP_LABEL, filter: "(?i)abc" }]).some((e) => e.includes("与内建组重名")),
    "与入口组重名必须报 error"
  );
  assert.ok(
    errorsOf([{ name: REGIONS.HK.label, filter: "(?i)abc" }]).some((e) => e.includes("与内建组重名")),
    "与地区组重名必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "a,b", filter: "(?i)abc" }]).some((e) => e.includes("逗号")),
    "组名含逗号必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "a\nb", filter: "(?i)abc" }]).some((e) => e.includes("换行")),
    "组名含换行必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", filter: "" }]).some((e) => e.includes("filter 不能为空")),
    "空 filter 必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", filter: "(?i)(" }]).some((e) => e.includes("filter 正则非法")),
    "非法 filter 正则必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", filter: "(?i)(openai)", excludeFilter: "(?i)(" }]).some((e) => e.includes("excludeFilter 正则非法")),
    "非法 excludeFilter 必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", type: "random-invalid", filter: "(?i)(openai)" }]).some((e) => e.includes("type 只能是")),
    "非法 type 必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", filter: "(?i)(openai)", url: "ftp://example.com/204" }]).some((e) => e.includes("url 必须是")),
    "非法 url 必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", filter: "(?i)(openai)", interval: 0 }]).some((e) => e.includes("interval 必须大于 0")),
    "非正 interval 必须报 error"
  );
  assert.ok(
    errorsOf([{ name: "AI", filter: "(?i)(openai)", tolerance: -1 }]).some((e) => e.includes("tolerance 不能为负")),
    "负 tolerance 必须报 error"
  );

  // includeInEntry 非布尔：normalize 后按 false 处理，用未规范化输入才能看到 warning
  const lenient = validateProject({
    ...defaultProject(),
    customGroups: [{ name: "AI", filter: "ai", includeInEntry: "yes" }]
  });
  assert.ok(lenient.warnings.some((w) => w.includes("filter 正则过短")), "filter < 8 字符应给 warning");
  assert.ok(lenient.warnings.some((w) => w.includes("includeInEntry")), "非布尔 includeInEntry 应给 warning");
  assert.deepEqual(lenient.errors, [], "短 filter / 非布尔 includeInEntry 不阻止生成");
});

test("mapImportedRules extraTargets：自定义组目标可保留，不传时仍兜底", () => {
  const parsed = {
    rules: [
      "DOMAIN-SUFFIX,openai.com,🤖 AI 服务",
      "DOMAIN-SUFFIX,netflix.com,📺 流媒体",
      "DOMAIN-SUFFIX,cn.com,🎯 全球直连"
    ],
    ruleProviders: [],
    warnings: []
  };

  const without = mapImportedRules(parsed);
  assert.equal(ruleTarget(without.rules[0]), ENTRY_GROUP_LABEL, "不传 extraTargets 时自定义组目标兜底入口组");
  assert.ok(without.warnings.some((w) => w.includes("兜底")), "兜底映射应给 warning");

  const withExtra = mapImportedRules(parsed, undefined, { extraTargets: ["🤖 AI 服务"] });
  assert.equal(ruleTarget(withExtra.rules[0]), "🤖 AI 服务", "extraTargets 内的目标必须原样保留");
  assert.equal(ruleTarget(withExtra.rules[1]), ENTRY_GROUP_LABEL, "未列入 extraTargets 的目标仍兜底");
  assert.equal(ruleTarget(withExtra.rules[2]), "DIRECT", "别名映射不受 extraTargets 影响");

  const mapped = mapImportedRules(
    { rules: ["DOMAIN-SUFFIX,openai.com,🧩 旧组"], ruleProviders: [], warnings: [] },
    { "🧩 旧组": "🤖 AI 服务" },
    { extraTargets: ["🤖 AI 服务"] }
  );
  assert.equal(ruleTarget(mapped.rules[0]), "🤖 AI 服务", "显式映射到自定义组必须生效");

  const mappedFallback = mapImportedRules(
    { rules: ["DOMAIN-SUFFIX,openai.com,🧩 旧组"], ruleProviders: [], warnings: [] },
    { "🧩 旧组": "🤖 AI 服务" }
  );
  assert.equal(ruleTarget(mappedFallback.rules[0]), ENTRY_GROUP_LABEL, "映射值非法时改走别名兜底");
});

test("normalizeProject：旧 B 模式迁移为 rules.items，导入规则目标保留自定义组", () => {
  const parsed = parseImportedRules("rules:\n  - DOMAIN-SUFFIX,openai.com,🤖 AI 服务\n");
  const project = normalizeProject({
    ...defaultProject(),
    rules: { preset: "B", extra: [] },
    customGroups: [{ name: "🤖 AI 服务", type: "select", filter: "(?i)(openai|claude)" }],
    importedRules: parsed
  });
  assert.equal(project.rules.items[0].raw, "DOMAIN-SUFFIX,openai.com,🤖 AI 服务");
  assert.equal(project.rules.items[0].source, "imported", "导入规则 source 应为 imported");
  assert.equal(ruleTarget(project.rules.items[0].raw), "🤖 AI 服务", "迁移后目标应保留自定义组");
  const merge = buildMerge(project, { now: FIXED_NOW });
  assert.ok(
    ruleLines(merge).includes("DOMAIN-SUFFIX,openai.com,🤖 AI 服务"),
    "Merge 规则应直接指向自定义组"
  );

  const noGroups = normalizeProject({
    ...defaultProject(),
    rules: { preset: "B", extra: [] },
    importedRules: parseImportedRules("rules:\n  - DOMAIN-SUFFIX,openai.com,🤖 AI 服务\n")
  });
  assert.equal(ruleTarget(noGroups.rules.items[0].raw), ENTRY_GROUP_LABEL, "没有自定义组时仍兜底入口组");
});

test("完整配置与 meta：自定义组同时进入完整配置与 meta.groups", () => {
  const project = projectWithGroups([
    { name: "🤖 AI 服务", type: "url-test", filter: "(?i)(openai|claude)", interval: 120, tolerance: 60 }
  ]);
  const full = buildFullConfig(project, { now: FIXED_NOW });
  const groups = groupNames(full);
  assert.equal(groups.length, 11, "完整配置应为 10 个内建组 + 1 个自定义组");
  assert.equal(groups[9], "🤖 AI 服务", "自定义组应位于其他地区与信息组之间");
  const section = groupSection(full, "🤖 AI 服务");
  assert.ok(section.includes("type: url-test"), "完整配置应保留 url-test 类型");
  assert.ok(section.includes("interval: 120"), "完整配置应保留 interval");
  assert.ok(section.includes("tolerance: 60"), "完整配置应保留 tolerance");

  const artifacts = buildArtifacts(project, { now: FIXED_NOW });
  assert.equal(artifacts.meta.groups.length, 11, "meta.groups 应为 11");
  assert.equal(artifacts.meta.groups[9], "🤖 AI 服务", "meta.groups 应含自定义组");
});

// ---------- 2. 地区子集 ----------

test("regions 子集：只生成勾选的地区组，其他地区排除并集含信息词", () => {
  const raw = sampleRaw();
  raw.regions = ["HK", "JP"];
  const project = normalizeProject(raw);
  assert.deepEqual(project.regions, ["HK", "JP"], "normalizeProject 应按 REGION_ORDER 整理子集");

  const merge = buildMerge(project, { now: FIXED_NOW });
  const groups = groupNames(merge);
  assert.deepEqual(
    groups,
    [ENTRY_GROUP_LABEL, REGIONS.HK.label, REGIONS.JP.label, OTHER_GROUP_LABEL, "🤖 AI 服务", INFO_GROUP_LABEL],
    `子集应生成 2 个地区组 + 其他 + 自定义组 + 信息组，实际: ${JSON.stringify(groups)}`
  );
  assert.equal(countOccurrences(merge, "include-all-providers: true"), 5, "2 地区组 + 其他地区组 + 自定义组 + 信息组 = 5");

  const entry = groupSection(merge, ENTRY_GROUP_LABEL);
  assert.ok(entry.includes(`- "${REGIONS.HK.label}"`), "入口组应含香港");
  assert.ok(entry.includes(`- "${REGIONS.JP.label}"`), "入口组应含日本");
  assert.ok(entry.includes(`- "${OTHER_GROUP_LABEL}"`), "入口组应含其他地区");
  assert.ok(entry.includes('- "DIRECT"'), "入口组必须含 DIRECT");
  assert.ok(!entry.includes(INFO_GROUP_LABEL), "入口组不得含信息组");
  for (const code of ["TW", "SG", "US", "DE", "KR"]) {
    assert.ok(!entry.includes(REGIONS[code].label), `入口组不应含未勾选地区 ${code}`);
  }

  const other = groupSection(merge, OTHER_GROUP_LABEL);
  assert.ok(other.length > 0, "必须生成其他地区组");
  assert.ok(other.includes("include-all-providers: true"), "其他地区组应含 include-all-providers");
  assert.ok(other.includes("empty-fallback: DIRECT"), "其他地区组应含 empty-fallback: DIRECT");
  const filterMatch = other.match(/exclude-filter: "(.*)"\s*$/m);
  assert.ok(filterMatch, "其他地区组必须有 exclude-filter");
  const filter = filterMatch[1];
  assert.ok(filter.startsWith("(?i)("), `exclude-filter 应以 (?i)( 开头，实际: ${filter}`);
  assert.ok(filter.endsWith(")"), `exclude-filter 应以 ) 结尾，实际: ${filter}`);
  assert.ok(filter.includes("香港"), `exclude-filter 应含香港，实际: ${filter}`);
  assert.ok(filter.includes("日本"), `exclude-filter 应含日本，实际: ${filter}`);
  assert.ok(filter.includes("剩余") && filter.includes("到期"), "infoGroup 开启时其他地区并集应含信息词");
  const notSelected = { TW: "台湾", SG: "新加坡", US: "美国", DE: "德国", KR: "韩国" };
  for (const [code, word] of Object.entries(notSelected)) {
    assert.ok(!filter.includes(word), `exclude-filter 不应含未勾选地区 ${code}，实际: ${filter}`);
  }
});

// ---------- 3. provider 顺序 ----------

test("provider 顺序：按 providers 数组顺序输出（面板顺序由 id 序号决定）", () => {
  const raw = sampleRaw();
  raw.providers = [
    { id: "02_second", name: "Second", url: "https://sub.example.com/b", interval: 3600, prefix: "[B] " },
    { id: "01_first", name: "First", url: "https://sub.example.com/a", interval: 3600, prefix: "[A] " },
    { id: "03_third", name: "Third", url: "https://sub.example.com/c", interval: 3600, prefix: "[C] " },
  ];
  raw.customNodes = [];

  const merge = buildMerge(normalizeProject(raw), { now: FIXED_NOW });
  const section = topSection(merge, "proxy-providers");
  const ids = [...section.matchAll(/^ {2}([A-Za-z0-9_]+):$/gm)].map((match) => match[1]);
  assert.deepEqual(ids, ["02_second", "01_first", "03_third"], "proxy-providers 必须按 providers 数组顺序输出");
  assert.ok(section.indexOf("02_second") < section.indexOf("01_first"), "02_second 应排在 01_first 之前（按数组顺序）");
  assert.ok(section.indexOf("01_first") < section.indexOf("03_third"));
  assert.equal(
    countOccurrences(section, '      Accept:\n        - "*/*"'),
    3,
    "每个 http proxy-provider 都应默认输出 Accept: [\"*/*\"] 以兼容 FlClash 与 Cloudflare WAF"
  );
});

// ---------- 3.1 机场信息组语义 ----------

test("infoGroup 语义：开启时不排除信息节点，关闭时 provider 恢复默认排除且无信息组", () => {
  const onMerge = build(sampleProject()).merge;
  const providersOn = topSection(onMerge, "proxy-providers");
  assert.equal(
    countOccurrences(providersOn, "exclude-filter"),
    0,
    "infoGroup 开启且用户未填排除正则时，provider 不应输出 exclude-filter（否则信息组会空）"
  );
  assert.ok(onMerge.includes(INFO_GROUP_LABEL), "infoGroup 开启应生成信息组");

  // 用户自己填了排除正则：infoGroup 开启时照旧输出用户值
  const rawCustom = sampleRaw();
  rawCustom.providers[0].excludeFilter = "(?i)(test-only)";
  const providersCustom = topSection(build(normalizeProject(rawCustom)).merge, "proxy-providers");
  assert.equal(countOccurrences(providersCustom, "exclude-filter"), 1, "只有填写排除正则的 provider 才输出排除行");
  assert.ok(providersCustom.includes('exclude-filter: "(?i)(test-only)"'), "应输出用户填写的排除正则");

  // infoGroup 关闭：回到旧行为
  const rawOff = sampleRaw();
  rawOff.infoGroup = false;
  const offMerge = build(normalizeProject(rawOff)).merge;
  const groupsOff = groupNames(offMerge);
  assert.equal(groupsOff.length, 10, `infoGroup=false 时示例工程应有 10 个组（含自定义组），实际 ${groupsOff.length}`);
  assert.ok(!offMerge.includes(INFO_GROUP_LABEL), "infoGroup=false 不应生成信息组");

  const providersOff = topSection(offMerge, "proxy-providers");
  assert.equal(
    countOccurrences(providersOff, "exclude-filter"),
    4,
    "infoGroup=false 时 4 个 provider 都应输出默认 exclude-filter"
  );
  assert.ok(
    providersOff.includes('exclude-filter: "' + DEFAULT_EXCLUDE_FILTER + '"'),
    "infoGroup=false 时 provider 应使用默认信息词表"
  );

  const hkOff = groupSection(offMerge, REGIONS.HK.label);
  assert.ok(!hkOff.includes("exclude-filter"), "infoGroup=false 时地区组不应有 exclude-filter");
  const otherOff = groupSection(offMerge, OTHER_GROUP_LABEL);
  assert.ok(otherOff.includes("exclude-filter"), "其他地区组始终要有 exclude-filter");
  assert.ok(!otherOff.includes("剩余") && !otherOff.includes("到期"), "infoGroup=false 时其他地区不排除信息词");
});

// ---------- 3.2 自定义节点多协议 ----------

function projectWithNodes(nodes) {
  return normalizeProject({ providers: [], regions: ["HK"], customNodes: nodes });
}

test("校验：自定义节点按协议校验必填字段，未知协议只 warning", () => {
  const ssMissing = validateProject(projectWithNodes([
    { name: "ss-1", type: "ss", server: "s.example.com", port: 8388 }
  ]));
  assert.ok(
    ssMissing.errors.some((e) => e.includes("ss 缺少字段") && e.includes("cipher") && e.includes("password")),
    "ss 缺 cipher/password 必须报 error，实际: " + JSON.stringify(ssMissing.errors)
  );

  const vmessMissing = validateProject(projectWithNodes([
    { name: "vmess-1", type: "vmess", server: "v.example.com", port: 443, alterId: 0, cipher: "auto" }
  ]));
  assert.ok(
    vmessMissing.errors.some((e) => e.includes("vmess 缺少字段") && e.includes("uuid")),
    "vmess 缺 uuid 必须报 error，实际: " + JSON.stringify(vmessMissing.errors)
  );

  const tuicMissing = validateProject(projectWithNodes([
    { name: "tuic-1", type: "tuic", server: "t.example.com", port: 443, uuid: "11111111-1111-1111-1111-111111111111" }
  ]));
  assert.ok(
    tuicMissing.errors.some((e) => e.includes("tuic 缺少字段") && e.includes("password")),
    "tuic 缺 password 必须报 error，实际: " + JSON.stringify(tuicMissing.errors)
  );

  const commonMissing = validateProject(projectWithNodes([
    { name: "trojan-1", type: "trojan", port: 443, password: "pw" }
  ]));
  assert.ok(
    commonMissing.errors.some((e) => e.includes("缺少字段") && e.includes("server")),
    "所有协议都仍要求 server，实际: " + JSON.stringify(commonMissing.errors)
  );

  const unknown = validateProject(projectWithNodes([
    { name: "wg-1", type: "wireguard", server: "w.example.com", port: 51820, privateKey: "k" }
  ]));
  assert.deepEqual(unknown.errors, [], "未知协议不应阻塞生成");
  assert.ok(
    unknown.warnings.some((w) => w.includes("未内置校验")),
    "未知协议应给出 warning，实际: " + JSON.stringify(unknown.warnings)
  );

  const valid = projectWithNodes([
    { name: "vmess-ok", type: "vmess", server: "v.example.com", port: 443, uuid: "11111111-1111-1111-1111-111111111111" },
    { name: "ss-ok", type: "ss", server: "s.example.com", port: 8388, cipher: "aes-128-gcm", password: "pw" }
  ]);
  assert.deepEqual(validateProject(valid).errors, [], "合法 vmess + ss 工程不应有 error");
});

test("多协议渲染：vmess(ws) 输出 ws-opts 块，ss 输出 cipher/password/udp", () => {
  const project = projectWithNodes([
    {
      name: "[自定] 日本-vmess",
      type: "vmess",
      server: "v.example.com",
      port: 443,
      uuid: "11111111-1111-1111-1111-111111111111",
      alterId: 0,
      cipher: "auto",
      tls: true,
      servername: "v.example.com",
      network: "ws",
      "ws-opts": { path: "/ws" },
      udp: true
    },
    {
      name: "[自定] 美国-ss",
      type: "ss",
      server: "s.example.com",
      port: 8388,
      cipher: "aes-128-gcm",
      password: "pw",
      udp: false
    }
  ]);
  assert.deepEqual(validateProject(project).errors, []);

  const merge = buildMerge(project, { now: FIXED_NOW });
  const section = topSection(merge, "proxy-providers");
  assert.ok(section.includes("type: vmess"), "应输出 vmess 节点");
  assert.ok(section.includes("ws-opts:"), "network=ws 时应输出嵌套 ws-opts");
  assert.ok(section.includes('          path: "/ws"'), "ws-opts.path 应为块状 YAML");
  assert.ok(section.includes("type: ss"), "应输出 ss 节点");
  assert.ok(section.includes("cipher: aes-128-gcm"), "ss 应输出 cipher");
  assert.ok(section.includes("password: pw"), "ss 应输出 password");
  assert.ok(section.includes("udp: false"), "udp 为 false 时也要输出");
});

// ---------- 4. 校验 ----------

test("校验：重复 prefix / 非法 region / 空 url / 非法 interval 都报 error", () => {
  const clean = normalizeProject(sampleRaw());
  assert.deepEqual(validateProject(clean).errors, [], "示例工程不应有 error");

  const duplicatePrefix = clone(clean);
  duplicatePrefix.providers[1].prefix = duplicatePrefix.providers[0].prefix;
  assert.ok(validateProject(duplicatePrefix).errors.length > 0, "重复 prefix 必须报 error");

  const badRegion = clone(clean);
  badRegion.regions = ["HK", "XX"];
  assert.ok(validateProject(badRegion).errors.length > 0, "未知地区代码必须报 error");

  const emptyUrl = clone(clean);
  emptyUrl.providers[0].url = "";
  assert.ok(validateProject(emptyUrl).errors.length > 0, "空 url 必须报 error");

  const badInterval = clone(clean);
  badInterval.providers[0].interval = 0;
  assert.ok(validateProject(badInterval).errors.length > 0, "interval <= 0 必须报 error");

  const report = validateProject(clean);
  assert.ok(Array.isArray(report.warnings), "validateProject 必须返回 warnings 数组");
});

test("compileFilter：(?i)(…) 转成可用 RegExp，非法正则抛错", () => {
  const hk = compileFilter("(?i)(香港|Hong ?Kong)");
  assert.ok(hk instanceof RegExp, "compileFilter 应返回 RegExp");
  assert.equal(hk.test("香港 01"), true);
  assert.equal(hk.test("Hong Kong"), true);
  assert.equal(hk.test("东京"), false);
  assert.throws(() => compileFilter("(?i)("), "非法正则必须抛错");
});

// ---------- 5. 导入规则解析与映射 ----------

test("导入解析：整订阅 YAML 提取 rules / targets / rule-providers", () => {
  const parsed = parseImportedRules(FIXTURE_TEXT);
  assert.ok(Array.isArray(parsed.rules), "parsed.rules 必须是数组");
  assert.ok(parsed.rules.length >= 7, `解析出的规则条数应 >= 7，实际 ${parsed.rules.length}`);
  assert.ok(Array.isArray(parsed.warnings), "parsed.warnings 必须是数组");

  assert.equal(parsed.ruleProviders.length, 2, `rule-providers 应解析出 2 个，实际 ${parsed.ruleProviders.length}`);
  assert.deepEqual(
    parsed.ruleProviders.map((item) => item.name).sort(),
    ["reject", "telegram"],
    "rule-providers 名称应为 reject / telegram"
  );
  for (const provider of parsed.ruleProviders) {
    assert.ok(Array.isArray(provider.lines) && provider.lines.length > 0, `provider ${provider.name} 应保留原始行`);
  }

  assert.ok(parsed.targets.includes("🛑 广告拦截"), `targets 应含广告组，实际: ${JSON.stringify(parsed.targets)}`);
  assert.ok(parsed.targets.includes("🎯 全球直连"), "targets 应含直连组");
  assert.ok(parsed.targets.includes("📲 电报消息"), "targets 应含电报组");
  assert.ok(parsed.rules.some((rule) => rule.startsWith("RULE-SET,")), "解析结果应含 RULE-SET 规则");
  assert.ok(
    parsed.rules.every((rule) => typeof rule === "string" && rule.length > 0 && !rule.startsWith("- ")),
    "规则应为去引号/去列表前缀的字符串"
  );
});

test("导入映射：目标只剩 3 个合法值、imp_ 前缀生效、无悬空 RULE-SET", () => {
  const parsed = parseImportedRules(FIXTURE_TEXT);
  const mapped = mapImportedRules(parsed);

  assert.ok(Array.isArray(mapped.rules) && mapped.rules.length > 0, "mapped.rules 必须非空");
  assert.equal(typeof mapped.ruleProviders, "string", "mapped.ruleProviders 必须是 YAML 文本片段");
  assert.ok(Array.isArray(mapped.warnings), "mapped.warnings 必须是数组");

  for (const rule of mapped.rules) {
    const target = ruleTarget(rule);
    assert.ok(
      ALLOWED_TARGETS.has(target),
      `规则目标必须属于 {🚀 节点选择, DIRECT, REJECT}，实际 "${target}"（规则: ${rule}）`
    );
  }

  const providerNames = new Set(
    [...mapped.ruleProviders.matchAll(/^\s*(imp_[A-Za-z0-9_-]+):\s*$/gm)].map((match) => match[1])
  );
  assert.equal(providerNames.size, 2, `应产出 2 个 imp_ 规则集，实际: ${[...providerNames].join(", ")}`);
  assert.ok(providerNames.has("imp_reject"), "规则集应重命名为 imp_reject");
  assert.ok(providerNames.has("imp_telegram"), "规则集应重命名为 imp_telegram");
  assert.ok(/imp_reject\.ya?ml/.test(mapped.ruleProviders), "path 应改为 ./ruleset/imp_reject.<ext>");
  assert.ok(/imp_telegram\.ya?ml/.test(mapped.ruleProviders), "path 应改为 ./ruleset/imp_telegram.<ext>");

  assert.ok(
    mapped.rules.some((rule) => rule.startsWith("RULE-SET,imp_reject,")),
    "RULE-SET 引用应改写为 imp_reject"
  );
  assert.ok(
    mapped.rules.some((rule) => rule.startsWith("RULE-SET,imp_telegram,")),
    "RULE-SET 引用应改写为 imp_telegram"
  );

  const dangling = mapped.rules.filter((rule) => {
    const match = /^RULE-SET,([^,]+),/.exec(rule);
    return Boolean(match) && !providerNames.has(match[1]);
  });
  assert.deepEqual(dangling, [], "不允许出现悬空 RULE-SET（引用了未导出的规则集）");

  const rejectRule = mapped.rules.find((rule) => rule.startsWith("RULE-SET,imp_reject,"));
  assert.equal(ruleTarget(rejectRule), "REJECT", "广告拦截组应映射到 REJECT");
  const directRule = mapped.rules.find((rule) => rule.startsWith("DOMAIN-SUFFIX,cn,"));
  assert.equal(ruleTarget(directRule), "DIRECT", "全球直连组应映射到 DIRECT");
});

test("导入智能分组匹配：8层优先级、括号附注隔离、复合分段、二级归并、CN2防误判与规则内容推断", () => {
  const defaultTargets = [
    ENTRY_GROUP_LABEL,
    REGIONS.HK.label,
    REGIONS.JP.label,
    REGIONS.US.label,
    OTHER_GROUP_LABEL,
    "AI（美、日、新优选）",
    "流媒体",
    "微软/苹果",
    "专线",
    INFO_GROUP_LABEL,
    "DIRECT",
    "REJECT",
    "REJECT-DROP"
  ];

  // 1) 精确同名（含内置策略大小写归一化，及自定义组精确匹配）
  assert.deepEqual(
    [
      suggestImportedTarget("DIRECT", defaultTargets),
      suggestImportedTarget("reject", defaultTargets),
      suggestImportedTarget("AI（美、日、新优选）", defaultTargets)
    ].map((x) => [x.target, x.reason]),
    [
      ["DIRECT", "exact"],
      ["REJECT", "exact"],
      ["AI（美、日、新优选）", "exact"]
    ]
  );

  // 2) 去图标 / 繁简 / 去后缀同名，以及「主入口组」和永不误入「机场信息」
  assert.equal(suggestImportedTarget("🤖 AI 服務節點", defaultTargets).target, "AI（美、日、新优选）");
  assert.equal(suggestImportedTarget("🤖 AI 服務節點", defaultTargets).reason, "normalized");
  assert.equal(suggestImportedTarget("🔰 节点选择", defaultTargets).target, ENTRY_GROUP_LABEL);
  assert.equal(suggestImportedTarget("节点流量剩余", defaultTargets).target, ENTRY_GROUP_LABEL, "非精确同名不能自动映射到机场信息组");

  // 3) 括号附注隔离：AI（美、日、新优选）匹配 OpenAI/Claude/Gemini，不截胡美日地区节点
  for (const aiName of ["💬 OpenAI", "Claude", "Gemini"]) {
    const res = suggestImportedTarget(aiName, defaultTargets);
    assert.equal(res.target, "AI（美、日、新优选）", `${aiName} 应匹配 AI 自定义组`);
    assert.equal(res.reason, "custom");
  }
  assert.equal(suggestImportedTarget("🇺🇸 美国节点", defaultTargets).target, REGIONS.US.label);
  assert.equal(suggestImportedTarget("🇺🇸 美国(Native)", defaultTargets).target, REGIONS.US.label);
  assert.equal(suggestImportedTarget("🇯🇵 日本节点", defaultTargets).target, REGIONS.JP.label);

  // 4) 复合组名分段：微软/苹果 同时命中苹果与微软相关组
  assert.equal(suggestImportedTarget("🍎 苹果服务", defaultTargets).target, "微软/苹果");
  assert.equal(suggestImportedTarget("🍎 苹果服务", defaultTargets).reason, "normalized");
  assert.equal(suggestImportedTarget("🍎 Apple", defaultTargets).target, "微软/苹果");
  assert.equal(suggestImportedTarget("Ⓜ️ 微软云盘", defaultTargets).target, "微软/苹果");
  assert.equal(suggestImportedTarget("Ⓜ️ 微软Bing", defaultTargets).target, "微软/苹果");

  // 5) 二级语义优先级：同时有 📺 YouTube 与 🎬 流媒体 时，油管优先进 YouTube，奈飞归并流媒体
  const hierarchyTargets = [...defaultTargets, "📺 YouTube"];
  assert.equal(suggestImportedTarget("📹 油管视频", hierarchyTargets).target, "📺 YouTube");
  assert.equal(suggestImportedTarget("🎥 奈飞视频", hierarchyTargets).target, "流媒体");

  // 6) 地区匹配：中国香港不误判直连；未启用单地区进其他地区；多地区不盲选单国
  assert.equal(suggestImportedTarget("🇨🇳 中国香港", defaultTargets).target, REGIONS.HK.label);
  const ukRes = suggestImportedTarget("🇬🇧 英国节点", defaultTargets);
  assert.equal(ukRes.target, OTHER_GROUP_LABEL);
  assert.equal(ukRes.reason, "region");
  const multiReg = suggestImportedTarget("🇭🇰 香港/台湾节点", defaultTargets);
  assert.notEqual(multiReg.target, REGIONS.HK.label);
  assert.equal(multiReg.reason, "fallback");

  // 7) CN2 GIA 防误判：无专线组时不误判 DIRECT；有专线组时精确命中专线
  const withoutDedicated = defaultTargets.filter((t) => t !== "专线");
  assert.equal(suggestImportedTarget("CN2 GIA", withoutDedicated).target, ENTRY_GROUP_LABEL);
  assert.equal(suggestImportedTarget("CN2 GIA", defaultTargets).target, "专线");

  // 8) 拦截 / 直连 / 国内媒体 / 主代理意图
  assert.equal(suggestImportedTarget("🍃 应用净化", defaultTargets).target, "REJECT");
  assert.equal(suggestImportedTarget("BanAD", defaultTargets).target, "REJECT");
  assert.equal(suggestImportedTarget("静默丢弃 REJECT-DROP", defaultTargets).target, "REJECT-DROP");
  assert.equal(suggestImportedTarget("🍎 苹果直连", defaultTargets).target, "DIRECT");
  assert.equal(suggestImportedTarget("📺 哔哩哔哩", defaultTargets).target, "DIRECT");
  assert.equal(suggestImportedTarget("📺 哔哩哔哩", [...defaultTargets, "B站"]).target, "B站");

  const entryRes = suggestImportedTarget("🔰 节点选择", defaultTargets);
  assert.equal(entryRes.target, ENTRY_GROUP_LABEL);
  for (const name of ["🐟 漏网之鱼", "PROXY"]) {
    const res = suggestImportedTarget(name, defaultTargets);
    assert.equal(res.target, ENTRY_GROUP_LABEL, `${name} 应映射主入口组`);
    assert.equal(res.reason, "builtin", `${name} 应为 builtin 匹配`);
  }

  // 9) 自定义未知词包含匹配（停用词不误触）
  const unknownTargets = [...defaultTargets, "工作室NAS"];
  const nasNormalized = suggestImportedTarget("🔐 工作室NAS 节点", unknownTargets);
  assert.equal(nasNormalized.target, "工作室NAS");
  assert.equal(nasNormalized.reason, "normalized");
  const nasContain = suggestImportedTarget("🔐 工作室NAS 备份仓库", unknownTargets);
  assert.equal(nasContain.target, "工作室NAS");
  assert.equal(nasContain.reason, "custom");

  // 10) 规则内容推断 + parseImportedRules.targetCounts + suggestImportedTargetMap + mapImportedRules
  const sampleYaml = [
    "rules:",
    "  - DOMAIN-SUFFIX,openai.com,MyHiddenAI",
    "  - DOMAIN-SUFFIX,claude.ai,MyHiddenAI",
    "  - DOMAIN-SUFFIX,doubleclick.net,MyBan",
    "  - DOMAIN-SUFFIX,unknown.example,MysteryGroup",
    "  - MATCH,PROXY"
  ].join("\n");
  const parsed = parseImportedRules(sampleYaml);
  assert.deepEqual(parsed.targetCounts, {
    MyHiddenAI: 2,
    MyBan: 1,
    MysteryGroup: 1,
    PROXY: 1
  });
  const sugMap = suggestImportedTargetMap(parsed, defaultTargets);
  assert.equal(sugMap.MyHiddenAI.target, "AI（美、日、新优选）");
  assert.equal(sugMap.MyHiddenAI.reason, "content");
  assert.equal(sugMap.MyBan.target, "REJECT");
  assert.equal(sugMap.MyBan.reason, "content");
  assert.equal(sugMap.MysteryGroup.reason, "fallback");

  const autoMapped = mapImportedRules(parsed, undefined, { extraTargets: defaultTargets });
  assert.equal(ruleTarget(autoMapped.rules[0]), "AI（美、日、新优选）");
  assert.equal(ruleTarget(autoMapped.rules[2]), "REJECT");
  assert.equal(ruleTarget(autoMapped.rules[3]), ENTRY_GROUP_LABEL);
  assert.ok(autoMapped.warnings.some((w) => w.includes("MysteryGroup") && w.includes("兜底")));
  assert.ok(!autoMapped.warnings.some((w) => w.includes("MyHiddenAI")), "智能推断出的目标不应报兜底告警");
});

test("批量规则集解析 parseBatchRuleProviders：DustinWin INI / ACL4SSR / YAML / URL 列表与 0 错误入库校验", () => {
  // 1) 完整模拟 DustinWin_Full.ini（20 条 ruleset + []FINAL + custom_proxy_group + enable_rule_generator）
  const dustinIni = [
    "[custom]",
    ";DustinWin 全分组规则",
    "ruleset=🎯 全球直连,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/private.list,86400",
    "ruleset=🛑 广告域名,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/ads.list,86400",
    "ruleset=📋 Trackerslist,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/trackerslist.list,86400",
    "ruleset=🪟 微软服务,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/microsoft-cn.list,86400",
    "ruleset=🍎 苹果服务,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/apple-cn.list,86400",
    "ruleset=🇬 谷歌服务,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/google-cn.list,86400",
    "ruleset=🎮 游戏服务,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/games-cn.list,86400",
    "ruleset=🕹️ 游戏平台,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/games.list,86400",
    "ruleset=🎥 奈飞视频,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/netflix.list,86400",
    "ruleset=📹 油管视频,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/youtube.list,86400",
    "ruleset=🌍 国外媒体,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/media.list,86400",
    "ruleset=🤖 AI 平台,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/ai.list,86400",
    "ruleset=📈 网络测试,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/networktest.list,86400",
    "ruleset=🌎 国外域名,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/proxy.list,86400",
    "ruleset=🇨🇳 国内域名,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/cn.list,86400",
    "ruleset=🎯 全球直连,clash-ipcidr:https://github.com/DustinWin/geoip/releases/download/ips/privateip.list,86400",
    "ruleset=🀄️ 国内 IP,clash-ipcidr:https://github.com/DustinWin/geoip/releases/download/ips/cnip.list,86400",
    "ruleset=📲 电报消息,clash-ipcidr:https://github.com/DustinWin/geoip/releases/download/ips/telegramip.list,86400",
    "ruleset=🎥 奈飞视频,clash-ipcidr:https://github.com/DustinWin/geoip/releases/download/ips/netflixip.list,86400",
    "ruleset=🌍 国外媒体,clash-ipcidr:https://github.com/DustinWin/geoip/releases/download/ips/mediaip.list,86400",
    "ruleset=🐟 漏网之鱼,[]FINAL",
    "custom_proxy_group=🚀 节点选择`select`[]♻️ 自动选择",
    "enable_rule_generator=true",
    "overwrite_original_rules=true"
  ].join("\n");

  const dw = parseBatchRuleProviders(dustinIni);
  assert.equal(dw.detectedFormat, "subconverter");
  assert.equal(dw.providers.length, 20, "DustinWin_Full.ini 应解析出 20 个远程规则集");
  assert.ok(dw.ignoredCount >= 3, "应计入被忽略的 []FINAL 与非规则集指令行数");
  assert.ok(dw.warnings.some((w) => w.includes("[]FINAL")));

  const byUrlEnd = new Map(dw.providers.map((p) => [p.url.split("/").pop(), p]));
  assert.equal(byUrlEnd.get("private.list").name, "rs_private", "private 应重命名为 rs_private 避让内置");
  assert.equal(byUrlEnd.get("proxy.list").name, "rs_proxy", "proxy 应重命名为 rs_proxy 避让内置");
  assert.equal(byUrlEnd.get("microsoft-cn.list").name, "microsoft_cn", "连字符应清洗为下划线");
  assert.ok(
    dw.providers.every((p) => p.format === "text" && p.behavior === "classical"),
    "DustinWin domain-list-custom / geoip .list 应自动设为 format=text + behavior=classical"
  );
  assert.ok(
    dw.providers.every((p) => /^[A-Za-z0-9_]+$/.test(p.name) && !p.name.startsWith("imp_")),
    "全部名称必须合规且不以 imp_ 开头"
  );

  // 语义联动检查：Trackerslist 不误判 REJECT；国外域名归入主代理组；cn 归入 DIRECT
  assert.notEqual(suggestImportedTarget(byUrlEnd.get("trackerslist.list").rawTarget).target, "REJECT");
  assert.equal(suggestImportedTarget(byUrlEnd.get("proxy.list").rawTarget).target, ENTRY_GROUP_LABEL);
  assert.equal(suggestImportedTarget(byUrlEnd.get("cn.list").rawTarget).target, "DIRECT");
  assert.equal(suggestImportedTarget(byUrlEnd.get("ads.list").rawTarget).target, "REJECT");

  // 注入 defaultProject 并跑 validateProject -> 0 error / 0 warning
  const p = {
    ...defaultProject(),
    providers: [{ id: "01_test", name: "测试机场", url: "https://example.com/sub", interval: 3600, prefix: "[测试] " }],
    customRuleProviders: dw.providers.map((item) => ({
      name: item.name,
      behavior: item.behavior,
      format: item.format,
      url: item.url,
      interval: item.interval
    })),
    rules: {
      items: [
        ...dw.providers.map((item) => ({
          raw: `RULE-SET,${item.name},${suggestImportedTarget(item.rawTarget).target}`,
          source: "custom"
        })),
        ...defaultProject().rules.items
      ],
      ruleProviders: ""
    }
  };
  const checked = validateProject(p);
  assert.deepEqual(checked.errors, [], "导入 20 个 DustinWin 规则集与对应 RULE-SET 后应 0 error");
  assert.deepEqual(checked.warnings, [], "导入 20 个 DustinWin 规则集与对应 RULE-SET 后应 0 warning");

  // 2) ACL4SSR 无前缀 URL + []GEOIP 内置规则行
  const aclText = [
    "ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/LocalAreaNetwork.list",
    "ruleset=🎯 全球直连,[]GEOIP,LAN,no-resolve",
    "ruleset=🎯 全球直连,[]GEOIP,CN",
    "ruleset=🐟 漏网之鱼,[]FINAL"
  ].join("\n");
  const acl = parseBatchRuleProviders(aclText);
  assert.equal(acl.providers.length, 1);
  assert.equal(acl.providers[0].behavior, "classical");
  assert.equal(acl.providers[0].format, "text");
  assert.equal(acl.inlineRules.length, 2);
  assert.equal(acl.inlineRules[0].noResolve, true);
  assert.equal(acl.inlineRules[1].noResolve, false);

  // 3) YAML rule-providers（含多行块与单行流式，及非 http 跳过）
  const yamlText = [
    "rule-providers:",
    "  my_ai:",
    "    type: http",
    "    behavior: domain",
    "    format: mrs",
    '    url: "https://example.com/ai.mrs"',
    "    interval: 43200",
    "  inline_stream: { type: http, behavior: classical, format: yaml, url: https://example.com/stream.yaml, interval: 7200 }",
    "  local_file:",
    "    type: file",
    "    path: ./local.yaml"
  ].join("\n");
  const yamlRes = parseBatchRuleProviders(yamlText);
  assert.equal(yamlRes.detectedFormat, "yaml");
  assert.equal(yamlRes.providers.length, 2);
  assert.deepEqual(yamlRes.providers[0], {
    name: "my_ai",
    url: "https://example.com/ai.mrs",
    behavior: "domain",
    format: "mrs",
    interval: 43200,
    rawTarget: "",
    sourceType: "yaml",
    duplicateUrl: false,
    existingName: "",
    note: ""
  });
  assert.equal(yamlRes.providers[1].name, "inline_stream");
  assert.equal(yamlRes.providers[1].behavior, "classical");
  assert.equal(yamlRes.providers[1].format, "yaml");
  assert.equal(yamlRes.providers[1].interval, 7200);
  assert.ok(yamlRes.warnings.some((w) => w.includes("local_file")));

  // 4) 纯 URL / 名称,URL、.mrs / mihomo-ruleset/.list 推断、重复 URL 与名称去重、imp_ 避让
  const urlList = [
    "https://github.com/MetaCubeX/meta-rules-dat/raw/meta/geo/geosite/openai.mrs",
    "https://github.com/DustinWin/ruleset_geodata/releases/download/mihomo-ruleset/cnip.list",
    "imp_custom,https://example.com/custom.list",
    "my_ai,https://example.com/another.yaml",
    "dup_entry,https://example.com/ai.mrs"
  ].join("\n");
  const urlRes = parseBatchRuleProviders(urlList, {
    existingNames: ["my_ai"],
    existingUrls: { "https://example.com/ai.mrs": "my_ai" }
  });
  assert.equal(urlRes.detectedFormat, "url");
  assert.equal(urlRes.providers.length, 5);
  assert.equal(urlRes.providers[0].format, "mrs");
  assert.equal(urlRes.providers[0].behavior, "domain");
  assert.equal(urlRes.providers[1].format, "text");
  assert.equal(urlRes.providers[1].behavior, "ipcidr");
  assert.equal(urlRes.providers[2].name, "rs_custom", "imp_ 前缀应避让为 rs_");
  assert.equal(urlRes.providers[3].name, "my_ai_2", "与 existingNames 冲突应自动追加序号");
  assert.equal(urlRes.providers[4].duplicateUrl, true, "已有 URL 应标记 duplicateUrl");
  assert.equal(urlRes.providers[4].existingName, "my_ai");
});

test("导入规则复用工程已有规则集、RULE-SET 支持 no-resolve 与 Max 归类流媒体", () => {
  // 1) RULE-SET 允许携带 no-resolve，而 DOMAIN-SUFFIX 仍禁止
  const okProj = normalizeProject({
    ...defaultProject(),
    providers: [{ id: "01_test", name: "测试", url: "https://example.com/sub", interval: 3600, prefix: "[测试] " }],
    rules: {
      items: [
        { raw: "RULE-SET,private,DIRECT,no-resolve", source: "custom" },
        ...defaultProject().rules.items
      ],
      ruleProviders: ""
    }
  });
  assert.deepEqual(validateProject(okProj).errors, [], "RULE-SET 携带 no-resolve 应通过校验");

  const badProj = normalizeProject({
    ...defaultProject(),
    rules: {
      items: [
        { raw: "DOMAIN-SUFFIX,example.com,DIRECT,no-resolve", source: "custom" },
        ...defaultProject().rules.items
      ],
      ruleProviders: ""
    }
  });
  assert.ok(validateProject(badProj).errors.some((e) => e.includes("不支持 no-resolve")));

  // 2) mapImportedRules 匹配已有规则集 + 清洗改名（microsoft-cn -> microsoft_cn, private -> rs_private）
  const pureRulesYaml = [
    "rules:",
    "  - RULE-SET,private,私有网络",
    "  - RULE-SET,microsoft-cn,微软服务",
    "  - RULE-SET,cn,国内域名",
    "  - RULE-SET,privateip,私有网络,no-resolve",
    "  - RULE-SET,telegramip,电报消息,no-resolve",
    "  - RULE-SET,missing_set,Max",
    "  - MATCH,漏网之鱼"
  ].join("\n");
  const parsed = parseImportedRules(pureRulesYaml);
  const existing = ["rs_private", "microsoft_cn", "cn", "privateip", "telegramip"];

  const mappedDrop = mapImportedRules(parsed, undefined, {
    extraTargets: ["流媒体", "微软/苹果"],
    existingRuleProviders: existing
  });
  assert.deepEqual(mappedDrop.missingRuleProviders, ["missing_set"]);
  assert.equal(mappedDrop.rules.length, 5);
  assert.equal(mappedDrop.rules[0], "RULE-SET,rs_private,DIRECT");
  assert.equal(mappedDrop.rules[1], "RULE-SET,microsoft_cn,微软/苹果");
  assert.equal(mappedDrop.rules[2], "RULE-SET,cn,DIRECT");
  assert.equal(mappedDrop.rules[3], "RULE-SET,privateip,DIRECT,no-resolve");
  assert.ok(mappedDrop.rules[4].startsWith("RULE-SET,telegramip,") && mappedDrop.rules[4].endsWith(",no-resolve"));

  // 3) keepMissingRuleSets: true 时保留未定义规则集并正常映射目标（Max -> 流媒体）
  const mappedKeep = mapImportedRules(parsed, undefined, {
    extraTargets: ["流媒体", "微软/苹果"],
    existingRuleProviders: existing,
    keepMissingRuleSets: true
  });
  assert.equal(mappedKeep.rules.length, 6);
  assert.equal(mappedKeep.rules[5], "RULE-SET,missing_set,流媒体");
  assert.ok(mappedKeep.warnings.some((w) => w.includes("missing_set") && w.includes("已保留")));
  assert.equal(suggestImportedTarget("Max", [...Object.values(REGIONS).map((r) => r.label), "流媒体"]).target, "流媒体");
});

// ---------- 6. 确定性 ----------

test("确定性：固定 now 时两次生成完全一致", () => {
  const project = sampleProject();
  const first = buildArtifacts(project, { now: new Date("2026-11-05T00:00:00Z") });
  const second = buildArtifacts(project, { now: "2026-11-05T00:00:00.000Z" });
  assert.equal(first.merge, second.merge, "同一 now 两次 Merge 必须完全一致");
  assert.equal(first.script, second.script, "两次 Script 必须完全一致");

  assert.equal(first.merge, buildMerge(project, { now: FIXED_NOW }), "buildArtifacts.merge 应等于 buildMerge 输出");
  assert.equal(first.script, buildScript(project), "buildArtifacts.script 应等于 buildScript 输出");
  assert.ok(first.merge.includes(`生成时间: ${FIXED_NOW_ISO}`), "生成时间必须来自 options.now");
});

// ---------- 7. YAML 合法性 ----------

const PY_SCRIPT = [
  "import json, sys, yaml",
  "path = sys.argv[1]",
  "with open(path, 'r', encoding='utf-8') as fh:",
  "    text = fh.read()",
  "data = yaml.safe_load(text)",
  "if not isinstance(data, dict):",
  "    print(json.dumps({'ok': False, 'error': 'top-level is not a mapping'}))",
  "else:",
  "    print(json.dumps({'ok': True, 'data': data}, default=str))",
].join("\n");

async function tryYamlPackage(text) {
  let module;
  try {
    module = await import("yaml");
  } catch (error) {
    const code = String((error && error.code) || "");
    const message = String((error && error.message) || "");
    if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND" || /Cannot find (module|package)/i.test(message)) {
      return null;
    }
    throw error;
  }
  const api = typeof module.parse === "function" ? module : module.default || {};
  assert.equal(typeof api.parse, "function", "yaml 包缺少 parse()");
  return { data: api.parse(text) };
}

function tryPythonYaml(text) {
  const file = path.join(os.tmpdir(), `forge-merge-${process.pid}-${Date.now()}.yaml`);
  fs.writeFileSync(file, text, "utf8");
  try {
    for (const candidate of ["python", "python3"]) {
      let output;
      try {
        output = execFileSync(candidate, ["-c", PY_SCRIPT, file], {
          encoding: "utf8",
          env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (error) {
        if (error && error.code === "ENOENT") continue;
        // Windows 应用商店的 python.exe 只是占位符（退出码 9009），视为不可用而不是解析失败
        if (error && error.status === 9009) return null;
        const stderrText = String((error && error.stderr) || (error && error.message) || "");
        if (/No module named '?yaml'?|ModuleNotFoundError/i.test(stderrText)) return null;
        throw new Error("python PyYAML 解析失败:\n" + stderrText.split("\n").slice(0, 6).join("\n"));
      }
      const lines = String(output).trim().split("\n");
      const payload = JSON.parse(lines[lines.length - 1]);
      if (!payload.ok) throw new Error("PyYAML 解析失败: " + payload.error);
      return { data: payload.data };
    }
    return null;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

test("YAML 合法性：forge-merge.yaml 可被 YAML 解析且结构正确", async (t) => {
  const merge = buildMerge(sampleProject(), { now: FIXED_NOW });

  const checkStructure = (data) => {
    assert.equal(typeof data, "object", "YAML 顶层应为映射");
    assert.ok(data["proxy-groups"], "缺少 proxy-groups");
    assert.equal(data["proxy-groups"].length, 11, "proxy-groups 应为 11 个（含 1 个自定义组）");
    assert.equal(data["proxy-groups"][10].name, INFO_GROUP_LABEL, "最后一个组应为「📊 机场信息」");
    assert.equal(data["proxy-groups"][9].name, "🤖 AI 服务", "信息组前一个应为自定义组");
    assert.equal(data["proxy-groups"][9].type, "select", "自定义组默认 select");
    assert.ok(
      String(data["proxy-groups"][10].filter).includes("剩余"),
      "信息组 filter 应匹配剩余流量节点"
    );
    assert.ok(data["proxy-providers"], "缺少 proxy-providers");
    assert.equal(
      Object.keys(data["proxy-providers"]).length,
      5,
      "proxy-providers 应为 5 个（4 机场 + p_custom）"
    );
    assert.ok(data["rules"], "缺少 rules");
    assert.equal(data["rules"].length, ruleLines(merge).length, "YAML 解析出的 rules 条数应与文本一致");
    assert.ok(data["rule-providers"], "缺少 rule-providers");
    assert.equal(Object.keys(data["rule-providers"]).length, 4, "rule-providers 应为 4 个内置规则集");
    assert.deepEqual(data["proxies"], [], "proxies 必须为空数组");
    assert.equal(typeof data["proxy-groups"][0], "object");
  };

  const viaPackage = await tryYamlPackage(merge);
  if (viaPackage) {
    checkStructure(viaPackage.data);
    console.log("[test] YAML 校验使用: npm 包 yaml");
    return;
  }

  const viaPython = tryPythonYaml(merge);
  if (viaPython) {
    checkStructure(viaPython.data);
    console.log("[test] YAML 校验使用: python PyYAML");
    return;
  }

  console.log("[test] SKIP: 既没有 yaml 包，也没有可用的 python PyYAML");
  t.skip("SKIP: no yaml package and no python PyYAML");
});

test("YAML 合法性：完整配置（verge / mihomo+tun）可解析且结构正确", async (t) => {
  const verge = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "verge" });
  const mihomo = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "mihomo", tun: true });

  const checkVerge = (data) => {
    assert.equal(typeof data, "object", "verge 完整配置顶层应为映射");
    assert.equal(data["mixed-port"], 7890);
    assert.equal(data.mode, "rule");
    assert.ok(!("dns" in data), "verge 完整配置不应有 dns");
    assert.ok(!("tun" in data), "verge 完整配置不应有 tun");
    assert.ok(!("sniffer" in data), "verge 完整配置不应有 sniffer");
    assert.equal(data["proxy-groups"].length, 10, "verge 应有 10 个组");
    assert.deepEqual(data.proxies, [], "proxies 必须为空数组");
    assert.equal(data.rules.length, 7, "verge 应有 7 条规则");
    assert.equal(data.rules[data.rules.length - 1], MATCH_RULE, "最后一条应为 MATCH");
  };

  const checkMihomo = (data) => {
    assert.equal(data["mixed-port"], 7890);
    assert.equal(data.dns.enable, true, "DNS 应开启");
    assert.equal(data.dns.listen, "127.0.0.1:1053", "DNS 监听应为本机端口");
    assert.equal(data.dns["enhanced-mode"], "fake-ip");
    assert.equal(data.sniffer.enable, true, "sniffer 应开启");
    assert.equal(data.tun.enable, true, "TUN 应开启");
    assert.equal(data.tun.mtu, 1500, "TUN mtu 应为 1500");
    assert.equal(data.tun["strict-route"], false, "TUN strict-route 应为 false");
    assert.equal(data.tun.stack, "mixed");
    assert.equal(data["proxy-groups"].length, 10);
    assert.deepEqual(data.proxies, []);
  };

  const viaPackage = await tryYamlPackage(verge);
  if (viaPackage) {
    checkVerge(viaPackage.data);
    checkMihomo((await tryYamlPackage(mihomo)).data);
    console.log("[test] 完整配置 YAML 校验使用: npm 包 yaml");
    return;
  }

  const viaPython = tryPythonYaml(verge);
  if (viaPython) {
    checkVerge(viaPython.data);
    checkMihomo(tryPythonYaml(mihomo).data);
    console.log("[test] 完整配置 YAML 校验使用: python PyYAML");
    return;
  }

  console.log("[test] SKIP: 既没有 yaml 包，也没有可用的 python PyYAML");
  t.skip("SKIP: no yaml package and no python PyYAML");
});

test("YAML 合法性：多协议自定义节点（vmess ws + ss）可解析且字段正确", async (t) => {
  const project = projectWithNodes([
    {
      name: "[自定] 日本-vmess",
      type: "vmess",
      server: "v.example.com",
      port: 443,
      uuid: "11111111-1111-1111-1111-111111111111",
      alterId: 0,
      cipher: "auto",
      tls: true,
      servername: "v.example.com",
      network: "ws",
      "ws-opts": { path: "/ws" },
      udp: true
    },
    {
      name: "[自定] 美国-ss",
      type: "ss",
      server: "s.example.com",
      port: 8388,
      cipher: "aes-128-gcm",
      password: "pw",
      udp: false
    }
  ]);
  const merge = buildMerge(project, { now: FIXED_NOW });

  const checkPayload = (data) => {
    const custom = data["proxy-providers"] && data["proxy-providers"].p_custom;
    assert.ok(custom, "缺少 p_custom（inline provider）");
    assert.equal(custom.type, "inline");
    const payload = custom.payload;
    assert.equal(payload.length, 2, "payload 应有 2 个节点");
    assert.equal(payload[0].type, "vmess");
    assert.equal(payload[0]["ws-opts"].path, "/ws", "ws-opts.path 应被解析为嵌套映射");
    assert.equal(payload[0].udp, true);
    assert.equal(payload[1].type, "ss");
    assert.equal(payload[1].cipher, "aes-128-gcm");
    assert.equal(payload[1].password, "pw");
    assert.equal(payload[1].udp, false);
  };

  const viaPackage = await tryYamlPackage(merge);
  if (viaPackage) {
    checkPayload(viaPackage.data);
    console.log("[test] 多协议 YAML 校验使用: npm 包 yaml");
    return;
  }

  const viaPython = tryPythonYaml(merge);
  if (viaPython) {
    checkPayload(viaPython.data);
    console.log("[test] 多协议 YAML 校验使用: python PyYAML");
    return;
  }

  console.log("[test] SKIP: 既没有 yaml 包，也没有可用的 python PyYAML");
  t.skip("SKIP: no yaml package and no python PyYAML");
});

// ---------- 8. v0.11 规则模型（rules.items / ruleSource） ----------

function ruleItem(raw, source = "custom") {
  return { raw, source, modified: false };
}

function projectWithItems(items, extra = {}) {
  const project = defaultProject();
  project.rules = { items, ruleProviders: "" };
  project.ruleSource = { base: "fastly", custom: "" };
  return Object.assign(project, extra);
}

function defaultRuleItemsForTest() {
  return DEFAULT_RULE_ITEMS.map((item) => ({ raw: item.raw, source: item.source, modified: false }));
}

test("v0.11 默认规则链：DEFAULT_RULE_ITEMS 7 条、全部 default、MATCH 锁定最后", () => {
  assert.equal(DEFAULT_RULE_ITEMS.length, 7, "默认规则链应为 6 条内置 + MATCH");
  assert.deepEqual(
    DEFAULT_RULE_ITEMS.map((item) => item.source),
    ["default", "default", "default", "default", "default", "default", "default"]
  );
  assert.equal(DEFAULT_RULE_ITEMS[DEFAULT_RULE_ITEMS.length - 1].raw, MATCH_RULE);
  assert.deepEqual(DEFAULT_RULE_SOURCE, { base: "fastly", custom: "" });

  const project = normalizeProject(defaultProject());
  assert.equal(project.rules.items.length, 7);
  assert.equal(project.rules.ruleProviders, "");
  assert.equal(project.rules.items[6].raw, MATCH_RULE);
  assert.equal(project.rules.items[6].source, "default");
  const checked = validateProject(defaultProject());
  assert.deepEqual(checked.errors, [], "默认工程不应有 error");
});

test("v0.11 rules.items 为空数组回落默认链；字符串条目按 custom 归一化", () => {
  const empty = normalizeProject(projectWithItems([]));
  assert.equal(empty.rules.items.length, 7, "items: [] 应回落默认 7 条");

  const strings = normalizeProject(projectWithItems(["DOMAIN-SUFFIX,example.com,DIRECT"]));
  assert.equal(strings.rules.items.length, 1);
  assert.equal(strings.rules.items[0].source, "custom", "字符串条目默认 source=custom");
});

test("v0.11 collectRuleLines：丢弃所有 MATCH、把最后一条 MATCH 补到末尾", () => {
  const project = normalizeProject(
    projectWithItems([
      ruleItem("DOMAIN-SUFFIX,a.com,DIRECT"),
      ruleItem(MATCH_RULE, "default"),
      ruleItem("DOMAIN-SUFFIX,b.com,REJECT"),
      ruleItem("FINAL,DIRECT", "custom")
    ])
  );
  const lines = collectRuleLines(project);
  assert.deepEqual(
    lines,
    ["DOMAIN-SUFFIX,a.com,DIRECT", "DOMAIN-SUFFIX,b.com,REJECT", "FINAL,DIRECT"],
    "非 MATCH 规则保持顺序，最后一条 MATCH 原样补末尾"
  );

  const noMatch = collectRuleLines(normalizeProject(projectWithItems([ruleItem("DOMAIN-SUFFIX,c.com,DIRECT")])));
  assert.equal(noMatch[noMatch.length - 1], MATCH_RULE, "没有 MATCH 时补默认 MATCH");
});

test("v0.11 旧规则迁移：A/B/C 与旧产物逐条等价，且与显式 items 渲染一致", () => {
  const extra = ["DOMAIN-SUFFIX,example.com,DIRECT"];
  const importedRules = {
    rules: ["DOMAIN-SUFFIX,openai.com,🚀 节点选择"],
    ruleProviders: "  custom_set:\n    type: http",
    warnings: []
  };
  const expected = {
    A: extra.concat(BASE_RULES, [MATCH_RULE]),
    B: extra.concat(importedRules.rules, [MATCH_RULE]),
    C: extra.concat(importedRules.rules, BASE_RULES, [MATCH_RULE])
  };

  for (const preset of ["A", "B", "C"]) {
    const legacy = defaultProject();
    legacy.rules = { preset, extra };
    if (preset !== "A") legacy.importedRules = clone(importedRules);
    const merged = buildMerge(legacy, { now: FIXED_NOW });
    assert.deepEqual(ruleLines(merged), expected[preset], `旧 ${preset} 模式迁移后规则顺序必须等价`);
    const sources = normalizeProject(legacy).rules.items.slice(0, extra.length).map((item) => item.source);
    assert.deepEqual(sources, ["custom"], `旧 ${preset} 模式 extra 迁移为 source=custom`);

    const explicitItems = expected[preset].map((raw) => ({
      raw,
      source:
        raw === MATCH_RULE
          ? "default"
          : preset !== "A" && importedRules.rules.indexOf(raw) >= 0
            ? "imported"
            : extra.indexOf(raw) >= 0
              ? "custom"
              : "default",
      modified: false
    }));
    const explicit = projectWithItems(explicitItems, {
      rules: { items: explicitItems, ruleProviders: preset !== "A" ? importedRules.ruleProviders : "" }
    });
    assert.equal(buildMerge(explicit, { now: FIXED_NOW }), merged, `旧 ${preset} 模式与显式 items 的 Merge 应完全一致`);
  }

  const legacyA = defaultProject();
  legacyA.rules = { preset: "A", extra: [] };
  legacyA.importedRules = clone(importedRules);
  assert.ok(!buildMerge(legacyA, { now: FIXED_NOW }).includes("custom_set:"), "preset A 不应带导入 providers 片段");

  const legacyC = defaultProject();
  legacyC.rules = { preset: "C", extra: [] };
  legacyC.importedRules = clone(importedRules);
  assert.ok(buildMerge(legacyC, { now: FIXED_NOW }).includes("custom_set:"), "preset C 应保留导入 providers 片段");
});

test("v0.11 校验：类型白名单 / 缺目标 / 未知目标 / MATCH 位置与数量 / no-resolve", () => {
  const check = (items) => validateProject(projectWithItems(items));

  const badType = check([ruleItem("FOO,bar,DIRECT"), ruleItem(MATCH_RULE, "default")]);
  assert.ok(badType.errors.some((e) => e.includes("规则类型不支持")), "未知规则类型必须报 error");

  const missingTarget = check([ruleItem("DOMAIN-SUFFIX,example.com"), ruleItem(MATCH_RULE, "default")]);
  assert.ok(missingTarget.errors.some((e) => e.includes("至少需要")), "缺少目标必须报 error");

  const unknownTarget = check([ruleItem("DOMAIN-SUFFIX,example.com,🧩 不存在"), ruleItem(MATCH_RULE, "default")]);
  assert.ok(unknownTarget.errors.some((e) => e.includes("目标不存在")), "不存在的目标必须报 error");

  const noMatch = check([ruleItem(BASE_RULES[0], "default")]);
  assert.ok(noMatch.errors.some((e) => e.includes("缺少 MATCH")), "缺少 MATCH 必须报 error");

  const matchNotLast = check([ruleItem(MATCH_RULE, "default"), ruleItem("DOMAIN-SUFFIX,example.com,DIRECT")]);
  assert.ok(matchNotLast.errors.some((e) => e.includes("MATCH 必须是最后一条")), "MATCH 不在最后必须报 error");

  const twoMatch = check([ruleItem(MATCH_RULE, "default"), ruleItem("MATCH,DIRECT", "custom")]);
  assert.ok(twoMatch.errors.some((e) => e.includes("只能有一条 MATCH")), "多条 MATCH 必须报 error");

  const badNoResolve = check([ruleItem("DOMAIN-SUFFIX,example.com,DIRECT,no-resolve"), ruleItem(MATCH_RULE, "default")]);
  assert.ok(badNoResolve.errors.some((e) => e.includes("不支持 no-resolve")), "DOMAIN-SUFFIX 带 no-resolve 必须报 error");

  const goodNoResolve = check([ruleItem("GEOIP,CN,DIRECT,no-resolve"), ruleItem(MATCH_RULE, "default")]);
  assert.deepEqual(goodNoResolve.errors, [], "GEOIP 允许 no-resolve");

  const dup = check([
    ruleItem("DOMAIN-SUFFIX,dup.com,DIRECT"),
    ruleItem("DOMAIN-SUFFIX,dup.com,DIRECT"),
    ruleItem(MATCH_RULE, "default")
  ]);
  assert.ok(dup.warnings.some((w) => w.includes("完全重复")), "重复规则必须给 warning");

  const shadow = check([
    ruleItem("DOMAIN-SUFFIX,shadow.com,DIRECT"),
    ruleItem("DOMAIN-SUFFIX,shadow.com,REJECT"),
    ruleItem(MATCH_RULE, "default")
  ]);
  assert.ok(shadow.warnings.some((w) => w.includes("遮蔽")), "同类型+内容不同目标必须给遮蔽 warning");

  const emptyRaw = validateProject(projectWithItems([{ raw: "", source: "custom" }, ruleItem(MATCH_RULE, "default")]));
  assert.ok(emptyRaw.errors.some((e) => e.includes("raw 不能为空")), "空 raw 必须报 error");

  const badSource = check([{ raw: "DOMAIN-SUFFIX,example.com,DIRECT", source: "weird" }, ruleItem(MATCH_RULE, "default")]);
  assert.ok(badSource.errors.some((e) => e.includes("source 只能是")), "非法 source 必须报 error");

  const badItems = validateProject({ ...defaultProject(), rules: { items: "not-array" } });
  assert.ok(badItems.errors.some((e) => e.includes("rules.items 必须是数组")), "items 非数组必须报 error");

  const badFragment = validateProject({ ...defaultProject(), rules: { items: defaultRuleItemsForTest(), ruleProviders: 42 } });
  assert.ok(badFragment.errors.some((e) => e.includes("ruleProviders 必须是字符串")), "ruleProviders 非字符串必须报 error");
});

test("v0.11 ruleSource：四种 base 的 URL、custom 校验与生成产物前缀", () => {
  assert.equal(RULE_SOURCE_IDS.length, 4);
  assert.equal(ruleSourceBaseUrl({ base: "fastly" }), RULE_SOURCE_BASES.fastly);
  assert.equal(ruleSourceBaseUrl({ base: "jsdelivr" }), RULE_SOURCE_BASES.jsdelivr);
  assert.equal(ruleSourceBaseUrl({ base: "github" }), RULE_SOURCE_BASES.github);
  assert.equal(ruleSourceBaseUrl({ base: "custom", custom: "https://rules.example.com/x/" }), "https://rules.example.com/x/");
  assert.equal(ruleSourceBaseUrl({ base: "custom", custom: "not-a-url" }), RULE_SOURCE_BASES.fastly, "非法 custom 回退 fastly");

  assert.equal(
    ruleProviderUrl({ base: "fastly" }, "private.mrs"),
    "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/private.mrs",
    "默认 fastly URL 必须与 v0.10 完全一致"
  );
  assert.equal(
    ruleProviderUrl({ base: "github" }, "cn.mrs"),
    "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/cn.mrs"
  );
  assert.equal(
    ruleProviderUrl({ base: "custom", custom: "https://rules.example.com/x/" }, "gfw.mrs"),
    "https://rules.example.com/x/geosite/gfw.mrs"
  );

  const baseProject = projectWithItems(defaultRuleItemsForTest());
  const clean = validateProject(baseProject);
  assert.deepEqual(clean.errors, [], "默认 ruleSource 不应有 error");

  const badBase = validateProject({ ...baseProject, ruleSource: { base: "mirror", custom: "" } });
  assert.ok(badBase.errors.some((e) => e.includes("ruleSource.base")), "非法 base 必须报 error");

  const noScheme = validateProject({ ...baseProject, ruleSource: { base: "custom", custom: "rules.example.com/" } });
  assert.ok(noScheme.errors.some((e) => e.includes("ruleSource.custom")), "custom 非 http(s) 必须报 error");

  const noSlash = validateProject({ ...baseProject, ruleSource: { base: "custom", custom: "https://rules.example.com" } });
  assert.ok(noSlash.errors.some((e) => e.includes("以 / 结尾")), "custom 未以 / 结尾必须报 error");

  const customWarn = validateProject({ ...baseProject, ruleSource: { base: "fastly", custom: "https://x.example/" } });
  assert.ok(customWarn.warnings.some((w) => w.includes("custom 前缀不生效")), "base 非 custom 时 custom 应给 warning");

  const merged = buildMerge({ ...baseProject, ruleSource: { base: "github", custom: "" } }, { now: FIXED_NOW });
  assert.ok(merged.includes("https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/private.mrs"));
  assert.ok(!merged.includes("https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/private.mrs"));

  const customMerge = buildMerge(
    { ...baseProject, ruleSource: { base: "custom", custom: "https://rules.example.com/x/" } },
    { now: FIXED_NOW }
  );
  assert.ok(customMerge.includes("https://rules.example.com/x/geosite/category-ads-all.mrs"), "custom base 应生效");
});

test("v0.11 RULE_TYPES / RULE_TEMPLATES / parseRuleLine / splitRuleSegments", () => {
  assert.ok(RULE_TYPES.length >= 20, "规则类型应覆盖常用类型");
  const typeNames = new Set();
  for (const meta of RULE_TYPES) {
    assert.equal(typeof meta.type, "string");
    assert.ok(meta.type.length > 0);
    assert.equal(typeof meta.label, "string");
    assert.equal(typeof meta.needsContent, "boolean");
    assert.equal(typeof meta.noResolve, "boolean");
    assert.equal(typeof meta.placeholder, "string");
    assert.ok(!typeNames.has(meta.type), "规则类型不能重复: " + meta.type);
    typeNames.add(meta.type);
  }
  assert.ok(typeNames.has("DOMAIN-SUFFIX") && typeNames.has("MATCH") && typeNames.has("FINAL"));
  for (const type of NO_RESOLVE_TYPES) assert.ok(typeNames.has(type), "NO_RESOLVE_TYPES 必须在 RULE_TYPES 中: " + type);

  assert.equal(RULE_TEMPLATES.length, 6, "模板应有 6 组");
  assert.deepEqual(
    RULE_TEMPLATES.map((template) => template.id),
    ["ai", "stream", "telegram", "apple", "microsoft", "ads"]
  );
  for (const template of RULE_TEMPLATES) {
    assert.equal(typeof template.label, "string");
    assert.ok(Array.isArray(template.items) && template.items.length > 0);
    for (const item of template.items) {
      assert.equal(typeof item.type, "string");
      assert.equal(typeof item.content, "string");
      assert.ok(typeNames.has(item.type), "模板规则类型必须在 RULE_TYPES 中: " + item.type);
      if (template.id === "ads") assert.equal(item.defaultTarget, "REJECT");
      else assert.equal(item.defaultTarget, ENTRY_GROUP_LABEL);
    }
  }

  const domain = parseRuleLine("DOMAIN-SUFFIX,openai.com,🚀 节点选择");
  assert.equal(domain.type, "DOMAIN-SUFFIX");
  assert.equal(domain.content, "openai.com");
  assert.equal(domain.target, "🚀 节点选择");
  assert.equal(domain.match, false);
  assert.equal(domain.noResolve, false);
  assert.equal(domain.error, undefined);

  assert.ok(typeNames.has("NETWORK") && typeNames.has("AND") && typeNames.has("OR") && typeNames.has("NOT"));
  const quicRule = parseRuleLine("AND,((NETWORK,UDP),(DST-PORT,443)),REJECT");
  assert.equal(quicRule.type, "AND");
  assert.equal(quicRule.content, "((NETWORK,UDP),(DST-PORT,443))");
  assert.equal(quicRule.target, "REJECT");
  assert.equal(quicRule.error, undefined);
  const quicProj = normalizeProject({
    ...defaultProject(),
    rules: {
      items: [
        { raw: "AND,((NETWORK,UDP),(DST-PORT,443)),REJECT", source: "custom" },
        ...defaultProject().rules.items
      ]
    }
  });
  const quicCheck = validateProject(quicProj);
  assert.deepEqual(quicCheck.errors, [], "AND/NETWORK 逻辑规则应通过校验");

  const geo = parseRuleLine("GEOIP,CN,DIRECT,no-resolve");
  assert.equal(geo.noResolve, true);
  assert.equal(geo.content, "CN");
  assert.equal(geo.target, "DIRECT");

  const match = parseRuleLine("MATCH,🚀 节点选择");
  assert.equal(match.match, true);
  assert.equal(match.target, "🚀 节点选择");

  assert.equal(parseRuleLine("FINAL,DIRECT").match, true, "FINAL 视作 MATCH 别名");
  assert.equal(parseRuleLine("").error, "规则为空");
  assert.ok(parseRuleLine("DOMAIN-SUFFIX,example.com").error.includes("至少需要"));
  assert.ok(parseRuleLine("MATCH").error.includes("缺少目标"));

  const regex = parseRuleLine("DOMAIN-REGEX,(?i)(a,b),REJECT");
  assert.equal(regex.content, "(?i)(a,b)", "内容里的括号逗号不应被切分");
  assert.equal(regex.target, "REJECT");

  assert.equal(splitRuleSegments("A,b(c,d),E").length, 3);
  assert.equal(extractRuleTarget("GEOIP,CN,DIRECT,no-resolve"), "DIRECT");
  assert.equal(extractRuleTarget("MATCH,DIRECT"), "DIRECT");
});

test("v0.12 地区库：15 个内置地区、默认仅勾选历史 7 个，新地区可手动启用", () => {
  assert.equal(REGION_ORDER.length, 15, "REGION_ORDER 应为 15 个地区");
  assert.deepEqual(REGION_ORDER.slice(0, 7), ["HK", "TW", "JP", "SG", "US", "DE", "KR"], "前 7 个顺序保持不变");
  assert.deepEqual(
    REGION_ORDER.slice(7),
    ["GB", "CA", "AU", "FR", "NL", "IN", "TR", "TH"],
    "v0.12 追加 GB/CA/AU/FR/NL/IN/TR/TH"
  );
  assert.deepEqual(DEFAULT_REGIONS, ["HK", "TW", "JP", "SG", "US", "DE", "KR"], "DEFAULT_REGIONS 仅历史 7 个");
  assert.equal(REGIONS.GB.label, "🇬🇧 英国");
  assert.equal(REGIONS.CA.label, "🇨🇦 加拿大");
  assert.equal(REGIONS.AU.label, "🇦🇺 澳大利亚");
  assert.equal(REGIONS.FR.label, "🇫🇷 法国");
  assert.equal(REGIONS.NL.label, "🇳🇱 荷兰");
  assert.equal(REGIONS.IN.label, "🇮🇳 印度");
  assert.equal(REGIONS.TR.label, "🇹🇷 土耳其");
  assert.equal(REGIONS.TH.label, "🇹🇭 泰国");
  const regexes = new Set();
  for (const code of REGION_ORDER) {
    assert.ok(REGIONS[code].label.includes(String.fromCodePoint(0x1f1e6 + (code.charCodeAt(0) - 65))), code + " label 应含国旗 emoji");
    assert.ok(REGIONS[code].regex.length >= 8, code + " 默认正则不应过短");
    assert.doesNotThrow(() => compileFilter(REGIONS[code].regex), code + " 默认正则应可编译");
    regexes.add(REGIONS[code].regex);
  }
  assert.equal(regexes.size, 15, "15 个地区的默认正则应各不相同");

  // 默认工程只生成 7 个地区组；勾选 GB 后多出对应组
  assert.deepEqual(normalizeProject(defaultProject()).regions, DEFAULT_REGIONS);
  const raw = sampleRaw();
  raw.regions = DEFAULT_REGIONS.concat(["GB"]);
  const project = normalizeProject(raw);
  assert.deepEqual(project.regions, DEFAULT_REGIONS.concat(["GB"]), "GB 应排在默认 7 个之后");
  const { merge, meta } = build(project);
  const groups = groupNames(merge);
  assert.equal(groups.length, 12, "示例工程默认 11 个组，勾选 GB 后应为 12 个组");
  assert.equal(meta.regions, 8, "meta.regions 应为 8");
  const gb = groupSection(merge, REGIONS.GB.label);
  assert.ok(gb.length > 0, "应生成「🇬🇧 英国」地区组");
  assert.ok(gb.includes("filter: " + JSON.stringify(REGIONS.GB.regex)), "英国组应使用默认正则");
  const entry = groupSection(merge, ENTRY_GROUP_LABEL);
  assert.ok(entry.includes(REGIONS.GB.label), "入口组应含英国");
  const other = groupSection(merge, OTHER_GROUP_LABEL);
  assert.ok(other.includes("United Kingdom") && other.includes("Britain"), "其他地区排除并集应含英国关键词");
});

test("v0.12 自定义 rule-providers：规范化 / 校验 / 名称引用 / 渲染顺序", () => {
  assert.deepEqual(defaultProject().customRuleProviders, [], "默认工程 customRuleProviders 为空");
  assert.deepEqual(RULE_SET_BEHAVIORS, ["domain", "ipcidr", "classical"]);
  assert.deepEqual(RULE_SET_FORMATS, ["mrs", "yaml", "text"]);
  assert.equal(RULE_PROVIDER_INTERVAL, 86400);
  assert.equal(ruleProviderPath("my_ads", "mrs"), "./ruleset/my_ads.mrs");
  assert.equal(ruleProviderPath("my_ads", "yaml"), "./ruleset/my_ads.yaml");
  assert.equal(ruleProviderPath("my_ads", "text"), "./ruleset/my_ads.txt");

  const normalized = normalizeCustomRuleProviders([
    { name: " my_ads ", url: "https://example.com/a.mrs" },
    { name: "ip_list", behavior: "ipcidr", format: "yaml", url: "https://example.com/b.yaml", interval: "7200" }
  ]);
  assert.deepEqual(normalized[0], {
    name: "my_ads", behavior: "domain", format: "mrs", url: "https://example.com/a.mrs", interval: RULE_PROVIDER_INTERVAL
  });
  assert.equal(normalized[1].interval, 7200);

  const base = normalizeProject(defaultProject());
  const withProvider = (providers, extraRule) => {
    const p = JSON.parse(JSON.stringify(base));
    p.customRuleProviders = providers;
    if (extraRule) p.rules.items.splice(p.rules.items.length - 1, 0, { raw: extraRule, source: "custom", modified: false });
    return p;
  };
  const valid = withProvider(
    [{ name: "my_ads", behavior: "domain", format: "mrs", url: "https://example.com/my_ads.mrs", interval: 86400 }],
    "RULE-SET,my_ads,REJECT"
  );
  assert.deepEqual(validateProject(valid).errors, [], "合法自定义规则集不应有 error");
  assert.ok(!validateProject(valid).warnings.some((w) => w.includes("未被任何 RULE-SET")), "被引用的规则集不应有未引用 warning");

  const unused = withProvider([{ name: "unused", behavior: "domain", format: "mrs", url: "https://e.com/u.mrs", interval: 86400 }]);
  assert.ok(
    validateProject(unused).warnings.some((w) => w.includes("未被任何 RULE-SET")),
    "未引用的自定义规则集应有 warning"
  );

  const missingRef = withProvider([], "RULE-SET,not_exists,DIRECT");
  assert.ok(
    validateProject(missingRef).errors.some((e) => e.includes("RULE-SET 引用的规则集不存在")),
    "引用不存在的规则集必须报 error"
  );

  const badCases = [
    [{ name: "bad-name", behavior: "domain", format: "mrs", url: "https://e.com/a.mrs", interval: 86400 }, "name 只能包含"],
    [{ name: "private", behavior: "domain", format: "mrs", url: "https://e.com/a.mrs", interval: 86400 }, "与内置规则集重名"],
    [{ name: "imp_x", behavior: "domain", format: "mrs", url: "https://e.com/a.mrs", interval: 86400 }, "不能以 imp_ 开头"],
    [{ name: "a", behavior: "foo", format: "mrs", url: "https://e.com/a.mrs", interval: 86400 }, "behavior 只能是"],
    [{ name: "a", behavior: "domain", format: "foo", url: "https://e.com/a.mrs", interval: 86400 }, "format 只能是"],
    [{ name: "a", behavior: "domain", format: "mrs", url: "ftp://e.com/a.mrs", interval: 86400 }, "url 必须是 http(s)"],
    [{ name: "a", behavior: "domain", format: "mrs", url: "https://e.com/a.mrs", interval: 0 }, "interval 必须是正整数"]
  ];
  for (const [prov, expected] of badCases) {
    const errors = validateProject(withProvider([prov])).errors.join("\n");
    assert.ok(errors.includes(expected), "应报 " + expected + "，实际: " + errors);
  }
  const dup = withProvider([
    { name: "dup", behavior: "domain", format: "mrs", url: "https://e.com/a.mrs", interval: 86400 },
    { name: "dup", behavior: "domain", format: "mrs", url: "https://e.com/b.mrs", interval: 86400 }
  ]);
  assert.ok(validateProject(dup).errors.some((e) => e.includes("name 重复")), "重复名称必须报 error");

  // ruleProviderNames：内置 4 + 自定义 + 规则文件片段里解析出的 imp_*
  assert.deepEqual(ruleProviderNames(defaultProject()), ["private", "reject", "direct", "proxy"], "默认只含内置 4 个");
  const names = ruleProviderNames(valid);
  assert.ok(names.includes("my_ads"), "ruleProviderNames 应含自定义规则集");
  assert.deepEqual(parseImportedRuleProviderNames('  imp_reject:\n    type: http\n'), ["imp_reject"]);
  const importedRules = JSON.parse(JSON.stringify(base));
  importedRules.rules.ruleProviders = '  imp_reject:\n    type: http\n    behavior: domain\n    url: "https://e.com/r.mrs"\n    path: ./ruleset/r.mrs';
  importedRules.rules.items.splice(importedRules.rules.items.length - 1, 0, { raw: "RULE-SET,imp_reject,REJECT", source: "imported", modified: false });
  const importedClean = validateProject(importedRules);
  assert.ok(!importedClean.errors.some((e) => e.includes("imp_reject")), "导入片段的 imp_* 引用不应误报: " + JSON.stringify(importedClean.errors));
  assert.ok(ruleProviderNames(importedRules).includes("imp_reject"), "ruleProviderNames 应从片段解析 imp_*");

  // 渲染：内置 4 → 自定义（数组顺序）→ 导入片段；自定义字段完整
  const renderProject = withProvider(
    [
      { name: "my_ads", behavior: "ipcidr", format: "yaml", url: "https://example.com/my_ads.yaml", interval: 7200 },
      { name: "my_proxy", behavior: "classical", format: "text", url: "https://example.com/my_proxy.txt", interval: 3600 }
    ],
    "RULE-SET,my_ads,REJECT"
  );
  renderProject.rules.ruleProviders = '  imp_extra:\n    type: http\n    behavior: domain\n    url: "https://e.com/x.mrs"\n    path: ./ruleset/x.mrs';
  const merged = buildMerge(renderProject, { now: FIXED_NOW });
  const rp = topSection(merged, "rule-providers");
  assert.ok(rp.includes("  private:") && rp.includes("geosite/private.mrs"), "仍含内置 private");
  assert.ok(
    rp.includes('  my_ads:\n    type: http\n    behavior: ipcidr\n    format: yaml\n    url: "https://example.com/my_ads.yaml"\n    interval: 7200\n    path: ./ruleset/my_ads.yaml'),
    "自定义 provider YAML 字段应完整"
  );
  assert.ok(rp.includes("  my_proxy:"), "第二个自定义 provider 应存在");
  assert.ok(rp.includes("  imp_extra:"), "导入的规则集片段仍应保留");
  assert.ok(
    rp.indexOf("  private:") < rp.indexOf("  my_ads:") && rp.indexOf("  my_ads:") < rp.indexOf("  imp_extra:"),
    "rule-providers 顺序应为 内置 → 自定义 → 导入"
  );
  assert.ok(ruleLines(merged).includes("RULE-SET,my_ads,REJECT"), "RULE-SET 引用应出现在最后一条 MATCH 之前");
});

test("v0.11 CLI：check --sample 与 gen --sample 使用新规则模型", () => {
  const cli = path.join(ROOT, "src", "cli.mjs");
  const checked = execFileSync(process.execPath, [cli, "check", "--sample"], { encoding: "utf8" });
  assert.ok(checked.includes("rules: 9 (default 7 / custom+imported 2)"), "check 应输出新模型规则计数: " + checked);
  assert.ok(checked.includes("customRuleProviders: 0"), "check 应输出自定义规则集数量: " + checked);
  assert.ok(checked.includes("ruleSource: fastly"), "check 应输出规则集下载源（兼容字段）");

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-cli-"));
  try {
    const generated = execFileSync(process.execPath, [cli, "gen", "--sample", "-o", outDir], { encoding: "utf8" });
    assert.ok(generated.includes("rules: 9"), "gen 应输出 9 条规则: " + generated);
    const merged = fs.readFileSync(path.join(outDir, "forge-merge.yaml"), "utf8");
    assert.ok(merged.includes("geosite/private.mrs"), "生成的 rule-providers 应包含 geosite URL");
    assert.ok(merged.includes("DOMAIN-SUFFIX,example.com,DIRECT"), "示例工程的自定义规则应出现在产物中");
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test("compileFilter：模拟 mihomo 反引号 ` 分段规则，拦截被 ` 劈断的字符类，放行 \\x60 转义", () => {
  // 复现旧正则助手勾选特殊字符后含裸反引号 ` 导致 mihomo 编译失败的正则
  const broken = '(?i)[a-zA-Z0-9\\s!@#$%\\^&*()\\-_=+[\\]{};:\'",.<>/?|`~]*(?:美国|日本)';
  assert.throws(
    () => compileFilter(broken),
    /反引号/,
    "字符类中的裸反引号会被 mihomo 分割导致编译报错，compileFilter 应拦截"
  );
  const brokenCheck = validateProject(projectWithGroups([{ name: "AI", type: "select", filter: broken }]));
  assert.ok(
    brokenCheck.errors.some((e) => e.includes("filter 正则非法") && e.includes("反引号")),
    "validateProject 应拦截含裸反引号截断的 filter: " + JSON.stringify(brokenCheck.errors)
  );

  // 修复后：\x60 转义反引号 + \[ 转义左中括号
  const fixed = '(?i)[a-zA-Z0-9\\s!@#$%\\^&*()\\-_=+\\[\\]{};:\'",.<>/?|\\x60~]*(?:美国|日本)';
  const re = compileFilter(fixed);
  assert.equal(re.test("`US-日本 01"), true, "转义为 \\x60 后应能匹配含反引号的节点名");
  assert.equal(re.test("美国-家宽 04"), true);
  assert.deepEqual(validateProject(projectWithGroups([{ name: "AI", type: "select", filter: fixed }])).errors, []);

  // mihomo 合法多段反引号 OR 匹配
  const multi = compileFilter("(?i)香港|HK`(?i)美国|US");
  assert.equal(multi.test("HK 01"), true);
  assert.equal(multi.test("US 02"), true);
  assert.equal(multi.test("JP 03"), false);

  // 空分段应报错
  assert.throws(() => compileFilter("HK`"), /空分段/);
});

test("自定义分组内置策略 proxies：纯策略 / 策略+正则共存 / 校验 / YAML 合法性", async () => {
  assert.deepEqual(CUSTOM_GROUP_BUILTIN_PROXIES, ["DIRECT", "REJECT", "REJECT-DROP", "PASS"]);

  // 1) 仅选核心内置策略（不填 filter）
  const pureGroup = { name: "🎮 Steam", type: "select", proxies: ["DIRECT", "REJECT"], filter: "" };
  const p1 = projectWithGroups([pureGroup]);
  const r1 = validateProject(p1);
  assert.deepEqual(r1.errors, [], "仅选内置策略的 select 分组应通过校验: " + JSON.stringify(r1.errors));
  const merge1 = buildMerge(p1, { now: FIXED_NOW });
  const full1 = buildFullConfig(p1, { now: FIXED_NOW });
  const parsed1 = await tryYamlPackage(merge1);
  assert.ok(parsed1, "yaml 包应可用");
  const g1 = parsed1.data["proxy-groups"].find((g) => g.name === "🎮 Steam");
  assert.ok(g1, "Merge 中应包含 🎮 Steam 分组");
  assert.equal(g1.type, "select");
  assert.deepEqual(g1.proxies, ["DIRECT", "REJECT"]);
  assert.equal(g1["include-all-providers"], undefined, "纯内置策略组不应输出 include-all-providers");
  assert.equal(g1.filter, undefined, "纯内置策略组不应输出 filter");
  assert.equal(g1["empty-fallback"], undefined, "纯内置策略组不应输出 empty-fallback");
  const fullParsed1 = await tryYamlPackage(full1);
  assert.deepEqual(fullParsed1.data["proxy-groups"].find((g) => g.name === "🎮 Steam").proxies, ["DIRECT", "REJECT"]);

  // 2) 内置策略 + 正则筛选共存
  const comboGroup = {
    name: "🤖 AI 混合",
    type: "select",
    proxies: ["DIRECT", "REJECT-DROP"],
    filter: "(?i)(美国|日本).*(家宽|openai)",
    excludeFilter: "(?i)倍率"
  };
  const p2 = projectWithGroups([comboGroup]);
  assert.deepEqual(validateProject(p2).errors, []);
  const parsed2 = await tryYamlPackage(buildMerge(p2, { now: FIXED_NOW }));
  const g2 = parsed2.data["proxy-groups"].find((g) => g.name === "🤖 AI 混合");
  assert.deepEqual(g2.proxies, ["DIRECT", "REJECT-DROP"]);
  assert.equal(g2["include-all-providers"], true);
  assert.equal(g2.filter, "(?i)(美国|日本).*(家宽|openai)");
  assert.equal(g2["exclude-filter"], "(?i)倍率");
  assert.equal(g2["empty-fallback"], "DIRECT");

  // 3) 校验：非法策略 / 非数组 / 重复 / 均为空 / exclude 无 filter / url-test 提示
  const badProxy = validateProject(projectWithGroups([{ name: "Bad", proxies: ["INVALID_POLICY"], filter: "" }]));
  assert.ok(badProxy.errors.some((e) => e.includes("proxies 仅支持内置策略")), "非法内置策略必须报 error");
  assert.ok(badProxy.errors.some((e) => e.includes("filter 不能为空")), "无合法内置策略且无 filter 必须报 error");

  const nonArray = validateProject({ ...defaultProject(), customGroups: [{ name: "Bad2", proxies: "DIRECT", filter: "(?i)(openai|claude)" }] });
  assert.ok(nonArray.errors.some((e) => e.includes("proxies 必须是数组")), "proxies 非数组必须报 error");

  const dupWarn = validateProject(projectWithGroups([{ name: "Dup", proxies: ["DIRECT", "DIRECT"], filter: "" }]));
  assert.equal(dupWarn.errors.length, 0);
  assert.ok(dupWarn.warnings.some((w) => w.includes("proxies 包含重复项")), "重复 proxies 应给 warning");

  const excludeWarn = validateProject(projectWithGroups([{ name: "Ex", proxies: ["DIRECT"], filter: "", excludeFilter: "(?i)test" }]));
  assert.equal(excludeWarn.errors.length, 0);
  assert.ok(excludeWarn.warnings.some((w) => w.includes("排除正则不生效")), "无 filter 但有 excludeFilter 应给 warning");

  const urlTestWarn = validateProject(projectWithGroups([{ name: "UT", type: "url-test", proxies: ["DIRECT", "REJECT"], filter: "" }]));
  assert.equal(urlTestWarn.errors.length, 0);
  assert.ok(urlTestWarn.warnings.some((w) => w.includes("不可测速")), "url-test 含 REJECT 应给 warning");
});

test("大数据量规则：3000 条规则的校验与生成保持高性能", () => {
  const items = [];
  for (let i = 0; i < 3000; i++) {
    items.push({ raw: "DOMAIN-SUFFIX,rule" + i + ".example.com,DIRECT", source: "imported", modified: false });
  }
  items.push({ raw: MATCH_RULE, source: "default", modified: false });
  const p = projectWithItems(items);
  const t0 = Date.now();
  const report = validateProject(p);
  const merge = buildMerge(p, { now: FIXED_NOW });
  const elapsed = Date.now() - t0;
  assert.deepEqual(report.errors, []);
  assert.equal(ruleLines(merge).length, 3001);
  assert.ok(elapsed < 2000, "3000 条规则校验+生成应在 2 秒内完成，实际 " + elapsed + "ms");
});

test("v0.13 MATCH 自定义目标：修改 MATCH 目标为 DIRECT 或自定义组时 buildFullConfig 正常通过自检", async () => {
  const base = defaultProject();
  base.customGroups = [{ name: "🎮 游戏", type: "select", proxies: ["DIRECT"], filter: "" }];
  base.rules.items = [
    { raw: "DOMAIN-SUFFIX,google.com,🚀 节点选择", source: "custom", modified: false },
    { raw: "MATCH,DIRECT", source: "default", modified: true }
  ];
  assert.deepEqual(validateProject(base).errors, []);
  const full = buildFullConfig(base, { now: FIXED_NOW });
  const parsed = await tryYamlPackage(full);
  assert.equal(parsed.data.rules[parsed.data.rules.length - 1], "MATCH,DIRECT");

  base.rules.items[1] = { raw: "MATCH,🎮 游戏", source: "default", modified: true };
  const full2 = buildFullConfig(base, { now: FIXED_NOW });
  assert.ok(full2.includes('- "MATCH,🎮 游戏"'));
});

test("v0.13 分享链接解析 parseShareLinks：支持 8 协议与 Base64 批量订阅", () => {
  const vmessJson = Buffer.from(JSON.stringify({
    v: "2", ps: "新加坡-WS", add: "sg.example.com", port: "443", id: "11111111-1111-1111-1111-111111111111",
    aid: "0", scy: "auto", net: "ws", tls: "tls", host: "cdn.example.com", path: "/ws"
  }), "utf8").toString("base64");
  const ssAuth = Buffer.from("aes-256-gcm:secret123", "utf8").toString("base64");
  const links = [
    "vless://22222222-2222-2222-2222-222222222222@us.example.com:443?security=reality&sni=www.microsoft.com&pbk=pubKeyVal&sid=abcd&fp=chrome&flow=xtls-rprx-vision#%E7%BE%8E%E5%9B%BD%E5%AE%B6%E5%AE%BD",
    "vmess://" + vmessJson,
    "ss://" + ssAuth + "@hk.example.com:8388?plugin=simple-obfs%3Bobfs%3Dtls%3Bobfs-host%3Dobfs.example.com#香港SS",
    "trojan://trpass@jp.example.com:443?sni=jp.example.com&type=ws&path=/tr&host=tr.example.com&allowInsecure=1#日本Trojan",
    "hy2://hypass@uk.example.com:8443?sni=uk.example.com&obfs=salamander&obfs-password=obfspw&insecure=1#英国HY2",
    "tuic://33333333-3333-3333-3333-333333333333:tuicpw@de.example.com:443?sni=de.example.com&congestion_control=bbr#德国TUIC",
    "socks5://user1:pw1@198.51.100.1:1080#Socks节点",
    "http://user2:pw2@198.51.100.2:8080#HTTP节点"
  ].join("\n");

  const res = parseShareLinks(links);
  assert.deepEqual(res.errors, [], "合法 8 种链接不应报错: " + JSON.stringify(res.errors));
  assert.equal(res.nodes.length, 8);
  assert.equal(res.nodes[0].type, "vless");
  assert.equal(res.nodes[0].name, "美国家宽");
  assert.deepEqual(res.nodes[0]["reality-opts"], { "public-key": "pubKeyVal", "short-id": "abcd" });
  assert.equal(res.nodes[1].type, "vmess");
  assert.deepEqual(res.nodes[1]["ws-opts"], { path: "/ws", headers: { Host: "cdn.example.com" } });
  assert.equal(res.nodes[2].type, "ss");
  assert.equal(res.nodes[2].advanced.plugin, "obfs");
  assert.equal(res.nodes[3].type, "trojan");
  assert.equal(res.nodes[3]["skip-cert-verify"], true);
  assert.equal(res.nodes[4].type, "hysteria2");
  assert.equal(res.nodes[4].obfs, "salamander");
  assert.equal(res.nodes[5].type, "tuic");
  assert.equal(res.nodes[5]["congestion-controller"], "bbr");
  assert.equal(res.nodes[6].type, "socks5");
  assert.equal(res.nodes[7].type, "http");

  // 整段 Base64 订阅内容自动解码
  const b64 = Buffer.from(links, "utf8").toString("base64");
  const fromB64 = parseShareLinks(b64);
  assert.equal(fromB64.nodes.length, 8);
  assert.deepEqual(fromB64.errors, []);
});

test("v0.13 自定义分组进阶：fallback / load-balance / 引用其他组 / 环检测 / 指定机场 use", async () => {
  assert.deepEqual(CUSTOM_GROUP_LB_STRATEGIES, ["consistent-hashing", "round-robin"]);
  const base = defaultProject();
  base.providers = [
    { id: "01_home", name: "家宽机场", url: "https://a.example.com/sub", prefix: "[家宽] " },
    { id: "02_sub", name: "备用机场", url: "https://b.example.com/sub", prefix: "[备用] " }
  ];
  base.customGroups = [
    {
      name: "🎮 Steam",
      type: "select",
      proxies: ["DIRECT", "🇭🇰 香港", "🚀 节点选择"],
      filter: ""
    },
    {
      name: "⚡ 故障转移",
      type: "fallback",
      providers: ["01_home"],
      filter: "",
      interval: 180
    },
    {
      name: "⚖️ 负载均衡",
      type: "load-balance",
      strategy: "round-robin",
      providers: ["01_home", "02_sub"],
      filter: "(?i)(香港|日本|新加坡)"
    }
  ];
  const r = validateProject(base);
  assert.deepEqual(r.errors, [], "合法自定义进阶分组不应报错: " + JSON.stringify(r.errors));
  const merge = buildMerge(base, { now: FIXED_NOW });
  const parsed = await tryYamlPackage(merge);
  const gSteam = parsed.data["proxy-groups"].find((g) => g.name === "🎮 Steam");
  assert.deepEqual(gSteam.proxies, ["DIRECT", "🇭🇰 香港", "🚀 节点选择"]);
  assert.equal(gSteam["include-all-providers"], undefined);

  const gFb = parsed.data["proxy-groups"].find((g) => g.name === "⚡ 故障转移");
  assert.equal(gFb.type, "fallback");
  assert.deepEqual(gFb.use, ["01_home"]);
  assert.equal(gFb["include-all-providers"], undefined);
  assert.equal(gFb.filter, undefined);
  assert.equal(gFb.interval, 180);

  const gLb = parsed.data["proxy-groups"].find((g) => g.name === "⚖️ 负载均衡");
  assert.equal(gLb.type, "load-balance");
  assert.equal(gLb.strategy, "round-robin");
  assert.deepEqual(gLb.use, ["01_home", "02_sub"]);
  assert.equal(gLb.filter, "(?i)(香港|日本|新加坡)");

  // 环依赖检测：includeInEntry + 引用入口组 → 形成循环引用
  const cycle1 = JSON.parse(JSON.stringify(base));
  cycle1.customGroups = [{ name: "闭环组", type: "select", proxies: ["🚀 节点选择"], includeInEntry: true, filter: "" }];
  assert.ok(validateProject(cycle1).errors.some((e) => e.includes("循环引用")), "入口组环必须被检出");

  // 环依赖检测：A <-> B 互引
  const cycle2 = JSON.parse(JSON.stringify(base));
  cycle2.customGroups = [
    { name: "组A", type: "select", proxies: ["组B"], filter: "" },
    { name: "组B", type: "select", proxies: ["组A"], filter: "" }
  ];
  assert.ok(validateProject(cycle2).errors.some((e) => e.includes("循环引用")), "A↔B 互引必须被检出");

  // 不存在的 provider id 报错
  const badProv = JSON.parse(JSON.stringify(base));
  badProv.customGroups = [{ name: "坏来源", type: "select", providers: ["99_missing"], filter: "" }];
  assert.ok(validateProject(badProv).errors.some((e) => e.includes("机场不存在")), "不存在的 provider 必须报错");
});

test("v0.13 纯 mihomo 高级基础项微调（mixedPort / allowLan / ipv6 / enhancedMode / DNS）", async () => {
  const p = normalizeProject({
    ...defaultProject(),
    fullConfig: {
      base: "mihomo",
      tun: true,
      mixedPort: 17890,
      allowLan: true,
      ipv6: true,
      enhancedMode: "redir-host",
      dnsCn: ["https://dns.alidns.com/dns-query"],
      dnsForeign: ["https://dns.google/dns-query"]
    }
  });
  assert.deepEqual(validateProject(p).errors, []);
  const full = buildFullConfig(p, { now: FIXED_NOW });
  const parsed = await tryYamlPackage(full);
  assert.equal(parsed.data["mixed-port"], 17890);
  assert.equal(parsed.data["allow-lan"], true);
  assert.equal(parsed.data.ipv6, true);
  assert.equal(parsed.data.dns.ipv6, true);
  assert.equal(parsed.data.dns["enhanced-mode"], "redir-host");
  assert.deepEqual(parsed.data.dns["proxy-server-nameserver"], ["https://dns.alidns.com/dns-query"]);
  assert.deepEqual(parsed.data.dns["nameserver-policy"]["geosite:geolocation-!cn"], ["https://dns.google/dns-query"]);

  const badPort = validateProject({ ...defaultProject(), fullConfig: { base: "mihomo", mixedPort: 70000 } });
  assert.ok(badPort.errors.some((e) => e.includes("mixedPort")));
});

test("v0.13 节点分类模拟 simulateNodeClassification & 社区规则集预设", () => {
  assert.ok(Array.isArray(COMMUNITY_RULE_PROVIDER_PRESETS) && COMMUNITY_RULE_PROVIDER_PRESETS.length >= 8);
  const yamlSample = [
    "proxies:",
    '  - { name: "🇭🇰 香港 01", type: ss, server: 1.1.1.1, port: 443 }',
    '  - { name: "🇺🇸 美国 OpenAI 02", type: ss, server: 1.1.1.1, port: 443 }',
    '  - { name: "🇲🇾 马来西亚 01", type: ss, server: 1.1.1.1, port: 443 }',
    '  - { name: "剩余流量：100GB", type: ss, server: 1.1.1.1, port: 443 }'
  ].join("\n");
  assert.equal(extractNodeNamesFromText(yamlSample).length, 4);

  const p = projectWithGroups([{ name: "🤖 AI", type: "select", filter: "(?i)(openai|claude)" }]);
  const sim = simulateNodeClassification(p, yamlSample);
  assert.equal(sim.totalNodes, 4);
  const hk = sim.groups.find((g) => g.code === "HK");
  const us = sim.groups.find((g) => g.code === "US");
  const other = sim.groups.find((g) => g.kind === "other");
  const ai = sim.groups.find((g) => g.name === "🤖 AI");
  const info = sim.groups.find((g) => g.kind === "info");
  assert.deepEqual(hk.nodes, ["🇭🇰 香港 01"]);
  assert.deepEqual(us.nodes, ["🇺🇸 美国 OpenAI 02"]);
  assert.deepEqual(other.nodes, ["🇲🇾 马来西亚 01"]);
  assert.deepEqual(ai.nodes, ["🇺🇸 美国 OpenAI 02"]);
  assert.deepEqual(info.nodes, ["剩余流量：100GB"]);
});

test("v0.13.1 builtinRuleProviders：内置规则集启停控制、校验与条件渲染", async () => {
  assert.deepEqual(BUILTIN_RULE_PROVIDER_IDS, ["private", "reject", "direct", "proxy"]);
  assert.deepEqual(normalizeBuiltinRuleProviders(undefined), { private: true, reject: true, direct: true, proxy: true });
  assert.deepEqual(enabledBuiltinRuleProviders({ builtinRuleProviders: { reject: false } }), ["private", "direct", "proxy"]);

  // 停用 reject 但规则仍引用 reject → 报 error
  const pConflict = defaultProject();
  pConflict.builtinRuleProviders = { private: true, reject: false, direct: true, proxy: true };
  const conflictCheck = validateProject(pConflict);
  assert.ok(
    conflictCheck.errors.some((e) => e.includes("内置规则集已停用") && e.includes("reject")),
    "引用已停用内置规则集必须报 error: " + JSON.stringify(conflictCheck.errors)
  );
  assert.deepEqual(ruleProviderNames(pConflict), ["private", "direct", "proxy"]);

  // 移除对 reject 的引用后通过校验，且产物不再输出 reject
  pConflict.rules.items = pConflict.rules.items.filter((it) => !it.raw.includes("RULE-SET,reject,"));
  assert.deepEqual(validateProject(pConflict).errors, []);
  const merge1 = buildMerge(pConflict, { now: FIXED_NOW });
  const parsed1 = await tryYamlPackage(merge1);
  assert.deepEqual(Object.keys(parsed1.data["rule-providers"]), ["private", "direct", "proxy"]);

  // 全部 4 个内置规则集停用且无自定义/导入规则集 → 不输出 rule-providers 段
  const pNone = defaultProject();
  pNone.builtinRuleProviders = { private: false, reject: false, direct: false, proxy: false };
  pNone.rules.items = [
    { raw: "GEOIP,LAN,DIRECT,no-resolve", source: "default", modified: false },
    { raw: "GEOIP,CN,DIRECT", source: "default", modified: false },
    { raw: MATCH_RULE, source: "default", modified: false }
  ];
  assert.deepEqual(validateProject(pNone).errors, []);
  const mergeNone = buildMerge(pNone, { now: FIXED_NOW });
  assert.ok(!/(^|\n)rule-providers:/.test(mergeNone), "无任何启用规则集时不应输出空 rule-providers 段");
  const parsedNone = await tryYamlPackage(mergeNone);
  assert.equal(parsedNone.data["rule-providers"], undefined);

  // 非法 builtinRuleProviders 类型校验
  const bad1 = validateProject({ ...defaultProject(), builtinRuleProviders: "no" });
  assert.ok(bad1.errors.some((e) => e.includes("builtinRuleProviders 必须是对象")));
  const bad2 = validateProject({ ...defaultProject(), builtinRuleProviders: { reject: "false" } });
  assert.ok(bad2.errors.some((e) => e.includes("builtinRuleProviders.reject 必须是布尔值")));
});

test("v0.14 dialer-proxy：自定义节点链式前置代理校验与 YAML 输出", async () => {
  const p = defaultProject();
  p.customNodes = [
    {
      name: "[自定] 中转-香港",
      type: "trojan",
      server: "hk.example.com",
      port: 443,
      password: "p1",
      "dialer-proxy": "🇭🇰 香港"
    },
    {
      name: "[自定] 落地-美国家宽",
      type: "socks5",
      server: "us.example.com",
      port: 1080,
      "dialer-proxy": "[自定] 中转-香港"
    }
  ];
  assert.deepEqual(validateProject(p).errors, []);
  const merge = buildMerge(p, { now: FIXED_NOW });
  const parsed = await tryYamlPackage(merge);
  const payload = parsed.data["proxy-providers"].p_custom.payload;
  assert.equal(payload[0]["dialer-proxy"], "🇭🇰 香港");
  assert.equal(payload[1]["dialer-proxy"], "[自定] 中转-香港");

  // 自引用报错
  const pSelf = defaultProject();
  pSelf.customNodes = [{ name: "n1", type: "socks5", server: "1.2.3.4", port: 1080, "dialer-proxy": "n1" }];
  assert.ok(validateProject(pSelf).errors.some((e) => e.includes("不能指向节点自身")));

  // 指向机场信息组报错
  const pInfo = defaultProject();
  pInfo.customNodes = [{ name: "n1", type: "socks5", server: "1.2.3.4", port: 1080, "dialer-proxy": INFO_GROUP_LABEL }];
  assert.ok(validateProject(pInfo).errors.some((e) => e.includes("不能指向机场信息组")));

  // 指向不存在的目标报错
  const pBad = defaultProject();
  pBad.customNodes = [{ name: "n1", type: "socks5", server: "1.2.3.4", port: 1080, "dialer-proxy": "不存在的组" }];
  assert.ok(validateProject(pBad).errors.some((e) => e.includes("前置代理组/节点不存在")));
});

test("v0.14 导入规则集解析与单个删除：parseImportedRuleProviderBlocks / removeImportedRuleProvider", () => {
  const fragment = [
    "  imp_ads:",
    "    type: http",
    "    behavior: domain",
    "    format: mrs",
    '    url: "https://example.com/ads.mrs"',
    '    path: "./ruleset/imp_ads.mrs"',
    "    interval: 86400",
    "  imp_media:",
    "    type: http",
    "    behavior: classical",
    '    url: "https://example.com/media.yaml"',
    '    path: "./ruleset/imp_media.yaml"',
    "    interval: 43200"
  ].join("\n");

  const blocks = parseImportedRuleProviderBlocks(fragment);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].name, "imp_ads");
  assert.equal(blocks[0].behavior, "domain");
  assert.equal(blocks[0].format, "mrs");
  assert.equal(blocks[0].url, "https://example.com/ads.mrs");
  assert.equal(blocks[0].interval, "86400");
  assert.equal(blocks[1].name, "imp_media");
  assert.equal(blocks[1].format, "");
  assert.deepEqual(parseImportedRuleProviderNames(fragment), ["imp_ads", "imp_media"]);

  const afterRemove = removeImportedRuleProvider(fragment, ["imp_ads"]);
  assert.deepEqual(parseImportedRuleProviderNames(afterRemove), ["imp_media"]);
  assert.ok(afterRemove.includes("https://example.com/media.yaml"));
  assert.ok(!afterRemove.includes("imp_ads"));

  const afterRemoveAll = removeImportedRuleProvider(fragment, ["imp_ads", "imp_media"]);
  assert.equal(afterRemoveAll, "");
});

test("v0.14 Clash YAML 节点块解析：parseClashYamlNodes / parseNodeImportText", () => {
  const yamlNodes = [
    "proxies:",
    '  - { name: "🇭🇰 香港-行内", type: ss, server: 1.2.3.4, port: 443, cipher: aes-128-gcm, password: "p1", udp: true, dialer-proxy: "🇭🇰 香港" }',
    "  - name: 🇺🇸 美国-Reality",
    "    type: vless",
    "    server: us.example.com",
    "    port: 443",
    "    uuid: 11111111-1111-1111-1111-111111111111",
    "    tls: true",
    "    servername: www.microsoft.com",
    "    reality-opts:",
    "      public-key: pubkey123",
    "      short-id: abcd",
    "    client-fingerprint: chrome",
    "  - name: 🇯🇵 日本-WS",
    "    type: vmess",
    "    server: jp.example.com",
    "    port: 443",
    "    uuid: 22222222-2222-2222-2222-222222222222",
    "    network: ws",
    "    ws-opts:",
    "      path: /ws",
    "      headers:",
    "        Host: ws.example.com"
  ].join("\n");

  const res = parseClashYamlNodes(yamlNodes);
  assert.equal(res.errors.length, 0, "不应有解析错误: " + JSON.stringify(res.errors));
  assert.equal(res.nodes.length, 3);
  assert.equal(res.nodes[0].name, "🇭🇰 香港-行内");
  assert.equal(res.nodes[0]["dialer-proxy"], "🇭🇰 香港");
  assert.equal(res.nodes[1].type, "vless");
  assert.equal(res.nodes[1]["reality-opts"]["public-key"], "pubkey123");
  assert.equal(res.nodes[1]["reality-opts"]["short-id"], "abcd");
  assert.equal(res.nodes[2]["ws-opts"].path, "/ws");
  assert.equal(res.nodes[2]["ws-opts"].headers.Host, "ws.example.com");

  // parseNodeImportText 同时支持 Clash YAML 与分享链接
  const viaUnified = parseNodeImportText(yamlNodes);
  assert.equal(viaUnified.nodes.length, 3);
  const viaLink = parseNodeImportText("trojan://secret@tr.example.com:443?sni=tr.example.com#香港Trojan");
  assert.equal(viaLink.nodes.length, 1);
  assert.equal(viaLink.nodes[0].type, "trojan");
});

test("v0.14 地区顺序自定义 regionOrder：入口组与 proxy-groups 顺序及非法校验", async () => {
  const customOrder = ["US", "JP", "HK", ...REGION_ORDER.filter((c) => !["US", "JP", "HK"].includes(c))];
  assert.deepEqual(normalizeRegionOrder(["US", "JP"]).slice(0, 2), ["US", "JP"]);
  assert.equal(normalizeRegionOrder(["US", "JP"]).length, REGION_ORDER.length);

  const p = defaultProject();
  p.regionOrder = customOrder;
  const norm = normalizeProject(p);
  assert.deepEqual(norm.regionOrder.slice(0, 3), ["US", "JP", "HK"]);
  assert.deepEqual(norm.regions.slice(0, 3), ["US", "JP", "HK"]);
  assert.deepEqual(effectiveRegionOrder(norm).slice(0, 3), ["US", "JP", "HK"]);
  assert.deepEqual(validateProject(norm).errors, []);

  const merge = buildMerge(norm, { now: FIXED_NOW });
  const parsed = await tryYamlPackage(merge);
  const groups = parsed.data["proxy-groups"];
  assert.deepEqual(groups[0].proxies.slice(0, 3), ["🇺🇸 美国", "🇯🇵 日本", "🇭🇰 香港"]);
  assert.deepEqual(groups.slice(1, 4).map((g) => g.name), ["🇺🇸 美国", "🇯🇵 日本", "🇭🇰 香港"]);

  // 未自定义顺序时 normalizeProject 不额外输出 regionOrder（保持向后兼容）
  assert.equal(normalizeProject(defaultProject()).regionOrder, undefined);

  // 非法 regionOrder 报错
  const bad1 = validateProject({ ...defaultProject(), regionOrder: "US" });
  assert.ok(bad1.errors.some((e) => e.includes("regionOrder 必须是数组")));
  const bad2 = validateProject({ ...defaultProject(), regionOrder: ["XX"] });
  assert.ok(bad2.errors.some((e) => e.includes("regionOrder 含未知地区代码")));
});

test("v0.14 单条规则临时停用 disabled：生成跳过、不触发冲突校验、禁止停用 MATCH", async () => {
  const p = defaultProject();
  p.rules.items = [
    { raw: "DOMAIN-SUFFIX,temp.example.com,不存在的组", source: "custom", modified: false, disabled: true },
    { raw: "DOMAIN-SUFFIX,active.example.com,DIRECT", source: "custom", modified: false },
    { raw: "RULE-SET,private,DIRECT", source: "default", modified: false },
    { raw: MATCH_RULE, source: "default", modified: false }
  ];
  // 停用规则的目标无效时不阻断校验，生成时被跳过
  assert.deepEqual(validateProject(p).errors, []);
  const lines = collectRuleLines(p);
  assert.ok(!lines.some((l) => l.includes("temp.example.com")), "已停用规则不应进入 collectRuleLines");
  assert.ok(lines.some((l) => l.includes("active.example.com")), "启用规则正常输出");

  const merge = buildMerge(p, { now: FIXED_NOW });
  const parsed = await tryYamlPackage(merge);
  assert.ok(!parsed.data.rules.some((r) => r.includes("temp.example.com")));
  assert.equal(parsed.data.rules.length, 3);

  // 禁止停用 MATCH
  const pBadMatch = defaultProject();
  pBadMatch.rules.items = [
    { raw: "DOMAIN-SUFFIX,a.com,DIRECT", source: "custom", modified: false },
    { raw: MATCH_RULE, source: "default", modified: false, disabled: true }
  ];
  assert.ok(validateProject(pBadMatch).errors.some((e) => e.includes("MATCH 兜底规则不能被停用")));

  // disabled 非布尔报错
  const pBadType = defaultProject();
  pBadType.rules.items = [
    { raw: "DOMAIN-SUFFIX,a.com,DIRECT", source: "custom", modified: false, disabled: "yes" },
    { raw: MATCH_RULE, source: "default", modified: false }
  ];
  assert.ok(validateProject(pBadType).errors.some((e) => e.includes("disabled 必须是布尔值")));
});

test("主订阅模式：carrierProvider 规范化、校验与向后兼容", () => {
  // 默认不写入 carrierProvider，保持旧工程 100% 兼容
  const base = normalizeProject(defaultProject());
  assert.equal(Object.prototype.hasOwnProperty.call(base, "carrierProvider"), false);

  const p = sampleRaw();
  p.providers[0].id = "01_primary";
  p.providers[0].name = "主订阅";
  p.providers[0].prefix = "[Primary] ";
  p.carrierProvider = "  01_primary  ";

  const norm = normalizeProject(p);
  assert.equal(norm.carrierProvider, "01_primary");
  assert.deepEqual(validateProject(norm).errors, []);

  // 非字符串 / 引用不存在应报错
  const badType = { ...sampleRaw(), carrierProvider: 123 };
  assert.ok(validateProject(badType).errors.some((e) => e.includes("carrierProvider 必须是字符串")));
  const badRef = { ...sampleRaw(), carrierProvider: "nonexistent_provider" };
  assert.ok(validateProject(badRef).errors.some((e) => e.includes("carrierProvider 引用的主订阅不存在")));
});

test("buildOverrideScript：在沙箱执行 main(config) 验证 hosts/dns 保留、proxies 前缀、providers、groups 与规则", () => {
  const project = sampleRaw();
  project.providers[0].id = "01_primary";
  project.providers[0].name = "主订阅";
  project.providers[0].prefix = "[Primary] ";
  project.providers[0].excludeFilter = "(?i)(维护|通知)";
  project.carrierProvider = "01_primary";

  // 构造多种自定义分组，测试 include-all / include-all-proxies / use 组合
  project.customGroups = [
    {
      name: "🤖 AI 服务",
      type: "select",
      filter: "(?i)(openai|chatgpt)",
      includeInEntry: false
    },
    {
      name: "💎 主订阅专线",
      type: "url-test",
      providers: ["01_primary"],
      includeInEntry: true,
      url: TEST_URL,
      interval: 180,
      tolerance: 40
    },
    {
      name: "⚡ 双订阅聚合",
      type: "select",
      providers: ["01_primary", "02_beta"],
      proxies: ["DIRECT"],
      includeInEntry: false
    },
    {
      name: "🌐 仅 Beta",
      type: "select",
      providers: ["02_beta"],
      includeInEntry: false
    }
  ];
  project.customRuleProviders = [
    {
      name: "my_ai",
      behavior: "domain",
      format: "mrs",
      url: "https://example.com/my_ai.mrs",
      interval: 43200
    }
  ];
  project.rules.ruleProviders = [
    "  imp_extra:",
    "    type: http",
    "    behavior: classical",
    "    format: yaml",
    '    url: "https://example.com/imp_extra.yaml"',
    "    interval: 86400",
    "    header:",
    "      User-Agent:",
    '        - "clash-verge/v2.5.10"',
    '      Accept: ["*/*"]',
    "    path: ./ruleset/imp_extra.yaml"
  ].join("\n");
  project.rules.items = [
    { raw: "DOMAIN-SUFFIX,openai.com,🤖 AI 服务", source: "custom", modified: false },
    { raw: "RULE-SET,my_ai,💎 主订阅专线", source: "custom", modified: false },
    { raw: "RULE-SET,imp_extra,DIRECT", source: "imported", modified: false },
    { raw: "RULE-SET,private,DIRECT", source: "default", modified: false },
    { raw: "GEOIP,CN,DIRECT", source: "default", modified: false },
    { raw: MATCH_RULE, source: "default", modified: false }
  ];

  assert.deepEqual(validateProject(project).errors, []);

  // 确定性验证
  const s1 = buildOverrideScript(project, { now: FIXED_NOW });
  const s2 = buildOverrideScript(project, { now: FIXED_NOW_ISO });
  assert.equal(s1, s2, "固定 now 时 buildOverrideScript 输出必须完全一致");
  assert.ok(!s1.includes("</script"), "产物不得含 </script");

  const artifacts = buildArtifacts(project, { now: FIXED_NOW });
  assert.equal(artifacts.override, s1, "buildArtifacts.override 应等于 buildOverrideScript 输出");
  assert.equal(artifacts.meta.carrierProvider, "01_primary");

  // 模拟带自定义 hosts 与回环 DNS 的原生远程订阅对象
  const mockPrimaryProfile = {
    "mixed-port": 7890,
    mode: "rule",
    "unified-delay": true,
    "keep-alive-interval": 15,
    hosts: {
      "relay-hk.example.net": "dx-entry.example.cn",
      "relay-us.example.net": "ct-entry.example.cn"
    },
    dns: {
      enable: true,
      listen: "127.0.0.1:17879",
      "use-hosts": true,
      "proxy-server-nameserver": ["udp://127.0.0.1:17879"]
    },
    proxies: [
      { name: "HK 01", type: "ss", server: "relay-hk.example.net", port: 443, cipher: "aes-128-gcm", password: "dummy" },
      { name: "[Primary] HK 02", type: "ss", server: "relay-hk.example.net", port: 444, cipher: "aes-128-gcm", password: "dummy" },
      { name: "Landing-US", type: "trojan", server: "198.51.100.1", port: 443, password: "dummy", "dialer-proxy": "HK 01" },
      { name: "系统维护通知", type: "ss", server: "127.0.0.1", port: 1, cipher: "aes-128-gcm", password: "dummy" },
      { name: "剩余流量：800 GB", type: "ss", server: "127.0.0.1", port: 2, cipher: "aes-128-gcm", password: "dummy" }
    ],
    "proxy-groups": [{ name: "OldGroup", type: "select", proxies: ["DIRECT"] }],
    rules: ["MATCH,OldGroup"]
  };

  const origDnsSnapshot = JSON.parse(JSON.stringify(mockPrimaryProfile.dns));
  const origPsnArr = mockPrimaryProfile.dns["proxy-server-nameserver"];
  const sandbox = { console: { log() {}, warn() {}, error() {} } };
  vm.runInNewContext(s1 + "\nvar __res1 = main(__input, 'Primary');\nvar __res1Json = JSON.stringify(__res1);\nvar __res2 = main(__res1, 'Primary');\nvar __res2Json = JSON.stringify(__res2);", Object.assign(sandbox, {
    __input: mockPrimaryProfile
  }));

  const out = JSON.parse(JSON.stringify(sandbox.__res2));
  // 1) 原订阅 hosts / dns（回环 proxy-server-nameserver 已按 hosts 自动分流）/ unified-delay / keep-alive-interval 无损保留
  assert.deepEqual(origPsnArr, ["udp://127.0.0.1:17879"], "原输入 dns.proxy-server-nameserver 引用不得被原地修改");
  assert.equal(sandbox.__res1Json, sandbox.__res2Json, "重复执行 main(config) 必须严格幂等");
  assert.deepEqual(out.hosts, mockPrimaryProfile.hosts);
  assert.equal(out.dns.enable, origDnsSnapshot.enable);
  assert.equal(out.dns.listen, origDnsSnapshot.listen);
  assert.equal(out.dns["use-hosts"], origDnsSnapshot["use-hosts"]);
  assert.deepEqual(out.dns["proxy-server-nameserver"], DEFAULT_DNS_CN);
  assert.deepEqual(out.dns["proxy-server-nameserver-policy"], {
    "relay-hk.example.net": ["udp://127.0.0.1:17879"],
    "relay-us.example.net": ["udp://127.0.0.1:17879"]
  });
  assert.equal(out["unified-delay"], true);
  assert.equal(out["keep-alive-interval"], 15);

  // 2) 主订阅 proxies 按 prefix 幂等重命名、excludeFilter 排除维护节点、内部 dialer-proxy 更新
  assert.deepEqual(
    out.proxies.map((p) => p.name),
    ["[Primary] HK 01", "[Primary] HK 02", "[Primary] Landing-US", "[Primary] 剩余流量：800 GB"],
    "两次执行不得重复加 [Primary] 前缀，且自定义 excludeFilter 应生效"
  );
  assert.equal(out.proxies[2]["dialer-proxy"], "[Primary] HK 01", "主订阅内部 dialer-proxy 引用应同步加前缀");

  // 3) proxy-providers 不再重复包含 01_primary，包含其余订阅（含 Accept: */*）和 p_custom
  assert.equal(Object.prototype.hasOwnProperty.call(out["proxy-providers"], "01_primary"), false);
  assert.ok(out["proxy-providers"]["02_beta"]);
  assert.deepEqual(out["proxy-providers"]["02_beta"].header.Accept, ["*/*"]);
  assert.ok(out["proxy-providers"].p_custom);
  assert.equal(out["proxy-providers"].p_custom.type, "inline");
  assert.equal(out["proxy-providers"].p_custom.payload.length, 2);

  // 4) proxy-groups 语义检查
  const byName = new Map(out["proxy-groups"].map((g) => [g.name, g]));
  assert.equal(byName.get("🇭🇰 香港")["include-all"], true);
  assert.equal(byName.get("🇭🇰 香港")["include-all-providers"], undefined);
  assert.equal(byName.get("🌐 其他地区")["include-all"], true);
  assert.equal(byName.get("📊 机场信息")["include-all"], true);
  assert.equal(byName.get("🤖 AI 服务")["include-all"], true);

  const primaryOnly = byName.get("💎 主订阅专线");
  assert.equal(primaryOnly["include-all-proxies"], true);
  assert.equal(primaryOnly.use, undefined);
  assert.equal(primaryOnly.interval, 180);
  assert.equal(primaryOnly.tolerance, 40);

  const mixed = byName.get("⚡ 双订阅聚合");
  assert.equal(mixed["include-all-proxies"], true);
  assert.deepEqual(mixed.use, ["02_beta"]);
  assert.deepEqual(mixed.proxies, ["DIRECT"]);

  const betaOnly = byName.get("🌐 仅 Beta");
  assert.equal(betaOnly["include-all-proxies"], undefined);
  assert.deepEqual(betaOnly.use, ["02_beta"]);

  // 5) rule-providers 含 builtin + custom + imp_extra 嵌套头
  assert.ok(out["rule-providers"].private);
  assert.equal(out["rule-providers"].my_ai.interval, 43200);
  assert.deepEqual(out["rule-providers"].imp_extra.header["User-Agent"], ["clash-verge/v2.5.10"]);
  assert.deepEqual(out["rule-providers"].imp_extra.header.Accept, ["*/*"]);
  assert.equal(out.rules[out.rules.length - 1], MATCH_RULE);
});

test("buildOverrideScript：单主订阅且无自定义节点 / 无主订阅回退场景", () => {
  // A) 单主订阅 + 无其余订阅 + 无自定义节点 + infoGroup=false
  const single = defaultProject();
  single.providers = [{ id: "01_primary", name: "主订阅", url: "https://example.com/sub", prefix: "[Primary] " }];
  single.carrierProvider = "01_primary";
  single.infoGroup = false;
  const sSingle = buildOverrideScript(single, { now: FIXED_NOW });
  const sbA = { console: { log() {}, warn() {}, error() {} } };
  vm.runInNewContext(sSingle + "\nvar __out = main({ proxies: [{ name: 'HK 01', type: 'ss', server: '1.1.1.1', port: 443 }, { name: '剩余流量：10GB', type: 'ss', server: '1.1.1.1', port: 1 }], 'proxy-providers': { stale: {} } }, 'Primary');", sbA);
  const outA = JSON.parse(JSON.stringify(sbA.__out));
  assert.equal(outA["proxy-providers"], undefined, "无其余订阅与自定义节点时应清理旧 proxy-providers");
  assert.deepEqual(outA.proxies.map((p) => p.name), ["[Primary] HK 01"], "infoGroup=false 时默认词表应过滤信息节点");

  // B) 未指定主订阅直接调用 buildOverrideScript：回退到 include-all-providers 与 proxies=[]
  const noCarrier = sampleRaw();
  delete noCarrier.carrierProvider;
  const sNoCarrier = buildOverrideScript(noCarrier, { now: FIXED_NOW });
  const sbB = { console: { log() {}, warn() {}, error() {} } };
  vm.runInNewContext(sNoCarrier + "\nvar __out = main({ proxies: [{ name: 'stale', type: 'ss', server: '1.1.1.1', port: 1 }] }, 'Profile');", sbB);
  const outB = JSON.parse(JSON.stringify(sbB.__out));
  assert.deepEqual(outB.proxies, []);
  assert.equal(Object.keys(outB["proxy-providers"]).length, 5, "4 订阅 + p_custom");
  assert.equal(outB["proxy-groups"][1]["include-all-providers"], true);
});

test("CLI gen：设了 carrierProvider 自动输出 forge-override.js（以及 --override 强制输出）", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mihomo-forge-cli-override-"));
  try {
    const pFile = path.join(tmpDir, "proj.json");
    const out1 = path.join(tmpDir, "out1");
    const out2 = path.join(tmpDir, "out2");
    const proj = sampleRaw();
    proj.carrierProvider = "01_alpha";
    fs.writeFileSync(pFile, JSON.stringify(proj), "utf8");

    const stdout1 = execFileSync(process.execPath, [path.join(ROOT, "src", "cli.mjs"), "gen", pFile, "-o", out1], { encoding: "utf8" });
    assert.ok(stdout1.includes("carrier: 01_alpha"));
    assert.ok(stdout1.includes("forge-override.js"));
    assert.ok(fs.existsSync(path.join(out1, "forge-override.js")));

    execFileSync(process.execPath, [path.join(ROOT, "src", "cli.mjs"), "gen", "--sample", "--override", "-o", out2], { encoding: "utf8" });
    assert.ok(fs.existsSync(path.join(out2, "forge-override.js")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("buildOverrideScript：回环 proxy-server-nameserver 自动按 hosts 动态分流与边界场景", () => {
  const project = sampleRaw();
  project.providers[0].id = "01_primary";
  project.carrierProvider = "01_primary";
  const scriptText = buildOverrideScript(project, { now: FIXED_NOW });

  const runOverride = (input) => {
    const sb = { console: { log() {}, warn() {}, error() {} } };
    vm.runInNewContext(scriptText + "\nvar __out = main(__input, 'TEST');", Object.assign(sb, { __input: input }));
    return JSON.parse(JSON.stringify(sb.__out));
  };

  // 1) 自定义 hosts 风格：已覆盖与未覆盖 CNAME 目标、IP 目标、以及已有同名 policy 保留
  const customHostsProfile = {
    hosts: {
      "node-a.relay.example.com": "edge1.cdn-relay.example.net",
      "node-b.relay.example.com": "edge2.cdn-relay.example.org",
      "c.local": "10.0.0.1"
    },
    dns: {
      enable: true,
      "enhanced-mode": "fake-ip",
      nameserver: ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"],
      "fake-ip-filter": ["+.cdn-relay.example.net"],
      "proxy-server-nameserver": ["udp://127.0.0.1:7874"],
      "proxy-server-nameserver-policy": {
        "node-a.relay.example.com": ["udp://127.0.0.1:9999"]
      }
    },
    proxies: [{ name: "HK 01", type: "ss", server: "node-a.relay.example.com", port: 443 }]
  };
  const out1 = runOverride(customHostsProfile);
  assert.deepEqual(out1.dns["proxy-server-nameserver"], ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]);
  assert.deepEqual(out1.dns["proxy-server-nameserver-policy"], {
    "node-a.relay.example.com": ["udp://127.0.0.1:9999"],
    "node-b.relay.example.com": ["udp://127.0.0.1:7874"],
    "c.local": ["udp://127.0.0.1:7874"]
  }, "已有 policy 条目必须保留，新增 hosts 键自动走原回环 DNS");
  assert.deepEqual(
    out1.dns["fake-ip-filter"],
    ["+.cdn-relay.example.net", "edge2.cdn-relay.example.org"],
    "已由 +.cdn-relay.example.net 覆盖的目标不重复追加；未覆盖域名自动追加；IP 不追加"
  );

  // 2) 非回环 proxy-server-nameserver：保持 config.dns 原封不动，不生成 policy
  const cleanDnsProfile = {
    hosts: { "a.example.com": "b.example.net" },
    dns: {
      enable: true,
      "proxy-server-nameserver": ["https://223.5.5.5/dns-query"]
    },
    proxies: [{ name: "HK 01", type: "ss", server: "a.example.com", port: 443 }]
  };
  const out2 = runOverride(cleanDnsProfile);
  assert.deepEqual(out2.dns, {
    enable: true,
    "proxy-server-nameserver": ["https://223.5.5.5/dns-query"]
  });

  // 3) 无 hosts + 无 nameserver，仅 default-nameserver + IPv6 回环 udp://[::1]:7874
  const noHostsProfile = {
    dns: {
      enable: true,
      "default-nameserver": ["223.5.5.5"],
      "proxy-server-nameserver": ["udp://[::1]:7874"]
    },
    proxies: [{ name: "HK 01", type: "ss", server: "1.1.1.1", port: 443 }]
  };
  const out3 = runOverride(noHostsProfile);
  assert.deepEqual(out3.dns["proxy-server-nameserver"], ["223.5.5.5"]);
  assert.equal(out3.dns["proxy-server-nameserver-policy"], undefined);

  // 4) fake-ip-filter-mode=whitelist 时不自动追加 hosts 映射目标到 fake-ip-filter
  const whitelistProfile = {
    hosts: { "node-b.relay.example.com": "edge2.cdn-relay.example.org" },
    dns: {
      enable: true,
      "enhanced-mode": "fake-ip",
      "fake-ip-filter-mode": "whitelist",
      "fake-ip-filter": ["+.google.com"],
      nameserver: ["https://223.5.5.5/dns-query"],
      "proxy-server-nameserver": ["udp://127.0.0.1:7874"]
    },
    proxies: [{ name: "HK 01", type: "ss", server: "node-b.relay.example.com", port: 443 }]
  };
  const out4 = runOverride(whitelistProfile);
  assert.deepEqual(out4.dns["proxy-server-nameserver-policy"], {
    "node-b.relay.example.com": ["udp://127.0.0.1:7874"]
  });
  assert.deepEqual(out4.dns["fake-ip-filter"], ["+.google.com"], "whitelist 模式不得改写 fake-ip-filter");
});

test("inspectSubscriptionPayload：自动识别自定义 hosts+回环DNS、普通 YAML 与 Base64 订阅", () => {
  // 1) 含 hosts + dns.proxy-server-nameserver 回环的 Clash YAML
  const customHostsYaml = [
    "hosts:",
    "  edge1.sub.example.test: entry1.relay-cdn.example.net",
    "  edge2.sub.example.test: 10.20.30.40",
    "dns:",
    "  enable: true",
    "  proxy-server-nameserver:",
    "    - udp://127.0.0.1:7874",
    "proxies:",
    "  - { name: '🇭🇰 香港 01', type: ss, server: edge1.sub.example.test, port: 443, cipher: aes-128-gcm, password: p }",
    "  - { name: '🇯🇵 日本 01', type: trojan, server: edge2.sub.example.test, port: 443, password: p }"
  ].join("\n");
  const r1 = inspectSubscriptionPayload(customHostsYaml);
  assert.equal(r1.nodes.length, 2);
  assert.deepEqual(r1.nodes.map((n) => n.name), ["🇭🇰 香港 01", "🇯🇵 日本 01"]);
  assert.deepEqual(r1.hosts, {
    "edge1.sub.example.test": "entry1.relay-cdn.example.net",
    "edge2.sub.example.test": "10.20.30.40"
  });
  assert.equal(r1.hostsCount, 2);
  assert.equal(r1.hasLoopbackProxyDns, true);
  assert.equal(r1.hasCustomHosts, true);
  assert.equal(r1.protocolCounts.ss, 1);
  assert.equal(r1.protocolCounts.trojan, 1);

  // 2) 普通 Clash YAML（无 hosts）
  const plainYaml = [
    "proxies:",
    "  - { name: '🇸🇬 新加坡 01', type: vless, server: sg.example.com, port: 443, uuid: 11111111-1111-1111-1111-111111111111 }"
  ].join("\n");
  const r2 = inspectSubscriptionPayload(plainYaml);
  assert.equal(r2.nodes.length, 1);
  assert.equal(r2.hostsCount, 0);
  assert.equal(r2.hasLoopbackProxyDns, false);
  assert.equal(r2.hasCustomHosts, false);
  assert.equal(r2.protocolCounts.vless, 1);

  // 3) Base64 分享链接订阅
  const rawLinks = [
    "ss://YWVzLTEyOC1nY206cGFzcw@hk.example.com:443#%E9%A6%99%E6%B8%AF%20A",
    "trojan://pass@jp.example.com:443#%E6%97%A5%E6%9C%AC%20B"
  ].join("\n");
  const b64 = Buffer.from(rawLinks, "utf8").toString("base64");
  const r3 = inspectSubscriptionPayload(b64);
  assert.equal(r3.nodes.length, 2);
  assert.deepEqual(r3.nodes.map((n) => n.name), ["香港 A", "日本 B"]);
  assert.equal(r3.hasCustomHosts, false);
  assert.equal(r3.hostsCount, 0);
});

test("extraHosts 多自定义 hosts 并存：归一化、校验、forge-override.js 与 buildFullConfig mihomo 输出", () => {
  // 1) 非法 extraHosts 校验拦截
  const bad = sampleRaw();
  bad.providers[0].extraHosts = "not-an-object";
  const vBad1 = validateProject(bad);
  assert.ok(vBad1.errors.some((e) => /extraHosts/.test(e)));

  const bad2 = sampleRaw();
  bad2.providers[0].extraHosts = { "good.test": "" };
  const vBad2 = validateProject(bad2);
  assert.ok(vBad2.errors.some((e) => /extraHosts/.test(e)));

  const bad3 = sampleRaw();
  bad3.providers[0].extraHosts = { "good.test": 123 };
  const vBad3 = validateProject(bad3);
  assert.ok(vBad3.errors.some((e) => /extraHosts/.test(e)));

  // 2) 多份自定义 hosts 共存：01_primary 为主订阅，02_secondary 带 extraHosts
  const dual = sampleRaw();
  dual.providers = [
    { id: "01_primary", name: "主订阅", url: "https://sub1.example.test/sub", prefix: "[S1] " },
    {
      id: "02_secondary",
      name: "副订阅",
      url: "https://sub2.example.test/sub",
      prefix: "[S2] ",
      extraHosts: {
        "node-a.relay.example.com": "should-not-overwrite-carrier.net",
        "b.sub2.example.com": "relay2.sub2-cdn.example.org",
        "c.sub2.example.com": "10.8.0.2"
      }
    }
  ];
  dual.carrierProvider = "01_primary";

  const vDual = validateProject(dual);
  assert.equal(vDual.errors.length, 0);

  const overrideJs = buildOverrideScript(dual, { now: FIXED_NOW });
  assert.ok(overrideJs.includes("FORGE_EXTRA_HOSTS") && overrideJs.includes("forgeMergeExtraHosts"));

  const runOverride = (input) => {
    const sb = { console: { log() {}, warn() {}, error() {} } };
    vm.runInNewContext(overrideJs + "\nvar __out = main(__input, 'DUAL_HOSTS');", Object.assign(sb, { __input: input }));
    return JSON.parse(JSON.stringify(sb.__out));
  };

  const carrierProfile = {
    hosts: { "node-a.relay.example.com": "primary.carrier.example.net" },
    dns: {
      enable: true,
      "enhanced-mode": "fake-ip",
      nameserver: ["https://223.5.5.5/dns-query"],
      "fake-ip-filter": ["+.carrier.example.net"],
      "proxy-server-nameserver": ["udp://127.0.0.1:7874"]
    },
    proxies: [{ name: "HK 01", type: "ss", server: "node-a.relay.example.com", port: 443 }]
  };

  const outOnce = runOverride(carrierProfile);
  assert.equal(outOnce.hosts["node-a.relay.example.com"], "primary.carrier.example.net", "主订阅原有 hosts 优先于附加 extraHosts");
  assert.equal(outOnce.hosts["b.sub2.example.com"], "relay2.sub2-cdn.example.org");
  assert.equal(outOnce.hosts["c.sub2.example.com"], "10.8.0.2");
  assert.deepEqual(outOnce.dns["proxy-server-nameserver"], ["https://223.5.5.5/dns-query"]);
  assert.deepEqual(outOnce.dns["proxy-server-nameserver-policy"], {
    "node-a.relay.example.com": ["udp://127.0.0.1:7874"],
    "b.sub2.example.com": ["udp://127.0.0.1:7874"],
    "c.sub2.example.com": ["udp://127.0.0.1:7874"]
  }, "合并后的 hosts 全部自动接入原回环 DNS policy");
  assert.deepEqual(
    outOnce.dns["fake-ip-filter"],
    ["+.carrier.example.net", "relay2.sub2-cdn.example.org"],
    "第 2 份订阅域名目标追加到 fake-ip-filter；已被主订阅通配覆盖或纯 IP 的不追加"
  );

  // 幂等性验证：二次执行不得重复追加
  const outTwice = runOverride(outOnce);
  assert.deepEqual(outTwice.dns["fake-ip-filter"], outOnce.dns["fake-ip-filter"]);
  assert.deepEqual(outTwice.dns["proxy-server-nameserver-policy"], outOnce.dns["proxy-server-nameserver-policy"]);

  // 3) buildFullConfig(mihomo)：自动生成 hosts 段与 use-hosts: true
  const dualMihomo = JSON.parse(JSON.stringify(dual));
  dualMihomo.fullConfig = { base: "mihomo", tun: false };
  const fullMihomo = buildFullConfig(dualMihomo, { now: FIXED_NOW });
  assert.ok(fullMihomo.includes("use-hosts: true"));
  assert.ok(fullMihomo.includes("\nhosts:\n"));
  assert.ok(fullMihomo.includes("b.sub2.example.com") && fullMihomo.includes("relay2.sub2-cdn.example.org"));
  assert.ok(fullMihomo.includes("c.sub2.example.com") && fullMihomo.includes("10.8.0.2"));
});

test("JSON 订阅、anytls:// 分享链接、专属 DoH 自动探测与公共 DNS 防误报", () => {
  // 1) 工具函数行为断言
  assert.equal(isIpLiteral("223.5.5.5"), true);
  assert.equal(isIpLiteral("192.168.1.0/24"), true);
  assert.equal(isIpLiteral("2001:db8::1"), true);
  assert.equal(isIpLiteral("any.node.example.com"), false);
  assert.equal(isLoopbackDnsServer("udp://127.0.0.1:7874"), true);
  assert.equal(isLoopbackDnsServer("udp://[::1]:7874"), true);
  assert.equal(isLoopbackDnsServer("https://doh.alpha.example.com/dns-query"), false);
  assert.equal(extractDnsServerHost("https://doh.alpha.example.com/dns-query/tok64#DIRECT"), "doh.alpha.example.com");
  assert.equal(extractDnsServerHost("tls://dns.example.net:853"), "dns.example.net");
  assert.equal(extractDnsServerHost("https://223.5.5.5/dns-query"), "");
  assert.equal(extractDnsServerHost("system"), "");
  assert.equal(extractDnsServerHost("dhcp://en0"), "");

  // 2) JSON 格式的 Clash 订阅（全 anytls + 单入口 SNI 分流 + 专属 DoH）
  const jsonSub = JSON.stringify({
    "allow-lan": false,
    "mixed-port": 1080,
    mode: "rule",
    dns: {
      enable: true,
      "default-nameserver": ["223.5.5.5", "119.29.29.29"],
      nameserver: ["https://doh.alpha.example.com/dns-query/tok64hex"],
      "proxy-server-nameserver": ["https://doh.alpha.example.com/dns-query/tok64hex"]
    },
    proxies: [
      {
        name: "🇭🇰 香港 01",
        type: "anytls",
        server: "any.node.example.com",
        port: 18443,
        password: "pw-1",
        sni: "www.hk-carrier.example.net",
        "skip-cert-verify": true,
        udp: true
      },
      {
        name: "🇯🇵 日本 01",
        type: "anytls",
        server: "any.node.example.com",
        port: 18443,
        password: "pw-1",
        sni: "www.jp-carrier.example.net",
        "skip-cert-verify": true,
        udp: true
      }
    ],
    "rule-providers": {
      extra_cn: {
        type: "http",
        behavior: "domain",
        format: "yaml",
        url: "https://rules.example.com/cn.yaml",
        interval: 86400
      }
    },
    rules: [
      "DOMAIN,doh.alpha.example.com,DIRECT",
      "DOMAIN-SUFFIX,cn,DIRECT",
      "MATCH,PROXY"
    ]
  });

  const inspected = inspectSubscriptionPayload(jsonSub);
  assert.equal(inspected.nodeCount, 2);
  assert.deepEqual(inspected.nodes.map((n) => n.name), ["🇭🇰 香港 01", "🇯🇵 日本 01"]);
  assert.equal(inspected.protocolCounts.anytls, 2);
  assert.equal(inspected.hasLoopbackProxyDns, false);
  assert.equal(inspected.hasCustomHosts, false);
  assert.equal(inspected.hasCustomProxyDns, true);
  assert.equal(inspected.proxyDnsCount, 1);
  assert.deepEqual(inspected.proxyDnsPolicy, {
    "any.node.example.com": ["https://doh.alpha.example.com/dns-query/tok64hex"]
  });
  assert.deepEqual(inspected.proxyDnsDirectDomains, ["doh.alpha.example.com"]);

  const yamlNodes = parseClashYamlNodes(jsonSub);
  assert.equal(yamlNodes.errors.length, 0);
  assert.equal(yamlNodes.nodes.length, 2);
  assert.equal(yamlNodes.nodes[0].sni, "www.hk-carrier.example.net");
  assert.equal(yamlNodes.nodes[0]["skip-cert-verify"], true);

  const importedNodes = parseNodeImportText(jsonSub);
  assert.equal(importedNodes.nodes.length, 2);
  assert.deepEqual(extractNodeNamesFromText(jsonSub), ["🇭🇰 香港 01", "🇯🇵 日本 01"]);

  const parsedRules = parseImportedRules(jsonSub);
  assert.deepEqual(parsedRules.rules, [
    "DOMAIN,doh.alpha.example.com,DIRECT",
    "DOMAIN-SUFFIX,cn,DIRECT",
    "MATCH,PROXY"
  ]);
  assert.equal(parsedRules.ruleProviders.length, 1);
  assert.equal(parsedRules.ruleProviders[0].name, "extra_cn");

  // 3) anytls:// 分享链接解析与校验
  const linkRes = parseShareLinks(
    "anytls://my-pass@edge.example.com:18443?sni=edge.example.net&fp=chrome&alpn=h2,http/1.1&insecure=1#AnyHK"
  );
  assert.equal(linkRes.errors.length, 0);
  assert.deepEqual(linkRes.nodes[0], {
    name: "AnyHK",
    type: "anytls",
    server: "edge.example.com",
    port: 18443,
    password: "my-pass",
    udp: true,
    sni: "edge.example.net",
    "client-fingerprint": "chrome",
    alpn: ["h2", "http/1.1"],
    "skip-cert-verify": true
  });

  const projWithAnytls = sampleRaw();
  projWithAnytls.customNodes = [linkRes.nodes[0]];
  const vAnytls = validateProject(projWithAnytls);
  assert.deepEqual(vAnytls.errors, []);
  assert.ok(!vAnytls.warnings.some((w) => w.includes("anytls")), "anytls 不应再触发未知协议 warning");

  // 4) 公共 DNS 不应误触发 hasCustomProxyDns
  const publicDnsYaml = [
    "dns:",
    "  enable: true",
    "  proxy-server-nameserver:",
    "    - https://223.5.5.5/dns-query",
    "    - https://doh.pub/dns-query",
    "    - https://dns.alidns.com/dns-query",
    "    - tls://8.8.8.8",
    "    - 223.5.5.5",
    "    - system",
    "proxies:",
    "  - { name: 'HK', type: ss, server: edge.example.com, port: 443, cipher: aes-128-gcm, password: a }"
  ].join("\n");
  const pubInspect = inspectSubscriptionPayload(publicDnsYaml);
  assert.equal(pubInspect.hasCustomProxyDns, false);
  assert.equal(pubInspect.proxyDnsCount, 0);
  assert.deepEqual(pubInspect.proxyDnsPolicy, {});
  assert.deepEqual(pubInspect.proxyDnsDirectDomains, []);
});

test("extraProxyDns 校验、主副订阅合并（hosts + 专属 DoH）、forge-override.js 幂等性与 buildFullConfig(mihomo)", () => {
  // 1) 非法 extraProxyDns 校验拦截
  const bad1 = sampleRaw();
  bad1.providers[0].extraProxyDns = "invalid";
  assert.ok(validateProject(bad1).errors.some((e) => e.includes("extraProxyDns")));

  const bad2 = sampleRaw();
  bad2.providers[0].extraProxyDns = { " ": ["https://doh.example.com/dns-query"] };
  assert.ok(validateProject(bad2).errors.some((e) => e.includes("extraProxyDns")));

  const bad3 = sampleRaw();
  bad3.providers[0].extraProxyDns = { "a.example.com": "" };
  assert.ok(validateProject(bad3).errors.some((e) => e.includes("extraProxyDns")));

  const bad4 = sampleRaw();
  bad4.providers[0].extraProxyDns = { "a.example.com": [] };
  assert.ok(validateProject(bad4).errors.some((e) => e.includes("extraProxyDns")));

  const bad5 = sampleRaw();
  bad5.providers[0].extraProxyDns = { "a.example.com": 123 };
  assert.ok(validateProject(bad5).errors.some((e) => e.includes("extraProxyDns")));

  // 2) 主订阅（自定义 hosts + 回环 DNS）+ 副订阅（extraProxyDns 专属 DoH）整合
  const combined = sampleRaw();
  combined.providers = [
    { id: "01_primary", name: "主订阅", url: "https://sub1.example.test/sub", prefix: "[S1] " },
    {
      id: "02_doh",
      name: "DoH 订阅",
      url: "https://sub2.example.test/sub",
      prefix: "[S2] ",
      extraProxyDns: {
        "any.node.example.com": ["https://doh.alpha.example.com/dns-query/tok64hex"],
        "node-a.relay.example.com": ["https://should-not-override-carrier.example.com/dns-query"]
      }
    }
  ];
  combined.carrierProvider = "01_primary";

  const vCombined = validateProject(combined);
  assert.deepEqual(vCombined.errors, []);

  const overrideJs = buildOverrideScript(combined, { now: FIXED_NOW });
  assert.ok(overrideJs.includes("FORGE_EXTRA_PROXY_DNS") && overrideJs.includes("forgeMergeExtraProxyDns"));

  const runWithJs = (script, input) => {
    const sb = { console: { log() {}, warn() {}, error() {} } };
    vm.runInNewContext(script + "\nvar __out = main(__input, 'DOH_MERGE');", Object.assign(sb, { __input: clone(input) }));
    return JSON.parse(JSON.stringify(sb.__out));
  };

  const carrierInput = {
    hosts: {
      "node-a.relay.example.com": "edge1.cdn-relay.example.net"
    },
    dns: {
      enable: true,
      "enhanced-mode": "fake-ip",
      nameserver: ["https://223.5.5.5/dns-query"],
      "proxy-server-nameserver": ["udp://127.0.0.1:7874"]
    },
    proxies: [
      { name: "HK 01", type: "ss", server: "node-a.relay.example.com", port: 443 }
    ],
    rules: ["MATCH,DIRECT"]
  };

  const out1 = runWithJs(overrideJs, carrierInput);
  assert.deepEqual(out1.dns["proxy-server-nameserver"], ["https://223.5.5.5/dns-query"]);
  assert.deepEqual(out1.dns["proxy-server-nameserver-policy"], {
    "node-a.relay.example.com": ["udp://127.0.0.1:7874"],
    "any.node.example.com": ["https://doh.alpha.example.com/dns-query/tok64hex"]
  }, "主订阅回环策略优先保留，同时合并副订阅专属 DoH 策略");
  assert.deepEqual(out1.dns["default-nameserver"], DEFAULT_BOOTSTRAP_DNS, "缺失 default-nameserver 时应自动补齐引导 DNS");
  assert.equal(out1.rules[0], "DOMAIN,doh.alpha.example.com,DIRECT", "规则顶部必须自动补全 DoH 直连防回环");

  // 二次执行幂等性检查
  const out2 = runWithJs(overrideJs, out1);
  assert.deepEqual(out2.rules, out1.rules);
  assert.deepEqual(out2.dns["proxy-server-nameserver-policy"], out1.dns["proxy-server-nameserver-policy"]);
  assert.deepEqual(out2.dns["default-nameserver"], out1.dns["default-nameserver"]);

  // 3) 专属 DoH 订阅作为主订阅自身时，原订阅自带的 DOMAIN,<doh>,DIRECT 在覆写后应保留
  const carrierDohOnly = sampleRaw();
  carrierDohOnly.providers = [
    { id: "01_doh", name: "DoH 主订阅", url: "https://sub-doh.example.test/sub", prefix: "[DOH] " }
  ];
  carrierDohOnly.carrierProvider = "01_doh";
  const dohCarrierJs = buildOverrideScript(carrierDohOnly, { now: FIXED_NOW });
  const dohCarrierProfile = {
    dns: {
      enable: true,
      "default-nameserver": ["223.5.5.5"],
      "proxy-server-nameserver": ["https://doh.alpha.example.com/dns-query/tok64hex"]
    },
    proxies: [{ name: "HK 01", type: "anytls", server: "any.node.example.com", port: 18443 }],
    rules: ["DOMAIN,doh.alpha.example.com,DIRECT", "DOMAIN-SUFFIX,cn,DIRECT", "MATCH,PROXY"]
  };
  const dohOut1 = runWithJs(dohCarrierJs, dohCarrierProfile);
  assert.equal(dohOut1.rules[0], "DOMAIN,doh.alpha.example.com,DIRECT");
  const dohOut2 = runWithJs(dohCarrierJs, dohOut1);
  assert.equal(
    dohOut2.rules.filter((r) => r === "DOMAIN,doh.alpha.example.com,DIRECT").length,
    1,
    "二次执行不应重复插入主订阅 DoH 直连规则"
  );

  // 4) buildFullConfig(mihomo) 渲染与 YAML 解析合法性
  const fullProj = clone(combined);
  fullProj.fullConfig = { base: "mihomo", tun: false };
  const fullYaml = buildFullConfig(fullProj, { now: FIXED_NOW });
  const parsedYaml = parseYaml(fullYaml);
  assert.deepEqual(parsedYaml.dns["default-nameserver"], DEFAULT_BOOTSTRAP_DNS);
  assert.deepEqual(parsedYaml.dns["proxy-server-nameserver-policy"], {
    "any.node.example.com": ["https://doh.alpha.example.com/dns-query/tok64hex"],
    "node-a.relay.example.com": ["https://should-not-override-carrier.example.com/dns-query"]
  });
  assert.equal(parsedYaml.rules[0], "DOMAIN,doh.alpha.example.com,DIRECT");
});

test("buildFullConfig（mihomo）：sniffer 补齐 Steam CM TLS 端口段且 fake-ip-filter 含 12 条国内 Steam CDN 通配（不含海外 steamcontent）", () => {
  const expectedSteamCnCdn = [
    "+.dl.eccdnx.com",
    "+.clngaa.com",
    "+.cyngaa.com",
    "+.nsclouds.cn",
    "+.pphimalayanrt.com",
    "+.dl.bscstorage.net",
    "+.st.dl.pinyuncloud.com",
    "+.ksyna.com",
    "+.queniujq.cn",
    "+.8686c.com",
    "+.tnkjmec.com",
    "+.steamchina.com"
  ];
  assert.deepEqual(DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER, expectedSteamCnCdn);

  const fullYaml = buildFullConfig(defaultProject(), { now: FIXED_NOW, base: "mihomo" });
  const doc = parseYaml(fullYaml);

  assert.equal(doc.sniffer.enable, true);
  assert.deepEqual(doc.sniffer.sniff.HTTP, {
    ports: [80, "8080-8880"],
    "override-destination": true
  });
  assert.deepEqual(doc.sniffer.sniff.TLS, {
    ports: [443, 8443, "27017-27039"]
  });
  assert.equal(doc.sniffer.sniff.TLS["override-destination"], undefined);
  assert.deepEqual(doc.sniffer.sniff.QUIC, {
    ports: [443, 8443]
  });

  const filters = doc.dns["fake-ip-filter"];
  assert.deepEqual(filters, DEFAULT_FAKE_IP_FILTER);
  for (const baseEntry of ["*.lan", "*.local", "*.localhost", "+.xboxlive.com", "+.push.apple.com"]) {
    assert.ok(filters.includes(baseEntry), `原有 fake-ip-filter 条目不得丢失: ${baseEntry}`);
  }
  for (const cdn of expectedSteamCnCdn) {
    assert.ok(filters.includes(cdn), `fake-ip-filter 缺少国内 Steam CDN 条目: ${cdn}`);
  }
  for (const forbidden of ["alibaba.cdn.steampipe.steamcontent.com", "+.steamcontent.com", "*.steamcontent.com", "steamcontent.com"]) {
    assert.ok(!filters.includes(forbidden), `fake-ip-filter 禁止加入海外 Steam CDN 域名: ${forbidden}`);
  }
});

// ============================================================
// 深度审计 27 项 Bug 回归测试（引擎 / 导入 / 节点 / 类型契约 / CLI）
// ============================================================

test("审计回归 #1/#2/#17/#18：安全转义（JS 注释注入、YAML 键与空对象、IPv6 DNS、domain: CNAME）", () => {
  // #1: buildOverrideScript 剥离 carrier name/prefix 中的换行防 JS 注入，且校验拦截 prefix 换行
  const pInj = defaultProject();
  pInj.providers = [{ id: "p1", name: "MySub\nthrow new Error('INJECTED')", url: "https://a.example/sub", prefix: "[A]\n" }];
  pInj.carrierProvider = "p1";
  assert.ok(validateProject(pInj).errors.some((e) => e.includes("prefix 不得包含换行")));
  const overrideJs = buildOverrideScript(pInj, { now: FIXED_NOW });
  assert.doesNotThrow(() => new vm.Script(overrideJs), "生成的 forge-override.js 必须是合法 JS");

  // #2: customNodes 特殊键名安全转义 + 空对象保留 {}
  const pNode = defaultProject();
  pNode.customNodes = [{
    name: "n1",
    type: "vless",
    server: "1.2.3.4",
    port: 443,
    uuid: "11111111-1111-1111-1111-111111111111",
    advanced: {
      "ws-opts": { headers: { "X-Bad: key": "v", true: "yes", "123": "num" } },
      "empty-map": {}
    }
  }];
  assert.deepEqual(validateProject(pNode).errors, []);
  const mergeDoc = parseYaml(buildMerge(pNode, { now: FIXED_NOW }));
  const renderedNode = mergeDoc["proxy-providers"].p_custom.payload[0];
  assert.equal(renderedNode["ws-opts"].headers["X-Bad: key"], "v");
  assert.equal(renderedNode["ws-opts"].headers["true"], "yes");
  assert.equal(renderedNode["ws-opts"].headers["123"], "num");
  assert.deepEqual(renderedNode["empty-map"], {});

  // #17: [IPv6]:port DNS 服务器必须加引号防 YAML 语法错误
  const pV6 = defaultProject();
  pV6.fullConfig = { base: "mihomo", tun: false, dnsCn: ["[2400:3200::1]:53", "https://doh.pub/dns-query"] };
  assert.deepEqual(validateProject(pV6).errors, []);
  const v6Doc = parseYaml(buildFullConfig(pV6, { now: FIXED_NOW }));
  assert.equal(v6Doc.dns["proxy-server-nameserver"][0], "[2400:3200::1]:53");

  // #18 & #9: isIpLiteral 不把 domain: CNAME 误判为 IP，buildFullConfig(mihomo) 补齐 default-nameserver 与 CNAME fake-ip-filter
  assert.equal(isIpLiteral("domain:real-cdn.example.com"), false);
  assert.equal(isIpLiteral("2001:db8::1"), true);
  const pDns = defaultProject();
  pDns.fullConfig = { base: "mihomo", tun: true };
  pDns.providers = [{
    id: "p1",
    name: "A",
    url: "https://a.example/sub",
    prefix: "[A] ",
    extraHosts: { "entry.a.example": "domain:cdn.real.example" }
  }];
  const dnsDoc = parseYaml(buildFullConfig(pDns, { now: FIXED_NOW }));
  assert.deepEqual(dnsDoc.dns["default-nameserver"], DEFAULT_BOOTSTRAP_DNS);
  assert.ok(dnsDoc.dns["fake-ip-filter"].includes("cdn.real.example"));
  assert.ok(!dnsDoc.dns["fake-ip-filter"].includes("domain:cdn.real.example"));

  // buildOverrideScript 同样剥离 domain: 前缀补入 fake-ip-filter
  pDns.carrierProvider = "p1";
  const ovScript = buildOverrideScript(pDns, { now: FIXED_NOW });
  const sandbox = { console: { log() {}, warn() {} } };
  vm.runInNewContext(ovScript + "\n__res = main(__cfg, 'test');", Object.assign(sandbox, {
    __cfg: {
      hosts: { "entry.a.example": "domain:cdn.real.example" },
      dns: { "enhanced-mode": "fake-ip", "proxy-server-nameserver": ["127.0.0.1:7874"], "fake-ip-filter": [] },
      proxies: [{ name: "HK", type: "ss", server: "entry.a.example", port: 443, cipher: "aes-128-gcm", password: "pw" }]
    }
  }));
  assert.ok(sandbox.__res.dns["fake-ip-filter"].includes("cdn.real.example"));
});

test("审计回归 #10/#11/#16/#21/#22：规则解析与校验边界、反引号 unionExcludeFilter、节点端口/重名校验", () => {
  // #10: FINAL、小写 match、含双引号自定义组名作为 MATCH 目标均可通过 buildFullConfig 自检
  for (const rawMatch of ["FINAL,DIRECT", "match,DIRECT"]) {
    const p = defaultProject();
    p.rules.items[p.rules.items.length - 1] = { raw: rawMatch, source: "custom" };
    assert.deepEqual(validateProject(p).errors, []);
    assert.ok(parseYaml(buildFullConfig(p, { now: FIXED_NOW })).rules.at(-1) === rawMatch);
  }
  const pQuote = defaultProject();
  pQuote.customGroups = [{ name: 'My "VIP" Group', type: "select", proxies: ["DIRECT"] }];
  pQuote.rules.items[pQuote.rules.items.length - 1] = { raw: 'MATCH,My "VIP" Group', source: "custom" };
  assert.deepEqual(validateProject(pQuote).errors, []);
  assert.equal(parseYaml(buildFullConfig(pQuote, { now: FIXED_NOW })).rules.at(-1), 'MATCH,My "VIP" Group');

  // #11: regionRegex 含反引号 ` 时 unionExcludeFilter 仍生成可编译正则
  const pTick = defaultProject();
  pTick.regionRegex = { HK: "(?i)HK`(?i)香港" };
  assert.deepEqual(validateProject(pTick).errors, []);
  const tickMerge = parseYaml(buildMerge(pTick, { now: FIXED_NOW }));
  const otherGroup = tickMerge["proxy-groups"].find((g) => g.name === OTHER_GROUP_LABEL);
  const compiledOther = compileFilter(otherGroup["exclude-filter"]);
  assert.equal(compiledOther.test("HK 01"), true);
  assert.equal(compiledOther.test("香港 01"), true);
  assert.equal(compiledOther.test("Argentina 01"), false);

  // #16: IP-ASN / SRC-IP-ASN 允许 no-resolve，规则目标允许 PASS
  assert.ok(NO_RESOLVE_TYPES.includes("IP-ASN"));
  assert.ok(NO_RESOLVE_TYPES.includes("SRC-IP-ASN"));
  const pRules = defaultProject();
  pRules.rules.items.unshift(
    { raw: "IP-ASN,13335,DIRECT,no-resolve", source: "custom" },
    { raw: "SRC-IP-ASN,13335,DIRECT,no-resolve", source: "custom" },
    { raw: "DOMAIN,example.com,PASS", source: "custom" }
  );
  assert.deepEqual(validateProject(pRules).errors, []);

  // #21: splitRuleSegments 不因未配对单引号吞掉逗号
  const winPathRule = "PROCESS-PATH,C:\\Users\\O'Connor\\app.exe,DIRECT";
  const parsedWin = parseRuleLine(winPathRule);
  assert.equal(parsedWin.error, undefined);
  assert.equal(parsedWin.content, "C:\\Users\\O'Connor\\app.exe");
  assert.equal(parsedWin.target, "DIRECT");

  // #22: 小数字符串端口、重复自定义节点名、advanced.dialer-proxy 均被拦截
  const pBadNodes = defaultProject();
  pBadNodes.customNodes = [
    { name: "dup", type: "ss", server: "1.1.1.1", port: "443.5", cipher: "aes-128-gcm", password: "a" },
    { name: "dup", type: "ss", server: "2.2.2.2", port: 443, cipher: "aes-128-gcm", password: "b", advanced: { "dialer-proxy": "NO_SUCH_GROUP" } }
  ];
  const nodeErrs = validateProject(pBadNodes).errors;
  assert.ok(nodeErrs.some((e) => e.includes("port 非法")));
  assert.ok(nodeErrs.some((e) => e.includes("name 重复")));
  assert.ok(nodeErrs.some((e) => e.includes("dialer-proxy")));
});

test("审计回归 #5/#6/#7/#14/#22：分享链接 + 号保留、Go yaml.v3 同缩进列表、非法端口拦截与导入规则集边界", () => {
  // #6: SS SIP002 Base64 含 +、密码与节点名含 + 均完整保留
  const cred = "aes-256-gcm:a!>";
  const b64 = Buffer.from(cred, "utf8").toString("base64");
  assert.ok(b64.includes("+"));
  const ssRes = parseShareLinks(`ss://${b64}@1.2.3.4:8388#Disney+`);
  assert.deepEqual(ssRes.errors, []);
  assert.equal(ssRes.nodes[0].password, "a!>");
  assert.equal(ssRes.nodes[0].name, "Disney+");

  const trRes = parseShareLinks("trojan://pass+123@1.2.3.4:443?sni=a.com#US+1");
  assert.deepEqual(trRes.errors, []);
  assert.equal(trRes.nodes[0].password, "pass+123");
  assert.equal(trRes.nodes[0].name, "US+1");

  // #7: Go yaml.v3 0 缩进列表在 parseClashYamlNodes 与 inspectSubscriptionPayload 中正常解析
  const goYaml = [
    "proxies:",
    "- name: n1",
    "  type: vless",
    "  server: a.example.com",
    "  port: 443",
    "  alpn:",
    "  - h2",
    "  - http/1.1",
    "dns:",
    "  proxy-server-nameserver:",
    "  - 127.0.0.1:5353"
  ].join("\n");
  const parsedNodes = parseClashYamlNodes(goYaml);
  assert.deepEqual(parsedNodes.nodes[0].alpn, ["h2", "http/1.1"]);
  assert.equal(inspectSubscriptionPayload(goYaml).hasLoopbackProxyDns, true);

  // #22: parseClashYamlNodes 拦截非数字/越界/缺失端口
  const badPortYaml = "proxies:\n  - name: b1\n    type: ss\n    server: 1.1.1.1\n    port: abc\n  - name: b2\n    type: ss\n    server: 1.1.1.1\n    port: 99999\n";
  const badPortRes = parseClashYamlNodes(badPortYaml);
  assert.equal(badPortRes.nodes.length, 0);
  assert.equal(badPortRes.errors.length, 2);
  const soloNoPort = parseClashYamlNodes("name: solo\ntype: ss\nserver: 1.1.1.1\n");
  assert.equal(soloNoPort.nodes.length, 0);
  assert.equal(soloNoPort.errors.length, 1);

  // #14 & #5: 导入规则集遇 0 缩进注释、单行流式定义、含空格名称及 AND 嵌套 RULE-SET 均可正常导入并通过校验
  const impYaml = [
    "rule-providers:",
    "# top-level comment inside rule-providers",
    '  "Apple Rules": { type: http, behavior: domain, url: "https://example.com/apple.yaml", interval: 86400, header: { User-Agent: ["Clash"] } }',
    "rules:",
    "  # comment inside rules",
    "  - RULE-SET,Apple Rules,DIRECT",
    "  - AND,((RULE-SET,Apple Rules),(NETWORK,TCP)),DIRECT"
  ].join("\n");
  const parsedImp = parseImportedRules(impYaml);
  assert.equal(parsedImp.ruleProviders.length, 1);
  const mappedImp = mapImportedRules(parsedImp);
  assert.ok(mappedImp.ruleProviders.includes("imp_Apple_Rules:"));
  assert.ok(mappedImp.ruleProviders.includes('url: "https://example.com/apple.yaml"'));
  assert.equal(mappedImp.rules[0], "RULE-SET,imp_Apple_Rules,DIRECT");
  assert.equal(mappedImp.rules[1], "AND,((RULE-SET,imp_Apple_Rules),(NETWORK,TCP)),DIRECT");

  const pImp = defaultProject();
  pImp.rules.ruleProviders = mappedImp.ruleProviders;
  pImp.rules.items.unshift(
    { raw: mappedImp.rules[0], source: "imported" },
    { raw: mappedImp.rules[1], source: "imported" }
  );
  assert.deepEqual(validateProject(pImp).errors, []);

  // buildOverrideScript 正确解析流式与含嵌套流式对象的导入规则集
  const ovJs = buildOverrideScript(pImp, { now: FIXED_NOW });
  const ovBox = {};
  vm.runInNewContext(ovJs + "\n__rp = JSON.stringify(FORGE_RULE_PROVIDERS);", ovBox);
  const ovRp = JSON.parse(ovBox.__rp);
  assert.equal(ovRp.imp_Apple_Rules.url, "https://example.com/apple.yaml");
  assert.deepEqual(ovRp.imp_Apple_Rules.header, { "User-Agent": ["Clash"] });

  // 直接传入单行流式 ruleProviders 片段给 buildOverrideScript 也能正确解析
  const pFlowFrag = defaultProject();
  pFlowFrag.rules.ruleProviders = '  imp_flow: { type: http, behavior: domain, url: "https://example.com/flow.yaml", header: { User-Agent: ["Clash"] } }';
  const ovFlowBox = {};
  vm.runInNewContext(buildOverrideScript(pFlowFrag, { now: FIXED_NOW }) + "\n__rp = JSON.stringify(FORGE_RULE_PROVIDERS);", ovFlowBox);
  const ovFlowRp = JSON.parse(ovFlowBox.__rp);
  assert.equal(ovFlowRp.imp_flow.url, "https://example.com/flow.yaml");
  assert.deepEqual(ovFlowRp.imp_flow.header, { "User-Agent": ["Clash"] });
});

test("审计回归 #13/#24：engine.d.ts 导出契约、effectiveRegionOrder 双形态与 CLI --nikki 强制校验/写盘错误处理", async () => {
  // #13: effectiveRegionOrder 同时兼容 project 对象与 regionOrder 数组
  assert.deepEqual(effectiveRegionOrder(["US", "JP"]).slice(0, 2), ["US", "JP"]);
  assert.deepEqual(effectiveRegionOrder({ regionOrder: ["JP", "US"] }).slice(0, 2), ["JP", "US"]);

  // #13: engine.mjs 与 web/src/engine.d.ts 导出完全对齐，engine-router.mjs buildArtifacts 含 meta.regions
  const engMod = await import("../src/engine.mjs");
  const rtrMod = await import("../src/engine-router.mjs");
  const dtsText = fs.readFileSync(path.join(ROOT, "web", "src", "engine.d.ts"), "utf8");
  const dtsExports = new Set([...dtsText.matchAll(/export\s+(?:const|function)\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]));
  const missingInDts = Object.keys(engMod).filter((k) => !dtsExports.has(k));
  assert.deepEqual(missingInDts, [], "engine.d.ts 缺少引擎导出: " + JSON.stringify(missingInDts));
  assert.equal(rtrMod.buildArtifacts().meta.regions, 0);

  // #24: cli.mjs gen --nikki 在 nikki.enabled=false 时仍强制校验 Nikki 非法配置，且写盘失败优雅退出
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-cli-audit-"));
  try {
    const badNikkiProj = defaultProject();
    badNikkiProj.nikki = {
      enabled: false,
      profileFileName: ".",
      members: [{ id: "me", name: "Dad,Mom", role: "owner", enabled: true, devices: [{ name: "x", ip: "not-an-ip", mac: "", staticDhcp: false }], providers: [] }]
    };
    const badJson = path.join(tmpDir, "bad-nikki.json");
    fs.writeFileSync(badJson, JSON.stringify(badNikkiProj), "utf8");
    assert.throws(
      () => execFileSync(process.execPath, [path.join(ROOT, "src", "cli.mjs"), "gen", badJson, "--nikki", "-o", path.join(tmpDir, "out")], { encoding: "utf8", stdio: "pipe" }),
      (err) => err.status === 1 && /ip 格式非法|profileFileName|name 不得包含逗号/.test(String(err.stderr))
    );

    // 输出目录被同名文件占用时返回退出码 1 与清晰中文诊断（不吐原始堆栈）
    const blockerFile = path.join(tmpDir, "not-a-dir");
    fs.writeFileSync(blockerFile, "x", "utf8");
    assert.throws(
      () => execFileSync(process.execPath, [path.join(ROOT, "src", "cli.mjs"), "gen", "--sample", "-o", blockerFile], { encoding: "utf8", stdio: "pipe" }),
      (err) => err.status === 1 && /无法创建输出目录/.test(String(err.stderr)) && !/at cmdGen/.test(String(err.stderr))
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
