# ============================================================
# Mihomo Forge Server — 多架构低内存 Docker 镜像（Node 22 + Linux Mihomo）
# ============================================================
FROM node:22-alpine AS base

ARG TARGETARCH
ARG MIHOMO_VERSION=v1.19.10

RUN apk add --no-cache ca-certificates curl gzip tzdata \
 && case "${TARGETARCH}" in \
      amd64) MIHOMO_ARCH="amd64-compatible" ;; \
      arm64) MIHOMO_ARCH="arm64" ;; \
      *) echo "Unsupported arch: ${TARGETARCH}" && exit 1 ;; \
    esac \
 && curl -fsSL "https://github.com/MetaCubeX/mihomo/releases/download/${MIHOMO_VERSION}/mihomo-linux-${MIHOMO_ARCH}-${MIHOMO_VERSION}.gz" \
    -o /tmp/mihomo.gz \
 && gunzip /tmp/mihomo.gz \
 && mv /tmp/mihomo /usr/local/bin/mihomo \
 && chmod +x /usr/local/bin/mihomo \
 && mihomo -v

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY server ./server
COPY examples ./examples

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data \
    PROJECT_PATH=/data/project.json \
    NIKKI_PROJECT_PATH=/data/nikki-project.json \
    BUILD_TARGETS=mihomo,nikki \
    LOG_LEVEL=error \
    MIHOMO_BIN=/usr/local/bin/mihomo \
    MIHOMO_MEM_LIMIT=256MiB \
    MIHOMO_GOGC=50 \
    FETCH_CONCURRENCY=1 \
    SCHEDULE_TIME=04:00 \
    TZ=Asia/Shanghai

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "--max-old-space-size=256", "server/index.mjs"]
