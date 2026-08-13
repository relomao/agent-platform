import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { ChatService } from "./chat.service";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";

@Controller("workspaces/:workspaceId/sessions")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class ChatHistoryController {
  constructor(private readonly chat: ChatService) {}

  @Get(":sessionId/messages")
  messages(@Param("workspaceId") workspaceId: string, @Param("sessionId") sessionId: string) {
    return this.chat.getSessionMessages(workspaceId, sessionId);
  }
}
