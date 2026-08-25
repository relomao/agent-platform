import { auth } from "./auth";
import type { AgentStreamEvent, ProviderConfig, ProviderConfigView } from "@agent-platform/core";

const BASE = "/api";

export interface BillingView {
  monthlyLimit: number;
  currency: string;
  perRunTokenCap: number;
  alertThreshold: number;
  hardLimit: boolean;
}

export interface ApprovalView {
  mode: "auto" | "required" | "manual";
  costThreshold: number;
  autoApproveBelow: number;
  approvers: string[];
}

export interface NotifyView {
  emailEnabled: boolean;
  emailAddress: string | null;
  smtpHost: string | null;
  smtpPort: number;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpSecure: boolean;
  fromAddress: string | null;
  webhookEnabled: boolean;
  webhookUrl: string | null;
  onRunComplete: boolean;
  onRunFailed: boolean;
  onApprovalRequested: boolean;
  onRunLimited: boolean;
}

export interface McpServerView {
  id: string;
  name: string;
  transport: "http" | "sse" | "stdio";
  url: string | null;
  command: string | null;
  args: string[] | null;
  authType: "none" | "bearer" | "header";
  enabled: boolean;
  readOnlyHint: boolean;
  toolNamePrefix: string | null;
  hasSecret: boolean;
  hasHeaders: boolean;
  hasEnv: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMcpServerDto {
  name: string;
  transport?: "http" | "sse" | "stdio";
  url?: string;
  command?: string;
  args?: string[];
  authType?: "none" | "bearer" | "header";
  secret?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled?: boolean;
  readOnlyHint?: boolean;
  toolNamePrefix?: string;
}

export type UpdateMcpServerDto = Partial<CreateMcpServerDto>;

export interface SessionMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: string;
}

export interface RunStep {
  id: string;
  nodeId: string | null;
  nodeName: string | null;
  agentName: string | null;
  type: string | null;
  status: string;
  error: string | null;
  tokenInput: number;
  tokenOutput: number;
  cost: number;
  startedAt: string;
  finishedAt: string;
}

export interface RunListItem {
  id: string;
  sessionId: string;
  status: string;
  model: string | null;
  totalTokens: number;
  totalCost: number;
  startedAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
  preview: string;
}

export interface RunDetail {
  id: string;
  workspaceId: string;
  sessionId: string;
  status: string;
  model: string | null;
  totalTokens: number;
  totalCost: number;
  startedAt: string | null;
  finishedAt: string | null;
  errorMessage: string | null;
}

export interface RunDailyCost {
  day: string;
  cost: number;
  count: number;
}

export interface RunStats {
  windowDays: number;
  total: number;
  totalCost: number;
  totalTokens: number;
  byStatus: Record<string, number>;
  limited: number;
  failed: number;
  completed: number;
  dailyCost: RunDailyCost[];
}

export interface AgentView {
  id: string;
  name: string;
  description: string | null;
  systemPrompt: string;
  tools: string[];
  model: string | null;
  temperature: number;
  order: number;
  isActive: boolean;
  color: string | null;
  /** 绑定的模型配置集名（ProviderConfig.name）；null = 跟随工作空间激活集 */
  providerConfigName: string | null;
}

/** 单个命名配置集的列表条目（不含密钥明文） */
export interface ProviderConfigSummary {
  id: string;
  name: string;
  provider: string;
  model: string | null;
  enabled: boolean;
  hasApiKey: boolean;
  isActive: boolean; // 是否为工作空间当前激活集
  updatedAt: string;
}

/** GET /provider-config 返回：全部集 + 当前激活集名 */
export interface ProviderConfigList {
  sets: ProviderConfigSummary[];
  activeName: string;
}

/** 保存载荷：ProviderConfig + 可选重命名字段 originalName */
export type SaveProviderConfig = ProviderConfig & { originalName?: string };

/** GET /provider-config-view 在 ProviderConfigView 基础上附带集名与激活集名 */
export type ProviderConfigViewEx = ProviderConfigView & { name: string; activeName: string };

