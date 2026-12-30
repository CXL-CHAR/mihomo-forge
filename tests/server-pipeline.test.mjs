import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import yaml from "yaml";

import { defaultProject } from "../src/engine.mjs";
import { loadServerConfig, safeTokenEqual } from "../server/config.mjs";
import {
  fetchSubscriptionText,
  isPrivateOrReservedIp,
  parseSubscriptionUserinfo,
  readProviderSnapshot,
  sanitizeUrlForLog
} from "../server/fetcher.mjs";
import { fetchAndAssembleBundle, fetchAndAssembleNikkiBundle } from "../server/bundle.mjs";
import { runBuildPipeline, readPublishedMeta } from "../server/pipeline.mjs";
import { createSubscriptionServer } from "../server/http.mjs";
import { parseDailyTime, startDailyScheduler } from "../server/scheduler.mjs";
import { parseImportedNikkiProject } from "../server/nikki-project.mjs";
import { verifyWithMihomo } from "../server/verifier.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mihomo-forge-srv-"));
}

const SUB_ALPHA_YAML = `
hosts:
  alpha-relay.test: 198.51.100.10
dns:
  proxy-server-nameserver:
    - https://doh.alpha-only.test/dns-query
proxies:
  - name: 香港 01
    type: trojan
    server: hk.alpha-relay.test
    port: 443
    password: pw1
  - name: 官网地址：alpha.test
    type: ss
    server: 127.0.0.1
    port: 80
    cipher: aes-128-gcm
    password: info
`;

const SUB_BETA_YAML = `
proxies:
  - name: 香港 01
    type: vless
    server: hk.beta.test
    port: 443
    uuid: 22222222-2222-2222-2222-222222222222
    tls: true
    reality-opts:
      public-key: beta-pub
      short-id: "25e9"
  - name: 日本东京 01
    type: hysteria2
    server: jp.beta.test
    port: 443
    password: pw2
`;

const SUB_ROOMMATE_YAML = `
proxies:
  - name: 新加坡 01
    type: ss
    server: sg.rm.test
    port: 443
    cipher: aes-128-gcm
    password: pw3
`;

test("parseImportedNikkiProject：支持 v1.3.4 单文件 Nikki 工程、nikki-workspace 快照与引用模式", () => {
  const clientProj = defaultProject();
  clientProj.providers = [
    { id: "01_alpha", name: "Alpha", url: "https://mock.test/alpha", prefix: "[Alpha] " }
  ];

  // 1) v1.3.4 完整单文件 mihomo-forge-nikki.json
  const bundledInput = Object.assign({}, clientProj, {
    version: "1.3.4",
    nikki: {
      enabled: false, // 服务端导入后应强制开启
      proxyMode: "tproxy",
      dnsListenPort: 1053,
      members: [
        {
          id: "me",
          name: "我",
          role: "owner",
          enabled: true,
          devices: [{ name: "PC", ip: "192.168.10.100" }],
          providers: ["nonexistent_old_id"] // 应自动校正为当前有效源
        }
      ]
    }
  });
  const res1 = parseImportedNikkiProject(bundledInput, null);
  assert.equal(res1.kind, "nikki-bundled");
  assert.equal(res1.project.nikki.enabled, true);
  assert.deepEqual(res1.project.nikki.members[0].providers, ["01_alpha"]);

  // 2) 独立 nikki-workspace.json（pulled-snapshot 模式，UI 草稿格式）
  const wsSnapshot = {
    v: 1,
    ownerSourceMode: "pulled-snapshot",
    ownerPulledSnapshot: {
      v: 1,
      providers: [
        { id: "01_alpha", name: "Alpha", url: "https://mock.test/alpha", prefix: "[Alpha] " }
      ],
      regions: { HK: true, JP: true, US: false },
      builtinRuleProviders: { private: true, reject: true, direct: true, proxy: true },
      fullBase: "mihomo",
      fullMixedPort: 7890,
      rules: { items: [{ raw: "MATCH,🚀 节点选择", source: "default" }], ruleProviders: "" }
    },
    nikki: {
      enabled: true,
      proxyMode: "redirect-tun",
      dnsListenPort: 1053,
      members: [
        { id: "me", name: "主用户", role: "owner", enabled: true, devices: [], providers: ["01_alpha"] }
      ]
    }
  };
  const res2 = parseImportedNikkiProject(wsSnapshot, null);
  assert.equal(res2.kind, "nikki-workspace-snapshot");
  assert.deepEqual(res2.project.regions, ["HK", "JP"]);
  assert.equal(res2.project.nikki.proxyMode, "redirect-tun");

  // 3) 独立 nikki-workspace.json（profile-ref 模式，自动合并服务端 clientProj）
  const wsRef = {
    v: 1,
    ownerSourceMode: "profile-ref",
    nikki: {
      enabled: true,
      proxyMode: "tproxy",
      dnsListenPort: 1053,
      members: [
        { id: "me", name: "我", role: "owner", enabled: true, devices: [{ name: "Phone", ip: "192.168.10.10" }], providers: [] }
      ]
    }
  };
  const res3 = parseImportedNikkiProject(wsRef, clientProj);
  assert.equal(res3.kind, "nikki-workspace-ref");
  assert.equal(res3.project.providers.length, 1);
  assert.deepEqual(res3.project.nikki.members[0].providers, ["01_alpha"]);

  // 4) 纯客户端工程（无 nikki 段）应清晰报错拒绝
  assert.throws(() => parseImportedNikkiProject(clientProj, null), /缺少 nikki 配置段/);
});

