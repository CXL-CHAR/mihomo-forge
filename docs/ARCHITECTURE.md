# Mihomo Forge 技术架构与项目规范（v1.1.0）

> 本文档定义 **Mihomo Forge** 的三层系统架构、核心数据模型、WebView2 通信契约与工程质量门禁。

---

## 1. 项目定位与架构设计

**Mihomo Forge** 是面向 **mihomo 内核**（兼容 Clash Verge Rev / FlClash）的 Windows 原生多订阅配置聚合工作台：将多份代理订阅与自建节点统一整合到一个配置面板中，输出完整配置、主订阅覆写脚本或传统扩展配置，并在本机完成订阅拉取、真实节点分类预览、规则治理与双内核真机校验。

- **前端工程栈**：采用 **React 19 + TypeScript + Vite（`vite-plugin-singlefile`）+ Tailwind CSS v4 + Radix UI + Material 3 莫奈动态色彩系统 + Motion + TanStack Virtual + CodeMirror 6**，通过 `vite build` 编译为单文件资源 `dist/mihomo-forge.html` 并内嵌到 `.NET 10` 桌面宿主中运行（同时支持离线浏览器模式降级至 `localStorage`）。
- **核心引擎隔离**：`src/engine/` 保持纯函数、无 DOM 耦合的 ESM 模块形态，既可由前端直接导入，也可由 Node CLI 与测试套件独立执行。

---

## 2. 三层系统架构

```mermaid
flowchart TB
  subgraph UI["Web 前端层（web/ · React 19 + Vite + M3 Monet）"]
    Shell["Shell / TopBar / CommandPalette"]
    Views["5 大视图: 概览与订阅 · 节点探索 · 策略分组 · 分流规则 · 生成与部署"]
    Store["ForgeProvider 状态与产物组装"]
    Bridge["WebView2 消息桥接（desktop.ts）"]
    Theme["M3 莫奈取色（@material/material-color-utilities）+ Motion"]
  end

  subgraph Engine["领域引擎层（src/engine/ · ESM 纯函数）"]
    Constants["01-constants · 15 地区/模板/协议常量"]
    Helpers["02-helpers · 正则/规则解析/导入块工具"]
    Import["03-import · 订阅规则与 rule-providers 映射/批量解析"]
    Normalize["04-normalize · 默认值与旧版本兼容迁移"]
    Validate["05-validate · 分组/节点/规则/环依赖校验"]
    Render["06-render · Merge/Full/Script/Override 渲染"]
    Nodes["07-nodes · 分享链接/YAML/订阅探测/分类模拟"]
  end

  subgraph Desktop["Windows 桌面宿主层（desktop/ · .NET 10 WinForms + WebView2）"]
    Host["AppHost / MainForm · 虚拟主机与 DWM 标题栏融色"]
    WS["WorkspaceStore · workspace.json + 5 份 .bak 轮转"]
    Fetcher["SubscriptionFetcher · 并发限流 3 · 代理模式 · Userinfo"]
    Verifier["MihomoVerifier · verge-mihomo / FlClashCore 双内核 -t"]
    Exporter["ConfigExporter · UTF-8 无 BOM 原子覆盖导出"]
  end

  Views --> Store
  Store --> Engine
  Store --> Bridge
  Theme --> Bridge
  Bridge <-->|"PostWebMessageAsJson"| Host
  Host --> WS
  Host --> Fetcher
  Host --> Verifier
  Host --> Exporter
```

### 目录与职责分层

| 层级 | 目录 / 文件 | 核心职责 |
|---|---|---|
| **领域引擎** | `src/engine.mjs`、`src/engine/01-07*.mjs`、`src/cli.mjs` | 纯函数工程规范化、规则与节点解析、校验、四路配置文本渲染及命令行工具 |
| **前端主题与桥接** | `web/src/theme/{m3,motion}.ts`、`web/src/bridge/desktop.ts`、`web/src/styles/index.css` | Material 3 `SchemeTonalSpot` 动态色阶、View Transitions 切换与 WebView2 强类型消息收发 |
| **前端状态与存储** | `web/src/store/{types,useForgeStore,formatters,regexUtils}.ts*` | 工程状态树、多方案管理（Profiles）、草稿序列化（自动剥离运行期 `uid`）、桌面工作区双向同步 |
| **前端基础组件** | `web/src/components/ui/*.tsx` | 无业务耦合的 Tailwind v4 + Radix UI 原语（Button/Dialog/Sheet/Select/Switch/CodeViewer/Toaster） |
| **前端五大业务视图** | `web/src/features/{shell,sources,nodes,groups,rules,export,regex}/` | 左侧可折叠胶囊导航壳、5 大功能视图、正则表达式工作台与 `Ctrl+K` 命令面板 |
| **桌面宿主壳** | `desktop/*.cs`、`desktop/MihomoForge.Desktop.csproj` | `.NET 10`（`net10.0-windows`）WinForms 容器、资源解包、原生 IO 与内核进程调度 |
| **构建与验收** | `vite.config.ts`、`vitest.config.ts`、`tsconfig.json`、`scripts/verify-dist.mjs` | Vite 构建、产物静态守卫（版本一致与 `#app-version` 存在）、Happy-DOM UI 集成测试与引擎单测 |

