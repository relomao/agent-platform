import { Module } from "@nestjs/common";
import { McpRegistryService } from "./mcp-registry.service";
import { McpController } from "./mcp.controller";

/**
 * MCP 模块：提供 McpRegistryService（运行时工具解析 + Server CRUD），
 * 并在 onModuleInit 把自己注入模块级单例 holder，供 tools.ts 的非 DI 纯函数访问。
 */
@Module({
  controllers: [McpController],
  providers: [McpRegistryService],
  exports: [McpRegistryService],
})
export class McpModule {}
