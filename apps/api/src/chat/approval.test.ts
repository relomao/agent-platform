import { describe, expect, it } from 'vitest';

import { shouldRequireApproval, type ApprovalPolicy } from './approval';

const base: ApprovalPolicy = { mode: 'auto', costThreshold: 1, autoApproveBelow: 0.1 };

describe('shouldRequireApproval', () => {
  it('required 模式：恒需人工审批', () => {
    const r = shouldRequireApproval({ ...base, mode: 'required' }, 0);
    expect(r.needsApproval).toBe(true);
  });

  it('manual 模式：恒需人工审批（缺陷修复——早期实现在 manual 下误放行）', () => {
    const r = shouldRequireApproval({ ...base, mode: 'manual' }, 0);
    expect(r.needsApproval).toBe(true);
    expect(r.reason).toContain('人工审批');
  });

  it('auto 模式：低于 autoApproveBelow 自动放行', () => {
    const r = shouldRequireApproval({ ...base, mode: 'auto' }, 0.05);
    expect(r.needsApproval).toBe(false);
  });

  it('auto 模式：高于 costThreshold 需人工审批', () => {
    const r = shouldRequireApproval({ ...base, mode: 'auto' }, 2);
    expect(r.needsApproval).toBe(true);
    expect(r.reason).toContain('超过阈值');
  });

  it('auto 模式：中间区间（autoApproveBelow < cost <= costThreshold）自动放行', () => {
    const r = shouldRequireApproval({ ...base, mode: 'auto' }, 0.5);
    expect(r.needsApproval).toBe(false);
  });

  it('未知 mode：安全默认自动放行', () => {
    const r = shouldRequireApproval({ mode: 'weird' as ApprovalPolicy['mode'], costThreshold: 1, autoApproveBelow: 0 }, 0);
    expect(r.needsApproval).toBe(false);
  });
});
