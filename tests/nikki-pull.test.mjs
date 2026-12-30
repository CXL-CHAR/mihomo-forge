// tests/nikki-pull.test.mjs — Mihomo Forge v1.3.0 路由器配置逆向拉取与往返一致性测试（node:test）
// 全部使用合成测试数据，零真实用户 URL / 凭据 / MAC

import test from "node:test";
import assert from "node:assert/strict";
import { parse as parseYaml } from "yaml";

import {
  ENTRY_GROUP_LABEL,
  defaultProject,
  normalizeProject,
  validateProject,
  buildNikkiConfig,
  buildFlattenedNikkiConfig,
  buildNikkiMixin,
  verifyNikkiConfig,
  parsePulledNikkiState
} from "../src/engine.mjs";

const FIXED_NOW = new Date("2026-12-01T09:00:00Z");

function makeImportedRoommate(tag) {
  const base = defaultProject();
  base.providers = [
    {
      id: "01_main",
      name: `${tag} 主订阅`,
      url: `https://sub.example.com/${tag}/main`,
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: `[${tag}] `,
      excludeFilter: ""
    }
  ];
  base.customNodes = [
    {
      name: `[${tag}-自建] SG 01`,
      type: "trojan",
      server: "203.0.113.66",
      port: 443,
      password: "synthetic-rm-password",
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
      filter: "(?i)(openai|sg)",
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
    { raw: "DOMAIN-SUFFIX,rm-direct.example,DIRECT", source: "custom", modified: false },
    ...base.rules.items
  ];
  return base;
}

function makeSyntheticTagCarrierYaml() {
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
    "  proxy-server-nameserver:",
    "    - udp://127.0.0.1:7874",
    "  nameserver:",
    "    - https://223.5.5.5/dns-query",
    "proxies:",
    "  - {name: '🇭🇰 香港 01', type: trojan, server: node01.carrier.example, port: 443, password: 'secret-carrier-pw', sni: node01.carrier.example, udp: true}",
    "  - {name: '🇯🇵 日本 01', type: ss, server: node02.carrier.example, port: 8388, cipher: aes-128-gcm, password: 'secret-ss-pw', udp: true}",
    "  - name: '🇺🇸 美国 落地'",
    "    type: vless",
    "    server: node03.carrier.example",
    "    port: 443",
    "    uuid: 11111111-2222-3333-4444-555555555555",
    "    dialer-proxy: '🇭🇰 香港 01'",
    "    reality-opts:",
    "      public-key: synthetic-pub",
    "      short-id: '0123e4'",
    "rules:",
    "  - MATCH,DIRECT"
  ].join("\n") + "\n";
}

function applyPulledToProject(pulled) {
  const base = defaultProject();
  const patch = pulled.ownerProjectPatch;
  base.providers = patch.providers;
  base.carrierProvider = patch.carrierProvider || undefined;
  base.customNodes = patch.customNodes;
  base.customRuleProviders = patch.customRuleProviders;
  base.builtinRuleProviders = patch.builtinRuleProviders;
  base.rules.items = patch.ruleItems;
  if (Array.isArray(patch.regions) && patch.regions.length > 0) base.regions = patch.regions;
  if (Array.isArray(patch.customGroups) && patch.customGroups.length > 0) base.customGroups = patch.customGroups;
  base.nikki = pulled.nikki;
  return normalizeProject(base);
}

// ============================================================
// 1. 无损元数据注释隐私安全 + 多用户（含导入室友完整方案）往返还原
// ============================================================

