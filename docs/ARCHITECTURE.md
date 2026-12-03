# Mihomo Forge 技术架构与项目规范（v1.3.3）

> 本文档定义 **Mihomo Forge** 的三层系统架构、核心数据模型、WebView2 通信契约与工程质量门禁。

---

## 1. 项目定位与架构设计

**Mihomo Forge** 是面向 **mihomo 内核**（兼容 Clash Verge Rev / FlClash）的 Windows 原生多订阅配置聚合工作台：将多份代理订阅与自建节点统一整合到一个配置面板中，输出完整配置、主订阅覆写脚本或传统扩展配置，并在本机完成订阅拉取、真实节点分类预览、规则治理与双内核真机校验。

- **前端工程栈**：采用 **React 19 + TypeScript + Vite（`vite-plugin-singlefile`）+ Tailwind CSS v4 + Radix UI + 极简黑白灰轻液态玻璃设计系统 + Motion + TanStack Virtual + CodeMirror 6**，通过 `vite build` 编译为内部构建产物 `dist/index.html`，并作为嵌入式资源打包至 `.NET 10` Windows 桌面可执行文件 `MihomoForge.exe` 中运行。
- **核心引擎隔离**：`src/engine/` 保持纯函数、无 DOM 耦合的 ESM 模块形态，既可由前端直接导入，也可由 Node CLI 与测试套件独立执行。

---

## 2. 三层系统架构

```mermaid
flowchart TB
  subgraph UI["Web 前端层（web/ · React 19 + Vite + 极简轻液态玻璃）"]
    Shell["Shell / TopBar / ModeSwitcher / CommandPalette"]
    Views["双模式视图: 客户端 5 视图 ↔ Nikki 4 步控制台"]
    Store["ForgeProvider 状态、Profile 方案导入与产物组装"]
    Bridge["WebView2 消息桥接（desktop.ts）"]
    Theme["极简黑白灰轻液态玻璃 Token（m3.ts）+ Motion"]
  end

  subgraph Engine["领域引擎层（src/engine/ · ESM 纯函数）"]
    Constants["01-constants · 15 地区/模板/协议/Nikki 常量"]
    Helpers["02-helpers · 正则/规则解析/导入块工具"]
    Import["03-import · 订阅规则与 rule-providers 映射/批量解析"]
    Normalize["04-normalize · 默认值与旧版本兼容迁移"]
    Validate["05-validate · 分组/节点/规则/环依赖/Nikki 校验"]
    Render["06-render · Merge/Full/Script/Override 渲染"]
    Nodes["07-nodes · 分享链接/YAML/订阅探测/分类模拟"]
    Nikki["08-nikki · compileMultiProfilePlan 多工程隔离编译/Mixin/部署脚本与断言"]
    NikkiPull["09-nikki-pull · 路由器配置无损往返/启发式逆向解析"]
  end

  subgraph Desktop["Windows 桌面宿主层（desktop/ · .NET 10 WinForms + WebView2 + SSH.NET）"]
    Host["AppHost / MainForm · 虚拟主机、消息分发与 DWM 标题栏融色"]
    WS["WorkspaceStore · workspace.json + 5 份 .bak 轮转"]
    Fetcher["SubscriptionFetcher · 并发限流 3 · 代理模式 · Userinfo"]
    Verifier["MihomoVerifier · verge-mihomo / FlClashCore 双内核 -t"]
    Exporter["ConfigExporter · UTF-8 无 BOM 原子覆盖导出"]
    RouterStore["RouterConfigStore · DPAPI 凭据与 TOFU 指纹存储"]
    RouterSsh["RouterSshService · SSH.NET 设备发现/拉取/5 阶段推送与回滚"]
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
  Host --> RouterStore
  Host --> RouterSsh
```

### 目录与职责分层

