import { beforeEach, describe, expect, it, vi } from "vitest";

// 共享 adapter 计数器：跨多次 createChatAdapter 实例累计，模拟 LLM 多轮行为
const { adapterState } = vi.hoisted(() => ({ adapterState: { streamCalls: 0 } }));

// 用假 LLM 适配器替换真实 provider 调用；保留真实 parseToolArgs
vi.mock("./llm", async (importOriginal: any) => {
  const orig = await importOriginal();
  return {
    ...orig,
    createChatAdapter: vi.fn(() => ({
      vendor: "openai-compat",
      stream: async () => {
        adapterState.streamCalls++;
        if (adapterState.streamCalls === 1) {
          // 首轮：模型决定调用一个高风险写工具
          return { content: "", toolCalls: [{ id: "call_dw", function: { name: "dangerous_write", arguments: "{}" } }] };
        }
        // 后续轮：无工具调用，直接产出最终回答
        return { content: "最终回答", toolCalls: [] };
      },
    })),
  };
});

// 替换工具风险判定 / 执行 / 解析，使测试不依赖真实 MCP 与网络
vi.mock("../chat/tools", () => ({
  TOOL_DEFINITIONS: [],
  TOOL_DEFAULT_TIMEOUT_MS: 5000,
  isHighRiskTool: vi.fn(async (name: string) => name === "dangerous_write"),
  executeToolWithTimeout: vi.fn(async (name: string, args: any) => ({ failed: false, result: { ok: true, tool: name, args } })),
  resolveAgentTools: vi.fn(async (_ws: string, tools: string[]) =>
    (tools || []).map((name) => ({ type: "function", function: { name, parameters: {} } })),
  ),
  validateToolArgs: vi.fn(() => ({ ok: true })),
}));

import { AgentGraphService } from "./agent-graph.service";
import { ApprovalService } from "../approval/approval.service";