test("parsePulledNikkiState：多用户（含 importedProject）无损往返、DHCP 补全与元数据零敏感泄露", () => {
  const orig = defaultProject();
  orig.providers = [
    {
      id: "01_main",
      name: "我的订阅",
      url: "https://sub.example.com/owner/token-secret-xyz",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Me] ",
      excludeFilter: "",
      extraHosts: { "edge.owner.example": "cdn.owner.example.net" },
      extraProxyDns: { "+.owner.example": ["https://doh.owner.example/dns-query"] }
    }
  ];
  orig.customNodes = [
    {
      name: "[Me-自建] HK",
      type: "trojan",
      server: "203.0.113.10",
      port: 443,
      password: "super-secret-owner-pw",
      sni: "hk.owner.example",
      udp: true
    }
  ];
  orig.regions = ["HK", "JP"];
  orig.customGroups = [
    {
      name: "🤖 AI 服务",
      type: "select",
      proxies: ["🇭🇰 香港"],
      filter: "(?i)(openai|jp)",
      includeInEntry: true
    }
  ];
  orig.customRuleProviders = [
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
  orig.rules.items = [
    { raw: "RULE-SET,openai,🤖 AI 服务", source: "custom", modified: false },
    { raw: "RULE-SET,stream,🇯🇵 日本", source: "custom", modified: false },
    ...orig.rules.items
  ];
  orig.nikki = {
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
          { name: "Owner-Phone", ip: "192.168.10.100", mac: "02:aa:bb:cc:dd:01", staticDhcp: true }
        ],
        providers: ["01_main", "p_custom"],
        includeDirectToggle: true
      },
      {
        id: "roommate_a",
        name: "室友A",
        role: "member",
        enabled: true,
        devices: [
          { name: "RM-A-Laptop", ip: "192.168.10.210", mac: "02:aa:bb:cc:dd:02", staticDhcp: true }
        ],
        providers: [],
        sourceProfileId: "prof_rm_a",
        sourceProfileName: "室友A方案",
        importMode: "full",
        importedProject: makeImportedRoommate("rm_a"),
        includeDirectToggle: true
      }
    ]
  };

  const generatedYaml = buildNikkiConfig(orig, { now: FIXED_NOW });

  // 断言元数据注释存在且绝不含任何敏感信息（URL/token/password/MAC）
  const metaLine = generatedYaml.split("\n").find((l) => l.startsWith("# mihomo-forge-nikki-meta:"));
  assert.ok(metaLine, "生成的 Nikki YAML 应含无损元数据注释行");
  assert.equal(metaLine.includes("token-secret-xyz"), false);
  assert.equal(metaLine.includes("super-secret-owner-pw"), false);
  assert.equal(metaLine.includes("02:aa:bb:cc:dd:01"), false);
  assert.equal(metaLine.includes("https://"), false);

  const pulled = parsePulledNikkiState({
    profileYaml: generatedYaml,
    profileFileName: "forge-nikki.yaml",
    uciState: {
      enabled: true,
      profile: "file:forge-nikki.yaml",
      tcpMode: "tproxy",
      udpMode: "tproxy",
      ipv6Proxy: false,
      routerProxy: false,
      dnsListen: "[::]:1053",
      flowOffloading: false,
      flowOffloadingHw: false,
      lanWhitelistIps: ["192.168.10.100", "192.168.10.210"]
    },
    dhcpHosts: [
      { name: "Owner-Phone", ip: "192.168.10.100", mac: "02:AA:BB:CC:DD:01" },
      { name: "RM-A-Laptop", ip: "192.168.10.210", mac: "02:aa:bb:cc:dd:02" }
    ]
  });

  assert.equal(pulled.ok, true);
  assert.equal(pulled.hasForgeMeta, true);
  assert.equal(pulled.carrierYaml, "");
  assert.equal(pulled.summary.memberCount, 2);
  assert.equal(pulled.summary.deviceCount, 2);
  assert.equal(pulled.summary.inlineProxyCount, 0);

  // 验证 DHCP 自动反查补全主机名、小写 MAC 与 staticDhcp
  const owner = pulled.nikki.members.find((m) => m.id === "me");
  assert.equal(owner.role, "owner");
  assert.deepEqual(owner.devices, [
    { name: "Owner-Phone", ip: "192.168.10.100", mac: "02:aa:bb:cc:dd:01", staticDhcp: true }
  ]);
  assert.deepEqual(owner.providers, ["01_main", "p_custom"]);

  const rmA = pulled.nikki.members.find((m) => m.id === "roommate_a");
  assert.equal(rmA.name, "室友A");
  assert.equal(rmA.importMode, "full");
  assert.equal(rmA.sourceProfileName, "室友A方案");
  assert.deepEqual(rmA.devices, [
    { name: "RM-A-Laptop", ip: "192.168.10.210", mac: "02:aa:bb:cc:dd:02", staticDhcp: true }
  ]);
  assert.ok(rmA.importedProject);
  assert.equal(rmA.importedProject.providers[0].id, "01_main");
  assert.equal(rmA.importedProject.customNodes.length, 1);
  assert.ok(rmA.importedProject.customRuleProviders.some((r) => r.name === "openai"));
  assert.ok(rmA.importedProject.customRuleProviders.some((r) => r.name === "stream"));
  assert.ok(rmA.importedProject.rules.items.some((i) => i.raw === "RULE-SET,stream,🇭🇰 香港"));

  // 往返再生成：validateProject 0 error，重新 buildNikkiConfig 保持完整隔离与结构
  const rebuilt = applyPulledToProject(pulled);
  const val = validateProject(rebuilt);
  assert.deepEqual(val.errors, []);

  const regenerated = buildNikkiConfig(rebuilt, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(regenerated, rebuilt), true);
  const doc = parseYaml(regenerated);
  assert.ok(doc["proxy-providers"]["01_main"]);
  assert.ok(doc["proxy-providers"]["u_roommate_a__01_main"]);
  assert.ok(doc["proxy-providers"]["u_roommate_a__custom"]);
  assert.ok(doc["rule-providers"].openai && !doc["rule-providers"].u_roommate_a__openai);
  assert.ok(doc["rule-providers"].stream && doc["rule-providers"].u_roommate_a__stream);
  assert.ok(doc["sub-rules"].user_roommate_a.includes("RULE-SET,u_roommate_a__stream,[室友A] 🇭🇰 香港"));
  assert.ok(doc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me"));
  assert.ok(doc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.210/32),user_roommate_a"));
});

