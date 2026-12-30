// tests/nikki.test.mjs — Mihomo Forge v1.2.0 Nikki 路由器与多人隔离模式单元测试（node:test）
// 全部使用合成测试数据（RFC 5737 / example.com / 本地测试 MAC），零真实用户凭据

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

import {
  VERSION,
  ENTRY_GROUP_LABEL,
  OTHER_GROUP_LABEL,
  INFO_GROUP_LABEL,
  DEFAULT_DNS_CN,
  DEFAULT_BOOTSTRAP_DNS,
  DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER,
  NIKKI_PROFILE_MODES,
  NIKKI_PROXY_MODES,
  NIKKI_MEMBER_GROUP_PRESETS,
  NIKKI_MEMBER_RULE_PRESETS,
  NIKKI_FALLBACK_ACTIONS,
  DEFAULT_NIKKI_DNS_PORT,
  DEFAULT_NIKKI_PROFILE_FILE,
  DEFAULT_NIKKI_CONFIG,
  defaultProject,
  normalizeProject,
  normalizeNikkiConfig,
  validateProject,
  buildArtifacts,
  buildNikkiConfig,
  buildNikkiMixin,
  buildNikkiDeclarativeSpec,
  buildNikkiDeployScript,
  verifyNikkiConfig
} from "../src/engine.mjs";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TESTS_DIR, "..");
const CLI_PATH = path.join(ROOT, "src", "cli.mjs");
const FIXED_NOW = new Date("2026-12-01T08:00:00Z");

function makeMultiUserProject(overrides = {}) {
  const base = defaultProject();
  base.providers = [
    {
      id: "01_carrier",
      name: "主载体机场",
      url: "https://sub.example.com/carrier",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Carrier] ",
      excludeFilter: "(?i)(维护|测试节点)"
    },
    {
      id: "02_owner_extra",
      name: "主用户备用",
      url: "https://sub.example.com/owner-extra",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Extra] ",
      excludeFilter: "",
      extraHosts: {
        "edge.extra.example": "cname.edge.example.net",
        "static.extra.example": "198.51.100.25"
      },
      extraProxyDns: {
        "+.extra.example": ["https://doh.extra.example/dns-query"]
      }
    },
    {
      id: "03_roommate_a",
      name: "室友A订阅",
      url: "https://sub.example.com/roommate-a",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[A] ",
      excludeFilter: "",
      extraProxyDns: {
        "+.rm-a.example": ["https://doh.rm-a.example/dns-query"]
      }
    },
    {
      id: "04_roommate_b",
      name: "室友B订阅",
      url: "https://sub.example.com/roommate-b",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[B] ",
      excludeFilter: ""
    }
  ];
  base.customNodes = [
    {
      name: "[自建] 香港节点",
      type: "trojan",
      server: "203.0.113.10",
      port: 443,
      password: "synthetic-password",
      sni: "hk.self.example",
      udp: true
    }
  ];
  base.customGroups = [
    {
      name: "🤖 AI 服务",
      type: "select",
      filter: "(?i)(openai|chatgpt|claude|us)",
      excludeFilter: "",
      includeInEntry: true
    },
    {
      name: "[专线] 跨员测试组",
      type: "select",
      providers: ["02_owner_extra", "03_roommate_a"],
      filter: "(?i)(hk|sg)",
      includeInEntry: false
    }
  ];
  base.carrierProvider = "01_carrier";
  base.regions = ["HK", "JP", "US"];
  base.nikki = {
    enabled: true,
    profileMode: "standalone",
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    ipv6: false,
    routerProxy: false,
    disableFlowOffload: true,
    lowMemory: true,
    fallbackAction: "DIRECT",
    profileFileName: "forge-nikki.yaml",
    members: [
      {
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        devices: [
          { name: "Owner-Phone", ip: "192.168.10.100", mac: "02:AA:BB:CC:DD:01", staticDhcp: true },
          { name: "Owner-PC", ip: "192.168.10.101", mac: "02-AA-BB-CC-DD-02", staticDhcp: true }
        ],
        providers: ["01_carrier", "02_owner_extra", "p_custom"],
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: true
      },
      {
        id: "roommate_a",
        name: "室友A",
        role: "member",
        enabled: true,
        devices: [
          { name: "RM-A-Phone", ip: "192.168.10.210", mac: "02:00:00:00:01:01", staticDhcp: true }
        ],
        providers: ["03_roommate_a"],
        groupPreset: "simple",
        rulePreset: "cn-direct",
        includeDirectToggle: true
      },
      {
        id: "roommate_b",
        name: "室友B",
        role: "member",
        enabled: true,
        devices: [
          { name: "RM-B-Subnet", ip: "192.168.20.0/24", mac: "", staticDhcp: false }
        ],
        providers: ["04_roommate_b"],
        groupPreset: "regions",
        rulePreset: "gfw",
        includeDirectToggle: true
      },
      {
        id: "guest_off",
        name: "停用成员",
        role: "member",
        enabled: false,
        devices: [
          { name: "Guest-Phone", ip: "192.168.10.250", mac: "02:00:00:00:09:99", staticDhcp: true }
        ],
        providers: ["04_roommate_b"],
        groupPreset: "simple",
        rulePreset: "global",
        includeDirectToggle: true
      }
    ]
  };
  return Object.assign(base, overrides);
}

function makeSyntheticCarrierYaml() {
  const hostLines = [];
  for (let i = 1; i <= 30; i++) {
    const idx = String(i).padStart(2, "0");
    hostLines.push(`  'node${idx}.carrier.example': 'edge${idx}.cdn.example.net'`);
  }
  return [
    "mixed-port: 7890",
    "hosts:",
    ...hostLines,
    "dns:",
    "  enable: true",
    "  listen: 0.0.0.0:7874",
    "  ipv6: false",
    "  enhanced-mode: fake-ip",
    "  fake-ip-range: 198.18.0.1/16",
    "  fake-ip-filter:",
    "    - '*.lan'",
    "    - 'custom-keep.example'",
    "  proxy-server-nameserver:",
    "    - udp://127.0.0.1:7874",
    "  proxy-server-nameserver-policy:",
    "    'special.carrier.example':",
    "      - 'udp://127.0.0.1:7874'",
    "    'doh-target.carrier.example':",
    "      - 'https://doh.carrier.example/dns-query'",
    "  nameserver:",
    "    - https://223.5.5.5/dns-query",
    "proxies:",
    "  - {name: '🇭🇰 香港 01', type: trojan, server: node01.carrier.example, port: 443, password: 'pw1', sni: node01.carrier.example, udp: true}",
    "  - {name: '🇯🇵 日本 01', type: ss, server: node02.carrier.example, port: 8388, cipher: aes-128-gcm, password: 'pw2', udp: true}",
    "  - name: '🇺🇸 美国 落地'",
    "    type: vless",
    "    server: node03.carrier.example",
    "    port: 443",
    "    uuid: 11111111-2222-3333-4444-555555555555",
    "    dialer-proxy: '🇭🇰 香港 01'",
    "    reality-opts:",
    "      public-key: synthetic-pubkey",
    "      short-id: '0123e4'",
    "  - {name: '测试节点 维护中', type: trojan, server: node04.carrier.example, port: 443, password: 'pw4'}",
    "  - {name: '剩余流量：500 GB', type: trojan, server: node05.carrier.example, port: 443, password: 'pw5'}",
    "rules:",
    "  - DOMAIN,doh.carrier.example,DIRECT",
    "  - MATCH,DIRECT"
  ].join("\n") + "\n";
}

// ============================================================
// 1. 常量、版本号与 v1.1.0 向后兼容
// ============================================================

