import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { AgentStreamEvent } from "@agent-platform/core";

/**
 * 运行事件日志：worker 每产生一个 AgentStreamEvent 都 append 落库（append-only），
 * SSE 端通过 replay（历史回放）+ tail（增量拉取）读取，从而把「执行」与「推送」彻底解耦。
 * 同一 run 内的 seq 自增，保证事件严格有序，断线重连也能从断点续读。
 */
@Injectable()
export class RunEventService {
  constructor(private readonly prisma: PrismaService) {}

  /** 追加一条事件（自动分配 run 内自增 seq） */
  async append(runId: string, event: AgentStreamEvent): Promise<void> {
    const last = await this.prisma.runEvent.findFirst({
      where: { runId },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
    const seq = (last?.seq ?? 0) + 1;
    await this.prisma.runEvent
      .create({
        data: { runId, seq, type: event.type, payload: event as any },
      })
      .catch(() => {});
  }

  /** 回放某 run 的全部历史事件（按 seq 升序），用于 SSE 连接时先补发存量 */
  async replay(runId: string): Promise<AgentStreamEvent[]> {
    const rows = await this.prisma.runEvent.findMany({
      where: { runId },
      orderBy: { seq: "asc" },
      select: { type: true, payload: true },
    });
    return rows.map((r) => r.payload as AgentStreamEvent);
  }

  /** 拉取 seq 大于 afterSeq 的增量事件（按 seq 升序），用于 SSE 的 tail 轮询 */
  async tailSince(runId: string, afterSeq: number): Promise<AgentStreamEvent[]> {
    const rows = await this.prisma.runEvent.findMany({
      where: { runId, seq: { gt: afterSeq } },
      orderBy: { seq: "asc" },
      select: { type: true, payload: true },
    });
    return rows.map((r) => r.payload as AgentStreamEvent);
  }

  /** 最近一条事件的 seq（无则返回 0），用于 tail 起点 */
  async latestSeq(runId: string): Promise<number> {
    const last = await this.prisma.runEvent.findFirst({
      where: { runId },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
    return last?.seq ?? 0;
  }

  /** 清理某 run 的事件（运行删除/清理时使用，可选） */
  async clear(runId: string): Promise<void> {
    await this.prisma.runEvent.deleteMany({ where: { runId } });
  }
}
