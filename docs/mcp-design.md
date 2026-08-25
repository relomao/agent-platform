# agent-platform × MCP 接入设计文档

> 适用范围：`apps/api`（NestJS）与 `apps/web`（React）的 MCP 工具接入能力。
> 状态：**设计稿（待评审）** —— 本文档仅描述方案，不进入代码改动。评审通过后再按「Phase 0 实施清单」动手。
> 关联：`apps/api/src/chat/tools.ts`、`apps/api/src/agents/agents.service.ts`、`apps/api/src/worker/agent-graph.service.ts`、`apps/api/prisma/schema.prisma`。

---

## 1. 背景与目标

MCP（Model Context Protocol）让 Agent 调用由**外部 MCP Server** 托管的工具，传输层分为：

- **远程型**：HTTP / SSE（服务端是一个 URL，客户端用 JSON-RPC 2.0 通信）。
- **本地型**：stdio（服务端是一个本地进程，stdin/stdout 走 JSON-RPC）。

目标：让 agent-platform 的 Agent 在编排时，可以像勾选原生工具（如 `get_weather`、`calculator`）一样，**勾选接入的 MCP Server 暴露的工具**，无需为每一个外部工具改代码。

### 1.1 为什么现在做（可行性结论）

现有工具抽象与 MCP 原语**结构同构**，适配成本极低：

| MCP 协议字段 | agent-platform 现有字段 | 映射 |
| --- | --- | --- |
| `Tool.name` | `ToolDef.name` | 直接对应 |
| `Tool.description` | `ToolDef.description` | 直接对应 |
| `Tool.inputSchema` | `ToolDef.parameters` | 同为 JSON Schema，`inputSchema` === `parameters` |

即：**一个 MCP `Tool` 就是现成的 `ToolDef`**，只需一次「字段改名」适配，即可复用整条已有链路——`executeTool` 分发、`validateToolArgs` 入参校验、`executeToolWithTimeout` 超时+重试、`isHighRiskTool` 审批判定、`RunEvent`/`RunStep` 审计落库。

---

## 2. 分阶段路线

| Phase | 范围 | 风险 | 关键难点 |
| --- | --- | --- | --- |
| **Phase 0（✅ 已交付）** | 远程 HTTP/SSE 型 MCP Server 接入（**同时兼容 Streamable HTTP 与 SSE**） | 低 | 仅客户端 `fetch`/SSE，无进程生命周期管理 |
| **Phase 1（✅ 已交付）** | 本地 stdio 型 MCP Server（子进程 JSON-RPC） | 中 | Worker 进程生命周期（spawn/shell:false/释放）；stdio 等同 RCE 需显式开关 |
| Phase 2 | 安全模型加固 | 中 | 出网白名单、密钥 Vault、工具级阻塞审批门控 |
| Phase 3 | 把 agent-platform 自身工具/知识库**暴露为 MCP Server** | 低 | 反向适配，供外部 MCP 客户端消费 |

**Phase 0 / Phase 1 已交付**，Phase 2~3 作为后续里程碑。Phase 1 的进程生命周期采用「首次 use 时 spawn、常驻复用、服务端变更/下线/进程关闭时释放」策略（不做空闲回收，作为已知简化项）。

---

## 3. 架构与接入点

```
┌─────────────── agent-platform ───────────────────────────────┐
│                                                              │
│  web (React)                                                 │
│   └─ 专家编辑页：getToolRegistry() 返回 [原生+HTTP+MCP] 工具    │
│       └─ 用户勾选 MCP 工具名 → 写入 Agent.tools (string[])    │
│                                                              │
│  api (NestJS)                                                │
│   agents.service.getToolRegistry() ──┐                        │
│     ├─ NATIVE_TOOL_DEFINITIONS       │ 合并                   │
│     ├─ HTTP_TOOL_DEFINITIONS         │                        │
│     └─ McpRegistry.listToolDefs(ws) ─┘  ← 新增：按 workspace  │
│                                    查询已启用 MCP Server 的工具│
│                                                              │
│   worker/agent-graph.service.ts                              │
│     ├─ agentTools.find(name)  ← 含 MCP 工具定义（校验用）     │
│     ├─ isHighRiskTool(name)    ← MCP 写型工具命中审批         │
│     └─ executeToolWithTimeout(name,args)                     │
│            └─ executeTool() 新增分支：                         │
│                原生? → HTTP? → MCP? (McpRegistry.execute)    │
│                              │                               │
│                              ▼                               │
│                   McpRegistry → McpClient → 远程 MCP Server   │
│                   (tools/list 预取缓存 / tools/call 执行)     │
└──────────────────────────────────────────────────────────────┘
```