---

## 3. 核心数据模型与四路输出

### 3.1 `project` 工程模型关键字段

| 字段 | 说明 |
|---|---|
| `version` | 模型版本号，当前 `1.1.0` |
| `providers[]` | 代理订阅源：`id`（建议 `01_名称`）、`name`、`url`、`ua`、`interval`、`prefix`、`excludeFilter`、`extraHosts`（多份自定义 `hosts` 订阅合并用域名映射）、`extraProxyDns`（节点专属 DoH/DoT `proxy-server-nameserver-policy` 映射） |
| `carrierProvider` | 可选主订阅 `id`（启用主订阅覆写模式，自动输出 `forge-override.js`） |
| `customNodes[]` | 自建节点（9 协议 `ss`/`vmess`/`vless`/`trojan`/`hysteria2`/`tuic`/`anytls`/`socks5`/`http`），支持 `dialer-proxy` 与 `advanced` 扩展字段 |
| `regions[]` / `regionOrder[]` / `regionRegex{}` / `infoGroup` | 15 个内置地区按需启用与排序（默认 7 个）、自定义地区匹配正则、机场信息收纳组开关 |
| `customGroups[]` | 自定义策略组：支持 `select` / `url-test` / `fallback` / `load-balance`、`filter` / `excludeFilter`、`providers`（`use:` 范围）、`proxies`（含防环校验） |
| `builtinRuleProviders` / `customRuleProviders[]` | 4 个内置规则集（`private` / `reject` / `direct` / `proxy`）开关与自定义 HTTP 规则集 |
| `rules.items[]` / `rules.ruleProviders` | 有序规则列表（`source`: `default` \| `custom` \| `imported`，支持 `disabled: true` 临时停用；`MATCH` 锁定末行）与导入的 `imp_*` 规则集 YAML 片段 |
| `fullConfig` | 完整配置参数：`base`（`verge` \| `mihomo`）、`tun`、`mixedPort`、`allowLan`、`ipv6`、`enhancedMode`（`fake-ip` \| `redir-host`）、`dnsCn`、`dnsForeign` |

### 3.2 四路产物定位

| 产物文件名 | 生成函数 | 适用场景与核心语义 |
|---|---|---|
| `forge-override.js` | `buildOverrideScript` | **主订阅覆写（推荐用于自带 `hosts` 与回环 DNS 的订阅）**：保留原远程订阅 `hosts`/`dns`/`proxies` 与 `fake-ip-filter`，通过 `FORGE_EXTRA_HOSTS` 与 `FORGE_EXTRA_PROXY_DNS` 合入其余订阅映射、在运行时按回环 `proxy-server-nameserver` 动态拆分 `dns.proxy-server-nameserver-policy`，并按需补齐 `default-nameserver` 与 `DOMAIN,<doh-host>,DIRECT` 防回环规则 |
| `forge-config.yaml` | `buildFullConfig` | **单文件完整配置**：支持 `verge`（精简基础段由客户端接管）与 `mihomo`（含 DNS/Sniffer/GeoX/TUN、`hosts` 合入、`proxy-server-nameserver-policy` 与 DoH `DIRECT` 规则） |
| `forge-merge.yaml` | `buildMerge` | **Clash Verge 扩展配置（Merge 兼容）**：接管 `proxy-providers`、`proxies`（`p_custom`）、`proxy-groups`、`rule-providers` 与 `rules` |
| `forge-script.js` | `buildScript` | **Clash Verge 扩展脚本（Script 兼容）**：为远端 `proxy-providers` 自动注入机场信息节点与兜底清理 |

