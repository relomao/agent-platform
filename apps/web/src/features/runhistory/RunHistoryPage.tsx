import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { History, X, ChevronLeft, ChevronRight, LayoutDashboard, List } from "lucide-react";
import type { RunListItem, RunDetail, SessionMessage, RunStep } from "../../lib/api";
import { RunDashboard } from "./RunDashboard";

export const STATUS_META: Record<string, { label: string; cls: string }> = {
  RUNNING: { label: "运行中", cls: "bg-indigo-500/15 text-indigo-300" },
  WAITING_HUMAN: { label: "待审批", cls: "bg-amber-500/15 text-amber-300" },
  COMPLETED: { label: "完成", cls: "bg-emerald-500/15 text-emerald-300" },
  FAILED: { label: "失败", cls: "bg-red-500/15 text-red-300" },
  // 被护栏（单次 token 上限）拦下的运行：醒目黄色 + 描边 + 加粗，方便运营一眼识别
  LIMITED: {
    label: "触发上限",
    cls: "bg-yellow-500/25 text-yellow-200 ring-1 ring-yellow-400/60 font-semibold",
  },
  CANCELLED: { label: "已取消", cls: "bg-zinc-500/15 text-zinc-300" },
  PENDING: { label: "排队", cls: "bg-zinc-500/15 text-zinc-300" },
};
export const statusMeta = (s: string) => STATUS_META[s] ?? { label: s, cls: "bg-zinc-500/15 text-zinc-300" };