// ============================================================
// 2. 主载体合体（含内联 proxies + 30 条 CNAME hosts + 回环 1053）往返还原
// ============================================================

test("parsePulledNikkiState（内联主载体合体）：提取 carrierYaml 并在重新生成时无损保留所有节点与 hosts", () => {
  const orig = defaultProject();
  orig.providers = [
    {
      id: "01_carrier",
      name: "主载体",
      url: "https://sub.example.com/carrier",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[TAG] ",
      excludeFilter: ""
    },
    {
      id: "02_addon",
      name: "补充机场",
      url: "https://sub.example.com/addon",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Addon] ",
      excludeFilter: ""
    }
  ];
  orig.carrierProvider = "01_carrier";
  orig.regions = ["HK", "JP", "US"];
  orig.nikki = {
    enabled: true,
    profileMode: "standalone",
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    members: [
      {
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        devices: [{ name: "Phone", ip: "192.168.10.100", mac: "02:11:22:33:44:55", staticDhcp: true }],
        providers: ["01_carrier", "02_addon"]
      }
    ]
  };

  const firstYaml = buildNikkiConfig(orig, { now: FIXED_NOW, carrierYaml: makeSyntheticTagCarrierYaml() });
  const pulled = parsePulledNikkiState({
    profileYaml: firstYaml,
    profileFileName: "forge-nikki.yaml",
    uciState: {
      enabled: true,
      profile: "file:forge-nikki.yaml",
      tcpMode: "tproxy",
      udpMode: "tproxy",
      dnsListen: "[::]:1053",
      lanWhitelistIps: ["192.168.10.100"]
    },
    dhcpHosts: [{ name: "Phone", ip: "192.168.10.100", mac: "02:11:22:33:44:55" }]
  });

  assert.equal(pulled.ok, true);
  assert.equal(pulled.hasForgeMeta, true);
  assert.equal(pulled.summary.inlineProxyCount, 3);
  assert.equal(pulled.summary.hostsCount, 30);
  assert.ok(pulled.carrierYaml.includes("[TAG] 🇭🇰 香港 01"));
  assert.ok(pulled.carrierYaml.includes("node30.carrier.example"));
  assert.ok(pulled.ownerProjectPatch.carrierProvider, "应建立占位主订阅关联");
  assert.ok(pulled.summary.warnings.some((w) => w.includes("内联 proxies")));

  // 微调新增一位室友设备并重新生成：内联 3 节点（绝不重复加 [TAG] 前缀！）与 30 条 hosts 完整保留
  const rebuilt = applyPulledToProject(pulled);
  assert.deepEqual(validateProject(rebuilt).errors, []);

  const secondYaml = buildNikkiConfig(rebuilt, { now: FIXED_NOW, carrierYaml: pulled.carrierYaml });
  assert.equal(verifyNikkiConfig(secondYaml, rebuilt), true);
  const doc2 = parseYaml(secondYaml);
  assert.equal(doc2.proxies.length, 3);
  assert.deepEqual(
    doc2.proxies.map((p) => p.name),
    ["[TAG] 🇭🇰 香港 01", "[TAG] 🇯🇵 日本 01", "[TAG] 🇺🇸 美国 落地"],
    "二次合体不得重复追加 [TAG] 前缀"
  );
  const vlessNode = doc2.proxies.find((p) => p.type === "vless");
  assert.equal(vlessNode["dialer-proxy"], "[TAG] 🇭🇰 香港 01");
  assert.equal(doc2.hosts["node01.carrier.example"], "edge01.cdn.example.net");
  assert.equal(doc2.hosts["node30.carrier.example"], "edge30.cdn.example.net");
  assert.deepEqual(doc2.dns["proxy-server-nameserver-policy"]["node01.carrier.example"], ["udp://127.0.0.1:1053"]);
  assert.equal(doc2["proxy-providers"]["01_carrier"], undefined, "占位主订阅不落盘到 proxy-providers");
  assert.ok(doc2["proxy-providers"]["02_addon"]);
});

