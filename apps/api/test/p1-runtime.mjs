// P1-2 运行时验证（不依赖 LLM）
// 覆盖：provider-config 多命名集 CRUD + 重命名同步 + 删集级联解绑 Agent；
//       审批门禁 required 模式（waitingApproval:true + Run 状态 WAITING_HUMAN）；
//       并标注两个运行时发现的缺陷（manual 审批语义、GET /agents/:id 缺失）。
// 自清理：级联测试用临时 agent 并删除；结束还原审批策略。
// 用法（API 已运行于 :3001）：node test/p1-runtime.mjs
const BASE = process.env.API_BASE || 'http://localhost:3001/api';
const WS = 'cmso4bwh80003nwtfju8zpt87';
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok: !!ok, note: d }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
const j = (p, opts = {}) => fetch(`${BASE}${p}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
const W = (p, opts) => j(`/workspaces/${WS}${p}`, { ...opts, headers: { ...(opts?.headers || {}) } });

async function main() {
  const { accessToken } = await (await j('/auth/login', { method: 'POST', body: JSON.stringify({ email: 'demo@agent.dev', password: 'agent123456' }) })).json();
  const auth = { Authorization: `Bearer ${accessToken}` };
  const Wt = (p, opts) => W(p, { ...opts, headers: { ...auth, ...(opts?.headers || {}) } });

  // ---- provider-config 多命名集 ----
  const setBody = { name: 'smoke_set', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-smoke-not-real', model: 'gpt-4o', temperature: 0.7, maxTokens: 4096, enabled: true };
  check('PUT provider-config 创建 smoke_set', (await Wt('/provider-config', { method: 'PUT', body: JSON.stringify(setBody) })).ok);
  check('POST provider-config/activate 激活', (await Wt('/provider-config/activate', { method: 'POST', body: JSON.stringify({ name: 'smoke_set' }) })).ok);
  let view = await (await Wt('/provider-config-view')).json();
  check('视图 activeName === smoke_set', view.activeName === 'smoke_set', `activeName=${view.activeName}`);

  const ren = await Wt('/provider-config', { method: 'PUT', body: JSON.stringify({ ...setBody, name: 'smoke_set2', originalName: 'smoke_set' }) });
  check('PUT provider-config 重命名 smoke_set→smoke_set2', ren.ok);
  view = await (await Wt('/provider-config-view')).json();
  check('重命名后 视图 activeName 同步为 smoke_set2', view.activeName === 'smoke_set2', `activeName=${view.activeName}`);

  // ---- 级联解绑：临时 agent 绑定 → 删集 → 应自动解绑（用列表验证，绕开缺失的 GET /agents/:id）----
  const agentName = 'smoke_agent_' + Date.now().toString(36);
  const create = await Wt('/agents', { method: 'POST', body: JSON.stringify({ name: agentName, systemPrompt: 'smoke', temperature: 0.5 }) });
  check('POST agents 创建临时 agent', create.ok, `status ${create.status}`);
  const created = create.ok ? await create.json() : null;
  const agentId = created?.id;
  const bind = await Wt(`/agents/${agentId}`, { method: 'PUT', body: JSON.stringify({ name: agentName, systemPrompt: 'smoke', temperature: 0.5, providerConfigName: 'smoke_set2' }) });
  check('PUT agents/:id 绑定 smoke_set2', bind.ok, `status ${bind.status}`);
  const list1 = await (await Wt('/agents')).json();
  const bound = list1.find((a) => a.id === agentId);
  check('绑定后 agent.providerConfigName === smoke_set2', bound?.providerConfigName === 'smoke_set2', `pcn=${bound?.providerConfigName}`);

  const del = await Wt('/provider-config/smoke_set2', { method: 'DELETE' });
  check('DELETE provider-config/smoke_set2', del.ok, `status ${del.status}`);
  const list2 = await (await Wt('/agents')).json();
  const after = list2.find((a) => a.id === agentId);
  check('删集后 agent 级联解绑（providerConfigName === null）', after?.providerConfigName === null, `pcn=${after?.providerConfigName}`);
  if (agentId) await Wt(`/agents/${agentId}`, { method: 'DELETE' }); // 清理

  // ---- 审批门禁 required ----
  const orig = await (await Wt('/settings/approval')).json();
  check('PUT settings/approval mode=required', (await Wt('/settings/approval', { method: 'PUT', body: JSON.stringify({ mode: 'required', costThreshold: 0, autoApproveBelow: 0, approvers: [] }) })).ok);
  const runRes = await Wt('/runs', { method: 'POST', body: JSON.stringify({ sessionId: 'p1-' + Date.now(), message: 'P1 审批门禁自检' }) });
  const runBody = runRes.ok ? await runRes.json() : null;
  check('POST runs（required）返回 waitingApproval:true', runRes.ok && runBody?.waitingApproval === true, runRes.ok ? `waitingApproval=${runBody?.waitingApproval}` : `status ${runRes.status}`);
  if (runBody?.runId) {
    const runGet = await (await Wt(`/runs/${runBody.runId}`)).json();
    check('Run 状态 === WAITING_HUMAN', runGet?.run?.status === 'WAITING_HUMAN', `status=${runGet?.run?.status}`);
  }
  check('还原审批策略为原值', (await Wt('/settings/approval', { method: 'PUT', body: JSON.stringify(orig) })).ok);

  // ---- 已知缺陷标注（不计入通过/失败判定核心，仅记录）----
  const single = await Wt(`/agents/${agentId || 'general'}`);
  console.log(`\n[已知缺陷-1] GET /agents/:id → HTTP ${single.status}（路由缺失，前端 agent 编辑页会失败）`);
  const manualOrig = await (await Wt('/settings/approval')).json();
  // manual 模式建 run 是否总放行（应为 始终/阈值 审批，但当前代码永远放行）
  await Wt('/settings/approval', { method: 'PUT', body: JSON.stringify({ mode: 'manual', costThreshold: 0, autoApproveBelow: 0, approvers: [] }) });
  const mRun = await Wt('/runs', { method: 'POST', body: JSON.stringify({ sessionId: 'p1-manual-' + Date.now(), message: 'x' }) });
  const mBody = mRun.ok ? await mRun.json() : {};
  console.log(`[已知缺陷-2] manual 模式创建 Run → waitingApproval=${mBody.waitingApproval}（代码永远放行，与 README「始终人工审批」/knowledge.ts「高于阈值转人工」矛盾）`);
  await Wt('/settings/approval', { method: 'PUT', body: JSON.stringify(manualOrig) });

  const pass = results.filter((r) => r.ok).length;
  console.log(`\n==== P1-2: ${pass}/${results.length} 核心检查 passed ====`);
  process.exit(pass === results.length ? 0 : 1);
}
main().catch((e) => { console.error('P1-2 ERROR', e); process.exit(2); });