| 层级 | 目录 / 文件 | 核心职责 |
|---|---|---|
| **领域引擎** | `src/engine.mjs`、`src/engine/01-09*.mjs`、`src/cli.mjs` | 纯函数工程规范化、规则与节点解析、校验、多路配置文本渲染（含 Nikki 多人隔离）、路由器配置逆向解析及命令行工具 |
| **前端主题与桥接** | `web/src/theme/{m3,motion}.ts`、`web/src/bridge/desktop.ts`、`web/src/styles/index.css` | 极简黑白灰轻液态玻璃浅/深主题 Token、View Transitions 切换与 WebView2 强类型消息收发（含 `router-*` 路由器 SSH 桥接） |
| **前端状态与存储** | `web/src/store/{types,useForgeStore,formatters,regexUtils}.ts*` | 工程状态树、双模式切换（`appMode: "standard" \| "nikki"`）、多方案管理与 Nikki 成员方案导入（`normalizeProject` + 剥离 `.nikki`）、草稿序列化（剥离运行期 `uid` 与内存 `carrierYaml`）、桌面工作区与路由器状态同步（凭据永不写入 JSON 或 `localStorage`） |
| **前端基础组件** | `web/src/components/ui/*.tsx` | 无业务耦合的 Tailwind v4 + Radix UI 原语（Button/Dialog/Sheet/Select/Switch/CodeViewer/Toaster） |
| **前端双模式业务视图** | `web/src/features/{shell,sources,nodes,groups,rules,nikki,export,regex}/` | 双模式侧栏导航壳：客户端 5 视图（`sources`/`nodes`/`groups`/`rules`/`export`）与 Nikki 4 步控制台（`NikkiMembersView`、`NikkiDevicesView`、`NikkiNetworkView`、`NikkiExportView`、`NikkiMemberDrawer`、`nikkiHelpers` 与 `RouterConnectDialog`/`RouterDevicePickerSheet`/`RouterPullDialog`/`RouterPushDialog`），加正则助手与 `Ctrl+K` 命令面板 |
| **桌面宿主壳** | `desktop/*.cs`、`desktop/MihomoForge.Desktop.csproj` | `.NET 10`（`net10.0-windows`）WinForms 容器、资源解包、原生 IO、内核进程调度与托管 `SSH.NET` 路由器通信（`RouterConfigStore.cs` / `RouterSshService.cs`） |
| **构建与验收** | `vite.config.ts`、`vitest.config.ts`、`tsconfig.json`、`scripts/verify-dist.mjs` | Vite 构建、产物静态守卫（版本一致与 `#app-version` 存在）、Happy-DOM UI 集成测试与引擎单测 |

---

## 3. 核心数据模型与多路输出

### 3.1 `project` 工程模型关键字段

| 字段 | 说明 |
|---|---|
| `version` | 模型版本号，当前 `1.3.3` |
| `providers[]` | 代理订阅源：`id`（建议 `01_名称`）、`name`、`url`、`ua`、`interval`、`prefix`、`excludeFilter`、`extraHosts`（多份自定义 `hosts` 订阅合并用域名映射）、`extraProxyDns`（节点专属 DoH/DoT `proxy-server-nameserver-policy` 映射） |
| `carrierProvider` | 可选主订阅 `id`（启用主订阅覆写模式，自动输出 `forge-override.js`；Nikki 模式下最多归属 1 名成员） |
| `customNodes[]` | 自建节点（9 协议 `ss`/`vmess`/`vless`/`trojan`/`hysteria2`/`tuic`/`anytls`/`socks5`/`http`），支持 `dialer-proxy` 与 `advanced` 扩展字段 |
| `regions[]` / `regionOrder[]` / `regionRegex{}` / `infoGroup` | 15 个内置地区按需启用与排序（默认 7 个）、自定义地区匹配正则、机场信息收纳组开关 |
| `customGroups[]` | 自定义策略组：支持 `select` / `url-test` / `fallback` / `load-balance`、`filter` / `excludeFilter`、`providers`（`use:` 范围）、`proxies`（含防环校验） |
| `builtinRuleProviders` / `customRuleProviders[]` | 4 个内置规则集（`private` / `reject` / `direct` / `proxy`）开关与自定义 HTTP 规则集 |
| `rules.items[]` / `rules.ruleProviders` | 有序规则列表（`source`: `default` \| `custom` \| `imported`，支持 `disabled: true` 临时停用；`MATCH` 锁定末行）与导入的 `imp_*` 规则集 YAML 片段 |
| `fullConfig` | 完整配置参数：`base`（`verge` \| `mihomo`）、`tun`、`mixedPort`、`allowLan`、`ipv6`、`enhancedMode`（`fake-ip` \| `redir-host`）、`dnsCn`、`dnsForeign` |
| `nikki` | 可选 Nikki 路由器多人隔离配置（缺省不影响 `v1.1.0` 旧工程向后兼容） |