### 3.3 TypeScript 类型契约同步要点（`web/src/engine.d.ts`）

`src/engine/` 为纯 JS ESM，前端通过 `@engine` 别名导入，所有返回结构必须与 `web/src/engine.d.ts` 保持逐字段一致：

1. `parseRuleLine(line)`：成功时返回 `{ raw, type, content, target, noResolve, match, segments }`，仅失败时带 `error` 字段（**无 `ok` 字段**），调用方统一以 `!p.error` 判有效。
2. `mapImportedRules(parsed, mapping, options)`：返回 `{ rules, ruleProviders, warnings, missingRuleProviders }`。
3. `parseImportedRules(text)`：返回 `{ rules, ruleProviders, targets, targetCounts, warnings }`，其中 `rules` 为字符串数组、`ruleProviders` 为 `{ name, lines }[]`。
4. `buildArtifacts(project)`：`meta.groups` 为策略组名称数组 `string[]`，计数需读取 `meta.groups.length`。
5. `validateProject(project)`：返回 `{ errors, warnings }`（无 `ok` 字段）。

---

## 4. WebView2 桥接协议与本地存储

页面与 `.NET 10` 宿主通过 `window.chrome.webview.postMessage` 交换 UTF-8 JSON 消息：

### 4.1 消息契约（`web/src/bridge/desktop.ts` & `desktop/MainForm.cs`）

| 方向 | `type` | 关键载荷与宿主行为 |
|---|---|---|
| 前端 → 宿主 | `workspace-init` | 请求读取 `workspace.json` 与 `node-cache.json` 及本机数据目录路径 |
| 前端 → 宿主 | `workspace-save` | 传入完整工作区 `json`，宿主加锁原子覆盖 `workspace.json` |
| 前端 → 宿主 | `node-cache-save` | 传入各订阅节点/协议/`hosts`/Userinfo 缓存 `json`，原子写入 `node-cache.json` |
| 前端 → 宿主 | `open-data-dir` | 打开 `%LOCALAPPDATA%\MihomoForge` 目录 |
| 前端 → 宿主 | `sub-fetch` | `{ requestId, providerId, url, ua, proxyMode, proxyUrl }`；并发限流 `3`，10s 连接/15s 请求超时，4 MB 上限，`Accept: */*` |
| 前端 → 宿主 | `mihomo-init` / `mihomo-pick` | 自动探测 Clash Verge / FlClash 内核路径或弹窗选择，记忆至 `mihomo-path.txt` |
| 前端 → 宿主 | `mihomo-test` | `{ yaml }`；临时目录执行 `FlClashCore -t -c <file>` 或 `verge-mihomo -t -d <dir> -f <file>`（20s 超时） |
| 前端 → 宿主 | `export-init` / `export-pick` | 读取/弹窗选择导出路径（支持 `.yaml/.yml/.js`），记忆至 `export-path.txt` |
| 前端 → 宿主 | `export-overwrite` | `{ content, fileName }`；先备份旧文件（最多 5 份 `.bak`），再 UTF-8 无 BOM 原子覆盖写入 |
| 前端 → 宿主 | `theme-change` | `{ dark, mode, bg }`；Win11 下同步设置 `DWMWA_USE_IMMERSIVE_DARK_MODE`（20/19）与 `DWMWA_CAPTION_COLOR`（35）及窗体底色 |
| 宿主 → 前端 | `workspace-loaded` / `workspace-error` | 下发 `workspaceJson`、`nodeCacheJson`、`dataDir` 或错误提示 |
| 宿主 → 前端 | `sub-fetch-result` | `{ requestId, providerId, ok, httpStatus, elapsedMs, content, userinfo, error }` |
| 宿主 → 前端 | `mihomo-path` / `mihomo-result` | 下发探测到的内核路径及校验输出 `{ ok, exitCode, output, path }` |
| 宿主 → 前端 | `export-path` / `export-result` | 下发目标路径及写入结果 `{ ok, path, bytes, backupPath, message }` |

### 4.2 本机数据目录（`%LOCALAPPDATA%\MihomoForge\`）

