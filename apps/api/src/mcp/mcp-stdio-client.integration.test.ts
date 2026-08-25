import { describe, expect, it } from "vitest";
import { StdioMcpClient } from "./mcp-stdio-client";

/**
 * 一个最小 MCP stdio 服务端（用 node -e 启动的脚本）。
 * 从 stdin 逐行读 NDJSON，对带 id 的请求回 JSON-RPC 响应：
 * - initialize → 返回协议版本
 * - tools/list → 返回一个 echo 工具
 * - tools/call(echo) → 回显参数文本
 * 通知类（无 id）直接忽略。
 */
const SERVER_SRC = `
let buf = "";
process.stdin.on("data", (c) => {
  buf += c.toString();
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined) continue; // 通知类忽略
    if (m.method === "initialize") {
      send(m.id, { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "echo", version: "1.0" } });
    } else if (m.method === "tools/list") {
      send(m.id, { tools: [{ name: "echo", description: "echo text", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } }] });
    } else if (m.method === "tools/call") {
      const args = (m.params && m.params.arguments) || {};
      send(m.id, { content: [{ type: "text", text: "echo:" + (args.text || "") }] });
    } else {
      send(m.id, { error: { code: -32601, message: "method not found: " + m.method } });
    }
  }
});
function send(id, result){ process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n"); }
`;

describe("StdioMcpClient (integration)", () => {
  it("通过真实子进程跑通 initialize / listTools / callTool", async () => {
    const client = new StdioMcpClient({ command: "node", args: ["-e", SERVER_SRC], timeoutMs: 8000 });
    try {
      await client.initialize();
      const tools = await client.listTools();
      expect(tools.length).toBe(1);
      expect(tools[0].name).toBe("echo");
      const res = await client.callTool("echo", { text: "hi" });
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toBe("echo:hi");
    } finally {
      client.dispose();
    }
  }, 20000);

  it("子进程异常退出时 callTool 被拒绝（不挂死）", async () => {
    // 命令存在但立即退出（无有效 MCP 握手）
    const client = new StdioMcpClient({ command: "node", args: ["-e", "process.exit(1)"], timeoutMs: 4000 });
    await expect(client.initialize()).rejects.toBeDefined();
    client.dispose();
  }, 15000);
});
