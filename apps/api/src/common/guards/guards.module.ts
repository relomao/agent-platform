import { Module } from "@nestjs/common";
import { JwtAuthGuard } from "./jwt-auth.guard";
import { WorkspaceAccessGuard } from "./workspace-access.guard";

@Module({
  providers: [JwtAuthGuard, WorkspaceAccessGuard],
  exports: [JwtAuthGuard, WorkspaceAccessGuard],
})
export class GuardsModule {}
