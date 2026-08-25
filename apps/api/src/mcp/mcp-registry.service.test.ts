import { describe, expect, it, vi } from "vitest";

// createMcpClient 按 url（远程型）或 transport::command（本地型）返回预设的假客户端
const { fakeClients } = vi.hoisted(() => ({ fakeClients: new Map<string, any>() }));

vi.mock("./mcp-client", () => ({
  createMcpClient: (opts: any) =>
    fakeClients.get(opts.url) ?? fakeClients.get(`${opts.transport}::${opts.url || opts.command}`),
}));

import { McpRegistryService } from "./mcp-registry.service";

function makePrisma(servers: any[]) {
  return {
    mcpServer: {
      findMany: vi.fn().mockResolvedValue(servers),
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
  } as any;
}

function fakeClient(tools: any[], fail = false) {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    listTools: fail
      ? vi.fn().mockRejectedValue(new Error("connect failed"))
      : vi.fn().mockResolvedValue(tools),
    callTool: vi
      .fn()
      .mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }),
    dispose: vi.fn(),
  };
}

const base = (over: any) => ({
  transport: "http",
  authType: "none",
  enabled: true,
  readOnlyHint: false,
  toolNamePrefix: null,
  ...over,
});

describe("McpRegistryService", () => {
  it("强制前缀：多 Server 暴露同名工具不冲突", async () => {
    fakeClients.clear();
    const servers = [
      base({ id: "s1", name: "Jira", url: "https://jira/mcp" }),
      base({ id: "s2", name: "GitHub", url: "https://gh/mcp" }),
    ];
    fakeClients.set("https://jira/mcp", fakeClient([{ name: "search", description: "s", inputSchema: {} }]));
    fakeClients.set("https://gh/mcp", fakeClient([{ name: "search", description: "g", inputSchema: {} }]));
    const svc = new McpRegistryService(makePrisma(servers));
    const names = (await svc.getMcpToolDefs("ws1")).map((d) => d.name).sort();
    expect(names).toEqual(["github__search", "jira__search"]);
  });

  it("某 Server 连接失败时降级，其余 Server 仍可用", async () => {
    fakeClients.clear();
    const servers = [
      base({ id: "s1", name: "Bad", url: "https://bad/mcp" }),
      base({ id: "s2", name: "Good", url: "https://good/mcp" }),
    ];
    fakeClients.set("https://bad/mcp", fakeClient([], true));
    fakeClients.set("https://good/mcp", fakeClient([{ name: "ping", description: "p", inputSchema: {} }]));
    const svc = new McpRegistryService(makePrisma(servers));
    const defs = await svc.getMcpToolDefs("ws1");
    expect(defs.map((d) => d.name)).toEqual(["good__ping"]);
    const r = await svc.executeMcpTool("ws1", "good__ping", {});
    expect((r?.result as any).ok).toBe(true);
  });

  it("isHighRiskMcpTool 反映 readOnlyHint（false=写=高风险）", async () => {
    fakeClients.clear();
    const servers = [
      base({ id: "s1", name: "Writable", url: "https://w/mcp", readOnlyHint: false }),
      base({ id: "s2", name: "Readonly", url: "https://r/mcp", readOnlyHint: true }),
    ];
    fakeClients.set("https://w/mcp", fakeClient([{ name: "create", description: "", inputSchema: {} }]));
    fakeClients.set("https://r/mcp", fakeClient([{ name: "list", description: "", inputSchema: {} }]));
    const svc = new McpRegistryService(makePrisma(servers));
    expect(await svc.isHighRiskMcpTool("ws1", "writable__create")).toBe(true);
    expect(await svc.isHighRiskMcpTool("ws1", "readonly__list")).toBe(false);
    expect(await svc.isHighRiskMcpTool("ws1", "nonexistent")).toBe(false);
  });

  it("stdio 服务器：MCP_STDIO_ENABLED=true 时正常暴露工具（强制前缀）", async () => {
    const prev = process.env.MCP_STDIO_ENABLED;
    process.env.MCP_STDIO_ENABLED = "true";
    fakeClients.clear();
    const servers = [base({ id: "s1", name: "Local", transport: "stdio", command: "mycli", url: null })];
    fakeClients.set("stdio::mycli", fakeClient([{ name: "run", description: "", inputSchema: {} }]));
    const svc = new McpRegistryService(makePrisma(servers));
    const names = (await svc.getMcpToolDefs("ws1")).map((d) => d.name);
    expect(names).toEqual(["local__run"]);
    if (prev === undefined) delete process.env.MCP_STDIO_ENABLED;
    else process.env.MCP_STDIO_ENABLED = prev;
  });

  it("stdio 服务器：未启用 MCP_STDIO_ENABLED 时降级（不暴露工具，记录 lastError）", async () => {
    const prev = process.env.MCP_STDIO_ENABLED;
    delete process.env.MCP_STDIO_ENABLED;
    fakeClients.clear();
    const servers = [base({ id: "s1", name: "Local", transport: "stdio", command: "mycli", url: null })];
    // 即便存在假客户端，网关也应在 assertStdioEnabled 阶段拦截，不会真正连接
    fakeClients.set("stdio::mycli", fakeClient([{ name: "run", description: "", inputSchema: {} }]));
    const svc = new McpRegistryService(makePrisma(servers));
    const defs = await svc.getMcpToolDefs("ws1");
    expect(defs.length).toBe(0);
    if (prev === undefined) delete process.env.MCP_STDIO_ENABLED;
    else process.env.MCP_STDIO_ENABLED = prev;
  });
});
