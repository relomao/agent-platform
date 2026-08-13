import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "../prisma/prisma.module";
import { AgentsModule } from "../agents/agents.module";
import { SettingsModule } from "../settings/settings.module";
import { ProviderConfigModule } from "../provider-config/provider-config.module";
import { JobQueueService } from "./job-queue.service";
import { RunEventService } from "./run-event.service";
import { AgentGraphService } from "./agent-graph.service";
import { WorkerService } from "./worker.service";

/**
 * Worker 专用模块：组装执行所需服务，不含任何 HTTP 控制器。
 * 由 main.worker.ts 以独立 Nest 应用启动，与 API 进程分离。
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AgentsModule,
    SettingsModule,
    ProviderConfigModule,
  ],
  providers: [JobQueueService, RunEventService, AgentGraphService, WorkerService],
})
export class WorkerModule {}
