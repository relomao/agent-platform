import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { PrismaService } from "../prisma/prisma.service";
import { ApiException } from "@agent-platform/core";
import { LoginDto, RegisterDto } from "./auth.dto";

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  private sign(userId: string, email: string) {
    return {
      accessToken: this.jwt.sign({ sub: userId, email }),
      user: { id: userId, email },
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user) throw new ApiException("UNAUTHORIZED", "邮箱或密码错误", 401);
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new ApiException("UNAUTHORIZED", "邮箱或密码错误", 401);
    return this.sign(user.id, user.email);
  }

  async register(dto: RegisterDto) {
    const exists = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (exists) throw new ApiException("VALIDATION_ERROR", "邮箱已注册", 400);
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: { email: dto.email, name: dto.name, passwordHash },
    });
    // 首个用户自动获得组织 + 工作空间 + Owner 成员
    const org = await this.prisma.organization.create({ data: { name: `${dto.name} 的组织` } });
    const ws = await this.prisma.workspace.create({ data: { name: "默认工作空间", organizationId: org.id } });
    await this.prisma.membership.create({
      data: { userId: user.id, workspaceId: ws.id, organizationId: org.id, role: "Owner" },
    });
    return this.sign(user.id, user.email);
  }

  async me(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true },
    });
  }

  async updateMe(userId: string, name: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { name },
      select: { id: true, email: true, name: true },
    });
  }
}