test("v1.3.6 常量导出与旧 v1.1.0 工程 100% 向后兼容", () => {
  assert.equal(VERSION, "1.3.6");
  assert.deepEqual(NIKKI_PROFILE_MODES, ["standalone", "mixin"]);
  assert.deepEqual(NIKKI_PROXY_MODES, ["tproxy", "redirect-tun"]);
  assert.deepEqual(NIKKI_MEMBER_GROUP_PRESETS, ["simple", "regions"]);
  assert.deepEqual(NIKKI_MEMBER_RULE_PRESETS, ["cn-direct", "global", "gfw", "direct"]);
  assert.deepEqual(NIKKI_FALLBACK_ACTIONS, ["DIRECT", "REJECT"]);
  assert.equal(DEFAULT_NIKKI_DNS_PORT, 1053);
  assert.equal(DEFAULT_NIKKI_PROFILE_FILE, "forge-nikki.yaml");
  assert.deepEqual(DEFAULT_NIKKI_CONFIG, {
    enabled: false,
    profileMode: "standalone",
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    ipv6: false,
    routerProxy: false,
    disableFlowOffload: true,
    lowMemory: true,
    fallbackAction: "DIRECT",
    profileFileName: "forge-nikki.yaml",
    members: []
  });

  // 旧工程不含 nikki 时，normalizeProject 不注入 nikki，buildArtifacts 不附带 nikki 字段
  const legacy = defaultProject();
  const norm = normalizeProject(legacy);
  assert.equal(Object.prototype.hasOwnProperty.call(norm, "nikki"), false);
  const report = validateProject(legacy);
  assert.deepEqual(report.errors, []);

  const artifacts = buildArtifacts(legacy, { now: FIXED_NOW });
  assert.equal(Object.prototype.hasOwnProperty.call(artifacts, "nikki"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(artifacts, "nikkiDeploy"), false);
  assert.ok(artifacts.merge.includes("Mihomo Forge v1.3.6"));
});

// ============================================================
// 2. normalizeNikkiConfig：自动补齐 owner 与字段规范化
// ============================================================

test("normalizeNikkiConfig：启用时自动补齐主用户 me、默认全量订阅与 MAC 小写规范化", () => {
  const proj = {
    ...defaultProject(),
    providers: [
      { id: "01_a", name: "A", url: "https://sub.example.com/a", prefix: "[A] ", interval: 3600 },
      { id: "02_b", name: "B", url: "https://sub.example.com/b", prefix: "[B] ", interval: 3600 }
    ],
    customNodes: [
      { name: "Self", type: "trojan", server: "203.0.113.1", port: 443, password: "p" }
    ],
    nikki: {
      enabled: true,
      members: [
        {
          id: "mate",
          name: "室友",
          role: "member",
          devices: [{ name: "Phone", ip: " 192.168.10.88 ", mac: "AA-BB-CC-DD-EE-FF", staticDhcp: true }],
          providers: ["02_b", "02_b"]
        }
      ]
    }
  };

  const norm = normalizeProject(proj);
  assert.equal(norm.nikki.enabled, true);
  assert.equal(norm.nikki.members.length, 2);
  const owner = norm.nikki.members[0];
  assert.equal(owner.id, "me");
  assert.equal(owner.name, "我");
  assert.equal(owner.role, "owner");
  assert.equal(owner.groupPreset, "owner-full");
  assert.equal(owner.rulePreset, "owner-full");
  assert.deepEqual(owner.providers, ["01_a", "02_b", "p_custom"]);

  const mate = norm.nikki.members[1];
  assert.equal(mate.devices[0].ip, "192.168.10.88");
  assert.equal(mate.devices[0].mac, "aa:bb:cc:dd:ee:ff");
  assert.deepEqual(mate.providers, ["02_b"]);
  assert.equal(mate.groupPreset, "simple");
  assert.equal(mate.rulePreset, "cn-direct");

  // 若已有非 owner 占用 me，自动避让为 owner
  const collision = normalizeNikkiConfig(
    { enabled: true, members: [{ id: "me", name: "成员占用", role: "member" }] },
    { providers: [] }
  );
  assert.equal(collision.members[0].role, "owner");
  assert.equal(collision.members[0].id, "owner");
});

// ============================================================
// 3. validateProject：Nikki 全量校验错误与警告
// ============================================================

test("validateProject：Nikki 合法多成员工程 0 error / 0 warning，各类非法输入精确报错", () => {
  const valid = makeMultiUserProject();
  const ok = validateProject(valid);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, []);

  // 1) 非法 IP / CIDR / MAC / 端口 / slug / 重复 ID
  const bad = makeMultiUserProject();
  bad.nikki.dnsListenPort = 70000;
  bad.nikki.members[1].id = "bad slug!";
  bad.nikki.members[1].devices = [
    { name: "BadIP", ip: "999.168.10.1", mac: "zz:00:11:22:33:44", staticDhcp: false },
    { name: "BadCidr", ip: "192.168.10.0/33", mac: "", staticDhcp: false }
  ];
  const badRes = validateProject(bad);
  assert.ok(badRes.errors.some((e) => e.includes("dnsListenPort")));
  assert.ok(badRes.errors.some((e) => e.includes("id 非法")));
  assert.ok(badRes.errors.some((e) => e.includes("ip 格式非法")));
  assert.ok(badRes.errors.some((e) => e.includes("MAC 地址格式非法")));

  // 2) 跨成员重复 IP 与网段重叠（192.168.10.100 与 192.168.10.100/32，以及 192.168.10.0/24）
  const overlap = makeMultiUserProject();
  overlap.nikki.members[1].devices = [
    { name: "DupHost", ip: "192.168.10.100/32", mac: "", staticDhcp: false }
  ];
  overlap.nikki.members[2].devices = [
    { name: "OverlapSubnet", ip: "192.168.10.0/24", mac: "", staticDhcp: false }
  ];
  const overlapRes = validateProject(overlap);
  assert.ok(overlapRes.errors.some((e) => e.includes("192.168.10.100/32") && e.includes("重叠")));
  assert.ok(overlapRes.errors.some((e) => e.includes("192.168.10.0/24") && e.includes("重叠")));

  // 3) 重复 member ID 与双成员共享 carrierProvider
  const dupCarrier = makeMultiUserProject();
  dupCarrier.nikki.members[1].providers.push("01_carrier");
  dupCarrier.nikki.members[2].id = "roommate_a";
  const dupRes = validateProject(dupCarrier);
  assert.ok(dupRes.errors.some((e) => e.includes("同时引用主订阅")));
  assert.ok(dupRes.errors.some((e) => e.includes("id 重复")));

  // 4) 警告：已启用成员无设备、无订阅（direct 除外）、customRuleProviders 直连 github.com
  const warnProj = makeMultiUserProject();
  warnProj.nikki.members[1].devices = [];
  warnProj.nikki.members[1].providers = [];
  warnProj.nikki.members.push({
    id: "direct_only",
    name: "纯直连成员",
    role: "member",
    enabled: true,
    devices: [{ name: "DirectBox", ip: "192.168.10.222", mac: "", staticDhcp: false }],
    providers: [],
    groupPreset: "simple",
    rulePreset: "direct",
    includeDirectToggle: true
  });
  warnProj.customRuleProviders = [
    {
      name: "gh_cn",
      behavior: "domain",
      format: "mrs",
      url: "https://github.com/MetaCubeX/meta-rules-dat/releases/latest/download/geosite-cn.mrs",
      interval: 86400
    }
  ];
  warnProj.rules.items.unshift({ raw: "RULE-SET,gh_cn,DIRECT", source: "custom", modified: false });
  const warnRes = validateProject(warnProj);
  assert.deepEqual(warnRes.errors, []);
  assert.ok(warnRes.warnings.some((w) => w.includes("室友A") && w.includes("未配置任何设备")));
  assert.ok(warnRes.warnings.some((w) => w.includes("室友A") && w.includes("未绑定任何机场订阅")));
  assert.ok(!warnRes.warnings.some((w) => w.includes("纯直连成员") && w.includes("未绑定")), "direct 预设不应报无订阅警告");
  assert.ok(warnRes.warnings.some((w) => w.includes("gh_cn") && w.includes("GitHub")));

  // 5) nikki.enabled === false 时不阻断普通校验
  const disabledProj = makeMultiUserProject();
  disabledProj.nikki.enabled = false;
  disabledProj.nikki.dnsListenPort = 99999;
  assert.deepEqual(validateProject(disabledProj).errors, []);
});

// ============================================================
// 4. Standalone 纯 proxy-providers 模式（无 carrierYaml）
// ============================================================

test("buildNikkiConfig（无 carrierYaml）：纯 provider、CNAME 自动回环策略、严格多人隔离与全预设验证", () => {
  const proj = makeMultiUserProject();
  proj.nikki.members.push(
    {
      id: "global_user",
      name: "全局成员",
      role: "member",
      enabled: true,
      devices: [{ name: "Global-Dev", ip: "192.168.10.230", mac: "", staticDhcp: false }],
      providers: ["04_roommate_b"],
      groupPreset: "simple",
      rulePreset: "global",
      includeDirectToggle: false
    },
    {
      id: "direct_user",
      name: "直连成员",
      role: "member",
      enabled: true,
      devices: [{ name: "Direct-Dev", ip: "192.168.10.231", mac: "", staticDhcp: false }],
      providers: [],
      groupPreset: "simple",
      rulePreset: "direct",
      includeDirectToggle: true
    }
  );

  const yamlText = buildNikkiConfig(proj, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(yamlText, proj), true);

  const doc = parseYaml(yamlText);
  assert.equal(doc["mixed-port"], 7890);
  assert.equal(doc["redir-port"], 7891);
  assert.equal(doc["tproxy-port"], 7892);
  assert.equal(doc["allow-lan"], true);
  assert.equal(doc["external-controller"], "[::]:9090");
  assert.equal(doc["external-ui"], "ui");
  assert.equal(doc["find-process-mode"], "off");
  assert.equal(doc["geodata-loader"], "memconservative");
  assert.equal(doc.ipv6, false);
  assert.equal(doc.tun.enable, false);
  assert.equal(doc.sniffer.enable, true);
  assert.ok(doc.sniffer.sniff.HTTP && doc.sniffer.sniff.TLS && doc.sniffer.sniff.QUIC);

  assert.equal(doc.dns.listen, "[::]:1053");
  assert.equal(doc.dns.ipv6, false);
  assert.equal(doc.dns["use-hosts"], true);
  assert.equal(doc.hosts["edge.extra.example"], "cname.edge.example.net");
  assert.equal(doc.hosts["static.extra.example"], "198.51.100.25");
  // 非 IP CNAME 自动追加回环策略，纯 IP 不追加
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["edge.extra.example"], ["udp://127.0.0.1:1053"]);
  assert.equal(doc.dns["proxy-server-nameserver-policy"]["static.extra.example"], undefined);
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["+.extra.example"], ["https://doh.extra.example/dns-query"]);
  assert.ok(doc.dns["fake-ip-filter"].includes("cname.edge.example.net"), "CNAME 目标应自动加入 fake-ip-filter");

  assert.deepEqual(doc.proxies, []);
  assert.deepEqual(
    Object.keys(doc["proxy-providers"]),
    ["01_carrier", "02_owner_extra", "03_roommate_a", "04_roommate_b", "p_custom"]
  );

  // 严格节点池隔离检查 + 所有分组均带 [用户名] 前缀防止混淆
  for (const g of doc["proxy-groups"]) {
    assert.equal(g["include-all"], undefined, `${g.name} 绝不能出现 include-all`);
    assert.equal(g["include-all-providers"], undefined, `${g.name} 绝不能出现 include-all-providers`);
    assert.equal(g["include-all-proxies"], undefined, `proxies 为空时 ${g.name} 不应有 include-all-proxies`);
    assert.match(g.name, /^\[[^\]]+\]\s+/, `Nikki 模式下所有分组必须带用户名前缀，实际为 ${g.name}`);
  }

  const ownerEntry = doc["proxy-groups"].find((g) => g.name === "[我] " + ENTRY_GROUP_LABEL);
  assert.ok(ownerEntry, "主用户入口组必须带 [我] 前缀");
  assert.ok(ownerEntry.proxies.includes("[我] 🇭🇰 香港"));

  const hkGroup = doc["proxy-groups"].find((g) => g.name === "[我] 🇭🇰 香港");
  assert.deepEqual(hkGroup.use, ["01_carrier", "02_owner_extra", "p_custom"]);

  // 自定义组试图跨成员引用 03_roommate_a 时必须被收窄过滤
  const crossGroup = doc["proxy-groups"].find((g) => g.name === "[我] [专线] 跨员测试组");
  assert.deepEqual(crossGroup.use, ["02_owner_extra"]);

  const rmAGroup = doc["proxy-groups"].find((g) => g.name === "[室友A] " + ENTRY_GROUP_LABEL);
  assert.deepEqual(rmAGroup.proxies, ["DIRECT"]);
  assert.deepEqual(rmAGroup.use, ["03_roommate_a"]);
  assert.ok(rmAGroup["exclude-filter"], "simple 组应自动过滤信息节点");

  const rmBEntry = doc["proxy-groups"].find((g) => g.name === "[室友B] " + ENTRY_GROUP_LABEL);
  assert.ok(rmBEntry.proxies.includes("[室友B] 🇭🇰 香港"));
  assert.ok(rmBEntry.proxies.includes("[室友B] " + OTHER_GROUP_LABEL));
  const rmBHk = doc["proxy-groups"].find((g) => g.name === "[室友B] 🇭🇰 香港");
  assert.deepEqual(rmBHk.use, ["04_roommate_b"]);

  const globalGroup = doc["proxy-groups"].find((g) => g.name === "[全局成员] " + ENTRY_GROUP_LABEL);
  assert.equal(globalGroup.proxies, undefined, "includeDirectToggle=false 时不加 DIRECT");
  assert.deepEqual(globalGroup.use, ["04_roommate_b"]);

  // 停用成员与纯直连无订阅成员不产生分组
  assert.equal(doc["proxy-groups"].find((g) => g.name.includes("停用成员")), undefined);
  assert.equal(doc["proxy-groups"].find((g) => g.name.includes("直连成员")), undefined);

  // 顶层规则顺序：1) 共享 DoH DIRECT；2) SUB-RULE；3) MATCH,DIRECT
  const rules = doc.rules;
  assert.equal(rules[0], "DOMAIN,doh.extra.example,DIRECT");
  assert.equal(rules[1], "DOMAIN,doh.rm-a.example,DIRECT");
  assert.ok(rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me"));
  assert.ok(rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.101/32),user_me"));
  assert.ok(rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.210/32),user_roommate_a"));
  assert.ok(rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.20.0/24),user_roommate_b"));
  assert.ok(!rules.some((r) => r.includes("guest_off")), "停用成员不得出现在顶层 SUB-RULE");
  assert.equal(rules[rules.length - 1], "MATCH,DIRECT");

  // sub-rules 检查：owner 不重复已置顶的 DoH DIRECT；4 种 preset 各自准确且目标带 [用户名] 前缀
  assert.ok(!doc["sub-rules"].user_me.includes("DOMAIN,doh.extra.example,DIRECT"));
  assert.equal(doc["sub-rules"].user_me[doc["sub-rules"].user_me.length - 1], "MATCH,[我] " + ENTRY_GROUP_LABEL);
  assert.equal(doc["sub-rules"].user_roommate_a[doc["sub-rules"].user_roommate_a.length - 1], "MATCH,[室友A] " + ENTRY_GROUP_LABEL);
  assert.ok(doc["sub-rules"].user_roommate_a.includes("GEOIP,CN,DIRECT"));
  assert.equal(doc["sub-rules"].user_roommate_b[doc["sub-rules"].user_roommate_b.length - 1], "MATCH,DIRECT");
  assert.ok(doc["sub-rules"].user_roommate_b.includes("RULE-SET,proxy,[室友B] " + ENTRY_GROUP_LABEL));
  assert.deepEqual(doc["sub-rules"].user_global_user, [
    "RULE-SET,private,DIRECT",
    "GEOIP,LAN,DIRECT,no-resolve",
    "MATCH,[全局成员] " + ENTRY_GROUP_LABEL
  ]);
  assert.deepEqual(doc["sub-rules"].user_direct_user, ["MATCH,DIRECT"]);
  assert.equal(doc["sub-rules"].user_guest_off, undefined);
});

