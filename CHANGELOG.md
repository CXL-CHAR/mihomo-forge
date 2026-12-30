# 变更记录

版本规则（遵循语义化版本）：**破坏性变更升 major，功能新增升 minor，修复与调优升 patch**。技术架构与工程规范详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## [1.3.6] — 2026-12-30

面向全仓库（核心引擎、桌面/路由器前端、Node.js 服务端、Windows C# 宿主、OpenWrt ucode 后端与 Release CI）完成系统性深度审查与稳定性加固，**累计修复 103 项真实缺陷**，并解决 Nikki 多用户 `SUB-RULE` 场景下的海外域名直连 DNS 死锁、Steam 非 443 CM 嗅探与国内 CDN 旁路以及 `NETWORK`/`AND`/`OR`/`NOT` 逻辑规则支持。

### 路由与配置引擎优化（`src/engine/`、`src/cli.mjs`、`web/src/engine.d.ts`）

- **Nikki `SUB-RULE` 海外直连 DNS 死锁与 Steam 深度优化**：
  - 显式输出 `dns.direct-nameserver`（国内 DoH）与 `direct-nameserver-follow-policy: false`，并在 Nikki `fallbackAction === "DIRECT"` 时为海外上游 DNS 绑定代理出口，彻底避免 Mihomo 自身解析落入 `MATCH,DIRECT` 超时。
  - `sniffer.sniff.TLS.ports` 补齐 Steam CM 端口段 `"27017-27039"`；`dns.fake-ip-filter` 内置 12 条 Steam 国内 CDN 及其 302 跳转通配域名（同步至 `forge-mixin-hook.sh` 与路由器 `nikki.uc`），避免 800 Mbps 级下载流量绕进用户态拉满路由器 CPU。
  - `RULE_TYPES` 新增 `NETWORK`、`AND`、`OR`、`NOT` 逻辑规则支持（便于在 `sub-rules` 顶部拦截 QUIC `UDP/443` 防止 `udp: false` 节点跳出 `SUB-RULE`），补齐 `IP-ASN`/`SRC-IP-ASN` `no-resolve` 与 `PASS` 内置目标。
- **核心引擎 27 项缺陷修复**：
  - 修复 `buildOverrideScript` 注释换行注入、自建节点嵌套 YAML 键转义与 `{}` 渲染、`q()` 控制符转义及 `[IPv6]:port` DNS 引号包裹。
  - 修复 Nikki 多用户自建节点 `dialer-proxy` 未随组前缀重命名与扁平化重名串线、根工程同签名 `rule-providers` 去重悬空 `RULE-SET`、逻辑规则内嵌 `RULE-SET` 未命名空间重映射、`buildNikkiMixin` `hasDomainDnsServer` 传参维度错误、`dnsCn` 回环过滤与 `domain:` CNAME 误判。
  - 修复分享链接 `safeDecodeUri` 误将 `+` 转空格损坏 SS Base64/密码、Go `yaml.v3` 同缩进列表丢失、`09-nikki-pull.mjs` 主用户导入方案丢失与 `imp_*` 规则集往返校验失败；修正 `engine.d.ts` `effectiveRegionOrder` 签名并补齐 10 个缺失导出。

### 前端工作台与路由器专版 SPA（`web/src/`）

- **路由器专版关键修复与体积优化**：修复全站被 `overflow: hidden` 截断无法滚动、暗黑/语义色 CSS 变量缺失、刷新页面清空未保存 `nikkiWorkspace`、切换方案静默部署旧方案及多处死按钮/弹窗 `Esc` 穿透；补齐 `__ROUTER_EDITION__` Tree-Shaking 守卫并懒加载 `SourcesView`，首屏压缩体积降至 `174.4 / 185 KB gz`。
- **桌面端与规则工作台修复**：修复客户端模式 `generate()` 被未校验 Nikki 自检阻断、Nikki 校验误验旧客户端 YAML、并发拉取订阅丢失节点缓存、React 19 `setState` updater 副作用错位；修复正则助手产出 Go RE2 非法 `\u4e00-\u9fff` 与 `appendBranch` 括号错位；全面补齐规则编辑器对 `NETWORK`/`AND`/`OR`/`NOT`、停用规则保留及嵌套 `RULE-SET` 的保护；修复 `CustomNodeDrawer` VLESS `Reality Short ID` 与 `Flow` 混绑及 `ShareLinkImportDialog` 覆盖开关未重置。

### 服务端托管（`server/`、`scripts/`、`Dockerfile`）

