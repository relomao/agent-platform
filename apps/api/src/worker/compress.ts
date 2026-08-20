/**
 * #23 长会话摘要压缩：纯函数，无 DB / 无 LLM 依赖，单测友好。
 *
 * 语义：当对话 token 估算接近上限时，把「较早轮次」压缩成一条摘要消息，
 * 仅保留最近若干轮（keepRecentTurns）原文，从而在不破坏最近约束/上下文的前提下缩短历史。
 *
 * 设计要点：
 * - 纯函数：相同输入永远得到相同输出，便于单元测试与回放。
 * - 不修改入参（返回新数组）。
 * - 压缩结果用 role:"system" 的摘要消息前置，最近轮次保持原样追加其后，
 *   保证模型仍能看到最近的用户意图与工具结果。
 */
export interface CompressMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface CompressOptions {
  /** 保留最近多少「轮」（一轮=user+assistant）。默认 2。 */
  keepRecentTurns?: number;
  /**
   * 触发压缩的字符阈值：当全部历史字符数超过该值才压缩（避免短对话被无意义压缩）。
   * 默认 0（即只要超过 keepRecent 范围就压缩）。传入上限值可由上层按 token 估算联动。
   */
  maxChars?: number;
  /** 摘要消息前缀文案（便于前端识别这是压缩产物）。 */
  summaryPrefix?: string;
}

export function compressHistory(
  messages: ReadonlyArray<CompressMessage>,
  opts: CompressOptions = {},
): CompressMessage[] {
  const keepRecent = Math.max(1, opts.keepRecentTurns ?? 2);
  const maxChars = opts.maxChars ?? 0;
  const summaryPrefix = opts.summaryPrefix ?? "[历史对话摘要] 以下为较早轮次的压缩，仅保留关键信息：";

  const input = messages.slice();
  // 一轮 = 2 条消息（user+assistant），保留最近 keepRecent 轮不压缩
  const recentCount = Math.min(keepRecent * 2, input.length);

  // 无需压缩：历史太短，或（配置了字符上限且未超过上限）
  if (input.length - recentCount <= 0) return input.slice();
  if (maxChars > 0) {
    const totalChars = input.reduce((s, m) => s + (m.content?.length || 0), 0);
    if (totalChars <= maxChars) return input.slice();
  }

  const oldPart = input.slice(0, input.length - recentCount);
  const recentPart = input.slice(input.length - recentCount);

  // 仅纳入有实际内容的较早轮次；若全为空（如占位消息），则不插入无意义摘要。
  const summaryLines = oldPart
    .filter((m) => (m.content ?? "").trim().length > 0)
    .map((m) => `${m.role}: ${m.content ?? ""}`.trim());
  if (summaryLines.length === 0) return recentPart.slice();

  const summaryBody = summaryLines.join("\n");
  const compressed: CompressMessage = {
    role: "system",
    content: `${summaryPrefix}\n${summaryBody}`,
  };
  return [compressed, ...recentPart];
}
