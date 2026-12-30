import test from "node:test";
import assert from "node:assert/strict";
import yaml from "yaml";
import {
  buildFlattenedFullConfig,
  buildFlattenedNikkiConfig,
  collectNikkiFetchSources,
  defaultProject,
  DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER,
  ENTRY_GROUP_LABEL,
  INFO_GROUP_LABEL,
  OTHER_GROUP_LABEL
} from "../src/engine.mjs";

function makeSampleProject() {
  const p = defaultProject();
  p.providers = [
    {
      id: "01_alpha",
      name: "Alpha",
      url: "https://sub.example.com/alpha",
      prefix: "[Alpha] ",
      extraHosts: { "manual.example.com": "1.2.3.4", "alias.alpha.test": "real-entry.alpha.test" }
    },
    {
      id: "02_beta",
      name: "Beta",
      url: "https://sub.example.com/beta",
      prefix: "[Beta] "
    }
  ];
  p.customNodes = [
    {
      name: "[自建] 新加坡专线",
      type: "trojan",
      server: "203.0.113.10",
      port: 443,
      password: "secret",
      sni: "sg.example.net",
      udp: true
    }
  ];
  p.regions = ["HK", "JP", "SG", "US"];
  p.customGroups = [
    {
      name: "🤖 AI 专线",
      type: "url-test",
      providers: ["01_alpha", "p_custom"],
      filter: "日本|新加坡",
      includeInEntry: true
    },
    {
      name: "🎯 空组兜底测试",
      type: "select",
      filter: "绝不会命中的关键词"
    }
  ];
  return p;
}

test("buildFlattenedFullConfig：不含 proxy-providers，完整保留嵌套字段、展开 hosts 域名别名与 log-level", () => {
  const project = makeSampleProject();
  const bundle = {
    nodes: [
      {
        providerId: "01_alpha",
        proxy: {
          name: "[Alpha] 香港 01",
          type: "vless",
          server: "alias.alpha.test",
          port: 443,
          uuid: "11111111-1111-1111-1111-111111111111",
          tls: true,
          network: "tcp",
          flow: "xtls-rprx-vision",
          "client-fingerprint": "chrome",
          "reality-opts": {
            "public-key": "pubkey-abc",
            "short-id": "25e9"
          },
          alpn: ["h2", "http/1.1"]
        }
      },
      {
        providerId: "01_alpha",
        proxy: {
          name: "[Alpha] 日本 01",
          type: "hysteria2",
          server: "jp1.alpha.test",
          port: 8443,
          password: "hy2-password",
          sni: "jp1.alpha.test"
        }
      },
      {
        providerId: "02_beta",
        proxy: {
          name: "[Beta] 德国法兰克福",
          type: "ss",
          server: "de1.beta.test",
          port: 443,
          cipher: "2022-blake3-aes-128-gcm",
          password: "ss-password"
        }
      },
      {
        providerId: "02_beta",
        proxy: {
          name: "[Beta] 剩余流量：88.5 GB",
          type: "ss",
          server: "127.0.0.1",
          port: 80,
          cipher: "aes-128-gcm",
          password: "info"
        }
      }
    ],
    extraHosts: {
      "manual.example.com": "9.9.9.9",
      "upstream.example.com": ["10.0.0.1", "10.0.0.2"]
    },
    extraProxyDns: {
      "hk1.alpha.test": ["https://doh.alpha.test/dns-query"]
    },
    proxyDnsDirectDomains: ["doh.alpha.test"]
  };

  const yamlText = buildFlattenedFullConfig(project, bundle, {
    base: "mihomo",
    tun: true,
    logLevel: "error",
    now: new Date("2026-12-03T04:00:00Z")
  });

  // 1) 不包含 proxy-providers，且 log-level 生效
  assert.doesNotMatch(yamlText, /(^|\n)proxy-providers:/);
  assert.match(yamlText, /\nlog-level: error\n/);

  // 2) 能被标准 YAML 库完整解析
  const doc = yaml.parse(yamlText);
  assert.ok(Array.isArray(doc.proxies));
  assert.equal(doc.proxies.length, 5);

  // 3) 嵌套字段无损保留 + 科学计数法字符串 25e9 保持字符串类型 + hosts 别名安全展开并保留 servername
  const vless = doc.proxies.find((n) => n.name === "[Alpha] 香港 01");
  assert.ok(vless);
  assert.equal(vless.server, "real-entry.alpha.test");
  assert.equal(vless.servername, "alias.alpha.test");
  assert.equal(vless["reality-opts"]["public-key"], "pubkey-abc");
  assert.equal(typeof vless["reality-opts"]["short-id"], "string");
  assert.equal(vless["reality-opts"]["short-id"], "25e9");
  assert.deepEqual(vless.alpn, ["h2", "http/1.1"]);

  // 4) 分组预分类正确且无空组
  const byName = Object.fromEntries(doc["proxy-groups"].map((g) => [g.name, g]));
  assert.ok(byName[ENTRY_GROUP_LABEL].proxies.includes("🤖 AI 专线"));
  assert.deepEqual(byName["🇭🇰 香港"].proxies, ["[Alpha] 香港 01"]);
  assert.deepEqual(byName["🇯🇵 日本"].proxies, ["[Alpha] 日本 01"]);
  assert.deepEqual(byName["🇸🇬 新加坡"].proxies, ["[自建] 新加坡专线"]);
  assert.deepEqual(byName["🇺🇸 美国"].proxies, ["DIRECT"]);
  assert.deepEqual(byName[OTHER_GROUP_LABEL].proxies, ["[Beta] 德国法兰克福"]);
  assert.deepEqual(byName["🤖 AI 专线"].proxies, ["[Alpha] 日本 01", "[自建] 新加坡专线"]);
  assert.deepEqual(byName["🎯 空组兜底测试"].proxies, ["DIRECT"]);
  assert.deepEqual(byName[INFO_GROUP_LABEL].proxies, ["[Beta] 剩余流量：88.5 GB"]);

  // 5) hosts 优先级与 domain alias 回环策略
  assert.equal(doc.hosts["manual.example.com"], "1.2.3.4");
  assert.deepEqual(doc.hosts["upstream.example.com"], ["10.0.0.1", "10.0.0.2"]);
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["alias.alpha.test"], ["127.0.0.1:1053"]);

  // 6) DoH 策略与防回环规则自动注入
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["hk1.alpha.test"], [
    "https://doh.alpha.test/dns-query"
  ]);
  assert.equal(doc.rules[0], "DOMAIN,doh.alpha.test,DIRECT");
  assert.equal(doc.tun.enable, true);
});