// ============================================================
// 5. Standalone 合体主载体 YAML（30 条 hosts CNAME + 7874 -> 1053 改写）
// ============================================================

test("buildNikkiConfig（合体主载体 YAML）：前缀/排除/dialer-proxy 重命名、30 条 hosts 保留与 7874 -> 1053 对齐", () => {
  const proj = makeMultiUserProject();
  const carrierYaml = makeSyntheticCarrierYaml();

  const yamlText = buildNikkiConfig(proj, { now: FIXED_NOW, carrierYaml });
  assert.equal(verifyNikkiConfig(yamlText, proj), true);
  assert.equal(yamlText.includes("7874"), false, "生成产物中绝不能残留旧回环端口 7874");

  const doc = parseYaml(yamlText);
  // 1) 主载体节点内联 + 前缀 + 排除 + dialer-proxy 同步重命名 + short-id 保留字符串类型
  const proxyNames = doc.proxies.map((p) => p.name);
  assert.ok(proxyNames.includes("[Carrier] 🇭🇰 香港 01"));
  assert.ok(proxyNames.includes("[Carrier] 🇯🇵 日本 01"));
  assert.ok(proxyNames.includes("[Carrier] 🇺🇸 美国 落地"));
  assert.ok(proxyNames.includes("[Carrier] 剩余流量：500 GB"), "infoGroup 开启时保留信息节点");
  assert.ok(!proxyNames.some((n) => n.includes("维护中")), "命中 carrier.excludeFilter 的节点应被排除");

  const chainedNode = doc.proxies.find((p) => p.name === "[Carrier] 🇺🇸 美国 落地");
  assert.equal(chainedNode["dialer-proxy"], "[Carrier] 🇭🇰 香港 01", "dialer-proxy 应同步追加前缀");
  assert.equal(chainedNode["reality-opts"]["short-id"], "0123e4", "类科学计数法 short-id 应保持字符串");

  // 主载体已内联，不应重复出现在 proxy-providers 中
  assert.equal(doc["proxy-providers"]["01_carrier"], undefined);
  assert.deepEqual(Object.keys(doc["proxy-providers"]), ["02_owner_extra", "03_roommate_a", "04_roommate_b", "p_custom"]);

  // 2) 30 条主载体 hosts + 副订阅 extraHosts 全部合并保留
  for (let i = 1; i <= 30; i++) {
    const idx = String(i).padStart(2, "0");
    assert.equal(doc.hosts[`node${idx}.carrier.example`], `edge${idx}.cdn.example.net`);
    assert.deepEqual(
      doc.dns["proxy-server-nameserver-policy"][`node${idx}.carrier.example`],
      ["udp://127.0.0.1:1053"]
    );
    assert.ok(doc.dns["fake-ip-filter"].includes(`edge${idx}.cdn.example.net`));
  }
  assert.equal(doc.hosts["edge.extra.example"], "cname.edge.example.net");
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["special.carrier.example"], ["udp://127.0.0.1:1053"]);
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["doh-target.carrier.example"], ["https://doh.carrier.example/dns-query"]);
  assert.deepEqual(doc.dns["proxy-server-nameserver"], DEFAULT_DNS_CN, "顶层 proxy-server-nameserver 应回落国内 DoH");

  // 3) 载体 DoH 直连规则置顶
  assert.ok(doc.rules.includes("DOMAIN,doh.carrier.example,DIRECT"));
  assert.ok(doc.rules.includes("DOMAIN,doh.extra.example,DIRECT"));

  // 4) 策略组隔离：仅主用户组含 include-all-proxies: true + 非主载体 use；室友组绝不含 include-all-proxies
  const ownerHk = doc["proxy-groups"].find((g) => g.name === "[我] 🇭🇰 香港");
  assert.equal(ownerHk["include-all-proxies"], true);
  assert.deepEqual(ownerHk.use, ["02_owner_extra", "p_custom"]);
  const ownerInfo = doc["proxy-groups"].find((g) => g.name === "[我] " + INFO_GROUP_LABEL);
  assert.equal(ownerInfo["include-all-proxies"], true);
  assert.deepEqual(ownerInfo.use, ["02_owner_extra", "p_custom"]);

  const rmA = doc["proxy-groups"].find((g) => g.name === "[室友A] " + ENTRY_GROUP_LABEL);
  assert.equal(rmA["include-all-proxies"], undefined);
  assert.deepEqual(rmA.use, ["03_roommate_a"]);
  const rmBHk = doc["proxy-groups"].find((g) => g.name === "[室友B] 🇭🇰 香港");
  assert.equal(rmBHk["include-all-proxies"], undefined);
  assert.deepEqual(rmBHk.use, ["04_roommate_b"]);

  // 5) 自定义 DNS 端口（1054）+ redirect-tun + REJECT 兜底 + lowMemory=false + ipv6=true
  proj.nikki.dnsListenPort = 1054;
  proj.nikki.proxyMode = "redirect-tun";
  proj.nikki.fallbackAction = "REJECT";
  proj.nikki.lowMemory = false;
  proj.nikki.ipv6 = true;
  const customYaml = buildNikkiConfig(proj, { now: FIXED_NOW, carrierYaml });
  const customDoc = parseYaml(customYaml);
  assert.equal(customDoc.dns.listen, "[::]:1054");
  assert.deepEqual(customDoc.dns["proxy-server-nameserver-policy"]["node01.carrier.example"], ["udp://127.0.0.1:1054"]);
  assert.equal(customDoc.tun.enable, true);
  assert.equal(customDoc["geodata-loader"], undefined);
  assert.equal(customDoc.ipv6, true);
  assert.equal(customDoc.dns.ipv6, true);
  assert.equal(customDoc.rules[customDoc.rules.length - 1], "MATCH,REJECT");
});

// ============================================================
// 6. Mixin 模式（buildNikkiMixin）与 buildArtifacts 集成
// ============================================================

test("buildNikkiMixin 与 buildArtifacts：正确输出 /etc/nikki/mixin.yaml 叠层", () => {
  const proj = makeMultiUserProject();
  proj.nikki.profileMode = "mixin";

  const mixinYaml = buildNikkiMixin(proj, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(mixinYaml, proj), true);

  const doc = parseYaml(mixinYaml);
  assert.equal(doc.dns.listen, "[::]:1053");
  assert.equal(doc.dns.ipv6, false);
  assert.equal(doc.dns["use-hosts"], true);
  assert.deepEqual(doc.dns["default-nameserver"], DEFAULT_BOOTSTRAP_DNS);
  assert.deepEqual(doc.dns["proxy-server-nameserver"], DEFAULT_DNS_CN, "Mixin 必须覆盖国内 DoH，防止继承远程主订阅回环端口");
  assert.equal(doc.hosts["edge.extra.example"], "cname.edge.example.net");
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["edge.extra.example"], ["udp://127.0.0.1:1053"]);
  assert.equal(doc["proxy-providers"]["01_carrier"], undefined, "mixin 不重复挂载主载体");
  assert.deepEqual(Object.keys(doc["proxy-providers"]), ["02_owner_extra", "03_roommate_a", "04_roommate_b", "p_custom"]);

  // verifyNikkiConfig 拦截缺少 proxy-server-nameserver 的 Mixin 叠层
  const missingPsnMixin = mixinYaml.replace(/  proxy-server-nameserver:\n(?:    - .*\n)+/, "");
  assert.throws(() => verifyNikkiConfig(missingPsnMixin, proj), /Mixin 叠层必须声明顶层 dns\.proxy-server-nameserver/);

  const ownerHk = doc["proxy-groups"].find((g) => g.name === "[我] 🇭🇰 香港");
  assert.equal(ownerHk["include-all-proxies"], true);
  assert.deepEqual(ownerHk.use, ["02_owner_extra", "p_custom"]);

  const rmA = doc["proxy-groups"].find((g) => g.name === "[室友A] " + ENTRY_GROUP_LABEL);
  assert.equal(rmA["include-all-proxies"], undefined);
  assert.deepEqual(rmA.use, ["03_roommate_a"]);
  assert.equal(doc.rules[doc.rules.length - 1], "MATCH,DIRECT");

  // buildArtifacts 同步返回 nikki 与 nikkiDeploy，且原有字段不变
  const artifacts = buildArtifacts(proj, { now: FIXED_NOW });
  assert.equal(artifacts.nikki, mixinYaml);
  assert.equal(artifacts.nikkiDeploy, buildNikkiDeployScript(proj, { now: FIXED_NOW }));
  assert.ok(artifacts.merge.length > 0 && artifacts.script.length > 0 && artifacts.override.length > 0);
});

// ============================================================
// 7. verifyNikkiConfig 负面断言（必抛错）
// ============================================================

