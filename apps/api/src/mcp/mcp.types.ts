import type { ToolDef, ToolExecResult } from "../chat/tools";

export type McpTransport = "http" | "sse" | "stdio";
export type McpAuthType = "none" | "bearer" | "header";

/** MCP 协议返回的单个工具定义 */
export interface McpTool {
  name: string;
  description?: string;
  /** JSON Schema，与现有 ToolDef.parameters 同构 */
  inputSchema: Record<string, unknown>;
}

export interface McpCallContent {
  type: string;
  text?: string;
  [k: string]: unknown;
}

export interface McpCallResult {
  content: McpCallContent[];
  isError?: boolean;
  structuredContent?: unknown;
}

export interface McpClientOptions {
  transport: McpTransport;
  /** 远程型(http/sse)：服务端地址 */
  url?: string;
  /** 本地型(stdio)：可执行命令 */
  command?: string;
  /** 本地型(stdio)：命令行参数 */
  args?: string[];
  /** 本地型(stdio)：已解密的环境变量，运行时注入子进程 */
  env?: Record<string, string>;
  /** 远程型(http/sse)：已解密的静态请求头（含鉴权头），由服务端在运行时注入 */
  headers?: Record<string, string>;
  /** 单次 JSON-RPC 超时（ms） */
  timeoutMs?: number;
}

/** MCP 客户端抽象：Streamable HTTP 与 SSE 两种 transport 统一接口 */
export interface McpClient {
  initialize(): Promise<void>;
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult>;
  dispose(): void;
}

/** 注册表索引条目：解析名 → 所属 Server + 工具 + 客户端 */
export interface McpIndexEntry {
  /** 强制前缀后的工具名（如 jira__search） */
  resolvedName: string;
  /** 前缀（来自 Server.toolNamePrefix 或 sanitize(server.name)） */
  prefix: string;
  serverId: string;
  serverName: string;
  /** 来自 Server.readOnlyHint；false 表示写操作（高风险） */
  readOnly: boolean;
  /** 预构建的 ToolDef（含强制前缀名），供 getToolRegistry / agentTools 直接消费 */
  toolDef: ToolDef;
  tool: McpTool;
  client: McpClient;
}

export type { ToolDef, ToolExecResult };