### 3.1 现有链路「零改动」复用点（关键）

- `ToolDef` 结构直接复用，**不新增工具中间类型**。
- `executeToolWithTimeout` / `executeTool` 是统一入口，新增一个 `else if`（MCP 分支）即可，原生与 HTTP 路径完全不动。
- `validateToolArgs(parameters, args)` 直接吃 MCP `inputSchema` 作 `parameters`。
- `isHighRiskTool` 扩展：MCP 工具按 Server 的 `readOnlyHint` 判定高风险。
- 审计：`tool.called` / `tool.result` / `tool.failed` 事件天然覆盖 MCP 调用，无需新事件类型。

---

## 4. 数据模型设计

新增独立表 **`McpServer`**，与 `ProviderConfig` 平级，**不混入** provider 配置（语义不同：MCP 是「工具来源」，provider 是「模型来源」）。同样带 `workspaceId` 做隔离。

```prisma
// ============ MCP Server 注册（外部工具来源，workspace 隔离） ============
model McpServer {
  id          String   @id @default(cuid())
  workspaceId String
  workspace   Workspace @relation(fields: [workspaceId], references: [id])

  name        String   // 展示名，如 "公司内部工单系统"
  transport   String   @default("http") // http / sse （stdio 留待 Phase 1）
  url         String   // 服务端地址；仅允许 https:// 或 http://localhost
  authType    String   @default("none") // none / bearer / header
  // 鉴权密钥：AES-256-GCM 加密后存储，绝不存明文；UI 只读时返回掩码
  secretsEnc  String?
  // 静态请求头（如自定义鉴权），同样加密存储
  headersEnc  String?

  enabled     Boolean  @default(true)
  // 只读hint：false = 该 Server 工具视为写操作，走高风险审批门控
  readOnlyHint Boolean @default(false)
  // 工具名前缀：避免多 Server 工具名冲突；为空则不前缀
  toolNamePrefix String?

  lastSyncAt  DateTime? // 最近一次 tools/list 成功时间
  lastError   String?   // 最近一次连接/列举错误（便于运营排查）
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@unique([workspaceId, name])
  @@index([workspaceId, enabled])
}
```

> 加密范式对齐 `ProviderConfig.apiKeyEnc`：运行时用同一 KMS/密钥派生函数解密，解密结果**只在进程内存**用于请求，**绝不**出现在任何 API 响应 / 日志 / 事件中。

### 4.1 为什么不复用 `Agent.tools` 之外的字段

`Agent.tools` 已是 `string[]`，MCP 工具名会**原样**加入该数组（如同原生工具），前端勾选逻辑、worker 解析逻辑**零改动**。唯一新增的是：解析 `name` 时多一个「MCP 分支」——先在原生/HTTP 中找，找不到再到 `McpServer` 注册表里找。

---

## 5. 模块设计（新增 `apps/api/src/mcp/`）

```
apps/api/src/mcp/
├── mcp.types.ts            # McpTool / McpClient 接口 / Transport 枚举
├── mcp-client.http.ts      # HttpSseMcpClient：实现 JSON-RPC 握手 + tools/list + tools/call
├── mcp-registry.service.ts # McpServerRegistry：按 workspace 加载/缓存/执行
└── mcp-to-tool.adapter.ts  # MCP Tool → ToolDef 适配（inputSchema → parameters）
```

### 5.1 `mcp.types.ts`

```ts
export type McpTransport = "http" | "sse";
export interface McpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>; // JSON Schema
}
export interface McpCallResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}
export interface McpClient {
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult>;
  dispose(): void;
}
```