- **安全与抗崩溃加固**：补齐 `server/http.mjs` 顶层 `async` 异常捕获（消除畸形 URL/Host 远程崩溃）、`server/fetcher.mjs` 3xx 畸形 `Location` 捕获、解压炸弹 `maxOutputLength` 防护、直连模式 SSRF 与禁止 `https -> http` 降级（保留本机 `PROXY_URL` 代理并支持 `ALLOW_PRIVATE_FETCH`）、URL/Proxy 凭据日志脱敏及 SHA-256 恒定时间令牌比对。
- **并发与控制台修复**：`runBuildPipeline` 改为串行单飞 + 尾随重跑并阻塞 `DELETE /admin/nikki-project` 防止旧构建复活已删配置；`server/verifier.mjs` 改为异步 `spawn` 消除事件循环冻结；隔离 Nikki 与客户端快照缓存键；修复 `admin.html` 地区（`TH`）/规则源/停用规则漂移与表单脏态；加固 `sync-fetch-proxy.mjs`、`Dockerfile`（非 root 用户、动态 `PORT` 健康检查与 `.dockerignore`）与容器信号优雅退出；支持 `NIKKI_TOP_PROXY_DOMAINS` 顶层直出代理规则。

### Windows 桌面端、OpenWrt 路由器端与三端 Release CI（`desktop/`、`router/ucode/`、`.github/workflows/release.yml`）

- **桌面端（14 项）**：修复 `SubscriptionFetcher` `ResponseHeadersRead` 绕过超时导致拉取信号量永久死锁；修复 `workspace-init` 无锁读取吞 `IOException` 触发清空工程（新增 `workspace-error` 协议保护）；修复 `RouterSshService` Stage 4/5 异常丢失 `backupId` 致一键回滚失效、`/tmp` 备份裁剪与 Mixin `yq` 错误丢失；修复 WebView2 同步回调弹窗 COM 重入死锁、来源校验/`DenyCors`、导出路径按类型隔离、DPAPI 凭据作用域与 `MihomoVerifier` 孤儿进程/敏感临时文件残留。
- **路由器端与 CI（16 项）**：修复 `nikki.uc` `mihomo -t` 缺 `SAFE_PATHS` 与 `ruleset`/`geoip.metadb` 软链、`local-cache` 扫错路径、预检前淘汰闪存回滚点、UCI 返回值漏检与回滚遗留文件；`auth.uc` 补齐 `dhcp`/`firewall` 写 ACL 校验；`40_luci-app-mihomo-forge` 升级后自动重启 `uhttpd`；自动化三端 Release 流水线（Windows `.exe`、OpenWrt `.apk`、Linux 服务端 `.tar.gz` + `SHA256SUMS.txt`），补齐四处版本号一致性门禁、预发布 tag 处理与 `ucode` 单元测试路径修复。

## [1.3.5] — 2026-12-03

正式合入**低内存全量扁平化聚合服务端（Mihomo Forge Server）**，并新增面向 OpenWrt 路由器的 **`nikki` 独立输出类型**与 **v1.3.4 Nikki 专用工程文件导入流水线**，支持客户端 (`mihomo.yaml`) 与路由器 (`nikki.yaml`) 彻底解耦管理、共享单轮上游拉取并经 `mihomo -t` 真机校验原子发布。

### 新增与改进

- **服务端扁平化聚合引擎与 Nikki 扁平化渲染（`src/engine/02-helpers.mjs`、`06-render.mjs`、`08-nikki.mjs`、`src/engine.mjs`）**：
  - 新增 `buildFlattenedFullConfig()`：在服务端完成节点扁平化与分组预分类（不含 `proxy-providers:`），自动合并并安全展开 `hosts` 域名别名（保留 TLS `sni`/`servername`）、注入回环 DNS 策略与 DoH 防回环直连规则，并支持自定义 `logLevel`（服务端默认 `error`）。
  - 新增 `collectNikkiFetchSources()` 与 `buildFlattenedNikkiConfig()`：支持从 Nikki 专用工程（含根订阅与各启用成员的 `importedProject`）收集命名空间隔离的上游源，渲染零 `proxy-providers:`、严格多人节点池隔离、沿用 `[<用户名>] ` 前缀与重名消歧、默认开启 `geodata-loader: memconservative` 与 `dns.listen: "[::]:1053"` 的单文件 `nikki.yaml`。
  - 修复 `isPlainSafeString()` 对科学计数法/十六进制/日期字符串（如 REALITY `short-id: "25e9"`）未加引号导致 Go YAML 解析为浮点数的隐患。
