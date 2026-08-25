import { describe, expect, it, vi } from 'vitest';

import { AgentsService } from './agents.service';

function makeService() {
  const prisma = {
    agent: {
      findUnique: vi.fn(),
    },
  } as any;
  const mcp = { getMcpToolDefs: vi.fn().mockResolvedValue([]) } as any;
  return { svc: new AgentsService(prisma, mcp), prisma, mcp };
}

describe('AgentsService.findOne (缺陷1：补充 GET /agents/:id)', () => {
  it('归属本工作空间时返回该专家', async () => {
    const { svc, prisma } = makeService();
    const agent = { id: 'a1', workspaceId: 'ws1', name: '通用助手' };
    prisma.agent.findUnique
      .mockResolvedValueOnce({ workspaceId: 'ws1' }) // assertOwned
      .mockResolvedValueOnce(agent); // findOne

    const out = await svc.findOne('ws1', 'a1');
    expect(out).toEqual(agent);
    // assertOwned 用 select 限定只取 workspaceId
    expect(prisma.agent.findUnique.mock.calls[0][0].select).toEqual({ workspaceId: true });
  });

  it('专家不存在（findUnique 返回 null）时抛 AGENT_NOT_FOUND', async () => {
    const { svc, prisma } = makeService();
    prisma.agent.findUnique.mockResolvedValueOnce(null);
    await expect(svc.findOne('ws1', 'missing')).rejects.toThrow('AGENT_NOT_FOUND');
  });

  it('跨工作空间访问（归属不匹配）时抛 AGENT_NOT_FOUND', async () => {
    const { svc, prisma } = makeService();
    prisma.agent.findUnique.mockResolvedValueOnce({ workspaceId: 'other-ws' });
    await expect(svc.findOne('ws1', 'a1')).rejects.toThrow('AGENT_NOT_FOUND');
  });
});