### 5.2 `mcp-client.ts`（Phase 0 核心）

`McpClient` 负责 MCP 的 JSON-RPC 握手（这是 Phase 0 唯一的协议细节难点），**同一类同时支持两种 transport**：

1. `initialize`：`POST {url}` 带 `method:"initialize"`、`protocolVersion`、`capabilities`，拿到 `sessionId`（Streamable HTTP 传输在响应头返回 `Mcp-Session-Id`；SSE 传输在 `GET /sse` 流里收到 `endpoint` 事件得到 POST 目标）。
2. `notifications/initialized`：发送已初始化通知。
3. `tools/list`：返回 `Tool[]`，缓存至实例内存。
4. `tools/call`：`{ method:"tools/call", params:{ name, arguments } }`，解析 `content[].text`。

> **transport 选择（已定）**：Phase 0 **同时兼容 Streamable HTTP 与 SSE**。
> - Streamable HTTP：单一 endpoint `POST` JSON-RPC，响应可能是 JSON 也可能是 `text/event-stream`（需解析 SSE 取结果），并回传 `Mcp-Session-Id`。
> - SSE（旧式）：`GET /sse` 建流拿到 POST 路径 → 后续消息 `POST` 到该路径。
> 通过 `McpServer.transport` 字段（`"http"` / `"sse"`）选择实现路径。

### 5.3 `mcp-registry.service.ts`（编排中枢）

职责：

- `getMcpToolDefs(workspaceId): Promise<ToolDef[]>` —— 查 `McpServer`（enabled），逐个 `listTools()`，经 adapter 转 `ToolDef`，按 **强制前缀** 命名；结果带 **TTL 缓存**（如 60s）避免每次 run 都握手。
- `resolveMcpClient(workspaceId, toolName)` —— 根据工具名反查所属 Server，返回 lazily-connected client。
- `executeMcpTool(workspaceId, toolName, args)` —— `callTool` + 把 `McpCallResult.content` 归一为现有 `ToolExecResult`（text → result；`isError` → `result.error`）。
- `isHighRiskMcpTool(workspaceId, toolName)` —— 反查所属 Server，返回 `!server.readOnlyHint`（即只读 Server 不触发审批，写型 Server 工具触发）。
- 连接失败 / `tools/list` 失败：写入 `McpServer.lastError`，并把该 Server 工具从本次注册表剔除（**降级而非阻断**，与现有 HTTP 工具失败行为一致）。

#### 命名策略（已定：**强制前缀**）

`toolNamePrefix` 为空时自动取 `sanitize(McpServer.name)`（小写、非字母数字转 `_`）作为前缀；**前缀始终施加，不允许空前缀逃逸**（避免跨 Server 同名工具导致 LLM 误选、运行时静默错执行）。`buildToolIndex` 逻辑：

```
index = new Map<resolvedName, {server, tool}>()
for s of enabledServers(workspaceId):
  prefix = sanitize(s.toolNamePrefix || s.name)
  tools = await client(s).listTools()          // 失败 → s.lastError，跳过该 Server
  for t of tools:
    name = `${prefix}__${t.name}`
    if index.has(name) || NATIVE_OR_HTTP_NAMES.has(name):
      s.lastError = `工具名冲突: ${name}`; 跳过该 Server（降级）; break
    index.set(name, {server: s, tool: t})
```

> 因 `McpServer` 在 workspace 内 `name` 唯一（`@@unique([workspaceId, name])`），强制前缀后**同一 workspace 内工具名必然唯一**；解析在 workspace 维度进行，不存在跨 workspace 重名歧义。运行时 `executeTool` 经 `index.get(name)` 永远一一对应，无「取第一个」歧义。

### 5.4 `mcp-to-tool.adapter.ts`

```ts
export function toToolDef(t: McpTool, prefix?: string): ToolDef {
  return {
    name: prefix ? `${prefix}__${t.name}` : t.name,
    description: t.description ?? t.name,
    parameters: t.inputSchema, // JSON Schema 直接复用
  };
}
```

---

## 6. 与现有代码的精确改动点

