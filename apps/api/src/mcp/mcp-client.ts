import type { McpCallResult, McpClient, McpClientOptions, McpTool } from "./mcp.types";
import { StdioMcpClient } from "./mcp-stdio-client";

const DEFAULT_TIMEOUT_MS = 30_000;
const PROTOCOL_VERSION = "2024-11-05";

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

interface SseEvent {
  event: string;
  data: string;
}

/** 解析一段 SSE 文本，返回其中的 JSON-RPC 消息（取最后一个含 result/error 的 message） */
function parseSseJson(text: string): JsonRpcMessage | null {
  const events = parseSseEvents(text);
  let last: JsonRpcMessage | null = null;
  for (const ev of events) {
    if (ev.event && ev.event !== "message") continue;
    try {
      const json = JSON.parse(ev.data) as JsonRpcMessage;
      if (json && json.jsonrpc === "2.0") last = json;
    } catch {
      /* ignore malformed */
    }
  }
  return last;
}

function parseSseEvents(text: string): SseEvent[] {
  const events: SseEvent[] = [];
  const blocks = text.split(/\n\n/);
  for (const block of blocks) {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) events.push({ event, data: dataLines.join("\n") });
  }
  return events;
}

/**
 * MCP 客户端实现：同时支持 Streamable HTTP 与旧式 SSE 两种 transport。
 * 协议细节：initialize 握手 → notifications/initialized → tools/list / tools/call。
 */
export class McpClientImpl implements McpClient {
  private readonly opts: McpClientOptions;
  private sessionId: string | null = null;
  private readonly idGen = (() => {
    let i = 1;
    return () => i++;
  })();

  // SSE 传输相关
  private sseReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private sseBuffer = "";
  private sseEndpoint: string | null = null;
  private sseEndpointWaiters: Array<(endpoint: string) => void> = [];
  private sseResponseWaiters: Array<(msg: JsonRpcMessage) => void> = [];
  private disposed = false;

  constructor(opts: McpClientOptions) {
    this.opts = opts;
  }

  async initialize(): Promise<void> {
    if (this.opts.transport === "sse") await this.openSse();
    await this.rpc("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "agent-platform", version: "0.1.0" },
    });
    await this.notify("notifications/initialized");
  }

  async listTools(): Promise<McpTool[]> {
    const res = await this.rpc("tools/list", {});
    return ((res as any)?.tools ?? []) as McpTool[];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    const res = await this.rpc("tools/call", { name, arguments: args });
    return {
      content: (res as any)?.content ?? [],
      isError: (res as any)?.isError,
      structuredContent: (res as any)?.structuredContent,
    };
  }

  dispose(): void {
    this.disposed = true;
    try {
      this.sseReader?.cancel().catch(() => {});
    } catch {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------- JSON-RPC 核心
  private async rpc(method: string, params: unknown): Promise<unknown> {
    const id = this.idGen();
    const body: JsonRpcMessage = { jsonrpc: "2.0", id, method, params };
    const resp = await this.send(body);
    if (resp.error) throw new Error(`MCP ${method} 错误: ${JSON.stringify(resp.error)}`);
    return resp.result ?? {};
  }

  private async notify(method: string): Promise<void> {
    const body: JsonRpcMessage = { jsonrpc: "2.0", method, params: {} };
    await this.send(body, true);
  }

  private async send(body: JsonRpcMessage, isNotification = false): Promise<JsonRpcMessage> {
    const timeout = this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (this.opts.transport === "sse") return this.sendSse(body, isNotification, timeout);
    return this.sendHttp(body, isNotification, timeout);
  }

  // ---------------------------------------------------------------- Streamable HTTP
  private async sendHttp(
    body: JsonRpcMessage,
    isNotification: boolean,
    timeout: number,
  ): Promise<JsonRpcMessage> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(this.opts.headers || {}),
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(this.opts.url!, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const sid = res.headers.get("mcp-session-id");
      if (sid) this.sessionId = sid;
      const ct = res.headers.get("content-type") || "";
      const text = await res.text();
      if (ct.includes("text/event-stream")) {
        const parsed = parseSseJson(text);
        if (parsed) return parsed;
      }
      if (!text) return { jsonrpc: "2.0", id: body.id };
      return JSON.parse(text) as JsonRpcMessage;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------- SSE（旧式）
  private async openSse(): Promise<void> {
    const headers: Record<string, string> = {
      Accept: "text/event-stream",
      ...(this.opts.headers || {}),
    };
    const res = await fetch(this.opts.url!, { method: "GET", headers });
    if (!res.ok || !res.body) throw new Error(`SSE 连接失败: HTTP ${res.status}`);
    this.sseReader = res.body.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      try {
        while (!this.disposed) {
          const { done, value } = await this.sseReader!.read();
          if (done) break;
          this.sseBuffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = this.sseBuffer.indexOf("\n\n")) >= 0) {
            const raw = this.sseBuffer.slice(0, idx);
            this.sseBuffer = this.sseBuffer.slice(idx + 2);
            const ev = parseSseEvents(raw).find((e) => true);
            if (ev) this.onSseEvent(ev);
          }
        }
      } catch {
        /* ignore stream errors */
      }
    })();
    await this.waitForEndpoint();
  }

  private onSseEvent(ev: SseEvent): void {
    if (ev.event === "endpoint") {
      this.sseEndpoint = ev.data;
      const waiters = this.sseEndpointWaiters;
      this.sseEndpointWaiters = [];
      for (const w of waiters) w(ev.data);
    } else if (ev.event === "message") {
      try {
        const json = JSON.parse(ev.data) as JsonRpcMessage;
        const waiters = this.sseResponseWaiters;
        this.sseResponseWaiters = [];
        for (const w of waiters) w(json);
      } catch {
        /* ignore */
      }
    }
  }

  private async waitForEndpoint(timeoutMs = 10_000): Promise<string> {
    if (this.sseEndpoint) return this.sseEndpoint;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("等待 SSE endpoint 超时")), timeoutMs);
      this.sseEndpointWaiters.push((ep) => {
        clearTimeout(timer);
        resolve(ep);
      });
    });
  }

  private async sendSse(
    body: JsonRpcMessage,
    isNotification: boolean,
    timeout: number,
  ): Promise<JsonRpcMessage> {
    const endpoint = await this.waitForEndpoint();
    const url = endpoint.startsWith("http") ? endpoint : new URL(endpoint, this.opts.url).toString();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(this.opts.headers || {}),
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const sid = res.headers.get("mcp-session-id");
      if (sid) this.sessionId = sid;
      if (isNotification) {
        // 通知类无需响应；结果已忽略
        return { jsonrpc: "2.0" };
      }
      // 结果经 GET 流以 message 事件返回，按 id 等待
      return await this.waitForResponse(body.id!, timeout);
    } finally {
      clearTimeout(timer);
    }
  }

  private waitForResponse(id: number, timeout: number): Promise<JsonRpcMessage> {
    return new Promise<JsonRpcMessage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("MCP 响应超时")), timeout);
      this.sseResponseWaiters.push((json) => {
        if (json.id === id) {
          clearTimeout(timer);
          resolve(json);
        }
      });
    });
  }
}

export function createMcpClient(opts: McpClientOptions): McpClient {
  if (opts.transport === "stdio") {
    return new StdioMcpClient({
      command: opts.command ?? "",
      args: opts.args ?? [],
      env: opts.env,
      timeoutMs: opts.timeoutMs,
    });
  }
  return new McpClientImpl(opts);
}
