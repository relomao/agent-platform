import { Body, Controller, Get, Param, Post, Query, Sse, UseGuards, MessageEvent } from "@nestjs/common";
import { Observable } from "rxjs";
import { ChatService } from "./chat.service";
import { CreateRunDto, DecideToolApprovalDto } from "./chat.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";
import { CurrentUser, AuthUser } from "../common/decorators/current-user.decorator";

@Controller("workspaces/:workspaceId/runs")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Post()
  create(@Param("workspaceId") workspaceId: string, @CurrentUser() user: AuthUser, @Body() dto: CreateRunDto) {
    return this.chat.createRun(workspaceId, user.userId, dto);
  }

  @Post(":id/approve")
  approve(@Param("id") runId: string) {
    return this.chat.decideApproval(runId, "RUNNING");
  }

  @Post(":id/reject")
  reject(@Param("id") runId: string) {
    return this.chat.decideApproval(runId, "CANCELLED");
  }

  @Get(":id/tool-approvals")
  listToolApprovals(@Param("workspaceId") workspaceId: string, @Param("id") runId: string) {
    return this.chat.listToolApprovals(runId, workspaceId);
  }

  @Post(":id/tool-approvals/:approvalId/decide")
  decideToolApproval(
    @Param("workspaceId") workspaceId: string,
    @Param("id") runId: string,
    @Param("approvalId") approvalId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: DecideToolApprovalDto,
  ) {
    return this.chat.decideToolApproval(approvalId, dto.decision, workspaceId, user.userId);
  }

  @Get()
  listRuns(
    @Param("workspaceId") workspaceId: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("status") status?: string,
  ) {
    return this.chat.listRuns(
      workspaceId,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 20,
      status,
    );
  }

  @Get("stats")
  getStats(
    @Param("workspaceId") workspaceId: string,
    @Query("windowDays") windowDays?: string,
  ) {
    return this.chat.getRunStats(workspaceId, windowDays ? parseInt(windowDays, 10) : 14);
  }

  @Get(":id")
  getRun(@Param("workspaceId") workspaceId: string, @Param("id") runId: string) {
    return this.chat.getRunDetail(workspaceId, runId);
  }
}

@Controller("runs")
@UseGuards(JwtAuthGuard)
export class RunEventsController {
  constructor(private readonly chat: ChatService) {}

  @Sse(":id/events")
  events(@Param("id") runId: string): Observable<MessageEvent> {
    return this.chat.streamRun(runId);
  }
}
