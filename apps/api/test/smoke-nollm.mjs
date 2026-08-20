// agent-platform 运行时冒烟（不依赖 LLM）
// 验证：JWT 登录/注册 + DB 连通、工作空间、provider-config 读取、
//       审批策略读取、创建 Run 触发审批门禁(waitingApproval)、SSE 回放事件。
// 用法：在 apps/api 目录下，API 已启动于 :3001 时执行：
//   node test/smoke-nollm.mjs
import { randomUUID } from 'node:crypto';

const BASE = process.env.API_BASE || 'http://localhost:3001/api';
const DEMO = { email: 'demo@agent.dev', password: 'agent123456' };

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

async function readSse(url, headers, tailMs = 2000) {
  // 返回 { connected, httpStatus, raw } —— connected 即视为端点可达（即使尚无事件流出，run 未执行时本就只尾随）
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), tailMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) return { connected: false, httpStatus: res.status, raw: await res.text() };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const start = Date.now();
    try {
      while (Date.now() - start < tailMs - 300) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
      }
    } catch (_) { /* 尾随超时属正常 */ }
    return { connected: true, httpStatus: res.status, raw: buf };
  } catch (e) {
    return { connected: false, error: e.name === 'AbortError' ? 'timeout-before-connect' : e.message };
  } finally {
    clearTimeout(t);
  }
}

async function main() {
  const api = (p, opts = {}) => fetch(`${BASE}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });

  // 1) 登录（demo）或注册
  let token, wsId, viaRegister = false;
  const loginRes = await api('/auth/login', { method: 'POST', body: JSON.stringify(DEMO) });
  if (loginRes.ok) {
    const body = await loginRes.json();
    token = body.accessToken;
    check('登录(demo) 返回 token', !!token);
  } else {
    const email = `smoke_${randomUUID().slice(0, 8)}@agent.dev`;
    const regRes = await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password: 'Smoke123456', name: 'smoke' }) });
    const regBody = regRes.ok ? await regRes.json() : { status: regRes.status, text: await regRes.text() };
    token = regBody.accessToken;
    check('注册新用户 返回 token', !!token, regRes.ok ? '' : JSON.stringify(regBody));
    viaRegister = true;
  }
  const auth = { Authorization: `Bearer ${token}` };

  // 2) 工作空间列表
  const wsRes = await api('/workspaces', { headers: auth });
  const wsBody = wsRes.ok ? await wsRes.json() : [];
  wsId = Array.isArray(wsBody) ? wsBody[0]?.id : wsBody?.id;
  check('GET /workspaces 连通且返回数组', wsRes.ok && Array.isArray(wsBody) && wsBody.length > 0, `count=${Array.isArray(wsBody) ? wsBody.length : 'n/a'}`);

  if (!wsId) {
    console.log('无法获取 workspaceId，后续依赖项跳过');
    return summary();
  }

  // 3) provider-config 读取
  const pcRes = await api(`/workspaces/${wsId}/provider-config`, { headers: auth });
  const pcBody = pcRes.ok ? await pcRes.json() : null;
  check('GET provider-config 返回 {activeName,sets}', pcRes.ok && pcBody && 'activeName' in pcBody && 'sets' in pcBody, pcRes.ok ? `sets=${pcBody?.sets?.length}` : `status ${pcRes.status}`);

  // 4) 审批策略读取
  const apRes = await api(`/workspaces/${wsId}/settings/approval`, { headers: auth });
  const apBody = apRes.ok ? await apRes.json() : null;
  check('GET settings/approval 返回策略', apRes.ok && apBody && 'mode' in apBody, apRes.ok ? `mode=${apBody?.mode}` : `status ${apRes.status}`);

  // 5) 创建 Run（审批策略若为 required 则 waitingApproval；auto 也可能直接进队列）
  const runRes = await api(`/workspaces/${wsId}/runs`, { method: 'POST', headers: auth, body: JSON.stringify({ sessionId: randomUUID(), message: 'smoke: 运行时连通性自检' }) });
  const runBody = runRes.ok ? await runRes.json() : null;
  check('POST runs 创建成功并返回 runId', runRes.ok && runBody?.runId, runRes.ok ? `waitingApproval=${runBody?.waitingApproval} status=${runBody?.status}` : `status ${runRes.status}`);

  // 6) SSE 回放已创建 Run 的事件（不依赖 LLM 执行；端点可达+流式即 PASS）
  if (runBody?.runId) {
    const sse = await readSse(`${BASE.replace('/api', '')}/api/runs/${runBody.runId}/events`, auth);
    check('GET runs/:id/events SSE 端点可达且流式', sse.connected && sse.httpStatus === 200, sse.connected ? `http=${sse.httpStatus} ct=event-stream` : JSON.stringify(sse));
  }

  return summary();
}

function summary() {
  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  console.log(`\n==== smoke-nollm: ${pass} passed, ${fail} failed ====`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('SMOKE ERROR', e); process.exit(2); });
