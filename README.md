# Agent Orchestrator — 企业级多 Agent 编排平台

> **当前状态：v0.1 — 功能完整的本地可运行 MVP**
> 核心闭环（多 Agent 编排 + 流式 + 多套模型配置 + 人工审批 + MCP 工具接入 + 工具级阻塞审批 + 回归测试）已全部打通并验证；距「可上线生产」仍有版本控制、迁移管理、部署、可观测性等工程化缺口（见文末「完成度评估」）。

基于 `NestJS（API）+ LangGraph.js（Worker）+ React（Web）+ PostgreSQL` 的企业级多 Agent 编排平台：支持**流式对话**、**Tool Calling**、**内置轻量 RAG 知识库**、**多套命名模型 Provider 配置（Agent 级绑定）**、**人工审批门禁**，以及接入**外部 MCP Server（HTTP / SSE / stdio）** 作为工具来源，并对高风险工具执行**工具级阻塞审批**与**出网白名单**收敛。

---

## 1. 架构

### 1.1 进程模型（生产化）

平台由**三个独立进程**组成，API 与 Worker 从同一个 `apps/api` 构建产物中分别启动：

```
┌──────────┐   创建 Run     ┌──────────────────────────┐
│   Web    │ ─────────────▶ │  API (NestJS :3001)       │
│ (React)  │                │  · 鉴权 / 工作空间 / 设置   │
│          │ ◀──── SSE ───── │  · 创建 Run → 入队          │
│          │   事件流        │  · 读 RunEvent 回放+尾随    │
└──────────┘                └────────────┬─────────────┘
                                         │ 入队 RunJob
                                         ▼
                                ┌──────────────────────────┐
                                │  PostgreSQL (RunJob 表)   │
                                │  SELECT … FOR UPDATE      │
                                │  SKIP LOCKED  ← 行级锁队列 │
                                └────────────┬─────────────┘
                                         │ Worker 轮询消费
                                         ▼
                                ┌──────────────────────────┐
                                │  Worker (独立进程)         │
                                │  · LangGraph StateGraph    │
                                │  · 本地路由派单 + Agent Loop│
                                │  · Tool Calling + RAG      │
                                │  · 解析模型配置 → 调用 LLM  │
                                │  · 事件写回 RunEvent        │
                                └──────────────────────────┘
```

- **API**：只负责「入队」与「读事件」。创建 Run 时写入 `RunJob`（PostgreSQL），再立即返回 `runId`；对话事件以 append-only 方式写入 `RunEvent`，前端通过 SSE 既**回放历史**又**尾随新增**（断线可续）。
- **Worker**：独立长驻进程，循环用 `FOR UPDATE SKIP LOCKED` 抢占未被处理的 `RunJob`，用 LangGraph `StateGraph` 执行（本地路由派单 → Agent Loop → 工具调用 → 轻量 RAG → 流式产出），执行事件实时写回 `RunEvent`。
- **Web**：React + Vite + Tailwind 控制台（暗色主题），含对话工作台、模型 Provider 多配置集管理、Agent 编排、审批/成本/通知等设置页。

> ⚠️ **Redis 与 pgvector 当前未被运行时使用**：`docker-compose.yml` 预置了这两者，但作业队列实际用 PostgreSQL 行锁（`SKIP LOCKED`），RAG 用内存检索。Redis/pgvector 保留为未来扩展（缓存 / 向量检索）。

### 1.2 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 18 + Vite + TypeScript + Tailwind CSS + Zustand + React Router |
| 后端 API | NestJS 10 + Prisma 5 + Passport/JWT |
| 编排运行时 | LangGraph.js（`@langchain/langgraph`）StateGraph |
| 共享包 | `@agent-platform/core`：Provider 预设、配置解析 `resolveField`、Zod Schema、AES-256-GCM 加解密、SSE 事件类型 |
| 存储 | PostgreSQL（Prisma ORM） |
| 构建 | pnpm workspace + Turborepo（monorepo） |

---

