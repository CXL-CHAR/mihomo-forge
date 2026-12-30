import React, { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { parseRuleLine, validateProject } from "@engine";
import App from "../App";
import {
  buildRegexPattern,
  detectRe2Unsupported,
  regexToJs
} from "../store/regexUtils";
import {
  analyzeRuleItems,
  extractNestedRuleSetNames,
  renameRuleSetInRaw,
  testRulesMatch,
  validateRuleSyntaxDetail
} from "../features/rules/ruleHelpers";
import { ForgeProvider, shouldPreserveLocalNikkiWorkspace } from "../store/useForgeStore";
import { postRouterMessage, subscribeRouterMessages } from "../bridge/router";
import {
  Dialog as RouterDialog,
  Select as RouterSelect,
  Sheet as RouterSheet
} from "../router/shims/ui";
import { RouterShell } from "../router/RouterShell";

function setupMockWebView() {
  const posted: Array<Record<string, unknown>> = [];
  const listeners: Array<(ev: { data: unknown }) => void> = [];

  (window as unknown as { chrome?: unknown }).chrome = {
    webview: {
      postMessage(raw: string) {
        try {
          posted.push(JSON.parse(raw));
        } catch {
          /* ignore */
        }
      },
      addEventListener(type: string, fn: (ev: { data: unknown }) => void) {
        if (type === "message") listeners.push(fn);
      },
      removeEventListener(type: string, fn: (ev: { data: unknown }) => void) {
        if (type === "message") {
          const idx = listeners.indexOf(fn);
          if (idx >= 0) listeners.splice(idx, 1);
        }
      }
    }
  };

  const emit = async (payload: Record<string, unknown>) => {
    await act(async () => {
      for (const fn of [...listeners]) fn({ data: payload });
    });
  };

  const emitMany = async (payloads: Array<Record<string, unknown>>) => {
    await act(async () => {
      for (const payload of payloads) {
        for (const fn of [...listeners]) fn({ data: payload });
      }
    });
  };

  return { posted, emit, emitMany };
}

describe("Mihomo Forge v1.3.5 UI", () => {
  it("独立网页模式下支持 M3 莫奈主题切换、订阅/节点/分组/规则配置与产物生成", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 1) 版本号与初始界面
    const verEl = document.getElementById("app-version");
    expect(verEl?.textContent).toBe("v1.3.5");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    // 2) 极简黑白灰外观切换（浅色 -> 深色）
    const lightPrimary = document.documentElement.style.getPropertyValue("--md-sys-color-primary");
    await user.click(screen.getByRole("button", { name: "外观设置" }));
    await user.click(screen.getByRole("button", { name: "深色" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    const darkPrimary = document.documentElement.style.getPropertyValue("--md-sys-color-primary");
    expect(darkPrimary).not.toBe(lightPrimary);

    // 3) 添加订阅并配置信息 + 主订阅
    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    const drawer = screen.getByRole("dialog");
    const inputs = within(drawer).getAllByRole("textbox");
    // inputs: [id, name, url, prefix, ua, interval, excludeFilter]
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_primary");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "主订阅 A");
    await user.type(inputs[2], "https://sub.example.com/primary");
    fireEvent.change(inputs[3], { target: { value: "[SubA] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(screen.getByRole("button", { name: "设为主订阅" }));
    expect(screen.getByText(/主订阅：主订阅 A/)).toBeInTheDocument();

    // 4) 批量导入分享链接自建节点
    await user.click(screen.getByRole("button", { name: /批量导入分享链接/ }));
    const importDialog = screen.getByRole("dialog");
    const ta = within(importDialog).getByRole("textbox");
    await user.type(ta, "ss://YWVzLTEyOC1nY206cGFzcw@1.2.3.4:443#SelfHK");
    await user.click(within(importDialog).getByRole("button", { name: /导入 1 个节点/ }));
    expect(screen.getByText("SelfHK")).toBeInTheDocument();

    // 5) 策略分组 -> 添加自定义分组
    await user.click(screen.getByRole("button", { name: /策略分组/ }));
    await user.click(screen.getByRole("tab", { name: /自定义分组/ }));
    await user.click(screen.getByRole("button", { name: "新建 AI 示例分组" }));
    const groupDrawer = screen.getByRole("dialog");
    await user.click(within(groupDrawer).getByRole("button", { name: "完成" }));
    expect(screen.getByText("🤖 AI 服务")).toBeInTheDocument();

    // 6) 分流规则 -> 插入模板规则 & 启用规则测试器
    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    await user.click(screen.getByRole("button", { name: "分流模板" }));
    const tplDrawer = screen.getByRole("dialog");
    await user.click(within(tplDrawer).getByRole("button", { name: /插入 \d+ 条规则/ }));
    expect(screen.getByText(/分流规则工作台/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "规则测试器" }));
    const testerInput = screen.getByPlaceholderText(/输入测试域名或 IPv4/);
    await user.type(testerInput, "api.openai.com");
    expect(screen.getByText(/第 1 行命中/)).toBeInTheDocument();

    // 7) 生成配置并校验主订阅覆写脚本自动聚焦
    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(screen.getByRole("button", { name: /下载 forge-override\.js/ })).toBeEnabled();
    expect(screen.getByRole("tab", { name: /订阅覆写/ })).toHaveAttribute("aria-selected", "true");
  }, 15000);

  it("WebView2 桌面端闭环：自动迁移、多自定义 hosts 拉取、实时节点探索、分组命中、同步 hosts 与备份导出", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    render(<App />);

    // 1) 初始化桥接消息
    expect(posted.some((m) => m.type === "workspace-init")).toBe(true);
    expect(posted.some((m) => m.type === "mihomo-init")).toBe(true);
    expect(posted.some((m) => m.type === "export-init")).toBe(true);

    // 2) 空工作区首次自动迁移
    await emit({
      type: "workspace-loaded",
      workspaceJson: "",
      nodeCacheJson: "",
      dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
    });
    expect(posted.some((m) => m.type === "workspace-save")).toBe(true);

    // 3) 切换代理模式 custom -> system
    const proxySelect = screen.getByRole("combobox", { name: "订阅拉取代理模式" });
    await user.click(proxySelect);
    await user.click(screen.getByRole("option", { name: "自定义代理" }));
    expect(screen.getByLabelText("自定义拉取代理地址")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "订阅拉取代理模式" }));
    await user.click(screen.getByRole("option", { name: "跟随系统代理" }));

    // 4) 添加两个订阅并设 01_primary 为主订阅
    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    let drawer = screen.getByRole("dialog");
    let inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_primary");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "主订阅 A");
    await user.type(inputs[2], "https://sub1.example.com/sub");
    fireEvent.change(inputs[3], { target: { value: "[S1] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(screen.getByRole("button", { name: "添加机场" }));
    drawer = screen.getByRole("dialog");
    inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "02_secondary");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "副订阅 B");
    await user.type(inputs[2], "https://sub2.example.com/sub");
    fireEvent.change(inputs[3], { target: { value: "[S2] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(screen.getAllByRole("button", { name: "设为主订阅" })[0]);

    // 5) 一键拉取全部并接收双 hosts YAML
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "一键拉取全部" }));
    const fetchReqs = posted.filter((m) => m.type === "sub-fetch");
    expect(fetchReqs).toHaveLength(2);

    const sub1Yaml = [
      "hosts:",
      "  edge1.sub1.example.com: relay1.cdn.example.net",
      "dns:",
      "  proxy-server-nameserver:",
      "    - udp://127.0.0.1:7874",
      "proxies:",
      "  - { name: '🇭🇰 香港 01', type: ss, server: edge1.sub1.example.com, port: 443, cipher: aes-128-gcm, password: a }",
      "  - { name: '🇯🇵 日本 01', type: ss, server: edge1.sub1.example.com, port: 443, cipher: aes-128-gcm, password: a }",
      "  - { name: '🇺🇸 美国 01', type: ss, server: edge1.sub1.example.com, port: 443, cipher: aes-128-gcm, password: a }",
      "  - { name: '剩余流量：120 GB', type: ss, server: edge1.sub1.example.com, port: 443, cipher: aes-128-gcm, password: a }"
    ].join("\n");
    const sub2Yaml = [
      "hosts:",
      "  edge2.sub2.example.com: relay2.cdn.example.org",
      "dns:",
      "  proxy-server-nameserver:",
      "    - udp://127.0.0.1:7874",
      "proxies:",
      "  - { name: '🇭🇰 香港 02', type: trojan, server: edge2.sub2.example.com, port: 443, password: b }",
      "  - { name: '🇸🇬 新加坡 01', type: trojan, server: edge2.sub2.example.com, port: 443, password: b }",
      "  - { name: '过期时间：2028-01-01', type: trojan, server: edge2.sub2.example.com, port: 443, password: b }"
    ].join("\n");

    await emit({
      type: "sub-fetch-result",
      requestId: String(fetchReqs[0].requestId || "1"),
      providerId: "01_primary",
      ok: true,
      httpStatus: 200,
      elapsedMs: 42,
      content: sub1Yaml,
      userinfo: { upload: 1024, download: 2048, total: 107374182400 }
    });
    await emit({
      type: "sub-fetch-result",
      requestId: String(fetchReqs[1].requestId || "2"),
      providerId: "02_secondary",
      ok: true,
      httpStatus: 200,
      elapsedMs: 55,
      content: sub2Yaml
    });

    expect(posted.some((m) => m.type === "node-cache-save")).toBe(true);
    expect(screen.getByText(/有效节点池：7/)).toBeInTheDocument();

    // 6) 节点探索视图：虚拟列表与分组模拟分类
    await user.click(screen.getByRole("button", { name: /节点探索/ }));
    expect(await screen.findByText("[S1] 🇭🇰 香港 01")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /分组模拟分类/ }));
    expect(document.getElementById("node-sim-summary")?.textContent).toContain("7 个节点");

    // 7) 策略分组 -> 地区实时命中 + 自定义分组分屏命中 + 正则助手实时测试
    await user.click(screen.getByRole("button", { name: /策略分组/ }));
    expect(screen.getByText("2 个节点")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /自定义分组/ }));
    await user.click(screen.getByRole("button", { name: "添加自定义分组" }));
    const cgDrawer = screen.getByRole("dialog");
    const cgFilter = within(cgDrawer).getByPlaceholderText(/\(\?i\)\(日本/);
    await user.clear(cgFilter);
    fireEvent.change(cgFilter, { target: { value: "香港|新加坡" } });
    expect(within(cgDrawer).getByText("3 / 7 命中")).toBeInTheDocument();
    expect(within(cgDrawer).getByText("✓ 命中节点 (3)")).toBeInTheDocument();

    // 打开正则助手
    await user.click(within(cgDrawer).getAllByRole("button", { name: "正则助手" })[0]);
    const regexDrawer = screen.getByRole("dialog", { name: /✨ 正则助手/ });
    const kwBox = within(regexDrawer).getByPlaceholderText(/香港/);
    await user.type(kwBox, "香港");
    expect(within(regexDrawer).getByRole("button", { name: "全部 7" })).toBeInTheDocument();
    expect(within(regexDrawer).getByRole("button", { name: "只看命中 2" })).toBeInTheDocument();
    expect(within(regexDrawer).getByRole("button", { name: "未命中 5" })).toBeInTheDocument();
    await user.click(within(regexDrawer).getByRole("button", { name: "只看命中 2" }));
    const hitItems = within(regexDrawer).getAllByRole("listitem");
    expect(hitItems).toHaveLength(2);
    await user.click(within(regexDrawer).getByRole("button", { name: "取消" }));
    await user.click(within(cgDrawer).getByRole("button", { name: "完成" }));

    // 8) 同步第 2 份订阅 hosts 并生成 & 覆盖导出
    await user.click(screen.getByRole("button", { name: /概览与订阅/ }));
    await user.click(screen.getByRole("button", { name: "同步 hosts" }));
    expect(screen.getByText("📌 已同步 1 hosts")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(screen.getByRole("button", { name: /下载 forge-override\.js/ })).toBeEnabled();

    posted.length = 0;
    await user.click(screen.getByRole("button", { name: /覆盖写入 forge-override\.js/ }));
    const expMsg = posted.find((m) => m.type === "export-overwrite");
    expect(expMsg).toBeDefined();
    expect(expMsg?.fileName).toBe("forge-override.js");
    expect(String(expMsg?.content || "")).toContain("edge2.sub2.example.com");
    expect(String(expMsg?.content || "")).toContain("relay2.cdn.example.org");

    await emit({
      type: "export-result",
      ok: true,
      path: "C:\\tmp\\forge-override.js",
      bytes: 1234,
      backupPath: "C:\\Users\\Test\\AppData\\Local\\MihomoForge\\backups\\forge-override.bak",
      message: "已自动备份旧配置并覆盖写入：C:\\tmp\\forge-override.js"
    });
    expect(screen.getAllByText(/\.bak/).length).toBeGreaterThanOrEqual(1);
  }, 15000);

  it("支持收起侧栏图标居中对齐及分流规则分页/筛选/页码与行号跳转", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 1) 收起左侧 Navigation Rail 时胶囊与图标居中、无 md:justify-start 偏移
    await user.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(screen.getByRole("button", { name: "展开侧栏" })).toBeInTheDocument();
    const navEl = screen.getByRole("navigation", { name: "主导航" });
    const navButtons = within(navEl).getAllByRole("button");
    expect(navButtons.length).toBe(5);
    for (const btn of navButtons) {
      expect(btn.className).toContain("justify-center");
      expect(btn.className).toContain("w-12");
      expect(btn.className).not.toContain("w-full");
      const iconContainer = btn.querySelector("span.relative.z-10");
      expect(iconContainer?.className).toContain("justify-center");
      expect(iconContainer?.className).not.toContain("md:justify-start");
    }
    await user.click(screen.getByRole("button", { name: "展开侧栏" }));

    // 2) 分流规则导入 65 条规则 -> 共 72 条，默认每页 50 条分 2 页
    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    await user.click(await screen.findByRole("button", { name: "导入订阅规则" }));
    const importDrawer = screen.getByRole("dialog", { name: /从整份订阅 YAML 导入规则/ });
    const ta = within(importDrawer).getByPlaceholderText(/粘贴包含 rules:/);
    const bulkYaml = [
      "rules:",
      ...Array.from(
        { length: 65 },
        (_, i) => `  - DOMAIN-SUFFIX,pagehost${String(i + 1).padStart(2, "0")}.example.com,DIRECT`
      )
    ].join("\n");
    fireEvent.change(ta, { target: { value: bulkYaml } });
    await user.click(within(importDrawer).getByRole("button", { name: /导入 65 条规则/ }));

    expect(screen.getByText("第 1 / 2 页")).toBeInTheDocument();
    expect(screen.getByText(/第 1–50 条 \/ 共 72 条/)).toBeInTheDocument();
    expect(screen.getByText("pagehost01.example.com")).toBeInTheDocument();
    expect(screen.queryByText("pagehost60.example.com")).not.toBeInTheDocument();

    // 3) 翻到第 2 页
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(screen.getByText("第 2 / 2 页")).toBeInTheDocument();
    expect(screen.getByText(/第 51–72 条 \/ 共 72 条/)).toBeInTheDocument();
    expect(screen.getByText("pagehost60.example.com")).toBeInTheDocument();
    expect(screen.queryByText("pagehost01.example.com")).not.toBeInTheDocument();

    // 4) 输入 #行号 快速跳转回第 1 页
    const jumpBox = screen.getByRole("textbox", { name: "跳转页码或行号" });
    await user.type(jumpBox, "#12");
    await user.click(screen.getByRole("button", { name: "跳转" }));
    expect(screen.getByText("第 1 / 2 页")).toBeInTheDocument();
    expect(screen.getByText("pagehost01.example.com")).toBeInTheDocument();

    // 5) 测试器跨页定位（第 2 页的第 66 行：pagehost60.example.com）
    await user.click(screen.getByRole("button", { name: "规则测试器" }));
    await user.type(
      screen.getByPlaceholderText(/输入测试域名或 IPv4/),
      "api.pagehost60.example.com"
    );
    await user.click(screen.getByRole("button", { name: "定位此行" }));
    expect(screen.getByText("第 2 / 2 页")).toBeInTheDocument();
    expect(screen.getByText("pagehost60.example.com")).toBeInTheDocument();

    // 6) 来源筛选「导入 (65)」
    await user.click(screen.getByRole("button", { name: /导入 \(65\)/ }));
    expect(screen.getByText(/第 1–50 条 \/ 共 65 条（总计 72 条）/)).toBeInTheDocument();
  }, 15000);

  it("支持失效分组引用自动清理与手动取消、规则一键去重及导出页大量冲突自动折叠", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "mihomo-forge:v1:draft",
      JSON.stringify({
        providers: [
          {
            id: "01_demo",
            name: "测试机场",
            url: "https://example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[测试] ",
            excludeFilter: ""
          }
        ],
        customGroups: [
          {
            name: "专线",
            type: "select",
            filter: "(?i)(IPLC|专线)",
            excludeFilter: "",
            includeInEntry: false,
            url: "https://www.gstatic.com/generate_204",
            interval: "300",
            tolerance: "50",
            strategy: "consistent-hashing",
            proxies: [],
            providers: []
          },
          {
            name: "🤖 流媒体",
            type: "select",
            filter: "(?i)(Netflix|Disney)",
            excludeFilter: "",
            includeInEntry: false,
            url: "https://www.gstatic.com/generate_204",
            interval: "300",
            tolerance: "50",
            strategy: "consistent-hashing",
            proxies: ["专线", "已消失分组"],
            providers: ["missing_prov"]
          }
        ],
        rules: {
          items: [
            { raw: "DOMAIN-SUFFIX,dup1.example.com,DIRECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,dup1.example.com,DIRECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,dup2.example.com,DIRECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,dup2.example.com,DIRECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,shadow1.example.com,DIRECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,shadow1.example.com,REJECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,shadow2.example.com,DIRECT", source: "custom" },
            { raw: "DOMAIN-SUFFIX,shadow2.example.com,REJECT", source: "custom" },
            { raw: "MATCH,🚀 节点选择", source: "default" }
          ]
        }
      })
    );

    render(<App />);

    // 1) 生成与部署页：>3 条冲突警告自动折叠，支持展开/收起及一键跳转分流规则
    await user.click(screen.getByRole("button", { name: /生成与部署/ }));
    expect(await screen.findByText(/发现 2 项配置错误/)).toBeInTheDocument();
    expect(screen.getByText(/共 4 条规则冲突 \/ 配置提醒/)).toBeInTheDocument();
    expect(screen.getByText("已自动折叠")).toBeInTheDocument();
    expect(screen.queryByText(/完全重复.*dup1\.example\.com/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /展开全部 \(4\)/ }));
    expect(screen.getByText(/完全重复.*dup1\.example\.com/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "收起" }));
    expect(screen.queryByText(/完全重复.*dup1\.example\.com/)).not.toBeInTheDocument();

    // 2) 点「前往分流规则处理」-> 一键去重 (2) + 撤销恢复 + 再去重 + 清理被遮蔽 (2)
    await user.click(screen.getByRole("button", { name: "前往分流规则处理" }));
    expect(await screen.findByText(/分流规则工作台/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "一键去重 (2)" }));
    expect(screen.getByRole("button", { name: "一键去重 (0)" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "撤销" }));
    expect(screen.getByRole("button", { name: "一键去重 (2)" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "一键去重 (2)" }));
    await user.click(screen.getByRole("button", { name: "清理被遮蔽 (2)" }));
    expect(screen.queryByRole("button", { name: /清理被遮蔽/ })).not.toBeInTheDocument();

    // 3) 策略分组 -> 自定义分组展示失效引用并在抽屉中可逐个取消或一键清理；删分组时自动同步清理引用
    await user.click(screen.getByRole("button", { name: /策略分组/ }));
    await user.click(await screen.findByRole("tab", { name: /自定义分组/ }));
    expect(screen.getByText("失效引用 2")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "编辑 / 实时调正则" })[1]);
    const drawer = screen.getByRole("dialog");
    await user.click(within(drawer).getByRole("button", { name: /× 已消失分组/ }));
    await user.click(within(drawer).getByRole("button", { name: "清理失效机场 (1)" }));
    await user.click(within(drawer).getByRole("button", { name: "完成" }));
    expect(screen.queryByText(/失效引用/)).not.toBeInTheDocument();
    expect(screen.getByText(/置顶：专线/)).toBeInTheDocument();

    // 删除被「🤖 流媒体」引用的「专线」后，兄弟组自动同步剥离「专线」，生成配置不再报错
    await user.click(screen.getByRole("button", { name: "删除分组 1" }));
    expect(screen.queryByText(/置顶：专线/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(await screen.findByRole("button", { name: /下载 forge-config\.yaml/ })).toBeEnabled();
    expect(screen.queryByText(/项配置错误/)).not.toBeInTheDocument();
  }, 15000);

  it("导入订阅规则支持8层智能分组映射、括号隔离、复合分段、内容推断与重置自动匹配", async () => {
    const user = userEvent.setup();
    const makeGroup = (name: string, filter: string) => ({
      name,
      type: "select",
      filter,
      excludeFilter: "",
      includeInEntry: false,
      url: "https://www.gstatic.com/generate_204",
      interval: "300",
      tolerance: "50",
      strategy: "consistent-hashing",
      proxies: [],
      providers: []
    });

    localStorage.setItem(
      "mihomo-forge:v1:draft",
      JSON.stringify({
        providers: [
          {
            id: "01_demo",
            name: "测试机场",
            url: "https://example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[测试] ",
            excludeFilter: ""
          }
        ],
        customGroups: [
          makeGroup("AI（美、日、新优选）", "(?i)(IPLC|美|日|高速)"),
          makeGroup("流媒体", "(?i)(Netflix|Disney|Stream)"),
          makeGroup("微软/苹果", "(?i)(Microsoft|Apple)"),
          makeGroup("专线", "(?i)(IPLC|CN2|专线)")
        ]
      })
    );

    render(<App />);

    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    await user.click(await screen.findByRole("button", { name: "导入订阅规则" }));
    const importDrawer = screen.getByRole("dialog", { name: /从整份订阅 YAML 导入规则/ });
    const ta = within(importDrawer).getByPlaceholderText(/粘贴包含 rules:/);

    const yamlText = [
      "rules:",
      "  - DOMAIN-SUFFIX,chatgpt.com,💬 OpenAI",
      "  - DOMAIN-SUFFIX,netflix.com,🎥 Netflix",
      "  - DOMAIN-SUFFIX,icloud.com,🍎 苹果服务",
      "  - DOMAIN-SUFFIX,bing.com,Ⓜ️ 微软Bing",
      "  - DOMAIN-SUFFIX,nicovideo.jp,🇯🇵 日本节点",
      "  - DOMAIN-SUFFIX,iplc.example,CN2 GIA",
      "  - DOMAIN-KEYWORD,adblock,🍃 应用净化",
      "  - DOMAIN-SUFFIX,cn,🎯 全球直连",
      "  - DOMAIN-SUFFIX,openai.com,MyHiddenAI",
      "  - DOMAIN-SUFFIX,claude.ai,MyHiddenAI",
      "  - DOMAIN-SUFFIX,mystery.example,MysteryGroup"
    ].join("\n");
    fireEvent.change(ta, { target: { value: yamlText } });

    expect(within(importDrawer).getByText("智能匹配 9")).toBeInTheDocument();
    expect(within(importDrawer).getByText("待确认兜底 1")).toBeInTheDocument();

    const expectedSelections: Array<[string, string]> = [
      ["💬 OpenAI", "AI（美、日、新优选）"],
      ["🎥 Netflix", "流媒体"],
      ["🍎 苹果服务", "微软/苹果"],
      ["Ⓜ️ 微软Bing", "微软/苹果"],
      ["🇯🇵 日本节点", "🇯🇵 日本"],
      ["CN2 GIA", "专线"],
      ["🍃 应用净化", "REJECT"],
      ["🎯 全球直连", "DIRECT"],
      ["MyHiddenAI", "AI（美、日、新优选）"],
      ["MysteryGroup", "🚀 节点选择"]
    ];
    for (const [orig, mapped] of expectedSelections) {
      expect(within(importDrawer).getByRole("combobox", { name: `映射目标 ${orig}` })).toHaveTextContent(mapped);
    }

    // 手动改选兜底组并重置自动匹配
    await user.click(within(importDrawer).getByRole("combobox", { name: "映射目标 MysteryGroup" }));
    await user.click(screen.getByRole("option", { name: "DIRECT" }));
    expect(within(importDrawer).queryByText(/待确认兜底/)).not.toBeInTheDocument();
    await user.click(within(importDrawer).getByRole("button", { name: "重置自动匹配" }));
    expect(within(importDrawer).getByText("待确认兜底 1")).toBeInTheDocument();
    expect(within(importDrawer).getByRole("combobox", { name: "映射目标 MysteryGroup" })).toHaveTextContent("🚀 节点选择");

    await user.click(within(importDrawer).getByRole("button", { name: /导入 11 条规则/ }));
    expect(screen.getByText("chatgpt.com")).toBeInTheDocument();
    expect(screen.getByText("chatgpt.com").closest("[data-rule-index]")).toHaveTextContent("AI（美、日、新优选）");
    expect(screen.getByText("netflix.com").closest("[data-rule-index]")).toHaveTextContent("流媒体");
    expect(screen.getByText("iplc.example").closest("[data-rule-index]")).toHaveTextContent("专线");
    expect(screen.getByText("adblock").closest("[data-rule-index]")).toHaveTextContent("REJECT");
  }, 15000);

  it("支持批量导入 DustinWin INI 规则集、防错贴自动切换及同步生成零错误 RULE-SET 规则", async () => {
    const user = userEvent.setup();
    const makeGroup = (name: string, filter: string) => ({
      name,
      type: "select",
      filter,
      excludeFilter: "",
      includeInEntry: false,
      url: "https://www.gstatic.com/generate_204",
      interval: "300",
      tolerance: "50",
      strategy: "consistent-hashing",
      proxies: [],
      providers: []
    });

    localStorage.setItem(
      "mihomo-forge:v1:draft",
      JSON.stringify({
        providers: [
          {
            id: "01_demo",
            name: "测试机场",
            url: "https://example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[测试] ",
            excludeFilter: ""
          }
        ],
        customGroups: [
          makeGroup("AI（美、日、新优选）", "(?i)(IPLC|美|日|高速)"),
          makeGroup("流媒体", "(?i)(Netflix|Disney|Stream)"),
          makeGroup("微软/苹果", "(?i)(Microsoft|Apple)")
        ]
      })
    );

    render(<App />);

    // 1) 在「导入订阅规则」误贴 ruleset=... 时提示并一键切换到批量导入抽屉
    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    await user.click(await screen.findByRole("button", { name: "导入订阅规则" }));
    const ruleImportDrawer = screen.getByRole("dialog", { name: /从整份订阅 YAML 导入规则/ });
    const ruleTa = within(ruleImportDrawer).getByPlaceholderText(/粘贴包含 rules:/);
    const singleSnippet =
      "ruleset=🤖 AI 平台,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/ai.list,86400";
    fireEvent.change(ruleTa, { target: { value: singleSnippet } });
    await user.click(within(ruleImportDrawer).getByRole("button", { name: "切换到批量导入规则集" }));

    // 2) 进入「批量导入规则集」并验证已带入文本，随后粘贴 DustinWin_Full 典型清单
    const batchDrawer = await screen.findByRole("dialog", { name: /批量导入规则集/ });
    const batchTa = within(batchDrawer).getByPlaceholderText(/粘贴 ruleset=/);
    expect((batchTa as HTMLTextAreaElement).value).toBe(singleSnippet);

    const dustinSample = [
      "[custom]",
      ";DustinWin 示例",
      "ruleset=🎯 全球直连,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/private.list,86400",
      "ruleset=🛑 广告域名,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/ads.list,86400",
      "ruleset=🪟 微软服务,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/microsoft-cn.list,86400",
      "ruleset=🎥 奈飞视频,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/netflix.list,86400",
      "ruleset=🤖 AI 平台,clash-domain:https://github.com/DustinWin/domain-list-custom/releases/download/domains/ai.list,86400",
      "ruleset=🎯 全球直连,clash-ipcidr:https://github.com/DustinWin/geoip/releases/download/ips/privateip.list,86400",
      "ruleset=🐟 漏网之鱼,[]FINAL",
      "custom_proxy_group=🚀 节点选择`select`[]♻️ 自动选择",
      "enable_rule_generator=true"
    ].join("\n");
    fireEvent.change(batchTa, { target: { value: dustinSample } });

    expect(within(batchDrawer).getByText("规则集 6 个")).toBeInTheDocument();
    expect(within(batchDrawer).getByText("Subconverter INI")).toBeInTheDocument();
    expect((within(batchDrawer).getByRole("textbox", { name: "规则集名 1" }) as HTMLInputElement).value).toBe("rs_private");
    expect((within(batchDrawer).getByRole("textbox", { name: "规则集名 3" }) as HTMLInputElement).value).toBe("microsoft_cn");

    const expectedMappings: Array<[string, string]> = [
      ["rs_private", "DIRECT"],
      ["ads", "REJECT"],
      ["microsoft_cn", "微软/苹果"],
      ["netflix", "流媒体"],
      ["ai", "AI（美、日、新优选）"],
      ["privateip", "DIRECT"]
    ];
    for (const [name, target] of expectedMappings) {
      expect(within(batchDrawer).getByRole("combobox", { name: `映射分组 ${name}` })).toHaveTextContent(target);
    }

    // 3) 导入并验证生成对应的 RULE-SET 规则，且「生成配置」无任何错误
    await user.click(within(batchDrawer).getByRole("button", { name: /导入 6 个规则集/ }));
    expect(screen.getByText("rs_private").closest("[data-rule-index]")).toHaveTextContent("DIRECT");
    expect(screen.getByText("microsoft_cn").closest("[data-rule-index]")).toHaveTextContent("微软/苹果");
    expect(screen.getByText("ai").closest("[data-rule-index]")).toHaveTextContent("AI（美、日、新优选）");

    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(await screen.findByRole("button", { name: /下载 forge-config\.yaml/ })).toBeEnabled();
    expect(screen.queryByText(/项配置错误/)).not.toBeInTheDocument();
  }, 15000);

  it("导入纯 rules 的 RULE-SET 列表时可复用已有规则集、保留 no-resolve、提示缺失规则集并阻断 0 条误导入", async () => {
    const user = userEvent.setup();
    const makeGroup = (name: string, filter: string) => ({
      name,
      type: "select",
      filter,
      excludeFilter: "",
      includeInEntry: false,
      url: "https://www.gstatic.com/generate_204",
      interval: "300",
      tolerance: "50",
      strategy: "consistent-hashing",
      proxies: [],
      providers: []
    });
    const makeCustomRp = (name: string) => ({
      name,
      behavior: "classical",
      format: "text",
      url: `https://example.com/${name}.list`,
      interval: "86400"
    });

    localStorage.setItem(
      "mihomo-forge:v1:draft",
      JSON.stringify({
        providers: [
          {
            id: "01_demo",
            name: "测试机场",
            url: "https://example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[测试] ",
            excludeFilter: ""
          }
        ],
        customGroups: [
          makeGroup("流媒体", "(?i)(Netflix|Disney|Stream)"),
          makeGroup("微软/苹果", "(?i)(Microsoft|Apple)")
        ],
        builtinRuleProviders: {
          private: true,
          reject: true,
          direct: true,
          proxy: false
        },
        customRuleProviders: [
          makeCustomRp("cn"),
          makeCustomRp("privateip"),
          makeCustomRp("telegramip"),
          makeCustomRp("microsoft_cn"),
          makeCustomRp("rs_proxy")
        ]
      })
    );

    render(<App />);

    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    await user.click(await screen.findByRole("button", { name: "导入订阅规则" }));
    const importDrawer = screen.getByRole("dialog", { name: /从整份订阅 YAML 导入规则/ });
    const ta = within(importDrawer).getByPlaceholderText(/粘贴包含 rules:/);

    const pureRulesYaml = [
      "rules:",
      "  - RULE-SET,proxy,国外域名",
      "  - RULE-SET,cn,国内域名",
      "  - RULE-SET,microsoft-cn,微软服务",
      "  - RULE-SET,privateip,私有网络,no-resolve",
      "  - RULE-SET,telegramip,电报消息,no-resolve",
      "  - RULE-SET,missing_set,Max",
      "  - MATCH,漏网之鱼"
    ].join("\n");
    fireEvent.change(ta, { target: { value: pureRulesYaml } });

    expect(within(importDrawer).getByText("可导入 5 条")).toBeInTheDocument();
    expect(within(importDrawer).getByText(/引用的规则集在当前工程中尚未定义/)).toBeInTheDocument();
    expect(within(importDrawer).getByText("missing_set", { selector: "span" })).toBeInTheDocument();
    expect(within(importDrawer).getByRole("combobox", { name: "映射目标 Max" })).toHaveTextContent("流媒体");

    // 勾选「替换现有规则」（清除引用已停用内置 proxy 的旧默认规则并保留 MATCH 兜底）
    const replaceSwitch = within(importDrawer).getAllByRole("switch")[0];
    await user.click(replaceSwitch);
    expect(replaceSwitch).toHaveAttribute("aria-checked", "true");

    const submitBtn = within(importDrawer).getByRole("button", { name: "导入 5 条规则" });
    expect(submitBtn).toBeEnabled();

    await user.click(submitBtn);
    const rsProxyRow = screen.getByText("rs_proxy").closest("[data-rule-index]");
    expect(rsProxyRow).toHaveTextContent("🚀 节点选择");
    const cnRow = screen.getByText("cn").closest("[data-rule-index]");
    expect(cnRow).toHaveTextContent("DIRECT");
    const msRow = screen.getByText("microsoft_cn").closest("[data-rule-index]");
    expect(msRow).toHaveTextContent("微软/苹果");
    const privateIpRow = screen.getByText("privateip").closest("[data-rule-index]");
    expect(privateIpRow).toHaveTextContent("DIRECT");
    expect(privateIpRow).toHaveTextContent("no-resolve");
    const tgIpRow = screen.getByText("telegramip").closest("[data-rule-index]");
    expect(tgIpRow).toHaveTextContent("no-resolve");

    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(await screen.findByRole("button", { name: /下载 forge-config\.yaml/ })).toBeEnabled();
    expect(screen.queryByText(/项配置错误/)).not.toBeInTheDocument();
  }, 15000);

  it("规则选中绑定具体规则实例而非行号，且添加规则支持选择所选前后/顶部/末尾或指定行号位置", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    expect(await screen.findByText(/分流规则工作台/)).toBeInTheDocument();

    // 1) 勾选第 2 条规则（reject）-> 上移到第 1 行后，第 1 行 reject 仍选中、第 2 行 private 未选中
    await user.click(screen.getByRole("checkbox", { name: "选择第 2 条规则" }));
    await user.click(screen.getByRole("button", { name: "上移第 2 条规则" }));

    const rowAt = (idx: number) => document.querySelector(`[data-rule-index="${idx}"]`) as HTMLElement;
    expect(rowAt(0)).toHaveTextContent("reject");
    expect(within(rowAt(0)).getByRole("checkbox")).toBeChecked();
    expect(rowAt(1)).toHaveTextContent("private");
    expect(within(rowAt(1)).getByRole("checkbox")).not.toBeChecked();

    // 2) 在最顶部（第 1 行）新增一条规则 -> reject 顺延到第 2 行，勾选仍绑定在 reject 而非行号 1
    await user.click(screen.getByRole("button", { name: "添加规则" }));
    let dlg = screen.getByRole("dialog", { name: "新增分流规则" });
    await user.type(within(dlg).getByPlaceholderText("google.com"), "top.example.com");
    await user.click(within(dlg).getByRole("combobox", { name: "插入位置" }));
    await user.click(screen.getByRole("option", { name: /规则列表最顶部/ }));
    await user.click(within(dlg).getByRole("button", { name: "保存规则" }));

    expect(rowAt(0)).toHaveTextContent("top.example.com");
    expect(within(rowAt(0)).getByRole("checkbox")).not.toBeChecked();
    expect(rowAt(1)).toHaveTextContent("reject");
    expect(within(rowAt(1)).getByRole("checkbox")).toBeChecked();

    // 删除第 1 行 top.example.com 后，reject 回到第 1 行且保持选中
    await user.click(screen.getByRole("button", { name: "删除第 1 条规则" }));
    expect(rowAt(0)).toHaveTextContent("reject");
    expect(within(rowAt(0)).getByRole("checkbox")).toBeChecked();

    // 3) 通过浮动底栏「在后面添加规则」与「在前面添加规则」插入新规则
    await user.click(screen.getByRole("button", { name: "在后面添加规则" }));
    dlg = screen.getByRole("dialog", { name: "新增分流规则" });
    await user.type(within(dlg).getByPlaceholderText("google.com"), "after-sel.example.com");
    await user.click(within(dlg).getByRole("button", { name: "保存规则" }));
    expect(rowAt(0)).toHaveTextContent("reject");
    expect(rowAt(1)).toHaveTextContent("after-sel.example.com");
    expect(within(rowAt(0)).getByRole("checkbox")).toBeChecked();

    await user.click(screen.getByRole("button", { name: "在前面添加规则" }));
    dlg = screen.getByRole("dialog", { name: "新增分流规则" });
    await user.type(within(dlg).getByPlaceholderText("google.com"), "before-sel.example.com");
    await user.click(within(dlg).getByRole("button", { name: "保存规则" }));
    expect(rowAt(0)).toHaveTextContent("before-sel.example.com");
    expect(rowAt(1)).toHaveTextContent("reject");
    expect(within(rowAt(1)).getByRole("checkbox")).toBeChecked();

    // 4) 通过「指定行号之前」输入行号 2 插入到第 2 行
    await user.click(screen.getByRole("button", { name: "添加规则" }));
    dlg = screen.getByRole("dialog", { name: "新增分流规则" });
    await user.type(within(dlg).getByPlaceholderText("google.com"), "at-line2.example.com");
    await user.click(within(dlg).getByRole("combobox", { name: "插入位置" }));
    await user.click(screen.getByRole("option", { name: "指定行号之前" }));
    const lineInput = within(dlg).getByLabelText("目标行号");
    await user.clear(lineInput);
    await user.type(lineInput, "2");
    await user.click(within(dlg).getByRole("button", { name: "保存规则" }));

    expect(rowAt(0)).toHaveTextContent("before-sel.example.com");
    expect(rowAt(1)).toHaveTextContent("at-line2.example.com");
    expect(rowAt(2)).toHaveTextContent("reject");
    expect(within(rowAt(2)).getByRole("checkbox")).toBeChecked();
  }, 15000);

  it("支持 JSON 格式 anytls + 专属 DoH 订阅拉取预览、一键同步、抽屉手动增删与合并导出 forge-override.js", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    render(<App />);

    await emit({
      type: "workspace-loaded",
      workspaceJson: "",
      nodeCacheJson: "",
      dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
    });

    // 1) 添加主订阅与 DoH 副订阅
    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    let drawer = screen.getByRole("dialog");
    let inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_primary");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "主订阅 A");
    await user.type(inputs[2], "https://sub1.example.com/sub");
    fireEvent.change(inputs[3], { target: { value: "[S1] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(screen.getByRole("button", { name: "添加机场" }));
    drawer = screen.getByRole("dialog");
    inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "02_doh");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "DoH 订阅 B");
    await user.type(inputs[2], "https://sub2.example.com/sub");
    fireEvent.change(inputs[3], { target: { value: "[S2] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(screen.getAllByRole("button", { name: "设为主订阅" })[0]);

    // 2) 并发拉取并接收主订阅 YAML + JSON 格式 anytls 专属 DoH 订阅
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "一键拉取全部" }));
    const fetchReqs = posted.filter((m) => m.type === "sub-fetch");
    expect(fetchReqs).toHaveLength(2);

    const primaryYaml = [
      "hosts:",
      "  edge1.sub1.example.com: relay1.cdn.example.net",
      "dns:",
      "  proxy-server-nameserver:",
      "    - udp://127.0.0.1:7874",
      "proxies:",
      "  - { name: '🇭🇰 香港 01', type: ss, server: edge1.sub1.example.com, port: 443, cipher: aes-128-gcm, password: a }"
    ].join("\n");

    const jsonDohSub = JSON.stringify({
      dns: {
        enable: true,
        "default-nameserver": ["223.5.5.5"],
        "proxy-server-nameserver": ["https://doh.alpha.example.com/dns-query/tok64hex"]
      },
      proxies: [
        {
          name: "🇸🇬 新加坡 01",
          type: "anytls",
          server: "any.node.example.com",
          port: 18443,
          password: "pw-1",
          sni: "www.sg-carrier.example.net",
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
      ]
    });

    await emit({
      type: "sub-fetch-result",
      requestId: String(fetchReqs[0].requestId || "1"),
      providerId: "01_primary",
      ok: true,
      httpStatus: 200,
      elapsedMs: 30,
      content: primaryYaml
    });
    await emit({
      type: "sub-fetch-result",
      requestId: String(fetchReqs[1].requestId || "2"),
      providerId: "02_doh",
      ok: true,
      httpStatus: 200,
      elapsedMs: 35,
      content: jsonDohSub
    });

    expect(screen.getByText("✓ 2 节点")).toBeInTheDocument();
    expect(screen.getByText("⚡ 专属 DNS · 1 条")).toBeInTheDocument();

    // 3) 一键同步专属 DNS 并测试抽屉内手动添加与单条删除
    await user.click(screen.getByRole("button", { name: "同步专属 DNS" }));
    expect(screen.getByText("📌 已同步 1 专属 DNS")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "编辑" })[1]);
    drawer = screen.getByRole("dialog");
    await user.click(within(drawer).getByRole("button", { name: "手动添加" }));
    await user.type(within(drawer).getByPlaceholderText("node.example.com"), "edge2.node.example.com");
    await user.type(
      within(drawer).getByPlaceholderText("https://doh.example.com/dns-query/token"),
      "tls://dns2.example.com:853"
    );
    await user.click(within(drawer).getByRole("button", { name: "添加" }));
    expect(within(drawer).getByText("edge2.node.example.com")).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "删除专属 DNS edge2.node.example.com" }));
    expect(within(drawer).queryByText("edge2.node.example.com")).not.toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    // 4) 生成配置并覆盖写入 forge-override.js，校验内含专属 DoH 策略与直连规则
    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(screen.getByRole("button", { name: /下载 forge-override\.js/ })).toBeEnabled();

    posted.length = 0;
    await user.click(screen.getByRole("button", { name: /覆盖写入 forge-override\.js/ }));
    const expMsg = posted.find((m) => m.type === "export-overwrite");
    expect(expMsg).toBeDefined();
    const content = String(expMsg?.content || "");
    expect(content).toContain("FORGE_EXTRA_PROXY_DNS");
    expect(content).toContain("any.node.example.com");
    expect(content).toContain("https://doh.alpha.example.com/dns-query/tok64hex");
    expect(content).toContain("DOMAIN,doh.alpha.example.com,DIRECT");
  }, 15000);

  it("双模式工作台与多方案隔离编译：标准模式 5 项导航、切换 Nikki 4 步专属路由台、一键导入第二本地方案为室友成员并生成零冲突产物", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    render(<App />);

    await emit({
      type: "workspace-loaded",
      workspaceJson: "",
      nodeCacheJson: "",
      dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
    });

    // 1) 标准客户端模式：确认左侧主导航精确为 5 项
    const nav = screen.getByRole("navigation", { name: "主导航" });
    expect(within(nav).getAllByRole("button")).toHaveLength(5);

    // 在默认方案添加主订阅 01_main 并设为主订阅
    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    let drawer = screen.getByRole("dialog");
    let inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_main");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "主载体机场");
    await user.type(inputs[2], "https://carrier.example.com/sub");
    fireEvent.change(inputs[3], { target: { value: "[C1] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));
    await user.click(screen.getByRole("button", { name: "设为主订阅" }));

    // 2) 新建第二个本地保存方案「室友B方案」（故意使用同名 01_main 订阅与自定义 AI 分组测试零冲突命名空间）
    await user.click(screen.getByRole("button", { name: /方案 \/ 导入导出/ }));
    const profDialog = screen.getByRole("dialog", { name: "工程方案与 JSON 备份" });
    await user.type(
      within(profDialog).getByPlaceholderText(/新方案名称/),
      "室友B方案"
    );
    await user.click(within(profDialog).getByRole("button", { name: "新建空白" }));
    await user.click(within(profDialog).getByRole("button", { name: "关闭" }));

    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    drawer = screen.getByRole("dialog");
    inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_main");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "室友B机场");
    await user.type(inputs[2], "https://roommate-b.example.com/sub");
    fireEvent.change(inputs[3], { target: { value: "[RB] " } });
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(within(nav).getByRole("button", { name: /策略分组/ }));
    await user.click(screen.getByRole("tab", { name: /自定义分组/ }));
    await user.click(screen.getByRole("button", { name: "新建 AI 示例分组" }));
    drawer = screen.getByRole("dialog");
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    // 切回「默认方案」并模拟桌面端拉取主载体 YAML（含回环 DNS 7874）
    await user.click(screen.getByRole("combobox", { name: "当前工程方案" }));
    await user.click(screen.getByRole("option", { name: "默认方案" }));
    await user.click(within(nav).getByRole("button", { name: /概览与订阅/ }));

    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "一键拉取全部" }));
    const fetchReqs = posted.filter((m) => m.type === "sub-fetch");
    const carrierReq = fetchReqs.find((m) => m.providerId === "01_main") || fetchReqs[0];
    const syntheticCarrierYaml = [
      "hosts:",
      "  node1.carrier.example.com: edge1.cdn.example.net",
      "dns:",
      "  proxy-server-nameserver:",
      "    - udp://127.0.0.1:7874",
      "proxies:",
      "  - { name: '🇭🇰 香港 01', type: ss, server: node1.carrier.example.com, port: 443, cipher: aes-128-gcm, password: secret }"
    ].join("\n");
    await emit({
      type: "sub-fetch-result",
      requestId: String(carrierReq?.requestId || "1"),
      providerId: "01_main",
      ok: true,
      httpStatus: 200,
      elapsedMs: 22,
      content: syntheticCarrierYaml
    });

    // 3) 切换进入 Nikki 专属路由控制台：侧边栏切换为 4 步路由工作流
    const modeGroup = screen.getByRole("group", { name: "工作台模式" });
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));

    const nikkiNavButtons = within(nav).getAllByRole("button");
    expect(nikkiNavButtons).toHaveLength(4);
    expect(nikkiNavButtons[0]).toHaveTextContent("成员与方案");
    expect(nikkiNavButtons[1]).toHaveTextContent("设备与白名单");
    expect(nikkiNavButtons[2]).toHaveTextContent("路由与网络");
    expect(nikkiNavButtons[3]).toHaveTextContent("生成与部署");

    // 4) 一键从本地方案导入「室友B方案」为新成员
    await user.click(screen.getByRole("button", { name: "从本地方案导入成员" }));
    const importDialog = screen.getByRole("dialog", { name: "从本地保存方案导入成员" });
    await user.click(within(importDialog).getByRole("button", { name: "导入方案 室友B方案" }));

    expect(screen.getByText(/本地方案：室友B方案/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "同步最新" })).toBeInTheDocument();

    // 5) 前往「设备与白名单」页登记主用户设备，并修改室友设备 IP
    await user.click(within(nav).getByRole("button", { name: /设备与白名单/ }));
    const addNameInput = screen.getByRole("textbox", { name: "新增设备名称" });
    const addIpInput = screen.getByRole("textbox", { name: "新增设备 IP" });
    const addMacInput = screen.getByRole("textbox", { name: "新增设备 MAC" });
    await user.type(addNameInput, "Owner-Phone");
    await user.clear(addIpInput);
    await user.type(addIpInput, "192.168.10.100");
    await user.type(addMacInput, "aa:bb:cc:dd:ee:01");
    await user.click(screen.getByRole("switch", { name: "新增设备静态 DHCP" }));
    await user.click(screen.getByRole("button", { name: "添加设备" }));

    const roommateIpInput = screen.getByRole("textbox", { name: "编辑设备 IP 室友B方案-1" });
    await user.clear(roommateIpInput);
    await user.type(roommateIpInput, "192.168.10.210");
    expect(within(nav).getByRole("button", { name: /设备与白名单/ })).toHaveTextContent("2");

    // 6) 前往「路由与网络」页确认已复用拉取缓存，且主载体原文未写入 workspace JSON
    await user.click(within(nav).getByRole("button", { name: /路由与网络/ }));
    expect(screen.getByText("已复用拉取缓存")).toBeInTheDocument();
    const lastWorkspaceSave = [...posted].reverse().find((m) => m.type === "workspace-save");
    expect(String(lastWorkspaceSave?.json || "")).not.toContain("edge1.cdn.example.net");

    // 7) 生成 Nikki 产物，确认导出页仅展示「Nikki 配置」与「部署脚本」2 个标签并支持内核验签
    await user.click(screen.getByRole("button", { name: "生成 Nikki 产物" }));
    const exportTabs = screen.getAllByRole("tab");
    expect(exportTabs).toHaveLength(2);
    expect(screen.getByRole("tab", { name: /Nikki 配置/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /下载 forge-nikki\.yaml/ })).toBeEnabled();

    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "运行校验" }));
    const verifyMsg = posted.find((m) => m.type === "mihomo-test");
    expect(verifyMsg).toBeDefined();
    const nikkiYaml = String(verifyMsg?.yaml || "");
    expect(nikkiYaml).toContain("SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me");
    expect(nikkiYaml).toContain("SUB-RULE,(SRC-IP-CIDR,192.168.10.210/32),user_roommate_a");
    expect(nikkiYaml).toContain("u_roommate_a__01_main");
    expect(nikkiYaml).toContain("[室友B方案]");
    expect(nikkiYaml).toContain("MATCH,DIRECT");
    expect(nikkiYaml).toContain("127.0.0.1:1053");
    expect(nikkiYaml).not.toContain("127.0.0.1:7874");
    expect(nikkiYaml).not.toContain("include-all: true");
    expect(nikkiYaml).not.toContain("include-all-providers: true");

    // 切换至「部署脚本」标签并覆盖导出校验脚本
    await user.click(screen.getByRole("tab", { name: /部署脚本/ }));
    expect(screen.getByRole("button", { name: /下载 nikki-deploy\.sh/ })).toBeEnabled();
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: /覆盖写入 nikki-deploy\.sh/ }));
    const deployExp = posted.find((m) => m.type === "export-overwrite");
    expect(deployExp?.fileName).toBe("nikki-deploy.sh");
    const deployScript = String(deployExp?.content || "");
    expect(deployScript).toContain("#!/bin/sh");
    expect(deployScript).toContain("192.168.10.100");
    expect(deployScript).toContain("192.168.10.210");
    expect(deployScript).toContain("lan_access_control");

    // 8) 切回客户端模式：恢复 5 项标准导航，标准导出页仅显示 4 个客户端标签；再切回 Nikki 模式数据完整保留
    await user.click(within(modeGroup).getByRole("button", { name: "客户端" }));
    expect(within(nav).getAllByRole("button")).toHaveLength(5);
    await user.click(within(nav).getByRole("button", { name: /生成与部署/ }));
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.queryByRole("tab", { name: /Nikki 配置/ })).not.toBeInTheDocument();

    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    expect(screen.getByText(/本地方案：室友B方案/)).toBeInTheDocument();
  }, 25000);

  it("支持 Nikki Mixin 模式动态文件名 nikki-mixin.yaml、本地导入主载体 YAML 缓存及导出页错误跳转路由网络页", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 1) 在客户端模式添加 1 个主订阅
    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    let drawer = screen.getByRole("dialog");
    const inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_main");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "主机场");
    await user.type(inputs[2], "https://main.example.com/sub");
    await user.click(within(drawer).getByRole("button", { name: "完成" }));
    await user.click(screen.getByRole("button", { name: "设为主订阅" }));

    // 2) 进入 Nikki 路由控制台，前往「路由与网络」测试本地导入主载体 YAML 与清除
    const modeGroup = screen.getByRole("group", { name: "工作台模式" });
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));

    const nav = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(nav).getByRole("button", { name: /路由与网络/ }));

    const fileInput = screen.getByLabelText("选择主载体 YAML 文件") as HTMLInputElement;
    const carrierFile = new File(
      [
        "hosts:\n  node.main.example.com: relay.example.net\nproxies:\n  - { name: 'HK 01', type: ss, server: node.main.example.com, port: 443, cipher: aes-128-gcm, password: x }\n"
      ],
      "local-carrier.yaml",
      { type: "text/yaml" }
    );
    await user.upload(fileInput, carrierFile);
    expect(screen.getByText("已载入本地 YAML")).toBeInTheDocument();
    expect(screen.getByText("local-carrier.yaml")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清除缓存" }));
    expect(screen.queryByText("已载入本地 YAML")).not.toBeInTheDocument();

    // 3) 填一个非法 DNS 端口，到 Nikki「生成与部署」点击错误项验证可自动跳回「路由与网络」页
    const portInput = screen.getByLabelText("Nikki DNS 监听端口");
    await user.clear(portInput);
    await user.type(portInput, "99999");
    await user.click(within(nav).getByRole("button", { name: /生成与部署/ }));
    const errBtn = screen.getByRole("button", { name: /nikki\.dnsListenPort/ });
    await user.click(errBtn);
    expect(screen.getByText("路由器与 Nikki 核心参数")).toBeInTheDocument();

    // 修正端口并切至 Mixin 模式，前往「成员与方案」为主用户添加 1 台设备后生成
    const fixedPortInput = screen.getByLabelText("Nikki DNS 监听端口");
    await user.clear(fixedPortInput);
    await user.type(fixedPortInput, "1053");

    await user.click(screen.getByRole("combobox", { name: "输出形态" }));
    await user.click(screen.getByRole("option", { name: /主载体远程混入/ }));

    await user.click(within(nav).getByRole("button", { name: /成员与方案/ }));
    await user.click(screen.getByRole("button", { name: "编辑" }));
    drawer = screen.getByRole("dialog");
    await user.click(within(drawer).getByRole("button", { name: "添加首台设备" }));
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    await user.click(screen.getByRole("button", { name: "生成 Nikki 产物" }));

    expect(screen.getByRole("tab", { name: /Nikki 配置/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /下载 nikki-mixin\.yaml/ })).toBeEnabled();
  }, 20000);

  it("桌面端路由器直连闭环：TOFU 指纹确认与体检、在线设备勾选导入、拉取路由器配置解析还原、5 阶段安全推送（预检中止 + 成功回验 + 回滚）", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    render(<App />);

    await emit({
      type: "workspace-loaded",
      workspaceJson: "",
      nodeCacheJson: "",
      dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
    });
    expect(posted.some((m) => m.type === "router-config-init")).toBe(true);

    await emit({
      type: "router-config-loaded",
      config: {
        host: "192.168.10.1",
        port: 22,
        username: "root",
        authMode: "password",
        keyPath: "",
        rememberSecret: true,
        hasSavedSecret: false,
        trustedFingerprint: ""
      }
    });

    // 1) 切至 Nikki 模式，点击侧栏「未连接路由器」打开连接弹窗，输入密码测试并触发 TOFU 指纹确认
    const modeGroup = screen.getByRole("group", { name: "工作台模式" });
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    await user.click(screen.getByRole("button", { name: "未连接路由器" }));

    const connDialog = screen.getByRole("dialog");
    await user.type(within(connDialog).getByLabelText("SSH 密码"), "demo-router-pass");

    posted.length = 0;
    await user.click(within(connDialog).getByRole("button", { name: "测试连接与体检" }));
    const testReq1 = posted.find((m) => m.type === "router-test");
    expect(testReq1).toBeDefined();
    expect((testReq1?.config as Record<string, unknown>)?.password).toBe("demo-router-pass");

    // 确认敏感密码绝不会写入 workspace-save 或 localStorage
    const allSavedJson = posted
      .filter((m) => m.type === "workspace-save")
      .map((m) => String(m.json || ""))
      .join("\n");
    expect(allSavedJson).not.toContain("demo-router-pass");
    expect(localStorage.getItem("mihomo-forge:v1:draft") || "").not.toContain("demo-router-pass");

    // 桌面端返回首次 TOFU 指纹确认 -> 点击「信任该指纹并继续」-> 重发携带 trustFingerprint -> 收到健康体检
    await emit({
      type: "router-fingerprint-prompt",
      requestId: String(testReq1?.requestId || ""),
      host: "192.168.10.1",
      port: 22,
      fingerprint: "SHA256:SyntheticTestFingerprint001",
      previousFingerprint: "",
      keyType: "ssh-ed25519",
      action: "router-test"
    });
    expect(screen.getByText("SHA256:SyntheticTestFingerprint001")).toBeInTheDocument();

    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "信任该指纹并继续" }));
    const testReq2 = posted.find((m) => m.type === "router-test");
    expect(testReq2?.trustFingerprint).toBe("SHA256:SyntheticTestFingerprint001");

    await emit({
      type: "router-test-result",
      requestId: String(testReq2?.requestId || ""),
      ok: true,
      health: {
        host: "192.168.10.1",
        firmware: "ImmortalWrt 24.10",
        kernel: "6.6.73",
        mihomoVersion: "Mihomo Meta v1.19.34",
        nikkiStatus: "running",
        activeProfile: "file:forge-nikki.yaml",
        overlayAvail: "48.2M",
        overlayUsePct: "22%",
        memAvailMb: 214,
        flowOffloading: false,
        flowOffloadingHw: false,
        fingerprint: "SHA256:SyntheticTestFingerprint001"
      }
    });
    expect(screen.getByText("ImmortalWrt 24.10")).toBeInTheDocument();
    expect(screen.getByText("Mihomo Meta v1.19.34")).toBeInTheDocument();
    expect(screen.getByText("214 MB")).toBeInTheDocument();
    await user.click(within(connDialog).getByRole("button", { name: "关闭" }));

    // 侧栏状态胶囊更新为已连接
    expect(screen.getByRole("button", { name: /已连接 · 192\.168\.10\.1/ })).toBeInTheDocument();

    // 2) 拉取路由器当前配置（含内联主载体 proxies + hosts + SUB-RULE + 副订阅）并更新到工作台
    await user.click(screen.getByRole("button", { name: "从路由器拉取当前配置" }));
    const pullDialog = screen.getByRole("dialog", { name: "从路由器拉取当前 Nikki 配置" });
    posted.length = 0;
    await user.click(within(pullDialog).getByRole("button", { name: "拉取路由器当前配置" }));
    const pullReq = posted.find((m) => m.type === "router-pull-config");
    expect(pullReq).toBeDefined();

    const syntheticRouterYaml = [
      "# mihomo-forge-nikki-meta: " +
        JSON.stringify({
          v: 1,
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
              groupPreset: "owner-full",
              rulePreset: "owner-full",
              includeDirectToggle: true
            }
          ]
        }),
      "ipv6: false",
      "geodata-loader: memconservative",
      "hosts:",
      "  node1.pulled.example.com: edge1.pulled.example.net",
      "dns:",
      "  enable: true",
      '  listen: "[::]:1053"',
      "  use-hosts: true",
      "proxies:",
      "  - { name: '[C1] 🇭🇰 香港 01', type: ss, server: node1.pulled.example.com, port: 443, cipher: aes-128-gcm, password: sec }",
      "proxy-providers:",
      "  02_addon:",
      "    type: http",
      '    url: "https://addon.example.com/sub"',
      "    interval: 3600",
      "    path: ./providers/02_addon.yaml",
      "proxy-groups:",
      "  - name: 🚀 节点选择",
      "    type: select",
      "    include-all-proxies: true",
      "    use:",
      "      - 02_addon",
      "    proxies:",
      "      - DIRECT",
      "rules:",
      "  - SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me",
      "  - MATCH,DIRECT",
      "sub-rules:",
      "  user_me:",
      "    - DOMAIN-SUFFIX,openai.com,🚀 节点选择",
      "    - MATCH,🚀 节点选择"
    ].join("\n");

    await emit({
      type: "router-pull-result",
      requestId: String(pullReq?.requestId || ""),
      ok: true,
      data: {
        profileFileName: "forge-nikki.yaml",
        profileSource: "file",
        profileYaml: syntheticRouterYaml,
        mixinYaml: "",
        uciState: {
          enabled: true,
          profile: "file:forge-nikki.yaml",
          tcpMode: "tproxy",
          udpMode: "tproxy",
          ipv4Proxy: true,
          ipv6Proxy: false,
          ipv4DnsHijack: true,
          ipv6DnsHijack: false,
          routerProxy: false,
          dnsListen: "[::]:1053",
          mixinFileContent: false,
          geodataLoader: "memconservative",
          flowOffloading: false,
          flowOffloadingHw: false,
          lanWhitelistIps: ["192.168.10.100"],
          lanWhitelistMacs: []
        },
        dhcpHosts: [{ name: "Pulled-Phone", ip: "192.168.10.100", mac: "aa:bb:cc:dd:ee:10" }]
      }
    });

    expect(within(pullDialog).getByText("无损元数据")).toBeInTheDocument();
    expect(within(pullDialog).getByText(/已自动提取内联主载体 YAML/)).toBeInTheDocument();
    await user.click(within(pullDialog).getByRole("button", { name: "更新到当前 Nikki 工作台" }));

    // 确认拉取到的设备与主载体缓存已进入工作台
    expect(screen.getByText("192.168.10.100")).toBeInTheDocument();

    // 3) 前往「设备与白名单」打开在线设备选择器，同步并勾选新在线设备导入
    const nav = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(nav).getByRole("button", { name: /设备与白名单/ }));
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "从路由器同步在线设备" }));
    const devSheet = screen.getByRole("dialog", { name: "从路由器同步在线设备" });
    const devReq = posted.find((m) => m.type === "router-fetch-devices");
    expect(devReq).toBeDefined();

    await emit({
      type: "router-devices-result",
      requestId: String(devReq?.requestId || ""),
      ok: true,
      devices: [
        {
          name: "Pulled-Phone",
          ip: "192.168.10.100",
          mac: "aa:bb:cc:dd:ee:10",
          online: true,
          neighState: "REACHABLE",
          isStaticDhcp: true,
          inNikkiWhitelist: true
        },
        {
          name: "Desktop-PC",
          ip: "192.168.10.108",
          mac: "aa:bb:cc:dd:ee:18",
          online: true,
          neighState: "REACHABLE",
          isStaticDhcp: false,
          inNikkiWhitelist: false
        }
      ]
    });

    expect(within(devSheet).getByText("工作台已归属：我")).toBeInTheDocument();
    await user.click(within(devSheet).getByRole("button", { name: /Desktop-PC/ }));
    await user.click(within(devSheet).getByRole("button", { name: /导入已选 \(1\)/ }));
    expect(within(nav).getByRole("button", { name: /设备与白名单/ })).toHaveTextContent("2");

    // 4) 前往「生成与部署」打开一键推送弹窗：先验证远端预检失败拦截，再验证完整成功回验与一键回滚
    await user.click(within(nav).getByRole("button", { name: /生成与部署/ }));
    await user.click(screen.getByRole("button", { name: "一键推送并应用到路由器" }));
    const pushDialog = screen.getByRole("dialog", { name: "一键推送并安全应用到路由器" });

    // 4a) 模拟远端 mihomo -t 预检失败中止
    posted.length = 0;
    await user.click(within(pushDialog).getByRole("button", { name: "开始安全推送" }));
    const pushReq1 = posted.find((m) => m.type === "router-push-deploy");
    expect(pushReq1).toBeDefined();
    expect(String((pushReq1?.payload as Record<string, unknown>)?.yamlContent || "")).toContain(
      "edge1.pulled.example.net"
    );

    await emit({
      type: "router-push-progress",
      requestId: String(pushReq1?.requestId || ""),
      stage: "backup",
      status: "done",
      message: "已备份到 /tmp/mihomo-forge-backup/20261201-161500-fail"
    });
    await emit({
      type: "router-push-progress",
      requestId: String(pushReq1?.requestId || ""),
      stage: "precheck",
      status: "error",
      message: "mihomo -t exited with code 1"
    });
    await emit({
      type: "router-push-result",
      requestId: String(pushReq1?.requestId || ""),
      ok: false,
      abortedAtPrecheck: true,
      backupId: "20261201-161500-fail",
      error: "configuration file test failed",
      log: "level=fatal msg=\"proxy group invalid\""
    });
    expect(
      within(pushDialog).getByText("远端 mihomo -t 预检未通过 — 线上配置未被修改")
    ).toBeInTheDocument();

    // 4b) 第二次推送走完 5 阶段并展示实机回验，再点击「回滚到推送前」
    posted.length = 0;
    await user.click(within(pushDialog).getByRole("button", { name: "开始安全推送" }));
    const pushReq2 = posted.find((m) => m.type === "router-push-deploy");
    expect(pushReq2).toBeDefined();

    for (const stg of ["backup", "upload", "precheck", "apply", "verify"] as const) {
      await emit({
        type: "router-push-progress",
        requestId: String(pushReq2?.requestId || ""),
        stage: stg,
        status: "done",
        message: `${stg} ok`
      });
    }
    await emit({
      type: "router-push-result",
      requestId: String(pushReq2?.requestId || ""),
      ok: true,
      backupId: "20261201-161600-ok01",
      verification: {
        nikkiStatus: "running",
        nftSummary: "ip saddr { 192.168.10.100, 192.168.10.108 } tproxy to :7892",
        overlayAvail: "48.1M",
        memAvailMb: 208,
        appLogTail: "[info] nikki started successfully"
      }
    });

    expect(within(pushDialog).getByText("推送并应用成功 · 实机回验报告")).toBeInTheDocument();
    expect(within(pushDialog).getByText(/tproxy to :7892/)).toBeInTheDocument();

    posted.length = 0;
    await user.click(within(pushDialog).getByRole("button", { name: "回滚到推送前" }));
    const rbReq = posted.find((m) => m.type === "router-rollback");
    expect(rbReq?.backupId).toBe("20261201-161600-ok01");

    await emit({
      type: "router-rollback-result",
      requestId: String(rbReq?.requestId || ""),
      ok: true,
      nikkiStatus: "running",
      log: "restored from /tmp/mihomo-forge-backup/20261201-161600-ok01"
    });
    expect(within(pushDialog).getByText(/回滚成功/)).toBeInTheDocument();
  }, 25000);

  it("纯离线网页模式下优雅降级提示需使用桌面版直连，但手动生成与下载 Nikki 产物完全正常", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 添加 1 个基础订阅
    await user.click(screen.getByRole("button", { name: "添加第一个机场" }));
    const drawer = screen.getByRole("dialog");
    const inputs = within(drawer).getAllByRole("textbox");
    await user.clear(inputs[0]);
    await user.type(inputs[0], "01_web");
    await user.clear(inputs[1]);
    await user.type(inputs[1], "离线机场");
    await user.type(inputs[2], "https://web.example.com/sub");
    await user.click(within(drawer).getByRole("button", { name: "完成" }));

    // 进入 Nikki 模式验证离线提示与侧栏离线胶囊
    const modeGroup = screen.getByRole("group", { name: "工作台模式" });
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    expect(screen.getByRole("button", { name: "离线模式 · 仅手动导出" })).toBeInTheDocument();
    expect(screen.getByText(/当前为离线网页版：直连路由器拉取/)).toBeInTheDocument();

    // 在「设备与白名单」手动添加设备后，在「生成与部署」验证推送弹窗给出离线降级提示且手动下载仍可用
    const nav = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(nav).getByRole("button", { name: /设备与白名单/ }));
    await user.click(screen.getByRole("button", { name: "添加设备" }));

    await user.click(screen.getByRole("button", { name: "生成 Nikki 产物" }));
    expect(screen.getByRole("button", { name: /下载 forge-nikki\.yaml/ })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "一键推送并应用到路由器" }));
    const pushDialog = screen.getByRole("dialog", { name: "一键推送并安全应用到路由器" });
    expect(within(pushDialog).getByText("离线网页版不支持一键 SSH 推送")).toBeInTheDocument();
    expect(within(pushDialog).getByRole("button", { name: "开始安全推送" })).toBeDisabled();
  }, 15000);

  it("支持编辑自定义与导入规则集、重命名自动同步 RULE-SET 引用，并一键更换镜像源（保留非 GitHub 链接）", async () => {
    const user = userEvent.setup();
    const { posted } = setupMockWebView();

    const importedYaml = [
      "  imp_media:",
      "    type: http",
      "    behavior: domain",
      "    format: yaml",
      '    url: "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Netflix/Netflix.yaml"',
      "    path: ./ruleset/imp_media.yaml",
      "    interval: 86400"
    ].join("\n");

    localStorage.setItem(
      "mihomo-forge:v1:draft",
      JSON.stringify({
        providers: [
          {
            id: "01_demo",
            name: "测试机场",
            url: "https://example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[测试] ",
            excludeFilter: ""
          }
        ],
        ruleSource: { base: "github", custom: "" },
        builtinRuleProviders: {
          private: true,
          reject: true,
          direct: true,
          proxy: true
        },
        customRuleProviders: [
          {
            name: "my_ai",
            behavior: "domain",
            format: "mrs",
            url: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/openai.mrs",
            interval: "86400"
          },
          {
            name: "third_party",
            behavior: "classical",
            format: "text",
            url: "https://rules.mycdn.example.com/custom.list",
            interval: "43200"
          }
        ],
        rules: {
          items: [
            { raw: "RULE-SET,my_ai,🚀 节点选择", source: "custom" },
            { raw: "RULE-SET,imp_media,🚀 节点选择", source: "imported" },
            { raw: "RULE-SET,third_party,DIRECT,no-resolve", source: "custom" },
            { raw: "MATCH,🚀 节点选择", source: "default" }
          ],
          ruleProviders: importedYaml
        }
      })
    );

    render(<App />);

    await user.click(screen.getByRole("button", { name: /分流规则/ }));
    expect(screen.getByText("6 直连 GitHub")).toBeInTheDocument();

    // 1) 打开「规则集」管理抽屉
    await user.click(screen.getByRole("button", { name: /规则集 \(\d+\)/ }));
    const rpDrawer = await screen.findByRole("dialog", { name: /规则集 \(rule-providers\) 管理/ });
    expect(within(rpDrawer).getByText("当前源：GitHub Raw 直连")).toBeInTheDocument();

    // 2) 编辑自定义规则集：重命名 my_ai -> ai_services 并更新 URL
    await user.click(within(rpDrawer).getByRole("button", { name: "编辑规则集 my_ai" }));
    const nameInput = within(rpDrawer).getByRole("textbox", { name: "编辑规则集名称" });
    const urlInput = within(rpDrawer).getByRole("textbox", { name: "编辑规则集链接" });
    await user.clear(nameInput);
    await user.type(nameInput, "ai_services");
    fireEvent.change(urlInput, {
      target: {
        value: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-!cn.mrs"
      }
    });
    await user.click(within(rpDrawer).getByRole("button", { name: "保存规则集 my_ai" }));
    expect(within(rpDrawer).getByText("ai_services")).toBeInTheDocument();
    expect(within(rpDrawer).queryByText("my_ai")).not.toBeInTheDocument();
    expect(
      within(rpDrawer).getByText(
        "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-!cn.mrs"
      )
    ).toBeInTheDocument();

    // 3) 编辑导入规则集 imp_media 的 URL
    expect(
      within(rpDrawer).getByText(
        "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Netflix/Netflix.yaml"
      )
    ).toBeInTheDocument();
    await user.click(within(rpDrawer).getByRole("button", { name: "编辑导入规则集 imp_media" }));
    const impUrlInput = within(rpDrawer).getByRole("textbox", { name: "编辑导入规则集链接" });
    fireEvent.change(impUrlInput, {
      target: {
        value: "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Disney/Disney.yaml"
      }
    });
    await user.click(within(rpDrawer).getByRole("button", { name: "保存导入规则集 imp_media" }));
    expect(
      within(rpDrawer).getByText(
        "https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Disney/Disney.yaml"
      )
    ).toBeInTheDocument();

    // 4) 一键更换镜像源到 Fastly jsDelivr（同时同步内置 4 个 + 改写自定义/导入，非 GitHub 保持不变）
    expect(within(rpDrawer).getByText(/跳过 1 个非 GitHub 链接/)).toBeInTheDocument();
    await user.click(within(rpDrawer).getByRole("button", { name: "一键更换镜像源" }));

    expect(within(rpDrawer).getByText("当前源：Fastly jsDelivr")).toBeInTheDocument();
    expect(
      within(rpDrawer).getByText(
        "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/category-ai-!cn.mrs"
      )
    ).toBeInTheDocument();
    expect(
      within(rpDrawer).getByText(
        "https://fastly.jsdelivr.net/gh/blackmatrix7/ios_rule_script@master/rule/Clash/Disney/Disney.yaml"
      )
    ).toBeInTheDocument();
    expect(
      within(rpDrawer).getByText("https://rules.mycdn.example.com/custom.list")
    ).toBeInTheDocument();

    // 5) 关闭抽屉：确认 RULE-SET 已自动由 my_ai 更新为 ai_services，且 KPI 更新为 Fastly CDN
    await user.click(within(rpDrawer).getByRole("button", { name: "完成" }));
    expect(screen.getByText("ai_services").closest("[data-rule-index]")).toHaveTextContent(
      "🚀 节点选择"
    );
    expect(screen.queryByText("my_ai")).not.toBeInTheDocument();
    expect(screen.getByText("Fastly CDN")).toBeInTheDocument();
    expect(screen.getByText("全速加速")).toBeInTheDocument();

    // 6) 生成完整配置并验证所有改写后的镜像 URL 与保留的非 GitHub URL
    await user.click(screen.getByRole("button", { name: "生成配置" }));
    expect(await screen.findByRole("button", { name: /下载 forge-config\.yaml/ })).toBeEnabled();
    expect(screen.queryByText(/项配置错误/)).not.toBeInTheDocument();

    posted.length = 0;
    await user.click(screen.getByRole("button", { name: /覆盖写入 forge-config\.yaml/ }));
    const expMsg = posted.find((m) => m.type === "export-overwrite");
    expect(expMsg).toBeDefined();
    const yamlOut = String(expMsg?.content || "");
    expect(yamlOut).toContain(
      "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs"
    );
    expect(yamlOut).toContain(
      "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/category-ai-!cn.mrs"
    );
    expect(yamlOut).toContain(
      "https://fastly.jsdelivr.net/gh/blackmatrix7/ios_rule_script@master/rule/Clash/Disney/Disney.yaml"
    );
    expect(yamlOut).toContain("https://rules.mycdn.example.com/custom.list");
    expect(yamlOut).toContain("RULE-SET,ai_services,🚀 节点选择");
  }, 15000);

  it("节点探索解码 YAML \\UXXXXXXXX 与旧缓存 U0001F... 国旗转义，并在卡片网格渲染内联 SVG 彩旗", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    localStorage.setItem(
      "mihomo-forge:v1:draft",
      JSON.stringify({
        providers: [
          {
            id: "01_live",
            name: "实时机场",
            url: "https://live.example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[L1] ",
            excludeFilter: ""
          },
          {
            id: "02_cached",
            name: "缓存机场",
            url: "https://cached.example.com/sub",
            ua: "",
            interval: "3600",
            prefix: "[C2] ",
            excludeFilter: ""
          }
        ]
      })
    );

    render(<App />);

    // 1) 注入含旧缓存损坏转义（U0001F1F2U0001F1F4）的 nodeCacheJson
    await emit({
      type: "workspace-loaded",
      workspaceJson: "",
      nodeCacheJson: JSON.stringify({
        v: 1,
        subs: {
          "02_cached": {
            ok: true,
            fetchedAt: "2026-12-01T00:00:00Z",
            httpStatus: 200,
            elapsedMs: 18,
            nodeCount: 1,
            nodes: [{ name: "U0001F1F2U0001F1F4 澳门旧缓存 01", type: "vless" }],
            hosts: {},
            hostsCount: 0,
            hasLoopbackProxyDns: false,
            hasCustomHosts: false,
            protocolCounts: { vless: 1 },
            userinfo: null,
            error: ""
          }
        }
      }),
      dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
    });

    // 2) 拉取包含双引号 YAML \UXXXXXXXX 区域指示符转义的实时订阅
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "一键拉取全部" }));
    const liveReq = posted.find((m) => m.type === "sub-fetch" && m.providerId === "01_live");
    expect(liveReq).toBeDefined();

    const escapedYaml = [
      "proxies:",
      '  - { name: "\\U0001F1ED\\U0001F1F0 香港 01", type: ss, server: hk.example.com, port: 443, cipher: aes-128-gcm, password: a }',
      '  - { name: "\\U0001F1F8\\U0001F1EC 新加坡 01", type: trojan, server: sg.example.com, port: 443, password: b }'
    ].join("\n");

    await emit({
      type: "sub-fetch-result",
      requestId: String(liveReq?.requestId || "1"),
      providerId: "01_live",
      ok: true,
      httpStatus: 200,
      elapsedMs: 30,
      content: escapedYaml
    });

    // 3) 切到「节点探索」验证解码后的完整节点名、无 U0001F 乱码且渲染了 HK/SG/MO 内联 SVG 国旗
    await user.click(screen.getByRole("button", { name: /节点探索/ }));
    expect(await screen.findByText("[L1] 🇭🇰 香港 01")).toBeInTheDocument();
    expect(screen.getByText("[L1] 🇸🇬 新加坡 01")).toBeInTheDocument();
    expect(screen.getByText("[C2] 🇲🇴 澳门旧缓存 01")).toBeInTheDocument();
    expect(screen.queryByText(/U0001F/)).not.toBeInTheDocument();

    for (const code of ["HK", "SG", "MO"]) {
      const flagEl = document.querySelector(`span[title="${code}"] svg`);
      expect(flagEl).not.toBeNull();
    }
  }, 15000);

  it("独立 Nikki 配置（nikki-workspace.json）隔离保护：拉取内联路由器配置绝不覆盖客户端真实主订阅 URL，并支持按引用切换主用户客户端方案", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    render(<App />);

    const homeDraft = {
      v: 1,
      savedAt: "2026-12-03T00:00:00Z",
      carrierProvider: "01_carrier",
      providers: [
        {
          id: "01_carrier",
          name: "家里主机场",
          url: "https://real-home.example.com/sub",
          ua: "clash-verge/v2.0.0",
          interval: "3600",
          prefix: "[Home] ",
          excludeFilter: ""
        }
      ],
      customNodes: [],
      ruleItems: []
    };
    const workDraft = {
      v: 1,
      savedAt: "2026-12-03T00:00:00Z",
      carrierProvider: "01_work",
      providers: [
        {
          id: "01_work",
          name: "办公主机场",
          url: "https://real-work.example.com/sub",
          ua: "clash-verge/v2.0.0",
          interval: "3600",
          prefix: "[Work] ",
          excludeFilter: ""
        }
      ],
      customNodes: [],
      ruleItems: []
    };

    await emit({
      type: "workspace-loaded",
      workspaceJson: JSON.stringify({
        v: 1,
        updatedAt: "2026-12-03T00:00:00Z",
        profileStore: {
          v: 1,
          activeId: "prof_home",
          items: [
            { id: "prof_home", name: "主力回家方案", data: homeDraft, updatedAt: "2026-12-03T00:00:00Z" },
            { id: "prof_work", name: "办公备用方案", data: workDraft, updatedAt: "2026-12-03T00:00:00Z" }
          ]
        },
        draft: homeDraft
      }),
      nikkiWorkspaceJson: "",
      nodeCacheJson: "",
      dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
    });
    await emit({
      type: "router-config-loaded",
      config: {
        host: "192.168.10.1",
        port: 22,
        username: "root",
        authMode: "password",
        keyPath: "",
        rememberSecret: true,
        hasSavedSecret: true,
        trustedFingerprint: "SHA256:TestIsolationFP"
      }
    });

    // 初始迁移应独立保存到 nikki-workspace-save
    expect(posted.some((m) => m.type === "nikki-workspace-save")).toBe(true);

    // 确认客户端模式下真实主订阅 URL 为 https://real-home.example.com/sub
    expect(screen.getByText(/https:\/\/real-home\.example\.com\/sub/)).toBeInTheDocument();

    const syntheticInlineRouterYaml = [
      "# mihomo-forge-nikki-meta: " +
        JSON.stringify({
          v: 1,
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
              groupPreset: "owner-full",
              rulePreset: "owner-full",
              includeDirectToggle: true
            }
          ]
        }),
      "ipv6: false",
      "proxies:",
      "  - { name: '[Home] 🇭🇰 香港 01', type: ss, server: hk.inline.example.com, port: 443, cipher: aes-128-gcm, password: sec }",
      "proxy-providers:",
      "  02_addon:",
      "    type: http",
      '    url: "https://addon-router.example.com/sub"',
      "    interval: 3600",
      "    path: ./providers/02_addon.yaml",
      "proxy-groups:",
      "  - name: 🚀 节点选择",
      "    type: select",
      "    include-all-proxies: true",
      "    use:",
      "      - 02_addon",
      "    proxies:",
      "      - DIRECT",
      "rules:",
      "  - SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me",
      "  - MATCH,DIRECT",
      "sub-rules:",
      "  user_me:",
      "    - MATCH,🚀 节点选择"
    ].join("\n");

    const pullAndEmit = async () => {
      await user.click(screen.getByRole("button", { name: "从路由器拉取当前配置" }));
      const dlg = screen.getByRole("dialog", { name: "从路由器拉取当前 Nikki 配置" });
      posted.length = 0;
      await user.click(within(dlg).getByRole("button", { name: "拉取路由器当前配置" }));
      const req = posted.find((m) => m.type === "router-pull-config");
      expect(req).toBeDefined();
      await emit({
        type: "router-pull-result",
        requestId: String(req?.requestId || ""),
        ok: true,
        data: {
          profileFileName: "forge-nikki.yaml",
          profileSource: "file",
          profileYaml: syntheticInlineRouterYaml,
          mixinYaml: "",
          uciState: {
            enabled: true,
            profile: "file:forge-nikki.yaml",
            tcpMode: "tproxy",
            udpMode: "tproxy",
            ipv4Proxy: true,
            ipv6Proxy: false,
            ipv4DnsHijack: true,
            ipv6DnsHijack: false,
            routerProxy: false,
            dnsListen: "[::]:1053",
            mixinFileContent: false,
            geodataLoader: "memconservative",
            flowOffloading: false,
            flowOffloadingHw: false,
            lanWhitelistIps: ["192.168.10.100"],
            lanWhitelistMacs: []
          },
          dhcpHosts: [{ name: "Owner-Phone", ip: "192.168.10.100", mac: "aa:bb:cc:dd:ee:99" }]
        }
      });
      return dlg;
    };

    // 1) 切到 Nikki 模式，默认（syncOwnerProject = false）应用路由器内联配置
    const modeGroup = screen.getByRole("group", { name: "工作台模式" });
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));

    const pullDlg1 = await pullAndEmit();
    expect(within(pullDlg1).getByRole("switch", { name: "主用户改用路由器拉取快照" })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    posted.length = 0;
    await user.click(within(pullDlg1).getByRole("button", { name: "更新到当前 Nikki 工作台" }));

    // 应仅触发 nikki-workspace-save，绝不触发 workspace-save，也绝不污染客户端方案
    expect(posted.some((m) => m.type === "nikki-workspace-save")).toBe(true);
    expect(posted.some((m) => m.type === "workspace-save")).toBe(false);
    expect(screen.getByText("192.168.10.100")).toBeInTheDocument();

    // 切回客户端模式验证主订阅 URL 100% 完好
    await user.click(within(modeGroup).getByRole("button", { name: "客户端" }));
    expect(screen.getByText(/https:\/\/real-home\.example\.com\/sub/)).toBeInTheDocument();
    expect(screen.queryByText(/carrier\.local\.invalid/)).not.toBeInTheDocument();

    // 2) 回到 Nikki 模式，显式开启「主用户改用路由器拉取快照」再应用
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    const pullDlg2 = await pullAndEmit();
    await user.click(within(pullDlg2).getByRole("switch", { name: "主用户改用路由器拉取快照" }));
    posted.length = 0;
    await user.click(within(pullDlg2).getByRole("button", { name: "更新到当前 Nikki 工作台" }));

    expect(screen.getByText("独立路由器拉取快照（不修改客户端）")).toBeInTheDocument();
    expect(posted.some((m) => m.type === "workspace-save")).toBe(false);
    const savedNikkiMsg = [...posted].reverse().find((m) => m.type === "nikki-workspace-save");
    expect(savedNikkiMsg).toBeDefined();
    const savedNikkiObj = JSON.parse(String(savedNikkiMsg?.json || "{}"));
    expect(savedNikkiObj.ownerSourceMode).toBe("pulled-snapshot");
    // 拉取快照也自动保留了参考方案的真实 URL，不落盘占位地址
    expect(String(savedNikkiMsg?.json || "")).toContain("https://real-home.example.com/sub");
    expect(String(savedNikkiMsg?.json || "")).not.toContain("carrier.local.invalid");

    // 切回客户端模式确认依然没有被写入 addon 或占位 URL
    await user.click(within(modeGroup).getByRole("button", { name: "客户端" }));
    expect(screen.getByText(/https:\/\/real-home\.example\.com\/sub/)).toBeInTheDocument();
    expect(screen.queryByText(/addon-router\.example\.com/)).not.toBeInTheDocument();

    // 3) 切回 Nikki 模式，退出快照并把主用户引用切换为第二套客户端方案「办公备用方案」
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    await user.click(screen.getByRole("button", { name: "切回引用「主力回家方案」" }));
    await user.click(screen.getByRole("combobox", { name: "主用户引用的客户端方案" }));
    await user.click(screen.getByRole("option", { name: "办公备用方案" }));

    expect(screen.getByText("独立 Nikki · 引用 办公备用方案")).toBeInTheDocument();

    // 清除拉取的内联主载体文件缓存，验证生成产物读取的是「办公备用方案」的远程订阅 URL
    const nav = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(nav).getByRole("button", { name: /路由与网络/ }));
    await user.click(screen.getByRole("button", { name: "清除缓存" }));

    await user.click(screen.getByRole("button", { name: "生成 Nikki 产物" }));
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "运行校验" }));
    const verifyMsg = posted.find((m) => m.type === "mihomo-test");
    expect(verifyMsg).toBeDefined();
    const compiledNikkiYaml = String(verifyMsg?.yaml || "");
    expect(compiledNikkiYaml).toContain("https://real-work.example.com/sub");
    expect(compiledNikkiYaml).not.toContain("https://real-home.example.com/sub");
    expect(compiledNikkiYaml).toContain("SUB-RULE,(SRC-IP-CIDR,192.168.10.100/32),user_me");

    // 4) 切回客户端模式确认客户端当前仍是「主力回家方案」，未因 Nikki 引用切换而改变
    await user.click(within(modeGroup).getByRole("button", { name: "客户端" }));
    expect(screen.getByText(/https:\/\/real-home\.example\.com\/sub/)).toBeInTheDocument();

    // 再切回 Nikki，验证独立配置仍保持引用「办公备用方案」与已拉取的设备
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    expect(screen.getByText("独立 Nikki · 引用 办公备用方案")).toBeInTheDocument();
    await user.click(within(nav).getByRole("button", { name: /成员与方案/ }));
    expect(screen.getByText("192.168.10.100")).toBeInTheDocument();

    // 确认 localStorage 客户端草稿不包含 nikki，独立 key 包含 ownerProfileId: prof_work
    const clientDraftRaw = localStorage.getItem("mihomo-forge:v1:draft") || "{}";
    expect(JSON.parse(clientDraftRaw)).not.toHaveProperty("nikki");
    const nikkiWsRaw = localStorage.getItem("mihomo-forge:nikki-workspace:v1") || "{}";
    expect(JSON.parse(nikkiWsRaw).ownerProfileId).toBe("prof_work");
  }, 25000);

  it("工程文件双类型导出（客户端 vs Nikki 完整单文件自动合并当前客户端）与 Nikki 全成员分组用户名前缀", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();

    const downloads: Array<{ fileName: string; text: string }> = [];
    const blobMap = new Map<string, Blob>();
    let seq = 0;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      const id = `blob:test-${++seq}`;
      if (blob instanceof Blob) blobMap.set(id, blob);
      return id;
    });
    URL.revokeObjectURL = vi.fn();
    const origClick = HTMLAnchorElement.prototype.click;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      const blob = blobMap.get(this.href);
      if (blob && this.download) {
        downloads.push({ fileName: this.download, text: "" });
        const idx = downloads.length - 1;
        void blob.text().then((t) => {
          downloads[idx].text = t;
        });
      }
    });

    try {
      render(<App />);

      const clientDraft = {
        v: 1,
        savedAt: "2026-12-03T00:00:00Z",
        carrierProvider: "01_main",
        providers: [
          {
            id: "01_main",
            name: "主机场",
            url: "https://client-export.example.com/sub",
            ua: "clash-verge/v2.0.0",
            interval: "3600",
            prefix: "[Main] ",
            excludeFilter: ""
          },
          {
            id: "02_rm_c",
            name: "室友C机场",
            url: "https://rmc-export.example.com/sub",
            ua: "clash-verge/v2.0.0",
            interval: "3600",
            prefix: "[RmC] ",
            excludeFilter: ""
          }
        ],
        customNodes: [],
        ruleItems: []
      };

      await emit({
        type: "workspace-loaded",
        workspaceJson: JSON.stringify({
          v: 1,
          updatedAt: "2026-12-03T00:00:00Z",
          profileStore: {
            v: 1,
            activeId: "prof_main",
            items: [{ id: "prof_main", name: "主力方案", data: clientDraft, updatedAt: "2026-12-03T00:00:00Z" }]
          },
          draft: clientDraft
        }),
        nikkiWorkspaceJson: JSON.stringify({
          v: 1,
          updatedAt: "2026-12-03T00:00:00Z",
          ownerProfileId: "prof_main",
          ownerSourceMode: "profile-ref",
          ownerPulledSnapshot: null,
          nikki: {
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
                devices: [{ name: "My-Phone", ip: "192.168.10.150", mac: "", staticDhcp: false }],
                providers: ["01_main"],
                groupPreset: "owner-full",
                rulePreset: "owner-full",
                includeDirectToggle: true
              },
              {
                id: "rm_c",
                name: "室友C",
                role: "member",
                enabled: true,
                devices: [{ name: "RmC-Phone", ip: "192.168.10.215", mac: "", staticDhcp: false }],
                providers: ["02_rm_c"],
                groupPreset: "simple",
                rulePreset: "cn-direct",
                includeDirectToggle: true
              }
            ]
          }
        }),
        nodeCacheJson: "",
        dataDir: "C:\\Users\\Test\\AppData\\Local\\MihomoForge"
      });

      // 1) 在「方案 / 导入导出」弹窗验证双类型导出：先导客户端工程，再切 Nikki 完整工程
      await user.click(screen.getByRole("button", { name: /方案 \/ 导入导出/ }));
      const dlg = screen.getByRole("dialog", { name: "工程方案与 JSON 备份" });
      const typeGroup = within(dlg).getByRole("group", { name: "工程导出类型" });
      expect(within(typeGroup).getByRole("button", { name: "客户端工程" })).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      await user.click(within(dlg).getByRole("button", { name: "导出客户端 JSON" }));
      await user.click(within(typeGroup).getByRole("button", { name: "Nikki 完整工程" }));
      await user.click(within(dlg).getByRole("button", { name: "导出 Nikki 完整工程" }));

      // 等待 Blob.text() 微任务落完
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(downloads).toHaveLength(2);
      expect(downloads[0].fileName).toBe("mihomo-forge-client.json");
      const clientObj = JSON.parse(downloads[0].text);
      expect(clientObj.providers[0].url).toBe("https://client-export.example.com/sub");
      expect(clientObj).not.toHaveProperty("nikki");

      expect(downloads[1].fileName).toBe("mihomo-forge-nikki.json");
      const nikkiBundleObj = JSON.parse(downloads[1].text);
      expect(nikkiBundleObj.providers[0].url).toBe("https://client-export.example.com/sub");
      expect(nikkiBundleObj.nikki?.enabled).toBe(true);
      expect(nikkiBundleObj.nikki?.members).toHaveLength(2);
      expect(nikkiBundleObj.nikki?.members[0].devices[0].ip).toBe("192.168.10.150");
      expect(validateProject(nikkiBundleObj).errors).toEqual([]);

      // 2) 恢复出厂默认后再通过「导入工程 JSON」导入刚才导出的 Nikki 完整单文件，验证客户端与 Nikki 同步恢复
      await user.click(within(dlg).getByRole("button", { name: "恢复出厂默认" }));
      await user.click(within(dlg).getByRole("button", { name: "确认恢复出厂默认" }));

      const fileInput = within(dlg).getByLabelText("选择工程 JSON 文件") as HTMLInputElement;
      const bundleFile = new File([downloads[1].text], "mihomo-forge-nikki.json", {
        type: "application/json"
      });
      Object.defineProperty(bundleFile, "text", { value: async () => downloads[1].text });
      fireEvent.change(fileInput, { target: { files: [bundleFile] } });

      expect(await screen.findByText(/https:\/\/client-export\.example\.com\/sub/)).toBeInTheDocument();

      // 3) 切入 Nikki 模式生成产物并检验：主用户与室友成员分组均自动带 [用户名] 前缀
      const modeGroup = screen.getByRole("group", { name: "工作台模式" });
      await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
      await user.click(screen.getByRole("button", { name: "生成 Nikki 产物" }));
      posted.length = 0;
      await user.click(screen.getByRole("button", { name: "运行校验" }));
      const verifyMsg = posted.find((m) => m.type === "mihomo-test");
      expect(verifyMsg).toBeDefined();
      const nikkiYaml = String(verifyMsg?.yaml || "");
      expect(nikkiYaml).toContain('name: "[我] 🚀 节点选择"');
      expect(nikkiYaml).toContain('name: "[我] 🇭🇰 香港"');
      expect(nikkiYaml).toContain('name: "[室友C] 🚀 节点选择"');
      expect(nikkiYaml).toContain('MATCH,[我] 🚀 节点选择');
      expect(nikkiYaml).toContain('MATCH,[室友C] 🚀 节点选择');
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      HTMLAnchorElement.prototype.click = origClick;
    }
  }, 20000);

  it("回归：RE2 正则中文字符集不输出 \\u4e00-\\u9fff，appendBranch 正确包裹复合正则", () => {
    const built = buildRegexPattern({
      mode: "mixed",
      keywords: "",
      blocks: [
        {
          type: "charset",
          charset: {
            lower: false,
            upper: false,
            digit: false,
            cjk: true,
            space: false,
            hyphen: false,
            underscore: false,
            any: false,
            custom: ""
          },
          quant: "plus"
        }
      ],
      caseInsensitive: false,
      pos: "contains",
      anchorStart: false,
      anchorEnd: false,
      append: false,
      base: ""
    });
    expect(built.error).toBe("");
    expect(built.re2).toEqual([]);
    expect(built.pattern).toBe("[一-龥]+");
    expect(built.pattern).not.toContain("\\u4e00");

    const compiled = regexToJs(built.pattern);
    expect(compiled.error).toBe("");
    expect(compiled.re?.test("香港专线")).toBe(true);
    expect(compiled.re?.test("HK-01")).toBe(false);

    expect(detectRe2Unsupported("[\\u4e00-\\u9fff]+").length).toBeGreaterThan(0);

    // 复合正则 (?:A).*(?:B) 追加分支不得破坏尾部分组
    const appendedBuilt = buildRegexPattern({
      mode: "keyword",
      keywords: "SG",
      blocks: [],
      caseInsensitive: false,
      pos: "contains",
      anchorStart: false,
      anchorEnd: false,
      append: true,
      base: "(?:HK|香港).*(?:专线|IPLC)"
    });
    expect(appendedBuilt.error).toBe("");
    expect(appendedBuilt.pattern).toBe("(?:(?:HK|香港).*(?:专线|IPLC)|SG)");
    const appendedRe = regexToJs(appendedBuilt.pattern).re!;
    expect(appendedRe.test("香港 01 IPLC")).toBe(true);
    expect(appendedRe.test("SG-01")).toBe(true);
    expect(appendedRe.test("香港 01 SG")).toBe(true);
    expect(appendedRe.test("日本 01 普通")).toBe(false);
  });

  it("回归：新规则类型 NETWORK 与 AND/OR/NOT 校验、嵌套 RULE-SET 提取/改名与递归测试器", () => {
    expect(validateRuleSyntaxDetail(parseRuleLine("NETWORK,tcp,DIRECT"))).toBe("");
    expect(validateRuleSyntaxDetail(parseRuleLine("NETWORK,icmp,DIRECT"))).not.toBe("");
    expect(validateRuleSyntaxDetail(parseRuleLine("DOMAIN,example.com,DIRECT,no-resolve"))).not.toBe("");
    expect(validateRuleSyntaxDetail(parseRuleLine("AND,((DOMAIN,a.com),DIRECT"))).not.toBe("");
    expect(
      validateRuleSyntaxDetail(
        parseRuleLine("AND,((DOMAIN-SUFFIX,openai.com),(NOT,((DOMAIN,status.openai.com)))),🤖 AI 服务")
      )
    ).toBe("");

    const logicRule =
      "AND,((RULE-SET,ai_set),(NOT,((RULE-SET,cn_set)))),🤖 AI 服务";
    expect(extractNestedRuleSetNames(logicRule)).toEqual(["ai_set", "cn_set"]);
    expect(renameRuleSetInRaw(logicRule, "ai_set", "ai_v2")).toEqual({
      raw: "AND,((RULE-SET,ai_v2),(NOT,((RULE-SET,cn_set)))),🤖 AI 服务",
      changed: true
    });

    const analyzed = analyzeRuleItems(
      [
        {
          uid: "r1",
          raw: "AND,((DOMAIN-SUFFIX,openai.com),(NOT,((DOMAIN,status.openai.com)))),🤖 AI 服务",
          disabled: false,
          source: "custom"
        },
        {
          uid: "r2",
          raw: "AND,((NETWORK,udp),(DOMAIN-SUFFIX,youtube.com)),DIRECT",
          disabled: false,
          source: "custom"
        },
        {
          uid: "r3",
          raw: "MATCH,🚀 节点选择",
          disabled: false,
          source: "default"
        }
      ],
      ["🤖 AI 服务", "DIRECT", "🚀 节点选择"],
      []
    );
    const hitOpenAi = testRulesMatch("api.openai.com", analyzed);
    expect(hitOpenAi.row?.target).toBe("🤖 AI 服务");

    const hitStatus = testRulesMatch("status.openai.com", analyzed);
    expect(hitStatus.row?.target).toBe("🚀 节点选择");

    const hitYt = testRulesMatch("www.youtube.com", analyzed);
    expect(hitYt.row?.target).toBe("🚀 节点选择");
    expect(hitYt.reason).toContain("无法本地判定");
  });

  it("回归：Nikki 生成切回标准导出不空白、标准模式跳过 Nikki 回环 DNS 校验且内核校验不回落 full", async () => {
    const user = userEvent.setup();
    const { posted, emit } = setupMockWebView();
    render(<App />);

    const clientDraft = {
      providers: [
        { id: "01_main", name: "主力机场", url: "https://sub.example.com/a", prefix: "[Main] " }
      ],
      fullDnsCn: "127.0.0.1:5353"
    };
    await emit({
      type: "workspace-loaded",
      workspaceJson: JSON.stringify({
        v: 1,
        updatedAt: "2026-12-03T00:00:00Z",
        profileStore: {
          v: 1,
          activeId: "p1",
          items: [{ id: "p1", name: "主力", data: clientDraft, updatedAt: "2026-12-03T00:00:00Z" }]
        },
        draft: clientDraft
      }),
      nikkiWorkspaceJson: JSON.stringify({
        v: 1,
        updatedAt: "2026-12-03T00:00:00Z",
        ownerProfileId: "p1",
        ownerSourceMode: "profile-ref",
        ownerPulledSnapshot: null,
        nikki: {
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
              devices: [{ name: "PC", ip: "192.168.10.100", mac: "", staticDhcp: false }],
              providers: ["01_main"],
              groupPreset: "owner-full",
              rulePreset: "owner-full",
              includeDirectToggle: true
            }
          ]
        }
      }),
      nodeCacheJson: "",
      dataDir: ""
    });

    const modeGroup = screen.getByRole("group", { name: "工作台模式" });
    // 1) 在 Nikki 模式生成 Nikki 产物（full 为空）
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    await user.click(screen.getByRole("button", { name: "生成 Nikki 产物" }));

    // 2) 切回标准模式并进入「生成与部署」，不应显示空白 0 B 编辑器，应出现「立即生成配置」按钮
    await user.click(within(modeGroup).getByRole("button", { name: "客户端" }));
    const nav = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(nav).getByRole("button", { name: /生成与部署/ }));
    const genBtn = screen.getByRole("button", { name: "立即生成配置" });
    expect(genBtn).toBeInTheDocument();

    // 3) 在标准模式下点击生成，即使 Nikki 启用且客户端含回环 DNS 127.0.0.1:5353 也不应被 Nikki 校验阻断或崩溃
    await user.click(genBtn);
    expect(screen.queryByRole("button", { name: "立即生成配置" })).not.toBeInTheDocument();

    // 4) 切回 Nikki 导出页：此时 generated.nikki 不存在，点击「运行校验」绝不能误用 generated.full 发送 mihomo-test
    await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
    const nikkiNav = screen.getByRole("navigation", { name: "主导航" });
    await user.click(within(nikkiNav).getByRole("button", { name: /生成与部署/ }));
    posted.length = 0;
    await user.click(screen.getByRole("button", { name: "运行校验" }));
    expect(posted.filter((m) => m.type === "mihomo-test")).toHaveLength(0);
    expect(screen.getByText(/请先生成配置后再进行内核校验/)).toBeInTheDocument();
  }, 20000);

  it("回归：ShareLinkImportDialog 关闭或取消后重置覆盖开关，防止误清现有自建节点", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 先导入 1 个节点 SelfA
    await user.click(screen.getByRole("button", { name: /批量导入分享链接/ }));
    let dlg = screen.getByRole("dialog");
    await user.type(
      within(dlg).getByRole("textbox"),
      "ss://YWVzLTEyOC1nY206cGFzcw@1.1.1.1:443#SelfA"
    );
    await user.click(within(dlg).getByRole("button", { name: /导入 1 个节点/ }));
    expect(screen.getByText("SelfA")).toBeInTheDocument();

    // 再次打开并勾选「覆盖现有自建节点」，随后点击「取消」
    await user.click(screen.getByRole("button", { name: /批量导入分享链接/ }));
    dlg = screen.getByRole("dialog");
    const replaceSwitch = within(dlg).getByRole("switch");
    await user.click(replaceSwitch);
    expect(replaceSwitch).toHaveAttribute("aria-checked", "true");
    await user.click(within(dlg).getByRole("button", { name: "取消" }));

    // 重新打开应自动重置为未勾选，再导入 SelfB 后 SelfA 必须仍在
    await user.click(screen.getByRole("button", { name: /批量导入分享链接/ }));
    dlg = screen.getByRole("dialog");
    expect(within(dlg).getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await user.type(
      within(dlg).getByRole("textbox"),
      "ss://YWVzLTEyOC1nY206cGFzcw@2.2.2.2:443#SelfB"
    );
    await user.click(within(dlg).getByRole("button", { name: /导入 1 个节点/ }));
    expect(screen.getByText("SelfA")).toBeInTheDocument();
    expect(screen.getByText("SelfB")).toBeInTheDocument();
  }, 15000);

  it("回归：workspace-error 阻止空工作区覆写、路由器空加载保留本地 nikkiWorkspace，且并发 sub-fetch-result 不互覆盖", async () => {
    // 1) 路由器端空 workspace-loaded 与桌面端读盘出错均应保留本地 nikkiWorkspace
    expect(
      shouldPreserveLocalNikkiWorkspace({
        isRouterEdition: true,
        rawWs: "",
        rawNikkiWs: "",
        workspaceLoadBlocked: false
      })
    ).toBe(true);
    expect(
      shouldPreserveLocalNikkiWorkspace({
        isRouterEdition: false,
        rawWs: "",
        rawNikkiWs: "",
        workspaceLoadBlocked: true
      })
    ).toBe(true);
    expect(
      shouldPreserveLocalNikkiWorkspace({
        isRouterEdition: false,
        rawWs: "",
        rawNikkiWs: "",
        workspaceLoadBlocked: false
      })
    ).toBe(false);

    // 2) 桌面端收到 workspace-error(error) 后，即使随后收到空 workspace-loaded 也绝不发 workspace-save 覆写磁盘
    const { posted, emit, emitMany } = setupMockWebView();
    render(<App />);
    posted.length = 0;

    await emit({
      type: "workspace-error",
      error: "EACCES: permission denied"
    });
    expect(screen.getByText(/读取本机工作区失败（已阻止覆写）/)).toBeInTheDocument();

    await emit({
      type: "workspace-loaded",
      workspaceJson: "",
      nikkiWorkspaceJson: "",
      nodeCacheJson: "",
      dataDir: ""
    });
    expect(
      posted.filter((m) => m.type === "workspace-save" || m.type === "nikki-workspace-save")
    ).toHaveLength(0);

    // 3) 同一 tick 同步连续到达两条 sub-fetch-result，两条结果均应完整落盘到 node-cache-save 不互相覆盖
    posted.length = 0;
    await emitMany([
      {
        type: "sub-fetch-result",
        providerId: "01_alpha",
        ok: true,
        httpStatus: 200,
        elapsedMs: 120,
        content:
          "proxies:\n  - { name: 'HK Alpha', type: ss, server: 1.1.1.1, port: 443, cipher: aes-128-gcm, password: p }"
      },
      {
        type: "sub-fetch-result",
        providerId: "02_beta",
        ok: true,
        httpStatus: 200,
        elapsedMs: 150,
        content:
          "proxies:\n  - { name: 'JP Beta', type: ss, server: 2.2.2.2, port: 443, cipher: aes-128-gcm, password: p }"
      }
    ]);
    const cacheSaves = posted.filter((m) => m.type === "node-cache-save");
    expect(cacheSaves.length).toBeGreaterThanOrEqual(2);
    const lastCache = JSON.parse(String(cacheSaves[cacheSaves.length - 1].json || "{}"));
    expect(lastCache.subs["01_alpha"]?.nodeCount).toBe(1);
    expect(lastCache.subs["02_beta"]?.nodeCount).toBe(1);
  }, 15000);

  it("回归：ProfileManagerDialog 导出 Nikki 保持主用户引用方案不串写，RouterConnectDialog SSH 端口支持清空与失焦限幅", async () => {
    const user = userEvent.setup();
    const { emit } = setupMockWebView();
    const downloads: Array<{ fileName: string; text: string }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      const idx = downloads.length;
      downloads.push({ fileName: "", text: "" });
      blob.text().then((t) => {
        downloads[idx].text = t;
      });
      return `blob:mock-${idx}`;
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      const idx = Number(String(this.href || "").replace("blob:mock-", ""));
      if (Number.isFinite(idx) && downloads[idx]) downloads[idx].fileName = this.download;
    });

    try {
      render(<App />);
      const draftA = {
        providers: [{ id: "01_owner", name: "主用户订阅", url: "https://owner-a.example.com/sub" }]
      };
      const draftB = {
        providers: [{ id: "01_active", name: "当前激活订阅", url: "https://active-b.example.com/sub" }]
      };
      await emit({
        type: "workspace-loaded",
        workspaceJson: JSON.stringify({
          v: 1,
          updatedAt: "2026-12-03T00:00:00Z",
          profileStore: {
            v: 1,
            activeId: "prof_b",
            items: [
              { id: "prof_a", name: "方案A", data: draftA, updatedAt: "2026-12-03T00:00:00Z" },
              { id: "prof_b", name: "方案B", data: draftB, updatedAt: "2026-12-03T00:00:00Z" }
            ]
          },
          draft: draftB
        }),
        nikkiWorkspaceJson: JSON.stringify({
          v: 1,
          updatedAt: "2026-12-03T00:00:00Z",
          ownerProfileId: "prof_a",
          ownerSourceMode: "profile-ref",
          ownerPulledSnapshot: null,
          nikki: {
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
                devices: [{ name: "Phone", ip: "192.168.10.100", mac: "", staticDhcp: false }],
                providers: ["01_owner"],
                groupPreset: "owner-full",
                rulePreset: "owner-full",
                includeDirectToggle: true
              }
            ]
          }
        }),
        nodeCacheJson: "",
        dataDir: ""
      });

      await user.click(screen.getByRole("button", { name: /方案 \/ 导入导出/ }));
      const dlg = screen.getByRole("dialog", { name: "工程方案与 JSON 备份" });
      const typeGroup = within(dlg).getByRole("group", { name: "工程导出类型" });
      await user.click(within(typeGroup).getByRole("button", { name: "Nikki 完整工程" }));
      await user.click(within(dlg).getByRole("button", { name: "导出 Nikki 完整工程" }));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(downloads).toHaveLength(1);
      const exported = JSON.parse(downloads[0].text);
      expect(exported.providers[0].url).toBe("https://owner-a.example.com/sub");
      await user.keyboard("{Escape}");

      // RouterConnectDialog SSH 端口清空不弹回 22，输入超范围失焦恢复 22
      const modeGroup = screen.getByRole("group", { name: "工作台模式" });
      await user.click(within(modeGroup).getByRole("button", { name: "Nikki 路由" }));
      await user.click(screen.getByRole("button", { name: "连接设置" }));
      const portInput = screen.getByLabelText("SSH 端口") as HTMLInputElement;
      await user.clear(portInput);
      expect(portInput.value).toBe("");
      await user.type(portInput, "2222");
      fireEvent.blur(portInput);
      expect(portInput.value).toBe("2222");
      await user.clear(portInput);
      await user.type(portInput, "99999");
      fireEvent.blur(portInput);
      expect(portInput.value).toBe("22");
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      HTMLAnchorElement.prototype.click = origClick;
    }
  }, 20000);

  it("回归：路由器 shims 弹层 Escape 栈仅关顶层、Select 展示失效值、RouterShell 滚动与 loginUrl 防开放重定向及 bridge 失败收口", async () => {
    // 1) Router UI shims: Escape 仅关闭栈顶 Sheet，再按 Escape 关闭底层 Dialog
    const StackedDemo: React.FC = () => {
      const [dlgOpen, setDlgOpen] = useState(true);
      const [sheetOpen, setSheetOpen] = useState(true);
      return (
        <div>
          <RouterDialog open={dlgOpen} onOpenChange={setDlgOpen} title="底层弹窗">
            <div>dlg-body</div>
          </RouterDialog>
          <RouterSheet open={sheetOpen} onOpenChange={setSheetOpen} title="顶层抽屉">
            <div>sheet-body</div>
          </RouterSheet>
          <RouterSelect
            aria-label="失效值选择"
            value="missing_group"
            onValueChange={() => {}}
            options={[{ value: "ok", label: "正常分组" }]}
          />
        </div>
      );
    };
    const { unmount } = render(<StackedDemo />);
    expect(screen.getByText("dlg-body")).toBeInTheDocument();
    expect(screen.getByText("sheet-body")).toBeInTheDocument();

    const sel = screen.getByLabelText("失效值选择") as HTMLSelectElement;
    expect(sel.value).toBe("missing_group");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("sheet-body")).not.toBeInTheDocument();
    expect(screen.getByText("dlg-body")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("dlg-body")).not.toBeInTheDocument();
    unmount();

    // 2) RouterShell <main> 具备 overflow-y-auto，且非法 //evil.com loginUrl 回落到 /cgi-bin/luci/
    const { emit } = setupMockWebView();
    const { container } = render(
      <ForgeProvider>
        <RouterShell>
          <div>router-content</div>
        </RouterShell>
      </ForgeProvider>
    );
    const mainEl = container.querySelector("main");
    expect(mainEl?.className).toContain("overflow-y-auto");

    await emit({
      type: "router-auth-required",
      message: "会话已过期",
      loginUrl: "//evil.example.com/phish"
    });
    const loginLink = screen.getByRole("link", { name: "前往 LuCI 登录" });
    expect(loginLink.getAttribute("href")).toBe("/cgi-bin/luci/");

    // 3) bridge/router.ts: 未支持消息返回 false；apply 返回 ok:false 且无 stages 时将 backup 标为 error
    expect(postRouterMessage({ type: "mihomo-pick" })).toBe(false);

    const received: Array<Record<string, unknown>> = [];
    const unsub = subscribeRouterMessages((m) => received.push(m as unknown as Record<string, unknown>));
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error: "busy" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    ) as unknown as typeof fetch;
    try {
      const sent = postRouterMessage({
        type: "router-push-deploy",
        requestId: "req-err-1",
        config: {
          host: "",
          port: 22,
          username: "root",
          authMode: "none",
          keyPath: "",
          rememberSecret: false
        },
        payload: {
          profileMode: "standalone",
          profileFileName: "forge-nikki.yaml",
          yamlContent: "port: 7890",
          deployScript: "",
          applyUci: false,
          applyStaticDhcp: false,
          disableFlowOffload: false,
          restartNikki: false
        }
      });
      expect(sent).toBe(true);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(
        received.some(
          (m) =>
            m.type === "router-push-progress" && m.stage === "backup" && m.status === "error"
        )
      ).toBe(true);
      expect(
        received.some((m) => m.type === "router-push-result" && m.ok === false)
      ).toBe(true);
    } finally {
      unsub();
      globalThis.fetch = origFetch;
    }
  }, 15000);
});