test("verifyNikkiConfig：拦截缺段、include-all 泄露、旧回环端口、非法兜底与悬空 sub-rule", () => {
  const proj = makeMultiUserProject();
  const goodYaml = buildNikkiConfig(proj, { now: FIXED_NOW });

  assert.throws(() => verifyNikkiConfig("", proj), /为空/);
  assert.throws(() => verifyNikkiConfig(goodYaml.replace(/^sub-rules:[\s\S]*$/m, ""), proj), /缺少必要配置段 sub-rules/);
  assert.throws(
    () => verifyNikkiConfig(goodYaml.replace("    use:\n      - 01_carrier", "    include-all: true"), proj),
    /include-all: true/
  );
  assert.throws(
    () => verifyNikkiConfig(goodYaml.replace("    use:\n      - 01_carrier", "    include-all-providers: true"), proj),
    /include-all-providers: true/
  );
  assert.throws(
    () => verifyNikkiConfig(goodYaml.replace("udp://127.0.0.1:1053", "udp://127.0.0.1:7874"), proj),
    /未对齐的回环 DNS 端口 7874/
  );
  assert.throws(
    () => verifyNikkiConfig(goodYaml.replace('  - "MATCH,DIRECT"', '  - "MATCH,🚀 节点选择"'), proj),
    /顶层最后一条规则必须是 MATCH,DIRECT/
  );
  assert.throws(
    () => verifyNikkiConfig(goodYaml.replace("user_roommate_a:", "user_missing:"), proj),
    /sub-rules 目标不存在/
  );

  // 非主用户分组出现 include-all-proxies: true 必报错
  const carrierYaml = buildNikkiConfig(proj, { now: FIXED_NOW, carrierYaml: makeSyntheticCarrierYaml() });
  const leakedMember = carrierYaml.replace(
    `  - name: "[室友A] ${ENTRY_GROUP_LABEL}"\n    type: select`,
    `  - name: "[室友A] ${ENTRY_GROUP_LABEL}"\n    type: select\n    include-all-proxies: true`
  );
  assert.throws(() => verifyNikkiConfig(leakedMember, proj), /成员分组.*禁止使用 include-all-proxies/);
});

// ============================================================
// 8. buildNikkiDeployScript：幂等 Shell 脚本与全选项核验
// ============================================================

test("buildNikkiDeployScript：幂等静态 DHCP、关硬件卸载、纯白名单、保护 Mixin 标志与镜像对齐", () => {
  const proj = makeMultiUserProject();
  proj.ruleSource = { base: "jsdelivr", custom: "" };
  const sh1 = buildNikkiDeployScript(proj, { now: FIXED_NOW });
  const sh2 = buildNikkiDeployScript(proj, { now: FIXED_NOW });
  assert.equal(sh1, sh2, "固定 now 时部署脚本必须完全确定");

  assert.ok(sh1.startsWith("#!/bin/sh\n"));
  assert.ok(sh1.includes("set -eu"));
  // v1.3.0 环境变量开关护栏（默认全部为 1）
  assert.ok(sh1.includes('APPLY_STATIC_DHCP="${APPLY_STATIC_DHCP:-1}"'));
  assert.ok(sh1.includes('APPLY_FLOW_OFFLOAD="${APPLY_FLOW_OFFLOAD:-1}"'));
  assert.ok(sh1.includes('APPLY_UCI="${APPLY_UCI:-1}"'));
  assert.ok(sh1.includes('APPLY_RESTART="${APPLY_RESTART:-1}"'));
  // 静态 DHCP 幂等查重
  assert.ok(sh1.includes("ensure_static_dhcp()"));
  assert.ok(sh1.includes("uci show dhcp"));
  assert.ok(sh1.includes("ensure_static_dhcp 'Owner-Phone' '02:aa:bb:cc:dd:01' '192.168.10.100'"));
  assert.ok(sh1.includes("ensure_static_dhcp 'RM-A-Phone' '02:00:00:00:01:01' '192.168.10.210'"));
  assert.ok(!sh1.includes("Guest-Phone"), "停用成员设备不得写入静态 DHCP");

  // 硬件卸载与代理模式
  assert.ok(sh1.includes("uci set firewall.@defaults[0].flow_offloading='0'"));
  assert.ok(sh1.includes("uci set firewall.@defaults[0].flow_offloading_hw='0'"));
  assert.ok(sh1.includes("uci set nikki.config.profile=\"file:${PROFILE_FILE}\""));
  assert.ok(sh1.includes("uci set nikki.mixin.mixin_file_content='0'"), "standalone 模式必须关闭 mixin_file_content");
  assert.ok(!sh1.includes("forge-mixin-hook.sh"), "standalone 模式不安装动态 Mixin Hook");
  assert.ok(sh1.includes("uci set nikki.proxy.tcp_mode='tproxy'"));
  assert.ok(sh1.includes("uci set nikki.proxy.udp_mode='tproxy'"));
  assert.ok(sh1.includes("GEOIP_MMDB_URL='https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/country.mmdb'"));

  // 8+1 项防覆盖 Mixin 保护标志
  for (const key of [
    "hosts='0'",
    "dns_nameserver='0'",
    "proxy_server_nameserver_policy='0'",
    "dns_proxy_server_nameserver_policy='0'",
    "dns_nameserver_policy='0'",
    "fake_ip_filter='0'",
    "sniffer_sniff='0'",
    "rule='0'",
    "rule_provider='0'"
  ]) {
    assert.ok(sh1.includes("uci set nikki.mixin." + key), "缺少保护标志: " + key);
  }

  // 严格白名单（删除默认全网通配并写入已启用成员设备）
  assert.ok(sh1.includes("while uci -q delete nikki.@lan_access_control[0]; do :; done"));
  assert.ok(sh1.includes('uci add_list "nikki.${_acl}.ip=\'192.168.10.100\'"') || sh1.includes('uci add_list "nikki.${_acl}.ip="\'192.168.10.100\''));
  assert.ok(sh1.includes("192.168.20.0/24"));
  assert.ok(!sh1.includes("192.168.10.250"), "停用成员 IP 不得进入白名单");
  assert.ok(sh1.includes("/etc/init.d/nikki restart"));
  assert.ok(sh1.includes("nft list table inet nikki"));

  // redirect-tun + mixin + disableFlowOffload=false（验证动态 hosts/DNS Hook 写入与幂等挂接）
  proj.nikki.profileMode = "mixin";
  proj.nikki.proxyMode = "redirect-tun";
  proj.nikki.disableFlowOffload = false;
  proj.nikki.routerProxy = true;
  const shMixin = buildNikkiDeployScript(proj, { now: FIXED_NOW });
  assert.ok(!shMixin.includes("uci set firewall.@defaults[0].flow_offloading='0'"));
  assert.ok(!shMixin.includes('uci set nikki.config.profile="file:'));
  assert.ok(shMixin.includes("uci set nikki.mixin.mixin_file_content='1'"), "mixin 模式必须开启 mixin_file_content");
  assert.ok(shMixin.includes("/etc/nikki/scripts/forge-mixin-hook.sh"), "mixin 模式必须安装动态 hosts/DNS Hook");
  assert.ok(shMixin.includes("mihomo-forge-mixin-hook"), "mixin 模式必须在 /etc/init.d/nikki 幂等挂接 Hook 标记");
  assert.ok(shMixin.includes('sh -n "$_mf_hook_tmp"') && shMixin.includes('sh -n "$_mf_init_tmp"'), "安装 Hook 与修改 init 脚本前必须经过 sh -n 语法校验");
  assert.ok(shMixin.includes('.dns."proxy-server-nameserver-policy"') && shMixin.includes('.dns."fake-ip-filter"'), "Hook 必须动态同步 hosts 策略并保护 CNAME 目标");
  assert.ok(shMixin.includes("uci set nikki.proxy.tcp_mode='redirect'"));
  assert.ok(shMixin.includes("uci set nikki.proxy.udp_mode='tun'"));
  assert.ok(shMixin.includes("uci set nikki.proxy.router_proxy='1'"));
});

// ============================================================
// 9. CLI --nikki 与 --carrier-file 端到端测试
// ============================================================

