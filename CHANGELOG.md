# 变更记录

版本规则（遵循语义化版本）：**破坏性变更升 major，功能新增升 minor，修复与调优升 patch**。技术架构与工程规范详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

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
