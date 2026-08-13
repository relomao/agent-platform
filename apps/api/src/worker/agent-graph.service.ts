import { Injectable, Logger } from "@nestjs/common";
import { StateGraph, Annotation, MemorySaver, START, END } from "@langchain/langgraph";
import { AgentStreamEvent, ResolvedProvider } from "@agent-platform/core";
import { PrismaService } from "../prisma/prisma.service";
import { AgentsService, type RuntimeAgent } from "../agents/agents.service";
import { SettingsService } from "../settings/settings.service";
import { RunEventService } from "./run-event.service";
import { ProviderConfigService } from "../provider-config/provider-config.service";
import { TOOL_DEFINITIONS, executeTool } from "../chat/tools";

const MAX_TOOL_ROUNDS = 6;

/**
 * 基于 LangGraph 的 Agent 执行图（生产化执行核心）。
 *
 * 图结构（真实编译的 StateGraph，带 MemorySaver checkpoint）：
 *   START → route ─┬─(有 Provider)→ agentLoop ─→ finalize → END
 *                  └─(无 Provider)→ mockAgent ─→ finalize → END
 *
 * 每个节点产生的 AgentStreamEvent 都通过 RunEventService 落库（append-only 事件日志），
 * 与「推送」彻底解耦；SSE 端 replay + tail 即可拿到实时流。图在节点边界做 checkpoint，
 * 崩溃可在进程内从最近节点续跑（跨进程持久化 checkpoint 后续可换 PostgresSaver）。
 *
 * 复用 ./tools 的 executeTool / TOOL_DEFINITIONS；本地路由、LLM 流式、mock 逻辑迁移自原 RunnerService。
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
    answer: Annotation<string>(),
    limited: Annotation<boolean>(),
    failed: Annotation<boolean>(),
    useMock: Annotation<boolean>(),
    done: Annotation<boolean>(),
  });

  // ---------- 节点：本地意图路由（即时派单，省一次 LLM 调度往返） ----------
  private async routeNode(state: any): Promise<any> {
    const { runId, workspaceId, userMessage, history } = state;
    const agentList = await this.agents.getActiveAgents(workspaceId);
    if (agentList.length === 0) {
      await this.prisma.agentRun
        .update({ where: { id: runId }, data: { status: "FAILED", finishedAt: new Date(), errorMessage: "无可用专家" } })
        .catch(() => {});
      await this.emit(runId, {
        type: "run.failed",
        runId,
        error: "当前工作空间没有任何可用专家，请到「Agent 编排」设置页添加",
      });
      return { failed: true, useMock: false, limited: false, done: true };
    }
    const route = this.routeLocal(userMessage, agentList);
    const agent = agentList.find((a) => a.id === route.agentId) ?? agentList[0];

    // 派单确定后才解析模型配置：Agent 绑定集 > 工作空间激活集 > default 集 > .env
    // 这样同一工作空间内不同专家可以跑在不同 Provider/模型上（如翻译走便宜模型、分析走强模型）
    const resolved = await this.provider.resolve(workspaceId, agent.providerConfigName);

    const billing = await this.settings.getBilling(workspaceId);
    const tokenCap = Number(billing.perRunTokenCap) || 0;
    const historyText = history.map((m: { role: string; content: string }) => m.content).join("\n");
    const baseEstimate = this.estimateTokens(agent.systemPrompt + historyText + userMessage);
    const budget = { cap: tokenCap, used: baseEstimate };

    const messages: Array<{ role: string; content: any }> = [
      { role: "system", content: agent.systemPrompt },
      ...history.map((m: { role: string; content: string }) => ({ role: m.role, content: m.content })),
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
      await this.failLimited(runId, budget);
      await this.emit(runId, {
        type: "run.limited",
        runId,
        error: `输入内容已接近单次运行 token 上限（${budget.cap}），已停止以避免过度消耗。`,
      });
      return { agentId: agent.id, agentName: agent.name, tools: agent.tools, resolved, budget, baseEstimate, messages, failed: false, useMock: false, limited: true, done: true };
    }

    const useMock = !(resolved.baseUrl && resolved.apiKey);
    return {
      agentId: agent.id,
      agentName: agent.name,
      tools: agent.tools,
      resolved,
      budget,
      baseEstimate,
      messages,
      failed: false,
      useMock,
      limited: false,
      done: false,
    };
  }

  // ---------- 节点：真实 LLM 多轮工具循环 ----------
  private async agentLoopNode(state: any): Promise<any> {
    const { runId, userMessage, history, resolved, agentId, agentName, tools, budget, messages } = state;
    const agentCfg = (await this.agents.getActiveAgents(state.workspaceId)).find((a) => a.id === agentId)!;
    const agentTools = TOOL_DEFINITIONS.filter((d) => tools.includes(d.function.name));

    let msgs = messages as any[];
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const { content, toolCalls } = await this.streamChat(runId, resolved, agentCfg, msgs, agentTools);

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
        for (const tc of toolCalls) {
          let args: Record<string, unknown> = {};
          try {
            args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch {
            args = {};
          }
          await this.emit(runId, { type: "tool.called", runId, tool: tc.function.name, args });
          const exec = await executeTool(tc.function.name, args);
          await this.emit(runId, { type: "tool.result", runId, tool: tc.function.name, result: exec.result });
          if (exec.retrieval) await this.emit(runId, { type: "retrieval.result", runId, documents: exec.retrieval });
          await this.persistStep(runId, tc.function.name, args, exec.result, agentName);
          msgs = [...msgs, { role: "tool", tool_call_id: tc.id, content: JSON.stringify(exec.result) }];
          budget.used += this.estimateTokens(JSON.stringify(exec.result));
        }
        if (budget.cap > 0 && budget.used > budget.cap) {
          const msg = `（已达到单次运行 token 上限 ${budget.cap}，停止以避免过度消耗）`;
          await this.emit(runId, { type: "agent.message", runId, agent: agentName, content: msg });
          await this.failLimited(runId, budget);
          await this.emit(runId, {
            type: "run.limited",
            runId,
            error: `本次运行已触发单次 token 上限（cap=${budget.cap}），已停止。`,
          });
          return { messages: msgs, budget, answer: msg, limited: true, done: true };
        }
        continue;
      }

      const answer = content || "(模型未返回内容)";
      budget.used += this.estimateTokens(content || "");
      return { messages: msgs, budget, answer, limited: false, done: true };
    }

    const fallback = "（已达到最大工具调用轮数，停止以避免死循环）";
    await this.emit(runId, { type: "agent.message", runId, agent: agentName, content: fallback });
    budget.used += this.estimateTokens(fallback);
    return { messages: msgs, budget, answer: fallback, limited: false, done: true };
  }

  // ---------- 节点：无密钥时的 mock 演示 ----------
  private async mockAgentNode(state: any): Promise<any> {
    const { runId, userMessage, agentName, tools, budget } = state;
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
    for (const step of steps) {
      await this.emit(runId, { type: "tool.called", runId, tool: step.name, args: step.args });
      const exec = await executeTool(step.name, step.args);
      await this.emit(runId, { type: "tool.result", runId, tool: step.name, result: exec.result });
      if (exec.retrieval) await this.emit(runId, { type: "retrieval.result", runId, documents: exec.retrieval });
      await this.persistStep(runId, step.name, step.args, exec.result, agentName);
      results[step.name] = exec.result;
      budget.used += this.estimateTokens(JSON.stringify(exec.result));
    }

    if (budget.cap > 0 && budget.used > budget.cap) {
      await this.failLimited(runId, budget);
      await this.emit(runId, {
        type: "run.limited",
        runId,
        error: `本次运行已触发单次 token 上限（cap=${budget.cap}），已停止。`,
      });
      return { budget, answer: `（已达到单次运行 token 上限 ${budget.cap}，已停止）`, limited: true, done: true };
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
    return { budget, answer, limited: false, done: true };
  }

  // ---------- 节点：收尾（落库答案 / 标记终态 / 发完成事件） ----------
  private async finalizeNode(state: any): Promise<any> {
    const { runId, sessionId, workspaceId, answer, limited, failed, budget, baseEstimate } = state;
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
      answer: "",
      limited: false,
      done: false,
    };
    await graph.invoke(initialState as any, { configurable: { thread_id: input.runId } });
  }

  // ===================== 复用自原 RunnerService 的工具方法 =====================
  private async failLimited(runId: string, budget: { cap: number; used: number }) {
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

  /** 以 stream:true 调用 LLM，实时转发 delta.content，并累积 tool_calls */
  private async streamChat(
    runId: string,
    resolved: ResolvedProvider,
    agentCfg: RuntimeAgent,
    messages: any[],
    agentTools: any[],
  ): Promise<{ content: string; toolCalls: Array<{ id: string; function: { name: string; arguments: string } }> }> {
    const agentName = agentCfg.name;
    const model = agentCfg.model || resolved.model || "gpt-4o";
    const temperature = typeof agentCfg.temperature === "number" ? agentCfg.temperature : 0.3;
    const body: any = { model, messages, temperature, stream: true };
    if (agentTools.length) {
      body.tools = agentTools;
      body.tool_choice = "auto";
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000); // LLM 最长 60s，超时即放弃，避免 worker 永久挂起
    let res: Response;
    try {
      res = await fetch(`${resolved.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${resolved.apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (e: any) {
      clearTimeout(timeout);
      if (e?.name === "AbortError") throw new Error("LLM 请求超时（>60s）");
      throw e;
    }
    clearTimeout(timeout);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`LLM 接口返回 ${res.status}: ${txt.slice(0, 400)}`);
    }
    if (!res.body) throw new Error("LLM 未返回流");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let content = "";
    const tcAcc: Record<number, { id?: string; name?: string; arguments: string }> = {};

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let json: any;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        const delta = json?.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content) {
          content += delta.content;
          this.emit(runId, { type: "agent.message", runId, agent: agentName, content: delta.content }).catch(() => {});
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === "number" ? tc.index : 0;
            tcAcc[idx] = tcAcc[idx] || { arguments: "" };
            if (tc.id) tcAcc[idx].id = tc.id;
            if (tc.function?.name) tcAcc[idx].name = tc.function.name;
            tcAcc[idx].arguments += tc.function?.arguments ?? "";
          }
        }
      }
    }

    const toolCalls = Object.values(tcAcc)
      .filter((t) => t.name)
      .map((t) => ({
        id: t.id ?? `call_${Math.random().toString(36).slice(2)}`,
        function: { name: t.name as string, arguments: t.arguments },
      }));
    return { content, toolCalls };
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
}
