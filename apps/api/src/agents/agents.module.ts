import { Module } from "@nestjs/common";
import { AgentsService } from "./agents.service";
import { AgentsController } from "./agents.controller";
import { GuardsModule } from "../common/guards/guards.module";
import { McpModule } from "../mcp/mcp.module";

@Module({
  imports: [GuardsModule, McpModule],
  controllers: [AgentsController],
  providers: [AgentsService],
  exports: [AgentsService],
})
export class AgentsModule {}
