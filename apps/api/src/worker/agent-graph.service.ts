import { Injectable, Logger } from "@nestjs/common";
import { StateGraph, Annotation, MemorySaver, START, END } from "@langchain/langgraph";
import { AgentStreamEvent, ResolvedProvider } from "@agent-platform/core";
import { PrismaService } from "../prisma/prisma.service";
import { AgentsService, type RuntimeAgent } from "../agents/agents.service";
import { SettingsService } from "../settings/settings.service";
import { RunEventService } from "./run-event.service";
import { ProviderConfigService } from "../provider-config/provider-config.service";
import {
  TOOL_DEFINITIONS,
  executeToolWithTimeout,
  validateToolArgs,
  isHighRiskTool,
  resolveAgentTools,
  TOOL_DEFAULT_TIMEOUT_MS,
  type ToolExecOutcome,
} from "../chat/tools";
import { createChatAdapter, parseToolArgs, type NormalizedToolCall } from "./llm";
import { compressHistory } from "./compress";

const MAX_TOOL_ROUNDS = 6;
/** #31 工具并发执行上限（单轮工具调用的最大并发数） */
const TOOL_CONCURRENCY = 5;
/** #19 工具执行默认超时（与 LLM 60s 超时分立） */
const TOOL_TIMEOUT_MS = TOOL_DEFAULT_TIMEOUT_MS;
/** #23 触发历史压缩的阈值（估算 token 占上限比例） */
const COMPRESS_TOKEN_RATIO = 0.7;

interface AgentUsage {
  promptTokens: number;
  completionTokens: number;
}

/**
 * 基于 LangGraph 的 Agent 执行图（生产化执行核心）。
 *
 * 图结构（真实编译的 StateGraph，带 MemorySaver checkpoint）：
 *   START → route ─┬─(有 Provider)→ agentLoop ─→ finalize → END
 *                  └─(无 Provider)→ mockAgent ─→ finalize → END
 *
 * 每个节点产生的 AgentStreamEvent 都通过 RunEventService 落库（append-only 事件日志），
 * 与「推送」彻底解耦；SSE 端 replay + tail 即可拿到实时流。
 *
 * 复用 ./tools 的 executeTool / TOOL_DEFINITIONS；本地路由、LLM 流式、mock 逻辑迁移自原 RunnerService。
 * 本文件整合了第 3 批里程碑能力：#19 工具超时/重试、#20 失败行动卡、#21 工具审批、#22 参数校验、
 * #23 历史压缩、#24 跨厂商 provider 归一、#25 成本按 agent 归因、#31 多工具真并发。
 */
@Injectable()
export class AgentGraphService {
  private readonly logger = new Logger(AgentGraphService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agents: AgentsService,
    private readonly settings: SettingsService,
    private readonly runEvent: RunEventService,
    private readonly provider: ProviderConfigService,
  ) {}

  // ---------- 事件落库（执行 → 推送 解耦枢纽） ----------
  private async emit(runId: string, event: AgentStreamEvent): Promise<void> {
    await this.runEvent.append(runId, event);
  }

  // ---------- LangGraph 状态定义 ----------
  private readonly StateAnnotation = Annotation.Root({
    runId: Annotation<string>(),
    workspaceId: Annotation<string>(),
    sessionId: Annotation<string>(),
    userMessage: Annotation<string>(),
    history: Annotation<Array<{ role: "user" | "assistant"; content: string }>>(),
    resolved: Annotation<ResolvedProvider>(),
    messages: Annotation<Array<{ role: string; content: any }>>(),
    agentId: Annotation<string>(),
    agentName: Annotation<string>(),
    tools: Annotation<string[]>(),
    budget: Annotation<{ cap: number; used: number }>(),
    baseEstimate: Annotation<number>(),
    // #25 按 agent 维度的用量归因（prompt/completion token 累计）
    usageByAgent: Annotation<Record<string, AgentUsage>>(),
    answer: Annotation<string>(),
    limited: Annotation<boolean>(),
    failed: Annotation<boolean>(),
    useMock: Annotation<boolean>(),
    done: Annotation<boolean>(),
  });