| 文件 | 改动 | 性质 |
| --- | --- | --- |
| `chat/tools.ts` | `executeTool` 末尾新增 `else if`：`const mcp = await McpRegistry.executeMcpTool(...)`；`isHighRiskTool` 增加 MCP 分支（按 Server `readOnlyHint`） | 增量分支 |
| `agents/agents.service.ts` | `getToolRegistry()` 改为 `async`，追加 `await mcpRegistry.getMcpToolDefs(workspaceId)`；controller 改 `await` | 小改 |
| `worker/agent-graph.service.ts` | `agentTools` 列表需包含 MCP 工具定义（来自 `getToolRegistry` 传入的同一份），使第 280 行 `find` 与 `validateToolArgs` 对 MCP 工具生效 | 数据注入 |
| `prisma/schema.prisma` | 新增 `McpServer` 模型 + 迁移 | 新增 |
| `mcp/` | 新增整模块（见 §5） | 新增 |

> **不改**：`ToolDef` 类型、`Agent.tools` schema、`RunEvent`/`RunStep` 审计链路、`executeToolWithTimeout`/`validateToolArgs`/`isHighRiskTool` 主体。`Agent.tools` 直接承载 MCP 工具名，前端勾选逻辑不变。

---

## 7. 安全模型（Phase 0 即日落地）

MCP 本质是「让 LLM 触发**对外网络请求**」，必须 day-1 设计，不能事后补。

| 维度 | Phase 0 方案 | 复用现有 |
| --- | --- | --- |
| **workspace 隔离** | `McpServer.workspaceId` 强制；worker 只解析**当前 run 所属 workspace** 的 Server | 同 `ProviderConfig`/`Agent` 隔离范式 |
| **命名空间（防错工具）** | **强制前缀**：工具名 = `sanitize(prefix)\_\_<tool>`；sync 时唯一校验，冲突则降级该 Server，杜绝「同名工具被 LLM 误选 / 运行时静默错执行」 | 解析在 workspace 维度，`index.get(name)` 一一对应 |
| **密钥 Vault** | `secretsEnc`/`headersEnc` AES-256-GCM 存密文（复用 `@agent-platform/core` 的 `encryptSecret`/`decryptSecret`/`maskSecret`）；运行时解密仅留内存；API 响应一律掩码 | 对齐 `ProviderConfig.apiKeyEnc` |
| **出网收敛** | `url` 仅允许 `https://` 或 `http://localhost`；执行 `tools/call` 的 host **必须等于注册 URL 的 host**，禁止工具返回值里的任意 URL | 阻断「提示注入→请求转发」 |
| **transport 兼容** | 同时支持 Streamable HTTP 与 SSE 两种 transport（按 `McpServer.transport` 选择） | 纯客户端 `fetch`/SSE，无进程管理 |
| **工具级审批** | `readOnlyHint=false` 的 Server 全部工具 → `isHighRiskTool` 命中 → 发 `tool.approval_required` 事件（**保持 best-effort，不阻断**；阻塞门控留 Phase 2） | 复用 `ApprovalPolicy` + 现有事件 |
| **入参校验** | `validateToolArgs(toolDef.parameters, args)` 直接吃 MCP `inputSchema` | 复用 #22 |
| **超时/重试** | `TOOL_DEFAULT_TIMEOUT_MS` / `TOOL_MAX_RETRIES` 直接套用 | 复用 #19 |
| **审计** | `tool.called`/`tool.result`/`tool.failed` 天然覆盖 | 复用现有 RunEvent |

> **Phase 0 不做**：stdio 本地进程、阻塞式审批门控、跨 Server 工具组合编排、把自身暴露为 MCP Server —— 均归入后续 Phase。

---

## 8. API 设计（最小新增）

复用现有 `agents.controller` 风格，新增 MCP Server 管理端点（挂在 `/settings/mcp` 或并入现有 settings 模块）：