- **服务端独立 Nikki 工程导入、双目标构建与 Web 控制台（`server/`、`Dockerfile`、`docker-compose.yml`、`docs/SERVER_DEPLOY.md`）**：
  - 新增 `server/nikki-project.mjs`：完整兼容 v1.3.4 单文件 `mihomo-forge-nikki.json` 与独立 `nikki-workspace.json`（含 `pulled-snapshot` UI 草稿快照还原与 `profile-ref` 自动合并服务端 `project.json`），导入后自动校正主用户 `providers` 并独立持久化至 `data/nikki-project.json`。
  - 精简构建目标为 `mihomo,nikki`（移除冗余 `verge`/`tun`）；单轮构建内置跨目标 URL+UA 内存去重缓存（共用机场仅拉取一次）、单源 Last-Known-Good 快照降级、`mihomo -t` 真机预检门禁（`GOMEMLIMIT=256MiB`）与流式 `.gz` 预压缩原子发布；未导入 Nikki 工程时优雅跳过 `nikki.yaml` 不影响 `mihomo.yaml`。
  - 扩展管理接口 `GET / PUT / DELETE /admin/nikki-project` 与订阅路由 `GET /sub/:token/nikki.yaml`；Web 控制台（`server/public/admin.html`）新增「策略组与自建节点」`customGroups` 可视化编辑器与「Nikki 路由器工程」专属管理页（状态/成员/设备表格、导入/导出/保存/清除）。
  - 新增 `scripts/sync-fetch-proxy.mjs`（轻量本地代理池同步脚本，适配受限地域拉取上游订阅）。
- **测试与版本同步**：
  - 新增 `tests/flattened.test.mjs` 与 `tests/server-pipeline.test.mjs` 完整覆盖扁平化客户端/Nikki 渲染、v1.3.4 三类 Nikki 工程导入、跨目标 URL 去重与 HTTP 鉴权闭环；全仓库同步至 `v1.3.5`。

## [1.3.4] — 2026-12-03

工程文件导出细分为**客户端工程**与 **Nikki 完整单文件工程**两种类型（Nikki 导出自动应用当前客户端配置生成完整单文件），同时在 Nikki 模式下为**所有成员（含主用户）的每个节点分组统一自动加上 `[用户名] ` 前缀**，彻底消除多用户分组混淆。

### 新增与改进

- **工程文件双类型导出与智能导入（`ProfileManagerDialog.tsx`、`NikkiMembersView.tsx`、`useForgeStore.tsx`）**：
  - 在「工程方案与 JSON 备份」中新增 `工程导出类型` 切换（**客户端工程** `mihomo-forge-client.json` / **Nikki 完整工程** `mihomo-forge-nikki.json`），并在方案列表标注 `Nikki 引用` 来源。
  - 选择 Nikki 类型导出（及 Nikki 页「导出 Nikki」）时，自动应用当前/引用的客户端方案、对齐主用户订阅引用并合并独立 Nikki 配置，输出可直接供 CLI 校验生成或跨设备导入的**完整单文件 JSON**。
  - 「导入工程 JSON」与「导入 Nikki」统一兼容纯客户端 JSON、Nikki 完整单文件 JSON 与独立 `nikki-workspace.json`（从 Nikki 页导入完整单文件以独立快照载入，不改动本地客户端方案）。
- **Nikki 全成员节点分组自动 `[用户名] ` 前缀（`src/engine/08-nikki.mjs`、`src/engine/09-nikki-pull.mjs`）**：
  - 移除主用户免前缀特例并统一所有预设/导入成员入口组与子分组命名，主用户与各成员的入口组、地区组、其他地区组、自定义分组与机场信息组全部自动加 `[<用户名>] ` 前缀（如 `[我] 🚀 节点选择`、`[我] 🇭🇰 香港`、`[室友A] 🚀 节点选择`），同名成员自动以 `[<用户名>·<id>] ` 消歧；组内引用与 `sub-rules` 分流目标同步自动重映射。
  - `verifyNikkiConfig()` 与 `parsePulledNikkiState()` 同步升级，支持新版全前缀无损往返并 100% 向后兼容旧版无前缀主用户及 `👤` 入口组回拉。
- **测试与版本同步**：
  - 新增同名成员消歧与往返引擎测试（`91/91` 通过）及双类型单文件导出/重导入与全成员用户名前缀前端回归测试（`17/17` 通过）；路由器专版通过体积硬预算验收（首屏 `184.8 KB gz`、全站 `264.8 KB gz`）；全仓库同步至 `v1.3.4`。

## [1.3.3] — 2026-12-03

修复桌面端 Nikki 模式拉取/应用路由器配置可能覆写客户端主订阅地址的问题：将 **Nikki 路由器配置彻底独立存储为 `nikki-workspace.json`** 并以只读引用关联客户端方案；同时新增面向嵌入式 OpenWrt / ImmortalWrt 路由器的低内存高性能专版 **`luci-app-mihomo-forge`**。

### 修复与架构解耦（桌面端独立 Nikki 工作区）