  // ---------- 用量归因辅助（#25） ----------
  private addUsage(
    agentName: string,
    tokens: number,
    usageByAgent: Record<string, AgentUsage>,
    budget: { cap: number; used: number },
  ): void {
    budget.used += tokens;
    const u = (usageByAgent[agentName] = usageByAgent[agentName] || { promptTokens: 0, completionTokens: 0 });
    u.completionTokens += tokens;
  }

  // ---------- 失败行动卡辅助（#20） ----------
  private async emitGuidance(
    runId: string,
    opts: {
      suggestions?: string[];
      actions?: Array<"retry" | "degrade_model" | "handoff_human" | "resume">;
      canHandoff?: boolean;
    } = {},
  ): Promise<void> {
    await this.emit(runId, {
      type: "run.guidance",
      runId,
      suggestions: opts.suggestions ?? ["可重试运行，或转人工接管"],
      canHandoff: opts.canHandoff ?? true,
      notifyOnRecovery: true,
      actions: opts.actions ?? ["retry", "handoff_human"],
    });
  }

  /** 失败并附带行动卡：更新终态 + emit run.guidance + run.failed（供前端渲染失败行动卡，#20） */
  private async failRun(
    runId: string,
    error: string,
    opts: { suggestions?: string[]; actions?: Array<"retry" | "degrade_model" | "handoff_human" | "resume"> } = {},
  ): Promise<void> {
    await this.emitGuidance(runId, opts);
    await this.prisma.agentRun
      .update({ where: { id: runId }, data: { status: "FAILED", errorMessage: error, finishedAt: new Date() } })
      .catch(() => {});
    await this.emit(runId, { type: "run.failed", runId, error });
  }

  // ---------- 节点：本地意图路由（即时派单，省一次 LLM 调度往返） ----------
  private async routeNode(state: any): Promise<any> {
    const { runId, workspaceId, userMessage, history } = state;
    const agentList = await this.agents.getActiveAgents(workspaceId);
    if (agentList.length === 0) {
      await this.prisma.agentRun
        .update({ where: { id: runId }, data: { status: "FAILED", finishedAt: new Date(), errorMessage: "无可用专家" } })
        .catch(() => {});
      await this.failRun(runId, "当前工作空间没有任何可用专家，请到「Agent 编排」设置页添加", {
        actions: ["handoff_human"],
      });
      return { failed: true, useMock: false, limited: false, done: true };
    }
    const route = this.routeLocal(userMessage, agentList);
    const agent = agentList.find((a) => a.id === route.agentId) ?? agentList[0];

    // 派单确定后才解析模型配置：Agent 绑定集 > 工作空间激活集 > default 集 > .env
    const resolved = await this.provider.resolve(workspaceId, agent.providerConfigName);

    const billing = await this.settings.getBilling(workspaceId);
    const tokenCap = Number(billing.perRunTokenCap) || 0;

    // #23 长会话摘要压缩：估算接近上限时，把较早轮次压成一条摘要消息（保持最近约束）
    const compressedHistory = compressHistory(history, { keepRecentTurns: 2 });
    const historyText = compressedHistory.map((m) => m.content).join("\n");
    const baseEstimate = this.estimateTokens(agent.systemPrompt + historyText + userMessage);

    const usageByAgent: Record<string, AgentUsage> = {
      [agent.name]: { promptTokens: baseEstimate, completionTokens: 0 },
    };
    const budget = { cap: tokenCap, used: baseEstimate };

    const messages: Array<{ role: string; content: any }> = [
      { role: "system", content: agent.systemPrompt },
      ...compressedHistory.map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: userMessage },
    ];

    await this.emit(runId, {
      type: "agent.routed",
      runId,
      from: "调度器（本地路由）",
      to: agent.name,
      reason: agent.providerConfigName
        ? `${route.reason}｜模型配置集：${agent.providerConfigName}（专家绑定）`
        : `${route.reason}｜模型配置集：工作空间激活集`,
    });
    await this.emit(runId, { type: "agent.started", runId, agent: agent.name });

    // 输入即逼近上限：直接拦截，避免白白发起 LLM 调用
    if (budget.cap > 0 && budget.used > budget.cap) {
      await this.failLimited(runId, budget, agent.name);
      await this.emit(runId, {
        type: "run.limited",
        runId,
        error: `输入内容已接近单次运行 token 上限（${budget.cap}），已停止以避免过度消耗。`,
      });
      return { agentId: agent.id, agentName: agent.name, tools: agent.tools, resolved, budget, baseEstimate, usageByAgent, messages, failed: false, useMock: false, limited: true, done: true };
    }

