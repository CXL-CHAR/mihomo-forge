# Mihomo Forge 服务端部署指南（全量扁平化聚合 + 独立 Nikki 工程 + 每日定时更新）

本服务端基于 `src/engine/` 纯函数引擎扩展，在服务器侧统一拉取上游订阅，自动汇总 `hosts`（并安全展开域名别名）与节点专属 DoH，将所有节点扁平化写入顶层 `proxies:` 并由服务端预分类写入 `proxy-groups:`，经 `mihomo -t` 真机校验通过后原子发布，供手机、电脑、OpenWrt Nikki 路由器等终端直接拉取。

支持两类独立工程与订阅输出：
- **客户端工程** (`data/project.json`) → 输出 `mihomo.yaml`（通用 Mihomo / Clash Verge / FlClash 客户端）
- **Nikki 专用工程** (`data/nikki-project.json`) → 输出 `nikki.yaml`（OpenWrt Nikki 路由器多人隔离单文件配置，支持直接导入 v1.3.4 桌面端导出的 `mihomo-forge-nikki.json` 或独立 `nikki-workspace.json`）

## 1. 快速部署（Docker Compose）

1. 准备配置与数据目录：

```bash
cp .env.example .env
mkdir -p data
# 将桌面端导出的客户端工程放到 data/project.json（也可启动后在 Web 控制台导入）
cp /path/to/mihomo-forge-client.json data/project.json
# 可选：将桌面端导出的 Nikki 完整工程放到 data/nikki-project.json（也可在 Web 控制台导入）
cp /path/to/mihomo-forge-nikki.json data/nikki-project.json
```

2. 生成高熵随机 Token 并填入 `.env`：

```bash
openssl rand -hex 24   # 填入 SUB_TOKEN
openssl rand -hex 24   # 填入 ADMIN_TOKEN
```

3. 启动容器：

```bash
docker compose up -d --build
docker compose logs -f
```

容器启动后会自动执行首次构建（拉取全部订阅 → 跨目标 URL 去重 → 扁平化整合 → `mihomo -t` 真机校验 → 流式预压缩 `.gz` → 原子发布至 `data/published/`），之后每天按 `SCHEDULE_TIME`（默认凌晨 `04:00`，时区 `Asia/Shanghai`）自动更新。

## 2. 裸机 Node.js 部署（1 GB 低内存 VPS 推荐）

需要 **Node.js >= 20**（推荐 Node 22）及系统 PATH 中的 `mihomo` 二进制：

```bash
npm ci --omit=dev
export SUB_TOKEN="$(openssl rand -hex 24)"
export ADMIN_TOKEN="$(openssl rand -hex 24)"
export BUILD_TARGETS="mihomo,nikki"
export LOG_LEVEL="error"
npm run server
```

如需配合系统 `crontab` 做单次构建，可执行 `npm run server:once`。

## 3. HTTPS 反向代理与双域名隔离（生产必配）

生成的订阅文件包含所有上游真实节点凭据，**切勿通过明文 HTTP 暴露到公网**。`docker-compose.yml` 默认仅监听 `127.0.0.1:8080`，建议前置 Caddy 自动签发 HTTPS 证书并关闭 `/sub/` 路径日志；支持将订阅域名（`sync.yourdomain.com`）与控制台域名（`mihomo.yourdomain.com`）分离并配置 `SUB_PUBLIC_ORIGIN`。

## 4. 终端订阅链接与管理接口

将 `<SUB_TOKEN>` 替换为 `.env` 中的值：

| 终端场景 | 订阅链接 | 工程来源 | 说明 |
|---|---|---|---|
| **通用客户端（Clash Verge / FlClash / Mihomo）** | `https://sync.yourdomain.com/sub/<SUB_TOKEN>/mihomo.yaml` | `data/project.json` | 完整 DNS、Sniffer、`hosts` 展开、专属 DoH 防回环规则，默认 `log-level: error` |
| **OpenWrt / Nikki 路由器** | `https://sync.yourdomain.com/sub/<SUB_TOKEN>/nikki.yaml` | `data/nikki-project.json` | 扁平化零 `proxy-providers`、低内存 `geodata-loader: memconservative`、`[用户名] ` 前缀严格多人隔离、`SUB-RULE` + `sub-rules` |

### Web 控制台与管理接口

访问 `https://mihomo.yourdomain.com/admin` 并输入 `ADMIN_TOKEN` 即可管理：
- **客户端工程**：可视化管理订阅源、分流规则/规则集、地区组/自建策略组/自建节点、导入导出 `project.json`。
- **Nikki 路由器工程**：独立导入 Mihomo Forge v1.3.4+ 导出的 `mihomo-forge-nikki.json`（完整单文件）或 `nikki-workspace.json`，查看成员与设备隔离摘要并一键发布 `nikki.yaml`。

CLI / API 调用示例：
- `GET /healthz`：无鉴权健康检查
- `GET /admin/status`：查看运行状态、内存占用、订阅链接与最近构建结果
- `GET / PUT /admin/project[?refresh=1]`：读写客户端工程 `project.json`
- `GET / PUT / DELETE /admin/nikki-project[?refresh=1]`：读写或清除 Nikki 专用工程 `nikki-project.json`
- `POST /admin/refresh`：立即手动全量刷新

## 5. 防断网容错说明

- **单源快照降级**：每次某上游订阅拉取成功后自动缓存紧凑解析快照至 `data/cache/`。若次日某机场返回 401/403/502 或超时，自动降级复用上次成功快照，并在 `meta.json` 与 `WEBHOOK_URL` 中告警。
- **跨目标 URL 去重**：当 `project.json` 与 `nikki-project.json` 引用相同上游订阅 URL 时，单轮构建仅拉取一次并共享紧凑解析结果，降低网络耗时与 V8 堆内存峰值。
- **内核预检门禁**：每个目标 YAML 均需通过 `mihomo -t`（带 `GOMEMLIMIT=256MiB` 硬上限）校验后才会原子替换上线。
