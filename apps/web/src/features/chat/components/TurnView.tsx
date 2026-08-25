import { Wrench, BookOpen, Loader2, AlertTriangle, RefreshCw } from "lucide-react";
import type { Turn, ChatSlice } from "../chatStore";
import {
  ReactMarkdown,
  remarkGfm,
  mdComponents,
  WEAK_SCORE,
  FOLD_CHARS,
  Dots,
  previewResult,
} from "./chatUi";

export interface TurnViewProps {
  turn: Turn;
  index: number;
  pendingTools: string[];
  expanded: Record<number, boolean>;
  openCite: Record<number, number | null>;
  askForm: Record<string, string>;
  /** 共享的恢复建议状态：保留原行为（任一助手气泡内均可能渲染） */
  guidance: ChatSlice["guidance"];
  onToggleExpand: (i: number) => void;
  onToggleCite: (i: number, ci: number) => void;
  onAskFormChange: (key: string, value: string) => void;
  onSubmitAsk: (i: number) => void;
  onRetryTool: (tool: string) => void;
  onSwitchModel: (tool: string) => void;
  onOpenRun: (runId: string) => void;
  /** 恢复建议卡动作（仅当 guidance.canHandoff / notifyOnRecovery 时渲染） */
  onHandoff?: () => void;
  onSubscribeRecovery?: () => void;
}