- **Nikki 配置独立持久化（`desktop/WorkspaceStore.cs`、`desktop/MainForm.cs`、`web/src/store/useForgeStore.tsx`）**：
  - 新增独立持久化文件 `%LOCALAPPDATA%\MihomoForge\nikki-workspace.json`（搭配独立消息 `nikki-workspace-save` 与 `.bak` 滚动备份），`workspace.json` 不再混入 `nikki` 字段；旧版升级启动时自动无损迁移。
  - Nikki 主用户通过 `ownerProfileId` **只读引用**客户端方案库中的任意方案（支持在「成员与方案」直接切换引用的客户端方案，及独立导入/导出 Nikki 配置 JSON），所有 Nikki 成员、设备、网络参数修改绝不回写任何客户端方案。
- **彻底修复拉取/应用路由器配置污染客户端主订阅 URL**：
  - `RouterPullDialog` 默认关闭主用户快照覆写（`syncOwnerProject = false`），即使显式开启「主用户改用路由器拉取快照」，快照也仅保存在独立的 `nikki-workspace.json` 中，且自动通过 `preserveRealProviderUrls()` 保留参考客户端方案的真实 `https://` 订阅链接，杜绝 `carrier.local.invalid/inline-pulled` 或路由器内置路径污染客户端配置。
  - 隔离跨方案切换/拉取/删除/重置时的内存主载体 YAML 缓存（`nikkiCarrierYaml`），避免不同方案间串扰。
  - 补齐端到端隔离回归测试（`web/src/__tests__/app.test.tsx`，16 项 UI 闭环测试全通过）。

### 新增（OpenWrt 低内存路由器专版 `luci-app-mihomo-forge`）

- **精简前端与预压缩构建（`vite.router.config.ts`、`src/engine-router.mjs`、`web/src/router/`、`scripts/build-router.mjs`）**：
  - 以编译期常量 `__ROUTER_EDITION__` + 轻量纯 React Shims 彻底剔除 CodeMirror、Motion、Radix UI、`tailwind-merge`、PC 产物渲染与桌面 SSH 逻辑，构建期 `gzip -9` 预压缩并启用体积硬预算校验（首屏 `≤ 185 KB gz`、全站 `≤ 265 KB gz`）。
  - 收敛为 6 项扁平导航、显式「保存到路由器」防 SPI-NAND 磨损，节点缓存仅存于浏览器 `sessionStorage` 不落盘 `/overlay`。
- **原生 `uhttpd-mod-ucode` 零常驻内存后端（`router/ucode/`、`openwrt/luci-app-mihomo-forge/`）**：
  - 按请求执行、空闲 0 MB 常驻内存，支持 `.gz` 静态直出 + `ETag`/`304`；复用 LuCI `sysauth` + `ubus` ACL（`uci nikki write`）+ `X-Forge-Token` CSRF 双重鉴权。
  - 基于 `ucode-mod-rtnl` 与 `/proc` 零 fork 采集在线邻居与 RAM/ZRAM/Overlay/PPE 健康遥测；支持 `local-cache` 零流量刷新、`flock` + `GOGC=20 mihomo -t` 低内存预检，以及基于 `buildNikkiDeclarativeSpec()` 的声明式 5 阶段原子应用与滚动双快照回滚（`40/40` `ucode` 单元测试通过）。
- **版本同步**：全仓库（含 `openwrt/luci-app-mihomo-forge`）版本号统一同步至 `v1.3.3`。

## [1.3.2] — 2026-12-02

修复 **Nikki Mixin 叠层模式**配合远程主订阅（含自定义 `hosts` 与回环 DNS 端口）时，其余外部订阅命中 Fake-IP 或失效回环端口导致测速超时的问题，并在桌面端推送预检与一键回滚链路补齐完整闭环。

### 修复与增强

- **Nikki Mixin 动态 `hosts` / 回环 DNS 分流（`src/engine/08-nikki.mjs`）**：
  - `buildNikkiMixin()` 显式输出国内真实 DoH 的 `dns.proxy-server-nameserver` 与 `default-nameserver`，在 `yq` 叠合时立即覆盖远程主订阅残留的回环地址（如 `udp://127.0.0.1:7874`），防止其余订阅节点域名撞上 Fake-IP 或失效端口；`verifyNikkiConfig()` 同步增加 Mixin 顶层 `proxy-server-nameserver` 强断言。
  - `buildNikkiDeployScript()` 修复 `mixin_file_content` 未自动同步的问题（`mixin` 模式自动设 `'1'` 并补齐 `dns_proxy_server_nameserver_policy='0'` 保护项，`standalone` 模式自动设 `'0'`）。
  - `mixin` 模式自动安装幂等动态 Hook（`/etc/nikki/scripts/forge-mixin-hook.sh`）并安全挂接至 `/etc/init.d/nikki`（写入前均通过 `sh -n` 语法检查 + 同文件系统原子替换）：每次 Nikki 启动或远程主订阅自动更新时，实时读取当前 `dns.listen` 端口、自动将最新主订阅 `.hosts` 全部非 IP 域名写入 `dns.proxy-server-nameserver-policy` 指向本机监听端口（完整保留已有专属 DoH 策略），并自动保护 CNAME 目标不撞 Fake-IP，无需修改远程主订阅文件。