## 2. 目录结构

```
agent-platform/
├── apps/
│   ├── web/          React + Vite 前端（控制台 UI）
│   ├── api/          NestJS 后端（Auth / Workspace / ProviderConfig /
│   │                 │           Agents / Settings / Chat / Worker 源码）
│   │   └── src/worker/   真实 Worker 实现（LangGraph），构建为 dist/worker/main.worker.js
│   │   └── src/mcp/      外部 MCP Server 接入（registry / client / adapter / 工具审批门控）
│   └── worker/       ⚠️ 历史遗留占位目录（原 BullMQ 方案），**当前未使用**，可删除
├── packages/
│   └── core/         前后端共享：Provider 预设 / 优先级解析 / Zod / AES / SSE 事件
├── docker-compose.yml   Postgres(pgvector) + Redis（仅 Postgres 当前被用）
├── .env.example        环境变量模板（复制到 apps/api/.env 使用）
├── pnpm-workspace.yaml
├── turbo.json
└── design.md           前端设计语言与布局规范
```

---

## 3. 快速开始

### 3.1 前置要求
- Node.js ≥ 20（推荐 22）
- pnpm ≥ 11（`npm i -g pnpm`）
- Docker（用于本地 Postgres；或自备 Postgres 实例）

### 3.2 安装与初始化

```bash
# 1. 安装依赖
pnpm install

# 2. 准备环境变量（API 读取 apps/api/.env）
cp .env.example apps/api/.env
#   然后修改：
#   - JWT_SECRET：长随机串
#   - ENCRYPTION_KEY：64 位十六进制（AES-256-GCM 密钥，用于加密 Provider API Key）
#   - DATABASE_URL：默认 localhost:5433（见下方「数据库端口说明」）

# 3. 启动中间件（Postgres + Redis）
docker compose up -d

# 4. 初始化数据库（生成 Client + 应用迁移 + 写入演示数据）
pnpm --filter @agent-platform/api db:generate
pnpm --filter @agent-platform/api db:deploy
pnpm --filter @agent-platform/api seed

# 5. 构建并启动（三个终端）
#   终端 A：API
pnpm --filter @agent-platform/api build
node apps/api/dist/main.js
#   终端 B：Worker（与 API 同源构建产物）
node apps/api/dist/worker/main.worker.js
#   终端 C：Web
pnpm --filter @agent-platform/web dev
```

- **Web** → http://localhost:5173
- **API** → http://localhost:3001 （全局前缀 `/api`）
- 演示账号（seed 创建）：`demo@agent.dev` / `agent123456`
- 演示工作空间 id：`seed` 后在终端输出（形如 `cxxx`，每次随机生成，**请以实际输出为准**）

> 💡 **开发模式**：也可用 `pnpm dev`（Turborepo 并行跑 `api dev` + `web dev`）。但 **Worker 仍需单独启动**：`pnpm --filter @agent-platform/api worker`（或 `node apps/api/dist/worker/main.worker.js`）。API 与 Worker 是两个进程，缺一不可，否则 Run 会被创建但永远不被执行。

> ⚠️ **数据库端口说明**：`docker-compose.yml` 将容器内 `5432` 映射到宿主机 `5433`，而应用运行在宿主机，故 `DATABASE_URL` 用 `localhost:5433`。若你的 Postgres 直接装在宿主机 `5432`，把 `.env` 改回 `5432` 即可。`.env.example` 默认按 Docker 场景填 `5433`。

---

## 4. 模型 Provider 配置：四级优先级

这是平台最关键的配置概念，已在代码层面完整实现。

```
① Agent 绑定集（Agent.providerConfigName）        ← 最高优先级，强制覆盖
② 工作空间激活集（Workspace.activeProviderConfigName，默认 "default"）
③ "default" 集（无激活集或激活集缺失时的兜底）
④ .env 环境变量（OPENAI_*，只读回退，密钥仅返回脱敏占位）
```

