import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "../prisma/prisma.module";
import { AgentsModule } from "../agents/agents.module";
import { SettingsModule } from "../settings/settings.module";
import { ProviderConfigModule } from "../provider-config/provider-config.module";
import { McpModule } from "../mcp/mcp.module";
import { ApprovalModule } from "../approval/approval.module";
import { JobQueueService } from "./job-queue.service";
import { RunEventService } from "./run-event.service";
import { AgentGraphService } from "./agent-graph.service";
import { WorkerService } from "./worker.service";

/**
 * Worker 专用模块：组装执行所需服务，不含任何 HTTP 控制器。
 * 由 main.worker.ts 以独立 Nest 应用启动，与 API 进程分离。
 *
 * 关键：必须引入 McpModule，否则本进程的 McpRegistryService 单例不会被注入，
 * getMcpRegistry() 在 worker 中为 null → run 时 MCP 工具无法解析/执行（Phase 0 隐藏缺陷修复）。
 * ApprovalModule 提供工具级阻塞审批的存储/决策服务（Phase 2）。
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AgentsModule,
    SettingsModule,
    ProviderConfigModule,
    McpModule,
    ApprovalModule,
  ],
  providers: [JobQueueService, RunEventService, AgentGraphService, WorkerService],
})
export class WorkerModule {}
