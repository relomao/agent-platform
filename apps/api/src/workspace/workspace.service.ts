import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class WorkspaceService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(userId: string) {
    const members = await this.prisma.membership.findMany({
      where: { userId },
      include: { workspace: { select: { id: true, name: true, organizationId: true, createdAt: true } } },
    });
    return members.map((m) => ({ ...m.workspace, role: m.role }));
  }

  async create(userId: string, name: string) {
    const org = await this.prisma.organization.create({ data: { name: `${name} 的组织` } });
    const ws = await this.prisma.workspace.create({ data: { name, organizationId: org.id } });
    await this.prisma.membership.create({
      data: { userId, workspaceId: ws.id, organizationId: org.id, role: "Owner" },
    });
    return ws;
  }

  getById(workspaceId: string) {
    return this.prisma.workspace.findUnique({ where: { id: workspaceId } });
  }
}