- **多命名配置集**：一个工作空间下可并存多套 `ProviderConfig`（每套有唯一 `name`，如「便宜翻译」「强力分析」「测试 Key」）。
- **激活集（Active Set）**：工作空间同一时刻只有一套处于「激活」状态，作为所有「未显式绑定」Agent 的默认。UI 上一键切换。
- **Agent 绑定（Agent Binding）**：每个 Agent 可指定 `providerConfigName`，显式锁定使用某套集，覆盖空间默认。
- 解析链由 `ProviderConfigService.resolve(workspaceId, preferredName?)` 实现：`绑定集 → 激活集 → default → .env`。
- 安全：API Key 经 API 用 `ENCRYPTION_KEY`（AES-256-GCM）加密落库，前端不回显、不持久化、不进日志；`.env` 密钥只返回脱敏占位。

**两个自动行为（防止悬挂引用）：**
- 删除某配置集 → 所有绑定它的 Agent 自动解绑（回到「跟随激活集」）；若激活集指向它，则回退到 `default`。
- 重命名某配置集 → 激活集字段与所有 Agent 的绑定同步改指向新名。

---

## 5. 人工审批门禁

`/settings/approval` 可配置审批策略，影响每次对话 Run 的创建流程：

- `auto`（默认）：预估成本低于阈值自动放行，否则进入人工审批。
- `required`：所有 Run 创建即进入 `WAITING_HUMAN`，需 `POST /runs/:id/approve` 后才由 Worker 执行。
- `manual`：始终人工审批（语义等同 required 的强约束变体，按业务需要选择）。

前端创建 Run 后，若返回 `waitingApproval: true`，需提示用户审批；审批通过事件经 SSE 推送给前端，Worker 随即开始执行。

### 5.1 工具级阻塞审批（高风险工具）

除 Run 级审批外，平台对**高风险工具**执行**工具级阻塞审批门控**（Phase 2 实现）：

- **判定**：MCP 写型工具（`readOnlyHint=false`）或 HTTP 非 GET 类工具视为高风险。
- **流程**：工具执行前写入 `ToolApproval(PENDING)` 并挂起 Run（`WAITING_HUMAN`），经 SSE 推送 `tool.approval_required`（带 `approvalId`）；在 `/settings/mcp` 工具审批面板（或 `POST /api/workspaces/:workspaceId/runs/:id/tool-approvals/:approvalId/decide`）决策后，Worker 恢复执行——通过=真实执行，拒绝=标记 `tool.failed(kind:"rejected")`。
- **出网收敛**：MCP Server 注册 URL 受 `MCP_EGRESS_ALLOWLIST` 白名单约束（见 §8）。

---

## 6. API 参考

> 所有路径均带全局前缀 `/api`。以下 `:workspaceId` 取 `seed` 实际输出的工作空间 id（见 §3.2 第 5 步终端日志）。鉴权：`Authorization: Bearer <accessToken>`。

### 6.1 认证 `/api/auth`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/login` | 登录 `{email,password}` → `{accessToken,user}` |
| POST | `/api/auth/register` | 注册（自动建组织 + 工作空间） |
| GET | `/api/auth/me` | 当前用户 |
| PATCH | `/api/auth/me` | 更新资料（如 name） |

### 6.2 工作空间 `/api/workspaces`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces` | 工作空间列表 |
| POST | `/api/workspaces` | 创建 `{name,organizationId?}` |
| GET | `/api/workspaces/:workspaceId` | 工作空间详情 |

### 6.3 Agents `/api/workspaces/:workspaceId/agents`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces/:workspaceId/agents` | Agent 列表（含 `providerConfigName`） |
| GET | `/api/workspaces/:workspaceId/agents/tool-registry` | 可用工具注册表 |
| POST | `/api/workspaces/:workspaceId/agents` | 创建 Agent |
| PUT | `/api/workspaces/:workspaceId/agents/:id` | 更新 Agent |
| DELETE | `/api/workspaces/:workspaceId/agents/:id` | 删除 Agent |

