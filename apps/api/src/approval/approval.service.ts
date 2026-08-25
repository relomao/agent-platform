import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

export type ToolApprovalDecision = "approve" | "reject";
export type ToolApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ToolApprovalView {
  id: string;
  runId: string;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  status: ToolApprovalStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}

/**
 * Phase 2 工具级阻塞审批门控的存储与决策中枢。
 *
 * 运行期：worker 的 Agent 执行图在遇到高风险工具时调用 `ensurePending` 落一条
 * PENDING 记录并暂停执行；人工在 API 侧 `decide` 后，worker 轮询到决策并恢复图执行。
 * 全部按 workspace 隔离（记录带 workspaceId，决策接口二次校验归属）。
 */
@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 幂等确保存在一条 PENDING 审批记录；已存在则复用，并返回 justCreated 供「仅首次发事件」判断 */
  async ensurePending(input: {
    runId: string;
    workspaceId: string;
    callId: string;
    tool: string;
    args: Record<string, unknown>;
  }): Promise<{ id: string; justCreated: boolean; status: ToolApprovalStatus }> {
    const existing = await this.prisma.toolApproval
      .findUnique({ where: { runId_callId: { runId: input.runId, callId: input.callId } } })
      .catch(() => null);
    if (existing) return { id: existing.id, justCreated: false, status: existing.status as ToolApprovalStatus };
    const created = await this.prisma.toolApproval.create({
      data: {
        runId: input.runId,
        workspaceId: input.workspaceId,
        callId: input.callId,
        tool: input.tool,
        argsJson: JSON.stringify(input.args ?? {}),
        status: "PENDING",
      },
    });
    return { id: created.id, justCreated: true, status: "PENDING" };
  }

  async findByRunCall(runId: string, callId: string): Promise<ToolApprovalView | null> {
    const r = await this.prisma.toolApproval
      .findUnique({ where: { runId_callId: { runId, callId } } })
      .catch(() => null);
    return r ? this.toView(r) : null;
  }

  /** 决策：approve → APPROVED（恢复执行）/ reject → REJECTED（跳过该工具） */
  async decide(id: string, decision: ToolApprovalDecision, decidedBy: string): Promise<ToolApprovalView> {
    const status = decision === "approve" ? "APPROVED" : "REJECTED";
    const updated = await this.prisma.toolApproval.update({
      where: { id },
      data: { status, decidedBy, decidedAt: new Date() },
    });
    return this.toView(updated);
  }

  /** 列出某 run 全部审批（含已决策），供前端展示审批面板 */
  async listByRun(runId: string): Promise<ToolApprovalView[]> {
    const rows = await this.prisma.toolApproval.findMany({ where: { runId }, orderBy: { createdAt: "asc" } });
    return rows.map((r) => this.toView(r));
  }

  /** 轮询：返回该 run 下首个已决策（APPROVED/REJECTED）的审批，供 Worker 恢复执行 */
  async findDecidedByRun(runId: string): Promise<{ id: string; decision: ToolApprovalDecision } | null> {
    const r = await this.prisma.toolApproval
      .findFirst({ where: { runId, status: { in: ["APPROVED", "REJECTED"] } }, orderBy: { decidedAt: "asc" } })
      .catch(() => null);
    if (!r) return null;
    return { id: r.id, decision: r.status === "APPROVED" ? "approve" : "reject" };
  }

  private toView(r: any): ToolApprovalView {
    return {
      id: r.id,
      runId: r.runId,
      callId: r.callId,
      tool: r.tool,
      args: safeJsonParse(r.argsJson),
      status: r.status,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt,
      createdAt: r.createdAt,
    };
  }
}

function safeJsonParse(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s);
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
