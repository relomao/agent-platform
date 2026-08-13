import { createParamDecorator, ExecutionContext } from "@nestjs/common";

/** 从路由参数 /:workspaceId 取出当前工作空间 ID */
export const WorkspaceId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest();
  return req.params.workspaceId ?? req.body?.workspaceId;
});