### 6.4 设置 `/api/workspaces/:workspaceId/settings`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET / PUT | `/api/workspaces/:workspaceId/settings/billing` | 成本限额 |
| GET / PUT | `/api/workspaces/:workspaceId/settings/approval` | 审批策略 |
| GET / PUT | `/api/workspaces/:workspaceId/settings/notify` | 通知设置 |
| POST | `/api/workspaces/:workspaceId/settings/notify/test` | 测试通知 |

### 6.5 多命名 Provider 配置 `/api/workspaces/:workspaceId/provider-config`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces/:workspaceId/provider-config` | 列表 `{activeName, sets[]}` |
| PUT | `/api/workspaces/:workspaceId/provider-config` | 保存（按 `name`，支持 `originalName` 重命名） |
| POST | `/api/workspaces/:workspaceId/provider-config/activate` | 设激活集 `{name}` |
| POST | `/api/workspaces/:workspaceId/provider-config/test` | 测试「激活/default」集连通性 |
| DELETE | `/api/workspaces/:workspaceId/provider-config` | 清除 default 集 |
| GET | `/api/workspaces/:workspaceId/provider-config/:name/test` | 测试指定集 |
| DELETE | `/api/workspaces/:workspaceId/provider-config/:name` | 删除指定集（级联解绑 Agent） |

### 6.6 Provider 配置视图 `/api/workspaces/:workspaceId/provider-config-view`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces/:workspaceId/provider-config-view` | 当前生效集（激活/default）的页面配置 + `.env` 脱敏快照 |

### 6.7 对话 Run `/api/workspaces/:workspaceId/runs` 与 `/api/runs`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/workspaces/:workspaceId/runs` | 创建 Run `{sessionId,message,agentId?}` → `{runId, waitingApproval, status}` |
| POST | `/api/workspaces/:workspaceId/runs/:id/approve` | 审批通过（触发 Worker 执行） |
| POST | `/api/workspaces/:workspaceId/runs/:id/reject` | 审批拒绝 |
| GET | `/api/runs` | Run 列表 |
| GET | `/api/runs/stats` | 统计 |
| GET | `/api/runs/:id` | Run 详情 |
| GET | `/api/runs/:id/events` | **SSE 流式事件**（回放 + 尾随） |

### 6.8 会话历史 `/api/workspaces/:workspaceId/sessions`
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces/:workspaceId/sessions/:sessionId/messages` | 某会话的消息历史 |

### 6.9 MCP Server 接入 `/api/workspaces/:workspaceId/mcp/servers`

将外部 MCP Server 接入为 Agent 可用工具（workspace 隔离，密钥 Vault 加密；详见 §5.1 工具级审批）。工具以同结构自动出现在 Agent 编排页工具清单，前端无需改 schema。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workspaces/:workspaceId/mcp/servers` | 列出本空间全部 MCP Server（不含密钥明文） |
| POST | `/api/workspaces/:workspaceId/mcp/servers` | 创建（transport: `http` / `sse` / `stdio`） |
| PUT | `/api/workspaces/:workspaceId/mcp/servers/:id` | 更新配置 |
| DELETE | `/api/workspaces/:workspaceId/mcp/servers/:id` | 删除 |
| POST | `/api/workspaces/:workspaceId/mcp/servers/:id/sync` | 手动触发 `tools/list` 同步 |
| GET | `/api/workspaces/:workspaceId/runs/:id/tool-approvals` | 某 Run 的工具审批列表 |
| POST | `/api/workspaces/:workspaceId/runs/:id/tool-approvals/:approvalId/decide` | 决策（approve / reject） |

### SSE 事件类型（`run.started` / `agent.routed` / `agent.message` / `tool.called` / `retrieval.result` / `human.approval_required` / `run.completed` / `run.failed` 等）
由 `packages/core` 统一类型定义，前端 `run.started` 后持续接收，直到 `run.completed` / `run.failed`。

---

## 7. 测试

`apps/api/test/regression.mjs` 是一套**自包含、自清理的 HTTP 集成回归测试**，覆盖两条核心链路：

