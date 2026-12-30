// tests/unicode-and-mirrors.test.mjs — YAML 1.2 Unicode 转义修复 & 规则集镜像重写/编辑单元测试

import test from "node:test";
import assert from "node:assert/strict";

import { q, unquoteYaml } from "../src/engine/02-helpers.mjs";
import {
  DEFAULT_GHPROXY_PREFIX,
  RULE_MIRROR_PRESETS,
  decodeLegacyUnicodeEscapes,
  rewriteRuleProviderMirrorUrl,
  parseImportedRuleProviderBlocks,
  updateImportedRuleProvider,
  rewriteImportedRuleProvidersMirror,
  parseClashYamlNodes,
  extractNodeNamesFromText,
  inspectSubscriptionPayload,
  simulateNodeClassification,
  parseImportedRules,
  parsePulledNikkiState,
  defaultProject
} from "../src/engine.mjs";

// ============================================================
// 1. YAML 1.2 双引号 Unicode & 标准转义序列
// ============================================================

test("YAML 1.2 双引号转义：\\UXXXXXXXX / \\uXXXX / 代理对 / \\xXX / 控制符", () => {
  assert.equal(unquoteYaml('"\\U0001F1ED\\U0001F1F0 香港 01"'), "🇭🇰 香港 01");
  assert.equal(unquoteYaml('"\\U0001F1F2\\U0001F1F4 澳门"'), "🇲🇴 澳门");
  assert.equal(unquoteYaml('"\\U0001F1F9\\U0001F1FC 台湾"'), "🇹🇼 台湾");
  assert.equal(unquoteYaml('"\\u4e2d\\u6587测试"'), "中文测试");
  // UTF-16 surrogate pairs
  assert.equal(unquoteYaml('"\\uD83C\\uDDED\\uD83C\\uDDF0 HK"'), "🇭🇰 HK");
  assert.equal(unquoteYaml('"\\uD83D\\uDE80 节点选择"'), "🚀 节点选择");
  // \xXX
  assert.equal(unquoteYaml('"\\x41\\x20\\x7a"'), "A z");
  // YAML 1.2 standard escapes
  assert.equal(unquoteYaml('"\\0\\a\\b\\t\\n\\v\\f\\r\\e\\/\\_\\N\\L\\P\\"\\\\"'), "\0\u0007\b\t\n\v\f\r\u001b/\u00a0\u0085\u2028\u2029\"\\");
  // Escaped backslash must NOT decode as \U
  assert.equal(unquoteYaml('"\\\\U0001F1ED"'), "\\U0001F1ED");
  // Single-quoted YAML preserves \U literally and unescapes ''
  assert.equal(unquoteYaml("'\\U0001F1ED it''s raw'"), "\\U0001F1ED it's raw");
  // Invalid / out-of-range / lone surrogate \U does not throw
  assert.doesNotThrow(() => unquoteYaml('"\\U00110000 \\U0000D800 \\U123"'));
});