- **桌面端 SSH 预检与回滚闭环（`desktop/RouterSshService.cs`）**：
  - Mixin 模式远端 `mihomo -t` 预检同步执行动态 `hosts`/DNS `yq` 归一化后再验签，确保预检产物与线上运行时一致。
  - 推送前 `/tmp` 备份与一键回滚同步覆盖 `/etc/init.d/nikki` 与 `/etc/nikki/scripts/forge-mixin-hook.sh`。
- **版本同步**：全仓库版本同步至 `v1.3.2`。

## [1.3.1] — 2026-12-02

基于**极简黑白灰轻液态玻璃**设计语言全面重构前端工作台，新增**节点 Bento 卡片与 61 国/地区离线矢量国旗**、**规则集编辑与一键更换镜像源**、**曜石轻液态玻璃新应用图标**，彻底清理独立单网页版残留并统一以 Windows 桌面单文件 `MihomoForge.exe` 交付。

### 新增与增强

- **极简黑白灰轻液态玻璃 UI 重构**：
  - 全面转向扁平化高克制黑白灰浅/深双主题，采用单层微磨砂卡片与细微高光描边，取消多层毛玻璃嵌套与多余装饰元素，并通过 `DWMWA_CAPTION_COLOR` 与 Win11 原生窗口标题栏实时融色。
  - 升级极简可折叠无框侧边栏、单行清爽顶栏（`⌘K` 命令面板、`客户端 / Nikki 路由` 模式切换、浅/深主题 View Transitions 切换）以及贴合 Mihomo Forge 真实工作流的 64% / 36% 双列实用工作台首页。
- **节点探索 Bento 卡片视图与离线矢量国旗图标**：
  - 将「节点探索」改版为响应式多列 Bento 卡片网格（点击卡片一键复制节点名），并直接绑定外层 `<main>` 虚拟化滚动以彻底消除底部截断与双滚动条。
  - 修复引擎 YAML 1.2 字符串转义解码（完整支持 `\UXXXXXXXX`、`\uXXXX` 代理对与 `\xXX`）及旧缓存 `U0001F1ED...` 字符回填，内置 61 个离线内联 SVG 彩色国旗/地区图标（零外部请求），同步升级「策略分组 → 地区分组」矢量国旗展示。
- **规则集编辑与一键更换镜像源**：
  - 在「分流规则 → 规则集管理」抽屉补齐原有自定义规则集与订阅导入规则集（`imp_*`）的内联编辑入口，修改规则集名称时自动同步更新所有引用它的 `RULE-SET` 规则。
  - 新增「一键更换镜像源」能力（支持 `Fastly`、`jsDelivr`、`GitHub Raw`、`GHProxy` 与自定义前缀），一键切换内置规则集源并批量重写现有 GitHub / jsDelivr 规则集链接。
- **新应用图标、去单网页残留与版本同步**：
  - 重绘极简曜石质感轻液态玻璃应用图标（`desktop/Assets/app.svg`、7 尺寸 `desktop/Assets/app.ico` 与页面图标）。
  - 彻底移除独立离线单网页版（`dist/mihomo-forge.html`）的构建、校验、文档与发布残留，统一以 `MihomoForge.exe` + `SHA256SUMS.txt` 发布（`dist/index.html` 仅作为内部构建产物嵌入桌面 exe）。
  - 全仓库版本（引擎常量、`package.json`、`desktop/MihomoForge.Desktop.csproj`、示例工程、`docs/samples/` 与文档）同步至 `v1.3.1`。

## [1.3.0] — 2026-12-01

为 Windows 桌面版（`MihomoForge.exe`）打通与 OpenWrt + Nikki 路由器的 **SSH 双向安全通信闭环**，新增路由器健康体检、在线设备发现、现有配置无损往返拉取、5 阶段预检安全推送与一键回滚。

### 新增与增强

