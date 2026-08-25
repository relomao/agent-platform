import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "./prisma/prisma.module";
import { AuthModule } from "./auth/auth.module";
import { WorkspaceModule } from "./workspace/workspace.module";
import { ProviderConfigModule } from "./provider-config/provider-config.module";
import { ChatModule } from "./chat/chat.module";
import { SettingsModule } from "./settings/settings.module";
import { AgentsModule } from "./agents/agents.module";
import { McpModule } from "./mcp/mcp.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    WorkspaceModule,
    ProviderConfigModule,
    ChatModule,
    SettingsModule,
    AgentsModule,
    McpModule,
  ],
})
export class AppModule {}