test("server pipeline：mihomo + nikki 双目标独立工程构建、URL 跨目标去重、快照降级与 HTTP 闭环", async () => {
  const dir = makeTempDir();
  const project = defaultProject();
  project.providers = [
    { id: "01_alpha", name: "Alpha", url: "https://mock.test/alpha", prefix: "[Alpha] " },
    { id: "02_beta", name: "Beta", url: "https://mock.test/beta", prefix: "[Beta] " }
  ];
  project.regions = ["HK", "JP"];
  const projectPath = path.join(dir, "project.json");
  const nikkiProjectPath = path.join(dir, "nikki-project.json");
  fs.writeFileSync(projectPath, JSON.stringify(project, null, 2), "utf8");

  const config = loadServerConfig({
    DATA_DIR: dir,
    PROJECT_PATH: projectPath,
    NIKKI_PROJECT_PATH: nikkiProjectPath,
    SUB_TOKEN: "test-sub-token-0123456789abcdef",
    ADMIN_TOKEN: "test-admin-token-0123456789abcdef",
    BUILD_TARGETS: "mihomo,nikki",
    LOG_LEVEL: "error",
    SKIP_MIHOMO_VERIFY: "true",
    USERINFO_MODE: "sum",
    UPDATE_INTERVAL_HOURS: "24"
  });

  const fetchCounts = {};
  const mockFetch = async (url) => {
    fetchCounts[url] = (fetchCounts[url] || 0) + 1;
    if (url.endsWith("/alpha")) {
      return {
        ok: true,
        httpStatus: 200,
        elapsedMs: 12,
        content: SUB_ALPHA_YAML,
        userinfo: { upload: 100, download: 200, total: 1000, expire: 1800000000 },
        error: ""
      };
    }
    if (url.endsWith("/roommate")) {
      return {
        ok: true,
        httpStatus: 200,
        elapsedMs: 9,
        content: SUB_ROOMMATE_YAML,
        userinfo: { upload: 10, download: 20, total: 500, expire: 1810000000 },
        error: ""
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      elapsedMs: 15,
      content: SUB_BETA_YAML,
      userinfo: { upload: 50, download: 150, total: 2000, expire: 1790000000 },
      error: ""
    };
  };

  // 第 1 次构建：尚未导入 nikki-project.json -> mihomo 正常构建，nikki 优雅跳过且不报错
  const meta1 = await runBuildPipeline(config, {
    now: new Date("2026-12-03T04:00:00Z"),
    fetchFn: mockFetch
  });

  assert.equal(meta1.totalNodes, 4);
  assert.equal(meta1.userinfoHeader, "upload=150; download=350; total=3000; expire=1790000000");
  assert.equal(meta1.targets.nikki.skipped, true);
  assert.ok(!fs.existsSync(path.join(config.outDir, "nikki.yaml")));

  const mihomoYaml = fs.readFileSync(path.join(config.outDir, "mihomo.yaml"), "utf8");
  const parsedDoc = yaml.parse(mihomoYaml);
  assert.equal(parsedDoc["proxy-providers"], undefined);
  assert.equal(parsedDoc["log-level"], "error");
  assert.equal(parsedDoc.proxies.length, 4);

  // 启动 HTTP 服务测试 /admin/nikki-project 导入、双目标订阅与 URL 去重
  const server = createSubscriptionServer(config, { fetchFn: mockFetch });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1) 未导入 Nikki 工程前请求 /sub/:token/nikki.yaml 返回 503
    const notReadyNikki = await fetch(`${baseUrl}/sub/${config.subToken}/nikki.yaml`);
    assert.equal(notReadyNikki.status, 503);

    // 2) 通过 PUT /admin/nikki-project?refresh=1 导入 v1.3.4 Nikki 完整工程单文件
    const nikkiBundled = Object.assign({}, project, {
      version: "1.3.4",
      providers: [
        { id: "01_alpha", name: "Alpha", url: "https://mock.test/alpha", prefix: "[Alpha] " },
        { id: "02_beta", name: "Beta", url: "https://mock.test/beta", prefix: "[Beta] " },
        { id: "03_roommate", name: "Roommate", url: "https://mock.test/roommate", prefix: "[RM] " }
      ],
      nikki: {
        enabled: true,
        profileMode: "standalone",
        proxyMode: "tproxy",
        dnsListenPort: 1053,
        lowMemory: true,
        fallbackAction: "DIRECT",
        members: [
          {
            id: "me",
            name: "我",
            role: "owner",
            enabled: true,
            devices: [{ name: "Owner-PC", ip: "192.168.10.100" }],
            providers: ["01_alpha", "02_beta"],
            groupPreset: "owner-full",
            rulePreset: "owner-full",
            includeDirectToggle: true
          },
          {
            id: "roommate",
            name: "室友A",
            role: "member",
            enabled: true,
            devices: [{ name: "RM-Phone", ip: "192.168.10.210" }],
            providers: ["03_roommate"],
            groupPreset: "simple",
            rulePreset: "cn-direct",
            includeDirectToggle: true
          }
        ]
      }
    });

    // 清零计数器，验证本轮刷新中共用 URL（alpha/beta）只抓取 1 次！
    for (const k of Object.keys(fetchCounts)) fetchCounts[k] = 0;

    const putNikkiRes = await fetch(`${baseUrl}/admin/nikki-project?refresh=1`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${config.adminToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ project: nikkiBundled })
    });
    assert.equal(putNikkiRes.status, 200);
    const putNikkiData = await putNikkiRes.json();
    assert.equal(putNikkiData.ok, true);
    assert.equal(putNikkiData.importKind, "nikki-bundled");
    assert.equal(putNikkiData.meta.nikkiTotalNodes, 5);
    assert.equal(fetchCounts["https://mock.test/alpha"], 1, "共用 URL alpha 本轮应只拉取 1 次");
    assert.equal(fetchCounts["https://mock.test/beta"], 1, "共用 URL beta 本轮应只拉取 1 次");
    assert.equal(fetchCounts["https://mock.test/roommate"], 1, "Nikki 专属 URL roommate 应拉取 1 次");

    // 3) 拉取 /sub/:token/nikki.yaml 并验证内容、log-level、多人隔离与响应头
    const nikkiSubRes = await fetch(`${baseUrl}/sub/${config.subToken}/nikki.yaml`, {
      headers: { "Accept-Encoding": "gzip" }
    });
    assert.equal(nikkiSubRes.status, 200);
    assert.match(nikkiSubRes.headers.get("content-disposition") || "", /mihomo-forge-nikki\.yaml/);
    const nikkiEtag = nikkiSubRes.headers.get("etag");
    assert.ok(nikkiEtag);
    const nikkiYaml = await nikkiSubRes.text();
    const nikkiDoc = yaml.parse(nikkiYaml);
    assert.equal(nikkiDoc["proxy-providers"], undefined);
    assert.equal(nikkiDoc["log-level"], "error");
    assert.equal(nikkiDoc["geodata-loader"], "memconservative");
    assert.equal(nikkiDoc.proxies.length, 5);
    assert.ok(nikkiDoc["proxy-groups"].some((g) => g.name === "[我] 🚀 节点选择"));
    assert.ok(nikkiDoc["proxy-groups"].some((g) => g.name === "[室友A] 🚀 节点选择"));
    assert.ok(nikkiDoc.rules.includes("SUB-RULE,(SRC-IP-CIDR,192.168.10.210/32),user_roommate"));

    // 4) ETag 304 命中
    const notModNikki = await fetch(`${baseUrl}/sub/${config.subToken}/nikki.yaml`, {
      headers: { "If-None-Match": nikkiEtag }
    });
    assert.equal(notModNikki.status, 304);

    // 5) GET /admin/nikki-project & /admin/status
    const getNikkiRes = await fetch(`${baseUrl}/admin/nikki-project`, {
      headers: { Authorization: `Bearer ${config.adminToken}` }
    });
    assert.equal(getNikkiRes.status, 200);
    const getNikkiJson = await getNikkiRes.json();
    assert.equal(getNikkiJson.exists, true);
    assert.equal(getNikkiJson.summary.memberCount, 2);

    const statusJson = await fetch(`${baseUrl}/admin/status`, {
      headers: { Authorization: `Bearer ${config.adminToken}` }
    }).then((r) => r.json());
    assert.equal(statusJson.nikkiProject.exists, true);
    assert.ok(statusJson.subPaths.nikki);

    // 6) 错误 token 应返回 403
    const badRes = await fetch(`${baseUrl}/sub/wrong-token/nikki.yaml`);
    assert.equal(badRes.status, 403);

    // 7) DELETE /admin/nikki-project 下线 nikki.yaml
    const delRes = await fetch(`${baseUrl}/admin/nikki-project?refresh=1`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${config.adminToken}` }
    });
    assert.equal(delRes.status, 200);
    const afterDel = await fetch(`${baseUrl}/sub/${config.subToken}/nikki.yaml`);
    assert.equal(afterDel.status, 503);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduler parseDailyTime 校验合法与非法时间格式", () => {
  assert.deepEqual(parseDailyTime("04:00"), { hour: 4, minute: 0 });
  assert.deepEqual(parseDailyTime("23:59"), { hour: 23, minute: 59 });
  assert.throws(() => parseDailyTime("25:00"));
  assert.throws(() => parseDailyTime("invalid"));
});

test("Web 控制台 GET /admin 与 GET/PUT /admin/project 鉴权与保存闭环", async () => {
  const dir = makeTempDir();
  const projectPath = path.join(dir, "project.json");
  const config = loadServerConfig({
    DATA_DIR: dir,
    PROJECT_PATH: projectPath,
    SUB_TOKEN: "webui-sub-token-0123456789abcdef",
    ADMIN_TOKEN: "webui-admin-token-0123456789abcd",
    BUILD_TARGETS: "mihomo",
    SKIP_MIHOMO_VERIFY: "true"
  });

  const server = createSubscriptionServer(config, {
    fetchFn: async () => ({
      ok: true,
      httpStatus: 200,
      elapsedMs: 5,
      content: SUB_BETA_YAML,
      userinfo: null,
      error: ""
    })
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/admin`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Mihomo Forge/);
    assert.match(html, /Nikki 路由器工程/);

    const unauth = await fetch(`${baseUrl}/admin/project`);
    assert.equal(unauth.status, 401);

    const getRes = await fetch(`${baseUrl}/admin/project`, {
      headers: { Authorization: `Bearer ${config.adminToken}` }
    });
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.ok, true);
    assert.equal(getData.exists, false);

    const nextProject = getData.project;
    nextProject.providers = [
      { id: "01_beta", name: "Beta", url: "https://mock.test/beta", prefix: "[Beta] " }
    ];
    const putRes = await fetch(`${baseUrl}/admin/project?refresh=1`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${config.adminToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ project: nextProject })
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.ok, true);
    assert.equal(putData.saved, true);
    assert.equal(putData.meta.totalNodes, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("HTTP 安全与鲁棒性：畸形 /sub/%ZZ、畸形 Host、中文文件名、400/413 与原始输入校验", async () => {
  const dir = makeTempDir();
  const project = defaultProject();
  project.providers = [
    { id: "01_beta", name: "Beta", url: "https://mock.test/beta", prefix: "[Beta] " }
  ];
  const projectPath = path.join(dir, "project.json");
  fs.writeFileSync(projectPath, JSON.stringify(project, null, 2), "utf8");

  const config = loadServerConfig({
    DATA_DIR: dir,
    PROJECT_PATH: projectPath,
    SUB_TOKEN: "sec-sub-token-0123456789abcdef",
    ADMIN_TOKEN: "sec-admin-token-0123456789abcd",
    SUB_FILENAME: "我的订阅.yaml",
    BUILD_TARGETS: "mihomo",
    SKIP_MIHOMO_VERIFY: "true"
  });

  const mockFetch = async () => ({
    ok: true,
    httpStatus: 200,
    elapsedMs: 5,
    content: SUB_BETA_YAML,
    userinfo: null,
    error: ""
  });
  await runBuildPipeline(config, { fetchFn: mockFetch });

  const server = createSubscriptionServer(config, { fetchFn: mockFetch });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1) 未鉴权畸形百分号编码 /sub/%ZZ/mihomo.yaml 返回 400 且不崩进程
    const badPct = await fetch(`${baseUrl}/sub/%ZZ/mihomo.yaml`);
    assert.equal(badPct.status, 400);

    // 2) 未鉴权畸形 Host 头返回 400 且不崩进程
    const rawHostResp = await new Promise((resolve, reject) => {
      const sock = net.connect({ host: "127.0.0.1", port }, () => {
        sock.write("GET /healthz HTTP/1.1\r\nHost: bad:host:999\r\nConnection: close\r\n\r\n");
      });
      const chunks = [];
      sock.on("data", (c) => chunks.push(c));
      sock.on("error", reject);
      sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    assert.match(rawHostResp, /^HTTP\/1\.1 400 /);

    // 3) 服务仍存活且中文 SUB_FILENAME 输出合法 RFC 5987 Content-Disposition
    const health = await fetch(`${baseUrl}/healthz`);
    assert.equal(health.status, 200);
    const subRes = await fetch(`${baseUrl}/sub/${config.subToken}/mihomo.yaml`);
    assert.equal(subRes.status, 200);
    assert.match(subRes.headers.get("content-disposition") || "", /filename\*=UTF-8''/);

    // 4) 非法 JSON 返回 400 而非 500
    const badJson = await fetch(`${baseUrl}/admin/project`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${config.adminToken}`,
        "Content-Type": "application/json"
      },
      body: "{invalid-json"
    });
    assert.equal(badJson.status, 400);

    // 5) 超过 4MB 的请求体返回 413（非连接重置）
    const hugeBody = JSON.stringify({ pad: "x".repeat(4 * 1024 * 1024 + 1024) });
    const tooBig = await fetch(`${baseUrl}/admin/project`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${config.adminToken}`,
        "Content-Type": "application/json"
      },
      body: hugeBody
    });
    assert.equal(tooBig.status, 413);

    // 6) 原始输入校验不被提前 normalizeProject 绕过：非法地区 RU 与非法 ruleSource.base 应返回 400
    const badRawProj = Object.assign({}, project, {
      regions: ["HK", "RU"],
      ruleSource: { base: "gcore", custom: "" }
    });
    const invalidRawRes = await fetch(`${baseUrl}/admin/project`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${config.adminToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ project: badRawProj })
    });
    assert.equal(invalidRawRes.status, 400);
    const invalidRawBody = await invalidRawRes.json();
    assert.ok(invalidRawBody.errors.some((e) => /RU/.test(e)));

    // 7) 损坏的客户端 project.json 不应阻断独立 Nikki 工程 GET/PUT
    fs.writeFileSync(projectPath, "{corrupt json", "utf8");
    const getNikkiWithCorruptClient = await fetch(`${baseUrl}/admin/nikki-project`, {
      headers: { Authorization: `Bearer ${config.adminToken}` }
    });
    assert.equal(getNikkiWithCorruptClient.status, 200);

    // 8) admin.html 已与引擎对齐 TH / jsdelivr 且保留停用规则标记
    const adminHtml = await fetch(`${baseUrl}/admin`).then((r) => r.text());
    assert.match(adminHtml, /\["TH", "🇹🇭 泰国"\]/);
    assert.doesNotMatch(adminHtml, /\["RU", "🇷🇺 俄罗斯"\]/);
    assert.match(adminHtml, /value="jsdelivr"/);
    assert.doesNotMatch(adminHtml, /value="gcore"/);
    assert.match(adminHtml, /DISABLED_RULE_PREFIX/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fetcher 安全：畸形 Location 不崩溃、解压炸弹拦截、x-gzip/raw-deflate、SSRF 防护、本地代理放行与 URL 脱敏", async () => {
  // 1) IP 分类与 URL 脱敏
  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("10.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("172.16.0.1"), true);
  assert.equal(isPrivateOrReservedIp("192.168.1.1"), true);
  assert.equal(isPrivateOrReservedIp("::1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("fc00::1"), true);
  assert.equal(isPrivateOrReservedIp("fe80::1"), true);
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);
  assert.equal(sanitizeUrlForLog("https://user:supersecret@proxy.example.com:8080/sub?token=abc"), "https://proxy.example.com:8080");
  assert.equal(sanitizeUrlForLog("not-a-url://secret-token"), "[invalid-url]");

  // 2) 非法订阅 URL 与非法代理地址错误信息不泄露 token / 密码
  const badSubRes = await fetchSubscriptionText("bad-url://sub.test/path?token=TOP_SECRET_TOKEN", { retries: 0 });
  assert.equal(badSubRes.ok, false);
  assert.doesNotMatch(badSubRes.error, /TOP_SECRET_TOKEN/);

  const badProxyRes = await fetchSubscriptionText("https://example.com/sub", {
    retries: 0,
    proxyUrl: "not-a-proxy://admin:MY_PROXY_PASS@127.0.0.1"
  });
  assert.equal(badProxyRes.ok, false);
  assert.doesNotMatch(badProxyRes.error, /MY_PROXY_PASS/);

  const socksProxyRes = await fetchSubscriptionText("https://example.com/sub", {
    retries: 0,
    proxyUrl: "socks5://127.0.0.1:1080"
  });
  assert.equal(socksProxyRes.ok, false);
  assert.match(socksProxyRes.error, /不支持的代理协议/);

  // 启动本地测试 HTTP 源站与本地 HTTP 代理
  const upstream = http.createServer((req, res) => {
    if (req.url === "/bad-redirect") {
      res.writeHead(302, { Location: "http://[::1" });
      return res.end();
    }
    if (req.url === "/bomb") {
      const huge = Buffer.alloc(512 * 1024, "A");
      const gz = zlib.gzipSync(huge);
      res.writeHead(200, { "Content-Encoding": "gzip" });
      return res.end(gz);
    }
    if (req.url === "/xgzip") {
      const gz = zlib.gzipSync(Buffer.from(SUB_BETA_YAML, "utf8"));
      res.writeHead(200, { "Content-Encoding": "x-gzip" });
      return res.end(gz);
    }
    if (req.url === "/raw-deflate") {
      const raw = zlib.deflateRawSync(Buffer.from(SUB_BETA_YAML, "utf8"));
      res.writeHead(200, { "Content-Encoding": "deflate" });
      return res.end(raw);
    }
    if (req.url === "/ok") {
      res.writeHead(200, {
        "Content-Type": "text/yaml",
        "Subscription-Userinfo": "upload=100; download=200; total=1000; expire="
      });
      return res.end(SUB_BETA_YAML);
    }
    res.writeHead(404);
    res.end("not found");
  });

  let seenProxyAuth = "";
  const localProxy = http.createServer((req, res) => {
    seenProxyAuth = String(req.headers["proxy-authorization"] || "");
    res.writeHead(200, { "Content-Type": "text/yaml" });
    res.end(SUB_BETA_YAML);
  });

  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => localProxy.listen(0, "127.0.0.1", resolve));
  const upPort = upstream.address().port;
  const proxyPort = localProxy.address().port;

  try {
    // 3) 直连默认拦截 127.0.0.1（SSRF）
    const blocked = await fetchSubscriptionText(`http://127.0.0.1:${upPort}/ok`, { retries: 0 });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /内网\/回环/);

    // 4) allowPrivateFetch=true 允许本地回环拉取，且空 expire= 不解析为 0
    const allowed = await fetchSubscriptionText(`http://127.0.0.1:${upPort}/ok`, {
      retries: 0,
      allowPrivateFetch: true
    });
    assert.equal(allowed.ok, true);
    assert.deepEqual(allowed.userinfo, { upload: 100, download: 200, total: 1000 });

    // 5) 畸形 302 Location 优雅失败不触发 uncaughtException
    const badRedir = await fetchSubscriptionText(`http://127.0.0.1:${upPort}/bad-redirect`, {
      retries: 0,
      allowPrivateFetch: true
    });
    assert.equal(badRedir.ok, false);
    assert.match(badRedir.error, /非法重定向地址/);

    // 6) 压缩炸弹触发 maxOutputLength 上限拦截
    const bomb = await fetchSubscriptionText(`http://127.0.0.1:${upPort}/bomb`, {
      retries: 0,
      maxPayloadBytes: 64 * 1024,
      allowPrivateFetch: true
    });
    assert.equal(bomb.ok, false);
    assert.match(bomb.error, /解压后体积超过安全上限/);

    // 7) 兼容 x-gzip 与 raw deflate
    const xgz = await fetchSubscriptionText(`http://127.0.0.1:${upPort}/xgzip`, {
      retries: 0,
      allowPrivateFetch: true
    });
    assert.equal(xgz.ok, true);
    assert.match(xgz.content, /日本东京 01/);

    const rawDef = await fetchSubscriptionText(`http://127.0.0.1:${upPort}/raw-deflate`, {
      retries: 0,
      allowPrivateFetch: true
    });
    assert.equal(rawDef.ok, true);
    assert.match(rawDef.content, /日本东京 01/);

    // 8) PROXY_URL 指向 127.0.0.1 必须被放行，且 http:// 目标携带 Proxy-Authorization
    const viaProxy = await fetchSubscriptionText("http://sub.example.test/list", {
      retries: 0,
      proxyUrl: `http://alice:p%40ss@127.0.0.1:${proxyPort}`
    });
    assert.equal(viaProxy.ok, true);
    assert.equal(seenProxyAuth, "Basic " + Buffer.from("alice:p@ss").toString("base64"));
  } finally {
    await new Promise((resolve) => upstream.close(resolve));
    await new Promise((resolve) => localProxy.close(resolve));
  }
});

