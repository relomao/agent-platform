import { describe, expect, it } from "vitest";
import { sanitizePrefix, toToolDef, toToolExecResult } from "./mcp-to-tool.adapter";

describe("sanitizePrefix", () => {
  it("小写化并转义非字母数字", () => {
    expect(sanitizePrefix("My Server!")).toBe("my_server");
  });
  it("去除首尾下划线", () => {
    expect(sanitizePrefix("  Order System  ")).toBe("order_system");
  });
  it("纯非字母数字（如中文）清洗为空串（由 buildIndex 兜底前缀）", () => {
    expect(sanitizePrefix("公司内部工单")).toBe("");
  });
});

describe("toToolDef（强制前缀）", () => {
  it("始终施加前缀，形成 resolvedName = prefix__tool", () => {
    const def = toToolDef({ name: "search", description: "检索", inputSchema: { type: "object" } }, "jira");
    expect(def.name).toBe("jira__search");
    expect(def.description).toBe("检索");
    expect(def.parameters).toEqual({ type: "object" });
  });

  it("前缀含特殊字符时清洗", () => {
    const def = toToolDef({ name: "get", inputSchema: {} }, "My Server!");
    expect(def.name).toBe("my_server__get");
  });

  it("无前缀兜底到工具名清洗（正常情况下 prefix 必填，此处仅作防御）", () => {
    const def = toToolDef({ name: "x", inputSchema: {} }, "");
    expect(def.name.endsWith("__x")).toBe(true);
  });
});

describe("toToolExecResult", () => {
  it("text 内容拼接为 result", () => {
    const r = toToolExecResult({ content: [{ type: "text", text: "hello" }] });
    expect(r.result).toBe("hello");
  });

  it("尝试解析 JSON 文本", () => {
    const r = toToolExecResult({ content: [{ type: "text", text: '{"ok":true}' }] });
    expect(r.result).toEqual({ ok: true });
  });

  it("isError 归一为 result.error", () => {
    const r = toToolExecResult({ content: [{ type: "text", text: "boom" }], isError: true });
    expect((r.result as any).error).toBe("boom");
  });
});