- **桌面端托管 SSH 双向通信与安全存储（`desktop/RouterConfigStore.cs`、`desktop/RouterSshService.cs`、`desktop/MainForm.cs`）**：
  - 引入纯托管 `SSH.NET`（`Renci.SshNet` `2026.0.1`），支持 `password`（含 keyboard-interactive 回退）、`none`（空密码，适配新刷机 OpenWrt）与 `key`（私钥 + 可选口令）三种认证；针对 OpenWrt Dropbear 无 `sftp-server` 的场景，采用分片 Base64 + `base64 -d` + `sha256sum` 校验传输配置，并严格校验 `profileFileName`（`^[a-zA-Z0-9._-]+\.ya?ml$`）与 `backupId` 格式。
  - 新增 Windows DPAPI（`DataProtectionScope.CurrentUser`）加密保存 `%LOCALAPPDATA%\MihomoForge\router-conn.dat` 路由器连接配置、凭据与 **TOFU（`SHA256:<base64>`）主机指纹**；解密凭据仅在 C# 内部使用，绝不回传前端或写入工程 JSON。
  - 在 `MainForm.cs` 注册 8 组 `_routerLock` 互斥保护的 `router-*` WebView2 消息，支持路由器体检（固件/内核/`mihomo`/`nikki`/`/overlay`/内存/硬件卸载）、单次 SSH 合并拉取 `/tmp/dhcp.leases` + `ip neigh` + `uci show dhcp/nikki` 在线设备、UCI 与激活配置拉取、**5 阶段事务推送**（`/tmp/mihomo-forge-backup/<backupId>/` 备份 → Base64+SHA256 暂存 → 远端 `mihomo -t` 预检失败立即中止且不修改线上文件 → 原子替换 + `APPLY_*` 可选应用与重载 → `nftables`/内存/日志实机回验）以及随时一键回滚。
- **Nikki 无损往返与逆向解析引擎（`src/engine/08-nikki.mjs`、`src/engine/09-nikki-pull.mjs`）**：
  - `buildNikkiConfig()` 与 `buildNikkiMixin()` 顶部新增单行无敏结构元数据注释 `# mihomo-forge-nikki-meta: <JSON>`（不含任何 URL/凭据/token/MAC）；`buildNikkiDeployScript()` 增加默认开启的 `APPLY_STATIC_DHCP`、`APPLY_FLOW_OFFLOAD`、`APPLY_UCI`、`APPLY_RESTART` 环境变量守卫，兼顾桌面端按需推送与手动执行 `sh nikki-deploy.sh`。
  - 新增零依赖 ESM 模块 `src/engine/09-nikki-pull.mjs`（导出 `parsePulledNikkiState()`）：支持基于 `# mihomo-forge-nikki-meta` 的无损往返还原与对外部手写 Nikki 配置的启发式解析，可叠加 `mixinYaml`、关联 `dhcpHosts` 补全设备主机名/MAC/`staticDhcp`、逆向还原成员 `importedProject` 并自动提取内联主载体 `proxies:` + `hosts:` + `dns:` 至内存 `carrierYaml`；新增 [tests/nikki-pull.test.mjs](tests/nikki-pull.test.mjs)（5 组测试，总计 `82` 项引擎单测全通过）。
- **Nikki 4 步工作台路由器交互与离线降级（`web/src/features/nikki/`）**：
  - 侧栏 Nikki 模式增加路由器连接状态胶囊，新增 `RouterConnectDialog.tsx`（连接配置 + TOFU 指纹确认 + 体检指标）、`RouterDevicePickerSheet.tsx`（在线/静态 DHCP/白名单设备筛选与一键导入）、`RouterPullDialog.tsx`（解析报告摘要 +「更新到当前 Nikki 工作台」或「另存为新本地方案」二选一）与 `RouterPushDialog.tsx`（5 阶段事务进度、预检中止保护、`nftables` 回验与「回滚到推送前」按钮）。
- **版本同步与文档更新**：
  - 全仓库版本号同步至 `1.3.0`，更新 [README.md](README.md)、[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/使用说明.md](docs/使用说明.md)、[desktop/README.md](desktop/README.md)、示例工程与 `docs/samples/`。

## [1.2.0] — 2026-12-01

新增 **Nikki 路由器与多人隔离模式**（面向 OpenWrt + Nikki / mihomo 单核多用户透明代理），支持纯设备白名单旁路、多用户节点池与分流链严格隔离、主载体 YAML 合体与回环 DNS 端口对齐、OpenWrt 一键部署脚本及 CLI 扩展。

### 新增与增强

