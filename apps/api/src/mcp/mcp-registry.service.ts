import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ApiException } from "@agent-platform/core";
import { decryptSecret, encryptSecret } from "@agent-platform/core";
import { PrismaService } from "../prisma/prisma.service";
import { TOOL_DEFINITIONS, type ToolDef, type ToolExecResult } from "../chat/tools";
import { createMcpClient } from "./mcp-client";
import { sanitizePrefix, toToolDef, toToolExecResult } from "./mcp-to-tool.adapter";
import { setMcpRegistry } from "./mcp-runtime";
import type { McpClient, McpIndexEntry, McpTool } from "./mcp.types";

/** 索引缓存有效期：避免每次 run 都重做 MCP 握手 + listTools */
const INDEX_TTL_MS = 60_000;
/** 单次 listTools / callTool 的客户端超时 */
const CLIENT_TIMEOUT_MS = 10_000;

/** 原生 + HTTP 工具名集合：MCP 工具名不得与之冲突（强制前缀后基本不会，仍做防御） */
const RESERVED_TOOL_NAMES = new Set(TOOL_DEFINITIONS.map((d) => d.function.name));

export interface McpServerInput {
  name: string;
  transport?: "http" | "sse" | "stdio";
  /** 远程型(http/sse)必填；stdio 可为空 */
  url?: string;
  /** 本地型(stdio)必填：可执行命令 */
  command?: string;
  /** 本地型(stdio)参数 */
  args?: string[];
  authType?: "none" | "bearer" | "header";
  /** 明文密钥（仅入站，服务端加密存储） */
  secret?: string;
  /** 远程型静态请求头，以对象传入，服务端加密存储 */
  headers?: Record<string, string>;
  /** 本地型(stdio)环境变量，以对象传入，服务端加密存储 */
  env?: Record<string, string>;
  enabled?: boolean;
  readOnlyHint?: boolean;
  toolNamePrefix?: string;
}

