import { Module } from "@nestjs/common";
import { ChatService } from "./chat.service";
import { ChatController, RunEventsController } from "./chat.controller";
import { ChatHistoryController } from "./chat-history.controller";
import { ProviderConfigModule } from "../provider-config/provider-config.module";
import { SettingsModule } from "../settings/settings.module";
import { GuardsModule } from "../common/guards/guards.module";
import { AgentsModule } from "../agents/agents.module";
import { ApprovalModule } from "../approval/approval.module";
import { JobQueueService } from "../worker/job-queue.service";
import { RunEventService } from "../worker/run-event.service";

@Module({
  imports: [ProviderConfigModule, SettingsModule, GuardsModule, AgentsModule, ApprovalModule],
  controllers: [ChatController, RunEventsController, ChatHistoryController],
  providers: [ChatService, JobQueueService, RunEventService],
  exports: [ChatService],
})
export class ChatModule {}
