import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

/**
 * 零基建任务队列：基于 Postgres + `FOR UPDATE SKIP LOCKED` 的轮询派发。
 * 不需要引入 Redis 等额外中间件，复用现有数据库即可支撑「API 入队 / 独立 Worker 领取执行」。
 *
 * 崩溃恢复：领取时写入 lockedAt；若某 Job 超过 STALE_MS 仍处 CLAIMED（worker 崩溃），
 * 会被重新认领重试（attempts 自增，达到 maxAttempts 转 FAILED）。
 */
@Injectable()
export class JobQueueService {
  private readonly logger = new Logger(JobQueueService.name);
  /** 超过该时长仍 CLAIMED 视为陈旧，可被重新认领（默认 10 分钟） */
  private readonly STALE_MS = 10 * 60 * 1000;

  constructor(private readonly prisma: PrismaService) {}

  /** 入队一个运行任务（幂等：同一 runId 已存在则跳过，避免重复入队） */
  async enqueue(runId: string, workspaceId: string): Promise<void> {
    await this.prisma.runJob
      .upsert({
        where: { runId },
        create: { runId, workspaceId, status: "PENDING" },
        update: { status: "PENDING", lockedAt: null, lastError: null },
      })
      .catch((e) => this.logger.warn(`enqueue upsert 失败 ${runId}: ${String(e?.message ?? e)}`));
  }

  /**
   * 原子认领一批待处理 Job：用 `FOR UPDATE SKIP LOCKED` 跳过被其它 worker 锁定的行，
   * 避免多 worker 抢同一任务；同时把陈旧（崩溃遗留）的 CLAIMED 也纳入可认领。
   */
  async claim(workerId: string, limit = 5): Promise<string[]> {
    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<Array<{ id: string; runId: string }>>(
        `SELECT id, "runId" FROM "RunJob"
         WHERE status = 'PENDING'
            OR (status = 'CLAIMED' AND "lockedAt" < NOW() - INTERVAL '10 minutes')
         ORDER BY "createdAt" ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        limit,
      );
      if (!rows.length) return [] as Array<{ id: string; runId: string }>;
      const ids = rows.map((r) => r.id);
      await tx.$executeRawUnsafe(
        `UPDATE "RunJob" SET status = 'CLAIMED', "lockedAt" = NOW(), "lockedBy" = $1, attempts = attempts + 1, "updatedAt" = NOW() WHERE id = ANY($2)`,
        workerId,
        ids,
      );
      return rows;
    });
    return claimed.map((r) => r.runId);
  }

  /** 标记任务完成 */
  async complete(runId: string): Promise<void> {
    await this.prisma.runJob.updateMany({
      where: { runId },
      data: { status: "COMPLETED", lockedAt: null },
    });
  }

  /**
   * 标记任务失败：未达最大重试次数则回退为 PENDING（可被重新认领），
   * 达到上限则置 FAILED 并记录错误。
   */
  async fail(runId: string, error: string): Promise<void> {
    const job = await this.prisma.runJob.findUnique({ where: { runId } });
    if (!job) return;
    const attempts = job.attempts + 1; // claim 时已 +1，这里再 +1 反映本次失败
    if (attempts >= job.maxAttempts) {
      await this.prisma.runJob.update({
        where: { runId },
        data: { status: "FAILED", lockedAt: null, lastError: error.slice(0, 2000) },
      });
      this.logger.error(`Job ${runId} 已达最大重试 ${job.maxAttempts}，标记为 FAILED：${error.slice(0, 200)}`);
    } else {
      await this.prisma.runJob.update({
        where: { runId },
        data: { status: "PENDING", lockedAt: null, lastError: error.slice(0, 2000) },
      });
      this.logger.warn(`Job ${runId} 失败，将重试（attempts=${attempts}/${job.maxAttempts}）：${error.slice(0, 200)}`);
    }
  }

  /** 当前待处理（含陈旧 CLAIMED）数量，用于健康检查/日志 */
  async pendingCount(): Promise<number> {
    const r = await this.prisma.$queryRawUnsafe<Array<{ c: bigint }>>(
      `SELECT COUNT(*)::bigint AS c FROM "RunJob"
       WHERE status = 'PENDING'
          OR (status = 'CLAIMED' AND "lockedAt" < NOW() - INTERVAL '10 minutes')`,
    );
    return Number(r[0]?.c ?? 0);
  }
}
