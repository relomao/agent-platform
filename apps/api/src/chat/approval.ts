/**
 * 审批策略判定：纯函数，便于单测，且与 createRun 运行时逻辑解耦。
 *
 * 三种模式（语义以 README「人工审批门禁」章节为准）：
 * - required：所有 Run 创建即强制进入 WAITING_HUMAN，需 approve 后才执行。
 * - manual：始终人工审批——README 明确定义「语义等同 required 的强约束变体」。
 *            早期实现在 manual 下 fall-through 到「自动放行」，属缺陷，已修正为恒需审批。
 * - auto（默认）：预估成本低于 autoApproveBelow 自动放行；高于 costThreshold 需人工审批；
 *            两者之间的中间区间视为安全，自动放行。
 * - 未知 mode：按 auto 处理（自动放行，安全默认）。
 */
export interface ApprovalPolicy {
  mode: "auto" | "required" | "manual";
  costThreshold: number;
  autoApproveBelow: number;
}

export interface ApprovalDecision {
  needsApproval: boolean;
  reason: string;
}

export function shouldRequireApproval(
  approval: ApprovalPolicy,
  estCost: number,
): ApprovalDecision {
  if (approval.mode === "required" || approval.mode === "manual") {
    return { needsApproval: true, reason: "审批策略要求所有运行人工审批后执行" };
  }

  if (approval.mode === "auto") {
    // 低于自动通过阈值：直接放行
    if (approval.autoApproveBelow > 0 && estCost <= approval.autoApproveBelow) {
      return { needsApproval: false, reason: "" };
    }
    // 超过成本阈值：需人工审批
    if (approval.costThreshold > 0 && estCost > approval.costThreshold) {
      return {
        needsApproval: true,
        reason: `预估成本约 ${estCost.toFixed(4)} 超过阈值 ${approval.costThreshold}，需人工审批后执行`,
      };
    }
    // 中间区间：自动放行
    return { needsApproval: false, reason: "" };
  }

  // 未知 mode：安全默认，自动放行
  return { needsApproval: false, reason: "" };
}
