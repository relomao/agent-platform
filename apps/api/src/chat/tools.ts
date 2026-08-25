import type { AgentStreamEvent } from "@agent-platform/core";
import { HTTP_TOOL_DEFINITIONS, type HttpToolDef } from "./tools.http";
import { retrieve } from "./knowledge";
import { getMcpRegistry } from "../mcp/mcp-runtime";

/** 单个工具的元信息（OpenAI 兼容 function 格式） */
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolExecResult {
  result: unknown;
  /** 若工具本身是检索类（如 search_docs），附带检索文档用于触发 retrieval.result 事件 */
  retrieval?: Array<{ id: string; title: string; content: string; score: number; source: string }>;
}

/** 仅允许数字、运算符、括号、空格与小数点，杜绝任意代码执行 */
function safeCalc(expr: string): number {
  if (!/^[\d\s.+\-*/()]+$/.test(expr)) throw new Error("不支持的表达式，仅支持 + - * / () 与数字");
  // eslint-disable-next-line no-new-func
  const value = new Function(`"use strict"; return (${expr});`)() as unknown;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("计算结果无效");
  return value;
}

/** 从对象按 dot-path 取值；命中数组时取首个元素 */
function resolvePath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc == null) return acc;
    return (acc as Record<string, unknown>)[key];
  }, obj);
}

/**
 * 原生（非 HTTP）工具定义：本地实现，无需外部服务。
 * 真实 HTTP 工具见 tools.http.ts 的 HTTP_TOOL_DEFINITIONS。
 */
export const NATIVE_TOOL_DEFINITIONS: Array<{ type: "function"; function: ToolDef }> = [
  {
    type: "function",
    function: {
      name: "get_current_time",
      description: "获取当前日期与时间（可指定 IANA 时区，默认 Asia/Shanghai）。用于回答“现在几点”“今天日期”等与时间相关的问题。",
      parameters: {
        type: "object",
        properties: { timezone: { type: "string", description: "IANA 时区，如 Asia/Shanghai / UTC" } },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculator",
      description: "计算一个四则运算表达式，支持 + - * / () 与小数。用于回答涉及数值计算的问题。",
      parameters: {
        type: "object",
        properties: { expression: { type: "string", description: "算术表达式，如 (12+8)*3/2" } },
        required: ["expression"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_docs",
      description: "在企业知识库中检索相关文档片段，用于回答需要内部资料支撑的问题（如数据库报错排查）。",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "检索关键词" } },
        required: ["query"],
      },
    },
  },
];

/** 合并原生 + 可配置 HTTP 工具，统一暴露给 LLM 的 tools 数组 */
export const TOOL_DEFINITIONS: Array<{ type: "function"; function: ToolDef }> = [
  ...NATIVE_TOOL_DEFINITIONS,
  ...HTTP_TOOL_DEFINITIONS.map((d) => ({ type: "function" as const, function: d })),
];

/**
 * 发起真实 HTTP 请求执行一个可配置工具。
 * 支持 URL/Body 占位替换、dot-path 结果提取、检索类文档映射（isRetrieval）。
 */
async function executeHttpTool(def: HttpToolDef, args: Record<string, unknown>): Promise<ToolExecResult> {
  const enc = (v: unknown) => encodeURIComponent(String(v ?? ""));
  const url = def.url.replace(/\{(\w+)\}/g, (_, k: string) => enc(args[k]));

  const headers: Record<string, string> = { ...(def.headers || {}) };
  let body: string | undefined;
  if (def.bodyTemplate) {
    body = def.bodyTemplate.replace(/\{(\w+)\}/g, (_, k: string) => String(args[k] ?? ""));
    const hasCt = Object.keys(headers).some((h) => h.toLowerCase() === "content-type");
    if (!hasCt) headers["content-type"] = "application/json";
  }

  const res = await fetch(url, { method: def.method, headers, body });
  const text = await res.text();
  if (!res.ok) {
    return { result: { error: `工具请求失败 HTTP ${res.status}`, body: text.slice(0, 500) } };
  }

  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }

  let result: unknown = parsed;
  if (def.resultPath) {
    const extracted = resolvePath(parsed, def.resultPath);
    if (extracted !== undefined) result = extracted;
  }

  // 检索类工具：将响应数组映射为 retrieval 文档，触发 retrieval.result 事件
  const retrieval =
    def.isRetrieval && Array.isArray(result)
      ? (result as Array<Record<string, unknown>>).map((d, i) => ({
          id: String(d.id ?? `doc-${i}`),
          title: String(d.title ?? d.name ?? `文档 ${i + 1}`),
          content: String(d.content ?? d.text ?? ""),
          score: Number(d.score ?? 0),
          source: String(d.source ?? def.name),
        }))
      : undefined;

  return { result, retrieval };
}

