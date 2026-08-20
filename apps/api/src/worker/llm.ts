import { ResolvedProvider } from "@agent-platform/core";

/**
 * #24 跨厂商 provider 归一：把不同厂商的 LLM 流式 / tool_calls 解析
 * 收敛成统一的内部结构，使「切换模型后工具调用解析一致」。
 *
 * 对外只暴露 createChatAdapter(resolved)，返回一个 ChatAdapter：
 *   adapter.stream(messages, tools, { model, temperature, onContentDelta })
 *     → { content, toolCalls }
 * 其中 toolCalls 统一为 OpenAI 风格的 { id, function:{ name, arguments } }，
 * 无论底层是 OpenAI 兼容（openai/deepseek/qwen/azure/custom）还是 Anthropic。
 *
 * - OpenAI 兼容厂商（含通义 Qwen 的 compatible-mode）：沿用 /chat/completions 的
 *   SSE tool_calls delta 解析（与原 streamChat 逻辑一致）。
 * - Anthropic：单独实现 /v1/messages 的 SSE 解析，把 content_block 中的
 *   tool_use（name + input_json 增量）归一成同样的 toolCalls 结构。
 */

export interface NormalizedToolCall {
  id: string;
  function: { name: string; arguments: string };
}

export interface ChatAdapterResult {
  content: string;
  toolCalls: NormalizedToolCall[];
}

export interface StreamOptions {
  model: string;
  temperature: number;
  onContentDelta: (chunk: string) => void;
}

export interface ChatAdapter {
  readonly vendor: string;
  stream(messages: any[], tools: any[], opts: StreamOptions): Promise<ChatAdapterResult>;
}

/** 把 arguments JSON 字符串安全解析为对象（解析失败返回空对象，避免崩溃） */
export function parseToolArgs(argsJson: string | undefined): Record<string, unknown> {
  if (!argsJson) return {};
  try {
    const v = JSON.parse(argsJson);
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const LLM_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------------------
// OpenAI 兼容适配器（openai / deepseek / qwen / azure / custom）
// ---------------------------------------------------------------------------
class OpenAICompatAdapter implements ChatAdapter {
  readonly vendor = "openai-compat";
  constructor(private readonly resolved: ResolvedProvider) {}

  async stream(messages: any[], tools: any[], opts: StreamOptions): Promise<ChatAdapterResult> {
    const { resolved } = this;
    const body: any = {
      model: opts.model,
      messages,
      temperature: opts.temperature,
      stream: true,
    };
    if (tools.length) {
      body.tools = tools;
      body.tool_choice = "auto";
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${resolved.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${resolved.apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (e: any) {
      clearTimeout(timeout);
      if (e?.name === "AbortError") throw new Error("LLM 请求超时（>60s）");
      throw e;
    }
    clearTimeout(timeout);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`LLM 接口返回 ${res.status}: ${txt.slice(0, 400)}`);
    }
    if (!res.body) throw new Error("LLM 未返回流");

    return this.parseSSE(res, opts.onContentDelta);
  }

  private async parseSSE(res: Response, onContentDelta: (c: string) => void): Promise<ChatAdapterResult> {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let content = "";
    const tcAcc: Record<number, { id?: string; name?: string; arguments: string }> = {};

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let json: any;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        const delta = json?.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content) {
          content += delta.content;
          onContentDelta(delta.content);
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === "number" ? tc.index : 0;
            tcAcc[idx] = tcAcc[idx] || { arguments: "" };
            if (tc.id) tcAcc[idx].id = tc.id;
            if (tc.function?.name) tcAcc[idx].name = tc.function.name;
            tcAcc[idx].arguments += tc.function?.arguments ?? "";
          }
        }
      }
    }

    const toolCalls = Object.values(tcAcc)
      .filter((t) => t.name)
      .map((t) => ({
        id: t.id ?? `call_${Math.random().toString(36).slice(2)}`,
        function: { name: t.name as string, arguments: t.arguments },
      }));
    return { content, toolCalls };
  }
}

// ---------------------------------------------------------------------------
// Anthropic 适配器（/v1/messages，content_block 中的 tool_use 归一）
// ---------------------------------------------------------------------------
class AnthropicAdapter implements ChatAdapter {
  readonly vendor = "anthropic";
  constructor(private readonly resolved: ResolvedProvider) {}

