import { Injectable } from "@nestjs/common";
import { Observable, Subscriber } from "rxjs";
import { MessageEvent } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { SettingsService } from "../settings/settings.service";
import { NotifierService } from "../settings/notifier.service";
import { CreateRunDto } from "./chat.dto";
import { shouldRequireApproval } from "./approval";
import { ApprovalService, type ToolApprovalDecision } from "../approval/approval.service";
import { ApiException } from "@agent-platform/core";
import { JobQueueService } from "../worker/job-queue.service";
import { RunEventService } from "../worker/run-event.service";

const APPROVAL_TIMEOUT_MS = 15 * 60 * 1000;
/** SSE 等待运行开始（被 worker 领取）/ 审批结果的最长时长 */
const SSE_WAIT_TIMEOUT_MS = 15 * 60 * 1000;
/** SSE 增量轮询间隔 */
const SSE_TAIL_INTERVAL_MS = 400;

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifier: NotifierService,
    private readonly jobs: JobQueueService,
    private readonly runEvent: RunEventService,
    private readonly approval: ApprovalService,
  ) {}

  async createRun(workspaceId: string, userId: string, dto: CreateRunDto) {
    // 成本硬阻断：月度预算已耗尽则拒绝新运行（不创建任何记录）
    const billing = await this.settings.getBilling(workspaceId);
    if (billing.hardLimit && billing.monthlyLimit > 0) {
      const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const agg = await this.prisma.agentRun.aggregate({
        where: { workspaceId, startedAt: { gte: monthStart } },
        _sum: { totalCost: true },
      });
      const spent = agg._sum.totalCost ?? 0;
      if (spent >= billing.monthlyLimit) {
        throw new ApiException(
          "BILLING_LIMIT",
          `本月预算已用尽（${spent.toFixed(2)}/${billing.monthlyLimit} ${billing.currency}），新运行被拒绝`,
          403,
        );
      }
    }

    const sessionId = dto.sessionId || randomUUID();
    // 创建为 PENDING：真正执行交由独立 Worker 领取，API 不再内联执行
    const run = await this.prisma.agentRun.create({
      data: { workspaceId, sessionId, status: "PENDING", model: dto.model },
    });
    await this.prisma.message.create({
      data: { workspaceId, sessionId, runId: run.id, role: "user", content: dto.message },
    });

    // 审批拦截：需审批则置 WAITING_HUMAN 且【不入队】；通过后再由 approve 入队
    const approval = await this.settings.getApproval(workspaceId);
    const estCost = this.estimateInputCost(dto.message, []);
    const { needsApproval } = shouldRequireApproval(approval, estCost);
    if (needsApproval) {
      await this.prisma.agentRun.update({ where: { id: run.id }, data: { status: "WAITING_HUMAN" } });
      // 进入待审批：通知运营（审批通过后再由 decideApproval 入队）
      this.notifier.send(run.workspaceId, "approval_requested", { runId: run.id, sessionId }).catch(() => {});
      return { runId: run.id, sessionId, waitingApproval: true };
    }

    // 无需审批：直接入队，等待独立 Worker 领取执行
    await this.jobs.enqueue(run.id, workspaceId);
    return { runId: run.id, sessionId, waitingApproval: false };
  }

  /** 审批决策：仅待审批状态可翻转；通过(RUNNING)时入队交 Worker 执行 */
  async decideApproval(runId: string, status: "RUNNING" | "CANCELLED") {
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId } });
    if (!run) throw new ApiException("NOT_FOUND", "Run 不存在", 404);
    if (run.status !== "WAITING_HUMAN") {
      throw new ApiException("CONFLICT", "该运行不处于待审批状态", 409);
    }
    await this.prisma.agentRun.update({
      where: { id: runId },
      data: { status, finishedAt: status === "CANCELLED" ? new Date() : null },
    });
    if (status === "RUNNING") {
      // 审批通过：入队，Worker 领取后开始执行
      await this.jobs.enqueue(runId, run.workspaceId);
    }
    return { ok: true, status };
  }

  /** Phase 2：列出某 run 的全部工具级审批（供前端审批面板） */
  async listToolApprovals(runId: string, workspaceId: string) {
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId }, select: { workspaceId: true } });
    if (!run || run.workspaceId !== workspaceId) throw new ApiException("NOT_FOUND", "Run 不存在", 404);
    return this.approval.listByRun(runId);
  }

  /**
   * Phase 2：决策单条工具级审批（approve/reject）。
   * 注意：仅更新 ToolApproval 记录，不改动 run 状态——run 仍处 WAITING_HUMAN，
   * 由 Worker 轮询到决策后调用 graph.resume 恢复执行（若在 API 侧提前置 RUNNING 会打断 Worker 的恢复循环）。
   */
  async decideToolApproval(
    approvalId: string,
    decision: ToolApprovalDecision,
    workspaceId: string,
    userId: string,
  ) {
    const rec = await this.prisma.toolApproval.findUnique({
      where: { id: approvalId },
      include: { run: true },
    });
    if (!rec || rec.run.workspaceId !== workspaceId) throw new ApiException("NOT_FOUND", "审批记录不存在", 404);
    if (rec.status !== "PENDING") throw new ApiException("CONFLICT", "该工具审批已决策或不在待审批状态", 409);
    return this.approval.decide(approvalId, decision, userId);
  }

  /** 按会话恢复多轮上下文：返回该会话的全部消息（按时间升序，仅 user/assistant） */
  async getSessionMessages(workspaceId: string, sessionId: string) {
    const msgs = await this.prisma.message.findMany({
      where: { workspaceId, sessionId, role: { in: ["user", "assistant"] } },
      orderBy: { createdAt: "asc" },
      select: { id: true, role: true, content: true, createdAt: true },
    });
    return msgs;
  }

  /** 运行历史列表：分页 + 每条带首条用户消息预览（用于列表展示） */
  async listRuns(workspaceId: string, page = 1, limit = 20, status?: string) {
    const safePage = Math.max(1, page | 0);
    const safeLimit = Math.min(100, Math.max(1, limit | 0));
    const where = status ? { workspaceId, status } : { workspaceId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.agentRun.findMany({
        where,
        orderBy: { startedAt: "desc" },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
          messages: {
            where: { role: "user" },
            orderBy: { createdAt: "asc" },
            take: 1,
            select: { content: true },
          },
        },
      }),
      this.prisma.agentRun.count({ where }),
    ]);
    return {
      total,
      page: safePage,
      limit: safeLimit,
      items: rows.map((r) => ({
        id: r.id,
        sessionId: r.sessionId,
        status: r.status,
        model: r.model,
        totalTokens: r.totalTokens,
        totalCost: r.totalCost,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        errorMessage: r.errorMessage,
        preview: r.messages[0]?.content ?? "",
      })),
    };
  }

  /** 运营看板聚合：状态分布 + 总成本/token + 按天成本序列（窗口内） */
  async getRunStats(workspaceId: string, windowDays = 14) {
    const safeWindow = Math.min(90, Math.max(1, windowDays | 0));
    const since = new Date(Date.now() - safeWindow * 24 * 3600 * 1000);
    // 拉取窗口内运行，在应用层聚合（避免 Prisma groupBy _count 的版本类型差异）
    const rows = await this.prisma.agentRun.findMany({
      where: { workspaceId, startedAt: { gte: since } },
      select: { status: true, startedAt: true, totalCost: true, totalTokens: true },
      orderBy: { startedAt: "asc" },
      take: 5000,
    });

    const statusMap: Record<string, number> = {};
    let totalCost = 0;
    let totalTokens = 0;
    for (const r of rows) {
      statusMap[r.status] = (statusMap[r.status] ?? 0) + 1;
      totalCost += r.totalCost ?? 0;
      totalTokens += r.totalTokens ?? 0;
    }

    // 按天分桶（补齐窗口内每一天，避免缺天断图）
    const daily = new Map<string, { cost: number; count: number }>();
    const pad = (n: number) => String(n).padStart(2, "0");
    for (let i = 0; i < safeWindow; i++) {
      const d = new Date(Date.now() - (safeWindow - 1 - i) * 24 * 3600 * 1000);
      daily.set(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, { cost: 0, count: 0 });
    }
    for (const r of rows) {
      const d = r.startedAt;
      if (!d) continue;
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const bucket = daily.get(key);
      if (bucket) {
        bucket.cost += r.totalCost ?? 0;
        bucket.count += 1;
      }
    }
    const dailyCost = [...daily.entries()].map(([day, v]) => ({ day, cost: v.cost, count: v.count }));

    const total = rows.length;
    return {
      windowDays: safeWindow,
      total,
      totalCost,
      totalTokens,
      byStatus: statusMap,
      limited: statusMap["LIMITED"] ?? 0,
      failed: statusMap["FAILED"] ?? 0,
      completed: statusMap["COMPLETED"] ?? 0,
      dailyCost,
    };
  }

  /** 运行详情：按 workspace 隔离校验 + 完整对话（按 sessionId）+ 步骤 */
  async getRunDetail(workspaceId: string, runId: string) {
    const run = await this.prisma.agentRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new ApiException("NOT_FOUND", "Run 不存在", 404);
    const [messages, steps] = await Promise.all([
      this.prisma.message.findMany({
        where: { workspaceId, sessionId: run.sessionId, role: { in: ["user", "assistant"] } },
        orderBy: { createdAt: "asc" },
        select: { id: true, role: true, content: true, createdAt: true },
      }),
      this.prisma.runStep.findMany({ where: { runId }, orderBy: { startedAt: "asc" } }),
    ]);
    return { run, messages, steps };
  }

  /**
   * SSE：按 runId 推送 AgentStreamEvent。
   * 生产化后为「读事件」模式——运行由独立 Worker 执行并把每个事件落 RunEvent 表，
   * 这里负责：① 等待运行开始（被 Worker 领取 / 审批通过）② 历史回放 ③ 增量 tail，直至终态。
   * 执行与推送彻底解耦，支持断线重连（重连会从头 replay）与多客户端订阅同一 run。
   */
  streamRun(runId: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber: Subscriber<MessageEvent>) => {
      (async () => {
        const emit = (e: any) => subscriber.next({ data: e } as MessageEvent);
        try {
          const run = await this.prisma.agentRun.findUnique({ where: { id: runId } });
          if (!run) {
            emit({ type: "run.failed", runId, error: "Run 不存在" });
            subscriber.complete();
            return;
          }

          // ① 等待运行真正开始：PENDING→被 Worker 领取置 RUNNING；WAITING_HUMAN→等待审批
          const started = await this.waitForStart(runId);
          if (started.cancelled) {
            emit({ type: "run.failed", runId, error: started.reason ?? "运行已被拒绝或审批超时" });
            subscriber.complete();
            return;
          }
          if (started.timedOut) {
            emit({ type: "run.failed", runId, error: "运行长时间未开始（Worker 未响应或审批超时）" });
            subscriber.complete();
            return;
          }

          // ② 历史回放：把已落库的事件按 seq 顺序补发给客户端
          const replayed = await this.runEvent.replay(runId);
          for (const e of replayed) emit(e);
          let lastSeq = replayed.length ? await this.runEvent.latestSeq(runId) : 0;

          // ③ 增量 tail：轮询新事件，直到出现终态事件
          const deadline = Date.now() + SSE_WAIT_TIMEOUT_MS;
          const TERMINAL_EVENTS = new Set(["run.completed", "run.failed", "run.limited"]);
          while (Date.now() < deadline) {
            const fresh = await this.runEvent.tailSince(runId, lastSeq);
            for (const e of fresh) {
              emit(e);
              if (TERMINAL_EVENTS.has(e.type)) {
                subscriber.complete();
                return;
              }
            }
            if (fresh.length) lastSeq = await this.runEvent.latestSeq(runId);
            // 终态保护：即便事件缺失，AgentRun 已终态也结束流
            const st = await this.prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true } });
            if (st && ["COMPLETED", "FAILED", "LIMITED", "CANCELLED"].includes(st.status)) {
              const tail = await this.runEvent.tailSince(runId, lastSeq);
              for (const e of tail) emit(e);
              subscriber.complete();
              return;
            }
            await new Promise((r) => setTimeout(r, SSE_TAIL_INTERVAL_MS));
          }
          // 超时（如 Worker 中途崩溃）：兜底结束，避免 SSE 长挂
          emit({ type: "run.failed", runId, error: "运行中断（可能 Worker 崩溃或超时）" });
          subscriber.complete();
        } catch (err: any) {
          const message = String(err?.message ?? err);
          await this.prisma.agentRun
            .update({ where: { id: runId }, data: { status: "FAILED", errorMessage: message, finishedAt: new Date() } })
            .catch(() => {});
          emit({ type: "run.failed", runId, error: message });
          subscriber.complete();
        }
      })();
    });
  }

  /** 等待运行开始：直到状态离开 PENDING/WAITING_HUMAN，或超时/被取消 */
  private async waitForStart(
    runId: string,
  ): Promise<{ cancelled?: boolean; timedOut?: boolean; reason?: string }> {
    const start = Date.now();
    let approvalEmitted = false;
    while (Date.now() - start < SSE_WAIT_TIMEOUT_MS) {
      const r = await this.prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true } });
      if (!r) return { cancelled: true, reason: "Run 不存在" };
      if (r.status === "CANCELLED") return { cancelled: true, reason: "运行已被拒绝或审批超时" };
      if (r.status === "WAITING_HUMAN") {
        if (!approvalEmitted) {
          // 通知前端需要审批（审批策略已在 createRun 阶段判定）
          // 通过 SSE 直接发一次审批请求事件，由前端弹出审批 UI
          // #21 扩展：带上审批角色 / 动作摘要 / 策略，供前端展示
          this.runEvent
            .append(runId, {
              type: "human.approval_required",
              runId,
              reason: "该运行需要人工审批后执行",
              approvers: ["admin", "owner"],
              actionSummary: "运行需人工审批后执行（含模型调用与工具执行）",
              policy: "审批策略命中",
            })
            .catch(() => {});
          approvalEmitted = true;
        }
        await new Promise((res) => setTimeout(res, 1000));
        continue;
      }
      if (r.status === "RUNNING" || r.status === "COMPLETED" || r.status === "FAILED" || r.status === "LIMITED") {
        return {};
      }
      // PENDING：等待 Worker 领取
      await new Promise((res) => setTimeout(res, 500));
    }
    return { timedOut: true };
  }

  /** 估算输入成本（与 runner 成本计费口径一致：每 1K token ≈ 0.01 计价单位） */
  private estimateInputCost(userMessage: string, history: { role: string; content: string }[]): number {
    const inputText = userMessage + "\n" + history.map((m) => m.content).join("\n");
    const inputTokens = Math.ceil(inputText.length / 4);
    return Number(((inputTokens / 1000) * 0.01).toFixed(4));
  }
}
