/**
 * agent-platform 回归测试（HTTP 集成层）
 *
 * 覆盖两条核心链路，防止后续改动悄悄破坏已验证行为：
 *   1) 审批门禁：required 模式 → createRun 返回 waitingApproval → 审批通过 → 运行完成
 *   2) 多命名 Provider 配置集 + Agent 绑定：
 *      - 集合 CRUD / 列出 / 激活 / 视图
 *      - 重命名级联（激活集 + Agent 绑定同步改名）
 *      - 删集级联（绑定 Agent 自动解绑、激活集回退）
 *      - 运行时按 Agent 绑定集解析（绑定集优先于激活集）
 *
 * 前置条件：API（:3001）+ Worker 已运行，且能连 PostgreSQL。
 * 运行：  node apps/api/test/regression.mjs
 * 可选环境变量：API_BASE, WS_ID, EMAIL, PASSWORD
 *
 * 脚本自清理：测试产生的 Agent / 配置集会被还原或删除，审批策略还原为初始值。
 */

import { randomUUID } from "node:crypto";

const BASE = process.env.API_BASE || "http://localhost:3001/api";
const WS = process.env.WS_ID || "cmso4bwh80003nwtfju8zpt87";
const EMAIL = process.env.EMAIL || "demo@agent.dev";
const PASSWORD = process.env.PASSWORD || "agent123456";

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log("  \x1b[32mPASS\x1b[0m", name);
  } else {
    fail++;
    failures.push(name + (extra !== undefined ? " :: " + JSON.stringify(extra) : ""));
    console.log("  \x1b[31mFAIL\x1b[0m", name, extra !== undefined ? JSON.stringify(extra) : "");
  }
}

async function req(path, opts = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      ...opts,
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
    });
  } catch (e) {
    return { status: 0, data: null, error: String(e.message || e) };
  }
  let data = null;
  try {
    const t = await res.text();
    data = t ? JSON.parse(t) : null;
  } catch {
    /* ignore */
  }
  return { status: res.status, data };
}

let TOKEN = "";
function authReq(path, opts = {}) {
  return req(path, { ...opts, headers: { authorization: `Bearer ${TOKEN}`, ...(opts.headers || {}) } });
}

