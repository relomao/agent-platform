# 多阶段构建：同一镜像可经 ROLE 切换运行 API / Worker / migrate。
# 运行：
#   docker build -t agent-platform .
#   docker run -e ROLE=api     -p 3001:3001 agent-platform   # API (HTTP + SSE)
#   docker run -e ROLE=worker             agent-platform     # Worker (消费队列)
#   docker run -e ROLE=migrate            agent-platform     # 一次性数据库迁移
#
# 基础镜像用 node:22-slim（Debian / glibc）：Prisma 5.22 查询引擎在 glibc + OpenSSL 3 下最稳定，
# 避免 Alpine(musl) 上引擎加载 / OpenSSL 版本兼容问题（libssl1.1 在 Alpine 新版本已无兼容包）。

# ---------- 构建阶段 ----------
FROM node:22-slim AS builder
WORKDIR /app

# 安装与仓库 packageManager 字段一致的 pnpm 版本
RUN npm install -g pnpm@11.20.0

# pnpm 11 在 Docker / CI（无 TTY）中会因未授权构建脚本而交互式卡住，设 CI=true 走非交互模式
ENV CI=true

# 构建期也需要 OpenSSL（Prisma 引擎加载），以及用于 apt 的基础工具
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# 先拷依赖清单，最大化利用层缓存
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/api/package.json apps/api/package.json

# 依赖 allowBuilds（见 pnpm-workspace.yaml）批准 esbuild/prisma/@nestjs/core 等构建脚本
RUN pnpm install --frozen-lockfile

# 再拷源码并构建：先生成 Prisma client（api 的 tsc 编译依赖其类型），再 build core 与 api
COPY . .
RUN pnpm --filter @agent-platform/api db:generate \
  && pnpm --filter @agent-platform/core build \
  && pnpm --filter @agent-platform/api build

# ---------- 运行阶段 ----------
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

# Prisma 5.22 查询引擎依赖 OpenSSL（Debian slim 默认未安装）
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# 复制整个已构建的 monorepo。
# 说明：pnpm workspace 的软链在 builder 阶段已解析，整体复制最稳妥；
# 若追求更小镜像，可改用 `pnpm deploy` 产出裁剪后的部署目录后只拷该目录。
COPY --from=builder /app /app

COPY apps/api/scripts/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 3001
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
