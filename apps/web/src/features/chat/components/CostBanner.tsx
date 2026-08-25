import type { ChatSlice } from "../chatStore";

/** 成本护栏预警横幅：月度预算 80% 触发黄条，100% 触发红条（对应 #9 / knowledge #16） */
export function CostBanner({ costWarn }: { costWarn: ChatSlice["costWarn"] }) {
  if (!costWarn || costWarn.usedPercent <= 0) return null;
  return (
    <div
      className={`mb-3 rounded-lg border px-3 py-1.5 text-[12px] flex items-center justify-between ${
        costWarn.usedPercent >= 100
          ? "border-red-500/50 bg-red-500/10 text-red-200"
          : "border-amber-500/50 bg-amber-500/10 text-amber-200"
      }`}
    >
      <span>💸 成本预警：本月已用 {costWarn.usedPercent}% 预算</span>
      <span className="text-[11px] opacity-80">
        预估 ${costWarn.estimatedCostUsd.toFixed(2)} / 上限 ${costWarn.monthlyLimitUsd.toFixed(2)}
      </span>
    </div>
  );
}
