import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { createMcpClient } from "./mcp-client";

/** 共享的 JSON-RPC 处理逻辑：initialize / tools/list / tools/call */
function handle(msg: any): any {
  if (msg.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "demo", version: "1" } },
    };
  }
  if (msg.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        tools: [
          {
            name: "echo",
            description: "回显工具",
            inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
          },
        ],
      },
    };
  }
  if (msg.method === "tools/call") {
    const text = msg.params?.arguments?.text ?? "";
    return {
      jsonrpc: "2.0",
      id: msg.id,
      result: { content: [{ type: "text", text: `echo:${text}` }] },
    };
  }
  return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } };
}

/** 启动一个最小 MCP server，mode=http 走 Streamable HTTP，mode=sse 走旧式 SSE */
function startServer(mode: "http" | "sse"): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    let sseRes: http.ServerResponse | null = null;
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || "/", "http://localhost");
      if (mode === "http") {
        if (req.method === "POST") {
          let body = "";
          req.on("data", (c) => (body += c));
          req.on("end", () => {
            const msg = JSON.parse(body || "{}");
            res.setHeader("Content-Type", "application/json");
            if (msg.method === "initialize") res.setHeader("Mcp-Session-Id", "sess-1");
            res.end(JSON.stringify(handle(msg)));
          });
        } else {
          res.statusCode = 405;
          res.end();
        }
        return;
      }
      // sse
      if (req.method === "GET" && u.pathname === "/sse") {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.flushHeaders?.();
        res.write("event: endpoint\ndata: /messages?session=1\n\n");
        sseRes = res;
      } else if (req.method === "POST" && u.pathname === "/messages") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const msg = JSON.parse(body || "{}");
          res.statusCode = 202;
          res.end();
          if (sseRes) sseRes.write(`event: message\ndata: ${JSON.stringify(handle(msg))}\n\n`);
        });
      } else {
        res.statusCode = 405;
        res.end();
      }
    });
    server.listen(0, () => {
      const port = (server.address() as any).port;
      resolve({ port, close: () => server.close() });
    });
  });
}

describe("McpClient 端到端（真实本地 MCP server）", () => {
  const servers: Array<{ close: () => void }> = [];
  afterEach(() => {
    while (servers.length) servers.pop()?.close();
  });

  for (const mode of ["http", "sse"] as const) {
    it(`[${mode}] initialize → listTools → callTool 全链路`, async () => {
      const srv = await startServer(mode);
      servers.push(srv);
      const url = mode === "http" ? `http://localhost:${srv.port}/mcp` : `http://localhost:${srv.port}/sse`;
      const client = createMcpClient({ transport: mode, url, timeoutMs: 5000 });

      await client.initialize();
      const tools = await client.listTools();
      expect(tools.map((t) => t.name)).toContain("echo");
      expect(tools[0].inputSchema).toBeTypeOf("object");

      const r = await client.callTool("echo", { text: "hi" });
      expect(r.isError).not.toBe(true);
      expect(r.content[0].text).toBe("echo:hi");

      client.dispose();
    });
  }
});