test("CLI：gen --nikki / --carrier-file 与 check 正确生成并校验 Nikki 产物", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mf-nikki-cli-"));
  try {
    const projFile = path.join(tmpDir, "project.json");
    const carrierFile = path.join(tmpDir, "carrier.yaml");
    const outStandalone = path.join(tmpDir, "out-standalone");
    const outMixin = path.join(tmpDir, "out-mixin");

    const proj = makeMultiUserProject();
    fs.writeFileSync(projFile, JSON.stringify(proj, null, 2), "utf8");
    fs.writeFileSync(carrierFile, makeSyntheticCarrierYaml(), "utf8");

    // 1) check 输出 nikki 摘要且 0 error / 0 warning
    const checkOut = execFileSync(process.execPath, [CLI_PATH, "check", projFile], { encoding: "utf8" });
    assert.ok(checkOut.includes("nikki: standalone/tproxy"));
    assert.ok(checkOut.includes("0 error(s), 0 warning(s)"));

    // 2) gen --nikki --carrier-file 合体输出
    const genOut = execFileSync(
      process.execPath,
      [CLI_PATH, "gen", projFile, "--nikki", "--carrier-file", carrierFile, "-o", outStandalone],
      { encoding: "utf8" }
    );
    assert.ok(genOut.includes("forge-nikki.yaml"));
    assert.ok(genOut.includes("nikki-deploy.sh"));

    const generatedYaml = fs.readFileSync(path.join(outStandalone, "forge-nikki.yaml"), "utf8");
    const generatedSh = fs.readFileSync(path.join(outStandalone, "nikki-deploy.sh"), "utf8");
    assert.equal(verifyNikkiConfig(generatedYaml, proj), true);
    assert.equal(generatedYaml.includes("7874"), false);
    const parsed = parseYaml(generatedYaml);
    assert.ok(parsed.proxies.some((n) => n.name === "[Carrier] 🇭🇰 香港 01"));
    assert.ok(generatedSh.startsWith("#!/bin/sh\n"));

    // 3) mixin 模式输出 nikki-mixin.yaml
    proj.nikki.profileMode = "mixin";
    fs.writeFileSync(projFile, JSON.stringify(proj, null, 2), "utf8");
    const mixinOut = execFileSync(
      process.execPath,
      [CLI_PATH, "gen", projFile, "--nikki", "-o", outMixin],
      { encoding: "utf8" }
    );
    assert.ok(mixinOut.includes("nikki-mixin.yaml"));
    assert.ok(fs.existsSync(path.join(outMixin, "nikki-mixin.yaml")));
    assert.ok(fs.existsSync(path.join(outMixin, "nikki-deploy.sh")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================
// 10. 成员导入完整工程：规范化、防递归剥离与校验
// ============================================================

function makeImportedRoommateProfile(tag, overrides = {}) {
  const base = defaultProject();
  base.providers = [
    {
      id: "01_main",
      name: `${tag} 主订阅`,
      url: `https://sub.example.com/${tag}/main`,
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: `[${tag}] `,
      excludeFilter: "",
      extraHosts: {
        [`node.${tag}.example`]: `cdn.${tag}.example.net`
      },
      extraProxyDns: {
        [`+.${tag}.example`]: [`https://doh.${tag}.example/dns-query`]
      }
    }
  ];
  base.customNodes = [
    {
      name: `[${tag}-自建] SG 节点`,
      type: "trojan",
      server: "203.0.113.50",
      port: 443,
      password: `pw-${tag}`,
      sni: `sg.${tag}.example`,
      udp: true
    }
  ];
  base.regions = ["HK", "SG"];
  base.customGroups = [
    {
      name: "🤖 AI 服务",
      type: "select",
      proxies: ["🇭🇰 香港", "DIRECT"],
      providers: ["01_main"],
      filter: "(?i)(openai|sg|us)",
      includeInEntry: true
    }
  ];
  base.customRuleProviders = [
    {
      name: "openai",
      behavior: "domain",
      format: "mrs",
      url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/openai.mrs",
      interval: 86400
    },
    {
      name: "stream",
      behavior: "domain",
      format: "mrs",
      url: `https://fastly.jsdelivr.net/gh/example/rules@main/${tag}-stream.mrs`,
      interval: 86400
    }
  ];
  base.rules.items = [
    { raw: "RULE-SET,openai,🤖 AI 服务", source: "custom", modified: false },
    { raw: "RULE-SET,stream,🇭🇰 香港", source: "custom", modified: false },
    { raw: "DOMAIN-SUFFIX,corp.example,DIRECT", source: "custom", modified: false },
    ...base.rules.items
  ];
  return Object.assign(base, overrides);
}

test("成员导入方案：normalizeNikkiConfig 保留新字段并剥离嵌套 nikki，validateProject 校验子方案与多主订阅提醒", () => {
  const rmProfile = makeImportedRoommateProfile("rm_a", { carrierProvider: "01_main" });
  // 故意注入嵌套 nikki，验证必须被剥离防止递归
  rmProfile.nikki = { enabled: true, members: [{ id: "nested", name: "嵌套", role: "member" }] };

  const root = defaultProject();
  root.providers = [
    {
      id: "01_main",
      name: "主用户主订阅",
      url: "https://sub.example.com/owner/main",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Me] ",
      excludeFilter: ""
    }
  ];
  root.carrierProvider = "01_main";
  root.nikki = {
    enabled: true,
    profileMode: "standalone",
    members: [
      {
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        devices: [{ name: "Owner-PC", ip: "192.168.10.100", mac: "", staticDhcp: false }],
        providers: ["01_main"]
      },
      {
        id: "roommate_a",
        name: "室友A",
        role: "member",
        enabled: true,
        devices: [{ name: "RM-A", ip: "192.168.10.210", mac: "", staticDhcp: false }],
        providers: [],
        sourceProfileId: "prof_rm_a",
        sourceProfileName: "室友A本地方案",
        importedProject: rmProfile
      }
    ]
  };

  const norm = normalizeProject(root);
  const rmNorm = norm.nikki.members[1];
  assert.equal(rmNorm.sourceProfileId, "prof_rm_a");
  assert.equal(rmNorm.sourceProfileName, "室友A本地方案");
  assert.equal(rmNorm.importMode, "full", "有 importedProject 且缺省 importMode 时默认 full");
  assert.ok(rmNorm.importedProject && typeof rmNorm.importedProject === "object");
  assert.equal(Object.prototype.hasOwnProperty.call(rmNorm.importedProject, "nikki"), false, "嵌套 nikki 必须被剥离");

  // 多方案各自配置 carrierProvider：standalone 不硬报错，给出明确 warning；且不应报“未绑定任何机场订阅”
  const rep = validateProject(root);
  assert.deepEqual(rep.errors, [], "多方案各配 carrierProvider 在 standalone 下不应硬报错");
  assert.ok(!rep.warnings.some((w) => w.includes("未绑定任何机场订阅")), "importedProject 含订阅时不应报无订阅警告");
  assert.ok(
    rep.warnings.some((w) => w.includes("室友A") && w.includes("proxy-provider") && w.includes("extraHosts")),
    "次要主订阅应给出降级为普通命名空间 proxy-provider 的提示"
  );

  // 导入方案内部有非法 provider URL 时必须带 nikki.members[i] 前缀报错
  const broken = JSON.parse(JSON.stringify(root));
  broken.nikki.members[1].importedProject.providers[0].url = "not-a-url";
  const badRep = validateProject(broken);
  assert.ok(badRep.errors.some((e) => e.startsWith("nikki.members[1]") && e.includes("url 必须是 http(s)")));
});

// ============================================================
// 11. 零冲突多方案编译（importMode: "full"，含碰撞 provider / p_custom / 组名 / 规则集去重与命名空间）
// ============================================================

test("buildNikkiConfig（多方案完整导入 full）：同名订阅/自建/分组零冲突、相同规则集去重、冲突规则集重映射与 hosts/DoH 聚合", () => {
  const root = defaultProject();
  root.providers = [
    {
      id: "01_main",
      name: "我的主订阅",
      url: "https://sub.example.com/owner/main",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Owner] ",
      excludeFilter: "(?i)(维护|测试节点)"
    }
  ];
  root.customNodes = [
    {
      name: "[Owner-自建] HK",
      type: "trojan",
      server: "203.0.113.10",
      port: 443,
      password: "pw-owner",
      sni: "hk.owner.example",
      udp: true
    }
  ];
  root.carrierProvider = "01_main";
  root.regions = ["HK", "JP"];
  root.customGroups = [
    {
      name: "🤖 AI 服务",
      type: "select",
      proxies: ["🇭🇰 香港"],
      providers: ["01_main"],
      filter: "(?i)(openai|jp)",
      includeInEntry: true
    }
  ];
  root.customRuleProviders = [
    {
      name: "openai",
      behavior: "domain",
      format: "mrs",
      url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/openai.mrs",
      interval: 86400
    },
    {
      name: "stream",
      behavior: "domain",
      format: "mrs",
      url: "https://fastly.jsdelivr.net/gh/example/rules@main/owner-stream.mrs",
      interval: 86400
    }
  ];
  root.rules.items = [
    { raw: "RULE-SET,openai,🤖 AI 服务", source: "custom", modified: false },
    { raw: "RULE-SET,stream,🇯🇵 日本", source: "custom", modified: false },
    ...root.rules.items
  ];

  const rmAProfile = makeImportedRoommateProfile("rm_a", { carrierProvider: "01_main" });
  const rmBProfile = makeImportedRoommateProfile("rm_b");

  root.nikki = {
    enabled: true,
    profileMode: "standalone",
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    fallbackAction: "DIRECT",
    members: [
      {
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        devices: [{ name: "Owner-PC", ip: "192.168.10.100", mac: "02:00:00:00:10:01", staticDhcp: true }],
        providers: ["01_main", "p_custom"],
        includeDirectToggle: true
      },
      {
        id: "roommate_a",
        name: "室友A",
        role: "member",
        enabled: true,
        devices: [{ name: "RM-A-Phone", ip: "192.168.10.210", mac: "02:00:00:00:10:02", staticDhcp: true }],
        providers: [],
        sourceProfileId: "p_a",
        sourceProfileName: "室友A方案",
        importMode: "full",
        importedProject: rmAProfile,
        includeDirectToggle: true
      },
      {
        id: "roommate_b",
        name: "室友B",
        role: "member",
        enabled: true,
        devices: [{ name: "RM-B-Laptop", ip: "192.168.10.220", mac: "", staticDhcp: false }],
        providers: [],
        sourceProfileId: "p_b",
        sourceProfileName: "室友B方案",
        importMode: "full",
        importedProject: rmBProfile,
        includeDirectToggle: true
      }
    ]
  };

  // A) 纯 provider 模式（无 carrierYaml）
  const yamlPure = buildNikkiConfig(root, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(yamlPure, root), true);
  const doc = parseYaml(yamlPure);

  // 1) proxy-providers 零覆盖碰撞：owner 保持干净 ID，两个室友各自命名空间 + 独立缓存 path
  assert.ok(doc["proxy-providers"]["01_main"]);
  assert.ok(doc["proxy-providers"]["p_custom"]);
  assert.ok(doc["proxy-providers"]["u_roommate_a__01_main"]);
  assert.equal(doc["proxy-providers"]["u_roommate_a__01_main"].path, "./providers/u_roommate_a__01_main.yaml");
  assert.ok(doc["proxy-providers"]["u_roommate_a__custom"]);
  assert.ok(doc["proxy-providers"]["u_roommate_b__01_main"]);
  assert.equal(doc["proxy-providers"]["u_roommate_b__01_main"].path, "./providers/u_roommate_b__01_main.yaml");
  assert.ok(doc["proxy-providers"]["u_roommate_b__custom"]);

  // 2) 聚合 extraHosts + CNAME 自动回环策略 + 聚合 DoH 顶层直连
  assert.equal(doc.hosts["node.rm_a.example"], "cdn.rm_a.example.net");
  assert.equal(doc.hosts["node.rm_b.example"], "cdn.rm_b.example.net");
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["node.rm_a.example"], ["udp://127.0.0.1:1053"]);
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["+.rm_a.example"], ["https://doh.rm_a.example/dns-query"]);
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["+.rm_b.example"], ["https://doh.rm_b.example/dns-query"]);
  assert.ok(doc.dns["fake-ip-filter"].includes("cdn.rm_a.example.net"));
  assert.ok(doc.rules.includes("DOMAIN,doh.rm_a.example,DIRECT"));
  assert.ok(doc.rules.includes("DOMAIN,doh.rm_b.example,DIRECT"));

  // 3) 策略组零冲突与零泄露
  const groupNames = doc["proxy-groups"].map((g) => g.name);
  assert.equal(new Set(groupNames).size, groupNames.length, "所有策略组名必须全局唯一");
  for (const g of doc["proxy-groups"]) {
    assert.equal(g["include-all"], undefined);
    assert.equal(g["include-all-providers"], undefined);
    assert.equal(g["include-all-proxies"], undefined);
  }
  const rmAEntry = doc["proxy-groups"].find((g) => g.name === `[室友A] ${ENTRY_GROUP_LABEL}`);
  assert.ok(rmAEntry, "室友A 应拥有完整前缀入口组");
  assert.ok(rmAEntry.proxies.includes("[室友A] 🇭🇰 香港"));
  assert.ok(rmAEntry.proxies.includes("[室友A] 🤖 AI 服务"));
  assert.ok(rmAEntry.proxies.includes("DIRECT"));

  const rmAAi = doc["proxy-groups"].find((g) => g.name === "[室友A] 🤖 AI 服务");
  assert.deepEqual(rmAAi.proxies, ["[室友A] 🇭🇰 香港", "DIRECT"], "自定义组内引用必须重映射到成员前缀组名");
  assert.deepEqual(rmAAi.use, ["u_roommate_a__01_main"], "自定义组显式 providers 必须重映射到命名空间 ID");

  const rmAHk = doc["proxy-groups"].find((g) => g.name === "[室友A] 🇭🇰 香港");
  assert.deepEqual(rmAHk.use, ["u_roommate_a__01_main", "u_roommate_a__custom"]);

  const rmBHk = doc["proxy-groups"].find((g) => g.name === "[室友B] 🇭🇰 香港");
  assert.deepEqual(rmBHk.use, ["u_roommate_b__01_main", "u_roommate_b__custom"]);

  // 4) rule-providers 相同定义去重复用（openai / private / reject / direct / proxy），冲突定义命名空间隔离（stream）
  const rpKeys = Object.keys(doc["rule-providers"]);
  assert.ok(rpKeys.includes("openai"), "相同 openai 规则集保留唯一一份");
  assert.ok(!rpKeys.includes("u_roommate_a__openai"), "相同 openai 规则集不应重复生成");
  assert.ok(!rpKeys.includes("u_roommate_b__openai"), "相同 openai 规则集不应重复生成");
  assert.ok(rpKeys.includes("stream"), "owner 的 stream 保留原名");
  assert.ok(rpKeys.includes("u_roommate_a__stream"), "冲突的室友A stream 必须命名空间化");
  assert.equal(doc["rule-providers"].u_roommate_a__stream.path, "./ruleset/u_roommate_a__stream.mrs");
  assert.ok(rpKeys.includes("u_roommate_b__stream"), "冲突的室友B stream 必须命名空间化");

  // 5) sub-rules 目标组名与冲突 RULE-SET 精确重映射，保留 DIRECT/REJECT 不变，不重复置顶 DoH DIRECT
  const rmARules = doc["sub-rules"].user_roommate_a;
  assert.ok(rmARules.includes("RULE-SET,openai,[室友A] 🤖 AI 服务"), "复用的 openai 保持原名且目标重映射");
  assert.ok(rmARules.includes("RULE-SET,u_roommate_a__stream,[室友A] 🇭🇰 香港"), "冲突的 stream 重映射为命名空间名");
  assert.ok(rmARules.includes("DOMAIN-SUFFIX,corp.example,DIRECT"), "DIRECT 保持不变");
  assert.ok(rmARules.includes("RULE-SET,reject,REJECT"), "REJECT 保持不变");
  assert.ok(!rmARules.includes("DOMAIN,doh.rm_a.example,DIRECT"), "已置顶的 DoH DIRECT 不在子规则重复");
  assert.equal(rmARules[rmARules.length - 1], `MATCH,[室友A] ${ENTRY_GROUP_LABEL}`);

  const rmBRules = doc["sub-rules"].user_roommate_b;
  assert.ok(rmBRules.includes("RULE-SET,u_roommate_b__stream,[室友B] 🇭🇰 香港"));
  assert.equal(rmBRules[rmBRules.length - 1], `MATCH,[室友B] ${ENTRY_GROUP_LABEL}`);

  // B) 带 carrierYaml 合体模式：仅 owner 持主载体 include-all-proxies: true，室友A 自己的 carrierProvider 走普通命名空间 proxy-provider
  const yamlCarrier = buildNikkiConfig(root, { now: FIXED_NOW, carrierYaml: makeSyntheticCarrierYaml() });
  assert.equal(verifyNikkiConfig(yamlCarrier, root), true);
  const cDoc = parseYaml(yamlCarrier);
  assert.equal(cDoc["proxy-providers"]["01_main"], undefined, "主用户主载体已内联，不重复挂载");
  assert.ok(cDoc["proxy-providers"]["u_roommate_a__01_main"], "室友A 主订阅作为普通命名空间 proxy-provider 渲染");
  const ownerHk = cDoc["proxy-groups"].find((g) => g.name === "[我] 🇭🇰 香港");
  assert.equal(ownerHk["include-all-proxies"], true);
  assert.deepEqual(ownerHk.use, ["p_custom"]);
  const rmAHkCarrier = cDoc["proxy-groups"].find((g) => g.name === "[室友A] 🇭🇰 香港");
  assert.equal(rmAHkCarrier["include-all-proxies"], undefined, "室友A 分组绝不能带 include-all-proxies");
  assert.deepEqual(rmAHkCarrier.use, ["u_roommate_a__01_main", "u_roommate_a__custom"]);
});