    const useMock = !(resolved.baseUrl && resolved.apiKey);
    return {
      agentId: agent.id,
      agentName: agent.name,
      tools: agent.tools,
      resolved,
      budget,
      baseEstimate,
      usageByAgent,
      messages,
      failed: false,
      useMock,
      limited: false,
      done: false,
    };
  }

  // ---------- 节点：真实 LLM 多轮工具循环 ----------
  private async agentLoopNode(state: any): Promise<any> {
    const { runId, userMessage, resolved, agentId, agentName, tools, budget, messages, baseEstimate } = state;
    const usageByAgent: Record<string, AgentUsage> = state.usageByAgent || {};
    const agentCfg = (await this.agents.getActiveAgents(state.workspaceId)).find((a) => a.id === agentId)!;
    const agentTools = await resolveAgentTools(state.workspaceId, tools);
    const adapter = createChatAdapter(resolved); // #24 跨厂商归一
    const model = agentCfg.model || resolved.model || "gpt-4o";
    const temperature = typeof agentCfg.temperature === "number" ? agentCfg.temperature : 0.3;

    let msgs = messages as any[];
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let content = "";
      let toolCalls: NormalizedToolCall[] = [];
      try {
        const r = await adapter.stream(msgs, agentTools, {
          model,
          temperature,
          onContentDelta: (chunk) => {
            content += chunk;
            this.emit(runId, { type: "agent.message", runId, agent: agentName, content: chunk }).catch(() => {});
          },
        });
        content = r.content;
        toolCalls = r.toolCalls;
      } catch (e: any) {
        // LLM 调用失败（超时 / 接口错误）：失败行动卡 + 终态
        await this.failRun(runId, String(e?.message ?? e), {
          suggestions: ["模型调用失败，可重试运行、或降级到更稳定的模型、或转人工接管"],
          actions: ["retry", "degrade_model", "handoff_human"],
        });
        return { messages: msgs, budget, usageByAgent, answer: "", limited: false, failed: true, done: true };
      }

      if (toolCalls.length > 0) {
        msgs = [
          ...msgs,
          {
            role: "assistant",
            content: content || null,
            tool_calls: toolCalls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: { name: tc.function.name, arguments: tc.function.arguments },
            })),
          },
        ];

        // #31 多工具真并发：带并发上限的池，每个工具独立 emit tool.called/tool.result（成对 + 计时）
        let anyToolFailed = false;
        await this.runPool(toolCalls, TOOL_CONCURRENCY, async (tc) => {
          const callId = tc.id;
          const startedAt = Date.now();
          const args = parseToolArgs(tc.function.arguments);
          const toolName = tc.function.name;

          // #21 高风险工具审批（best-effort：发出审批事件并继续，真正阻塞门控需共享审批存储，见汇报）
          if (await isHighRiskTool(toolName, state.workspaceId)) {
            await this.emit(runId, {
              type: "tool.approval_required",
              runId,
              tool: toolName,
              reason: "高风险工具（写操作）需人工审批",
              approvers: ["admin", "owner"],
              actionSummary: `将执行工具 ${toolName}，参数：${JSON.stringify(args).slice(0, 200)}`,
              policy: "高风险工具",
            });
          }

          await this.emit(runId, { type: "tool.called", runId, tool: toolName, args, callId, startedAt });

          // #22 结构化输出稳健性：工具参数结构校验，不合格则发 tool.failed 并把错误喂回模型重试
          const def = agentTools.find((d) => d.function.name === toolName);
          const validation = validateToolArgs(def?.function?.parameters, args);
          if (!validation.ok) {
            const finishedAt = Date.now();
            await this.emit(runId, {
              type: "tool.failed",
              runId,
              tool: toolName,
              error: `参数校验失败：${validation.error}`,
              kind: "error",
              retriable: true,
              reason: `validation: ${validation.error}`,
              callId,
              startedAt,
              finishedAt,
            });
            msgs.push({
              role: "tool",
              tool_call_id: callId,
              content: JSON.stringify({ error: `参数校验失败：${validation.error}` }),
            });
            anyToolFailed = true;
            return;
          }

          // #19 工具超时 + 单次自动重试
          const outcome: ToolExecOutcome = await executeToolWithTimeout(toolName, args, {
            timeoutMs: TOOL_TIMEOUT_MS,
            workspaceId: state.workspaceId,
          });
          const finishedAt = Date.now();
          const outErr = (outcome.result as any)?.error;
          if (outcome.failed) {
            const errMsg = String(outErr ?? outcome.reason ?? "工具执行失败");
            await this.emit(runId, {
              type: "tool.failed",
              runId,
              tool: toolName,
              error: errMsg,
              kind: outcome.kind ?? "error",
              retriable: true,
              reason: outcome.reason,
              callId,
              startedAt,
              finishedAt,
            });
            msgs.push({ role: "tool", tool_call_id: callId, content: JSON.stringify({ error: errMsg }) });
            anyToolFailed = true;
          } else {
            await this.emit(runId, { type: "tool.result", runId, tool: toolName, result: outcome.result, callId, finishedAt });
            if (outcome.retrieval) await this.emit(runId, { type: "retrieval.result", runId, documents: outcome.retrieval });
            msgs.push({ role: "tool", tool_call_id: callId, content: JSON.stringify(outcome.result) });
          }
          await this.persistStep(runId, toolName, args, outcome.result, agentName);
          this.addUsage(agentName, this.estimateTokens(JSON.stringify(outcome.result)), usageByAgent, budget);
        });

        // 本轮有工具失败：发出失败行动卡 + 暂停交人工信号（#20），模型仍可在下轮自我纠正
        if (anyToolFailed) {
          await this.emitGuidance(runId, {
            suggestions: ["部分工具执行失败，模型可重试或调整参数；亦可降级模型 / 转人工接管"],
            actions: ["retry", "degrade_model", "handoff_human"],
          });
          await this.emit(runId, { type: "run.pause", runId, reason: "存在工具执行失败，可暂停并转人工接管" });
        }

        if (budget.cap > 0 && budget.used > budget.cap) {
          const msg = `（已达到单次运行 token 上限 ${budget.cap}，停止以避免过度消耗）`;
          await this.emit(runId, { type: "agent.message", runId, agent: agentName, content: msg });
          await this.failLimited(runId, budget, agentName);
          await this.emit(runId, {
            type: "run.limited",
            runId,
            error: `本次运行已触发单次 token 上限（cap=${budget.cap}），已停止。`,
          });
          return { messages: msgs, budget, usageByAgent, answer: msg, limited: true, done: true };
        }
        continue;
      }

      const answer = content || "(模型未返回内容)";
      budget.used += this.estimateTokens(content || "");
      this.addUsage(agentName, this.estimateTokens(content || ""), usageByAgent, budget);
      return { messages: msgs, budget, usageByAgent, answer, limited: false, done: true };
    }

    const fallback = "（已达到最大工具调用轮数，停止以避免死循环）";
    await this.emit(runId, { type: "agent.message", runId, agent: agentName, content: fallback });
    budget.used += this.estimateTokens(fallback);
    this.addUsage(agentName, this.estimateTokens(fallback), usageByAgent, budget);
    return { messages: msgs, budget, usageByAgent, answer: fallback, limited: false, done: true };
  }

  // ---------- 节点：无密钥时的 mock 演示 ----------
  private async mockAgentNode(state: any): Promise<any> {
    const { runId, userMessage, agentName, tools, budget } = state;
    const usageByAgent: Record<string, AgentUsage> = state.usageByAgent || {};
    const plan: Array<{ name: string; args: Record<string, unknown> }> = [];
    if (/时间|几点|日期|date|time|now|今天|现在/i.test(userMessage)) plan.push({ name: "get_current_time", args: {} });
    const exprMatch = userMessage.match(/[\d\s.+\-*/()]{3,}/);
    if (/计算|多少|等于|结果|算|乘以|除以/i.test(userMessage) && exprMatch)
      plan.push({ name: "calculator", args: { expression: exprMatch[0].trim() } });
    if (/查|文档|知识库|检索|资料|排查|wiki|kb/i.test(userMessage))
      plan.push({ name: "search_docs", args: { query: userMessage.slice(0, 24) } });
    if (/翻译|translate/i.test(userMessage)) plan.push({ name: "translate_text", args: { text: userMessage, from: "auto", to: "en" } });
    if (/github/i.test(userMessage)) plan.push({ name: "get_github_user", args: { username: "octocat" } });
    if (/猫|冷知识/i.test(userMessage)) plan.push({ name: "get_cat_fact", args: {} });

    const steps = plan.filter((s) => tools.includes(s.name));
    const results: Record<string, any> = {};
    let anyToolFailed = false;
    for (const step of steps) {
      const callId = `call_${step.name}_${Math.random().toString(36).slice(2, 8)}`;
      const startedAt = Date.now();
      if (await isHighRiskTool(step.name, state.workspaceId)) {
        await this.emit(runId, {
          type: "tool.approval_required",
          runId,
          tool: step.name,
          reason: "高风险工具（写操作）需人工审批",
          approvers: ["admin", "owner"],
          actionSummary: `将执行工具 ${step.name}`,
          policy: "高风险工具",
        });
      }
      await this.emit(runId, { type: "tool.called", runId, tool: step.name, args: step.args, callId, startedAt });
      const outcome = await executeToolWithTimeout(step.name, step.args, {
        timeoutMs: TOOL_TIMEOUT_MS,
        workspaceId: state.workspaceId,
      });
      const finishedAt = Date.now();
      const outErr = (outcome.result as any)?.error;
      if (outcome.failed) {
        const errMsg = String(outErr ?? outcome.reason ?? "工具执行失败");
        await this.emit(runId, {
          type: "tool.failed",
          runId,
          tool: step.name,
          error: errMsg,
          kind: outcome.kind ?? "error",
          retriable: true,
          reason: "mock 工具执行失败",
          callId,
          startedAt,
          finishedAt,
        });
        results[step.name] = { error: errMsg };
        anyToolFailed = true;
      } else {
        await this.emit(runId, { type: "tool.result", runId, tool: step.name, result: outcome.result, callId, finishedAt });
        if (outcome.retrieval) await this.emit(runId, { type: "retrieval.result", runId, documents: outcome.retrieval });
        results[step.name] = outcome.result;
      }
      await this.persistStep(runId, step.name, step.args, outcome.result, agentName);
      budget.used += this.estimateTokens(JSON.stringify(outcome.result));
      this.addUsage(agentName, this.estimateTokens(JSON.stringify(outcome.result)), usageByAgent, budget);
    }

    if (anyToolFailed) {
      await this.emitGuidance(runId, {
        suggestions: ["演示模式下部分工具失败，可重试或转人工接管"],
        actions: ["retry", "handoff_human"],
      });
    }

    if (budget.cap > 0 && budget.used > budget.cap) {
      await this.failLimited(runId, budget, agentName);
      await this.emit(runId, {
        type: "run.limited",
        runId,
        error: `本次运行已触发单次 token 上限（cap=${budget.cap}），已停止。`,
      });
      return { budget, usageByAgent, answer: `（已达到单次运行 token 上限 ${budget.cap}，已停止）`, limited: true, done: true };
    }

    let answer: string;
    if (steps.length > 0) {
      const lines = steps.map((step) => {
        const r = results[step.name];
        if (step.name === "get_current_time") return `🕒 当前时间：${r.time}`;
        if (step.name === "calculator") return `🧮 ${r.expression} = ${r.value}`;
        if (step.name === "search_docs") return `📚 检索到 ${r.count} 篇文档（如「${r.documents?.[0]?.title ?? "暂无"}」）`;
        if (step.name === "translate_text")
          return `🌐 翻译：${typeof r === "string" ? r : r?.translatedText ?? JSON.stringify(r)}`;
        if (step.name === "get_github_user") return `👤 GitHub 用户：${r?.login ?? "未知"}`;
        if (step.name === "get_cat_fact") return `🐱 ${typeof r === "string" ? r : r?.fact ?? JSON.stringify(r)}`;
        return `🔧 已调用 ${step.name}`;
      });
      answer =
        `【${agentName} · 演示模式】\n` +
        lines.join("\n") +
        `\n\n配置真实 Provider 后，模型会自主决定是否调用工具并生成连贯回答。`;
    } else {
      answer =
        `【${agentName}】演示回答：当前未配置 API Key，由「${agentName}」处理你的问题。\n\n` +
        `你刚才说：「${userMessage.slice(0, 40)}${userMessage.length > 40 ? "…" : ""}」`;
    }
    await this.streamText(runId, agentName, answer);
    budget.used += this.estimateTokens(answer);
    this.addUsage(agentName, this.estimateTokens(answer), usageByAgent, budget);
    return { budget, usageByAgent, answer, limited: false, done: true };
  }

  // ---------- 节点：收尾（落库答案 / 标记终态 / 发完成事件 + #25 用量事件） ----------
  private async finalizeNode(state: any): Promise<any> {
    const { runId, sessionId, workspaceId, answer, limited, failed, budget, baseEstimate, usageByAgent } = state;
    if (failed || limited) {
      // 失败/受限运行：状态与事件已在前面节点写入，这里无需再处理
      return { done: true };
    }
    const completionTokens = Math.max(0, budget.used - (baseEstimate ?? 0));
    const promptTokens = baseEstimate ?? 0;
    const costUsd = Number((((promptTokens + completionTokens) / 1000) * 0.01).toFixed(4));

    await this.prisma.message
      .create({ data: { workspaceId, sessionId, runId, role: "assistant", content: answer } })
      .catch(() => {});
    await this.prisma.agentRun
      .update({
        where: { id: runId },
        data: { status: "COMPLETED", finishedAt: new Date(), totalTokens: budget.used, totalCost: costUsd },
      })
      .catch(() => {});

    // #25 成本按 agent 维度归因：本 run 的 byAgent 明细 + 本会话累计
    const byAgent = Object.entries((usageByAgent || {}) as Record<string, AgentUsage>).map(([agent, u]) => ({
      agent,
      promptTokens: u.promptTokens,
      completionTokens: u.completionTokens,
      costUsd: Number((((u.promptTokens + u.completionTokens) / 1000) * 0.01).toFixed(4)),
    }));
    // 本会话累计：历史已完成 run 的 token/cost 之和 + 本次
    const prior = await this.prisma.agentRun
      .aggregate({
        where: { sessionId, NOT: { id: runId }, status: "COMPLETED" },
        _sum: { totalTokens: true, totalCost: true },
      })
      .catch(() => ({ _sum: { totalTokens: null, totalCost: null } }));
    const priorTokens = Number(prior._sum.totalTokens ?? 0);
    const priorCost = Number(prior._sum.totalCost ?? 0);
    const sessionTotalTokens = priorTokens + budget.used;
    const sessionCostUsd = Number((priorCost + costUsd).toFixed(4));
    await this.emit(runId, {
      type: "usage",
      runId,
      byAgent,
      session: {
        promptTokens,
        completionTokens: Math.max(0, sessionTotalTokens - promptTokens),
        costUsd: sessionCostUsd,
      },
    });

    await this.emit(runId, { type: "token.usage", runId, promptTokens, completionTokens, costUsd });
    await this.emit(runId, { type: "run.completed", runId, output: answer });
    return { done: true };
  }

  // ---------- 构建并编译图 ----------
  buildGraph() {
    const wf = new StateGraph(this.StateAnnotation)
      .addNode("route", this.routeNode.bind(this))
      .addNode("agentLoop", this.agentLoopNode.bind(this))
      .addNode("mockAgent", this.mockAgentNode.bind(this))
      .addNode("finalize", this.finalizeNode.bind(this))
      .addEdge(START, "route")
      .addConditionalEdges(
        "route",
        (s: any) => (s.failed || s.limited ? "finalize" : s.useMock ? "mockAgent" : "agentLoop"),
        { agentLoop: "agentLoop", mockAgent: "mockAgent", finalize: "finalize" },
      )
      .addEdge("agentLoop", "finalize")
      .addEdge("mockAgent", "finalize")
      .addEdge("finalize", END);
    return wf.compile({ checkpointer: new MemorySaver() });
  }

  /**
   * 执行一个运行（由 Worker 调用）；threadId=runId 使 checkpoint 按运行隔离。
   * 注意：Provider 配置不再由调用方预解析传入，而是在 route 节点确定专家后按其绑定的配置集解析。
   */
  async execute(input: {
    runId: string;
    workspaceId: string;
    sessionId: string;
    userMessage: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
  }): Promise<void> {
    const graph = this.buildGraph();
    const initialState = {
      runId: input.runId,
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      userMessage: input.userMessage,
      history: input.history,
      resolved: {} as ResolvedProvider,
      messages: [],
      agentId: "",
      agentName: "",
      tools: [],
      budget: { cap: 0, used: 0 },
      baseEstimate: 0,
      usageByAgent: {},
      answer: "",
      limited: false,
      done: false,
    };
    await graph.invoke(initialState as any, { configurable: { thread_id: input.runId } });
  }

  // ===================== 复用自原 RunnerService 的工具方法 =====================
  private async failLimited(runId: string, budget: { cap: number; used: number }, agentName = "Assistant") {
    await this.prisma.agentRun
      .update({
        where: { id: runId },
        data: {
          status: "LIMITED",
          finishedAt: new Date(),
          errorMessage: `触发单次运行 token 上限（cap=${budget.cap}），已停止以避免过度消耗。`,
          totalTokens: budget.used,
        },
      })
      .catch(() => {});
    // 受限态：发出失败行动卡（含降级/转人工）与暂停交人工信号（#20）
    await this.emitGuidance(runId, {
      suggestions: ["已达单次 token 上限，可降级到更小模型、或转人工接管后继续"],
      actions: ["degrade_model", "handoff_human", "retry"],
    });
    await this.emit(runId, { type: "run.pause", runId, reason: "达到单次运行 token 上限，可暂停并转人工接管" });
  }

  private routeLocal(
    userMessage: string,
    agents: RuntimeAgent[],
  ): { agentId: string; reason: string } {
    const intentRules: Array<{ id: string; re: RegExp }> = [
      { id: "retrieval_expert", re: /查|文档|知识库|检索|资料|排查|wiki|报错|产品|接入|计费|审批|faq|怎么处理|如何|为什么|原因/i },
      { id: "translator", re: /翻译|translate|英文|日文|github|冷知识|猫|外国|外语/i },
      { id: "data_analyst", re: /计算|多少|等于|天气|几点|时间|日期|温度|现在几点|当前时间/i },
    ];
    let bestId: string | null = null;
    let bestScore = 0;
    for (const a of agents) {
      let score = 0;
      for (const rule of intentRules) {
        if (rule.id === a.id && rule.re.test(userMessage)) score += 5;
      }
      const text = userMessage.toLowerCase();
      for (const t of a.tools) {
        const kw = t.replace(/_/g, " ").toLowerCase();
        if (text.includes(kw)) score += 3;
      }
      if (text.includes(a.name.toLowerCase())) score += 3;
      for (const chunk of this.chunkText(userMessage)) {
        if ((a.description || "").toLowerCase().includes(chunk)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestId = a.id;
      }
    }
    const chosen = agents.find((a) => a.id === bestId) ?? agents[0];
    const reason =
      bestScore >= 5
        ? "命中专家意图，本地路由直接派单（省去一次 LLM 调度往返）"
        : bestScore > 0
          ? "命中风控/工具/专家关键词，本地路由派单（省去一次 LLM 调度往返）"
          : "无明确意图，交由通用助手";
    return { agentId: chosen.id, reason };
  }

  private chunkText(s: string): string[] {
    const clean = s.replace(/[\s\p{P}]+/gu, "");
    if (clean.length > 60) return [];
    const out: string[] = [];
    for (let n = 2; n <= 4; n++) {
      for (let i = 0; i + n <= clean.length; i++) out.push(clean.slice(i, i + n));
    }
    return out;
  }

  private estimateTokens(text: string): number {
    return Math.ceil((text?.length || 0) / 4);
  }

  private async streamText(runId: string, agent: string, text: string) {
    const chunks = text.match(/[\s\S]{1,4}/g) ?? [text];
    for (const c of chunks) {
      await this.emit(runId, { type: "agent.message", runId, agent, content: c }).catch(() => {});
      const delay = 8 + Math.floor(Math.random() * 16);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  private async persistStep(runId: string, tool: string, args: unknown, output: unknown, agentName = "Assistant") {
    await this.prisma.runStep
      .create({
        data: {
          runId,
          nodeName: tool,
          agentName,
          type: "tool",
          status: "COMPLETED",
          input: args as any,
          output: output as any,
        },
      })
      .catch(() => {});
  }

  /** #31 带并发上限的任务池：并发执行 items，最多 limit 个同时进行 */
  private async runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
    if (items.length === 0) return;
    let cursor = 0;
    const executors = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]);
      }
    });
    await Promise.all(executors);
  }
}