/** 单条对话气泡（用户 / 助手）的完整渲染，从 ChatPage 的 map 中抽取为独立组件（P2-1 拆分）。 */
export function TurnView(props: TurnViewProps) {
  const { turn, index, pendingTools, expanded, openCite, askForm, guidance } = props;
  const t = turn;

  return (
    <div className={t.role === "user" ? "flex justify-end" : "flex justify-start"}>
      <div
        className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm ${
          t.role === "user" ? "bg-indigo-600 text-white" : "bg-bg border border-line"
        }`}
      >
        {t.role === "assistant" && (t.agent || t.runId) ? (
          <div className="flex items-center gap-2 text-[11px] text-indigo-300 mb-1.5">
            {t.agent ? <span>🤖 {t.agent}</span> : null}
            {t.runId ? (
              <button
                onClick={() => props.onOpenRun(t.runId!)}
                className="text-zinc-400 hover:text-indigo-300 underline"
              >
                ⤷ 运行详情
              </button>
            ) : null}
          </div>
        ) : null}
        {t.role === "assistant" && t.stages?.length ? (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {t.stages.map((s) => (
              <span
                key={s.stage}
                className={`text-[11px] px-1.5 py-0.5 rounded ${
                  s.status === "done"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : s.status === "active"
                      ? "bg-indigo-500/15 text-indigo-300"
                      : "bg-zinc-700/40 text-zinc-400"
                }`}
              >
                {s.status === "done" ? "✓ " : s.status === "active" ? "▸ " : "○ "}
                {s.label}
              </span>
            ))}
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
        {t.role === "assistant" && t.noEvidence ? (
          <div className="mb-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
            ⚠️ 本次回答未基于任何检索到的资料（检索返回 0 篇），内容来自模型自身知识，请谨慎核实。
          </div>
        ) : null}
        {t.content ? (
          <div className="text-sm leading-relaxed">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
              {expanded[index] || t.content.length <= FOLD_CHARS ? t.content : t.content.slice(0, FOLD_CHARS) + "…"}
            </ReactMarkdown>
            {t.content.length > FOLD_CHARS && (
              <button
                onClick={() => props.onToggleExpand(index)}
                className="text-[11px] text-indigo-300 hover:text-indigo-200 mt-1"
              >
                {expanded[index] ? "收起" : "展开全文"}
              </button>
            )}
          </div>
        ) : null}
        {t.role === "assistant" && t.failedTools?.length ? (
          <div className="space-y-1 mb-2">
            {t.failedTools.map((ft, fi) => (
              <div
                key={fi}
                className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1.5 text-[11px] text-red-200 fade-in"
              >
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span className="font-medium">{ft.tool}</span>
                  <span className="text-red-300/80">{ft.kind === "timeout" ? "调用超时" : "执行失败"}</span>
                </div>
                <div className="text-red-300/80 mt-0.5 break-all">{ft.error}</div>
                {ft.retriable && (
                  <div className="flex gap-2 mt-1.5">
                    <button
                      onClick={() => props.onRetryTool(ft.tool)}
                      className="inline-flex items-center gap-1 rounded bg-red-500/20 px-2 py-0.5 text-[11px] text-red-100 hover:bg-red-500/30"
                    >
                      <RefreshCw className="w-3 h-3" /> 重试
                    </button>
                    <button
                      onClick={() => props.onSwitchModel(ft.tool)}
                      className="inline-flex items-center gap-1 rounded bg-zinc-700/60 px-2 py-0.5 text-[11px] text-zinc-100 hover:bg-zinc-600/60"
                    >
                      换模型重试
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : null}
        {t.role === "assistant" && guidance ? (
          <div className="mt-2 rounded-lg border border-sky-500/40 bg-sky-500/10 p-2.5 space-y-2">
            <div className="text-[12px] text-sky-200 font-medium">💡 恢复建议</div>
            <ul className="list-disc list-inside space-y-0.5 text-[11px] text-sky-100/90">
              {guidance.suggestions.map((s, si) => (
                <li key={si}>{s}</li>
              ))}
            </ul>
            <div className="flex gap-2">
              {guidance.canHandoff && (
                <button
                  onClick={() => props.onHandoff?.()}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-600/80 px-2.5 py-1 text-xs text-white hover:bg-sky-500"
                >
                  🙋 人工接管
                </button>
              )}
              {guidance.notifyOnRecovery && (
                <button
                  onClick={() => props.onSubscribeRecovery?.()}
                  className="inline-flex items-center gap-1 rounded-md bg-zinc-700 px-2.5 py-1 text-xs text-zinc-100 hover:bg-zinc-600"
                >
                  🔔 订阅恢复通知
                </button>
              )}
            </div>
          </div>
        ) : null}
        {t.role === "assistant" && t.citations && t.citations.length > 0 ? (
          <div className="mt-2 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted">引用</span>
              {t.citations.map((c, ci) => {
                const weak = c.score < WEAK_SCORE;
                const active = openCite[index] === ci;
                return (
                  <button
                    key={c.id}
                    onClick={() => props.onToggleCite(index, ci)}
                    title={c.title}
                    className={`text-[11px] px-1.5 py-0.5 rounded font-medium transition-colors ${
                      weak
                        ? "bg-amber-500/15 text-amber-300 hover:bg-amber-500/30"
                        : "bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/30"
                    } ${active ? "ring-1 ring-indigo-400" : ""}`}
                  >
                    [{ci + 1}]
                  </button>
                );
              })}
            </div>
            {openCite[index] != null && t.citations[openCite[index] as number] ? (() => {
              const c = t.citations[openCite[index] as number];
              const weak = c.score < WEAK_SCORE;
              return (
                <div className="rounded-lg border border-line bg-zinc-900/60 p-2.5 fade-in">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-zinc-200 truncate">{c.title}</span>
                    <span
                      className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded ${
                        weak ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {weak ? "弱相关" : "相关"} · {c.score.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-[10px] text-muted mt-0.5 truncate">{c.source}</div>
                  <div className="text-[11px] text-zinc-400 mt-1.5 leading-relaxed whitespace-pre-wrap">
                    {c.content}
                  </div>
                </div>
              );
            })() : null}
          </div>
        ) : null}
        {t.role === "assistant" && t.ask ? (
          <div className="mt-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 p-2.5 space-y-2">
            <div className="text-[12px] text-indigo-200">
              ❓ {t.ask.agent}：{t.ask.question}
            </div>
            {t.ask.fields?.map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] text-muted mb-0.5">{f.label}</label>
                {f.type === "select" ? (
                  <select
                    value={askForm[f.key] ?? ""}
                    onChange={(e) => props.onAskFormChange(f.key, e.target.value)}
                    className="w-full bg-bg border border-line rounded px-2 py-1.5 text-[12px] outline-none focus:border-indigo-500"
                  >
                    <option value="">请选择…</option>
                    {f.options?.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={askForm[f.key] ?? ""}
                    onChange={(e) => props.onAskFormChange(f.key, e.target.value)}
                    placeholder={f.label}
                    className="w-full bg-bg border border-line rounded px-2 py-1.5 text-[12px] outline-none focus:border-indigo-500"
                  />
                )}
              </div>
            ))}
            {(!t.ask.fields || t.ask.fields.length === 0) && (
              <textarea
                value={askForm["__free__"] ?? ""}
                onChange={(e) => props.onAskFormChange("__free__", e.target.value)}
                placeholder="补充说明…"
                rows={2}
                className="w-full bg-bg border border-line rounded px-2 py-1.5 text-[12px] outline-none focus:border-indigo-500 resize-none"
              />
            )}
            <button
              onClick={() => props.onSubmitAsk(index)}
              className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs text-white hover:bg-indigo-500"
            >
              提交补充
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