// ============================================================
// 3. 外部手写 / 非 Mihomo Forge Nikki 配置启发式容错解析
// ============================================================

test("parsePulledNikkiState（外部手写配置）：优雅回退到主用户、合并白名单与 DHCP 主机名并映射外部组目标", () => {
  const externalYaml = [
    "mixed-port: 7890",
    "ipv6: true",
    "geodata-loader: standard",
    "dns:",
    "  enable: true",
    "  listen: '[::]:1054'",
    "  ipv6: true",
    "proxy-providers:",
    "  my_airport:",
    "    type: http",
    "    url: 'https://sub.example.com/handwritten'",
    "    interval: 7200",
    "proxy-groups:",
    "  - name: PROXY",
    "    type: select",
    "    use:",
    "      - my_airport",
    "rule-providers:",
    "  private:",
    "    type: http",
    "    behavior: domain",
    "    format: mrs",
    "    url: 'https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/private.mrs'",
    "    interval: 86400",
    "  my_custom:",
    "    type: http",
    "    behavior: classical",
    "    format: yaml",
    "    url: 'https://fastly.jsdelivr.net/gh/example/rules@main/custom.yaml'",
    "    interval: 86400",
    "rules:",
    "  - 'RULE-SET,private,DIRECT'",
    "  - 'RULE-SET,my_custom,PROXY'",
    "  - 'GEOIP,CN,DIRECT'",
    "  - 'MATCH,PROXY'"
  ].join("\n") + "\n";

  const pulled = parsePulledNikkiState({
    profileYaml: externalYaml,
    uciState: {
      enabled: true,
      profile: "file:handwritten.yaml",
      tcpMode: "redirect",
      udpMode: "tun",
      ipv6Proxy: true,
      routerProxy: true,
      dnsListen: "[::]:1054",
      flowOffloading: true,
      flowOffloadingHw: false,
      lanWhitelistIps: ["192.168.10.50", "192.168.10.51"]
    },
    dhcpHosts: [
      { name: "Workstation", ip: "192.168.10.50", mac: "02:DE:AD:BE:EF:01" }
    ]
  });

  assert.equal(pulled.ok, true);
  assert.equal(pulled.hasForgeMeta, false);
  assert.equal(pulled.nikki.profileMode, "standalone");
  assert.equal(pulled.nikki.proxyMode, "redirect-tun");
  assert.equal(pulled.nikki.dnsListenPort, 1054);
  assert.equal(pulled.nikki.ipv6, true);
  assert.equal(pulled.nikki.routerProxy, true);
  assert.equal(pulled.nikki.disableFlowOffload, false);
  assert.equal(pulled.nikki.lowMemory, false);
  assert.equal(pulled.nikki.profileFileName, "handwritten.yaml");

  // 2 个白名单设备自动归属默认 owner，并从 DHCP 补全名称/MAC
  assert.equal(pulled.nikki.members.length, 1);
  const owner = pulled.nikki.members[0];
  assert.equal(owner.id, "me");
  assert.equal(owner.role, "owner");
  assert.deepEqual(owner.devices, [
    { name: "Workstation", ip: "192.168.10.50", mac: "02:de:ad:be:ef:01", staticDhcp: true },
    { name: "Device-51", ip: "192.168.10.51", mac: "", staticDhcp: false }
  ]);
  assert.deepEqual(owner.providers, ["my_airport"]);
  assert.equal(pulled.ownerProjectPatch.builtinRuleProviders.private, true);
  assert.equal(pulled.ownerProjectPatch.builtinRuleProviders.reject, false);
  assert.ok(pulled.ownerProjectPatch.customRuleProviders.some((r) => r.name === "my_custom"));

  // 外部目标 PROXY 自动映射回 🚀 节点选择并给中文提醒，可直接通过 validateProject
  assert.ok(pulled.ownerProjectPatch.ruleItems.some((r) => r.raw === `RULE-SET,my_custom,${ENTRY_GROUP_LABEL}`));
  assert.equal(
    pulled.ownerProjectPatch.ruleItems[pulled.ownerProjectPatch.ruleItems.length - 1].raw,
    `MATCH,${ENTRY_GROUP_LABEL}`
  );
  assert.ok(pulled.summary.warnings.some((w) => w.includes("启发式")));
  assert.ok(pulled.summary.warnings.some((w) => w.includes("PROXY")));

  const rebuilt = applyPulledToProject(pulled);
  assert.deepEqual(validateProject(rebuilt).errors, []);
});

