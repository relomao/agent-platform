import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from "@nestjs/common";
import { AgentsService } from "./agents.service";
import { SaveAgentDto } from "./agents.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";

@Controller("workspaces/:workspaceId/agents")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class AgentsController {
  constructor(private readonly svc: AgentsService) {}

  /** 列出工作空间全部专家（含未启用），按 order 升序 */
  @Get()
  list(@Param("workspaceId") workspaceId: string) {
    return this.svc.list(workspaceId);
  }

  /** 可用工具注册表（内置工具 + 本工作空间 MCP 工具），供编排页勾选绑定 */
  @Get("tool-registry")
  toolRegistry(@Param("workspaceId") workspaceId: string) {
    return this.svc.getToolRegistry(workspaceId);
  }

  /** 单个专家详情（前端编辑页加载用） */
  @Get(":id")
  findOne(@Param("workspaceId") workspaceId: string, @Param("id") id: string) {
    return this.svc.findOne(workspaceId, id);
  }

  @Post()
  create(@Param("workspaceId") workspaceId: string, @Body() dto: SaveAgentDto) {
    return this.svc.create(workspaceId, dto);
  }

  @Put(":id")
  update(@Param("workspaceId") workspaceId: string, @Param("id") id: string, @Body() dto: SaveAgentDto) {
    return this.svc.update(workspaceId, id, dto);
  }

  @Delete(":id")
  remove(@Param("workspaceId") workspaceId: string, @Param("id") id: string) {
    return this.svc.remove(workspaceId, id);
  }
}