#### `project.nikki` Schema 与 `08-nikki.mjs` 约束

- **全局参数**：`enabled`（默认 `false`）、`profileMode`（`"standalone"` \| `"mixin"`）、`proxyMode`（`"tproxy"` \| `"redirect-tun"`）、`dnsListenPort`（默认 `1053`，`1..65535`）、`ipv6`（默认 `false`）、`routerProxy`（默认 `false`）、`disableFlowOffload`（默认 `true`）、`lowMemory`（默认 `true`）、`fallbackAction`（`"DIRECT"` \| `"REJECT"`）、`profileFileName`（默认 `"forge-nikki.yaml"`）。
- **成员模型 `members[]`**：`{ id, name, role: "owner" | "member", enabled, devices: [{ name, ip, mac, staticDhcp }], providers: string[], groupPreset: "owner-full" | "simple" | "regions", rulePreset: "owner-full" | "cn-direct" | "global" | "gfw" | "direct", includeDirectToggle: boolean, sourceProfileId?: string, sourceProfileName?: string, importMode?: "full" | "providers-only", importedProject?: object | null }`。启用 Nikki 且缺少 `owner` 时，`normalizeNikkiConfig()` 自动补齐默认主用户（`id: "me"`, `name: "我"`）；存在 `importedProject` 时使用 `normalizeProject()` 规范化并强制剥离嵌套 `.nikki` 防递归。
- **校验与引擎模块（`src/engine/08-nikki.mjs`）**：
  - `validateProject()` 在 `nikki.enabled === true` 时校验成员 ID 唯一性与 `/^[a-zA-Z0-9_-]+$/`、IPv4/CIDR 与 MAC 格式、跨成员 IP/CIDR 重叠、`dnsListenPort` 范围与成员 `importedProject`（前缀 `nikki.members[i]`）；多成员同时引用 `carrierProvider` 时在 `importedProject` 场景下允许编译（优先以 `owner` 为主载体并告警提示其余载体降级为常规命名空间 `proxy-provider`），并对空设备/空机场（非 `direct`）及直连 `github.com` 规则集给出告警。
  - `compileMultiProfilePlan()` 驱动 `buildNikkiConfig(project, { now?, carrierYaml? })`、`buildNikkiMixin(project, { now? })`、`buildNikkiDeployScript(project, { now? })` 与 `verifyNikkiConfig(yamlText, project)`：
    1. **零冲突命名空间**：导入工程成员（或存在 ID 冲突的成员）订阅命名空间化为 `u_${member.id}__${prov.id}`，自建节点命名空间化为 `u_${member.id}__custom`；跨成员汇总 `extraHosts`（含非 IP CNAME 回环策略）、`extraProxyDns` 与顶层 `DOMAIN,<doh-host>,DIRECT`。
    2. **整套工程编译（`importMode: "full"`）**：普通成员策略组统一加 `[${member.name}] ` 前缀并重映射组间 `proxies:` 与 `sub-rules.user_${member.id}` 目标；**策略组绝不出现 `include-all: true` / `include-all-providers: true`**，仅唯一主载体持有者在载体合体/Mixin 模式下使用 `include-all-proxies: true`；`rule-providers` 按 `(behavior, format, url)` 相同去重共用，名称冲突但定义不同时按 `u_${member.id}__${rpName}` 隔离并重映射 `RULE-SET`。
    3. **端口对齐、无敏元数据与环境守卫**：主载体回环 `proxy-server-nameserver`（如 `udp://127.0.0.1:7874`）自动改写对齐为 `udp://127.0.0.1:<dnsListenPort>`；顶层 `rules` 按 `extraProxyDns` 防回环直连 → `SUB-RULE,(SRC-IP-CIDR,...),user_<id>` → `MATCH,<fallbackAction>` 顺序输出；`buildNikkiConfig` 与 `buildNikkiMixin` 顶部输出单行无敏结构注释 `# mihomo-forge-nikki-meta: <JSON>`（不含任何 URL/凭据/token/MAC）；`buildNikkiDeployScript` 内置默认值为 `1` 的 `APPLY_STATIC_DHCP` / `APPLY_FLOW_OFFLOAD` / `APPLY_UCI` / `APPLY_RESTART` 守卫供桌面 SSH 选择性推送。
  - **逆向解析引擎（`src/engine/09-nikki-pull.mjs`）**：导出零外部依赖纯函数 `parsePulledNikkiState({ profileYaml?, mixinYaml?, profileFileName?, uciState?, dhcpHosts? })`，优先读取 `# mihomo-forge-nikki-meta` 实现无损往返，无元数据时采用启发式规则解析；自动叠合 `mixinYaml`、关联 `dhcpHosts` 补全设备主机名/MAC/`staticDhcp: true`、将 `u_<id>__` 命名空间逆向还原至 `member.importedProject`、提取非空顶层 `proxies:` + `hosts:` + `dns:` 至内存 `carrierYaml`，并返回 `summary` 与中文 `warnings`。
  - 前端采用双模式架构：`appMode === "standard"` 时侧栏保持 5 大视图、`ExportView.tsx` 仅展示 4 路客户端产物；`appMode === "nikki"` 时切换为 `web/src/features/nikki/` 4 步专属控制台（`NikkiMembersView.tsx`、`NikkiMemberDrawer.tsx`、`NikkiDevicesView.tsx`、`NikkiNetworkView.tsx`、`NikkiExportView.tsx`、`nikkiHelpers.ts`）与路由器直连组件（`RouterConnectDialog.tsx`、`RouterDevicePickerSheet.tsx`、`RouterPullDialog.tsx`、`RouterPushDialog.tsx`）；导入或拉取的主载体原始 `carrierYaml` 仅存于内存状态，路由器 SSH 秘钥由桌面端 DPAPI 托管，均不写入 `workspace.json` 或导出的工程 `.json`。