// ============================================================
// 12. importMode: "providers-only" 与 importedProject 配合轻量预设
// ============================================================

test("buildNikkiConfig（importMode: providers-only）：复用导入方案订阅源 + 轻量分组与规则预设", () => {
  const root = makeMultiUserProject();
  const imported = makeImportedRoommateProfile("lite");
  root.nikki.members = [
    root.nikki.members[0],
    {
      id: "lite_mate",
      name: "轻量室友",
      role: "member",
      enabled: true,
      devices: [{ name: "Lite-Phone", ip: "192.168.10.215", mac: "", staticDhcp: false }],
      providers: [],
      sourceProfileId: "prof_lite",
      sourceProfileName: "轻量导入方案",
      importMode: "providers-only",
      importedProject: imported,
      groupPreset: "simple",
      rulePreset: "cn-direct",
      includeDirectToggle: true
    }
  ];

  const yamlText = buildNikkiConfig(root, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(yamlText, root), true);
  const doc = parseYaml(yamlText);

  assert.ok(doc["proxy-providers"]["u_lite_mate__01_main"]);
  assert.ok(doc["proxy-providers"]["u_lite_mate__custom"]);
  assert.equal(doc["rule-providers"].stream, undefined, "providers-only 不合并导入方案的自定义规则集");

  const liteGroup = doc["proxy-groups"].find((g) => g.name === `[轻量室友] ${ENTRY_GROUP_LABEL}`);
  assert.ok(liteGroup, "providers-only + simple 应生成轻量入口组");
  assert.deepEqual(liteGroup.proxies, ["DIRECT"]);
  assert.deepEqual(liteGroup.use, ["u_lite_mate__01_main", "u_lite_mate__custom"]);
  assert.equal(doc["proxy-groups"].find((g) => g.name === "[轻量室友] 🤖 AI 服务"), undefined, "providers-only 不生成导入方案的自定义分组");

  assert.equal(doc["sub-rules"].user_lite_mate[doc["sub-rules"].user_lite_mate.length - 1], `MATCH,[轻量室友] ${ENTRY_GROUP_LABEL}`);
  assert.equal(doc.hosts["node.lite.example"], "cdn.lite.example.net");
  assert.ok(doc.rules.includes("DOMAIN,doh.lite.example,DIRECT"));
});

// ============================================================
// 13. buildNikkiMixin 搭配室友导入完整方案
// ============================================================

test("buildNikkiMixin（多方案导入）：主用户走远程主载体 include-all-proxies，室友导入方案走命名空间隔离", () => {
  const root = makeMultiUserProject();
  root.nikki.profileMode = "mixin";
  const rmImported = makeImportedRoommateProfile("mix_rm", { carrierProvider: "01_main" });
  root.nikki.members = [
    root.nikki.members[0],
    {
      id: "mix_mate",
      name: "混入室友",
      role: "member",
      enabled: true,
      devices: [{ name: "Mix-Phone", ip: "192.168.10.218", mac: "", staticDhcp: false }],
      providers: [],
      importMode: "full",
      importedProject: rmImported,
      includeDirectToggle: true
    }
  ];

  const mixinYaml = buildNikkiMixin(root, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(mixinYaml, root), true);
  const doc = parseYaml(mixinYaml);

  assert.equal(doc["proxy-providers"]["01_carrier"], undefined, "主用户主订阅由 Nikki 远程拉取");
  assert.ok(doc["proxy-providers"]["u_mix_mate__01_main"], "室友导入主订阅作为命名空间 proxy-provider 挂载");
  assert.ok(doc["proxy-providers"]["u_mix_mate__custom"]);

  const ownerHk = doc["proxy-groups"].find((g) => g.name === "[我] 🇭🇰 香港");
  assert.equal(ownerHk["include-all-proxies"], true);

  const rmHk = doc["proxy-groups"].find((g) => g.name === "[混入室友] 🇭🇰 香港");
  assert.equal(rmHk["include-all-proxies"], undefined);
  assert.deepEqual(rmHk.use, ["u_mix_mate__01_main", "u_mix_mate__custom"]);

  assert.equal(doc.hosts["node.mix_rm.example"], "cdn.mix_rm.example.net");
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["node.mix_rm.example"], ["udp://127.0.0.1:1053"]);
  assert.ok(doc.rules.includes("DOMAIN,doh.mix_rm.example,DIRECT"));
  assert.ok(doc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.218/32),user_mix_mate"));
  assert.equal(doc["sub-rules"].user_mix_mate[doc["sub-rules"].user_mix_mate.length - 1], `MATCH,[混入室友] ${ENTRY_GROUP_LABEL}`);
});

// ============================================================
// 14. 路由器专版：buildNikkiDeclarativeSpec & engine-router.mjs 精简入口
// ============================================================

test("buildNikkiDeclarativeSpec：生成无 Shell 脚本的结构化声明式部署规格", () => {
  const proj = makeMultiUserProject();
  proj.nikki.profileMode = "mixin";
  proj.nikki.proxyMode = "tproxy";
  proj.nikki.dnsListenPort = 1053;
  proj.nikki.ipv6 = false;
  proj.nikki.routerProxy = false;
  proj.nikki.disableFlowOffload = true;

  const spec = buildNikkiDeclarativeSpec(proj);
  assert.equal(spec.profileMode, "mixin");
  assert.equal(spec.proxyMode, "tproxy");
  assert.equal(spec.dnsListenPort, 1053);
  assert.equal(spec.ipv6, false);
  assert.equal(spec.routerProxy, false);
  assert.equal(spec.disableFlowOffload, true);
  assert.ok(Array.isArray(spec.hookFallbackDns) && spec.hookFallbackDns.length > 0);
  assert.ok(Array.isArray(spec.bootstrapDns) && spec.bootstrapDns.length > 0);
  assert.ok(Array.isArray(spec.memberWhitelists) && spec.memberWhitelists.length >= 2);
  assert.ok(
    spec.memberWhitelists.some((mw) => mw.ips.includes("192.168.10.100")),
    "包含主用户白名单设备 IP"
  );
  assert.ok(
    spec.staticDhcpEntries.every((e) => e.ip && e.mac && e.mac === e.mac.toLowerCase()),
    "静态 DHCP 条目统一为小写 MAC 与合法 IP"
  );
});

test("engine-router.mjs：精简入口导出 Nikki 核心函数且屏蔽 PC 产物渲染", async () => {
  const routerEng = await import("../src/engine-router.mjs");
  const proj = makeMultiUserProject();
  proj.nikki.profileMode = "mixin";

  assert.equal(typeof routerEng.buildNikkiMixin, "function");
  assert.equal(typeof routerEng.buildNikkiConfig, "function");
  assert.equal(typeof routerEng.buildNikkiDeclarativeSpec, "function");
  assert.equal(typeof routerEng.parsePulledNikkiState, "function");

  const mixin = routerEng.buildNikkiMixin(proj, { now: FIXED_NOW });
  assert.ok(mixin.includes("proxy-groups:"));
  assert.equal(routerEng.buildFullConfig(proj), "");
  assert.equal(routerEng.buildOverrideScript(proj), "");
  assert.equal(routerEng.buildNikkiDeployScript(proj), "");
});

