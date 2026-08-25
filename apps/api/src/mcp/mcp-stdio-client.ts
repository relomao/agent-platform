import { spawn, type ChildProcess } from "child_process";
import type { McpCallResult, McpClient, McpClientOptions, McpTool } from "./mcp.types";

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

export interface StdioMcpClientOptions {
  command: string;
  args: string[];
  env?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * 本地型（stdio）MCP 客户端：spawn 一个子进程，通过 stdin/stdout 的 NDJSON（换行分隔 JSON）交换 JSON-RPC。
 *
 * 安全要点：
 * - 使用 `child_process.spawn(command, args, { shell: false })`，参数以数组传入，**不经过 shell 解释**，
 *   杜绝通过 shell 元字符注入（如 `; rm -rf`）。
 * - 命令来自 DB 中 workspace 管理员配置，运行时仅本 workspace 可见。
 * - `env` 为解密后的环境变量，仅在 spawn 时注入子进程内存，不落盘、不进日志。
 *
 * 生命周期：首次 initialize 时 spawn，之后保持常驻复用；dispose() 时向子进程发 SIGTERM。
 * 超时/异常统一归一为拒绝，由上层注册表降级处理。
 */
export class StdioMcpClient implements McpClient {
  private child: ChildProcess | null = null;
  private readonly idGen = (() => {
    let i = 1;
    return () => i++;
  })();
  private outBuffer = "";
  private waiters = new Map<number, (msg: JsonRpcMessage) => void>();
  private spawnErr: Error | null = null;
  private disposed = false;

  constructor(private readonly opts: StdioMcpClientOptions) {}

  async initialize(): Promise<void> {
    this.spawnIfNeeded();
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
      this.child?.kill("SIGTERM");
    } catch {
      /* ignore */
    }
    this.child = null;
    this.failWaiters("MCP stdio 客户端已释放");
  }

  // ---------------------------------------------------------------- 进程与流处理
  private spawnIfNeeded(): void {
    if (this.child || this.disposed) return;
    this.child = spawn(this.opts.command, this.opts.args ?? [], {
      env: { ...process.env, ...(this.opts.env || {}) },
      stdio: ["pipe", "pipe", "pipe"],
      // 关键：不使用 shell，args 为字面量数组，防止命令注入
    });
    this.child.on("error", (e) => {
      this.spawnErr = e as Error;
      this.failWaiters(`MCP stdio 进程启动失败: ${String((e as Error)?.message ?? e)}`);
    });
    this.child.on("exit", (code, signal) => {
      this.failWaiters(`MCP stdio 进程已退出 code=${code ?? "null"} signal=${signal ?? "null"}`);
    });
    this.child.stdout?.on("data", (chunk: Buffer) => this.onStdout(chunk));
    // stderr 仅调试用，不解析（避免把子进程诊断信息误当 JSON-RPC）
    this.child.stderr?.on("data", () => {
      /* no-op：如需排查可在此 logger.debug */
    });
  }

  private onStdout(chunk: Buffer): void {
    this.outBuffer += chunk.toString("utf8");
    let idx: number;
    while ((idx = this.outBuffer.indexOf("\n")) >= 0) {
      const line = this.outBuffer.slice(0, idx).trim();
      this.outBuffer = this.outBuffer.slice(idx + 1);
      if (!line) continue;
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(line) as JsonRpcMessage;
      } catch {
        // 非 JSON 行（如子进程调试输出）忽略
        continue;
      }
      if (msg.id !== undefined && this.waiters.has(msg.id)) {
        const w = this.waiters.get(msg.id)!;
        this.waiters.delete(msg.id);
        w(msg);
      }
      // 通知类（无 id，如 notifications/message）忽略
    }
  }

  private failWaiters(reason: string): void {
    for (const [id, w] of [...this.waiters.entries()]) {
      this.waiters.delete(id);
      w({ jsonrpc: "2.0", id, error: { message: reason } });
    }
  }

  // ---------------------------------------------------------------- JSON-RPC 核心
  private rpc(method: string, params: unknown): Promise<unknown> {
    const id = this.idGen();
    const body: JsonRpcMessage = { jsonrpc: "2.0", id, method, params };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.waiters.delete(id);
        reject(new Error(`MCP ${method} 超时`));
      }, this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      this.waiters.set(id, (msg) => {
        clearTimeout(timeout);
        if (msg.error) reject(new Error(`MCP ${method} 错误: ${JSON.stringify(msg.error)}`));
        else resolve(msg.result ?? {});
      });
      this.write(body);
    });
  }

  private notify(method: string): void {
    this.write({ jsonrpc: "2.0", method, params: {} });
  }

  private write(body: JsonRpcMessage): void {
    if (!this.child || !this.child.stdin) {
      throw new Error("MCP stdio 进程未启动");
    }
    this.child.stdin.write(JSON.stringify(body) + "\n");
  }
}
