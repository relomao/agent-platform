import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { AlertTriangle, CheckCircle2, XCircle, Activity, DollarSign } from "lucide-react";
import { statusMeta } from "./RunHistoryPage";
import type { RunStats, RunListItem } from "../../lib/api";

const STATUS_ORDER = ["COMPLETED", "FAILED", "LIMITED", "WAITING_HUMAN", "RUNNING", "CANCELLED", "PENDING"];

function fmtCost(c: number) {
  if (!c) return "¥0";
  return `¥${c.toFixed(4)}`;
}
function fmtTime(t: string | null) {
  if (!t) return "—";
  return new Date(t).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const WINDOWS = [
  { label: "7天", days: 7 },
  { label: "14天", days: 14 },
  { label: "30天", days: 30 },
];

export function RunDashboard({ onOpenRun }: { onOpenRun: (runId: string) => void }) {
  const wsId = useStore((s) => s.workspaceId);
  const [stats, setStats] = useState<RunStats | null>(null);
  const [limitedRuns, setLimitedRuns] = useState<RunListItem[]>([]);
  const [windowDays, setWindowDays] = useState(14);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load(days: number) {
    if (!wsId) return;
    setLoading(true);
    setError("");
    try {
      const [s, limited] = await Promise.all([
        api.getRunStats(wsId, days),
        api.listRuns(wsId, 1, 8, "LIMITED"),
      ]);
      setStats(s);
      setLimitedRuns(limited.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(windowDays);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsId, windowDays]);

  const total = stats?.total ?? 0;
  const completedRate = total > 0 && stats ? Math.round(((stats.completed || 0) / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-4">
      {/* 时间窗口切换 */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted">统计窗口</span>
        <div className="inline-flex rounded-md border border-line overflow-hidden">
          {WINDOWS.map((w) => (
            <button
              key={w.days}
              onClick={() => setWindowDays(w.days)}
              className={`px-3 py-1 text-xs ${
                windowDays === w.days ? "bg-indigo-600 text-white" : "text-muted hover:text-zinc-200"
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
        {loading && <span className="text-xs text-muted">加载中…</span>}
      </div>

      {error && <div className="text-sm text-red-300">{error}</div>}

      {stats && (
        <>
          {/* KPI 卡片 */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Kpi
              icon={<Activity className="w-4 h-4" />}
              label="总运行"
              value={String(total)}
              tone="indigo"
            />
            <Kpi
              icon={<DollarSign className="w-4 h-4" />}
              label="总成本"
              value={fmtCost(stats.totalCost)}
              tone="indigo"
            />
            <Kpi
              icon={<CheckCircle2 className="w-4 h-4" />}
              label="完成率"
              value={`${completedRate}%`}
              tone="emerald"
            />
            <Kpi
              icon={<AlertTriangle className="w-4 h-4" />}
              label="跑飞(触发上限)"
              value={String(stats.limited)}
              tone={stats.limited > 0 ? "yellow" : "muted"}
            />
            <Kpi
              icon={<XCircle className="w-4 h-4" />}
              label="失败"
              value={String(stats.failed)}
              tone={stats.failed > 0 ? "red" : "muted"}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 状态分布 */}
            <Panel title="状态分布">
              <StatusBars byStatus={stats.byStatus} total={total} />
            </Panel>

            {/* 成本趋势 */}
            <Panel title="每日成本趋势">
              <CostTrend daily={stats.dailyCost} />
            </Panel>
          </div>

          {/* 最近跑飞 */}
          <Panel title={`最近被护栏拦下的运行（${limitedRuns.length}）`}>
            {limitedRuns.length === 0 ? (
              <div className="text-sm text-muted py-4 text-center">窗口内无被拦截的运行，护栏状态良好 ✓</div>
            ) : (
              <div className="divide-y divide-line">
                {limitedRuns.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => onOpenRun(r.id)}
                    className="w-full text-left flex items-center gap-3 px-1 py-2.5 hover:bg-white/5 rounded"
                  >
                    <span className="shrink-0 inline-block px-2 py-0.5 rounded text-xs bg-yellow-500/25 text-yellow-200 ring-1 ring-yellow-400/60 font-semibold">
                      触发上限
                    </span>
                    <span className="flex-1 min-w-0 truncate text-sm text-zinc-200">{r.preview || "—"}</span>
                    <span className="shrink-0 text-xs text-muted whitespace-nowrap">{fmtTime(r.startedAt)}</span>
                  </button>
                ))}
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone: "indigo" | "emerald" | "yellow" | "red" | "muted";
}) {
  const toneCls: Record<string, string> = {
    indigo: "text-indigo-300",
    emerald: "text-emerald-300",
    yellow: "text-yellow-200 ring-1 ring-yellow-400/50 bg-yellow-500/10",
    red: "text-red-300 ring-1 ring-red-400/50 bg-red-500/10",
    muted: "text-zinc-200",
  };
  return (
    <div className={`rounded-xl border border-line bg-card px-4 py-3 ${tone === "yellow" || tone === "red" ? "ring-1" : ""}`}>
      <div className={`flex items-center gap-1.5 text-xs ${toneCls[tone]}`}>
        {icon}
        {label}
      </div>
      <div className="mt-1.5 text-2xl font-semibold tabular-nums text-zinc-100">{value}</div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-card p-4">
      <div className="text-sm font-medium mb-3">{title}</div>
      {children}
    </div>
  );
}

function StatusBars({ byStatus, total }: { byStatus: Record<string, number>; total: number }) {
  const max = Math.max(1, ...Object.values(byStatus));
  const entries = STATUS_ORDER.filter((s) => byStatus[s]);
  if (entries.length === 0) return <div className="text-sm text-muted py-4 text-center">暂无数据</div>;
  return (
    <div className="space-y-2.5">
      {entries.map((s) => {
        const n = byStatus[s];
        const m = statusMeta(s);
        const pct = total > 0 ? Math.round((n / total) * 100) : 0;
        return (
          <div key={s} className="flex items-center gap-3">
            <span className={`shrink-0 w-20 text-right text-xs ${m.cls} px-2 py-0.5 rounded`}>{m.label}</span>
            <div className="flex-1 h-2.5 rounded-full bg-bg overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(2, (n / max) * 100)}%`,
                  background: barColor(s),
                }}
              />
            </div>
            <span className="shrink-0 w-20 text-xs text-muted tabular-nums text-right">
              {n} · {pct}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

// 进度条用实色（badge 是浅底，这里需要可见填充）
function barColor(status: string): string {
  switch (status) {
    case "COMPLETED":
      return "#10b981";
    case "FAILED":
      return "#ef4444";
    case "LIMITED":
      return "#f59e0b";
    case "WAITING_HUMAN":
      return "#f59e0b";
    case "RUNNING":
      return "#6366f1";
    case "CANCELLED":
    case "PENDING":
      return "#71717a";
    default:
      return "#71717a";
  }
}

function CostTrend({ daily }: { daily: { day: string; cost: number; count: number }[] }) {
  if (daily.length === 0) return <div className="text-sm text-muted py-4 text-center">暂无数据</div>;
  const W = 680;
  const H = 200;
  const padB = 28;
  const padT = 12;
  const maxCost = Math.max(0, ...daily.map((d) => d.cost));
  const slot = W / daily.length;
  const barW = Math.max(2, slot * 0.6);
  const chartH = H - padB - padT;
  const labelStep = Math.ceil(daily.length / 7);

  return (
    <div>
      <div className="flex items-center justify-between text-xs text-muted mb-1">
        <span>每日成本</span>
        <span>峰值 {fmtCost(maxCost)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" preserveAspectRatio="xMidYMid meet">
        {/* 基线 */}
        <line x1={0} y1={H - padB} x2={W} y2={H - padB} stroke="#3f3f46" strokeWidth={1} />
        {daily.map((d, i) => {
          const h = maxCost > 0 ? (d.cost / maxCost) * chartH : 0;
          const x = i * slot + (slot - barW) / 2;
          const y = H - padB - h;
          const showLabel = i % labelStep === 0 || i === daily.length - 1;
          const mmdd = d.day.slice(5);
          return (
            <g key={d.day}>
              {d.cost > 0 && (
                <rect x={x} y={y} width={barW} height={h} rx={2} fill="#6366f1">
                  <title>{`${d.day} · ${fmtCost(d.cost)} · ${d.count} 次运行`}</title>
                </rect>
              )}
              {d.cost > 0 && h > 14 && (
                <text x={x + barW / 2} y={y - 3} textAnchor="middle" fontSize={9} fill="#a1a1aa">
                  {d.cost.toFixed(3)}
                </text>
              )}
              {showLabel && (
                <text x={x + barW / 2} y={H - padB + 14} textAnchor="middle" fontSize={9} fill="#71717a">
                  {mmdd}
                </text>
              )}
            </g>
          );
        })}
        {maxCost === 0 && (
          <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="#71717a">
            窗口内无成本数据
          </text>
        )}
      </svg>
    </div>
  );
}