function makePrisma() {
  const agentRuns: any[] = [];
  const messages: any[] = [];
  const runSteps: any[] = [];
  const toolApprovals: any[] = [];
  return {
    agentRun: {
      findUnique: vi.fn(async ({ where }: any) => agentRuns.find((r) => r.id === where.id) ?? null),
      update: vi.fn(async ({ where, data }: any) => {
        let r = agentRuns.find((x) => x.id === where.id);
        if (!r) {
          r = { id: where.id };
          agentRuns.push(r);
        }
        Object.assign(r, data);
        return r;
      }),
      aggregate: vi.fn(async () => ({ _sum: { totalTokens: null, totalCost: null } })),
      create: vi.fn(async ({ data }: any) => {
        const r = { ...data };
        agentRuns.push(r);
        return r;
      }),
    },
    message: { create: vi.fn(async (d: any) => {
      messages.push(d);
      return d;
    }) },
    runStep: { create: vi.fn(async (d: any) => {
      runSteps.push(d);
      return d;
    }) },
    toolApproval: {
      findUnique: vi.fn(async ({ where }: any) => {
        const { runId, callId } = where.runId_callId;
        return toolApprovals.find((r) => r.runId === runId && r.callId === callId) ?? null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const r = { ...data, id: "ta_" + toolApprovals.length, createdAt: new Date(), updatedAt: new Date() };
        toolApprovals.push(r);
        return r;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const r = toolApprovals.find((x) => x.id === where.id)!;
        Object.assign(r, data, { updatedAt: new Date() });
        return r;
      }),
      findMany: vi.fn(async ({ where }: any) =>
        toolApprovals.filter((r) => r.runId === where.runId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      ),
      findFirst: vi.fn(async ({ where }: any) => {
        const matched = toolApprovals
          .filter((r) => r.runId === where.runId && where.status.in.includes(r.status))
          .sort((a, b) => (a.decidedAt?.getTime?.() ?? 0) - (b.decidedAt?.getTime?.() ?? 0));
        return matched[0] ?? null;
      }),
    },
    _agentRuns: agentRuns,
    _toolApprovals: toolApprovals,
  } as any;
}

function makeAgents() {
  return {
    getActiveAgents: vi.fn(async () => [
      {
        id: "a1",
        name: "Demo Agent",
        systemPrompt: "你是演示助手",
        providerConfigName: null,
        model: null,
        temperature: undefined,
        tools: ["dangerous_write"],
      },
    ]),
  } as any;
}

function makeSettings() {
  return { getBilling: vi.fn(async () => ({ perRunTokenCap: 0 })) } as any;
}
function makeRunEvent() {
  const events: any[] = [];
  return { append: vi.fn(async (runId: string, ev: any) => { events.push(ev); }), _events: events } as any;
}
function makeProvider() {
  return { resolve: vi.fn(async () => ({ provider: "openai", baseUrl: "https://x/v1", apiKey: "k" })) } as any;
}

function buildService() {
  const prisma = makePrisma();
  const agents = makeAgents();
  const settings = makeSettings();
  const runEvent = makeRunEvent();
  const provider = makeProvider();
  const approval = new ApprovalService(prisma);
  const svc = new AgentGraphService(prisma, agents, settings, runEvent, provider, approval);
  return { svc, prisma, runEvent, approval };
}

describe("AgentGraphService 工具级阻塞审批（Phase 2 interrupt/resume）", () => {
  beforeEach(() => {
    adapterState.streamCalls = 0;
  });

  it("高风险工具：首轮挂起并落 PENDING + WAITING_HUMAN，人工通过后 resume 真实执行工具并 COMPLETED", async () => {
    const { svc, prisma, runEvent, approval } = buildService();
    const runId = "r-approve";

    await svc.execute({ runId, workspaceId: "w1", sessionId: "s1", userMessage: "请写入数据", history: [] });

    // 挂起后状态：一条 PENDING 审批 + run 置 WAITING_HUMAN
    const approvals = prisma._toolApprovals;
    expect(approvals.length).toBe(1);
    expect(approvals[0].status).toBe("PENDING");
    expect(approvals[0].tool).toBe("dangerous_write");
    expect(prisma._agentRuns.find((r: any) => r.id === runId)?.status).toBe("WAITING_HUMAN");

    // 发出 tool.approval_required 且携带 approvalId
    const reqEv = runEvent._events.find((e) => e.type === "tool.approval_required");
    expect(reqEv).toBeTruthy();
    expect(reqEv.approvalId).toBe(approvals[0].id);

    // 人工通过
    await approval.decide(approvals[0].id, "approve", "admin");

    // 恢复执行
    await svc.resume(runId, "approve");

    // 工具被真实执行（tool.result 出现），且 run 终态 COMPLETED
    expect(runEvent._events.some((e) => e.type === "tool.result" && e.tool === "dangerous_write")).toBe(true);
    expect(runEvent._events.some((e) => e.type === "run.completed")).toBe(true);
    expect(prisma._agentRuns.find((r: any) => r.id === runId)?.status).toBe("COMPLETED");
    // 审批记录已置 APPROVED
    expect(prisma._toolApprovals[0].status).toBe("APPROVED");
    // 仅一次工具执行（挂起缓存生效，resume 未重复调用 LLM 产生新工具）
    expect(adapterState.streamCalls).toBe(2);
  });

  it("高风险工具：人工拒绝后 resume，工具标记 failed(kind=rejected) 且 run 仍 COMPLETED", async () => {
    const { svc, prisma, runEvent, approval } = buildService();
    const runId = "r-reject";

    await svc.execute({ runId, workspaceId: "w1", sessionId: "s1", userMessage: "请写入数据", history: [] });
    const approvalId = prisma._toolApprovals[0].id;
    await approval.decide(approvalId, "reject", "owner");

    await svc.resume(runId, "reject");

    const failedEv = runEvent._events.find((e) => e.type === "tool.failed" && e.tool === "dangerous_write");
    expect(failedEv).toBeTruthy();
    expect(failedEv.kind).toBe("rejected");
    expect(runEvent._events.some((e) => e.type === "run.completed")).toBe(true);
    expect(prisma._agentRuns.find((r: any) => r.id === runId)?.status).toBe("COMPLETED");
    expect(prisma._toolApprovals[0].status).toBe("REJECTED");
  });

  it("非高风险工具：不挂起，直接执行并 COMPLETED（无 ToolApproval 记录）", async () => {
    // 让 mock LLM 首轮返回非高风险工具
    adapterState.streamCalls = 0;
    const { svc, prisma, runEvent } = buildService();
    const runId = "r-safe";

    // 覆盖 adapter：首轮返回 get_current_time（非高风险），次轮无工具调用
    const { createChatAdapter } = await import("./llm");
    (createChatAdapter as any).mockImplementation(() => {
      let n = 0;
      return {
        vendor: "openai-compat",
        stream: async () => {
          n++;
          if (n === 1) return { content: "", toolCalls: [{ id: "call_t", function: { name: "get_current_time", arguments: "{}" } }] };
          return { content: "现在是 12:00", toolCalls: [] };
        },
      };
    });

    await svc.execute({ runId, workspaceId: "w1", sessionId: "s1", userMessage: "现在几点", history: [] });

    expect(prisma._toolApprovals.length).toBe(0);
    expect(runEvent._events.some((e) => e.type === "run.completed")).toBe(true);
    expect(prisma._agentRuns.find((r: any) => r.id === runId)?.status).toBe("COMPLETED");
  });
});