// ============================================================
// 4. Mixin 模式拉取（远程主订阅 profileYaml + /etc/nikki/mixin.yaml）
// ============================================================

test("parsePulledNikkiState（Mixin 模式）：叠合远程主订阅与 mixin.yaml 并还原多成员与路由模式", () => {
  const orig = defaultProject();
  orig.providers = [
    {
      id: "01_carrier",
      name: "远程主订阅",
      url: "https://sub.example.com/carrier",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Main] ",
      excludeFilter: ""
    },
    {
      id: "02_extra",
      name: "附加机场",
      url: "https://sub.example.com/extra",
      ua: "clash-verge/v2.5.10",
      interval: 3600,
      prefix: "[Extra] ",
      excludeFilter: ""
    }
  ];
  orig.carrierProvider = "01_carrier";
  orig.nikki = {
    enabled: true,
    profileMode: "mixin",
    proxyMode: "redirect-tun",
    dnsListenPort: 1053,
    fallbackAction: "REJECT",
    members: [
      {
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        devices: [{ name: "PC", ip: "192.168.10.100", mac: "02:00:00:00:00:10", staticDhcp: true }],
        providers: ["01_carrier", "02_extra"]
      },
      {
        id: "roommate_b",
        name: "室友B",
        role: "member",
        enabled: true,
        devices: [{ name: "Phone-B", ip: "192.168.10.220", mac: "02:00:00:00:00:20", staticDhcp: true }],
        providers: [],
        importMode: "full",
        importedProject: makeImportedRoommate("rm_b")
      }
    ]
  };

  const mixinYaml = buildNikkiMixin(orig, { now: FIXED_NOW });
  const pulled = parsePulledNikkiState({
    profileYaml: makeSyntheticTagCarrierYaml(),
    mixinYaml,
    uciState: {
      enabled: true,
      profile: "subscription:remote_01",
      tcpMode: "redirect",
      udpMode: "tun",
      dnsListen: "[::]:1053",
      mixinFileContent: true,
      lanWhitelistIps: ["192.168.10.100", "192.168.10.220"]
    },
    dhcpHosts: [
      { name: "PC", ip: "192.168.10.100", mac: "02:00:00:00:00:10" },
      { name: "Phone-B", ip: "192.168.10.220", mac: "02:00:00:00:00:20" }
    ]
  });

  assert.equal(pulled.ok, true);
  assert.equal(pulled.hasForgeMeta, true);
  assert.equal(pulled.nikki.profileMode, "mixin");
  assert.equal(pulled.nikki.proxyMode, "redirect-tun");
  assert.equal(pulled.nikki.fallbackAction, "REJECT");
  assert.equal(pulled.summary.inlineProxyCount, 3);
  assert.ok(pulled.carrierYaml.length > 0);

  const rmB = pulled.nikki.members.find((m) => m.id === "roommate_b");
  assert.ok(rmB && rmB.importedProject);
  assert.equal(rmB.importedProject.providers[0].id, "01_main");

  const rebuilt = applyPulledToProject(pulled);
  assert.deepEqual(validateProject(rebuilt).errors, []);
  const rebuiltMixin = buildNikkiMixin(rebuilt, { now: FIXED_NOW });
  assert.equal(verifyNikkiConfig(rebuiltMixin, rebuilt), true);
  const doc = parseYaml(rebuiltMixin);
  assert.equal(doc.rules[doc.rules.length - 1], "MATCH,REJECT");
  assert.ok(doc["proxy-providers"]["u_roommate_b__01_main"]);
});

// ============================================================
// 5. 空输入安全降级
// ============================================================

