import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { Boxes, Send, Wrench, BookOpen, Loader2, Plus } from "lucide-react";
import { AgentStreamEvent } from "@agent-platform/core";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface Turn {
  role: "user" | "assistant";
  content: string;
  tools?: string[];
  docs?: number;
  toolResults?: Array<{ tool: string; result: unknown }>;
  agent?: string;
}

function previewResult(r: unknown): string {
  const s = typeof r === "string" ? r : JSON.stringify(r);
  return s.length > 140 ? s.slice(0, 140) + "…" : s;
}

/** 三个跳动的圆点：在首个 token 到达前作为"思考中"指示，覆盖路由与专家决策两段死等 */
function Dots() {
  return (
    <span className="inline-flex items-center gap-1 text-indigo-400">
      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "0ms" }} />
      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "150ms" }} />
      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "300ms" }} />
    </span>
  );
}

/** Markdown 渲染的轻量组件样式（代码块/行内码/链接） */
const mdComponents = {
  code: (props: any) => {
    const { node, ...rest } = props;
    return <code className="rounded bg-zinc-800 px-1 py-0.5 text-[12px]" {...rest} />;
  },
  pre: (props: any) => {
    const { node, ...rest } = props;
    return <pre className="rounded bg-zinc-900 border border-line p-2 overflow-x-auto text-[12px] my-1" {...rest} />;
  },
  a: (props: any) => {
    const { node, ...rest } = props;
    return (
      <a className="text-indigo-300 underline" target="_blank" rel="noreferrer" {...rest} />
    );
  },
};

export function ChatPage() {
  const wsId = useStore((s) => s.workspaceId);
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const [pendingTools, setPendingTools] = useState<string[]>([]);
  // 同一浏览器会话内的连续对话共享一个 sessionId，使后端能拼多轮历史
  const sessionRef = useRef<string | null>(null);
  const runIdRef = useRef<string | null>(null);
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const SKEY = (ws: string) => `agent_platform_session_${ws}`;

  // 进入页面 / 切换工作空间时，从 localStorage 恢复上次会话并拉取历史
  useEffect(() => {
    if (!wsId) return;
    const saved = localStorage.getItem(SKEY(wsId));
    if (saved) {
      sessionRef.current = saved;
      loadHistory(wsId, saved);
    } else {
      sessionRef.current = null;
      setTurns([]);
      setStatus("");
    }
    setAwaitingApproval(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsId]);

  async function loadHistory(wsId: string, sessionId: string) {
    try {
      const msgs = await api.getSessionMessages(wsId, sessionId);
      setTurns(
        msgs.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
          tools: [],
          docs: 0,
        })),
      );
    } catch {
      // 历史加载失败不影响发起新对话
    }
  }

  function newChat() {
    if (wsId) localStorage.removeItem(SKEY(wsId));
    sessionRef.current = null;
    setTurns([]);
    setStatus("");
    setPendingTools([]);
    setAwaitingApproval(false);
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

  function patch(idx: number, p: Partial<Turn>) {
    setTurns((t) => t.map((x, i) => (i === idx ? { ...x, ...p } : x)));
  }

  /** 仅当用户已贴底时才自动滚动到底部，并用 rAF 节流，避免长回答每字跳动（替代每 chunk 的 smooth scrollIntoView） */
  function maybeScroll() {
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
      const { runId } = created;
      runIdRef.current = runId;
      let answer = "";
      const tools: string[] = [];
      let docs = 0;
      await api.streamRun(runId, (e: AgentStreamEvent) => {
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
          case "retrieval.result":
            docs = e.documents.length;
            patch(assistantIdx, { docs });
            break;
          case "tool.result":
            setPendingTools((p) => p.filter((t) => t !== e.tool));
            setTurns((t) =>
              t.map((x, i) =>
                i === assistantIdx
                  ? { ...x, toolResults: [...(x.toolResults ?? []), { tool: e.tool, result: e.result }] }
                  : x,
              ),
            );
            break;
          case "agent.message":
            answer += e.content;
            patch(assistantIdx, { content: answer });
            break;
          case "human.approval_required":
            setStatus("⏳ 等待人工审批…");
            setAwaitingApproval(true);
            break;
          case "run.completed":
            setStatus("✅ 完成");
            setAwaitingApproval(false);
            break;
          case "run.failed":
            setStatus("❌ 失败：" + e.error);
            setAwaitingApproval(false);
            break;
          case "run.limited":
            setStatus("⚠️ 已触发上限：" + e.error);
            setAwaitingApproval(false);
            break;
        }
        maybeScroll();
      });
    } catch (err: any) {
      setStatus("错误：" + (err.message || err));
    } finally {
      setBusy(false);
    }
  }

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
        {turns.map((t, i) => (
          <div key={i} className={t.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm ${
                t.role === "user" ? "bg-indigo-600 text-white" : "bg-bg border border-line"
              }`}
            >
              {t.role === "assistant" && t.agent ? (
                <div className="flex items-center gap-1 text-[11px] text-indigo-300 mb-1.5">
                  🤖 {t.agent}
                </div>
              ) : null}
              {t.role === "assistant" && (t.tools?.length || t.docs) ? (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {t.tools?.map((tool) => {
                    const isPending = pendingTools.includes(tool);
                    return (
                      <span
                        key={tool}
                        className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-zinc-700/50 text-zinc-300"
                      >
                        {isPending ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Wrench className="w-3 h-3" />
                        )}
                        {tool}
                        {isPending ? " 调用中" : ""}
                      </span>
                    );
                  })}
                  {t.docs ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                      <BookOpen className="w-3 h-3" /> 检索 {t.docs} 篇
                    </span>
                  ) : null}
                </div>
              ) : null}
              {t.role === "assistant" && t.toolResults?.length ? (
                <div className="space-y-1 mb-2">
                  {t.toolResults.map((tr, ti) => (
                    <div
                      key={ti}
                      className="text-[11px] rounded bg-zinc-800/60 border border-line px-2 py-1 text-zinc-400 fade-in"
                    >
                      <span className="text-indigo-300">🔧 {tr.tool}</span>
                      <span className="ml-1 break-all">{previewResult(tr.result)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {t.content ? (
                <div className="text-sm leading-relaxed">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
                    {t.content}
                  </ReactMarkdown>
                </div>
              ) : busy && i === turns.length - 1 ? (
                <Dots />
              ) : null}
            </div>
          </div>
        ))}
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
    </div>
  );
}
