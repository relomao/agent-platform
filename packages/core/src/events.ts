/**
 * Chat / Run 流式事件协议（前端按此渲染）。
 * 与 PROJECT_.md 第十一章一致：SSE 推送 AgentStreamEvent。
 *
 * 兼容性约定：所有新增字段均为可选（?），现有字段不删除/不重命名，
 * 老前端（不消费新字段）仍可正常解析。
 */
export type AgentStreamEvent =
  | { type: "run.started"; runId: string }
  | { type: "agent.started"; runId: string; agent: string }
  | { type: "agent.routed"; runId: string; from: string; to: string; reason?: string }
  | { type: "agent.message"; runId: string; agent: string; content: string }
  // tool.called 增加 callId（与 tool.result 配对）/ startedAt（epoch ms）便于并发进度可视化
  | {
      type: "tool.called";
      runId: string;
      tool: string;
      args: Record<string, unknown>;
      callId?: string;
      startedAt?: number;
    }
  // tool.result 增加 callId / finishedAt 与 tool.called 成对
  | {
      type: "tool.result";
      runId: string;
      tool: string;
      result: unknown;
      callId?: string;
      finishedAt?: number;
    }
  | {
      type: "retrieval.result";
      runId: string;
      documents: Array<{ id: string; title: string; content: string; score: number; source: string }>;
    }
  | {
      type: "human.approval_required";
      runId: string;
      reason: string;
      approvers?: string[];
      actionSummary?: string;
      policy?: string;
    }
  // #3 反问补信息：Agent 主动索取缺失参数 / 澄清意图，前端渲染内联表单
  | {
      type: "agent.ask";
      runId: string;
      agent: string;
      question: string;
      fields?: Array<{ key: string; label: string; type: "text" | "select"; options?: string[] }>;
    }
  // #5 / #19 工具失败 / 超时：前端标红 + 提供重试 / 换模型按钮
  | {
      type: "tool.failed";
      runId: string;
      tool: string;
      error: string;
      kind: "timeout" | "error" | "rejected";
      retriable: boolean;
      // 失败原因标记（超时场景含 "timeout" 字串，便于前端识别）
      reason?: string;
      // 与 tool.called / tool.result 配对的调用标识
      callId?: string;
      startedAt?: number;
      finishedAt?: number;
    }
  // #7 阶段进度：把一次 run 拆成多阶段（路由→检索→工具→生成），便于并发可视化
  | { type: "stage.started"; runId: string; stage: string; label: string }
  | { type: "stage.completed"; runId: string; stage: string }
  // #8 工具级审批：比 run 级 human.approval_required 更细，针对单个高风险工具
  | {
      type: "tool.approval_required";
      runId: string;
      tool: string;
      reason: string;
      // 需审批的角色（如 ['admin','owner']）
      approvers?: string[];
      // 将执行的动作摘要（供前端展示）
      actionSummary?: string;
      // 预估成本（USD）
      estCostUsd?: number;
      // 触发策略（如 "高风险工具" / "成本超阈值"）
      policy?: string;
      // 对应的 ToolApproval 记录 id（前端据此调用决策接口），Phase 2 新增
      approvalId?: string;
    }
  // #9 成本护栏：达到月度 / 单轮预算阈值前的预警（如 80%）
  | {
      type: "cost.warning";
      runId: string;
      usedPercent: number;
      estimatedCostUsd: number;
      monthlyLimitUsd: number;
    }
  // #6 / #20 失败恢复建议：下一步行动卡 + 是否可人工接管 + 是否可订阅恢复通知
  | {
      type: "run.guidance";
      runId: string;
      suggestions: string[];
      canHandoff: boolean;
      notifyOnRecovery: boolean;
      // 可操作的下一步动作（前端渲染为按钮）：retry 重试 / degrade_model 降级模型 / handoff_human 转人工 / resume 恢复
      actions?: Array<"retry" | "degrade_model" | "handoff_human" | "resume">;
    }
  // #20 暂停交人工信号：普通 run 运行中也可请求暂停并转人工接管（区别于终态 failed/limited）
  | { type: "run.pause"; runId: string; reason?: string }
  // #25 用量按 agent 维度归因：每个 agent 消耗 + 本会话累计，供前端按 agent/会话展示
  | {
      type: "usage";
      runId: string;
      byAgent: Array<{ agent: string; promptTokens: number; completionTokens: number; costUsd: number }>;
      session: { promptTokens: number; completionTokens: number; costUsd: number };
    }
  | { type: "token.usage"; runId: string; promptTokens: number; completionTokens: number; costUsd: number }
  | { type: "run.completed"; runId: string; output: unknown }
  | { type: "run.failed"; runId: string; error: string }
  | { type: "run.limited"; runId: string; error: string };

/** 将事件序列化为 SSE `data:` 行。 */
export function toSSE(event: AgentStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}
