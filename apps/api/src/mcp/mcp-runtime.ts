import type { McpRegistryService } from "./mcp-registry.service";

/**
 * 模块级单例 holder：让「非 DI 的纯函数」（tools.ts 的 executeTool / isHighRiskTool）
 * 也能访问 MCP 注册表，而无需把整个 Nest DI 容器传入。
 *
 * 由 McpModule 在 onModuleInit 时调用 setMcpRegistry 注入实例；
 * 非应用上下文（如纯单元/集成测试）中该值为 null，MCP 分支安全地退化为「未知工具」。
 */
let _registry: McpRegistryService | null = null;

export function setMcpRegistry(registry: McpRegistryService): void {
  _registry = registry;
}

export function getMcpRegistry(): McpRegistryService | null {
  return _registry;
}
