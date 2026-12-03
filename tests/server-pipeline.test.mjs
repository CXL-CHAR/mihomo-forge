import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import { defaultProject } from "../src/engine.mjs";
import { loadServerConfig } from "../server/config.mjs";
import { runBuildPipeline } from "../server/pipeline.mjs";
import { createSubscriptionServer } from "../server/http.mjs";
import { parseDailyTime } from "../server/scheduler.mjs";
import { parseImportedNikkiProject } from "../server/nikki-project.mjs";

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