### 3.2 多路产物定位

| 产物文件名 | 生成函数 | 适用场景与核心语义 |
|---|---|---|
| `forge-override.js` | `buildOverrideScript` | **主订阅覆写（推荐用于自带 `hosts` 与回环 DNS 的订阅）**：保留原远程订阅 `hosts`/`dns`/`proxies` 与 `fake-ip-filter`，通过 `FORGE_EXTRA_HOSTS` 与 `FORGE_EXTRA_PROXY_DNS` 合入其余订阅映射、在运行时按回环 `proxy-server-nameserver` 动态拆分 `dns.proxy-server-nameserver-policy`，并按需补齐 `default-nameserver` 与 `DOMAIN,<doh-host>,DIRECT` 防回环规则 |
| `forge-config.yaml` | `buildFullConfig` | **单文件完整配置**：支持 `verge`（精简基础段由客户端接管）与 `mihomo`（含 DNS/Sniffer/GeoX/TUN、`hosts` 合入、`proxy-server-nameserver-policy` 与 DoH `DIRECT` 规则） |
| `forge-merge.yaml` | `buildMerge` | **Clash Verge 扩展配置（Merge 兼容）**：接管 `proxy-providers`、`proxies`（`p_custom`）、`proxy-groups`、`rule-providers` 与 `rules` |
| `forge-script.js` | `buildScript` | **Clash Verge 扩展脚本（Script 兼容）**：为远端 `proxy-providers` 自动注入机场信息节点与兜底清理 |
| `forge-nikki.yaml` | `buildNikkiConfig` | **Nikki 路由器独立单文件配置**（`nikki.enabled && profileMode === "standalone"`）：支持全 `proxy-providers` 或合体 `carrierYaml`（改写回环 DNS 端口）、多人严格隔离节点池与 `SUB-RULE` 分流链、TProxy/Redirect+TUN 与低内存预设 |
| `nikki-mixin.yaml` | `buildNikkiMixin` | **Nikki 混入配置**（`nikki.enabled && profileMode === "mixin"`）：配合 Nikki 远程主订阅在启动时通过 `yq` 叠加多用户 `proxy-providers`、`proxy-groups`、`rules` 与 `sub-rules` |
| `nikki-deploy.sh` | `buildNikkiDeployScript` | **OpenWrt 一键部署脚本**（`nikki.enabled` 时伴随生成）：幂等写入可选静态 DHCP、关闭 `flow_offloading`/`flow_offloading_hw`、设置 `lan_access_control` 纯白名单、Mixin 防覆盖项与国内 `geoip_mmdb_url` 镜像并输出 `nft` 核验 |

