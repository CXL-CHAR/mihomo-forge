import test from "node:test";
import assert from "node:assert/strict";
import yaml from "yaml";
import {
  buildFlattenedFullConfig,
  buildFlattenedNikkiConfig,
  collectNikkiFetchSources,
  defaultProject,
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