- **审批门禁**：`required` → `waitingApproval:true` + `WAITING_HUMAN` → approve → 运行达终态。
- **多命名集 + Agent 绑定**：建集 → 激活 → 视图返回正确模型 → 重命名（引用同步）→ 绑 Agent → 删集（Agent 自动解绑）→ **运行时验证「绑定集优先于激活集」**（routed 事件 reason 含绑定集名 +「专家绑定」）。

运行（需 API :3001 + Worker 运行中，Postgres 可达）：

```bash
cd apps/api
WS_ID=<seed 输出的 workspaceId> node test/regression.mjs
# 或：pnpm test:regression
```

退出码非 0 即存在失败项（CI 友好）。测试结束会自动还原审批策略、Agent 绑定与新增的配置集，**零残留**。

此外，`apps/api` 还内置 **vitest 单元 / 集成测试套件**（覆盖 MCP 客户端、registry、工具审批 `ApprovalService`、agent-graph 的 `interrupt`/`resume` 等），运行：

```bash
pnpm --filter @agent-platform/api test
```

当前约 52 项断言全绿，CI 友好。

---

## 8. 环境变量（`.env`）

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接串（Docker 场景用 `localhost:5433`） |
| `REDIS_URL` | Redis 连接串（当前未被运行时使用，保留） |
| `JWT_SECRET` | JWT 签名密钥（必改） |
| `ENCRYPTION_KEY` | 64 位十六进制，AES-256-GCM 加密 Provider 密钥（必改） |
| `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL` | `.env` 只读回退配置（页面未填写时生效） |
| `API_PORT` | API 端口（默认 3001） |
| `WEB_PORT` | Web 端口（默认 5173，仅 `pnpm dev` 用） |
| `MCP_EGRESS_ALLOWLIST` | 出网白名单（逗号分隔 host 列表，支持 `*.example.com` 通配）；为空=不限制，非空=拒绝一切未列明 host（含 localhost 需显式列明） |
| `MCP_STDIO_ENABLED` | 是否允许接入 stdio 型（本地子进程）MCP Server；默认 `false`（等同 RCE 风险，仅受信任环境开启） |

---

## 9. 完成度评估（这个项目做到这里算完成吗？）

**结论：核心功能闭环已完成，可本地跑通完整 demo；但若以「可上线生产」为标准，仍有工程化缺口。** 建议定位为 **v0.1 功能完整的本地 MVP**。

### ✅ 已完成
- 多 Agent 编排：LangGraph `StateGraph`，本地路由派单 + Agent Loop + Tool Calling + 内置轻量 RAG。
- 流式架构：SSE 事件回放 + 尾随（断线可续）。
- 生产化进程模型：API 入队（Postgres `SKIP LOCKED`）+ 独立 Worker 消费执行。
- 多套命名模型配置 + 激活集 + Agent 绑定（四级回退），含级联解绑/重命名同步。
- 人工审批门禁（`auto` / `required` / `manual`）。
- MCP Server 接入（Phase 0/1/2）：HTTP / SSE / stdio 三类传输，workspace 隔离，密钥 Vault（AES-256-GCM）加密落库；工具以同结构自动出现在 Agent 工具清单，前端零改 schema。
- 工具级阻塞审批门控（Phase 2）：高风险工具 `ToolApproval` 挂起 + 人工决策 + Worker 恢复执行；出网白名单 `MCP_EGRESS_ALLOWLIST` 收敛 Server 注册 URL。
- 设置后端 + 前端页：成本 / 审批 / 通知 / Provider 多集管理 / Agent 绑定选择器 / **MCP 服务器管理**。
- 回归测试（23 项断言全通过，自清理）+ vitest 套件（约 52 项，含 MCP / 工具审批）。
- 前后端构建（`nest build` / `vite build`）通过。