test("并发构建尾随重跑与 DELETE 防复活：PUT 新配置必生效，在途旧构建不会复活已删 nikki.yaml", async () => {
  const dir = makeTempDir();
  const project = defaultProject();
  project.providers = [
    { id: "01_alpha", name: "Alpha", url: "https://mock.test/alpha", prefix: "[Alpha] " }
  ];
  const projectPath = path.join(dir, "project.json");
  const nikkiProjectPath = path.join(dir, "nikki-project.json");
  fs.writeFileSync(projectPath, JSON.stringify(project, null, 2), "utf8");

  const nikkiBundled = Object.assign({}, project, {
    version: "1.3.4",
    nikki: {
      enabled: true,
      proxyMode: "tproxy",
      dnsListenPort: 1053,
      members: [
        {
          id: "me",
          name: "我",
          role: "owner",
          enabled: true,
          devices: [{ name: "PC", ip: "192.168.10.100" }],
          providers: ["01_alpha"]
        }
      ]
    }
  });
  fs.writeFileSync(nikkiProjectPath, JSON.stringify(nikkiBundled, null, 2), "utf8");

  const config = loadServerConfig({
    DATA_DIR: dir,
    PROJECT_PATH: projectPath,
    NIKKI_PROJECT_PATH: nikkiProjectPath,
    SUB_TOKEN: "conc-sub-token-0123456789abcdef",
    ADMIN_TOKEN: "conc-admin-token-0123456789abcd",
    BUILD_TARGETS: "mihomo,nikki",
    SKIP_MIHOMO_VERIFY: "true"
  });

  let releaseFirstFetch = null;
  let firstFetchStarted = null;
  const firstFetchStartedPromise = new Promise((r) => { firstFetchStarted = r; });
  let firstCall = true;

  const slowMockFetch = async (url) => {
    if (firstCall) {
      firstCall = false;
      firstFetchStarted();
      await new Promise((r) => { releaseFirstFetch = r; });
    }
    if (url.endsWith("/beta")) {
      return { ok: true, httpStatus: 200, elapsedMs: 5, content: SUB_BETA_YAML, userinfo: null, error: "" };
    }
    return { ok: true, httpStatus: 200, elapsedMs: 5, content: SUB_ALPHA_YAML, userinfo: null, error: "" };
  };

  const server = createSubscriptionServer(config, { fetchFn: slowMockFetch });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1) 启动一个在途构建（已加载旧 project.json 和旧 nikki-project.json）
    const inflightBuild = runBuildPipeline(config, { fetchFn: slowMockFetch });
    await firstFetchStartedPromise;

    // 2) 在构建挂起期间，并发提交 PUT /admin/project?refresh=1 改为只用 /beta
    const updatedProj = Object.assign({}, project, {
      providers: [
        { id: "02_beta", name: "Beta", url: "https://mock.test/beta", prefix: "[Beta] " }
      ]
    });
    const putPromise = fetch(`${baseUrl}/admin/project?refresh=1`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${config.adminToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ project: updatedProj })
    });

    // 3) 放行第一轮在途构建，等待 PUT 触发的尾随新构建完成
    releaseFirstFetch();
    await inflightBuild;
    const putRes = await putPromise;
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.meta.providers[0].providerId, "02_beta");
    const publishedMihomo = fs.readFileSync(path.join(config.outDir, "mihomo.yaml"), "utf8");
    assert.match(publishedMihomo, /\[Beta\] 日本东京 01/);

    // 4) 再次制造在途构建（此时 nikki-project.json 仍在盘上），并在途中并发 DELETE /admin/nikki-project
    let releaseDelBuild = null;
    let delBuildStarted = null;
    const delBuildStartedP = new Promise((r) => { delBuildStarted = r; });
    const slowDelFetch = async () => {
      if (delBuildStarted) {
        const fn = delBuildStarted;
        delBuildStarted = null;
        fn();
        await new Promise((r) => { releaseDelBuild = r; });
      }
      return { ok: true, httpStatus: 200, elapsedMs: 5, content: SUB_BETA_YAML, userinfo: null, error: "" };
    };

    const inflightBeforeDel = runBuildPipeline(config, { fetchFn: slowDelFetch });
    await delBuildStartedP;

    const delPromise = fetch(`${baseUrl}/admin/nikki-project`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${config.adminToken}` }
    });
    // 给 DELETE 一点时间先删掉 nikki-project.json 并进入 waitForActiveBuild
    await new Promise((r) => setTimeout(r, 30));
    releaseDelBuild();
    await inflightBeforeDel;
    const delRes = await delPromise;
    assert.equal(delRes.status, 200);

    // 校验 nikki.yaml 未被旧构建复活，且不带 ?refresh=1 时 meta.json 也已清理
    assert.equal(fs.existsSync(path.join(config.outDir, "nikki.yaml")), false);
    const metaAfterDel = readPublishedMeta(config.outDir);
    assert.equal(metaAfterDel.targets.nikki.skipped, true);
    assert.equal(metaAfterDel.nikkiTotalNodes, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("缓存键隔离、共享缓存落盘、原型保护、Nikki 零节点熔断与 Webhook 单发", async () => {
  const dir = makeTempDir();
  const cacheDir = path.join(dir, "cache");
  try {
    // 1) 同名 01_main 不同 URL 时客户端与 Nikki 根缓存互相隔离
    const clientProj = defaultProject();
    clientProj.providers = [{ id: "01_main", name: "ClientMain", url: "https://client.test/sub", prefix: "[C] " }];
    const nikkiProj = Object.assign({}, defaultProject(), {
      providers: [{ id: "01_main", name: "NikkiMain", url: "https://nikki.test/sub", prefix: "[N] " }],
      nikki: {
        enabled: true,
        members: [{ id: "me", name: "我", role: "owner", enabled: true, devices: [], providers: ["01_main"] }]
      }
    });

    const shared = new Map();
    await fetchAndAssembleBundle(clientProj, {
      cacheDir,
      sharedFetchCache: shared,
      fetchFn: async () => ({
        ok: true,
        httpStatus: 200,
        elapsedMs: 1,
        content: `hosts:\n  __proto__:\n    - 1.2.3.4\n    - 5.6.7.8\n` + SUB_ALPHA_YAML,
        userinfo: null,
        error: ""
      })
    });
    await fetchAndAssembleNikkiBundle(nikkiProj, {
      cacheDir,
      sharedFetchCache: shared,
      fetchFn: async () => ({
        ok: true,
        httpStatus: 200,
        elapsedMs: 1,
        content: SUB_BETA_YAML,
        userinfo: null,
        error: ""
      })
    });

    // 客户端缓存未被 Nikki 覆盖，客户端上游失败仍可成功降级
    const degraded = await fetchAndAssembleBundle(clientProj, {
      cacheDir,
      fetchFn: async () => ({ ok: false, httpStatus: 502, elapsedMs: 1, content: "", userinfo: null, error: "HTTP 502" })
    });
    assert.equal(degraded.providerStatuses[0].status, "stale");
    assert.equal(degraded.bundle.nodes.length, 2);
    assert.equal(Object.getPrototypeOf(degraded.bundle.extraHosts), null);

    // 2) 共享同一 URL 命中 sharedFetchCache 时，Nikki 自身缓存键也必须落盘
    const sharedSameUrl = new Map();
    const nikkiSameUrlProj = Object.assign({}, defaultProject(), {
      providers: [{ id: "01_main", name: "SharedMain", url: "https://client.test/sub", prefix: "[N] " }],
      nikki: {
        enabled: true,
        members: [{ id: "me", name: "我", role: "owner", enabled: true, devices: [], providers: ["01_main"] }]
      }
    });
    await fetchAndAssembleBundle(clientProj, {
      cacheDir,
      sharedFetchCache: sharedSameUrl,
      fetchFn: async () => ({ ok: true, httpStatus: 200, elapsedMs: 1, content: SUB_ALPHA_YAML, userinfo: null, error: "" })
    });
    await fetchAndAssembleNikkiBundle(nikkiSameUrlProj, {
      cacheDir,
      sharedFetchCache: sharedSameUrl,
      fetchFn: async () => { throw new Error("should hit sharedFetchCache"); }
    });
    const nikkiSnap = readProviderSnapshot(cacheDir, "nikki_root__01_main");
    assert.ok(nikkiSnap && nikkiSnap.url === "https://client.test/sub");

    // 3) Nikki 全成员 importedProject 且拉取全挂时，根 customNodes 不能绕过零节点熔断；Webhook 仅发一次 build_aborted
    const webhookEvents = [];
    const webhookServer = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        webhookEvents.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        res.writeHead(200);
        res.end("ok");
      });
    });
    await new Promise((resolve) => webhookServer.listen(0, "127.0.0.1", resolve));
    const whPort = webhookServer.address().port;

    try {
      const nikkiImportedOnly = Object.assign({}, defaultProject(), {
        providers: [],
        customNodes: [{ name: "RootOrphan", type: "ss", server: "1.1.1.1", port: 443, cipher: "aes-128-gcm", password: "pw" }],
        nikki: {
          enabled: true,
          members: [
            {
              id: "me",
              name: "我",
              role: "owner",
              enabled: true,
              devices: [{ name: "PC", ip: "192.168.1.10" }],
              providers: [],
              importMode: "full",
              importedProject: Object.assign({}, defaultProject(), {
                providers: [{ id: "imp1", name: "Imp1", url: "https://down.test/sub", prefix: "[Imp] " }]
              })
            }
          ]
        }
      });
      const nkPath = path.join(dir, "nikki-only.json");
      fs.writeFileSync(nkPath, JSON.stringify(nikkiImportedOnly, null, 2), "utf8");
      const nkCfg = loadServerConfig({
        DATA_DIR: path.join(dir, "d2"),
        NIKKI_PROJECT_PATH: nkPath,
        BUILD_TARGETS: "nikki",
        WEBHOOK_URL: `http://127.0.0.1:${whPort}/hook`,
        SKIP_MIHOMO_VERIFY: "true"
      });
      await assert.rejects(
        () => runBuildPipeline(nkCfg, {
          fetchFn: async () => ({ ok: false, httpStatus: 500, elapsedMs: 1, content: "", userinfo: null, error: "down" })
        }),
        /熔断中止/
      );
      assert.deepEqual(webhookEvents.map((e) => e.event), ["build_aborted"]);
    } finally {
      await new Promise((resolve) => webhookServer.close(resolve));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("异步 verifier 不阻塞事件循环且隔离环境变量、scheduler 立即校验非法 TZ、safeTokenEqual、userinfo 与 sync-fetch-proxy", async () => {
  const dir = makeTempDir();
  try {
    // 1) safeTokenEqual 恒定时间对比（含不同长度与空值）
    assert.equal(safeTokenEqual("abc123", "abc123"), true);
    assert.equal(safeTokenEqual("abc123", "abc124"), false);
    assert.equal(safeTokenEqual("abc", "abcdef"), false);
    assert.equal(safeTokenEqual("", ""), false);

    // 2) parseSubscriptionUserinfo 空 expire= 不产出 0
    assert.deepEqual(
      parseSubscriptionUserinfo("upload=10; download=20; total=100; expire="),
      { upload: 10, download: 20, total: 100 }
    );

    // 3) scheduler 启动时即拒绝 POSIX / 非法 TZ
    assert.throws(
      () => startDailyScheduler({ scheduleTime: "04:00", tz: "CST-8", onTrigger: () => {} }),
      /TZ 时区格式无效/
    );

    // 4) verifyWithMihomo 异步执行不阻塞事件循环，隔离密钥并透传 HTTP_PROXY
    const prevAdmin = process.env.ADMIN_TOKEN;
    process.env.ADMIN_TOKEN = "DO_NOT_LEAK_ADMIN_SECRET";
    try {
      let timerTicks = 0;
      const ticker = setInterval(() => { timerTicks += 1; }, 20);
      const fakeYaml = path.join(dir, "test.yaml");
      fs.writeFileSync(fakeYaml, "proxies: []\n", "utf8");
      // 使用 node 自身作为伪 mihomo 可执行文件（忽略 -t/-d/-f 参数，通过 -e？不，verifyWithMihomo 固定传 -t -d -f）
      // 测试不存在的二进制和超时信号路径：先测非阻塞脚本包装
      const probeScript = process.platform === "win32" ? null : path.join(dir, "fake-mihomo.sh");
      if (probeScript) {
        fs.writeFileSync(
          probeScript,
          "#!/bin/sh\nsleep 0.12\necho \"PROXY=$HTTP_PROXY SECRET=$ADMIN_TOKEN\"\nexit 0\n",
          { mode: 0o755 }
        );
        const res = await verifyWithMihomo(fakeYaml, {
          mihomoBin: probeScript,
          proxyUrl: "http://127.0.0.1:17890"
        });
        clearInterval(ticker);
        assert.equal(res.ok, true);
        assert.ok(timerTicks >= 2, "异步校验期间事件循环应持续响应");
        assert.match(res.output, /PROXY=http:\/\/127\.0\.0\.1:17890/);
        assert.doesNotMatch(res.output, /DO_NOT_LEAK_ADMIN_SECRET/);
      } else {
        clearInterval(ticker);
        const missing = await verifyWithMihomo(fakeYaml, {
          mihomoBin: path.join(dir, "nonexistent-mihomo-bin")
        });
        assert.equal(missing.ok, false);
        assert.match(missing.output, /无法执行/);
      }
    } finally {
      if (prevAdmin === undefined) delete process.env.ADMIN_TOKEN;
      else process.env.ADMIN_TOKEN = prevAdmin;
    }

    // 5) sync-fetch-proxy.mjs 节点重名去重、非法端口过滤、多端口分别探测与原子写入
    const cacheFile = path.join(dir, "01_main.json");
    const outDir = path.join(dir, "fetch-proxy");
    fs.writeFileSync(cacheFile, JSON.stringify({
      hosts: { "alias.test": "127.0.0.1" },
      proxies: [
        { name: "1x HK", type: "trojan", server: "alias.test", port: "bad-port", password: "x" },
        { name: "1x HK", type: "trojan", server: "alias.test", port: 443, password: "p1" },
        { name: "1x HK", type: "trojan", server: "alias.test", port: 8443, password: "p2" }
      ]
    }), "utf8");

    execFileSync(process.execPath, [path.resolve("scripts/sync-fetch-proxy.mjs")], {
      env: Object.assign({}, process.env, {
        FETCH_PROXY_CACHE_FILE: cacheFile,
        FETCH_PROXY_OUT_DIR: outDir,
        FETCH_PROXY_PORT: "17891"
      }),
      stdio: "pipe"
    });
    const fpDoc = yaml.parse(fs.readFileSync(path.join(outDir, "config.yaml"), "utf8"));
    assert.equal(fpDoc["mixed-port"], 17891);
    assert.equal(fpDoc.proxies.length, 2);
    assert.deepEqual(fpDoc.proxies.map((p) => p.name), ["1x HK", "1x HK #2"]);
    assert.deepEqual(fpDoc["proxy-groups"][0].proxies, ["1x HK", "1x HK #2"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