| Method | Path | 说明 |
| --- | --- | --- |
| `GET` | `/mcp/servers` | 列出当前 workspace 的 MCP Server（含 `lastSyncAt`/`lastError`，**不含**密钥明文） |
| `POST` | `/mcp/servers` | 新增（含 `url`/`authType`/`secretsEnc`/`readOnlyHint`） |
| `PUT` | `/mcp/servers/:id` | 更新 |
| `DELETE` | `/mcp/servers/:id` | 删除 |
| `POST` | `/mcp/servers/:id/sync` | 手动触发 `tools/list` 同步并刷新缓存 |

`getToolRegistry` 自动把这些 Server 的工具并入，前端专家编辑页**无需单独改造**（只是多了一组可勾选项）。

---

## 9. 前端改动（最小）

- **专家编辑页**：`getToolRegistry()` 现在返回含 MCP 工具；按现有逻辑渲染勾选即可。可选：按来源分组（原生 / HTTP / MCP:<server名>）提升可读性。
- **设置页**：新增「MCP Server」管理卡片（增删改 + 手动同步），密钥输入走掩码（同 Provider 配置页）。
- 无需改动对话页 / 运行页——MCP 调用在事件流里与普通工具完全一致。

---

## 10. Phase 0 实施清单（评审通过后执行）

1. `prisma/schema.prisma` 增加 `McpServer` → 生成迁移 `npx prisma migrate dev`。
2. 新增 `apps/api/src/mcp/` 四文件（types / http-client / registry / adapter）。
3. `tools.ts`：`executeTool` 增 MCP 分支；`isHighRiskTool` 增 MCP 分支。
4. `agents.service.getToolRegistry()` 改 `async` 并合并 MCP 工具定义；controller 改 `await`。
5. `worker/agent-graph.service.ts`：确保 `agentTools` 注入含 MCP 定义（使校验/审批生效）。
6. 新增 MCP Server CRUD 端点 + 手动 sync。
7. 前端：MCP Server 管理卡片 + 专家页工具分组展示。
8. 补单测：`mcp-to-tool.adapter` 命名冲突处理；`isHighRiskTool` 对 `readOnlyHint` 的判定；registry 降级（某 Server 连接失败时其余仍可用）。
9. 用**真实远程 MCP Server**（如公开 `https://mcp.examples.com` 或自建最小 FastMCP 服务）跑通：注册 → `tools/list` → Agent 勾选 → run 中 `tools/call` 返回结果。

---

## 11. 风险与开放问题（评审结论已定）

> 三项开放问题已于评审中确认，方案如下；仅 stdio 仍属 Phase 1 范围。

- **命名冲突（已定：强制前缀）**：前缀默认取 `sanitize(McpServer.name)`，始终施加，不允许空前缀逃逸；sync 时唯一校验，冲突降级该 Server。详见 §5.3。
- **阻塞审批（已定：best-effort）**：Phase 0 保持 `tool.approval_required` 事件（不阻断），与现有原生写工具一致；真正「等审批再执行」的阻塞门控列入 Phase 2。
- **传输选择（已定：同时兼容）**：Phase 0 同时支持 Streamable HTTP 与 SSE，按 `McpServer.transport` 选择实现路径。详见 §5.2。
- **stdio（Phase 1 已交付）**：本地子进程 MCP Server。生命周期采用「首次使用 spawn、常驻复用、变更/下线/进程关闭释放」；`spawn(command, args, {shell:false})` 防止命令注入；默认关闭，须 `MCP_STDIO_ENABLED=true` 显式启用（等同 RCE 风险的 day-1 兜底）。空闲回收作为后续优化项。

## 12. 验收标准（Phase 0 Done）

- [ ] 新增 `McpServer` 表并迁移成功，数据按 workspace 隔离。
- [ ] 注册一个远程 MCP Server 后，`getToolRegistry` 能列出其工具。
- [ ] 专家勾选该工具后，run 中能真实 `tools/call` 并流式返回结果。
- [ ] `readOnlyHint=false` 的 Server 工具在 run 中触发 `tool.approval_required` 事件。
- [ ] 某 Server 连接失败时，其余 Server 与内置工具仍正常工作（降级不阻断）。
- [ ] 密钥在任何 API 响应 / 日志中均不可见（掩码 / 加密）。

---

## 13. Phase 1 实施记录（stdio 本地子进程，2026-08-25）

