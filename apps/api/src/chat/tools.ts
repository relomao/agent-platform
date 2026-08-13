import type { AgentStreamEvent } from "@agent-platform/core";
import { HTTP_TOOL_DEFINITIONS, type HttpToolDef } from "./tools.http";
import { retrieve } from "./knowledge";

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
export async function executeTool(name: string, args: Record<string, unknown>): Promise<ToolExecResult> {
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
        const documents = retrieve(q, 3);
        return { result: { query: q, count: documents.length, documents }, retrieval: documents };
      }
      default:
        return { result: { error: `未知工具: ${name}` } };
    }
  } catch (e) {
    return { result: { error: String((e as Error)?.message ?? e) } };
  }
}

/** 仅用于类型推导出 AgentStreamEvent 的工具相关分支（确保发射字段与协议一致） */
export type ToolEvent = Extract<AgentStreamEvent, { type: "tool.called" | "tool.result" | "retrieval.result" }>;
