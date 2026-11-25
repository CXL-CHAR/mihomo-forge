# 变更记录

版本规则（遵循语义化版本）：**破坏性变更升 major，功能新增升 minor，修复与调优升 patch**。技术架构与工程规范详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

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