### 13.1 新增/改动清单

- **Prisma**：`McpServer` 模型新增 `command(String?)` / `args(String[] @default([]))` / `envEnc(String?)`，`url` 改为可选 `String?`；迁移 `20260825044914_add_mcp_stdio`。
- **新增 `mcp-stdio-client.ts`**：`StdioMcpClient` 实现 `McpClient`。`spawn(command, args, {stdio:["pipe","pipe","pipe"], shell:false})`；stdout 按 `\n` 切分 NDJSON，按 `id` 关联响应；`notify` 无响应；`dispose()` 发 `SIGTERM`。
- **`mcp-client.ts`**：`createMcpClient` 按 `transport` 分发——`stdio` 走 `StdioMcpClient`，`http`/`sse` 走既有 `McpClientImpl`（`url` 加 `!` 非空前置断言，因该类仅用于远程型）。
- **`mcp-registry.service.ts`**：
  - `buildIndex` 按 `transport` 构造客户端：stdio 解密 `envEnc` 注入子进程；远程型走 `url`+`headers`。
  - 校验：`createServer`/`updateServer` 对 stdio 要求 `command` 必填、跳过 URL 校验；远程型要求 `url` 且 `assertSafeUrl`。
  - **安全门控** `assertStdioEnabled()`：`process.env.MCP_STDIO_ENABLED !== "true"` 时拒绝创建/连接 stdio Server（返回 403 / 降级 lastError）。
  - `onModuleDestroy` 释放全部客户端（含 stdio 子进程）；`buildIndex` 末尾释放已停用的 Server 客户端，防僵尸进程。
  - `toView` 增加 `command`/`args`/`hasEnv`。
- **`worker.module.ts`**：**修复 Phase 0 隐藏缺陷**——原本未导入 `McpModule`，导致 worker 进程 `getMcpRegistry()` 为 `null`，MCP 工具在真实 run 中根本不会被解析/执行。现已加入 `McpModule`，API 与 Worker 两个进程各自 bootstrap 独立 registry（各自 spawn 自己的子进程，彼此隔离）。
- **DTO/前端**：`CreateMcpServerDto`/`UpdateMcpServerDto` 增 `command`/`args`/`env`，`transport` 枚举含 `stdio`；`api.ts` 类型与 `McpServersSettings.tsx` 按 transport 切换远程/本地表单（本地展示 command/args/env 输入）。
- **测试**：`mcp-stdio-client.integration.test.ts`（真实 `node` 子进程跑通 initialize/listTools/callTool + 异常退出拒绝）；`mcp-registry.service.test.ts` 增 stdio 启用/未启用（降级）用例。

### 13.2 验收（Phase 1 Done）

- [x] 注册一个 stdio MCP Server（`MCP_STDIO_ENABLED=true`）后，`getToolRegistry` 能列出其工具（带强制前缀）。
- [x] 专家勾选该工具后，run 中能真实 spawn 子进程并执行 `tools/call`。
- [x] `MCP_STDIO_ENABLED` 关闭时，stdio Server 创建被拒、已注册者同步降级（不暴露工具）。
- [x] 密钥（secret/headers/env）均 AES-256-GCM 加密存储，API 响应掩码。
- [x] 子进程随 Worker/API 进程关闭而释放（无僵尸进程）。
- [x] 全量测试 43 绿（含 18 个 MCP 用例）、`nest build` 与 `vite build` 通过。

### 13.3 残留简化项

- stdio 子进程**常驻复用、不做空闲回收**（与 SSE 长连接策略一致）；若 Server 数很大可后续加空闲超时回收。
- 生产环境应将 stdio 限制在受信任 workspace / 管理员角色，避免任意命令执行面；当前仅靠 `MCP_STDIO_ENABLED` 全局开关。

---

> 评审结论（2026-08-25）：命名冲突=强制前缀；传输=同时兼容 SSE；审批=best-effort 事件（门控留 Phase 2）。方案已定稿，Phase 0 + Phase 1 均已实现并通过验证；Phase 2（阻塞审批/出网白名单）、Phase 3（暴露自身为 MCP Server）待后续推进。