- **Nikki 路由器多人隔离与多工程零冲突编译引擎（`src/engine/08-nikki.mjs`）**：
  - **双形态输出**：支持 `standalone`（`forge-nikki.yaml`，纯 `proxy-providers` 或合体本地/缓存主载体 YAML）与 `mixin`（`nikki-mixin.yaml`，配合 Nikki 远程主订阅在启动时由 `yq` 叠加多人规则与分组）。
  - **成员整套工程直接导入与零冲突编译（`compileMultiProfilePlan`）**：成员除手动分配订阅与 `simple` / `regions` / `cn-direct` / `global` / `gfw` / `direct` 预设外，支持携带 `importedProject`（`importMode: "full" | "providers-only"`、`sourceProfileId` / `sourceProfileName`）；引擎自动按 `u_<member.id>__<prov.id>` 与 `u_<member.id>__custom` 命名空间隔离重名订阅及自建节点、在 `full` 模式下为普通成员策略组加 `[<成员>] ` 前缀并重映射 `proxies:` 与 `sub-rules` 目标，对相同 `(behavior, format, url)` 的 `rule-providers` 自动共享去重（冲突时按 `u_<member.id>__<rpName>` 隔离并重映射 `RULE-SET`），并跨成员汇总 `extraHosts` / `extraProxyDns`。
  - **严格多人隔离模型（`project.nikki`）**：主用户（`owner`）复用工程现有地区组、自定义组与规则链；策略组禁止输出 `include-all: true` / `include-all-providers: true`，顶层 `rules` 按「共享 `extraProxyDns` 防回环直连 → 成员 `SUB-RULE,(SRC-IP-CIDR,...),user_<id>` → `MATCH,DIRECT/REJECT` 兜底」顺序生成并共用 `rule-providers`。
  - **主载体回环 DNS 端口对齐与路由器低内存预设**：自动将主载体中的回环 `proxy-server-nameserver`（如 `udp://127.0.0.1:7874`）拆分为 `proxy-server-nameserver-policy` 并改写为 `udp://127.0.0.1:<dnsListenPort>`（默认 `1053`），保留合并 `hosts` 与非 IP CNAME 解析策略；默认使用 `tproxy`、关闭 IPv6 防双栈漏匹、启用 `geodata-loader: memconservative` 与 `find-process-mode: off`，并支持切换 `redirect-tun`。
  - **幂等 OpenWrt 部署脚本（`nikki-deploy.sh`）**：自动按需写入静态 DHCP、关闭 `flow_offloading` / `flow_offloading_hw` 硬件卸载、配置纯白名单 `lan_access_control`、设置 Nikki Mixin 防覆盖项与国内 `geoip_mmdb_url` 镜像并输出 `nft` 核验结果。
  - **规范化、校验与静态自检**：新增 `normalizeNikkiConfig()`（嵌套 `.nikki` 自动剥离防递归）、`verifyNikkiConfig()` 与成员 `importedProject` 规则/节点校验、多成员 `carrierProvider` 软降级告警、IPv4/CIDR/MAC 冲突、端口范围及直连 GitHub 规则集超时风险校验（`tests/nikki.test.mjs`），未启用 Nikki 时对 `v1.1.0` 工程保持 100% 向后兼容。
- **双模式工作台（`客户端` ↔ `Nikki 路由`）、CLI 与示例工程**：
  - 侧边栏新增「客户端 / Nikki 路由」模式切换器：`客户端`模式保持 5 视图与 4 路客户端导出不打扰；切入`Nikki 路由`模式即切换为 4 步专属路由器控制台（`成员与方案` · `设备与白名单` · `路由与网络` · `生成与部署`，`web/src/features/nikki/`），支持一键从本地保存方案导入（含 `同步最新`）或导入外部 `.json`，并在 `NikkiExportView.tsx` 专注预览 `Nikki 配置` 与 `部署脚本` 及执行桌面端 `mihomo -t` 验签。
  - CLI 新增 `--nikki`（额外写入 `forge-nikki.yaml` 或 `nikki-mixin.yaml` 及 `nikki-deploy.sh`）与 `--carrier-file <path>`（合体本地主载体 YAML），新增脱敏示例工程 [examples/project.nikki.sample.json](examples/project.nikki.sample.json)。

## [1.1.0] — 2026-11-29

新增对标准 JSON 格式 Clash 订阅、节点专属 DoH/DoT 策略共存（`extraProxyDns`）以及 `anytls` 协议的完整支持，并完善相关文档与交互细节。

### 新增与增强

- **JSON 格式 Clash 订阅全链路适配**：
  - 节点解析、订阅结构探测（`parseClashYamlNodes`、`looksLikeClashYamlNodes`、`extractNodeNamesFromText`、`inspectSubscriptionPayload`）以及订阅规则导入（`parseImportedRules`）均原生支持标准 JSON 订阅文档，无需手动转写为 YAML。
- **节点专属 DoH/DoT 策略与多订阅 DNS 共存（`extraProxyDns`）**：
  - 自动识别订阅 `dns.proxy-server-nameserver` / `nameserver` / `proxy-server-nameserver-policy` 中的非公共加密 DNS（内置常见公共 DNS 域名防误报过滤，如阿里云 DNS、DNSPod、Cloudflare、Google、Quad9、AdGuard），并在订阅拉取后显示「⚡ 专属 DNS · N 条」徽标。
  - 支持在订阅卡片一键「同步专属 DNS / 刷新专属 DNS」，并在订阅编辑抽屉新增「节点专属 DNS 策略」卡片（支持从拉取缓存同步、折叠式手动新增、单条删除与一键清空）。
  - 在 `forge-override.js` 主订阅覆写脚本与 `forge-config.yaml`（`mihomo` 预设）中自动将 `extraProxyDns` 合并至 `dns.proxy-server-nameserver-policy`（无损保留并优先尊重主订阅原有策略，可与 `extraHosts` / 回环 DNS 主订阅并行生效）、按需补齐纯 IP `default-nameserver`，并在 `rules` 头部去重写入 `DOMAIN,<doh-host>,DIRECT` 防回环直连规则。
