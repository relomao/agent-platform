/**
 * Chat / Run 流式事件协议（前端按此渲染）。
 * 与 PROJECT_.md 第十一章一致：SSE 推送 AgentStreamEvent。
 */
export type AgentStreamEvent =
  | { type: "run.started"; runId: string }
  | { type: "agent.started"; runId: string; agent: string }
  | { type: "agent.routed"; runId: string; from: string; to: string; reason?: string }
  | { type: "agent.message"; runId: string; agent: string; content: string }
  | { type: "tool.called"; runId: string; tool: string; args: Record<string, unknown> }
  | { type: "tool.result"; runId: string; tool: string; result: unknown }
  | {
      type: "retrieval.result";
      runId: string;
      documents: Array<{ id: string; title: string; content: string; score: number; source: string }>;
    }
  | { type: "human.approval_required"; runId: string; reason: string }
  | { type: "token.usage"; runId: string; promptTokens: number; completionTokens: number; costUsd: number }
  | { type: "run.completed"; runId: string; output: unknown }
  | { type: "run.failed"; runId: string; error: string }
  | { type: "run.limited"; runId: string; error: string };

/** 将事件序列化为 SSE `data:` 行。 */
export function toSSE(event: AgentStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}