| 路径 | 用途 |
|---|---|
| `workspace.json` | 多方案配置、工程草稿、主题与拉取代理设置（独立页面回退到 `localStorage`） |
| `node-cache.json` | 订阅节点池、`hosts` 与流量过期元数据缓存 |
| `backups/` | 覆盖导出前的滚动备份（同一目标文件最多保留 5 份带时间戳 `.bak`） |
| `mihomo-path.txt` / `export-path.txt` | 上次选择的内核 exe 路径与覆盖导出目标路径 |
| `app-<version>\index.html` | exe 启动时解包的嵌入式前端页面，映射到固定虚拟域名 `https://app.local/` |
| `WebView2\` | 固定 Origin 下的浏览器用户数据目录 |

---

## 5. 开发与工程规范

### 5.1 代码分层与边界

1. **引擎纯函数隔离**：`src/engine/` 禁止访问 `window`、`document`、`localStorage` 或 WebView2 对象；所有正则表达式均以 mihomo（Go RE2）语法生成，前端实时试分通过 `web/src/store/regexUtils.ts` 近似并阻止 lookaround 等不兼容语法。
2. **UI 原语纯净性**：`web/src/components/ui/` 不得直接 `import` `useForgeStore` 或任何业务 feature 组件；所有控件均通过 props 驱动。
3. **样式与主题系统**：严禁硬编码页面背景/文字色，统一通过 `web/src/styles/index.css` `@theme inline` 映射的 `--md-sys-color-*` 与 `--mf-color-*` Token 使用。Radix `<Select>` 选项值禁止为空字符串（由 `Select.tsx` 哨兵值处理）。
4. **可访问性与大列表**：交互控件须具可读文本或 `aria-label`；动画遵循 `App.tsx` `<MotionConfig reducedMotion>`；超过百条的规则列表使用分页渲染（默认 50 条/页 + `#行号` 跳转），节点池使用 `@tanstack/react-virtual`（兼容零高容器降级渲染）。
5. **桌面宿主安全约束**：生产壳保持 `AreDevToolsEnabled = false`，拦截所有非 `https://app.local/` 的弹窗或跳转并转交系统浏览器打开。

### 5.2 质量门禁与测试要求

提交改动前必须在仓库根目录执行全量验收并确保全部通过：

```powershell
npm run verify
# 依次执行：
# 1. npm run typecheck   (tsc --noEmit: strict + noUnusedLocals + noUnusedParameters)
# 2. npm run build       (vite build -> dist/mihomo-forge.html + scripts/verify-dist.mjs)
# 3. node --test         (tests/engine.test.mjs 引擎与 CLI 单测)
# 4. vitest run          (web/src/__tests__/app.test.tsx Happy-DOM 端到端 UI 集成测试)
# 5. node src/cli.mjs check examples/project.sample.json
```

- 引擎或 CLI 行为变更：同步补充 [tests/engine.test.mjs](../tests/engine.test.mjs)。
- 前端交互、状态流或桌面桥接消息变更：同步补充 [web/src/__tests__/app.test.tsx](../web/src/__tests__/app.test.tsx)。
- 任何前端或引擎改动完成后，如要更新桌面交付物，**必须先运行 `npm run build` 更新 `dist/mihomo-forge.html`，再执行 `dotnet publish` 重新嵌入**；构建产物目录（`dist/`、`desktop/bin/`、`desktop/obj/`、`desktop/publish/`、`node_modules/`、`out/`）不纳入 Git 版本控制。

### 5.3 版本同步与 CLI 速查

- **版本号约定**：遵循语义化版本（`1.x` 起破坏性变更升 major，功能新增升 minor，修复与调优升 patch）；发版时需同步以下 5 处版本号并更新 [CHANGELOG.md](../CHANGELOG.md)：
  1. `package.json` (`"version"`)
  2. `src/engine/01-constants.mjs` (`VERSION`)
  3. `examples/project.sample.json` (`"version"`)
  4. `web/index.html` (`<title>`)
  5. `desktop/MihomoForge.Desktop.csproj` (`<Version>` / `AssemblyVersion` / `FileVersion` / `InformationalVersion`)
- **常用 CLI 命令**：
  ```powershell
  node src/cli.mjs check <project.json>                  # 仅校验工程文件
  node src/cli.mjs gen --sample -o docs/samples          # 重新生成文档示例
  node src/cli.mjs gen <project.json> -o out --full      # 生成完整配置 + 扩展产物（设为 carrierProvider 时自动输出 override）
  ```

### 5.4 安全与隐私红线

- **严禁将包含真实订阅 token 的 URL、节点密码、UUID、Reality 私钥/公钥或真实用户 YAML 提交至代码、示例、测试或任何文档**；测试一律使用构造后的虚拟样本或脱敏 fixture。
