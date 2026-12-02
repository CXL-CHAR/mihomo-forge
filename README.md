# Mihomo Forge

面向 **mihomo 内核**（兼容 **Clash Verge Rev** 与 **FlClash**）的 Windows 原生多订阅配置工作台。基于 **.NET 10 WinForms + WebView2** 与 **React 19 + TypeScript + Tailwind CSS v4 + 极简黑白灰轻液态玻璃设计系统**构建，将多份 YAML/JSON 代理订阅（含自定义 `hosts` 与节点专属 DoH 订阅）及 9 种协议自建节点聚合到一个配置面板中，输出可校验、可覆写的完整配置或扩展脚本。

> **当前版本：v1.3.2** · 技术架构与工程规范见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · 用户指南见 [docs/使用说明.md](docs/使用说明.md) · 更新日志见 [CHANGELOG.md](CHANGELOG.md)。

---

## 核心特性

- **极简黑白灰轻液态玻璃桌面工作台（v1.3.1 UI 焕新）**：
  - **浅/深双主题轻液态玻璃视觉体系**：扁平化高克制黑白灰无彩色板搭配单层微磨砂卡片与细微高光描边，支持浅色 / 深色 / 跟随系统与 View Transitions 圆形扩散切换，并通过 `DWMWA_CAPTION_COLOR` 与 Win11 原生窗口标题栏实时融色。
  - **双模式工作台（`客户端` ↔ `Nikki 路由`）& `Ctrl+K` 命令面板**：左侧可折叠极简无框导航支持一键切换模式——「客户端」模式保留清爽的 5 大视图（`概览与订阅 · 节点探索 · 策略分组 · 分流规则 · 生成与部署`），节点池采用响应式多列 Bento 卡片并内置 61 国/地区离线矢量国旗图标；切入「Nikki 路由」专属控制台即切换为 4 步部署流（`成员与方案 · 设备与白名单 · 路由与网络 · 生成与部署`），配合多方案管理（Profiles）与规则集内联编辑 / 一键更换镜像源。
- **Nikki 路由器多人隔离与桌面 SSH 双向同步（v1.2.0 ~ v1.3.0）**：
  - 面向 **OpenWrt + Nikki（mihomo 单核）** 家庭/宿舍路由器透明代理：支持按成员一键从本地方案导入或导入工程 `.json`（可选 `full` 完整方案或 `providers-only` 仅订阅），引擎自动完成重名订阅/自建节点/策略组零冲突命名隔离与 `rule-providers` 共享去重，并生成 `lan_access_control` 纯白名单（未登记设备 100% 旁路直连）与 `SUB-RULE` 隔离分流链（禁止 `include-all` / `include-all-providers` 跨成员串流）。
  - 支持 **`standalone` 单文件**（`forge-nikki.yaml`，支持导入/缓存主载体 YAML 一键合体并自动将 `127.0.0.1:7874` 等回环 DNS 端口改写对齐至 `dnsListenPort`）与 **`mixin` 混入**（`nikki-mixin.yaml`）两种输出形态，以及幂等 OpenWrt 部署脚本 `nikki-deploy.sh`。
  - **桌面版直接 SSH 闭环（v1.3.0 新增）**：`MihomoForge.exe` 内置托管 `SSH.NET`（Dropbear 兼容分片 Base64+SHA256 传输、DPAPI 本机加密保存凭据、TOFU SHA256 指纹校验），支持**实时发现路由器在线设备**、**无损拉取当前路由器 Nikki 配置继续编辑**（`09-nikki-pull.mjs`）、**5 阶段远端 `mihomo -t` 预检安全推送**与**一键回滚**。
- **多订阅聚合、主订阅覆写、`hosts` 与专属 DNS 共存**：
  - 完整兼容 **YAML 与 JSON 格式 Clash 订阅**，支持 `ss`/`vmess`/`vless`/`trojan`/`hysteria2`/`tuic`/`anytls`/`socks5`/`http` 共 **9 种协议**自建节点（含 `anytls://` 分享链接 / Base64 / Clash JSON & YAML 批量导入及 `dialer-proxy` 前置链式代理）。
  - **主订阅覆写模式（`forge-override.js`）**：无损保留主订阅自带的 `hosts`、`dns`、`fake-ip-filter` 与原节点，按当次 `hosts` 动态写入 `dns.proxy-server-nameserver-policy` 并合并 `providers[].extraHosts`；同时支持一键同步其余订阅的**节点专属 DoH/DoT（`providers[].extraProxyDns`）**，按需补齐 `default-nameserver` 并在规则头部去重写入 `DOMAIN,<doh-host>,DIRECT`，实现自定义 `hosts` 主订阅与专属 DoH 订阅无损共存、避免落入 Fake-IP 超时或解析死循环。