### 3.3 TypeScript 类型契约同步要点（`web/src/engine.d.ts`）

`src/engine/` 为纯 JS ESM，前端通过 `@engine` 别名导入，所有返回结构必须与 `web/src/engine.d.ts` 保持逐字段一致：

1. `parseRuleLine(line)`：成功时返回 `{ raw, type, content, target, noResolve, match, segments }`，仅失败时带 `error` 字段（**无 `ok` 字段**），调用方统一以 `!p.error` 判有效。
2. `mapImportedRules(parsed, mapping, options)`：返回 `{ rules, ruleProviders, warnings, missingRuleProviders }`。
3. `parseImportedRules(text)`：返回 `{ rules, ruleProviders, targets, targetCounts, warnings }`，其中 `rules` 为字符串数组、`ruleProviders` 为 `{ name, lines }[]`。
4. `buildArtifacts(project)`：`meta.groups` 为策略组名称数组 `string[]`，计数需读取 `meta.groups.length`。
5. `validateProject(project)`：返回 `{ errors, warnings }`（无 `ok` 字段）。
6. `parsePulledNikkiState(input)`：返回 `{ ok, hasForgeMeta, nikki, ownerProjectPatch, carrierYaml, summary: { memberCount, deviceCount, providerCount, inlineProxyCount, hostsCount, ruleProviderCount, ruleCount, warnings } }`。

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
| 前端 → 宿主 | `router-config-init` / `router-config-save` / `router-pick-key` | 读取/DPAPI 加密保存路由器 SSH 配置（`clearSavedSecret?`），或弹窗选择 `%USERPROFILE%\.ssh` 私钥；明文秘钥绝不回传前端 |
| 前端 → 宿主 | `router-test` / `router-fetch-devices` / `router-pull-config` | 由 `_routerLock` 串行保护，经 `RouterSshService`（`password` / `none` / `key` + TOFU `trustFingerprint?`）执行路由器体检、4 源在线设备合并采集与 UCI+YAML 拉取 |
| 前端 → 宿主 | `router-push-deploy` / `router-rollback` | Dropbear 兼容分片 Base64+`sha256sum` 传输至 `/tmp/mf-staging-*`，远端 `mihomo -t` 预检通过后原子替换并按 `APPLY_*` 应用与回验；或按 `backupId` 恢复 `/tmp/mihomo-forge-backup/<backupId>/` |
| 宿主 → 前端 | `workspace-loaded` / `workspace-error` | 下发 `workspaceJson`、`nodeCacheJson`、`dataDir` 或错误提示 |
| 宿主 → 前端 | `sub-fetch-result` | `{ requestId, providerId, ok, httpStatus, elapsedMs, content, userinfo, error }` |
| 宿主 → 前端 | `mihomo-path` / `mihomo-result` | 下发探测到的内核路径及校验输出 `{ ok, exitCode, output, path }` |
| 宿主 → 前端 | `export-path` / `export-result` | 下发目标路径及写入结果 `{ ok, path, bytes, backupPath, message }` |
| 宿主 → 前端 | `router-config-loaded` / `router-key-path` / `router-fingerprint-prompt` | 返回非敏配置（`hasSavedSecret`、`trustedFingerprint`）、私钥路径或 TOFU SHA256 指纹首次/变更确认请求 |
| 宿主 → 前端 | `router-test-result` / `router-devices-result` / `router-pull-result` | 下发路由器体检 `health`、合并去重设备列表 `devices[]` 或 `uciState`+`profileYaml`+`mixinYaml`+`dhcpHosts` |
| 宿主 → 前端 | `router-push-progress` / `router-push-result` / `router-rollback-result` | 实时回报 5 阶段进度（`backup`/`upload`/`precheck`/`apply`/`verify`）、`abortedAtPrecheck`/`backupId`/`verification` 或回滚状态 |