### ✅ 已收敛（本轮完成）
- **版本控制**：已 `git init`（分支 `main`），初始提交包含全部源码与配置；`.env` 已被 `.gitignore` 排除，密钥不入库。
- **数据库迁移**：已完成 re-baseline，`prisma/migrations/20260812203100_init` 与真实库对齐，`migrate deploy` 可复现建库；后续改动走 `migrate dev` 生成增量迁移。

### ⚠️ 已知缺口（建议下一步）
1. **清理遗留**：`apps/worker/` 是旧 BullMQ 占位目录，已弃用但未删除（真实 Worker 在 `apps/api/src/worker`）。
2. **前端运行时验证 + 绑定校验**：新 UI 未做浏览器端 E2E；Agent 绑定到不存在的集名会静默回退 default，建议加存在性校验。
3. **未使用的依赖**：Redis / pgvector 在 `docker-compose.yml` 中预置但当前未被使用（队列用 Postgres 行锁，RAG 用内存检索）。
4. **生产工程化缺失**：无 RBAC、审计日志、成本硬限额执行、限流、监控/可观测性；无 Dockerfile / 部署编排（仅中间件 compose）；无 CI。
5. **真实 RAG**：当前为内存 bigram + 词频余弦的 demo 级检索，未接向量库；`retrieve()` 已抽象，可平滑替换为向量检索。

---

## 10. 路线图（建议顺序）

> **MCP 进展**：Phase 0/1/2（远程 HTTP/SSE + 本地 stdio + 工具级阻塞审批 + 出网白名单）已完成；**Phase 3（将平台自身暴露为 MCP Server）暂缓**，暂不实现。

1. 删除 `apps/worker` 遗留目录；为 Worker 补一个独立启动脚本 / Dockerfile。
2. 前端浏览器 E2E + Agent 绑定名校验。
3. RBAC / 审计 / 成本硬限额 / 限流 / 可观测性。
4. 真实 RAG（向量库检索）替换内存检索。

---

## 11. 许可证

本项目以 **MIT License** 开源，详见仓库根目录 `LICENSE` 文件（Copyright © 2026 relomao）。

- 可自由使用、修改、分发、商用，须保留版权声明与许可声明。
- 软件按「现状」提供，不提供担保。
- 自托管部署请注意：`.env` 中的 `ENCRYPTION_KEY` / `JWT_SECRET` / Provider API Key 均属机密，切勿提交入库或泄露（`.env` 已被 `.gitignore` 排除）。

---

## 12. 容器部署（API / Worker）

Worker 与 API 共用**同一镜像**，靠 `ROLE` 环境变量由 `apps/api/scripts/entrypoint.sh` 切换启动哪类进程。

### 构建镜像
```bash
docker build -t agent-platform .
```

### 单独运行
```bash
# API（HTTP + SSE，监听 3001）
docker run -e ROLE=api -p 3001:3001 \
  -e DATABASE_URL=postgresql://user:pass@host:5432/db \
  agent-platform

# Worker（消费 RunJob 队列、执行 LangGraph 图）
docker run -e ROLE=worker \
  -e DATABASE_URL=postgresql://user:pass@host:5432/db \
  agent-platform
```

### 一键编排（docker compose）
`docker-compose.yml` 已包含 `postgres`（pgvector）、`redis`、`migrate`（一次性迁移）、`api`、`worker` 五个服务：
```bash
docker compose up -d --build
```
- `migrate` 服务先跑 `prisma migrate deploy`，成功后才放行 `api` / `worker`（依赖条件 `service_completed_successfully`）。
- 容器内 `DATABASE_URL` 固定指向 `postgres:5432`；宿主机通过 `5433` 访问。
- 生产请在仓库根 `.env` 中设置 `JWT_SECRET` / `ENCRYPTION_KEY`，compose 以 `${VAR:-默认值}` 读取并覆盖内置开发默认值。

> 备注：本仓库根目录仍存在旧版 `apps/worker`（BullMQ 占位）遗留目录，已被弃用但未删除；真实 Worker 实现位于 `apps/api/src/worker`。如不再需要可手动删除该目录。
