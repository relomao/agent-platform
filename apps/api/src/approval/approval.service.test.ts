import { describe, expect, it, vi } from "vitest";
import { ApprovalService } from "./approval.service";

function makePrisma() {
  const toolApprovals: any[] = [];
  return {
    toolApproval: {
      findUnique: vi.fn(async ({ where }: any) => {
        const { runId, callId } = where.runId_callId;
        return toolApprovals.find((r) => r.runId === runId && r.callId === callId) ?? null;
      }),
      create: vi.fn(async ({ data }: any) => {
        const row = { ...data, id: "ta_" + toolApprovals.length, createdAt: new Date(), updatedAt: new Date() };
        toolApprovals.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const r = toolApprovals.find((x) => x.id === where.id)!;
        Object.assign(r, data, { updatedAt: new Date() });
        return r;
      }),
      findMany: vi.fn(async ({ where }: any) =>
        toolApprovals.filter((r) => r.runId === where.runId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      ),
      findFirst: vi.fn(async ({ where }: any) => {
        const matched = toolApprovals
          .filter((r) => r.runId === where.runId && where.status.in.includes(r.status))
          .sort((a, b) => (a.decidedAt?.getTime?.() ?? 0) - (b.decidedAt?.getTime?.() ?? 0));
        return matched[0] ?? null;
      }),
    },
    _toolApprovals: toolApprovals,
  } as any;
}

describe("ApprovalService (Phase 2 工具级审批)", () => {
  it("ensurePending 幂等：首次创建 justCreated=true，重复调用复用且 justCreated=false", async () => {
    const prisma = makePrisma();
    const svc = new ApprovalService(prisma);
    const a = await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c1", tool: "mcp__write", args: { x: 1 } });
    expect(a.justCreated).toBe(true);
    expect(a.status).toBe("PENDING");

    const b = await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c1", tool: "mcp__write", args: { x: 1 } });
    expect(b.justCreated).toBe(false);
    expect(b.id).toBe(a.id);
    expect(prisma._toolApprovals.length).toBe(1);
  });

  it("decide 通过/拒绝写入状态、决策人与决策时间", async () => {
    const prisma = makePrisma();
    const svc = new ApprovalService(prisma);
    const { id } = await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c1", tool: "t", args: {} });
    const approved = await svc.decide(id, "approve", "admin");
    expect(approved.status).toBe("APPROVED");
    expect(approved.decidedBy).toBe("admin");
    expect(approved.decidedAt).toBeInstanceOf(Date);
    expect(approved.args).toEqual({});
  });

  it("findByRunCall：未决策返回 null，决策后返回对应视图", async () => {
    const prisma = makePrisma();
    const svc = new ApprovalService(prisma);
    expect(await svc.findByRunCall("r1", "c1")).toBeNull();
    const { id } = await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c1", tool: "t", args: { a: 1 } });
    const v = await svc.findByRunCall("r1", "c1");
    expect(v?.id).toBe(id);
    expect(v?.args).toEqual({ a: 1 });
  });

  it("findDecidedByRun：无决策返回 null，有决策返回首个（含 decision 方向）", async () => {
    const prisma = makePrisma();
    const svc = new ApprovalService(prisma);
    const c1 = await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c1", tool: "t", args: {} });
    const c2 = await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c2", tool: "t", args: {} });
    expect(await svc.findDecidedByRun("r1")).toBeNull();

    await svc.decide(c2.id, "reject", "owner");
    const d = await svc.findDecidedByRun("r1");
    expect(d).not.toBeNull();
    expect(d!.decision).toBe("reject");
    expect(d!.id).toBe(c2.id);
    // c1 仍 PENDING，不应被误判
    expect((await svc.findByRunCall("r1", "c1"))!.status).toBe("PENDING");
  });

  it("listByRun：按创建时间升序返回该 run 全部审批", async () => {
    const prisma = makePrisma();
    const svc = new ApprovalService(prisma);
    await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c1", tool: "t", args: {} });
    await svc.ensurePending({ runId: "r1", workspaceId: "w1", callId: "c2", tool: "t", args: {} });
    await svc.ensurePending({ runId: "r2", workspaceId: "w1", callId: "c9", tool: "t", args: {} });
    const list = await svc.listByRun("r1");
    expect(list.map((x) => x.callId)).toEqual(["c1", "c2"]);
  });
});
