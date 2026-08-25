#!/usr/bin/env sh
set -e

# 容器 / 本地通用的统一启动入口。
# 通过 ROLE 环境变量决定启动哪类进程（同一镜像两种角色）：
#   ROLE=api     → 启动 HTTP + SSE API 进程（默认）
#   ROLE=worker  → 启动独立 Worker 进程（消费 RunJob 队列、执行 LangGraph 图）
# 本地用法示例：
#   ROLE=worker node apps/api/dist/worker/main.worker.js   # 等价于本脚本
# 容器内用法：
#   docker run -e ROLE=worker agent-platform

ROLE="${ROLE:-api}"
APP_DIR="/app/apps/api"

case "$ROLE" in
  api)
    echo "[entrypoint] 启动 API 进程 (HTTP + SSE)，监听 ${API_PORT:-3001}"
    exec node "$APP_DIR/dist/main.js"
    ;;
  worker)
    echo "[entrypoint] 启动 Worker 进程 (消费 RunJob 队列 / LangGraph 执行)"
    exec node "$APP_DIR/dist/worker/main.worker.js"
    ;;
  migrate)
    echo "[entrypoint] 运行数据库迁移 (prisma migrate deploy)"
    # runner 镜像未安装 pnpm，直接用随依赖复制进来的 prisma 二进制
    exec sh -c "cd '$APP_DIR' && ./node_modules/.bin/prisma migrate deploy"
    ;;
  *)
    echo "[entrypoint] 未知 ROLE='$ROLE'，可选值: api | worker | migrate" >&2
    exit 1
    ;;
esac