function fmtTime(t: string | null) {
  if (!t) return "—";
  return new Date(t).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function fmtDuration(a: string | null, b: string | null) {
  if (!a || !b) return "—";
  const ms = new Date(b).getTime() - new Date(a).getTime();
  if (ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${s % 60}s`;
}
function fmtCost(c: number) {
  if (!c) return "—";
  return `¥${c.toFixed(4)}`;
}

export function RunHistoryPage() {
  const wsId = useStore((s) => s.workspaceId);
  const [items, setItems] = useState<RunListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<{ run: RunDetail; messages: SessionMessage[]; steps: RunStep[] } | null>(null);
  const [view, setView] = useState<"list" | "dashboard">("list");
  const limit = 15;

  async function load(p: number) {
    if (!wsId) return;
    setLoading(true);
    setError("");
    try {
      const r = await api.listRuns(wsId, p, limit);
      setItems(r.items);
      setTotal(r.total);
      setPage(r.page);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsId]);

  async function openDetail(id: string) {
    if (!wsId) return;
    try {
      const d = await api.getRun(wsId, id);
      setDetail(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-indigo-400" />
          <span className="font-medium text-lg">运行历史</span>
          {view === "list" && <span className="text-xs text-muted">共 {total} 条</span>}
        </div>
        {/* 列表 / 看板 切换 */}
        <div className="inline-flex rounded-md border border-line overflow-hidden">
          <button
            onClick={() => setView("list")}
            className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs ${
              view === "list" ? "bg-indigo-600 text-white" : "text-muted hover:text-zinc-200"
            }`}
          >
            <List className="w-3.5 h-3.5" /> 列表
          </button>
          <button
            onClick={() => setView("dashboard")}
            className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs ${
              view === "dashboard" ? "bg-indigo-600 text-white" : "text-muted hover:text-zinc-200"
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5" /> 看板
          </button>
        </div>
      </div>

      {error && <div className="text-sm text-red-300 mb-3">{error}</div>}

      {view === "dashboard" ? (
        <div className="flex-1 overflow-auto">
          <RunDashboard onOpenRun={openDetail} />
        </div>
      ) : (
        <>
      <div className="flex-1 overflow-auto rounded-xl border border-line bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted border-b border-line">
              <th className="px-4 py-3 font-medium">时间</th>
              <th className="px-4 py-3 font-medium">预览</th>
              <th className="px-4 py-3 font-medium">状态</th>
              <th className="px-4 py-3 font-medium">模型</th>
              <th className="px-4 py-3 font-medium text-right">Tokens</th>
              <th className="px-4 py-3 font-medium text-right">成本</th>
              <th className="px-4 py-3 font-medium text-right">耗时</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && !loading && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted">
                  暂无运行记录
                </td>
              </tr>
            )}
            {items.map((it) => {
              const sm = statusMeta(it.status);
              return (
                <tr
                  key={it.id}
                  onClick={() => openDetail(it.id)}
                  className="border-b border-line cursor-pointer hover:bg-white/5"
                >
                  <td className="px-4 py-3 whitespace-nowrap text-muted">{fmtTime(it.startedAt)}</td>
                  <td className="px-4 py-3 max-w-[320px] truncate text-zinc-200">{it.preview || "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs ${sm.cls}`}>{sm.label}</span>
                  </td>
                  <td className="px-4 py-3 text-muted whitespace-nowrap">{it.model || "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted">{it.totalTokens || 0}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted">{fmtCost(it.totalCost)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted">{fmtDuration(it.startedAt, it.finishedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {loading && <div className="px-4 py-6 text-center text-muted">加载中…</div>}
      </div>
        </>
      )}

      {view === "list" && (
      <div className="flex items-center justify-end gap-3 mt-3 text-sm">
        <button
          disabled={page <= 1}
          onClick={() => load(page - 1)}
          className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-muted hover:text-zinc-200 disabled:opacity-40"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> 上一页
        </button>
        <span className="text-muted">
          {page} / {pages}
        </span>
        <button
          disabled={page >= pages}
          onClick={() => load(page + 1)}
          className="inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1 text-muted hover:text-zinc-200 disabled:opacity-40"
        >
          下一页 <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-40 flex justify-end" onClick={() => setDetail(null)}>
          <div className="absolute inset-0 bg-black/50" />
          <div
            className="relative w-full max-w-2xl h-full bg-card border-l border-line overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-medium text-lg">运行详情</h2>
              <button onClick={() => setDetail(null)} className="text-muted hover:text-zinc-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <RunDetailView detail={detail} />
          </div>
        </div>
      )}
    </div>
  );
}

function RunDetailView({ detail }: { detail: { run: RunDetail; messages: SessionMessage[]; steps: RunStep[] } }) {
  const { run, messages, steps } = detail;
  const sm = statusMeta(run.status);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Meta label="状态" value={<span className={`inline-block px-2 py-0.5 rounded text-xs ${sm.cls}`}>{sm.label}</span>} />
        <Meta label="模型" value={run.model || "—"} />
        <Meta label="开始" value={fmtTime(run.startedAt)} />
        <Meta label="结束" value={fmtTime(run.finishedAt)} />
        <Meta label="耗时" value={fmtDuration(run.startedAt, run.finishedAt)} />
        <Meta label="Tokens" value={String(run.totalTokens || 0)} />
        <Meta label="成本" value={fmtCost(run.totalCost)} />
        <Meta label="Session" value={<span className="text-xs text-muted break-all">{run.sessionId}</span>} />
      </div>
      {run.errorMessage && run.status === "LIMITED" && (
        <div className="rounded-lg border border-yellow-500/40 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-200">
          ⚠️ 被护栏拦截：{run.errorMessage}
        </div>
      )}
      {run.errorMessage && run.status !== "LIMITED" && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          错误：{run.errorMessage}
        </div>
      )}

      <section>
        <h3 className="text-sm font-medium text-muted mb-2">对话（{messages.length}）</h3>
        <div className="space-y-3">
          {messages.map((m) => (
            <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <div
                className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                  m.role === "user" ? "bg-indigo-600 text-white" : "bg-bg border border-line"
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}
          {messages.length === 0 && <div className="text-muted text-sm">无对话记录</div>}
        </div>
      </section>

      <section>
        <h3 className="text-sm font-medium text-muted mb-2">步骤（{steps.length}）</h3>
        <div className="space-y-2">
          {steps.map((s) => (
            <div key={s.id} className="rounded-lg border border-line bg-bg px-3 py-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-zinc-200">{s.agentName || s.nodeName || s.type || s.id}</span>
                <span className={`px-2 py-0.5 rounded text-xs ${statusMeta(s.status).cls}`}>
                  {statusMeta(s.status).label}
                </span>
              </div>
              <div className="text-xs text-muted mt-1">
                in {s.tokenInput} / out {s.tokenOutput} tokens · {fmtCost(s.cost)}
              </div>
              {s.error && <div className="text-xs text-red-300 mt-1">{s.error}</div>}
            </div>
          ))}
          {steps.length === 0 && <div className="text-muted text-sm">无步骤记录</div>}
        </div>
      </section>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-bg px-3 py-2">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-0.5 text-zinc-100">{value}</div>
    </div>
  );
}