test("buildFlattenedNikkiConfig：v1.3.4 扁平化多人隔离（含 importedProject、重名消歧、hosts 展开与 memconservative）", () => {
  const roommateSubProj = defaultProject();
  roommateSubProj.providers = [
    { id: "01_rm", name: "室友专线", url: "https://sub.example.com/rm", prefix: "[RM] " }
  ];
  roommateSubProj.regions = ["HK", "JP"];
  roommateSubProj.customNodes = [
    {
      name: "[室友自建] 日本",
      type: "ss",
      server: "198.51.100.88",
      port: 8388,
      cipher: "aes-128-gcm",
      password: "rm-pw"
    }
  ];

  const project = makeSampleProject();
  project.nikki = {
    enabled: true,
    profileMode: "standalone",
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    ipv6: false,
    lowMemory: true,
    fallbackAction: "DIRECT",
    profileFileName: "forge-nikki.yaml",
    members: [
      {
        id: "me",
        name: "小明",
        role: "owner",
        enabled: true,
        devices: [{ name: "Owner-PC", ip: "192.168.10.100", mac: "aa:bb:cc:dd:ee:01" }],
        providers: ["01_alpha", "p_custom"],
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: true
      },
      {
        id: "mate_dup",
        name: "小明",
        role: "member",
        enabled: true,
        devices: [{ name: "Mate-Phone", ip: "192.168.10.101", mac: "aa:bb:cc:dd:ee:02" }],
        providers: ["02_beta"],
        groupPreset: "simple",
        rulePreset: "cn-direct",
        includeDirectToggle: true
      },
      {
        id: "roommate_full",
        name: "室友B",
        role: "member",
        enabled: true,
        devices: [{ name: "RM-Mac", ip: "192.168.10.102", mac: "aa:bb:cc:dd:ee:03" }],
        providers: [],
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: true,
        importMode: "full",
        importedProject: roommateSubProj
      }
    ]
  };

  const sources = collectNikkiFetchSources(project);
  assert.deepEqual(
    sources.map((s) => s.namespaceId),
    ["01_alpha", "02_beta", "u_roommate_full__01_rm"]
  );

  const bundle = {
    nodes: [
      {
        providerId: "01_alpha",
        proxy: {
          name: "[Alpha] 香港 01",
          type: "ss",
          server: "alias.alpha.test",
          port: 443,
          cipher: "aes-128-gcm",
          password: "pw-a"
        }
      },
      {
        providerId: "02_beta",
        proxy: {
          name: "[Beta] 德国 01",
          type: "ss",
          server: "de.beta.test",
          port: 443,
          cipher: "aes-128-gcm",
          password: "pw-b"
        }
      },
      {
        providerId: "u_roommate_full__01_rm",
        proxy: {
          name: "[RM] 香港 99",
          type: "ss",
          server: "hk.rm.test",
          port: 443,
          cipher: "aes-128-gcm",
          password: "pw-rm"
        }
      }
    ],
    extraHosts: {
      "cname-up.test": "real-up.test"
    },
    extraProxyDns: {
      "hk.rm.test": ["https://doh.rm.test/dns-query"]
    },
    proxyDnsDirectDomains: ["doh.rm.test"]
  };

  const yamlText = buildFlattenedNikkiConfig(project, bundle, {
    logLevel: "error",
    now: new Date("2026-12-03T04:00:00Z")
  });

  // 1) 无 proxy-providers、低内存模式、error 日志等级
  assert.doesNotMatch(yamlText, /(^|\n)proxy-providers:/);
  assert.match(yamlText, /\nlog-level: error\n/);
  assert.match(yamlText, /\ngeodata-loader: memconservative\n/);

  const doc = yaml.parse(yamlText);
  assert.equal(doc.tun.enable, false);
  assert.equal(doc.dns.listen, "[::]:1053");

  // 2) 顶层 proxies 包含 3 个拉取节点 + 1 个根自建 + 1 个室友自建 = 5 个，且 alias.alpha.test 已展开
  assert.equal(doc.proxies.length, 5);
  const alphaNode = doc.proxies.find((n) => n.name === "[Alpha] 香港 01");
  assert.equal(alphaNode.server, "real-entry.alpha.test");

  // 3) 严格多人隔离 + v1.3.4 重名成员前缀消歧 ([小明] vs [小明·mate_dup] vs [室友B])
  const byName = Object.fromEntries(doc["proxy-groups"].map((g) => [g.name, g]));
  assert.ok(byName["[小明] " + ENTRY_GROUP_LABEL]);
  assert.deepEqual(byName["[小明] 🇭🇰 香港"].proxies, ["[Alpha] 香港 01"]);
  assert.deepEqual(byName["[小明] 🇸🇬 新加坡"].proxies, ["[自建] 新加坡专线"]);
  assert.ok(!byName["[小明] 🌐 其他地区"].proxies.includes("[Beta] 德国 01"), "主用户不得泄露 02_beta 节点");
  assert.ok(!byName["[小明] 🇭🇰 香港"].proxies.includes("[RM] 香港 99"), "主用户不得泄露室友导入工程节点");

  assert.ok(byName["[小明·mate_dup] " + ENTRY_GROUP_LABEL]);
  assert.deepEqual(byName["[小明·mate_dup] " + ENTRY_GROUP_LABEL].proxies, ["DIRECT", "[Beta] 德国 01"]);

  assert.ok(byName["[室友B] " + ENTRY_GROUP_LABEL]);
  assert.deepEqual(byName["[室友B] 🇭🇰 香港"].proxies, ["[RM] 香港 99"]);
  assert.deepEqual(byName["[室友B] 🇯🇵 日本"].proxies, ["[室友自建] 日本"]);

  // 4) DoH 直连规则与 SUB-RULE + sub-rules 完整匹配
  assert.equal(doc.rules[0], "DOMAIN,doh.rm.test,DIRECT");
  assert.ok(doc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me"));
  assert.ok(doc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.101/32),user_mate_dup"));
  assert.ok(doc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.102/32),user_roommate_full"));
  assert.equal(doc.rules[doc.rules.length - 1], "MATCH,DIRECT");
  assert.ok(doc["sub-rules"].user_me.some((r) => r.includes("[小明] " + ENTRY_GROUP_LABEL)));
  assert.ok(doc["sub-rules"].user_mate_dup.some((r) => r.includes("[小明·mate_dup] " + ENTRY_GROUP_LABEL)));
  assert.ok(doc["sub-rules"].user_roommate_full.some((r) => r.includes("[室友B] " + ENTRY_GROUP_LABEL)));

  // 5) CNAME hosts 域名自动进入回环 DNS 策略与 fake-ip-filter 保护
  assert.deepEqual(doc.dns["proxy-server-nameserver-policy"]["alias.alpha.test"], ["udp://127.0.0.1:1053"]);
  assert.ok(doc.dns["fake-ip-filter"].includes("real-entry.alpha.test"));
});

test("buildFlattenedNikkiConfig：topProxyDomains 自动匹配日本节点组（按成员顺延，无则回退首个成员自动选择组）", () => {
  const domains = ["sync.example.test", "admin.example.test"];

  // 场景 1：第一个成员有带节点的日本组 -> 优先选第一个成员的日本组
  const p1 = makeSampleProject();
  p1.regions = ["HK", "JP"];
  p1.nikki = {
    enabled: true,
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    members: [
      { id: "m1", name: "成员一", role: "owner", enabled: true, devices: [{ ip: "192.168.10.1" }], providers: ["01_alpha"], groupPreset: "owner-full", rulePreset: "owner-full" },
      { id: "m2", name: "成员二", role: "member", enabled: true, devices: [{ ip: "192.168.10.2" }], providers: ["02_beta"], groupPreset: "regions", rulePreset: "cn-direct" }
    ]
  };
  const b1 = {
    nodes: [
      { providerId: "01_alpha", proxy: { name: "[Alpha] 日本 01", type: "ss", server: "jp1.test", port: 443, cipher: "aes-128-gcm", password: "pw" } },
      { providerId: "02_beta", proxy: { name: "[Beta] 日本 02", type: "ss", server: "jp2.test", port: 443, cipher: "aes-128-gcm", password: "pw" } }
    ]
  };
  const doc1 = yaml.parse(buildFlattenedNikkiConfig(p1, b1, { topProxyDomains: domains }));
  assert.equal(doc1.rules[0], "DOMAIN,sync.example.test,[成员一] 🇯🇵 日本");
  assert.equal(doc1.rules[1], "DOMAIN,admin.example.test,[成员一] 🇯🇵 日本");

  // 场景 2：第一个成员没有日本节点组，第二个成员（导入工程）有日本节点组 -> 顺延选第二个成员的日本组
  const m2Proj = defaultProject();
  m2Proj.providers = [{ id: "01_rm", name: "RM", url: "https://sub.example.com/rm", prefix: "[RM] " }];
  m2Proj.regions = ["HK", "JP"];
  const p2 = makeSampleProject();
  p2.regions = ["HK", "US"];
  p2.customGroups = [];
  p2.nikki = {
    enabled: true,
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    members: [
      { id: "m1", name: "成员一", role: "owner", enabled: true, devices: [{ ip: "192.168.10.1" }], providers: ["01_alpha"], groupPreset: "owner-full", rulePreset: "owner-full" },
      { id: "m2", name: "成员二", role: "member", enabled: true, devices: [{ ip: "192.168.10.2" }], providers: [], groupPreset: "owner-full", rulePreset: "owner-full", importMode: "full", importedProject: m2Proj }
    ]
  };
  const b2 = {
    nodes: [
      { providerId: "01_alpha", proxy: { name: "[Alpha] 香港 01", type: "ss", server: "hk1.test", port: 443, cipher: "aes-128-gcm", password: "pw" } },
      { providerId: "u_m2__01_rm", proxy: { name: "[RM] 日本东京 01", type: "ss", server: "jp2.test", port: 443, cipher: "aes-128-gcm", password: "pw" } }
    ]
  };
  const doc2 = yaml.parse(buildFlattenedNikkiConfig(p2, b2, { topProxyDomains: domains }));
  assert.equal(doc2.rules[0], "DOMAIN,sync.example.test,[成员二] 🇯🇵 日本");
  assert.equal(doc2.rules[1], "DOMAIN,admin.example.test,[成员二] 🇯🇵 日本");

  // 场景 3：全员都没有日本节点组，第一个成员有 url-test 自动选择组 -> 回退到首个成员自动选择组
  const p3 = makeSampleProject();
  p3.regions = ["HK", "US"];
  p3.customGroups = [{ name: "⚡ 自动选择", type: "url-test", filter: "香港|美国" }];
  p3.nikki = {
    enabled: true,
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    members: [
      { id: "m1", name: "成员一", role: "owner", enabled: true, devices: [{ ip: "192.168.10.1" }], providers: ["01_alpha"], groupPreset: "owner-full", rulePreset: "owner-full" }
    ]
  };
  const b3 = {
    nodes: [
      { providerId: "01_alpha", proxy: { name: "[Alpha] 香港 01", type: "ss", server: "hk1.test", port: 443, cipher: "aes-128-gcm", password: "pw" } }
    ]
  };
  const doc3 = yaml.parse(buildFlattenedNikkiConfig(p3, b3, { topProxyDomains: domains }));
  assert.equal(doc3.rules[0], "DOMAIN,sync.example.test,[成员一] ⚡ 自动选择");
  assert.equal(doc3.rules[1], "DOMAIN,admin.example.test,[成员一] ⚡ 自动选择");

  // 场景 4：全员既无日本节点组也无自定义自动选择组 -> 回退到首个成员入口选择组
  const p4 = makeSampleProject();
  p4.regions = ["HK"];
  p4.customGroups = [];
  p4.nikki = p3.nikki;
  const doc4 = yaml.parse(buildFlattenedNikkiConfig(p4, b3, { topProxyDomains: domains }));
  assert.equal(doc4.rules[0], "DOMAIN,sync.example.test,[成员一] " + ENTRY_GROUP_LABEL);
  assert.equal(doc4.rules[1], "DOMAIN,admin.example.test,[成员一] " + ENTRY_GROUP_LABEL);
});

test("扁平化客户端与 Nikki DNS 均输出 direct-nameserver，且 Nikki 海外 DoT 不落入 MATCH,DIRECT 黑洞", () => {
  const proj = makeSampleProject();
  const sampleNodes = [
    { providerId: "01_alpha", proxy: { name: "[Alpha] 香港 01", type: "ss", server: "hk1.test", port: 443, cipher: "aes-128-gcm", password: "pw" } }
  ];
  const fullYaml = buildFlattenedFullConfig(proj, { nodes: sampleNodes }, { base: "mihomo" });
  const fullDoc = yaml.parse(fullYaml);
  assert.deepEqual(fullDoc.dns["direct-nameserver"], ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]);
  assert.equal(fullDoc.dns["direct-nameserver-follow-policy"], false);

  proj.nikki = {
    enabled: true,
    proxyMode: "tproxy",
    dnsListenPort: 1053,
    fallbackAction: "DIRECT",
    members: [
      {
        id: "me",
        name: "我",
        role: "owner",
        enabled: true,
        devices: [{ name: "PC", ip: "192.168.10.200", mac: "", staticDhcp: false }],
        providers: ["01_alpha"],
        groupPreset: "owner-full",
        rulePreset: "owner-full",
        includeDirectToggle: true
      }
    ]
  };
  const nikkiYaml = buildFlattenedNikkiConfig(proj, {
    nodes: [
      { providerId: "01_alpha", proxy: { name: "[Alpha] 香港 01", type: "ss", server: "hk1.test", port: 443, cipher: "aes-128-gcm", password: "pw" } }
    ]
  });
  const nikkiDoc = yaml.parse(nikkiYaml);
  assert.equal(nikkiDoc.dns["respect-rules"], true);
  assert.deepEqual(nikkiDoc.dns["direct-nameserver"], ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"]);
  assert.equal(nikkiDoc.dns["direct-nameserver-follow-policy"], false);
  assert.deepEqual(nikkiDoc.dns["nameserver-policy"]["geosite:geolocation-!cn"], [
    `tls://8.8.8.8#[我] ${ENTRY_GROUP_LABEL}`,
    `tls://1.1.1.1#[我] ${ENTRY_GROUP_LABEL}`
  ]);
  assert.equal(nikkiDoc.rules[nikkiDoc.rules.length - 1], "MATCH,DIRECT");

  // 扁平化零节点降级：无可用代理节点时关闭 respect-rules 且海外策略回退国内 DoH
  const emptyDoc = yaml.parse(buildFlattenedNikkiConfig(proj, { nodes: [] }));
  assert.equal(emptyDoc.dns["respect-rules"], false);
  assert.deepEqual(emptyDoc.dns["nameserver-policy"]["geosite:geolocation-!cn"], [
    "https://223.5.5.5/dns-query",
    "https://doh.pub/dns-query"
  ]);

  // 扁平化客户端与 Nikki 均补齐 Steam CM TLS 端口嗅探与 12 条国内 Steam CDN fake-ip-filter（且不含海外 steamcontent）
  for (const [label, doc] of [["client", fullDoc], ["nikki", nikkiDoc]]) {
    assert.deepEqual(doc.sniffer.sniff.TLS, { ports: [443, 8443, "27017-27039"] }, `${label} TLS 嗅探端口应包含 27017-27039`);
    assert.equal(doc.sniffer.sniff.TLS["override-destination"], undefined);
    for (const cdn of DEFAULT_STEAM_CN_CDN_FAKE_IP_FILTER) {
      assert.ok(doc.dns["fake-ip-filter"].includes(cdn), `${label} fake-ip-filter 缺少 ${cdn}`);
    }
    assert.ok(!doc.dns["fake-ip-filter"].includes("alibaba.cdn.steampipe.steamcontent.com"));
    assert.ok(!doc.dns["fake-ip-filter"].includes("+.steamcontent.com"));
  }
});

test("审计回归 #3/#9/#10/#15/#18：扁平化跨用户 dialer-proxy 隔离、default-nameserver、FINAL/引号 MATCH、回环 dnsCn 与 domain: CNAME", () => {
  // #3: 扁平化多成员自建前置节点同名碰撞时，成员落地节点 dialer-proxy 绑定到自己的重命名节点而非主用户节点；策略组引用同步加前缀
  const ownerProj = defaultProject();
  ownerProj.providers = [{ id: "p1", name: "A", url: "https://a.example/sub", prefix: "[A] " }];
  ownerProj.customNodes = [
    { name: "Relay", type: "ss", server: "1.1.1.1", port: 443, cipher: "aes-128-gcm", password: "owner_pw" },
    { name: "OwnerExit", type: "vless", server: "4.4.4.4", port: 443, uuid: "11111111-1111-1111-1111-111111111111", "dialer-proxy": "🇯🇵 日本" }
  ];
  const bobProj = defaultProject();
  bobProj.providers = [{ id: "p1", name: "B", url: "https://b.example/sub", prefix: "[B] " }];
  bobProj.customNodes = [
    { name: "Relay", type: "ss", server: "2.2.2.2", port: 443, cipher: "aes-128-gcm", password: "bob_pw" },
    { name: "BobExit", type: "ss", server: "3.3.3.3", port: 443, cipher: "aes-128-gcm", password: "bob_exit", "dialer-proxy": "Relay" }
  ];
  ownerProj.fullConfig = { base: "mihomo", tun: false, dnsCn: ["127.0.0.1:5335", "https://doh.pub/dns-query"] };
  ownerProj.providers[0].extraHosts = { "entry.test": "domain:real-cdn.test" };
  ownerProj.nikki = {
    enabled: true,
    members: [
      { id: "me", name: "我", role: "owner", enabled: true, devices: [{ name: "pc", ip: "192.168.1.10", mac: "", staticDhcp: false }], providers: ["p1", "p_custom"] },
      { id: "bob", name: "Bob", role: "member", enabled: true, devices: [{ name: "mb", ip: "192.168.1.20", mac: "", staticDhcp: false }], importMode: "full", importedProject: bobProj }
    ]
  };

  // #15 & #18: 回环 dnsCn 不导致崩溃，domain: CNAME 正确剥离进 fake-ip-filter
  const flatNikkiDoc = yaml.parse(buildFlattenedNikkiConfig(ownerProj, { nodes: [] }));
  const byName = new Map(flatNikkiDoc.proxies.map((p) => [p.name, p]));
  assert.equal(byName.get("OwnerExit")["dialer-proxy"], "[我] 🇯🇵 日本");
  assert.equal(byName.get("Relay #2").server, "2.2.2.2");
  assert.equal(byName.get("BobExit")["dialer-proxy"], "Relay #2");
  assert.ok(!flatNikkiDoc.dns["proxy-server-nameserver"].includes("127.0.0.1:5335"));
  assert.ok(flatNikkiDoc.dns["fake-ip-filter"].includes("real-cdn.test"));

  // #9 & #10: buildFlattenedFullConfig 输出 default-nameserver、CNAME fake-ip-filter 并允许 FINAL / 含引号 MATCH 目标
  const pFull = makeSampleProject();
  pFull.rules.items[pFull.rules.items.length - 1] = { raw: "FINAL,DIRECT", source: "custom" };
  const flatFullDoc = yaml.parse(buildFlattenedFullConfig(pFull, { nodes: [] }, { base: "mihomo" }));
  assert.ok(Array.isArray(flatFullDoc.dns["default-nameserver"]) && flatFullDoc.dns["default-nameserver"].length > 0);
  assert.ok(flatFullDoc.dns["fake-ip-filter"].includes("real-entry.alpha.test"));
  assert.equal(flatFullDoc.rules.at(-1), "FINAL,DIRECT");
});