/** 执行一个工具调用；任何异常都被包成 result.error 返回，避免中断整个 run */
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  workspaceId?: string,
): Promise<ToolExecResult> {
  // 1) 可配置 HTTP 工具优先
  const httpDef = HTTP_TOOL_DEFINITIONS.find((d) => d.name === name);
  if (httpDef) {
    try {
      return await executeHttpTool(httpDef, args);
    } catch (e) {
      return { result: { error: String((e as Error)?.message ?? e) } };
    }
  }

  // 2) 原生本地工具
  try {
    switch (name) {
      case "get_current_time": {
        const tz = (args.timezone as string) || "Asia/Shanghai";
        const time = new Intl.DateTimeFormat("zh-CN", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());
        return { result: { timezone: tz, time } };
      }
      case "calculator": {
        const expr = String(args.expression ?? "");
        const value = safeCalc(expr);
        return { result: { expression: expr, value } };
      }
      case "search_docs": {
        const q = String(args.query ?? "");
        // retrieve 现优先走 knowledge 项目外部检索（若已配置 api-key），失败回退本地 demo
        const documents = await retrieve(q, 3);
        return { result: { query: q, count: documents.length, documents }, retrieval: documents };
      }
      default:
        break;
    }
  } catch (e) {
    return { result: { error: String((e as Error)?.message ?? e) } };
  }

  // 3) MCP 工具（按 workspace 隔离解析；找不到则降级为「未知工具」）
  if (workspaceId) {
    const reg = getMcpRegistry();
    if (reg) {
      const r = await reg.executeMcpTool(workspaceId, name, args);
      if (r) return r;
    }
  }

  return { result: { error: `未知工具: ${name}` } };
}

// ===================== #19 工具超时 / 失败精细化 + 自动重试 =====================

/** 工具单次执行默认超时（与 LLM 60s 超时分立）。可在调用处覆盖。 */
export const TOOL_DEFAULT_TIMEOUT_MS = 30_000;
/** 工具失败后自动重试次数（重试仍失败才真正进入 tool.failed） */
export const TOOL_MAX_RETRIES = 1;

export interface ToolExecOutcome {
  /** 成功结果（含可能被工具内部吞掉的错误 result.error） */
  result: unknown;
  retrieval?: ToolExecResult["retrieval"];
  /** 是否真正失败（抛异常 / 超时 / 未知工具），用于决定是否 emit tool.failed */
  failed: boolean;
  /** 失败类别：timeout 或 error */
  kind: "timeout" | "error" | null;
  /** 失败原因（超时场景包含 "timeout" 字串，便于前端识别） */
  reason?: string;
  /** 实际发生的重试次数 */
  retryUsed: number;
}

/** 用 AbortController 实现独立工具超时（不依赖全局计时器） */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`工具执行超时（>${Math.round(ms / 1000)}s）`)), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * 带「独立超时 + 单次自动重试」的工具执行。
 * - 与 LLM 超时（60s）分离，工具默认 30s 超时；
 * - 抛异常 / 超时会自动重试一次，重试仍失败才返回 failed=true；
 * - 工具自身吞掉的错误（result.error）不算执行失败，仅作为结果返回（由调用方决定是否校验）。
 */
export async function executeToolWithTimeout(
  name: string,
  args: Record<string, unknown>,
  opts: { timeoutMs?: number; retries?: number; workspaceId?: string } = {},
): Promise<ToolExecOutcome> {
  const timeoutMs = opts.timeoutMs ?? TOOL_DEFAULT_TIMEOUT_MS;
  const maxRetries = opts.retries ?? TOOL_MAX_RETRIES;
  let lastErr: unknown;
  let retryUsed = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const exec = await withTimeout(executeTool(name, args, opts.workspaceId), timeoutMs, name);
      // 工具显式返回错误（未知工具 / HTTP 失败）视为失败，触发重试
      const embeddedErr = (exec.result as any)?.error;
      if (embeddedErr) {
        lastErr = new Error(String(embeddedErr));
        retryUsed = attempt > 0 ? attempt : retryUsed;
        if (attempt < maxRetries) continue; // 重试
        return { result: exec.result, retrieval: exec.retrieval, failed: true, kind: "error", reason: String(embeddedErr), retryUsed };
      }
      return { result: exec.result, retrieval: exec.retrieval, failed: false, kind: null, retryUsed };
    } catch (e: any) {
      lastErr = e;
      const isTimeout = e?.name === "AbortError" || /超时|timeout/i.test(String(e?.message ?? e));
      if (attempt < maxRetries) {
        retryUsed = attempt + 1;
        continue; // 自动重试一次
      }
      retryUsed = maxRetries;
      return {
        result: { error: String(e?.message ?? e) },
        failed: true,
        kind: isTimeout ? "timeout" : "error",
        reason: isTimeout ? `timeout: ${String(e?.message ?? e)}` : String(e?.message ?? e),
        retryUsed,
      };
    }
  }
  // 理论不可达
  return {
    result: { error: String((lastErr as any)?.message ?? lastErr) },
    failed: true,
    kind: "error",
    reason: String((lastErr as any)?.message ?? lastErr),
    retryUsed,
  };
}