test("Nikki 同名成员与主用户分组前缀消歧：主用户 [小明] 与重名成员 [小明·mate_dup] 严格不冲突且可往返", async () => {
  const { parsePulledNikkiState } = await import("../src/engine.mjs");
  const proj = makeMultiUserProject();
  proj.nikki.members = [
    { ...proj.nikki.members[0], name: "小明" },
    {
      id: "mate_dup",
      name: "小明",
      role: "member",
      enabled: true,
      devices: [{ name: "Dup-Phone", ip: "192.168.10.222", mac: "", staticDhcp: false }],
      providers: ["03_roommate_a"],
      groupPreset: "regions",
      rulePreset: "cn-direct",
      includeDirectToggle: true
    }
  ];

  const yamlText = buildNikkiConfig(proj, { now: FIXED_NOW, carrierYaml: makeSyntheticCarrierYaml() });
  assert.equal(verifyNikkiConfig(yamlText, proj), true);
  const doc = parseYaml(yamlText);

  const ownerEntry = doc["proxy-groups"].find((g) => g.name === `[小明] ${ENTRY_GROUP_LABEL}`);
  const dupEntry = doc["proxy-groups"].find((g) => g.name === `[小明·mate_dup] ${ENTRY_GROUP_LABEL}`);
  const ownerHk = doc["proxy-groups"].find((g) => g.name === "[小明] 🇭🇰 香港");
  const dupHk = doc["proxy-groups"].find((g) => g.name === "[小明·mate_dup] 🇭🇰 香港");

  assert.ok(ownerEntry && dupEntry && ownerHk && dupHk, "同名主用户与成员应分别获得 [小明] 与 [小明·mate_dup] 前缀");
  assert.equal(ownerHk["include-all-proxies"], true);
  assert.equal(dupHk["include-all-proxies"], undefined);
  assert.deepEqual(dupHk.use, ["03_roommate_a"]);
  assert.equal(doc["sub-rules"].user_me[doc["sub-rules"].user_me.length - 1], `MATCH,[小明] ${ENTRY_GROUP_LABEL}`);
  assert.equal(doc["sub-rules"].user_mate_dup[doc["sub-rules"].user_mate_dup.length - 1], `MATCH,[小明·mate_dup] ${ENTRY_GROUP_LABEL}`);

  const pulled = parsePulledNikkiState({ profileYaml: yamlText });
  assert.equal(pulled.ok, true);
  assert.equal(pulled.nikki.members.length, 2);
  const pulledOwner = pulled.nikki.members.find((m) => m.id === "me");
  const pulledDup = pulled.nikki.members.find((m) => m.id === "mate_dup");
  assert.equal(pulledOwner.name, "小明");
  assert.equal(pulledDup.name, "小明");
  assert.deepEqual(pulledDup.providers, ["03_roommate_a"]);
  assert.equal(pulled.ownerProjectPatch.ruleItems[pulled.ownerProjectPatch.ruleItems.length - 1].raw, `MATCH,${ENTRY_GROUP_LABEL}`);
});

test("Nikki SUB-RULE 防 DIRECT DNS 死锁：输出 direct-nameserver + 海外 DoT 绑定代理出站 + 无可用代理组降级与自检拦截", () => {
  // 1) 标准多用户（fallbackAction: DIRECT）：direct-nameserver 走国内 DoH，海外 DoT 显式绑定主用户入口组
  const proj = makeMultiUserProject();
  proj.nikki.fallbackAction = "DIRECT";
  const yamlText = buildNikkiConfig(proj, { now: FIXED_NOW, carrierYaml: makeSyntheticCarrierYaml() });
  assert.equal(verifyNikkiConfig(yamlText, proj), true);
  const doc = parseYaml(yamlText);

  assert.equal(doc.dns["respect-rules"], true);
  assert.deepEqual(doc.dns["direct-nameserver"], ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]);
  assert.equal(doc.dns["direct-nameserver-follow-policy"], false);
  assert.deepEqual(doc.dns["nameserver-policy"]["geosite:geolocation-!cn"], [
    `tls://8.8.8.8#[我] ${ENTRY_GROUP_LABEL}`,
    `tls://1.1.1.1#[我] ${ENTRY_GROUP_LABEL}`
  ]);
  assert.deepEqual(doc.dns["nameserver-policy"]["geosite:cn,private"], [
    "https://223.5.5.5/dns-query#DIRECT",
    "https://doh.pub/dns-query#DIRECT"
  ]);
  assert.ok(
    doc.dns.nameserver.every((s) => s.endsWith("#DIRECT")),
    "respect-rules 开启时主 nameserver 应显式 #DIRECT 避免掉入 MATCH,REJECT"
  );

  // 2) fallbackAction: REJECT 同样不死锁
  const rejectProj = makeMultiUserProject();
  rejectProj.nikki.fallbackAction = "REJECT";
  const rejectYaml = buildNikkiConfig(rejectProj, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(rejectYaml, rejectProj), true);
  const rejectDoc = parseYaml(rejectYaml);
  assert.equal(rejectDoc.rules[rejectDoc.rules.length - 1], "MATCH,REJECT");
  assert.deepEqual(rejectDoc.dns["nameserver-policy"]["geosite:geolocation-!cn"], [
    `tls://8.8.8.8#[我] ${ENTRY_GROUP_LABEL}`,
    `tls://1.1.1.1#[我] ${ENTRY_GROUP_LABEL}`
  ]);
  assert.deepEqual(rejectDoc.dns["direct-nameserver"], ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]);

  // 3) 成员名含 URL fragment 非安全字符（&）时回退顶层 IP-CIDR 代理规则（位于 SUB-RULE 之后、MATCH 之前）
  const specialProj = makeMultiUserProject();
  specialProj.nikki.members[0].name = "A&B";
  const specialYaml = buildNikkiConfig(specialProj, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(specialYaml, specialProj), true);
  const specialDoc = parseYaml(specialYaml);
  assert.deepEqual(specialDoc.dns["nameserver-policy"]["geosite:geolocation-!cn"], [
    "tls://8.8.8.8",
    "tls://1.1.1.1"
  ]);
  const lastSubIdx = specialDoc.rules.findLastIndex((r) => r.startsWith("SUB-RULE,"));
  const dnsRule8Idx = specialDoc.rules.indexOf(`IP-CIDR,8.8.8.8/32,[A&B] ${ENTRY_GROUP_LABEL},no-resolve`);
  const dnsRule1Idx = specialDoc.rules.indexOf(`IP-CIDR,1.1.1.1/32,[A&B] ${ENTRY_GROUP_LABEL},no-resolve`);
  const matchIdx = specialDoc.rules.length - 1;
  assert.ok(dnsRule8Idx > lastSubIdx && dnsRule8Idx < matchIdx, "8.8.8.8 兜底代理规则必须位于 SUB-RULE 之后、MATCH 之前");
  assert.ok(dnsRule1Idx > lastSubIdx && dnsRule1Idx < matchIdx, "1.1.1.1 兜底代理规则必须位于 SUB-RULE 之后、MATCH 之前");

  // 4) 无可用代理组时：关闭 respect-rules 且海外策略回退国内 DoH，避免直连 8.8.8.8:853 超时
  const noProxyProj = defaultProject();
  noProxyProj.providers = [];
  noProxyProj.customNodes = [];
  noProxyProj.nikki = {
    enabled: true,
    fallbackAction: "DIRECT",
    members: [
      {
        id: "me",
        name: "仅直连",
        role: "owner",
        enabled: true,
        devices: [{ name: "PC", ip: "192.168.10.10", mac: "", staticDhcp: false }],
        providers: [],
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: true
      }
    ]
  };
  const noProxyYaml = buildNikkiConfig(noProxyProj, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(noProxyYaml, noProxyProj), true);
  const noProxyDoc = parseYaml(noProxyYaml);
  assert.equal(noProxyDoc.dns["respect-rules"], false);
  assert.deepEqual(noProxyDoc.dns["nameserver-policy"]["geosite:geolocation-!cn"], [
    "https://223.5.5.5/dns-query",
    "https://doh.pub/dns-query"
  ]);

  // 5) Mixin 叠层同样输出 direct-nameserver 与 direct-nameserver-follow-policy: false
  const mixinProj = makeMultiUserProject();
  mixinProj.nikki.profileMode = "mixin";
  const mixinDoc = parseYaml(buildNikkiMixin(mixinProj, { now: FIXED_NOW }));
  assert.deepEqual(mixinDoc.dns["direct-nameserver"], ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]);
  assert.equal(mixinDoc.dns["direct-nameserver-follow-policy"], false);

  // 6) verifyNikkiConfig 负面断言：缺少 direct-nameserver、follow-policy=true 或裸海外 DoT 必须报错
  assert.throws(
    () => verifyNikkiConfig(yamlText.replace(/  direct-nameserver:[\s\S]*?direct-nameserver-follow-policy: false\n/, ""), proj),
    /direct-nameserver/
  );
  assert.throws(
    () => verifyNikkiConfig(yamlText.replace("direct-nameserver-follow-policy: false", "direct-nameserver-follow-policy: true"), proj),
    /direct-nameserver-follow-policy/
  );
  assert.throws(
    () => verifyNikkiConfig(yamlText.replace(`tls://8.8.8.8#[我] ${ENTRY_GROUP_LABEL}`, "tls://8.8.8.8"), proj),
    /geosite:geolocation-!cn/
  );
});