- **真实节点池实时联动 & 分屏策略组调试**：
  - 桌面端内置 **C# 并发订阅拉取**（支持跟随系统代理 / 直连 / 自定义代理及 `Subscription-Userinfo` 流量与到期解析）。
  - 15 个内置地区组与自定义分组（`select` / `url-test` / `fallback` / `load-balance`）实时展示命中节点，支持失效引用自动清理与手动取消；自定义分组提供**左右分屏实时节点命中抽屉**，联动 Go RE2 正则助手直接使用真实节点测试。
- **万级分流规则工作台 & 批量规则集导入**：
  - 支持 `30/50/100/200` 条/页分页浏览、关键词与 `#行号` 跳转、来源/目标筛选、基于规则实例的稳定勾选（调序/增删行后勾选始终跟随原规则）、多种插入位置选择、一键去重与被遮蔽规则清理，以及本地测试器跨页高亮定位。
  - 支持 **8 层智能分组自动映射**导入 Clash YAML / JSON 订阅规则，以及直接粘贴 Subconverter INI（`ruleset=...`）、Mihomo YAML 或 URL 列表**批量导入规则集**。
- **语法高亮预览 & 双内核真机校验**：
  - 集成 CodeMirror 6 多标签语法高亮产物查看器与大量冲突提醒自动折叠。
  - 桌面端支持自动探测并调用本机 `verge-mihomo.exe` 与 `FlClashCore.exe` 执行 `-t` 真机校验，并在 `.bak` 滚动备份（最多 5 份）保护下原子覆盖导出。

---

## 快速开始

### 方式一：直接使用桌面版（Windows x64）

1. 确保本机已安装 **.NET 10 Desktop Runtime** 与 **WebView2 Runtime**（Windows 11 通常自带 WebView2）。
2. 从源码构建或获取 Release 中的 `MihomoForge.exe`，工程与多方案自动持久化于 `%LOCALAPPDATA%\MihomoForge\workspace.json`。
3. 完整配置教程、三路客户端导入方法与常见问答见 [docs/使用说明.md](docs/使用说明.md)。

### 方式二：从源码构建与开发

```powershell
# 安装前端与测试依赖
npm install

# 前端 Vite 热更新开发
npm run dev

# 构建桌面版内嵌前端资源（生成内部构建产物 dist/index.html，桌面 exe 打包前必需）
npm run build

# 一键全量验收（TypeScript 检查 + Vite 构建与产物校验 + 引擎单测 + Vitest UI 测试 + CLI 示例校验）
npm run verify

# 单独运行 CLI
node src/cli.mjs gen --sample --full -o out
node src/cli.mjs check examples/project.sample.json

# Nikki 路由器多人模式 CLI 导出（可选 --carrier-file 合体本地主载体 YAML）
node src/cli.mjs check examples/project.nikki.sample.json
node src/cli.mjs gen examples/project.nikki.sample.json --nikki -o out
node src/cli.mjs gen examples/project.nikki.sample.json --nikki --carrier-file carrier.yaml -o out

# 构建并发布 .NET 10 Windows x64 单文件桌面 exe（发布前须先运行 npm run build）
dotnet publish desktop/MihomoForge.Desktop.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o desktop/publish
pwsh -File desktop/smoke.ps1
```

---

## 文档导航

| 文档 | 说明 |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 系统分层架构、核心数据模型、WebView2 通信协议与工程开发规范 |
| [docs/使用说明.md](docs/使用说明.md) | 双模式工作台指南（客户端 5 视图 + Nikki 路由 4 步控制台）、导入路线与 FAQ |
| [desktop/README.md](desktop/README.md) | `.NET 10` WebView2 桌面宿主构建、发布、运行时与目录说明 |
| [CHANGELOG.md](CHANGELOG.md) | 版本发布与变更记录 |

---

## 目录结构

```
src/         engine.mjs · engine/*.mjs（9 模块纯 ESM 配置引擎）· cli.mjs（命令行工具）
web/         React 19 + TypeScript + Tailwind CSS v4 + 极简黑白灰轻液态玻璃前端工作台源码
desktop/     .NET 10 WinForms + WebView2 + SSH.NET 桌面宿主源码与发布脚本
examples/    示例工程配置（project.sample.json · project.nikki.sample.json）
tests/       引擎与 CLI 单元测试（tests/engine.test.mjs · tests/nikki.test.mjs · tests/nikki-pull.test.mjs + fixtures）
scripts/     构建产物校验脚本（verify-dist.mjs）
docs/        架构规范 · 使用说明 · CLI 示例输出样本（docs/samples/）
```

## 安全提醒

订阅 URL 中的 token 与自建节点密码 / UUID / Reality 密钥均属于敏感凭据：**切勿将包含真实订阅链接的 `forge-config.yaml`、`forge-merge.yaml`、`forge-override.js`、`forge-nikki.yaml`、`nikki-mixin.yaml`、`nikki-deploy.sh`、工程 JSON 或 `workspace.json` 上传至公开仓库或公开发布**。如不慎泄露，请立即在对应服务面板重置订阅链接。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
