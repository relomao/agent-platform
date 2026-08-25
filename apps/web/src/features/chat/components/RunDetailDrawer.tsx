import type { RunStep } from "../../../lib/api";

export interface RunDetail {
  runId: string;
  steps: RunStep[];
  cost: number;
  tokens: number;
}

/** 运行详情抽屉：展示某次 run 的步骤 / token / 成本（实现 run↔会话跳转，见 #4） */
export function RunDetailDrawer({ detail, onClose }: { detail: RunDetail; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        className="w-[640px] max-w-[92vw] max-h-[80vh] overflow-auto rounded-xl border border-line bg-card p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium">运行详情 · {detail.runId}</span>
          <button onClick={onClose} className="text-muted hover:text-zinc-200">
            ✕
          </button>
        </div>
        <div className="text-[11px] text-muted mb-2">
          token {detail.tokens} · 成本 ${detail.cost.toFixed(4)}
        </div>
        <div className="space-y-1">
          {detail.steps.map((s) => (
            <div
              key={s.id}
              className="text-[11px] rounded bg-zinc-800/60 border border-line px-2 py-1 flex items-center justify-between gap-2"
            >
              <span className="truncate">{s.agentName ?? s.nodeName ?? s.type ?? s.id}</span>
              <span className="text-muted shrink-0">
                {s.status} · {s.tokenInput + s.tokenOutput} tok
              </span>
            </div>
          ))}
          {detail.steps.length === 0 && <div className="text-[11px] text-muted">暂无步骤</div>}
        </div>
      </div>
    </div>
  );
}
