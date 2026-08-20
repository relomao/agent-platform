import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedProvider } from '@agent-platform/core';

import { createChatAdapter, parseToolArgs } from './llm';

function resolved(provider?: string): ResolvedProvider {
  return { provider, baseUrl: 'https://example.com/v1', apiKey: 'test-key' } as ResolvedProvider;
}

describe('parseToolArgs (#24)', () => {
  it('undefined / 空串返回空对象', () => {
    expect(parseToolArgs(undefined)).toEqual({});
    expect(parseToolArgs('')).toEqual({});
  });

  it('非法 JSON 返回空对象（不抛异常）', () => {
    expect(parseToolArgs('not json')).toEqual({});
    expect(parseToolArgs('{broken')).toEqual({});
  });

  it('JSON 非对象（数字 / 字符串）返回空对象', () => {
    expect(parseToolArgs('123')).toEqual({});
    expect(parseToolArgs('"str"')).toEqual({});
  });

  it('合法对象被原样返回', () => {
    expect(parseToolArgs('{"a":1}')).toEqual({ a: 1 });
    expect(parseToolArgs('{"a":1,"b":[2,3]}')).toEqual({ a: 1, b: [2, 3] });
  });
});

describe('createChatAdapter vendor 选择 (#24)', () => {
  it('anthropic → anthropic 适配器', () => {
    expect(createChatAdapter(resolved('anthropic')).vendor).toBe('anthropic');
  });

  it('openai / deepseek / 未指定 → 统一 OpenAI 兼容适配器', () => {
    expect(createChatAdapter(resolved('openai')).vendor).toBe('openai-compat');
    expect(createChatAdapter(resolved('deepseek')).vendor).toBe('openai-compat');
    expect(createChatAdapter(resolved('qwen')).vendor).toBe('openai-compat');
    // 缺省按 OpenAI 兼容处理
    expect(createChatAdapter(resolved()).vendor).toBe('openai-compat');
  });
});

describe('OpenAICompatAdapter SSE 归一 (#24)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('把 content delta 与分片 tool_calls 归一成统一结构', async () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_abc","function":{"name":"search","arguments":""}}]}}]}\n\n' +
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"q\\":"}}]}}]}\n\n' +
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"x\\"}"}}]}}]}\n\n' +
      'data: [DONE]\n';

    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body as never, { status: 200 })),
    );

    const adapter = createChatAdapter(resolved('openai'));
    const deltas: string[] = [];
    const result = await adapter.stream(
      [{ role: 'user', content: '帮我查一下' }],
      [{ function: { name: 'search', description: '搜索', parameters: {} } }],
      { model: 'gpt-4o', temperature: 0, onContentDelta: (c) => deltas.push(c) },
    );

    expect(result.content).toBe('Hello');
    expect(deltas).toEqual(['Hello']);
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]).toEqual({
      id: 'call_abc',
      function: { name: 'search', arguments: '{"q":"x"}' },
    });
  });
});