### 4.2 本机数据目录（`%LOCALAPPDATA%\MihomoForge\`）

| 路径 | 用途 |
|---|---|
| `workspace.json` | 多方案配置、工程草稿、主题与拉取代理设置 |
| `node-cache.json` | 订阅节点池、`hosts` 与流量过期元数据缓存 |
| `router-conn.dat` | Windows DPAPI（`CurrentUser`）加密保存的路由器 SSH 连接配置、可选密码/私钥口令及 TOFU `host:port -> SHA256` 指纹表 |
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
# 2. npm run build       (vite build -> 内部构建产物 dist/index.html + scripts/verify-dist.mjs)
# 3. node --test         (tests/engine.test.mjs、tests/nikki.test.mjs 与 tests/nikki-pull.test.mjs 引擎与 CLI 单测)
# 4. vitest run          (web/src/__tests__/app.test.tsx Happy-DOM 端到端 UI 集成测试)
# 5. node src/cli.mjs check examples/project.sample.json
```

- 引擎或 CLI 行为变更：同步补充 [tests/engine.test.mjs](../tests/engine.test.mjs)、[tests/nikki.test.mjs](../tests/nikki.test.mjs) 或 [tests/nikki-pull.test.mjs](../tests/nikki-pull.test.mjs)。
- 前端交互、状态流或桌面桥接消息变更：同步补充 [web/src/__tests__/app.test.tsx](../web/src/__tests__/app.test.tsx)。
- 任何前端或引擎改动完成后，如要更新桌面交付物 `MihomoForge.exe`，**必须先运行 `npm run build` 更新内部构建产物 `dist/index.html`，再执行 `dotnet publish` 重新嵌入 exe**；构建产物目录（`dist/`、`desktop/bin/`、`desktop/obj/`、`desktop/publish/`、`node_modules/`、`out/`）不纳入 Git 版本控制。

### 5.3 版本同步与 CLI 速查

- **版本号约定**：遵循语义化版本（`1.x` 起破坏性变更升 major，功能新增升 minor，修复与调优升 patch）；发版时需同步以下版本号并更新 [CHANGELOG.md](../CHANGELOG.md)：
  1. `package.json` (`"version"`) 与 `package-lock.json`（根 `"version"` 及 `packages[""].version`）
  2. `src/engine/01-constants.mjs` (`VERSION`)
  3. `examples/project.sample.json` 与 `examples/project.nikki.sample.json` (`"version"`)
  4. `web/index.html` (`<title>`)
  5. `desktop/MihomoForge.Desktop.csproj` (`<Version>` / `AssemblyVersion` / `FileVersion` / `InformationalVersion`)
- **常用 CLI 命令**：
  ```powershell
  node src/cli.mjs check <project.json>                  # 仅校验工程文件
  node src/cli.mjs gen --sample -o docs/samples          # 重新生成文档示例
  node src/cli.mjs gen <project.json> -o out --full      # 生成完整配置 + 扩展产物（设为 carrierProvider 时自动输出 override）
  node src/cli.mjs gen <project.json> -o out --nikki     # 额外生成 Nikki 配置（forge-nikki.yaml 或 nikki-mixin.yaml）与 nikki-deploy.sh
  node src/cli.mjs gen <project.json> -o out --nikki --carrier-file <carrier.yaml>  # standalone 模式下合体本地主载体 YAML 并改写回环 DNS 端口
  ```

### 5.4 安全与隐私红线

- **严禁将包含真实订阅 token 的 URL、节点密码、UUID、Reality 私钥/公钥或真实用户 YAML 提交至代码、示例、测试或任何文档**；测试一律使用构造后的虚拟样本或脱敏 fixture。
