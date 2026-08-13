import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ProviderConfigService } from "./provider-config.service";
import { SaveProviderConfigDto, SetActiveProviderConfigDto } from "./provider-config.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { WorkspaceAccessGuard } from "../common/guards/workspace-access.guard";

@Controller("workspaces/:workspaceId/provider-config")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class ProviderConfigController {
  constructor(private readonly svc: ProviderConfigService) {}

  /** 列出全部命名配置集 + 当前激活集 */
  @Get()
  list(@Param("workspaceId") workspaceId: string) {
    return this.svc.list(workspaceId);
  }

  /** 新建或更新一个命名集（集名取 body.name；传 originalName 即为重命名） */
  @Put()
  save(@Param("workspaceId") workspaceId: string, @Body() dto: SaveProviderConfigDto) {
    return this.svc.save(workspaceId, dto, dto.originalName);
  }

  /** 切换激活集 */
  @Post("activate")
  activate(@Param("workspaceId") workspaceId: string, @Body() dto: SetActiveProviderConfigDto) {
    return this.svc.setActive(workspaceId, dto.name);
  }

  /** 测试当前激活集连通性 */
  @Post("test")
  test(@Param("workspaceId") workspaceId: string) {
    return this.svc.test(workspaceId);
  }

  /** 测试指定集连通性 */
  @Post(":name/test")
  testNamed(@Param("workspaceId") workspaceId: string, @Param("name") name: string) {
    return this.svc.test(workspaceId, decodeURIComponent(name));
  }

  /** 删除当前激活集（旧行为，保持兼容） */
  @Delete()
  remove(@Param("workspaceId") workspaceId: string) {
    return this.svc.clear(workspaceId);
  }

  /** 删除指定集 */
  @Delete(":name")
  removeNamed(@Param("workspaceId") workspaceId: string, @Param("name") name: string) {
    return this.svc.clear(workspaceId, decodeURIComponent(name));
  }
}

// GET 视图放在独立路由，避免与 PUT 同路径冲突的语义歧义
@Controller("workspaces/:workspaceId/provider-config-view")
@UseGuards(JwtAuthGuard, WorkspaceAccessGuard)
export class ProviderConfigViewController {
  constructor(private readonly svc: ProviderConfigService) {}

  /** ?name= 指定集；省略则返回当前激活集 */
  @Get()
  view(@Param("workspaceId") workspaceId: string, @Query("name") name?: string) {
    return this.svc.getView(workspaceId, name);
  }
}