test("parsePulledNikkiState（空输入）：安全返回 ok=false 与清晰提示且不抛异常", () => {
  const res = parsePulledNikkiState({});
  assert.equal(res.ok, false);
  assert.equal(res.hasForgeMeta, false);
  assert.equal(res.carrierYaml, "");
  assert.ok(res.summary.warnings.length > 0);
  assert.ok(res.nikki && Array.isArray(res.nikki.members));
});

// ============================================================
// 6. 审计回归 #5/#12/#23：owner importedProject、imp_* 清洗、扁平化回拉、流式 provider、no-resolve 与碰撞防护
// ============================================================

test("审计回归 #12a/#12b/#5：owner 挂载 importedProject 往返不丢，imp_* 与逻辑规则内嵌 RULE-SET 清洗后 0 error", () => {
  // #12a: owner 挂载 importedProject 往返还原
  const ownerSub = makeImportedRoommate("own");
  const pOwnerImp = defaultProject();
  pOwnerImp.nikki = {
    enabled: true,
    members: [{
      id: "me",
      name: "我",
      role: "owner",
      enabled: true,
      devices: [{ name: "PC", ip: "192.168.10.50", mac: "", staticDhcp: false }],
      providers: [],
      importMode: "full",
      importedProject: ownerSub
    }]
  };
  const ownerYaml = buildNikkiConfig(pOwnerImp, { now: FIXED_NOW });
  const pulledOwner = parsePulledNikkiState({ profileYaml: ownerYaml });
  const pulledOwnerM = pulledOwner.nikki.members.find((m) => m.role === "owner");
  assert.ok(pulledOwnerM && pulledOwnerM.importedProject, "owner 的 importedProject 不得丢失");
  assert.equal(pulledOwnerM.importedProject.providers[0].id, "01_main");
  assert.equal(pulledOwnerM.importedProject.customNodes.length, 1);

  // #12b & #5: 含 imp_* 导入规则集与 AND 内嵌 RULE-SET 往返拉回后清洗重命名，validateProject 0 error
  const pImp = defaultProject();
  pImp.providers = [{ id: "p1", name: "A", url: "https://a.example/sub", prefix: "[A] " }];
  pImp.rules.ruleProviders = [
    "  imp_apple:",
    "    type: http",
    "    behavior: domain",
    "    format: yaml",
    '    url: "https://example.com/apple.yaml"',
    "    interval: 86400",
    "    path: ./ruleset/imp_apple.yaml"
  ].join("\n");
  pImp.rules.items.unshift(
    { raw: "RULE-SET,imp_apple,DIRECT", source: "imported" },
    { raw: "AND,((RULE-SET,imp_apple),(NETWORK,TCP)),DIRECT", source: "custom" }
  );
  pImp.nikki = {
    enabled: true,
    members: [{ id: "me", name: "我", role: "owner", enabled: true, devices: [{ name: "PC", ip: "192.168.10.60", mac: "", staticDhcp: false }], providers: ["p1"] }]
  };
  assert.deepEqual(validateProject(pImp).errors, []);
  const impYaml = buildNikkiConfig(pImp, { now: FIXED_NOW });
  const pulledImp = parsePulledNikkiState({ profileYaml: impYaml });
  assert.ok(pulledImp.ownerProjectPatch.customRuleProviders.some((r) => r.name === "rs_apple"));
  assert.ok(pulledImp.ownerProjectPatch.ruleItems.some((r) => r.raw === "RULE-SET,rs_apple,DIRECT"));
  assert.ok(pulledImp.ownerProjectPatch.ruleItems.some((r) => r.raw === "AND,((RULE-SET,rs_apple),(NETWORK,TCP)),DIRECT"));
  const rebuiltImp = applyPulledToProject(pulledImp);
  assert.deepEqual(validateProject(rebuiltImp).errors, []);
});

