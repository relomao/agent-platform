import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthUser } from "../decorators/current-user.decorator";

/** 校验当前用户是否为该 workspace 的成员（多租户隔离） */
@Injectable()
export class WorkspaceAccessGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    const workspaceId: string = req.params.workspaceId ?? req.body?.workspaceId;
    if (!user || !workspaceId) return false;

    const membership = await this.prisma.membership.findUnique({
      where: { userId_workspaceId: { userId: user.userId, workspaceId } },
    });
    if (!membership) throw new ForbiddenException("无该工作空间访问权限");
    req.membership = membership;
    return true;
  }
}
