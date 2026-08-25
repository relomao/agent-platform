import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { ApprovalService } from "./approval.service";

/**
 * 工具级审批服务：被 API 进程（决策接口）与 Worker 进程（恢复执行轮询）共同依赖。
 * 导出 ApprovalService 供 chat.module / worker.module 注入。
 */
@Module({
  imports: [PrismaModule],
  providers: [ApprovalService],
  exports: [ApprovalService],
})
export class ApprovalModule {}