/** 读取 SSE 事件流，直到出现终态事件或超时 */
async function streamEvents(runId, timeoutMs = 30000) {
  const events = [];
  const TERMINAL = new Set(["run.completed", "run.failed", "run.limited"]);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}/runs/${runId}/events`, {
      headers: { authorization: `Bearer ${TOKEN}` },
      signal: ctrl.signal,
    });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() || "";
      for (const part of parts) {
        const line = part.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        const json = line.slice(5).trim();
        if (!json) continue;
        try {
          const ev = JSON.parse(json);
          events.push(ev);
          if (TERMINAL.has(ev.type)) return events;
        } catch {
          /* ignore */
        }
      }
      if (events.some((e) => TERMINAL.has(e.type))) break;
    }
  } catch {
    /* aborted / network error */
  } finally {
    clearTimeout(timer);
  }
  return events;
}

function asArray(d) {
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.items)) return d.items;
  if (d && Array.isArray(d.agents)) return d.agents;
  return [];
}

// ----------------------------------------------------------------- 主流程
async function main() {
  // 0) 鉴权
  const login = await req("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  TOKEN = login.data?.accessToken;
  if (!TOKEN) {
    console.error("\x1b[31m无法登录，请确认 API 已启动且凭据正确\x1b[0m", login);
    process.exit(1);
  }
  console.log("== 回归测试开始 ==", BASE, "workspace", WS);

  // 快照，用于清理还原
  const origApproval = (await authReq(`/workspaces/${WS}/settings/approval`)).data || { mode: "manual" };
  const agentSnap = asArray((await authReq(`/workspaces/${WS}/agents`)).data).map((a) => ({ ...a }));
  const createdAgentIds = [];
  const createdSetNames = [];

  const cleanup = async () => {
    // 还原 Agent 状态
    for (const a of agentSnap) {
      try {
        await authReq(`/workspaces/${WS}/agents/${a.id}`, {
          method: "PUT",
          body: JSON.stringify({ ...a, isActive: a.isActive, providerConfigName: a.providerConfigName ?? null }),
        });
      } catch {
        /* best effort */
      }
    }
    // 删除本次新建的 Agent
    for (const id of createdAgentIds) {
      try {
        await authReq(`/workspaces/${WS}/agents/${id}`, { method: "DELETE" });
      } catch {
        /* best effort */
      }
    }
    // 删除本次新建的配置集
    for (const name of createdSetNames) {
      try {
        await authReq(`/workspaces/${WS}/provider-config/${encodeURIComponent(name)}`, { method: "DELETE" });
      } catch {
        /* best effort */
      }
    }
    // 还原审批策略
    try {
      await authReq(`/workspaces/${WS}/settings/approval`, {
        method: "PUT",
        body: JSON.stringify({ mode: origApproval.mode }),
      });
    } catch {
      /* best effort */
    }
  };

  try {
    const ts = Date.now();
    const A = `regA_${ts}`;
    const A2 = `regA2_${ts}`;
    const B = `regB_${ts}`;
    const C = `regC_${ts}`;

    // ===== 1) 审批门禁 =====
    console.log("\n-- 审批门禁 --");
    await authReq(`/workspaces/${WS}/settings/approval`, {
      method: "PUT",
      body: JSON.stringify({ mode: "required" }),
    });
    const cr = await authReq(`/workspaces/${WS}/runs`, {
      method: "POST",
      body: JSON.stringify({ message: "回归测试：需要审批的运行" }),
    });
    check("审批: createRun 返回 waitingApproval=true", cr.data?.waitingApproval === true, cr.data);
    const gateRunId = cr.data?.runId;
    const st1 = await authReq(`/workspaces/${WS}/runs/${gateRunId}`);
    check("审批: run 处于 WAITING_HUMAN", st1.data?.run?.status === "WAITING_HUMAN", st1.data);

    const ap = await authReq(`/workspaces/${WS}/runs/${gateRunId}/approve`, { method: "POST" });
    check("审批: 通过审批被接受(200/201)", ap.status === 200 || ap.status === 201, ap);
    const gateEvents = await streamEvents(gateRunId);
    check(
      "审批: 审批后运行到达终态",
      gateEvents.some((e) => ["run.completed", "run.failed", "run.limited"].includes(e.type)),
      gateEvents.map((e) => e.type),
    );
    // 还原为非阻塞模式，后续运行不再需要审批
    await authReq(`/workspaces/${WS}/settings/approval`, {
      method: "PUT",
      body: JSON.stringify({ mode: "manual" }),
    });

    // ===== 2) 多命名配置集 CRUD / 激活 / 视图 =====
    console.log("\n-- 多命名配置集 --");
    const cA = await authReq(`/workspaces/${WS}/provider-config`, {
      method: "PUT",
      body: JSON.stringify({
        name: A,
        provider: "openai",
        apiKey: "sk-dummy",
        model: "gpt-4o-mini",
        temperature: 0.5,
        maxTokens: 1024,
        enabled: true,
      }),
    });
    check("多集: 创建集合 A", cA.status === 200 || cA.status === 201, cA);
    createdSetNames.push(A);

    const cB = await authReq(`/workspaces/${WS}/provider-config`, {
      method: "PUT",
      body: JSON.stringify({
        name: B,
        provider: "openai",
        apiKey: "sk-dummy",
        model: "gpt-4o",
        temperature: 0.5,
        maxTokens: 1024,
        enabled: true,
      }),
    });
    check("多集: 创建集合 B", cB.status === 200 || cB.status === 201, cB);
    createdSetNames.push(B);

    const cC = await authReq(`/workspaces/${WS}/provider-config`, {
      method: "PUT",
      body: JSON.stringify({
        name: C,
        provider: "anthropic",
        apiKey: "sk-dummy",
        model: "claude-3-5-sonnet",
        temperature: 0.5,
        maxTokens: 1024,
        enabled: true,
      }),
    });
    check("多集: 创建集合 C", cC.status === 200 || cC.status === 201, cC);
    createdSetNames.push(C);

    const list1 = await authReq(`/workspaces/${WS}/provider-config`);
    const names1 = (list1.data?.sets || []).map((s) => s.name);
    check("多集: 列表包含 A/B/C", names1.includes(A) && names1.includes(B) && names1.includes(C), names1);

    const act = await authReq(`/workspaces/${WS}/provider-config/activate`, {
      method: "POST",
      body: JSON.stringify({ name: B }),
    });
    check("多集: 激活集切换为 B", act.data?.activeName === B, act.data);
    const list2 = await authReq(`/workspaces/${WS}/provider-config`);
    check(
      "多集: B 标记为 isActive",
      (list2.data?.sets || []).find((s) => s.name === B)?.isActive === true,
      list2.data,
    );

    const vb = await authReq(`/workspaces/${WS}/provider-config-view?name=${encodeURIComponent(B)}`);
    check("多集: 视图返回 B 的模型", vb.data?.page?.model === "gpt-4o", vb.data);
    const vActive = await authReq(`/workspaces/${WS}/provider-config-view`);
    check("多集: 缺省视图返回激活集 B", vActive.data?.name === B, vActive.data);

    // ===== 3) 重命名级联 + 绑定 + 删集级联 =====
    console.log("\n-- 重命名 / 绑定 / 删集 级联 --");
    const ren = await authReq(`/workspaces/${WS}/provider-config`, {
      method: "PUT",
      body: JSON.stringify({
        name: A2,
        originalName: A,
        provider: "openai",
        apiKey: "sk-dummy",
        model: "gpt-4o-mini",
        temperature: 0.5,
        maxTokens: 1024,
        enabled: true,
      }),
    });
    check("级联: 重命名 A -> A2", ren.status === 200 || ren.status === 201, ren);
    createdSetNames.push(A2);
    const list3 = await authReq(`/workspaces/${WS}/provider-config`);
    const names3 = (list3.data?.sets || []).map((s) => s.name);
    check("级联: A 消失、A2 出现", !names3.includes(A) && names3.includes(A2), names3);

    // 绑定一个现有 Agent 到 A2
    const agentsBefore = asArray((await authReq(`/workspaces/${WS}/agents`)).data);
    const bindTarget = agentsBefore[0];
    const bind = await authReq(`/workspaces/${WS}/agents/${bindTarget.id}`, {
      method: "PUT",
      body: JSON.stringify({ ...bindTarget, providerConfigName: A2 }),
    });
    check("级联: Agent 绑定到 A2", bind.status === 200 || bind.status === 201, bind);
    const agentsAfterBind = asArray((await authReq(`/workspaces/${WS}/agents`)).data);
    check(
      "级联: Agent 列表可见绑定",
      agentsAfterBind.find((a) => a.id === bindTarget.id)?.providerConfigName === A2,
      agentsAfterBind.find((a) => a.id === bindTarget.id),
    );

    // 删除 A2，验证 Agent 自动解绑
    const del = await authReq(`/workspaces/${WS}/provider-config/${encodeURIComponent(A2)}`, {
      method: "DELETE",
    });
    check("级联: 删除 A2 成功", del.data?.cleared === true, del.data);
    createdSetNames.splice(createdSetNames.indexOf(A2), 1);
    const agentsAfterDel = asArray((await authReq(`/workspaces/${WS}/agents`)).data);
    check(
      "级联: 绑定 Agent 自动解绑为 null",
      agentsAfterDel.find((a) => a.id === bindTarget.id)?.providerConfigName === null,
      agentsAfterDel.find((a) => a.id === bindTarget.id),
    );

    // ===== 4) 运行时按 Agent 绑定集解析（绑定集优先于激活集） =====
    console.log("\n-- 运行时解析（绑定集 > 激活集） --");
    // 当前激活集为 B；新建 Agent 绑定到 C（与 B 不同），证明绑定覆盖激活
    const newAgent = await authReq(`/workspaces/${WS}/agents`, {
      method: "POST",
      body: JSON.stringify({
        name: `回归测试专家_${ts}`,
        description: "用于回归测试的专用专家",
        systemPrompt: "你是回归测试助手，请用一句话回复。",
        tools: [],
        model: null,
        temperature: 0.5,
        providerConfigName: C,
        isActive: true,
        color: "indigo",
      }),
    });
    const newId = newAgent.data?.id;
    check("运行时: 创建绑定到 C 的 Agent", !!newId && (newAgent.status === 200 || newAgent.status === 201), newAgent);
    if (newId) createdAgentIds.push(newId);

    // 关闭其他 Agent，使路由确定性选中本 Agent
    const allAgents = asArray((await authReq(`/workspaces/${WS}/agents`)).data);
    for (const a of allAgents) {
      if (a.id !== newId) {
        await authReq(`/workspaces/${WS}/agents/${a.id}`, {
          method: "PUT",
          body: JSON.stringify({ ...a, isActive: false }),
        });
      }
    }

    const rr = await authReq(`/workspaces/${WS}/runs`, {
      method: "POST",
      body: JSON.stringify({ message: "回归测试：请简单回复你好" }),
    });
    const runId2 = rr.data?.runId;
    check("运行时: 创建运行无需审批(waitingApproval=false)", rr.data?.waitingApproval === false, rr.data);
    const rtEvents = await streamEvents(runId2);
    const routed = rtEvents.find((e) => e.type === "agent.routed");
    check("运行时: 收到 agent.routed 事件", !!routed, rtEvents.map((e) => e.type));
    check(
      "运行时: 路由使用绑定集 C（专家绑定）",
      !!routed && routed.reason?.includes(C) && routed.reason?.includes("专家绑定"),
      routed,
    );
    check(
      "运行时: 运行到达终态",
      rtEvents.some((e) => ["run.completed", "run.failed", "run.limited"].includes(e.type)),
      rtEvents.map((e) => e.type),
    );
  } finally {
    await cleanup();
  }

  console.log(`\n== 完成：PASS ${pass} / FAIL ${fail} ==`);
  if (fail) {
    console.log("失败项：");
    for (const f of failures) console.log("  -", f);
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("回归测试异常：", e);
  process.exit(1);
});
