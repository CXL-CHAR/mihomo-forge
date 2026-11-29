import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";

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

  return { posted, emit };
}

describe("Mihomo Forge v1.0.0 UI", () => {
  it("独立网页模式下支持 M3 莫奈主题切换、订阅/节点/分组/规则配置与产物生成", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 1) 版本号与初始界面
    const verEl = document.getElementById("app-version");
    expect(verEl?.textContent).toBe("v1.0.0");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    // 2) Material 3 莫奈主题切换（深色 + 鼠尾草种子色）
    await user.click(screen.getByRole("button", { name: "外观与莫奈主题色" }));
    await user.click(screen.getByRole("button", { name: "深色" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    const lightPrimary = document.documentElement.style.getPropertyValue("--md-sys-color-primary");
    await user.click(screen.getByRole("button", { name: "主题色 莫奈鼠尾草" }));
    const sagePrimary = document.documentElement.style.getPropertyValue("--md-sys-color-primary");
    expect(sagePrimary).not.toBe(lightPrimary);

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
});