  /** 把内部 messages 转成 Anthropic messages（system 单独抽出，tool 结果归入 user 的 tool_result） */
  private toAnthropicMessages(messages: any[]): { system?: string; messages: any[] } {
    let system: string | undefined;
    const out: any[] = [];
    let pendingToolResults: any[] = [];

    const flushToolResults = () => {
      if (pendingToolResults.length === 0) return;
      out.push({ role: "user", content: pendingToolResults });
      pendingToolResults = [];
    };

    for (const m of messages) {
      const role = m?.role;
      if (role === "system") {
        system = (system ? system + "\n" : "") + (typeof m.content === "string" ? m.content : "");
        continue;
      }
      if (role === "user") {
        flushToolResults();
        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
        out.push({ role: "user", content: [{ type: "text", text }] });
        continue;
      }
      if (role === "assistant") {
        flushToolResults();
        const contentBlocks: any[] = [];
        if (typeof m.content === "string" && m.content) contentBlocks.push({ type: "text", text: m.content });
        if (Array.isArray(m.tool_calls)) {
          for (const tc of m.tool_calls) {
            contentBlocks.push({
              type: "tool_use",
              id: tc.id,
              name: tc.function?.name,
              input: parseToolArgs(tc.function?.arguments),
            });
          }
        }
        out.push({ role: "assistant", content: contentBlocks });
        continue;
      }
      if (role === "tool") {
        // 工具结果 → Anthropic 的 tool_result，挂到当前 user 消息（与上游 assistant 的 tool_use 配对）
        pendingToolResults.push({
          type: "tool_result",
          tool_use_id: m.tool_call_id,
          content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        });
        continue;
      }
    }
    flushToolResults();
    return { system, messages: out };
  }

  async stream(messages: any[], tools: any[], opts: StreamOptions): Promise<ChatAdapterResult> {
    const { resolved } = this;
    const { system, messages: anthMessages } = this.toAnthropicMessages(messages);

    const body: any = {
      model: opts.model,
      max_tokens: 4096,
      stream: true,
      messages: anthMessages,
      temperature: opts.temperature,
    };
    if (system) body.system = system;
    if (tools.length) {
      body.tools = tools.map((t: any) => ({
        name: t.function?.name,
        description: t.function?.description ?? "",
        input_schema: t.function?.parameters ?? { type: "object", properties: {} },
      }));
      body.tool_choice = "auto";
    }

    const baseUrl = resolved.baseUrl.replace(/\/$/, "");
    const endpoint = baseUrl.endsWith("/v1/messages") ? baseUrl : `${baseUrl}/v1/messages`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": resolved.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (e: any) {
      clearTimeout(timeout);
      if (e?.name === "AbortError") throw new Error("LLM 请求超时（>60s）");
      throw e;
    }
    clearTimeout(timeout);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`LLM 接口返回 ${res.status}: ${txt.slice(0, 400)}`);
    }
    if (!res.body) throw new Error("LLM 未返回流");

    return this.parseSSE(res, opts.onContentDelta);
  }

  private async parseSSE(res: Response, onContentDelta: (c: string) => void): Promise<ChatAdapterResult> {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let content = "";
    // 按 content_block index 累积 tool_use（Anthropic 用 index 区分并行块）
    const tcAcc: Record<number, { id?: string; name?: string; inputJson: string }> = {};

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("event:")) {
          // Anthropic SSE 同时有 `event:` 与 `data:` 行；这里只处理 data
        }
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        let json: any;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        const evt = json?.type;
        if (evt === "content_block_start") {
          const block = json?.content_block;
          if (block?.type === "tool_use") {
            const idx = typeof json.index === "number" ? json.index : 0;
            tcAcc[idx] = { id: block.id, name: block.name, inputJson: "" };
          }
        } else if (evt === "content_block_delta") {
          const delta = json?.delta;
          if (delta?.type === "text_delta" && delta.text) {
            content += delta.text;
            onContentDelta(delta.text);
          } else if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
            const idx = typeof json.index === "number" ? json.index : 0;
            tcAcc[idx] = tcAcc[idx] || { inputJson: "" };
            tcAcc[idx].inputJson += delta.partial_json;
          }
        }
      }
    }

    const toolCalls = Object.values(tcAcc)
      .filter((t) => t.name)
      .map((t) => ({
        id: t.id ?? `call_${Math.random().toString(36).slice(2)}`,
        function: { name: t.name as string, arguments: t.inputJson || "{}" },
      }));
    return { content, toolCalls };
  }
}

/** 依据 ResolvedProvider.provider 选择合适的适配器；缺省按 OpenAI 兼容处理 */
export function createChatAdapter(resolved: ResolvedProvider): ChatAdapter {
  const provider = (resolved.provider || "openai").toLowerCase();
  if (provider === "anthropic") return new AnthropicAdapter(resolved);
  // openai / deepseek / qwen / azure / custom 等 OpenAI 兼容协议
  return new OpenAICompatAdapter(resolved);
}