test("所有 YAML 解析入口统一支持 \\U / \\u / \\x 转义（节点、订阅探测、分类模拟、导入规则、Nikki 回拉）", () => {
  const subYaml = [
    "proxies:",
    '  - name: "\\U0001F1ED\\U0001F1F0 \\u9999\\u6e2f 01"',
    "    type: ss",
    "    server: hk.example.com",
    "    port: 443",
    "    cipher: aes-128-gcm",
    '    password: "pass\\x31"',
    '  - { name: "\\U0001F1F2\\U0001F1F4 澳门 02", type: trojan, server: mo.example.com, port: 443, password: "p2" }',
    '  - { name: "\\uD83C\\uDDF9\\uD83C\\uDDFC 台湾 03", type: vless, server: tw.example.com, port: 443, uuid: "11111111-1111-1111-1111-111111111111" }',
    "rules:",
    '  - "DOMAIN-SUFFIX,hk.example.com,\\U0001F1ED\\U0001F1F0 香港"'
  ].join("\n");

  const parsedNodes = parseClashYamlNodes(subYaml);
  assert.equal(parsedNodes.nodes.length, 3);
  assert.equal(parsedNodes.nodes[0].name, "🇭🇰 香港 01");
  assert.equal(parsedNodes.nodes[0].password, "pass1");
  assert.equal(parsedNodes.nodes[1].name, "🇲🇴 澳门 02");
  assert.equal(parsedNodes.nodes[2].name, "🇹🇼 台湾 03");

  const extracted = extractNodeNamesFromText(subYaml);
  assert.deepEqual(extracted, ["🇭🇰 香港 01", "🇲🇴 澳门 02", "🇹🇼 台湾 03"]);

  const inspected = inspectSubscriptionPayload(subYaml);
  assert.deepEqual(
    inspected.nodes.map((n) => n.name),
    ["🇭🇰 香港 01", "🇲🇴 澳门 02", "🇹🇼 台湾 03"]
  );

  const sim = simulateNodeClassification(defaultProject(), subYaml);
  const hkGroup = sim.groups.find((g) => g.code === "HK");
  const twGroup = sim.groups.find((g) => g.code === "TW");
  assert.ok(hkGroup && hkGroup.nodes.includes("🇭🇰 香港 01"));
  assert.ok(twGroup && twGroup.nodes.includes("🇹🇼 台湾 03"));

  const imported = parseImportedRules(subYaml);
  assert.deepEqual(imported.rules, ["DOMAIN-SUFFIX,hk.example.com,🇭🇰 香港"]);

  const pulled = parsePulledNikkiState({
    profileYaml: [
      "proxy-providers:",
      "  p_custom:",
      "    type: inline",
      "    payload:",
      '      - name: "\\U0001F1ED\\U0001F1F0 节点A"',
      "        type: ss",
      "        server: 1.2.3.4",
      "        port: 443",
      "        cipher: aes-128-gcm",
      '        password: "abc"',
      "proxy-groups:",
      '  - name: "\\U0001F680 节点选择"',
      "    type: select",
      "    proxies:",
      '      - "\\U0001F1ED\\U0001F1F0 节点A"',
      "rules:",
      '  - "MATCH,\\U0001F680 节点选择"'
    ].join("\n")
  });
  assert.equal(pulled.ok, true);
  assert.equal(pulled.ownerProjectPatch.customNodes[0].name, "🇭🇰 节点A");
  assert.ok(pulled.ownerProjectPatch.ruleItems.some((r) => r.raw === "MATCH,🚀 节点选择"));
});

test("decodeLegacyUnicodeEscapes：解码历史损坏 U0001F1ED 与残留 \\U0001F1ED 且不误伤普通文本", () => {
  assert.equal(decodeLegacyUnicodeEscapes("U0001F1EDU0001F1F0 香港 01"), "🇭🇰 香港 01");
  assert.equal(decodeLegacyUnicodeEscapes("U0001F1F2U0001F1F4 澳门"), "🇲🇴 澳门");
  assert.equal(decodeLegacyUnicodeEscapes("U0001F1F9U0001F1FC 台湾"), "🇹🇼 台湾");
  assert.equal(decodeLegacyUnicodeEscapes("\\U0001F1ED\\U0001F1F0 香港 02"), "🇭🇰 香港 02");
  // 紧跟 A-F 字母的节点名（如 AWS / BGP）也能正确解码
  assert.equal(decodeLegacyUnicodeEscapes("U0001F1EDU0001F1F0AWS-01"), "🇭🇰AWS-01");
  // 普通文本保持不动
  assert.equal(decodeLegacyUnicodeEscapes("UUID-0001F1ED URL https://example.com USER"), "UUID-0001F1ED URL https://example.com USER");
  // 低于 0x00A0 或孤立代理项不解码
  assert.equal(decodeLegacyUnicodeEscapes("U00000041 U0000D800 U0000DFFF U00110000"), "U00000041 U0000D800 U0000DFFF U00110000");
  // 边界输入
  assert.equal(decodeLegacyUnicodeEscapes(""), "");
  assert.equal(decodeLegacyUnicodeEscapes(null), "");
  assert.equal(decodeLegacyUnicodeEscapes(undefined), "");
});

// ============================================================
// 2. 规则集镜像预设与 rewriteRuleProviderMirrorUrl
// ============================================================

test("RULE_MIRROR_PRESETS / DEFAULT_GHPROXY_PREFIX 常量契约", () => {
  assert.equal(DEFAULT_GHPROXY_PREFIX, "https://gh-proxy.com/");
  assert.deepEqual(
    RULE_MIRROR_PRESETS.map((p) => p.id),
    ["fastly", "jsdelivr", "github", "ghproxy", "custom"]
  );
  for (const preset of RULE_MIRROR_PRESETS) {
    assert.ok(preset.label && preset.desc);
  }
});

