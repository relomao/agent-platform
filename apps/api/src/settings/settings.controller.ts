import { Body, Controller, Get, Param, Post, Put, UseGuards } from "@nestjs/common";
import { SettingsService } from "./settings.service";
import { SaveBillingDto, SaveApprovalDto, SaveNotifyDto } from "./settings.dto";
import { NotifierService } from "./notifier.service";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";

@Controller("workspaces/:workspaceId/settings")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class SettingsController {
  constructor(
    private readonly svc: SettingsService,
    private readonly notifier: NotifierService,
  ) {}

  @Get("billing")
  billing(@Param("workspaceId") workspaceId: string) {
    return this.svc.getBilling(workspaceId);
  }

  @Put("billing")
  saveBilling(@Param("workspaceId") workspaceId: string, @Body() dto: SaveBillingDto) {
    return this.svc.saveBilling(workspaceId, dto);
  }

  @Get("approval")
  approval(@Param("workspaceId") workspaceId: string) {
    return this.svc.getApproval(workspaceId);
  }

  @Put("approval")
  saveApproval(@Param("workspaceId") workspaceId: string, @Body() dto: SaveApprovalDto) {
    return this.svc.saveApproval(workspaceId, dto);
  }

  @Get("notify")
  notify(@Param("workspaceId") workspaceId: string) {
    return this.svc.getNotify(workspaceId);
  }

  @Put("notify")
  saveNotify(@Param("workspaceId") workspaceId: string, @Body() dto: SaveNotifyDto) {
    return this.svc.saveNotify(workspaceId, dto);
  }

  @Post("notify/test")
  testNotify(@Param("workspaceId") workspaceId: string) {
    return this.notifier.testEmail(workspaceId);
  }
}