export interface McpServerView {
  id: string;
  name: string;
  transport: string;
  url: string | null;
  command: string | null;
  args: string[] | null;
  authType: string;
  enabled: boolean;
  readOnlyHint: boolean;
  toolNamePrefix: string | null;
  hasSecret: boolean;
  hasHeaders: boolean;
  hasEnv: boolean;
  lastSyncAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class McpRegistryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(McpRegistryService.name);
  /** workspaceId → 已构建的工具索引（带 TTL） */
  private caches = new Map<string, { index: Map<string, McpIndexEntry>; at: number }>();
  /** 进行中的索引构建，去重并发 */
  private inflight = new Map<string, Promise<Map<string, McpIndexEntry>>>();
  /** serverId → 已初始化的 MCP 客户端（含 SSE 长连接） */
  private clients = new Map<string, McpClient>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // 注入单例 holder，供 tools.ts 的非 DI 纯函数（executeTool / isHighRiskTool）访问
    setMcpRegistry(this);
  }

  /** 进程关闭时释放全部客户端（含 stdio 子进程），避免僵尸进程 */
  onModuleDestroy() {
    for (const id of [...this.clients.keys()]) this.disposeClient(id);
  }

  // ---------------------------------------------------------------- CRUD

  async listServers(workspaceId: string): Promise<McpServerView[]> {
    const rows = await this.prisma.mcpServer.findMany({
      where: { workspaceId },
      orderBy: { name: "asc" },
    });
    return rows.map((r) => this.toView(r));
  }

  async createServer(workspaceId: string, dto: McpServerInput): Promise<McpServerView> {
    const transport = dto.transport ?? "http";
    if (transport === "stdio") {
      // 本地型：需显式启用 + 命令必填；不做 URL 校验
      this.assertStdioEnabled();
      if (!dto.command || !dto.command.trim()) {
        throw new ApiException("VALIDATION_ERROR", "stdio 型 MCP Server 必须提供 command", 400);
      }
    } else {
      // 远程型：URL 必填且须为 https / 本地 http
      if (!dto.url) throw new ApiException("VALIDATION_ERROR", "远程型 MCP Server 必须提供 url", 400);
      this.assertSafeUrl(dto.url);
    }

    const clash = await this.prisma.mcpServer.findUnique({
      where: { workspaceId_name: { workspaceId, name: dto.name } },
    });
    if (clash) throw new ApiException("VALIDATION_ERROR", `MCP Server「${dto.name}」已存在`, 400);

    const data: any = {
      workspaceId,
      name: dto.name,
      transport,
      url: dto.url || null,
      command: dto.command?.trim() || null,
      args: dto.args && dto.args.length ? dto.args : [],
      authType: dto.authType ?? "none",
      enabled: dto.enabled ?? true,
      readOnlyHint: dto.readOnlyHint ?? false,
      toolNamePrefix: dto.toolNamePrefix || null,
    };
    if (dto.secret) data.secretsEnc = encryptSecret(dto.secret.trim(), this.encKey());
    if (dto.headers) data.headersEnc = encryptSecret(JSON.stringify(dto.headers), this.encKey());
    if (dto.env) data.envEnc = encryptSecret(JSON.stringify(dto.env), this.encKey());

    const created = await this.prisma.mcpServer.create({ data });
    this.caches.delete(workspaceId);
    return this.toView(created);
  }

  async updateServer(workspaceId: string, id: string, dto: Partial<McpServerInput>): Promise<McpServerView> {
    await this.assertOwned(workspaceId, id);
    const existing = await this.prisma.mcpServer.findUnique({ where: { id } });
    const nextTransport = dto.transport ?? existing?.transport;

    // 传输切换时的约束校验
    if (nextTransport === "stdio") {
      this.assertStdioEnabled();
      // 若既没传 command，DB 里也没有，则拒绝
      const cmd = dto.command?.trim() ?? existing?.command;
      if (!cmd) throw new ApiException("VALIDATION_ERROR", "stdio 型 MCP Server 必须提供 command", 400);
    } else {
      const nextUrl = dto.url ?? existing?.url;
      if (!nextUrl) throw new ApiException("VALIDATION_ERROR", "远程型 MCP Server 必须提供 url", 400);
      if (dto.url) this.assertSafeUrl(dto.url);
    }

    const data: any = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.transport !== undefined) data.transport = dto.transport;
    if (dto.url !== undefined) data.url = dto.url || null;
    if (dto.command !== undefined) data.command = dto.command.trim() || null;
    if (dto.args !== undefined) data.args = dto.args && dto.args.length ? dto.args : [];
    if (dto.authType !== undefined) data.authType = dto.authType;
    if (dto.enabled !== undefined) data.enabled = dto.enabled;
    if (dto.readOnlyHint !== undefined) data.readOnlyHint = dto.readOnlyHint;
    if (dto.toolNamePrefix !== undefined) data.toolNamePrefix = dto.toolNamePrefix || null;
    // 密钥/请求头/环境变量 仅在本次提供非空时才更新（留空保留原值）
    if (dto.secret && dto.secret.trim()) data.secretsEnc = encryptSecret(dto.secret.trim(), this.encKey());
    if (dto.headers) data.headersEnc = encryptSecret(JSON.stringify(dto.headers), this.encKey());
    if (dto.env) data.envEnc = encryptSecret(JSON.stringify(dto.env), this.encKey());

    // 改名冲突检查
    if (dto.name && dto.name !== existing?.name) {
      const clash = await this.prisma.mcpServer.findUnique({
        where: { workspaceId_name: { workspaceId, name: dto.name } },
      });
      if (clash) throw new ApiException("VALIDATION_ERROR", `MCP Server「${dto.name}」已存在`, 400);
    }

    const updated = await this.prisma.mcpServer.update({ where: { id }, data });
    this.disposeClient(id);
    this.caches.delete(workspaceId);
    return this.toView(updated);
  }

  async removeServer(workspaceId: string, id: string): Promise<{ deleted: true }> {
    await this.assertOwned(workspaceId, id);
    await this.prisma.mcpServer.delete({ where: { id } });
    this.disposeClient(id);
    this.caches.delete(workspaceId);
    return { deleted: true };
  }

  /** 手动触发：重建该 Server 的客户端连接与工具列举，刷新 lastSyncAt/lastError */
  async syncServer(workspaceId: string, id: string): Promise<McpServerView> {
    await this.assertOwned(workspaceId, id);
    this.disposeClient(id);
    this.caches.delete(workspaceId);
    await this.buildIndex(workspaceId);
    const row = await this.prisma.mcpServer.findUnique({ where: { id } });
    if (!row) throw new ApiException("NOT_FOUND", "MCP Server 不存在", 404);
    return this.toView(row);
  }

  // ---------------------------------------------------------------- 运行时解析

  /** 供 getToolRegistry / worker 构建 agentTools：返回本 workspace 全部启用的 MCP 工具定义 */
  async getMcpToolDefs(workspaceId: string): Promise<ToolDef[]> {
    const index = await this.getIndex(workspaceId);
    return [...index.values()].map((e) => e.toolDef);
  }

  /** 执行一个 MCP 工具；找不到则返回 null（交由 executeTool 兜底为「未知工具」） */
  async executeMcpTool(
    workspaceId: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<ToolExecResult | null> {
    const index = await this.getIndex(workspaceId);
    const entry = index.get(name);
    if (!entry) return null;
    try {
      const r = await entry.client.callTool(entry.tool.name, args);
      return toToolExecResult(r);
    } catch (e: any) {
      // 与 executeTool 现有契约一致：异常归一为 result.error，不抛出中断 run
      return { result: { error: String(e?.message ?? e) } };
    }
  }

  /** 判断某 MCP 工具是否高风险（写型 Server）。非 MCP 工具返回 false */
  async isHighRiskMcpTool(workspaceId: string, name: string): Promise<boolean> {
    const index = await this.getIndex(workspaceId);
    const entry = index.get(name);
    if (!entry) return false;
    return !entry.readOnly;
  }

  // ---------------------------------------------------------------- 索引构建

  private async getIndex(workspaceId: string): Promise<Map<string, McpIndexEntry>> {
    const cached = this.caches.get(workspaceId);
    if (cached && Date.now() - cached.at < INDEX_TTL_MS) return cached.index;

    const inFlight = this.inflight.get(workspaceId);
    if (inFlight) return inFlight;

    const p = this.buildIndex(workspaceId)
      .then((index) => {
        this.caches.set(workspaceId, { index, at: Date.now() });
        this.inflight.delete(workspaceId);
        return index;
      })
      .catch((e) => {
        this.inflight.delete(workspaceId);
        this.logger.error(`构建 MCP 索引失败 workspace=${workspaceId}: ${String(e?.message ?? e)}`);
        return new Map<string, McpIndexEntry>();
      });

    this.inflight.set(workspaceId, p);
    return p;
  }

  private async buildIndex(workspaceId: string): Promise<Map<string, McpIndexEntry>> {
    const servers = await this.prisma.mcpServer.findMany({
      where: { workspaceId, enabled: true },
    });
    const index = new Map<string, McpIndexEntry>();

    for (const s of servers) {
      const prefix = sanitizePrefix(s.toolNamePrefix || s.name) || `srv_${s.id.slice(0, 8)}`;
      let client = this.clients.get(s.id);
      if (!client) {
        if (s.transport === "stdio") {
          // 本地型：需显式启用；解密 envEnc 注入子进程
          this.assertStdioEnabled();
          if (!s.command) throw new Error("stdio Server 缺少 command");
          const env = s.envEnc ? this.decryptJson(s.envEnc) : undefined;
          client = createMcpClient({
            transport: "stdio",
            command: s.command,
            args: s.args ?? [],
            env,
            timeoutMs: CLIENT_TIMEOUT_MS,
          });
        } else {
          client = createMcpClient({
            transport: (s.transport as "http" | "sse") || "http",
            url: s.url ?? "",
            headers: this.resolveHeaders(s),
            timeoutMs: CLIENT_TIMEOUT_MS,
          });
        }
        this.clients.set(s.id, client);
      }

      try {
        await client.initialize();
        const tools: McpTool[] = await client.listTools();
        let conflict = false;
        for (const t of tools) {
          const resolvedName = `${prefix}__${t.name}`;
          if (index.has(resolvedName) || RESERVED_TOOL_NAMES.has(resolvedName)) {
            await this.prisma.mcpServer
              .update({ where: { id: s.id }, data: { lastError: `工具名冲突: ${resolvedName}` } })
              .catch(() => {});
            conflict = true;
            break;
          }
          index.set(resolvedName, {
            resolvedName,
            prefix,
            serverId: s.id,
            serverName: s.name,
            readOnly: !!s.readOnlyHint,
            toolDef: toToolDef(t, prefix),
            tool: t,
            client,
          });
        }
        if (conflict) {
          // 降级：移除该 Server 已加入的条目
          for (const [k, v] of [...index.entries()]) if (v.serverId === s.id) index.delete(k);
          this.disposeClient(s.id);
          continue;
        }
        await this.prisma.mcpServer
          .update({ where: { id: s.id }, data: { lastSyncAt: new Date(), lastError: null } })
          .catch(() => {});
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        await this.prisma.mcpServer
          .update({ where: { id: s.id }, data: { lastError: msg } })
          .catch(() => {});
        this.logger.warn(`MCP Server「${s.name}」列举失败，已降级: ${msg}`);
        this.disposeClient(s.id);
      }
    }

    // 释放已不再启用（或已被删除）的 Server 客户端（含 stdio 子进程），避免僵尸进程
    const enabledIds = new Set(servers.map((s) => s.id));
    for (const cid of [...this.clients.keys()]) {
      if (!enabledIds.has(cid)) this.disposeClient(cid);
    }

    return index;
  }

  // ---------------------------------------------------------------- 工具方法

  private resolveHeaders(s: {
    authType: string;
    secretsEnc: string | null;
    headersEnc: string | null;
  }): Record<string, string> {
    const headers: Record<string, string> = {};
    if (s.authType === "bearer" && s.secretsEnc) {
      try {
        headers["Authorization"] = `Bearer ${decryptSecret(s.secretsEnc, this.encKey())}`;
      } catch {
        /* 解密失败：留空，执行时会因缺鉴权报错并降级 */
      }
    } else if (s.authType === "header" && s.headersEnc) {
      try {
        const obj = JSON.parse(decryptSecret(s.headersEnc, this.encKey()));
        if (obj && typeof obj === "object") Object.assign(headers, obj);
      } catch {
        /* ignore */
      }
    }
    return headers;
  }

  private assertSafeUrl(url: string): void {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new ApiException("VALIDATION_ERROR", "MCP Server URL 格式非法", 400);
    }
    const host = u.hostname;
    const safe =
      u.protocol === "https:" ||
      (u.protocol === "http:" && (host === "localhost" || host === "127.0.0.1" || host === "::1"));
    if (!safe) throw new ApiException("VALIDATION_ERROR", "MCP Server URL 必须为 https 或本地 http", 400);
    // Phase 2：出网白名单（SSRF / 数据外泄防护）——若运维配置了白名单，URL host 必须命中
    this.assertEgressAllowed(u);
  }

  /**
   * Phase 2 出网白名单（SSRF / 数据外泄防护）。
   * 环境变量 `MCP_EGRESS_ALLOWLIST` 为空 → 不额外限制（沿用 https/localhost 约束）。
   * 非空时按「显式拒绝一切未列明 host」策略：注册 URL 的 host 必须精确等于某条目，
   * 或为其子域（条目支持 `*.example.com` 通配后缀）。命中 localhost 也需显式列入白名单。
   * 该检查在 create/update/sync 时执行，远程客户端仅会与注册 URL 通信，故注册即唯一出网点。
   */
  private assertEgressAllowed(url: URL): void {
    const raw = process.env.MCP_EGRESS_ALLOWLIST;
    if (!raw) return;
    const allow = raw
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allow.length === 0) return;
    const host = url.hostname.toLowerCase();
    const ok = allow.some((entry) => {
      if (entry.startsWith("*.")) {
        const base = entry.slice(2); // 去掉 "*."
        return host === base || host.endsWith(`.${base}`);
      }
      return host === entry;
    });
    if (!ok) {
      throw new ApiException(
        "FORBIDDEN",
        `MCP Server 出网地址 ${host} 不在白名单内（MCP_EGRESS_ALLOWLIST）`,
        403,
      );
    }
  }

  /**
   * stdio 本地进程等价于在宿主上执行任意命令（RCE 级别风险）。
   * 默认关闭，必须由运维显式设置环境变量 MCP_STDIO_ENABLED=true 才允许创建/连接，
   * 且建议仅对受信任的 workspace / 管理员角色开放。这是 day-1 安全兜底。
   */
  private stdioEnabled(): boolean {
    return process.env.MCP_STDIO_ENABLED === "true";
  }

  private assertStdioEnabled(): void {
    if (!this.stdioEnabled()) {
      throw new ApiException(
        "FORBIDDEN",
        "stdio 型 MCP Server 未启用（需设置环境变量 MCP_STDIO_ENABLED=true）",
        403,
      );
    }
  }

  /** 解密 envEnc（JSON 字符串）为对象；解密失败返回 undefined */
  private decryptJson(enc: string): Record<string, string> | undefined {
    try {
      const obj = JSON.parse(decryptSecret(enc, this.encKey()));
      return obj && typeof obj === "object" ? (obj as Record<string, string>) : undefined;
    } catch {
      return undefined;
    }
  }

  private encKey(): string {
    const k = process.env.ENCRYPTION_KEY;
    if (!k) throw new ApiException("INTERNAL", "缺少 ENCRYPTION_KEY 环境变量", 500);
    return k;
  }

  private async assertOwned(workspaceId: string, id: string): Promise<void> {
    const row = await this.prisma.mcpServer.findUnique({ where: { id }, select: { workspaceId: true } });
    if (!row || row.workspaceId !== workspaceId) throw new ApiException("NOT_FOUND", "MCP Server 不存在", 404);
  }

  private disposeClient(serverId: string): void {
    const c = this.clients.get(serverId);
    if (c) {
      try {
        c.dispose();
      } catch {
        /* ignore */
      }
      this.clients.delete(serverId);
    }
  }

  private toView(s: any): McpServerView {
    return {
      id: s.id,
      name: s.name,
      transport: s.transport,
      url: s.url,
      command: s.command,
      args: s.args,
      authType: s.authType,
      enabled: s.enabled,
      readOnlyHint: s.readOnlyHint,
      toolNamePrefix: s.toolNamePrefix,
      hasSecret: !!s.secretsEnc,
      hasHeaders: !!s.headersEnc,
      hasEnv: !!s.envEnc,
      lastSyncAt: s.lastSyncAt,
      lastError: s.lastError,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }
}
