# ============================================================
# Mihomo Forge Server — 多架构低内存 Docker 镜像（Node 22 + Linux Mihomo）
# ============================================================
FROM node:22-alpine AS base

ARG TARGETARCH=amd64
ARG MIHOMO_VERSION=v1.19.10

RUN apk add --no-cache ca-certificates curl gzip tzdata \
 && ARCH="${TARGETARCH:-amd64}" \
 && case "${ARCH}" in \
      amd64|x86_64) MIHOMO_ARCH="amd64-compatible" ;; \
      arm64|aarch64) MIHOMO_ARCH="arm64" ;; \
      *) echo "Unsupported arch: ${ARCH}" && exit 1 ;; \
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

RUN mkdir -p /data /app/data /app/published \
 && chown -R node:node /app /data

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

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'curl -fsS "http://127.0.0.1:${PORT:-8080}/healthz"' || exit 1

CMD ["node", "--max-old-space-size=256", "server/index.mjs"]
