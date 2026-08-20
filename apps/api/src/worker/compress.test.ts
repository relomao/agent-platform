import { describe, expect, it } from 'vitest';

import { compressHistory, type CompressMessage } from './compress';

const turn = (n: number): CompressMessage[] => [
  { role: 'user', content: `u${n}` },
  { role: 'assistant', content: `a${n}` },
];

// 6 条 = 3 轮
const threeTurns = [...turn(1), ...turn(2), ...turn(3)];

describe('compressHistory (#23)', () => {
  it('历史短于 keepRecent 轮时不压缩，返回副本', () => {
    const short = turn(1); // 1 轮
    const out = compressHistory(short);
    expect(out).toEqual(short);
    expect(out).not.toBe(short); // 返回新数组，不修改入参引用
  });

  it('恰好等于 keepRecent 轮时不压缩', () => {
    const four = [...turn(1), ...turn(2)]; // 2 轮 = keepRecent 默认
    expect(compressHistory(four)).toEqual(four);
  });

  it('超过 keepRecent 轮时压缩：首条为 system 摘要，最近轮次保持原样', () => {
    const out = compressHistory(threeTurns); // keepRecent 默认 2 → 保留后 4 条
    expect(out).toHaveLength(5); // 1 摘要 + 4 最近
    expect(out[0].role).toBe('system');
    expect(out[0].content).toContain('[历史对话摘要]');
    expect(out[0].content).toContain('user: u1');
    expect(out[0].content).toContain('assistant: a1');
    // 最近轮次原文不变
    expect(out.slice(1)).toEqual(threeTurns.slice(2));
  });

  it('keepRecentTurns 可配置（保留更少最近轮）', () => {
    const out = compressHistory(threeTurns, { keepRecentTurns: 1 });
    expect(out).toHaveLength(3); // 1 摘要 + 2 最近
    expect(out[0].role).toBe('system');
    expect(out.slice(1)).toEqual(threeTurns.slice(4));
  });

  it('配置 maxChars 且未超过时不压缩（即便轮次更多）', () => {
    const out = compressHistory(threeTurns, { maxChars: 10_000 });
    expect(out).toEqual(threeTurns);
  });

  it('超过字符上限时才压缩', () => {
    const out = compressHistory(threeTurns, { maxChars: 5 });
    expect(out[0].role).toBe('system');
  });

  it('自定义 summaryPrefix 出现在摘要中', () => {
    const out = compressHistory(threeTurns, { summaryPrefix: 'CUSTOM_PREFIX' });
    expect(out[0].content).toContain('CUSTOM_PREFIX');
  });

  it('较早轮次内容全空时跳过摘要，仅返回最近轮次', () => {
    const arr: CompressMessage[] = [
      { role: 'user', content: '' },
      { role: 'assistant', content: '' },
      ...turn(3),
      ...turn(5),
    ];
    const out = compressHistory(arr);
    expect(out).toEqual(arr.slice(2)); // 无摘要前置，直接是最近 4 条
  });

  it('不修改入参数组', () => {
    const snapshot = JSON.parse(JSON.stringify(threeTurns));
    compressHistory(threeTurns);
    expect(threeTurns).toEqual(snapshot);
  });
});