export interface ToolRegistryEntry {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type SaveAgentDto = Omit<AgentView, "id">;

async function request<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = auth.getToken();
  const res = await fetch(BASE + path, {
    ...opts,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...((opts.headers as Record<string, string>) || {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok || (data && data.success === false)) {
    const msg = data?.error?.message || `请求失败 (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ accessToken: string; user: { id: string; email: string; name?: string } }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, name: string, password: string) =>
    request<{ accessToken: string; user: { id: string; email: string; name?: string } }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, name, password }),
    }),
  me: () => request<{ id: string; email: string; name?: string }>("/auth/me"),
  updateMe: (name: string) =>
    request<{ id: string; email: string; name?: string }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  workspaces: () => request<Array<{ id: string; name: string; organizationId: string; role: string }>>("/workspaces"),
  createWorkspace: (name: string) =>
    request<{ id: string; name: string; organizationId: string }>("/workspaces", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  // 模型 Provider 配置（多命名集）
  providerList: (wsId: string) => request<ProviderConfigList>(`/workspaces/${wsId}/provider-config`),
  providerView: (wsId: string, name?: string) =>
    request<ProviderConfigViewEx>(
      `/workspaces/${wsId}/provider-config-view${name ? `?name=${encodeURIComponent(name)}` : ""}`,
    ),
  saveProvider: (wsId: string, cfg: SaveProviderConfig) =>
    request(`/workspaces/${wsId}/provider-config`, { method: "PUT", body: JSON.stringify(cfg) }),
  deleteProvider: (wsId: string, name: string) =>
    request<{ cleared: boolean; name: string; activeName: string }>(
      `/workspaces/${wsId}/provider-config/${encodeURIComponent(name)}`,
      { method: "DELETE" },
    ),
  activateProvider: (wsId: string, name: string) =>
    request<{ activeName: string }>(`/workspaces/${wsId}/provider-config/activate`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  testProvider: (wsId: string, name?: string) =>
    name
      ? request<{ ok: boolean; latencyMs: number; model?: string }>(
          `/workspaces/${wsId}/provider-config/${encodeURIComponent(name)}/test`,
          { method: "POST" },
        )
      : request<{ ok: boolean; latencyMs: number; model?: string }>(`/workspaces/${wsId}/provider-config/test`, {
          method: "POST",
        }),

  // Agent 编排（专家可配置）
  listAgents: (wsId: string) => request<AgentView[]>(`/workspaces/${wsId}/agents`),
  agentToolRegistry: (wsId: string) => request<ToolRegistryEntry[]>(`/workspaces/${wsId}/agents/tool-registry`),
  createAgent: (wsId: string, dto: SaveAgentDto) =>
    request<AgentView>(`/workspaces/${wsId}/agents`, { method: "POST", body: JSON.stringify(dto) }),
  updateAgent: (wsId: string, id: string, dto: SaveAgentDto) =>
    request<AgentView>(`/workspaces/${wsId}/agents/${id}`, { method: "PUT", body: JSON.stringify(dto) }),
  deleteAgent: (wsId: string, id: string) =>
    request<{ deleted: boolean }>(`/workspaces/${wsId}/agents/${id}`, { method: "DELETE" }),

  // 工作空间设置
  getBilling: (wsId: string) => request<BillingView>(`/workspaces/${wsId}/settings/billing`),
  saveBilling: (wsId: string, dto: BillingView) =>
    request<BillingView>(`/workspaces/${wsId}/settings/billing`, { method: "PUT", body: JSON.stringify(dto) }),
  getApproval: (wsId: string) => request<ApprovalView>(`/workspaces/${wsId}/settings/approval`),
  saveApproval: (wsId: string, dto: ApprovalView) =>
    request<ApprovalView>(`/workspaces/${wsId}/settings/approval`, { method: "PUT", body: JSON.stringify(dto) }),
  getNotify: (wsId: string) => request<NotifyView>(`/workspaces/${wsId}/settings/notify`),
  saveNotify: (wsId: string, dto: NotifyView) =>
    request<NotifyView>(`/workspaces/${wsId}/settings/notify`, { method: "PUT", body: JSON.stringify(dto) }),
  testNotify: (wsId: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/settings/notify/test`, { method: "POST" }),

  // MCP Server 管理
  listMcpServers: (wsId: string) => request<McpServerView[]>(`/workspaces/${wsId}/mcp/servers`),
  createMcpServer: (wsId: string, dto: CreateMcpServerDto) =>
    request<McpServerView>(`/workspaces/${wsId}/mcp/servers`, {
      method: "POST",
      body: JSON.stringify(dto),
    }),
  updateMcpServer: (wsId: string, id: string, dto: UpdateMcpServerDto) =>
    request<McpServerView>(`/workspaces/${wsId}/mcp/servers/${id}`, {
      method: "PUT",
      body: JSON.stringify(dto),
    }),
  deleteMcpServer: (wsId: string, id: string) =>
    request<{ deleted: boolean }>(`/workspaces/${wsId}/mcp/servers/${id}`, { method: "DELETE" }),
  syncMcpServer: (wsId: string, id: string) =>
    request<McpServerView>(`/workspaces/${wsId}/mcp/servers/${id}/sync`, { method: "POST" }),

  // 对话历史（按会话恢复多轮上下文）
  getSessionMessages: (wsId: string, sessionId: string) =>
    request<SessionMessage[]>(`/workspaces/${wsId}/sessions/${sessionId}/messages`),

  // 运行历史
  listRuns: (wsId: string, page = 1, limit = 20, status?: string) =>
    request<{ total: number; page: number; limit: number; items: RunListItem[] }>(
      `/workspaces/${wsId}/runs?page=${page}&limit=${limit}${status ? `&status=${status}` : ""}`,
    ),
  getRun: (wsId: string, runId: string) =>
    request<{ run: RunDetail; messages: SessionMessage[]; steps: RunStep[] }>(`/workspaces/${wsId}/runs/${runId}`),
  getRunStats: (wsId: string, windowDays = 14) =>
    request<RunStats>(`/workspaces/${wsId}/runs/stats?windowDays=${windowDays}`),

  // 审批决策
  approveRun: (wsId: string, runId: string) =>
    request<{ ok: boolean; status: string }>(`/workspaces/${wsId}/runs/${runId}/approve`, { method: "POST" }),
  rejectRun: (wsId: string, runId: string) =>
    request<{ ok: boolean; status: string }>(`/workspaces/${wsId}/runs/${runId}/reject`, { method: "POST" }),

  // 响应 agent.ask 反问：把补充信息回传，后端在同 run 续跑（Q3，后端端点待实现）
  respondToAsk: (wsId: string, runId: string, answer: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/ask`, {
      method: "POST",
      body: JSON.stringify({ answer }),
    }),

  // Q5 工具失败后的自愈动作（后端端点待实现）
  retryTool: (wsId: string, runId: string, tool: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/tools/${encodeURIComponent(tool)}/retry`, {
      method: "POST",
    }),
  switchModel: (wsId: string, runId: string, tool: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/tools/${encodeURIComponent(tool)}/switch-model`, {
      method: "POST",
    }),

  // Q8 工具级审批（后端端点待实现）
  approveTool: (wsId: string, runId: string, tool: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/tools/${encodeURIComponent(tool)}/approve`, {
      method: "POST",
    }),
  rejectTool: (wsId: string, runId: string, tool: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/tools/${encodeURIComponent(tool)}/reject`, {
      method: "POST",
    }),

  // Q6 失败恢复建议卡动作（后端端点待实现）
  handoffRun: (wsId: string, runId: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/handoff`, { method: "POST" }),
  subscribeRecovery: (wsId: string, runId: string) =>
    request<{ ok: boolean }>(`/workspaces/${wsId}/runs/${runId}/notify-recovery`, { method: "POST" }),

  createRun: (wsId: string, message: string, sessionId?: string) =>
    request<{ runId: string; sessionId: string }>(`/workspaces/${wsId}/runs`, {
      method: "POST",
      body: JSON.stringify({ message, sessionId }),
    }),

  /**
   * 消费 SSE 事件流（fetch stream，支持 Authorization 头）+ 断线重连。
   * 后端 streamRun 为「读事件」模式：每（重）连接都会 replay 全量 + 之后 tail 增量，
   * 因此调用方需在 onReset 中清空进行中的瞬时状态，保证幂等重放（重连后从空状态重建 assistant turn）。
   * 若流在没有终态事件时结束（网络断开 / Worker 崩溃），自动退避重连，最多 maxRetries 次；
   * 重连耗尽则抛错，由 UI 提示「点击恢复」。配合 AbortSignal 可手动停止。
   */
  subscribeRun: async (
    runId: string,
    opts: {
      signal?: AbortSignal;
      maxRetries?: number;
      onReset?: () => void;
      onEvent: (e: AgentStreamEvent) => void;
      isTerminal?: (e: AgentStreamEvent) => boolean;
    },
  ): Promise<void> => {
    const token = auth.getToken();
    const maxRetries = opts.maxRetries ?? 4;
    const isTerminal =
      opts.isTerminal ?? ((e: AgentStreamEvent) => ["run.completed", "run.failed", "run.limited"].includes(e.type));
    let attempt = 0;
    // 循环：重连会再次 replay 全量，onReset 负责清空瞬时状态保证幂等
    // eslint-disable-next-line no-constant-condition
    while (true) {
      if (opts.signal?.aborted) return;
      opts.onReset?.(); // 每次（重）连接前清空瞬时状态
      let sawTerminal = false;
      try {
        const res = await fetch(`${BASE}/runs/${runId}/events`, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
          signal: opts.signal,
        });
        if (!res.ok || !res.body) throw new Error("SSE 连接失败");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const part of parts) {
            const line = part.split("\n").find((l) => l.startsWith("data:"));
            if (!line) continue;
            const json = line.slice(5).trim();
            if (!json) continue;
            const e = JSON.parse(json) as AgentStreamEvent;
            opts.onEvent(e);
            if (isTerminal(e)) sawTerminal = true;
          }
        }
      } catch (err) {
        if (opts.signal?.aborted) return;
        // 网络错误：落入下方重连逻辑
      }
      if (sawTerminal) return;
      attempt += 1;
      if (attempt > maxRetries) throw new Error("连接多次重连仍失败，请点击恢复");
      await new Promise((r) => setTimeout(r, Math.min(800 * attempt, 5000)));
    }
  },
};