test("rewriteRuleProviderMirrorUrl：支持 5 种镜像预设、代理剥离、refs/heads 与非 GitHub 透传", () => {
  const rawUrl = "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/cn.mrs";
  const refsHeadsUrl = "https://raw.githubusercontent.com/Loyalsoldier/clash-rules/refs/heads/release/direct.txt";
  const ghRawUrl = "https://github.com/Loyalsoldier/clash-rules/raw/release/direct.txt";
  const jsdUrl = "https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs";
  const jsdNoRefUrl = "https://fastly.jsdelivr.net/gh/owner/repo/rules/ads.yaml";
  const proxiedUrl = "https://gh-proxy.com/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/cn.mrs";
  const customProxiedGhUrl = "https://my-proxy.example/proxy/https://github.com/Loyalsoldier/clash-rules/raw/release/direct.txt";
  const ghfastUrl = "https://ghfast.top/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/cn.mrs";

  // raw -> fastly / jsdelivr / github / ghproxy / custom
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "fastly"), {
    url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs",
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "jsdelivr"), {
    url: jsdUrl,
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "github"), {
    url: rawUrl,
    changed: false,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "ghproxy"), {
    url: proxiedUrl,
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "ghproxy", "https://ghfast.top"), {
    url: ghfastUrl,
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "custom", "https://my-proxy.example/"), {
    url: "https://my-proxy.example/" + rawUrl,
    changed: true,
    supported: true
  });
  // custom 直接基址替换（jsDelivr /gh/ 与 raw.githubusercontent.com/）
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "custom", "https://gcore.jsdelivr.net/gh/"), {
    url: "https://gcore.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs",
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(jsdUrl, "custom", "https://my-proxy.example/https://raw.githubusercontent.com/"), {
    url: "https://my-proxy.example/" + rawUrl,
    changed: true,
    supported: true
  });
  // custom 空前缀安全回退
  assert.deepEqual(rewriteRuleProviderMirrorUrl(rawUrl, "custom", ""), {
    url: rawUrl,
    changed: false,
    supported: true
  });

  // refs/heads 与 github.com/raw
  assert.deepEqual(rewriteRuleProviderMirrorUrl(refsHeadsUrl, "fastly"), {
    url: "https://fastly.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt",
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(ghRawUrl, "fastly"), {
    url: "https://fastly.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt",
    changed: true,
    supported: true
  });

  // 无 @ref 的 jsDelivr URL
  assert.deepEqual(rewriteRuleProviderMirrorUrl(jsdNoRefUrl, "jsdelivr"), {
    url: "https://cdn.jsdelivr.net/gh/owner/repo/rules/ads.yaml",
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(jsdNoRefUrl, "github"), {
    url: "https://raw.githubusercontent.com/owner/repo/HEAD/rules/ads.yaml",
    changed: true,
    supported: true
  });

  // 代理剥离并切换回 fastly
  assert.deepEqual(rewriteRuleProviderMirrorUrl(proxiedUrl, "fastly"), {
    url: "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs",
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(ghfastUrl, "github"), {
    url: rawUrl,
    changed: true,
    supported: true
  });
  assert.deepEqual(rewriteRuleProviderMirrorUrl(customProxiedGhUrl, "jsdelivr"), {
    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt",
    changed: true,
    supported: true
  });

  // 非 GitHub / 非 jsDelivr / Release 下载链接原样透传
  const nonGh = "https://example.com/rules/custom.mrs";
  assert.deepEqual(rewriteRuleProviderMirrorUrl(nonGh, "fastly"), {
    url: nonGh,
    changed: false,
    supported: false
  });
  const releaseUrl = "https://github.com/owner/repo/releases/download/v1.0/rules.mrs";
  assert.deepEqual(rewriteRuleProviderMirrorUrl(releaseUrl, "fastly"), {
    url: releaseUrl,
    changed: false,
    supported: false
  });
});

// ============================================================
// 3. 导入规则集编辑与批量镜像切换
// ============================================================

test("parseImportedRuleProviderBlocks / updateImportedRuleProvider / rewriteImportedRuleProvidersMirror", () => {
  const fragment = [
    "  imp_ads:",
    "    type: http",
    "    behavior: domain",
    "    format: mrs",
    '    url: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.mrs"',
    '    path: "./ruleset/imp_ads.mrs"',
    "    interval: 86400",
    "  imp_media:",
    "    type: http",
    "    behavior: classical",
    '    url: "https://gh-proxy.com/https://github.com/Loyalsoldier/clash-rules/raw/release/direct.txt"',
    '    path: "./ruleset/imp_media.yaml"',
    "    interval: 43200",
    "  imp_private_host:",
    "    type: http",
    "    behavior: domain",
    '    url: "https://example.com/custom-rules.yaml"',
    '    path: "./custom/keep.yaml"',
    "    interval: 3600"
  ].join("\n");

  const blocks = parseImportedRuleProviderBlocks(fragment);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].text, blocks[0].lines.join("\n"));
  assert.equal(blocks[0].url, "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.mrs");

  // 单独编辑 imp_media（改名 + 改 format/behavior/url/interval），其他块保持原样
  const updated = updateImportedRuleProvider(fragment, "imp_media", {
    name: "imp_direct",
    behavior: "domain",
    format: "text",
    url: "https://fastly.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt",
    interval: 7200
  });
  const afterBlocks = parseImportedRuleProviderBlocks(updated);
  assert.deepEqual(afterBlocks.map((b) => b.name), ["imp_ads", "imp_direct", "imp_private_host"]);
  assert.equal(afterBlocks[0].text, blocks[0].text);
  assert.equal(afterBlocks[2].text, blocks[2].text);
  assert.equal(afterBlocks[1].behavior, "domain");
  assert.equal(afterBlocks[1].format, "text");
  assert.equal(afterBlocks[1].url, "https://fastly.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt");
  assert.equal(afterBlocks[1].interval, "7200");
  // 自动生成的 path 同步更新为 ./ruleset/imp_direct.txt
  assert.ok(afterBlocks[1].text.includes('path: "./ruleset/imp_direct.txt"'));

  // 自定义路径（./custom/keep.yaml）在改名时不覆盖
  const renamedCustomPath = updateImportedRuleProvider(updated, "imp_private_host", { name: "imp_private_v2" });
  const customBlock = parseImportedRuleProviderBlocks(renamedCustomPath).find((b) => b.name === "imp_private_v2");
  assert.ok(customBlock && customBlock.text.includes('path: "./custom/keep.yaml"'));

  // 目标不存在或重名冲突时安全不破坏
  assert.equal(updateImportedRuleProvider(fragment, "non_existent", { interval: 100 }), fragment);
  const collisionRes = updateImportedRuleProvider(fragment, "imp_media", { name: "imp_ads" });
  assert.deepEqual(
    parseImportedRuleProviderBlocks(collisionRes).map((b) => b.name),
    ["imp_ads", "imp_media", "imp_private_host"]
  );

  // 批量镜像切换：2 个 GitHub/代理块被切换，1 个非 GitHub 块不受影响
  const rewritten = rewriteImportedRuleProvidersMirror(fragment, "fastly");
  assert.equal(rewritten.matchedCount, 2);
  assert.equal(rewritten.changedCount, 2);
  const rwBlocks = parseImportedRuleProviderBlocks(rewritten.text);
  assert.equal(rwBlocks[0].url, "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/category-ads-all.mrs");
  assert.equal(rwBlocks[1].url, "https://fastly.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt");
  assert.equal(rwBlocks[2].url, "https://example.com/custom-rules.yaml");

  // 幂等性：再次切换相同镜像 changedCount 为 0
  const rewrittenAgain = rewriteImportedRuleProvidersMirror(rewritten.text, "fastly");
  assert.equal(rewrittenAgain.matchedCount, 2);
  assert.equal(rewrittenAgain.changedCount, 0);
  assert.equal(rewrittenAgain.text, rewritten.text);
});

test("审计回归 #26：q() 完整转义 C0 控制符与 Unicode 行分隔符（\\u0085/\\u2028/\\u2029）并无损往返", () => {
  const sample = "a\x00b\x07c\x1bd\x7fe\u0085f\u2028g\u2029h";
  const encoded = q(sample);
  assert.ok(!/[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(encoded), "q() 输出不得残留裸控制字符或 Unicode 行分隔符");
  assert.equal(unquoteYaml(encoded), sample);
});
