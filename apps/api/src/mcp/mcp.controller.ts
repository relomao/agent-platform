import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";
import { McpRegistryService } from "./mcp-registry.service";
import { CreateMcpServerDto, UpdateMcpServerDto } from "./mcp.dto";

@Controller("workspaces/:workspaceId/mcp/servers")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class McpController {
  constructor(private readonly registry: McpRegistryService) {}

  /** 列出本工作空间全部 MCP Server（不含密钥明文） */
  @Get()
  list(@Param("workspaceId") workspaceId: string) {
    return this.registry.listServers(workspaceId);
  }

  @Post()
  create(@Param("workspaceId") workspaceId: string, @Body() dto: CreateMcpServerDto) {
    return this.registry.createServer(workspaceId, dto);
  }

  @Put(":id")
  update(
    @Param("workspaceId") workspaceId: string,
    @Param("id") id: string,
    @Body() dto: UpdateMcpServerDto,
  ) {
    return this.registry.updateServer(workspaceId, id, dto);
  }

  @Delete(":id")
  remove(@Param("workspaceId") workspaceId: string, @Param("id") id: string) {
    return this.registry.removeServer(workspaceId, id);
  }

  /** 手动触发 tools/list 同步，刷新 lastSyncAt / lastError */
  @Post(":id/sync")
  sync(@Param("workspaceId") workspaceId: string, @Param("id") id: string) {
    return this.registry.syncServer(workspaceId, id);
  }
}
