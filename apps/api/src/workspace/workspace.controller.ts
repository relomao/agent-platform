import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { WorkspaceService } from "./workspace.service";
import { CreateWorkspaceDto } from "./workspace.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";
import { CurrentUser, AuthUser } from "../common/decorators/current-user.decorator";

@Controller("workspaces")
@UseGuards(JwtAuthGuard)
export class WorkspaceController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.workspace.listForUser(user.userId);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWorkspaceDto) {
    return this.workspace.create(user.userId, dto.name);
  }

  @Get(":workspaceId")
  @UseGuards(WorkspaceAccessGuard)
  get(@Param("workspaceId") workspaceId: string) {
    return this.workspace.getById(workspaceId);
  }
}