// ===================== #22 结构化输出稳健性：工具参数校验 =====================

/**
 * 基于工具 parameters（OpenAI function 风格 JSON Schema 子集）对入参做轻量结构校验。
 * 仅校验：required 字段存在且非 null、各字段类型匹配（string/number/boolean/object/array）。
 * 不追求完整 JSON Schema 语义，目标是「防止明显结构错误导致下游崩溃」，并在不合格时让模型重试。
 */
export function validateToolArgs(
  parameters: Record<string, unknown> | undefined,
  args: Record<string, unknown>,
): { ok: boolean; error?: string } {
  if (!parameters) return { ok: true };
  const props = (parameters.properties as Record<string, { type?: string }>) || {};
  const required = (parameters.required as string[]) || [];
  for (const key of required) {
    if (!(key in args) || args[key] === null || args[key] === undefined) {
      return { ok: false, error: `缺少必填参数 "${key}"` };
    }
  }
  for (const [key, val] of Object.entries(args)) {
    const expected = props[key]?.type;
    if (!expected) continue; // 未声明类型的字段不强制
    const actual = Array.isArray(val) ? "array" : val === null ? "null" : typeof val;
    const okType =
      expected === "object"
        ? actual === "object"
        : expected === "array"
          ? actual === "array"
          : expected === actual;
    if (!okType) {
      return { ok: false, error: `参数 "${key}" 类型不符：期望 ${expected}，实际 ${actual}` };
    }
  }
  return { ok: true };
}

// ===================== #21 高风险工具识别（用于工具级审批） =====================

/**
 * 判定工具是否「高风险」——需要人工审批后才执行。
 * 当前规则：HTTP 工具中写操作类（非 GET：POST/PUT/DELETE/PATCH）视为高风险；
 * 另含一个静态已知风险工具名集合，便于未来扩展（如 send_email / delete_record）。
 * 读操作（GET / 本地只读工具）不触发审批。
 */
const STATIC_RISKY_TOOLS = new Set<string>([]);

export async function isHighRiskTool(name: string, workspaceId?: string): Promise<boolean> {
  if (STATIC_RISKY_TOOLS.has(name)) return true;
  const def = HTTP_TOOL_DEFINITIONS.find((d) => d.name === name);
  if (def) return def.method !== "GET";
  // MCP 工具：按所属 Server 的 readOnlyHint 判定（readOnlyHint=false 视为写操作 → 高风险）
  if (workspaceId) {
    const reg = getMcpRegistry();
    if (reg) {
      try {
        return await reg.isHighRiskMcpTool(workspaceId, name);
      } catch {
        return false;
      }
    }
  }
  return false;
}

/** 仅用于类型推导出 AgentStreamEvent 的工具相关分支（确保发射字段与协议一致） */
export type ToolEvent = Extract<AgentStreamEvent, { type: "tool.called" | "tool.result" | "retrieval.result" }>;

/**
 * 合并内置工具 + 本工作空间 MCP 工具，并按 agent 的 tools 名列表过滤。
 * 供 worker 构建 agentTools（LLM 可见工具 + 参数校验用定义）。
 * MCP 注册表不可用时降级为仅内置工具，不阻断运行。
 */
export async function resolveAgentTools(
  workspaceId: string,
  toolNames: string[],
): Promise<Array<{ type: "function"; function: ToolDef }>> {
  const all: Array<{ type: "function"; function: ToolDef }> = [...TOOL_DEFINITIONS];
  const reg = getMcpRegistry();
  if (reg && workspaceId) {
    try {
      const mcpDefs = await reg.getMcpToolDefs(workspaceId);
      for (const d of mcpDefs) all.push({ type: "function", function: d });
    } catch {
      /* 降级：仅内置工具 */
    }
  }
  return all.filter((d) => toolNames.includes(d.function.name));
}