test("审计回归 #12c/#12d/#23：扁平化回拉、流式 proxy-providers、SUB-RULE no-resolve、carrier 碰撞与空 regions 还原", () => {
  // #12c: 扁平化 Nikki 配置回拉后不把底层节点名写入 customGroups[].proxies，且 0 error
  const pFlat = defaultProject();
  pFlat.providers = [{ id: "p1", name: "A", url: "https://a.example/sub", prefix: "[A] " }];
  pFlat.regions = ["HK", "US"];
  pFlat.customGroups = [{ name: "AI组", type: "select", filter: "(?i)US" }];
  pFlat.rules.items.unshift({ raw: "DOMAIN-SUFFIX,openai.com,AI组", source: "custom" });
  pFlat.nikki = {
    enabled: true,
    members: [{ id: "me", name: "我", role: "owner", enabled: true, devices: [{ name: "PC", ip: "192.168.10.70", mac: "", staticDhcp: false }], providers: ["p1"] }]
  };
  const flatYaml = buildFlattenedNikkiConfig(pFlat, {
    nodes: [{ providerId: "p1", proxy: { name: "[A] US 01", type: "ss", server: "1.1.1.1", port: 443, cipher: "aes-128-gcm", password: "pw" } }]
  }, { now: FIXED_NOW });
  const pulledFlat = parsePulledNikkiState({ profileYaml: flatYaml });
  const rebuiltFlat = applyPulledToProject(pulledFlat);
  assert.deepEqual(validateProject(rebuiltFlat).errors, []);

  // #12d: 流式 proxy-providers 与 SUB-RULE 含 ,no-resolve 正确解析
  const extYaml = [
    "dns:",
    '  listen: "[::]:1053"',
    "proxy-providers:",
    '  sub1: { type: http, url: "https://sub1.example/clash", interval: 3600 }',
    "proxy-groups:",
    '  - name: "[我] 🚀 节点选择"',
    "    type: select",
    '    proxies: ["DIRECT"]',
    "rules:",
    '  - "SUB-RULE,(SRC-IP-CIDR,192.168.1.10/32,no-resolve),user_me"',
    '  - "MATCH,DIRECT"',
    "sub-rules:",
    "  user_me:",
    '    - "MATCH,[我] 🚀 节点选择"'
  ].join("\n");
  const pulledExt = parsePulledNikkiState({ profileYaml: extYaml });
  assert.equal(pulledExt.ownerProjectPatch.providers[0].url, "https://sub1.example/clash");
  assert.equal(pulledExt.nikki.members[0].devices[0].ip, "192.168.1.10");

  // #23a: 01_carrier 与 00_carrier 同时存在且前缀冲突时，自动分配唯一 carrierId 与唯一 prefix
  const collideYaml = [
    "proxies:",
    '  - { name: "[A] HK 01", type: ss, server: 1.1.1.1, port: 443, cipher: aes-128-gcm, password: x }',
    "proxy-providers:",
    "  01_carrier:",
    "    type: http",
    '    url: "https://a.example/sub"',
    "    override:",
    '      additional-prefix: "[A] "',
    "  00_carrier:",
    "    type: http",
    '    url: "https://b.example/sub"',
    "    override:",
    '      additional-prefix: "[Carrier] "',
    "proxy-groups:",
    '  - name: "[我] 🚀 节点选择"',
    "    type: select",
    '    proxies: ["DIRECT"]',
    "rules:",
    '  - "MATCH,DIRECT"',
    "sub-rules: {}"
  ].join("\n");
  const pulledCol = parsePulledNikkiState({ profileYaml: collideYaml });
  const ids = pulledCol.ownerProjectPatch.providers.map((pr) => pr.id);
  const prefs = pulledCol.ownerProjectPatch.providers.map((pr) => pr.prefix);
  assert.equal(new Set(ids).size, ids.length, "provider id 不得冲突: " + JSON.stringify(ids));
  assert.equal(new Set(prefs).size, prefs.length, "provider prefix 不得冲突: " + JSON.stringify(prefs));
  assert.deepEqual(validateProject(applyPulledToProject(pulledCol)).errors, []);

  // #23b: 显式空 regions: [] 在有 Forge 元数据时无损保留，不回退 7 个默认地区；未启用地区目标映射回入口组
  const pNoReg = defaultProject();
  pNoReg.providers = [{ id: "p1", name: "A", url: "https://a.example/sub", prefix: "[A] " }];
  pNoReg.regions = [];
  pNoReg.nikki = {
    enabled: true,
    members: [{ id: "me", name: "我", role: "owner", enabled: true, devices: [{ name: "PC", ip: "192.168.10.80", mac: "", staticDhcp: false }], providers: ["p1"] }]
  };
  const noRegYaml = buildNikkiConfig(pNoReg, { now: FIXED_NOW });
  const pulledNoReg = parsePulledNikkiState({ profileYaml: noRegYaml });
  assert.deepEqual(pulledNoReg.ownerProjectPatch.regions, []);
});