test("Nikki 配置（Standalone / Carrier / Mixin）：Sniffer 嗅探 Steam CM TLS 端口段并放行 12 条国内 Steam CDN 出 Fake-IP", () => {
  const proj = makeMultiUserProject();
  const standaloneDoc = parseYaml(buildNikkiConfig(proj, { now: FIXED_NOW }));
  const carrierDoc = parseYaml(buildNikkiConfig(proj, { now: FIXED_NOW, carrierYaml: makeSyntheticCarrierYaml() }));

  for (const [label, doc] of [["standalone", standaloneDoc], ["carrier", carrierDoc]]) {
    assert.equal(doc.sniffer.enable, true, `${label} 应开启 sniffer`);
    assert.deepEqual(doc.sniffer.sniff.HTTP, {
      ports: [80, "8080-8880"],
      "override-destination": true
    }, `${label} HTTP sniffer 应保持不变`);
    assert.deepEqual(doc.sniffer.sniff.TLS, {
      ports: [443, 8443, "27017-27039"]
    }, `${label} TLS sniffer 应补齐 27017-27039 且不设 override-destination`);
    assert.equal(doc.sniffer.sniff.TLS["override-destination"], undefined);
    assert.deepEqual(doc.sniffer.sniff.QUIC, { ports: [443, 8443] });

    const filters = doc.dns["fake-ip-filter"];
    for (const orig of ["*.lan", "*.local", "+.xboxlive.com", "+.push.apple.com"]) {
      assert.ok(filters.includes(orig), `${label} 原有 fake-ip-filter 不可丢失: ${orig}`);
    }
    for (const cdn of DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER) {
      assert.ok(filters.includes(cdn), `${label} fake-ip-filter 应包含 ${cdn}`);
    }
    assert.ok(!filters.includes("alibaba.cdn.steampipe.steamcontent.com"), `${label} 不得加入 alibaba.cdn.steampipe.steamcontent.com`);
    assert.ok(!filters.includes("+.steamcontent.com"), `${label} 不得加入 +.steamcontent.com`);
  }

  // Mixin 叠层输出 sniffer（含 27017-27039），且部署 Hook 在非 whitelist 模式下追加 Steam 国内 CDN 至 fake-ip-filter
  const mixinProj = makeMultiUserProject();
  mixinProj.nikki.profileMode = "mixin";
  const mixinDoc = parseYaml(buildNikkiMixin(mixinProj, { now: FIXED_NOW }));
  assert.deepEqual(mixinDoc.sniffer.sniff.TLS, { ports: [443, 8443, "27017-27039"] });
  assert.equal(mixinDoc.sniffer.sniff.TLS["override-destination"], undefined);
  assert.equal(mixinDoc.dns["fake-ip-filter"], undefined, "Mixin 叠层不得直接覆盖远程主订阅的 fake-ip-filter 数组");

  const mixinDeploy = buildNikkiDeployScript(mixinProj, { now: FIXED_NOW });
  assert.ok(mixinDeploy.includes("NEED_STEAM_FILTER"), "Mixin Hook 应检测缺失的国内 Steam CDN fake-ip-filter");
  for (const cdn of DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER) {
    assert.ok(mixinDeploy.includes(cdn), `Mixin Hook 应追加 ${cdn}`);
  }

  // AND/NETWORK 逻辑规则（如拦截 UDP 443 QUIC 防止 udp:false 节点穿透 SUB-RULE）可正常校验并渲染进 sub-rules
  const quicProj = makeMultiUserProject();
  quicProj.rules.items.unshift({ raw: "AND,((NETWORK,UDP),(DST-PORT,443)),REJECT", source: "custom", modified: false });
  assert.deepEqual(validateProject(quicProj).errors, []);
  const quicYaml = buildNikkiConfig(quicProj, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(quicYaml, quicProj), true);
  const quicDoc = parseYaml(quicYaml);
  assert.equal(quicDoc["sub-rules"].user_me[0], "AND,((NETWORK,UDP),(DST-PORT,443)),REJECT");
});

test("审计回归 #3/#4/#5/#8/#15/#17/#18/#19/#20/#24/#27：Nikki 隔离、规则集去重、Mixin DNS、CNAME、回环过滤与校验边界", () => {
  // #3: customNodes dialer-proxy 指向策略组时同步重命名为带前缀组名（含 advanced["dialer-proxy"]）
  const pDialer = makeMultiUserProject();
  pDialer.customNodes = [
    {
      name: "Landing1",
      type: "vless",
      server: "2.2.2.2",
      port: 443,
      uuid: "11111111-1111-1111-1111-111111111111",
      "dialer-proxy": "🇯🇵 日本"
    },
    {
      name: "Landing2",
      type: "vless",
      server: "3.3.3.3",
      port: 443,
      uuid: "22222222-2222-2222-2222-222222222222",
      advanced: { "dialer-proxy": "🇭🇰 香港" }
    }
  ];
  pDialer.nikki.members[0].providers.push("p_custom");
  const dialerDoc = parseYaml(buildNikkiConfig(pDialer, { now: FIXED_NOW }));
  assert.equal(dialerDoc["proxy-providers"].p_custom.payload[0]["dialer-proxy"], "[我] 🇯🇵 日本");
  assert.equal(dialerDoc["proxy-providers"].p_custom.payload[1]["dialer-proxy"], "[我] 🇭🇰 香港");
  assert.ok(dialerDoc["proxy-groups"].some((g) => g.name === "[我] 🇯🇵 日本"));

  // #4: 根工程同签名 customRuleProvider 去重后主用户 RULE-SET 同步重映射到保留名，不留悬空引用
  const pDedup = makeMultiUserProject();
  pDedup.customRuleProviders = [{
    name: "my_cn",
    behavior: "domain",
    format: "mrs",
    url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs",
    interval: 86400
  }];
  pDedup.rules.items.unshift({ raw: "RULE-SET,my_cn,DIRECT", source: "custom", modified: false });
  assert.deepEqual(validateProject(pDedup).errors, []);
  const dedupDoc = parseYaml(buildNikkiConfig(pDedup, { now: FIXED_NOW }));
  assert.equal(dedupDoc["rule-providers"].my_cn, undefined);
  assert.ok(dedupDoc["rule-providers"].direct);
  assert.ok(dedupDoc["sub-rules"].user_me.includes("RULE-SET,direct,DIRECT"));
  assert.ok(!dedupDoc["sub-rules"].user_me.some((r) => r.includes("my_cn")));

  // #5: 导入成员逻辑规则 AND/OR/NOT 内嵌 RULE-SET 同步重映射至命名空间 u_<id>__<name>
  const pLogic = makeMultiUserProject();
  pLogic.customRuleProviders = [{ name: "shared_rp", behavior: "domain", format: "mrs", url: "https://example.com/owner.mrs", interval: 86400 }];
  pLogic.rules.items.unshift({ raw: "RULE-SET,shared_rp,DIRECT", source: "custom", modified: false });
  const bobProj = defaultProject();
  bobProj.providers = [{ id: "01_b", name: "B", url: "https://b.example/sub", prefix: "[B] " }];
  bobProj.customRuleProviders = [{ name: "shared_rp", behavior: "domain", format: "mrs", url: "https://example.com/bob.mrs", interval: 86400 }];
  bobProj.rules.items.unshift({ raw: "AND,((RULE-SET,shared_rp),(NETWORK,TCP)),🚀 节点选择", source: "custom", modified: false });
  pLogic.nikki.members = [
    pLogic.nikki.members[0],
    {
      id: "bob",
      name: "Bob",
      role: "member",
      enabled: true,
      devices: [{ name: "Phone", ip: "192.168.10.120", mac: "", staticDhcp: false }],
      providers: [],
      importMode: "full",
      importedProject: bobProj
    }
  ];
  const logicDoc = parseYaml(buildNikkiConfig(pLogic, { now: FIXED_NOW }));
  assert.ok(logicDoc["rule-providers"].u_bob__shared_rp);
  assert.equal(logicDoc["sub-rules"].user_bob[0], "AND,((RULE-SET,u_bob__shared_rp),(NETWORK,TCP)),[Bob] 🚀 节点选择");

  // #8: buildNikkiMixin 默认含 doh.pub 时正确输出 default-nameserver
  const pMixin = makeMultiUserProject();
  pMixin.nikki.profileMode = "mixin";
  const mixinDoc = parseYaml(buildNikkiMixin(pMixin, { now: FIXED_NOW }));
  assert.ok(Array.isArray(mixinDoc.dns["default-nameserver"]) && mixinDoc.dns["default-nameserver"].length > 0);

  // #15 & #17: fullConfig.dnsCn 含回环地址与 [IPv6]:port 时均不崩溃且生成合法 YAML
  const pDnsEdge = makeMultiUserProject();
  pDnsEdge.fullConfig = { base: "mihomo", tun: false, dnsCn: ["127.0.0.1:5335", "[2400:3200::1]:53", "https://doh.pub/dns-query"] };
  const dnsEdgeYaml = buildNikkiConfig(pDnsEdge, { now: FIXED_NOW });
  const dnsEdgeDoc = parseYaml(dnsEdgeYaml);
  assert.ok(!dnsEdgeDoc.dns["proxy-server-nameserver"].includes("127.0.0.1:5335"));
  assert.ok(dnsEdgeDoc.dns["proxy-server-nameserver"].includes("[2400:3200::1]:53"));

  // #18: domain: 前缀 hosts CNAME 在 Nikki 配置与 Mixin Hook 中均正确剥离并保护
  const pCname = makeMultiUserProject();
  pCname.providers[0].extraHosts = { "entry.example.com": "domain:real-cdn.example.com" };
  const cnameDoc = parseYaml(buildNikkiConfig(pCname, { now: FIXED_NOW }));
  assert.deepEqual(cnameDoc.dns["proxy-server-nameserver-policy"]["entry.example.com"], ["udp://127.0.0.1:1053"]);
  assert.ok(cnameDoc.dns["fake-ip-filter"].includes("real-cdn.example.com"));
  assert.ok(!cnameDoc.dns["fake-ip-filter"].includes("domain:real-cdn.example.com"));
  pCname.nikki.profileMode = "mixin";
  assert.ok(buildNikkiDeployScript(pCname, { now: FIXED_NOW }).includes('sub("(?i)^domain:"; "")'));

  // #19: 排在前面的直连无源成员与主载体 owner 同名时，verifyNikkiConfig 不误报崩溃
  const pSameName = defaultProject();
  pSameName.providers = [{ id: "p1", name: "A", url: "https://a.example/sub", prefix: "[A] " }];
  pSameName.carrierProvider = "p1";
  pSameName.nikki = {
    enabled: true,
    profileMode: "mixin",
    members: [
      { id: "guest", name: "Alice", role: "member", enabled: true, devices: [{ name: "tv", ip: "192.168.10.30", mac: "", staticDhcp: false }], providers: [], rulePreset: "direct" },
      { id: "me", name: "Alice", role: "owner", enabled: true, devices: [{ name: "pc", ip: "192.168.10.10", mac: "", staticDhcp: false }], providers: ["p1"] }
    ]
  };
  assert.deepEqual(validateProject(pSameName).errors, []);
  assert.doesNotThrow(() => buildNikkiMixin(pSameName, { now: FIXED_NOW }));

  // #20 & #24b: member.name 含逗号/换行与 profileFileName="." 被 validateProject 拦截
  const pBadMeta = makeMultiUserProject();
  pBadMeta.nikki.profileFileName = ".";
  pBadMeta.nikki.members[0].name = "Dad,Mom\nX";
  const badMetaErrs = validateProject(pBadMeta).errors;
  assert.ok(badMetaErrs.some((e) => e.includes("profileFileName")));
  assert.ok(badMetaErrs.some((e) => e.includes("name 不得包含逗号")));
  assert.ok(badMetaErrs.some((e) => e.includes("name 不得包含换行")));

  // #27: 主载体含 fake-ip-filter-mode: whitelist 时保留 whitelist 模式且不混入黑名单默认值
  const wlCarrier = [
    "dns:",
    "  enhanced-mode: fake-ip",
    "  fake-ip-filter-mode: whitelist",
    "  fake-ip-filter:",
    '    - "+.google.com"',
    "proxies:",
    '  - { name: "HK 01", type: ss, server: 1.1.1.1, port: 443, cipher: aes-128-gcm, password: x }'
  ].join("\n");
  const pWl = makeMultiUserProject();
  const wlDoc = parseYaml(buildNikkiConfig(pWl, { now: FIXED_NOW, carrierYaml: wlCarrier }));
  assert.equal(wlDoc.dns["fake-ip-filter-mode"], "whitelist");
  assert.deepEqual(wlDoc.dns["fake-ip-filter"], ["+.google.com"]);
});