- **`anytls` 协议完整支持**：
  - 自建节点表单、工程校验（必填 `password`）与分享链接批量导入现支持 `anytls://` 链接及 Clash JSON / YAML 节点，自建节点扩展至 **9 种协议**。
- **文档、示例产物与交互细节完善**：
  - 更新 [README.md](README.md)、[docs/使用说明.md](docs/使用说明.md)、[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[desktop/README.md](desktop/README.md) 与 `docs/samples/` 示例产物。
  - 修复校验错误跳转定位（补全 `extraProxyDns` 跳往「概览与订阅」页）并更新导入提示文案以反映 JSON 订阅与 `anytls://` 支持。

## [1.0.0] — 2026-11-26

Mihomo Forge 首个公开正式版本，提供面向 mihomo 内核（兼容 Clash Verge Rev 与 FlClash）的 Windows 原生多订阅配置聚合工作台、ESM 配置引擎与 CLI 工具。

### 核心能力

- **三层现代化工程架构**：
  - **核心配置引擎 & CLI**（`src/engine/`、`src/cli.mjs`）：纯函数、无 DOM 耦合的 7 模块 ESM 引擎，支持工程规范化、防环与正则校验、完整配置（`forge-config.yaml`）、Merge 扩展（`forge-merge.yaml`）、Script（`forge-script.js`）以及主订阅覆写脚本（`forge-override.js`）生成。
  - **Material 3 莫奈动态色彩工作台**（`web/`）：基于 React 19 + TypeScript + Vite + Tailwind CSS v4 + Radix UI + Motion + TanStack Virtual + CodeMirror 6 构建；支持 8 套莫奈种子预设、自定义拾色器、浅色/深色/跟随系统三态切换、Motion 弹性过渡与 `Ctrl+K` 全局命令面板。
  - **Windows 原生桌面宿主**（`desktop/`，`.NET 10` `net10.0-windows`）：WinForms + WebView2 单文件应用，支持 Win11 `DWMWA_CAPTION_COLOR` 标题栏实时融色、本机 `workspace.json` 与 `node-cache.json` 持久化（含 5 份 `.bak` 滚动备份）、并发订阅拉取、`verge-mihomo.exe` / `FlClashCore.exe` 双内核 `-t` 真机校验与原子覆盖导出。
- **多订阅聚合、主订阅覆写与自建节点**：
  - 支持多代理订阅聚合、`ss`/`vmess`/`vless`/`trojan`/`hysteria2`/`tuic`/`socks5`/`http` 自建节点（含分享链接、Base64 与 Clash YAML 批量导入，以及 `dialer-proxy` 前置链式代理与 `advanced` 扩展字段）。
  - 支持主订阅覆写模式（`carrierProvider`）与多份自定义 `hosts` 订阅合并（`extraHosts`）：完整保留主订阅原有 `hosts` / `dns` / `fake-ip-filter` / `proxies`，并在检测到回环 `proxy-server-nameserver` 时动态拆分 `dns.proxy-server-nameserver-policy`。
- **真实节点池、策略分组与 Go RE2 正则助手**：
  - 15 个内置地区组（默认启用前 7 个，支持自由排序与自定义正则）+ 自定义策略组（`select` / `url-test` / `fallback` / `load-balance`），提供左右分屏实时节点命中预览、失效引用自动清理/手动移除与全分组离线分类模拟。
  - 可视化 Go RE2 正则助手（关键词与组合拼接双模式），实时拦截 lookaround 与反向引用等不兼容语法。
- **万级分流规则工作台与智能导入**：
  - 高性能分页浏览（`30/50/100/200` 条/页）、`#行号` 精准跳转、基于规则实例 `uid` 的稳定多选（调序或插行后勾选始终跟随原规则）、多种插入位置选择（所选前后/顶部/`MATCH` 前/指定行号前后）、一键去重、被遮蔽规则清理及跨页高亮测试定位。
  - 支持 **8 层智能分组映射**导入完整或纯 `rules:` 订阅（兼容 `RULE-SET ... no-resolve` 与已定义规则集复用），并支持 Subconverter INI（`ruleset=...`）/ Mihomo YAML / URL 列表**批量导入规则集**。
- **面向开源发布的术语清理**：统一界面与文档文案（移除特定服务商缩写、隐私示例域名与内部开发代号），新增 MIT 开源协议（[LICENSE](LICENSE)）。
