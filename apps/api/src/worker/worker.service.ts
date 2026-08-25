import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { AgentsService } from "../agents/agents.service";
import { SettingsService } from "../settings/settings.service";
import { NotifierService } from "../settings/notifier.service";
import { JobQueueService } from "./job-queue.service";
import { RunEventService } from "./run-event.service";
import { AgentGraphService } from "./agent-graph.service";

const POLL_INTERVAL_MS = 1000;
const TERMINAL = new Set(["COMPLETED", "FAILED", "LIMITED", "CANCELLED"]);

/**
 * 独立 Worker：轮询 RunJob 队列，领取任务后调用 LangGraph 执行图运行 Agent，
 * 并把终态通知交由本进程发送。与 API 进程完全解耦——API 只负责入队与读事件。
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerService.name);
  private readonly workerId = `worker-${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly agents: AgentsService,
    private readonly settings: SettingsService,
    private readonly notifier: NotifierService,
    private readonly jobs: JobQueueService,
    private readonly runEvent: RunEventService,
    private readonly graph: AgentGraphService,
  ) {}

  onApplicationBootstrap() {
    this.running = true;
    this.logger.log(`Worker 启动 ${this.workerId}，开始轮询队列…`);
    this.schedule();
  }

  onApplicationShutdown() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.logger.log(`Worker ${this.workerId} 正在关闭…`);
  }

  private schedule() {
    this.timer = setTimeout(() => {
      this.poll().finally(() => {
        if (this.running) this.schedule();
      });
    }, POLL_INTERVAL_MS);
  }

  private async poll(): Promise<void> {
    try {
      const runIds = await this.jobs.claim(this.workerId, 5);
      for (const runId of runIds) {
        await this.process(runId).catch((e) =>
          this.logger.error(`处理 ${runId} 异常：${String(e?.message ?? e)}`),
        );
      }
    } catch (e: any) {
      this.logger.error(`claim 失败：${String(e?.message ?? e)}`);
    }
  }

  private async process(runId: string): Promise<void> {
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId } });
    if (!run) {
      await this.jobs.complete(runId);
      return;
    }
    // 已终态（含上次执行后崩溃遗留）：直接标记 job 完成，避免重复执行
    if (TERMINAL.has(run.status)) {
      await this.jobs.complete(runId);
      return;
    }

    // 标记运行开始（崩溃恢复重跑时也会再置一次 RUNNING，幂等）
    await this.prisma.agentRun
      .update({ where: { id: runId }, data: { status: "RUNNING", startedAt: run.startedAt ?? new Date() } })
      .catch(() => {});
    await this.runEvent.append(runId, { type: "run.started", runId });

    // 加载同一会话消息，拼多轮历史（最后一条为本次输入）
    const msgs = await this.prisma.message.findMany({
      where: { sessionId: run.sessionId },
      orderBy: { createdAt: "asc" },
    });
    const userMessage = msgs[msgs.length - 1]?.content ?? "";
    const history = msgs
      .slice(0, -1)
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

    // Provider 配置由图内 route 节点在确定专家后解析（按 Agent 绑定的配置集），此处不再预解析

    try {
      await this.graph.execute({
        runId,
        workspaceId: run.workspaceId,
        sessionId: run.sessionId,
        userMessage,
        history,
      });

      // Phase 2：若运行因工具级审批挂起（WAITING_HUMAN），轮询人工决策并恢复执行
      await this.waitForApprovalAndResume(runId);

      const finalRun = await this.prisma.agentRun.findUnique({
        where: { id: runId },
        select: { status: true, errorMessage: true },
      });
      if (finalRun?.status === "COMPLETED") {
        this.notifier.send(run.workspaceId, "run.completed", { runId, sessionId: run.sessionId }).catch(() => {});
      } else if (finalRun?.status === "LIMITED") {
        this.notifier
          .send(run.workspaceId, "run.limited", {
            runId,
            sessionId: run.sessionId,
            error: finalRun.errorMessage ?? "运行达到单次 token 上限被中止",
          })
          .catch(() => {});
      }
      await this.jobs.complete(runId);
    } catch (e: any) {
      const message = String(e?.message ?? e);
      await this.prisma.agentRun
        .update({ where: { id: runId }, data: { status: "FAILED", errorMessage: message, finishedAt: new Date() } })
        .catch(() => {});
      await this.runEvent.append(runId, { type: "run.failed", runId, error: message });
      await this.notifier.send(run.workspaceId, "run.failed", { runId, error: message }).catch(() => {});
      await this.jobs.fail(runId, message);
    }
  }

  /**
   * Phase 2 工具级审批恢复：运行因高风险工具挂起（状态 WAITING_HUMAN）后，
   * 轮询 ToolApproval 表直到出现人工决策（APPROVED/REJECTED），再用 `graph.resume` 恢复图的执行。
   * 若恢复后再次遇到未决策的高风险工具，会再次挂起，循环继续；超时才放弃并标记 FAILED。
   */
  private async waitForApprovalAndResume(runId: string): Promise<void> {
    const POLL_INTERVAL_MS = 1000;
    const TIMEOUT_MS = 15 * 60 * 1000;
    let safety = 0;
    while (safety++ < 50) {
      const r = await this.prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true } });
      if (!r || r.status !== "WAITING_HUMAN") return; // 已恢复为 RUNNING/COMPLETED 或终态
      const decided = await this.pollToolDecision(runId, POLL_INTERVAL_MS, TIMEOUT_MS);
      if (!decided) {
        await this.prisma.agentRun
          .update({ where: { id: runId }, data: { status: "FAILED", errorMessage: "工具审批超时未决", finishedAt: new Date() } })
          .catch(() => {});
        await this.runEvent.append(runId, { type: "run.failed", runId, error: "工具审批超时未决" }).catch(() => {});
        return;
      }
      await this.graph.resume(runId, decided.decision);
      // 恢复后图可能完成，也可能再次挂起（另一工具待审批），循环检查
    }
  }

  /** 轮询该 run 下首个已决策的 ToolApproval；超时返回 null */
  private async pollToolDecision(
    runId: string,
    intervalMs: number,
    timeoutMs: number,
  ): Promise<{ decision: "approve" | "reject" } | null> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = await this.prisma.toolApproval.findFirst({
        where: { runId, status: { in: ["APPROVED", "REJECTED"] } },
        orderBy: { decidedAt: "asc" },
        select: { status: true },
      });
      if (found) return { decision: found.status === "APPROVED" ? "approve" : "reject" };
      await new Promise((res) => setTimeout(res, intervalMs));
    }
    return null;
  }
}
