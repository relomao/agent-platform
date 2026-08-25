import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, type RunStep } from "../../lib/api";
import { useStore } from "../../store";
import { useChatStore, type Turn, type Citation } from "./chatStore";
import { Boxes, Send, Plus, Loader2 } from "lucide-react";
import { EARLY_LIMIT } from "./components/chatUi";
import { TurnView } from "./components/TurnView";
import { CostBanner } from "./components/CostBanner";
import { RunDetailDrawer, type RunDetail } from "./components/RunDetailDrawer";

// Turn / Citation 类型已迁移至 ./chatStore（集中 store，见任务 #10）

/** 仅当用户已贴底时才自动滚动到底部，并用 rAF 节流，避免长回答每字跳动（替代每 chunk 的 smooth scrollIntoView） */
function maybeScroll(scrollRef: React.RefObject<HTMLDivElement>, rafRef: React.MutableRefObject<number | null>) {
  const el = scrollRef.current;
  if (!el) return;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  if (!nearBottom) return;
  if (rafRef.current) return;
  rafRef.current = requestAnimationFrame(() => {
    rafRef.current = null;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  });
}

export function ChatPage() {
  const wsId = useStore((s) => s.workspaceId);
  const [input, setInput] = useState("");
  const [pendingTools, setPendingTools] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  // 同一浏览器会话内的连续对话共享一个 sessionId，使后端能拼多轮历史
  const sessionRef = useRef<string | null>(null);
  const runIdRef = useRef<string | null>(null);
  // 进行中的 runId 持久化：刷新页面后可自动续订 SSE
  const runPersistKey = (ws: string) => `agent_platform_run_${ws}`;
  // 手动停止 / 重连控制
  const abortRef = useRef<AbortController | null>(null);
  const SKEY = (ws: string) => `agent_platform_session_${ws}`;

  // Q10：对话状态集中到 useChatStore（按工作空间切片），支持多标签 / 多会话复用
  const ws = wsId ?? "";
  const slice = useChatStore((s) => s.slices[ws]);
  const turns = slice?.turns ?? [];
  const busy = slice?.busy ?? false;
  const status = slice?.status ?? "";
  const disconnected = slice?.disconnected ?? false;
  const awaitingApproval = slice?.awaitingApproval ?? false;
  const awaitingAsk = slice?.awaitingAsk ?? false;
  const askForm = slice?.askForm ?? {};
  const costWarn = slice?.costWarn ?? null;
  const toolApproval = slice?.toolApproval ?? null;
  const guidance = slice?.guidance ?? null;
  const setTurns = (t: Turn[] | ((prev: Turn[]) => Turn[])) => useChatStore.getState().setTurns(ws, t);
  const patch = (idx: number, p: Partial<Turn>) => useChatStore.getState().patchTurn(ws, idx, p);
  const setBusy = (v: boolean) => useChatStore.getState().setField(ws, "busy", v);
  const setStatus = (v: string) => useChatStore.getState().setField(ws, "status", v);
  const setDisconnected = (v: boolean) => useChatStore.getState().setField(ws, "disconnected", v);
  const setAwaitingApproval = (v: boolean) => useChatStore.getState().setField(ws, "awaitingApproval", v);
  const setAwaitingAsk = (v: boolean) => useChatStore.getState().setField(ws, "awaitingAsk", v);
  const setAskForm = (
    v: Record<string, string> | ((p: Record<string, string>) => Record<string, string>),
  ) => {
    const prev = useChatStore.getState().slices[ws]?.askForm ?? {};
    useChatStore.getState().setField(ws, "askForm", typeof v === "function" ? v(prev) : v);
  };
  const setCostWarn = (v: typeof costWarn) => useChatStore.getState().setField(ws, "costWarn", v);
  const setToolApproval = (v: typeof toolApproval) => useChatStore.getState().setField(ws, "toolApproval", v);
  const setGuidance = (v: typeof guidance) => useChatStore.getState().setField(ws, "guidance", v);
  // Q4 长上下文：单条超长折叠展开态 + 运行详情抽屉 + 早期消息折叠
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [showAll, setShowAll] = useState(false);
  const [runDetail, setRunDetail] = useState<RunDetail | null>(null);
  // 每条 assistant 气泡当前展开查看的引用角标索引（null = 未展开）
  const [openCite, setOpenCite] = useState<Record<number, number | null>>({});
  // SKEY 已在上方（对话状态区）集中定义

  // 进入页面 / 切换工作空间时，恢复上次会话历史；若有进行中的 run，自动续订 SSE
  useEffect(() => {
    if (!wsId) return;
    // Q10：惰性初始化该工作空间的对话切片（多标签复用）
    useChatStore.getState().ensure(wsId);
    setAwaitingApproval(false);
    void restoreSession(wsId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsId]);

  /** 续订一个进行中的 run：清空瞬时状态后重放事件；断线自动重连；终态后清理持久化键 */
  async function attachRun(runId: string, assistantIdx: number) {
    runIdRef.current = runId;
    if (wsId) localStorage.setItem(runPersistKey(wsId), runId);
    setDisconnected(false);
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    let answer = "";
    let tools: string[] = [];
    let docs = 0;
    let toolResults: Array<{ tool: string; result: unknown }> = [];
    let failedTools: Array<{ tool: string; error: string; kind: "timeout" | "error"; retriable: boolean }> = [];
    let stages: Array<{ stage: string; label: string; status: "active" | "done" }> = [];
    let citations: Citation[] = [];
    let noEvidence = false;
    // 每次（重）连接前清空瞬时状态：后端会 replay 全量，从此空状态重建，保证幂等
    const resetLive = () => {
      answer = "";
      tools = [];
      docs = 0;
      toolResults = [];
      citations = [];
      failedTools = [];
      stages = [];
      noEvidence = false;
      setPendingTools([]);
      setAwaitingApproval(false);
      setAwaitingAsk(false);
      setAskForm({});
      setToolApproval(null);
      setGuidance(null);
      patch(assistantIdx, {
        content: "",
        tools: [],
        docs: 0,
        toolResults: [],
        citations: [],
        failedTools: [],
        stages: [],
        noEvidence: false,
        ask: undefined,
        agent: undefined,
        runId,
      });
      setStatus("连接恢复中…");
    };
    const handle = (e: any) => {
      switch (e.type) {
        case "agent.started":
          setStatus(`${e.agent} 运行中…`);
          break;
        case "agent.routed":
          patch(assistantIdx, { agent: e.to });
          setStatus(`🧭 调度者 → ${e.to}`);
          break;
        case "tool.called":
          if (!tools.includes(e.tool)) tools.push(e.tool);
          patch(assistantIdx, { tools: [...tools] });
          setPendingTools((p) => (p.includes(e.tool) ? p : [...p, e.tool]));
          break;
        case "retrieval.result": {
          const retrieved = e.documents;
          citations = retrieved.map((d: any) => ({
            id: d.id,
            title: d.title,
            content: d.content,
            score: d.score,
            source: d.source,
          }));
          // 检索返回 0 篇：回答未基于任何证据，需在前端显式提示用户
          noEvidence = retrieved.length === 0;
          docs = retrieved.length;
          patch(assistantIdx, { docs, citations: [...citations], noEvidence });
          break;
        }
        case "tool.result":
          setPendingTools((p) => p.filter((t) => t !== e.tool));
          toolResults = [...toolResults, { tool: e.tool, result: e.result }];
          patch(assistantIdx, { toolResults: [...toolResults] });
          break;
        case "tool.failed": {
          // Q5：工具失败 / 超时，移出 pending 并记入 failedTools 供标红 + 重试
          setPendingTools((p) => p.filter((t) => t !== e.tool));
          failedTools = [
            ...failedTools.filter((f) => f.tool !== e.tool),
            { tool: e.tool, error: e.error, kind: e.kind, retriable: e.retriable },
          ];
          patch(assistantIdx, { failedTools: [...failedTools] });
          setStatus(e.kind === "timeout" ? `⏱ 工具超时：${e.tool}` : `❌ 工具失败：${e.tool}`);
          break;
        }
        case "stage.started": {
          // Q7：阶段开始，标记该阶段为进行中（已存在的同阶段置为 active）
          stages = [
            ...stages.filter((s) => s.stage !== e.stage),
            { stage: e.stage, label: e.label, status: "active" },
          ];
          patch(assistantIdx, { stages: [...stages] });
          setStatus(`▸ ${e.label}`);
          break;
        }
        case "stage.completed": {
          // Q7：阶段完成，标记 done（多工具并发时其他阶段可仍 active）
          stages = stages.map((s) => (s.stage === e.stage ? { ...s, status: "done" } : s));
          patch(assistantIdx, { stages: [...stages] });
          break;
        }
        case "agent.message":
          answer += e.content;
          patch(assistantIdx, { content: answer });
          break;
        case "cost.warning": {
          // Q9：成本护栏预警（如月度预算 80%），前端展示提示条 + 预估成本
          setCostWarn({
            usedPercent: e.usedPercent,
            estimatedCostUsd: e.estimatedCostUsd,
            monthlyLimitUsd: e.monthlyLimitUsd,
          });
          setStatus(`💸 成本预警：${e.usedPercent}%`);
          break;
        }
        case "tool.approval_required": {
          // Q8：工具级审批，比 run 级更细，针对单个高风险工具
          setToolApproval({ tool: e.tool, reason: e.reason });
          setStatus(`⏳ 等待审批工具：${e.tool}`);
          break;
        }
        case "run.guidance": {
          // Q6：失败恢复建议卡（下一步行动 + 人工接管 + 恢复通知）
          setGuidance({
            suggestions: e.suggestions,
            canHandoff: e.canHandoff,
            notifyOnRecovery: e.notifyOnRecovery,
          });
          setStatus("💡 已给出恢复建议");
          break;
        }
        case "human.approval_required":
          setStatus("⏳ 等待人工审批…");
          setAwaitingApproval(true);
          break;
        case "agent.ask":
          // Agent 主动索取缺失信息：暂停 run，渲染内联表单，等待用户补充
          setStatus("❓ " + e.agent + " 需要补充信息");
          setAwaitingAsk(true);
          setAskForm({});
          patch(assistantIdx, {
            ask: { agent: e.agent, question: e.question, fields: e.fields },
          });
          break;
        case "run.completed":
          setStatus("✅ 完成");
          setAwaitingApproval(false);
          setAwaitingAsk(false);
          setToolApproval(null);
          setGuidance(null);
          break;
        case "run.failed":
          setStatus("❌ 失败：" + e.error);
          setAwaitingApproval(false);
          setAwaitingAsk(false);
          setToolApproval(null);
          break;
        case "run.limited":
          setStatus("⚠️ 已触发上限：" + e.error);
          setAwaitingApproval(false);
          setAwaitingAsk(false);
          setToolApproval(null);
          setGuidance(null);
          break;
      }
      maybeScroll(scrollRef, rafRef);
    };
    try {
      await api.subscribeRun(runId, { signal: abort.signal, onReset: resetLive, onEvent: handle });
      if (wsId) localStorage.removeItem(runPersistKey(wsId));
    } catch (err: any) {
      if (abort.signal.aborted) return;
      setDisconnected(true);
      setStatus("⚠️ 连接中断：" + (err.message || err));
    } finally {
      setBusy(false);
      if (abortRef.current === abort) abortRef.current = null;
    }
  }

  /** 进入页面时恢复会话历史；若上次有进行中的 run，自动追加占位并续订 */
  async function restoreSession(wsId: string) {
    const saved = localStorage.getItem(SKEY(wsId));
    if (!saved) {
      sessionRef.current = null;
      setTurns([]);
      setStatus("");
      return;
    }
    sessionRef.current = saved;
    const msgs = await api.getSessionMessages(wsId, saved).catch(() => []);
    let next: Turn[] = msgs.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
      tools: [],
      docs: 0,
    }));
    let pending: string | null = null;
    const runId = localStorage.getItem(runPersistKey(wsId));
    if (runId) {
      const { run } = await api.getRun(wsId, runId).catch(() => ({ run: null }));
      if (run && !["COMPLETED", "FAILED", "LIMITED", "CANCELLED"].includes(run.status)) {
        next = [...next, { role: "assistant", content: "", tools: [], docs: 0, toolResults: [] }];
        pending = runId;
      } else {
        localStorage.removeItem(runPersistKey(wsId));
      }
    }
    setTurns(next);
    setStatus("");
    if (pending) void attachRun(pending, next.length - 1);
  }

  function newChat() {
    abortRef.current?.abort();
    if (wsId) {
      localStorage.removeItem(SKEY(wsId));
      localStorage.removeItem(runPersistKey(wsId));
    }
    sessionRef.current = null;
    setTurns([]);
    setStatus("");
    setPendingTools([]);
    setAwaitingApproval(false);
    setDisconnected(false);
    setCostWarn(null);
    setToolApproval(null);
    setGuidance(null);
  }

  async function approve() {
    if (!wsId || !runIdRef.current) return;
    try {
      await api.approveRun(wsId, runIdRef.current);
      setStatus("✅ 已通过审批，运行中…");
    } catch (e) {
      setStatus("审批通过失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  async function reject() {
    if (!wsId || !runIdRef.current) return;
    try {
      await api.rejectRun(wsId, runIdRef.current);
      setStatus("🚫 已拒绝");
      setAwaitingApproval(false);
    } catch (e) {
      setStatus("拒绝失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  // Q8 工具级审批
  async function toolApprove() {
    if (!wsId || !runIdRef.current || !toolApproval) return;
    try {
      await api.approveTool(wsId, runIdRef.current, toolApproval.tool);
      setToolApproval(null);
      setStatus("✅ 已通过工具审批，运行中…");
    } catch (e) {
      setStatus("审批失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }
  async function toolReject() {
    if (!wsId || !runIdRef.current || !toolApproval) return;
    try {
      await api.rejectTool(wsId, runIdRef.current, toolApproval.tool);
      setToolApproval(null);
      setStatus("🚫 已拒绝工具审批");
    } catch (e) {
      setStatus("拒绝失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  // Q6 失败恢复建议卡动作
  async function handoff() {
    if (!wsId || !runIdRef.current) return;
    try {
      await api.handoffRun(wsId, runIdRef.current);
      setStatus("🙋 已转人工接管");
    } catch (e) {
      setStatus("转人工失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }
  async function subscribeRecovery() {
    if (!wsId || !runIdRef.current) return;
    try {
      await api.subscribeRecovery(wsId, runIdRef.current);
      setStatus("🔔 已订阅恢复通知");
    } catch (e) {
      setStatus("订阅失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  /** Q4：打开某次运行的详情抽屉（步骤 / token / 成本），实现 run↔会话跳转 */
  async function openRun(runId: string) {
    if (!wsId) return;
    const { run, steps } = await api
      .getRun(wsId, runId)
      .catch(() => ({ run: null, steps: [] as RunStep[] }));
    setRunDetail({
      runId,
      steps: steps ?? [],
      cost: run?.totalCost ?? 0,
      tokens: run?.totalTokens ?? 0,
    });
  }

  /** Q5：工具失败后重试（后端端点待实现） */
  async function retryTool(tool: string) {
    if (!wsId || !runIdRef.current) return;
    try {
      await api.retryTool(wsId, runIdRef.current, tool);
      setStatus(`🔁 重试 ${tool}…`);
    } catch (e) {
      setStatus("重试失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  /** Q5：工具失败后切换模型重试（后端端点待实现） */
  async function switchModel(tool: string) {
    if (!wsId || !runIdRef.current) return;
    try {
      await api.switchModel(wsId, runIdRef.current, tool);
      setStatus(`🔄 已切换模型重试 ${tool}…`);
    } catch (e) {
      setStatus("换模型失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  /** Q3：提交 agent.ask 反问的补充信息，后端在同源 run 上续跑（端点待后端实现） */
  async function submitAsk(idx: number) {
    if (!wsId || !runIdRef.current) return;
    const turn = turns[idx];
    if (!turn?.ask) return;
    const fields = turn.ask.fields ?? [];
    // 有结构化字段时组织为 JSON；纯文本反问时直接传自由文本
    const answer = fields.length
      ? JSON.stringify(Object.fromEntries(fields.map((f) => [f.key, (askForm[f.key] ?? "").trim()])))
      : (askForm["__free__"] ?? "").trim();
    if (!answer) {
      setStatus("请先填写补充信息");
      return;
    }
    try {
      await api.respondToAsk(wsId, runIdRef.current, answer);
      setAwaitingAsk(false);
      setAskForm({});
      patch(idx, { ask: undefined });
      setStatus("已补充信息，继续运行…");
    } catch (e) {
      setStatus("提交失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || busy || !wsId) return;
    setInput("");
    setTurns((t) => [...t, { role: "user", content: text }]);
    const assistantIdx = turns.length + 1;
    setTurns((t) => [...t, { role: "assistant", content: "", tools: [], docs: 0, toolResults: [] }]);
    setBusy(true);
    setPendingTools([]);
    setStatus("运行已启动…");
    try {
      const created = await api.createRun(wsId, text, sessionRef.current ?? undefined);
      sessionRef.current = created.sessionId;
      if (wsId) localStorage.setItem(SKEY(wsId), created.sessionId);
      await attachRun(created.runId, assistantIdx);
    } catch (err: any) {
      setStatus("错误：" + (err.message || err));
      setBusy(false);
    }
  }

  // 折叠态切换（传给 TurnView）
  const toggleExpand = (i: number) => setExpanded((o) => ({ ...o, [i]: !o[i] }));
  const toggleCite = (i: number, ci: number) =>
    setOpenCite((o) => ({ ...o, [i]: o[i] === ci ? null : ci }));
  const askFormChange = (key: string, value: string) =>
    setAskForm((o) => ({ ...o, [key]: value }));

  // Q4 轻量虚拟滚动：消息过多时折叠早期消息，点击横幅展开全部
  const hiddenCount = showAll ? 0 : Math.max(0, turns.length - EARLY_LIMIT);

  return (
    <div className="flex flex-col h-full">
      <style>{`@keyframes fadeIn{from{opacity:0;transform:translateY(2px)}to{opacity:1;transform:none}}.fade-in{animation:fadeIn .25s ease-out}`}</style>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Boxes className="w-5 h-5 text-indigo-400" />
          <span className="font-medium">Chat 工作台</span>
          <span className="text-xs text-muted ml-2">{status}</span>
          {awaitingApproval && (
            <span className="flex items-center gap-2 ml-2">
              <button
                onClick={approve}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs text-white hover:bg-emerald-500"
              >
                通过
              </button>
              <button
                onClick={reject}
                className="inline-flex items-center gap-1 rounded-md bg-zinc-700 px-2.5 py-1 text-xs text-zinc-100 hover:bg-zinc-600"
              >
                拒绝
              </button>
            </span>
          )}
          {disconnected && (
            <button
              onClick={() => {
                if (runIdRef.current != null) void attachRun(runIdRef.current, turns.length - 1);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-xs text-white hover:bg-amber-500 ml-2"
            >
              恢复连接
            </button>
          )}
          {toolApproval && (
            <span className="flex items-center gap-2 ml-2">
              <span className="text-[11px] text-amber-200">
                ⏳ 工具 <b>{toolApproval.tool}</b> 需审批：{toolApproval.reason}
              </span>
              <button
                onClick={toolApprove}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs text-white hover:bg-emerald-500"
              >
                通过
              </button>
              <button
                onClick={toolReject}
                className="inline-flex items-center gap-1 rounded-md bg-zinc-700 px-2.5 py-1 text-xs text-zinc-100 hover:bg-zinc-600"
              >
                拒绝
              </button>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={newChat}
            disabled={busy}
            className="inline-flex items-center gap-1 text-xs text-muted hover:text-zinc-200 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" /> 新对话
          </button>
          <Link to="/settings/provider" className="text-xs text-indigo-300 hover:text-indigo-200">
            模型 Provider 配置 →
          </Link>
        </div>
      </div>

      <CostBanner costWarn={costWarn} />

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto rounded-xl border border-line bg-card p-4 space-y-4"
      >
        {turns.length === 0 && (
          <div className="text-muted text-sm text-center mt-20">
            试试：「我的数据库连接失败了，报错 timeout，帮我看看怎么处理。」
            <div className="mt-2 text-xs">（未配置 API Key 时返回演示回答；在「模型 Provider 配置」填写后切换为真实模型）</div>
          </div>
        )}
        {hiddenCount > 0 && (
          <button
            onClick={() => setShowAll(true)}
            className="w-full text-center text-[11px] text-muted hover:text-zinc-200 py-1"
          >
            ↑ 已折叠 {hiddenCount} 条早期消息，点击展开
          </button>
        )}
        {turns.map((t, i) =>
          i < hiddenCount ? null : (
            <TurnView
              key={i}
              turn={t}
              index={i}
              pendingTools={pendingTools}
              expanded={expanded}
              openCite={openCite}
              askForm={askForm}
              guidance={guidance}
              onToggleExpand={toggleExpand}
              onToggleCite={toggleCite}
              onAskFormChange={askFormChange}
              onSubmitAsk={submitAsk}
              onRetryTool={retryTool}
              onSwitchModel={switchModel}
              onOpenRun={openRun}
              onHandoff={handoff}
              onSubscribeRecovery={subscribeRecovery}
            />
          ),
        )}
        <div ref={endRef} />
      </div>

      <div className="mt-3 flex items-center gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // 输入法合成中（如中文拼音选词未结束时按 Enter 确认候选）不要发送
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              send();
            }
          }}
          placeholder="输入消息，Enter 发送…"
          className="flex-1 bg-bg border border-line rounded-lg px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
        />
        <button
          onClick={send}
          disabled={busy}
          className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </div>

      {runDetail && <RunDetailDrawer detail={runDetail} onClose={() => setRunDetail(null)} />}
    </div>
  );
}
