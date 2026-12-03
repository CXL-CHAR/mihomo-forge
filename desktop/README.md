# Mihomo Forge 桌面版（Windows x64 · .NET 10 + WebView2）

将前端工作台以嵌入式资源打包为 **`.NET 10`（`net10.0-windows`）WinForms + WebView2** 原生单文件 exe：固定本地虚拟域名 `https://app.local/`，工程配置、订阅拉取与节点缓存全部保留在本机。

## 文件清单

| 文件 | 作用 |
|---|---|
| `MihomoForge.Desktop.csproj` | `.NET 10` WinForms + WebView2 + `SSH.NET` 项目文件（产品版本 `1.3.3`） |
| `Program.cs` | 入口：解析 `--smoke`、检测 WebView2 Runtime、启动主窗体与退出码处理 |
| `AppHost.cs` | 解包内嵌 HTML 到 `%LOCALAPPDATA%\MihomoForge\app-<version>\`（失败回退 `%TEMP%`）并映射到 `https://app.local/` |
| `MainForm.cs` | WebView2 初始化、前后端消息路由（含 `_routerLock` 保护的 `router-*` SSH 分发）、窗体底色与 Win11 `DWMWA_CAPTION_COLOR` 标题栏融色 |
| `WorkspaceStore.cs` | 本机工作区存储（`workspace.json` / 独立 `nikki-workspace.json` / `node-cache.json` / 最多 5 份 `.bak` 滚动备份 / 原子写入） |
| `RouterConfigStore.cs` | 路由器 SSH 配置、凭据与 TOFU SHA256 指纹的本机 DPAPI（`CurrentUser`）加密存储（`router-conn.dat`），绝不向前端回传明文秘钥 |
| `RouterSshService.cs` | 基于纯托管 `SSH.NET` 的路由器双向通信（密码/空密码/私钥认证、Dropbear 兼容分片 Base64+SHA256 传输、体检、设备发现、拉取、5 阶段预检推送与回滚） |
| `SubscriptionFetcher.cs` | 并发 HTTP/HTTPS 订阅拉取（并发限流 3、代理模式、15s 超时、4 MB 上限、`Subscription-Userinfo` 解析） |
| `MihomoVerifier.cs` | 自动探测并调用 `verge-mihomo.exe -t -d -f` 与 `FlClashCore.exe -t -c` 真机校验 |
| `ConfigExporter.cs` | 记住目标路径并先备份后原子覆盖导出 `.yaml` / `.yml` / `.js` |
| `SmokeConsole.cs` | `--smoke` 模式下把 UTF-8 中文自检日志回接调用方控制台 |
| `publish.ps1` / `smoke.ps1` | 一键打包单文件 exe 与 `--smoke` 冒烟自检脚本 |

## 环境要求

- **构建**：`.NET 10 SDK` + Windows 10/11 x64（构建前须在仓库根目录运行 `npm run build`）。
- **运行**：
  - **.NET 10 Desktop Runtime（x64）**：<https://dotnet.microsoft.com/download/dotnet/10.0>（框架依赖单文件模式必须）。
  - **Microsoft Edge WebView2 Runtime（Evergreen x64）**：Windows 11 通常自带；缺失时启动会给出中文提示与安装链接 <https://developer.microsoft.com/microsoft-edge/webview2/>。

## 构建与发布

```powershell
# 1) 构建内嵌前端包（修改 web/ 或 src/engine/ 后必跑，否则 exe 仍使用旧页面）
npm run build

# 2) 构建 Debug/Release 程序集
dotnet build desktop/MihomoForge.Desktop.csproj -c Release

# 3) 发布 Windows x64 框架依赖单文件 exe（等价于 pwsh -File desktop/publish.ps1）
dotnet publish desktop/MihomoForge.Desktop.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o desktop/publish
```

- **产物路径**：`desktop/publish/MihomoForge.exe`（由 `pwsh -File desktop/publish.ps1` 构建单文件 exe，不纳入 Git 版本控制）。
- 如需免装 .NET 运行时的完全自包含分发包，可改传 `--self-contained true`（体积约 101 MB）。

## 自检（`--smoke`）

> `MihomoForge.exe` 是 WinExe（GUI 子系统），PowerShell 直接执行不会等待其结束，请使用 `desktop/smoke.ps1`（内部通过 `Start-Process -Wait` 捕获输出与退出码）。

```powershell
pwsh -File desktop/smoke.ps1
```

正常桌面会话下将隐藏启动窗口、映射 `https://app.local/index.html`、读取 `#app-version`（`v1.3.3`）并退出 `0`。若在部分无交互桌面权限的隔离终端/容器环境中运行，`CoreWebView2` 创建 HWND 可能触发 `0x80070578`，请在普通 Windows 桌面会话运行自检或直接双击启动。

## 本机数据位置与安全行为

| 路径 | 用途 |
|---|---|
| `%LOCALAPPDATA%\MihomoForge\workspace.json` | 多方案客户端配置、工程草稿、界面主题与拉取代理设置 |
| `%LOCALAPPDATA%\MihomoForge\nikki-workspace.json` | 独立保存的 Nikki 路由器配置（成员、设备、网络参数、只读引用的客户端方案 ID 及可选路由器拉取快照），与客户端工程完全解耦 |
| `%LOCALAPPDATA%\MihomoForge\node-cache.json` | 各机场订阅节点、`hosts`、专属 DNS 与流量元数据缓存 |
| `%LOCALAPPDATA%\MihomoForge\router-conn.dat` | Windows DPAPI（`CurrentUser`）加密的路由器 SSH 连接配置、可选凭据与 TOFU SHA256 主机指纹（明文绝不回传前端或写入工程 JSON） |
| `%LOCALAPPDATA%\MihomoForge\backups\` | 覆盖导出前的历史快照（同一目标文件最多保留 5 份 `.bak`） |
| `%LOCALAPPDATA%\MihomoForge\mihomo-path.txt` | 记忆的内核 exe 路径 |
| `%LOCALAPPDATA%\MihomoForge\export-path.txt` | 记忆的一键覆盖导出目标路径 |
| `%LOCALAPPDATA%\MihomoForge\app-<ver>\index.html` | exe 启动解包的前端页面（哈希一致时跳过重写） |
| `%LOCALAPPDATA%\MihomoForge\WebView2\` | 固定 Origin `https://app.local/` 下的浏览器缓存目录 |

- **窗口与标题栏**：默认 `1280×900`（最小 `960×640`，PerMonitorV2 高 DPI）；接收前端 `theme-change` 消息实时同步深浅色与 `DWMWA_CAPTION_COLOR` 表面色。
- **网络与外链安全**：`AreDevToolsEnabled = false`；所有非 `https://app.local/` 跳转与新窗口弹窗均交由系统默认浏览器打开，不在壳内加载远程网页。
- **SmartScreen**：未签名 exe 首次打开如遇 SmartScreen 提示，点「更多信息 → 仍要运行」即可。
