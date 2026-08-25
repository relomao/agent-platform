import type { McpCallResult, McpTool } from "./mcp.types";
import type { ToolDef, ToolExecResult } from "../chat/tools";

/** 把任意 server 名/自定义前缀清洗为安全前缀（小写、非字母数字转下划线、去首尾下划线） */
export function sanitizePrefix(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * MCP Tool → 现有 ToolDef。
 * 强制前缀：resolvedName = `${prefix}__${tool.name}`，杜绝跨 Server 同名工具被 LLM 误选。
 * prefix 内部再做一次清洗（防御：即便调用方传入未清洗的前缀也安全）。
 */
export function toToolDef(tool: McpTool, prefix: string): ToolDef {
  const safePrefix = sanitizePrefix(prefix || tool.name).replace(/^_+|_+$/g, "") || "mcp";
  return {
    name: `${safePrefix}__${tool.name}`,
    description: tool.description ?? tool.name,
    parameters: tool.inputSchema as Record<string, unknown>,
  };
}

/**
 * MCP 调用结果 → 现有 ToolExecResult。
 * - text 内容拼接为 result；
 * - isError=true 归一为 result.error（与 executeTool 现有契约一致，调用方按错误结果处理而非抛异常）。
 */
export function toToolExecResult(r: McpCallResult): ToolExecResult {
  const texts = (r.content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "");
  const joined = texts.join("\n").trim();
  if (r.isError) {
    return { result: { error: joined || "MCP 工具返回错误" } };
  }
  let parsed: unknown = joined;
  try {
    if (joined) parsed = JSON.parse(joined);
  } catch {
    /* 保留原文 */
  }
  return { result: parsed };
}
