/**
 * 本地轻量 RAG 知识库（无外部依赖）。
 *
 * 采用「字符 bigram + 词频向量 + 余弦相似度」的极简检索，不依赖任何分词库或向量数据库，
 * 因此对中英文混合文本都能工作，且可在沙箱内完整运行。适合做 demo 级的「企业知识库检索」。
 *
 * 后续若要升级为真正的生产级 RAG，仅需把 retrieve() 替换为调用向量库/检索服务的实现，
 * search_docs 工具与前端 retrieval.result 渲染均无需改动。
 */

export interface KnowledgeDoc {
  id: string;
  title: string;
  source: string;
  content: string; // 多段落文本，按 \n\n 或句子分隔
}

export interface RetrievedChunk {
  id: string;
  title: string;
  content: string;
  score: number;
  source: string;
}

/** 演示用企业知识库（贴合 AgentPlatform 产品场景） */
const KNOWLEDGE_BASE: KnowledgeDoc[] = [
  {
    id: "kb-intro",
    title: "AgentPlatform 产品介绍",
    source: "产品手册",
    content:
      "AgentPlatform 是一个企业级多 Agent 编排平台，提供统一的对话入口、工具调用与治理策略。\n" +
      "平台核心能力包括：单 Agent 流式对话、Tool Calling 工具循环、知识库检索（RAG）、成本限额、审批策略与通知外发。\n" +
      "管理员可在设置页配置月度成本上限、单运行 Token 上限，以及审批触发阈值，实现 AI 调用的精细化管控。\n" +
      "平台采用 Monorepo 架构，前端为 Vite + React，后端为 NestJS + Prisma，核心能力抽离在 packages/core 中复用。",
  },
  {
    id: "kb-api",
    title: "API 快速接入指南",
    source: "开发者文档",
    content:
      "后端服务默认监听 3001 端口，所有接口以 /api 为前缀，使用 Bearer Token 鉴权。\n" +
      "发起一次对话需要两步：先 POST /workspaces/:ws/runs 创建运行并传入用户消息，再 GET /runs/:id/events 以 SSE 订阅流式事件。\n" +
      "SSE 事件类型包含 run.started、agent.started、tool.called、tool.result、retrieval.result、token.usage、agent.message、run.completed。\n" +
      "工具调用遵循 OpenAI 兼容的 function calling 协议，模型可自主决定是否调用 get_weather、calculator、search_docs 等工具。\n" +
      "前端使用 Vite 代理将 /api 转发到 localhost:3001，本地开发时无需额外配置跨域。",
  },
  {
    id: "kb-db",
    title: "数据库连接超时排查",
    source: "内部 Wiki",
    content:
      "数据库连接超时通常由连接池耗尽或网络不通引起，首先检查连接池大小与等待队列配置。\n" +
      "确认安全组与防火墙已放行数据库端口（如 PostgreSQL 5432、MySQL 3306），并建议开启 TCP keepalive。\n" +
      "高并发场景下应配合连接池中间件（如 pgbouncer）使用，避免频繁建立短连接导致超时。\n" +
      "postgresql.conf 中 max_connections 默认 100，可按实例规格调整；同时关注 idle_in_transaction_session_timeout 防止长事务占满连接。\n" +
      "若使用云数据库，还需检查白名单是否包含应用服务器出口 IP，以及是否启用了 SSL 强制连接。",
  },
  {
    id: "kb-billing",
    title: "计费与成本管控",
    source: "治理文档",
    content:
      "成本限额在设置页的「成本限额」中配置，包含月度预算（monthlyLimit）与单运行 Token 上限（perRunTokenCap）。\n" +
      "当当月累计成本达到月度预算时，平台会硬阻断新的对话运行，返回 403 以避免超额。\n" +
      "告警阈值（alertThreshold）用于在企业用量接近上限时触发通知，便于提前介入。\n" +
      "每次运行结束会统计 promptTokens、completionTokens 与估算成本（costUsd），可在运行历史中查看。",
  },
  {
    id: "kb-approval",
    title: "审批流程说明",
    source: "治理文档",
    content:
      "审批策略在「审批策略」页配置，mode 支持 required（每次需人工通过）、auto（低于阈值自动通过）、manual（高于阈值转人工）。\n" +
      "当对话进入需审批状态时，前端会展示「通过 / 拒绝」按钮，调用 approve 或 reject 接口决定运行走向。\n" +
      "审批人邮箱（approverEmails）用于接收审批请求通知，便于在外部渠道处理待办。\n" +
      "若超时未审批，运行将在 15 分钟后自动取消，避免资源长期挂起。",
  },
  {
    id: "kb-faq",
    title: "常见问题 FAQ",
    source: "支持中心",
    content:
      "问：配置好 Provider 后 API Key 不显示怎么办？答：出于安全考虑 Key 以密文存储，页面仅显示「已保存」状态，留空提交即保留原值。\n" +
      "问：如何清除已配置的 Provider？答：在 Provider 页右上角点击「清除配置」，即可回退到 .env 中的默认配置。\n" +
      "问：启用该配置集有什么作用？答：开启表示页面配置优先生效；关闭则运行时忽略页面配置、回退使用 .env。\n" +
      "问：中文输入拼音未打完按回车就发送了？答：已在输入框屏蔽输入法合成中的回车事件，拼音选词阶段按回车不会发送。",
  },
];

/** 中文 CJK 范围 */
const CJK_RE = /[一-鿿]/g;
const WORD_RE = /[a-z0-9]+/g;

/** 极简 tokenize：英文/数字按词，中文按相邻字符 bigram（不依赖分词库） */
function tokenize(text: string): string[] {
  const lower = String(text || "").toLowerCase();
  const tokens: string[] = [];
  let m: RegExpExecArray | null;
  WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(lower))) tokens.push(m[0]);
  const cjkSegs = lower.match(CJK_RE) ? lower.match(/[一-鿿]+/g)! : [];
  for (const seg of cjkSegs) {
    for (let i = 0; i < seg.length - 1; i++) tokens.push(seg.slice(i, i + 2));
  }
  return tokens;
}

/** 词频向量 */
function toVec(tokens: string[]): Record<string, number> {
  const v: Record<string, number> = {};
  for (const t of tokens) v[t] = (v[t] || 0) + 1;
  return v;
}

/** 余弦相似度（遍历较短向量以提升效率） */
function cosine(a: Record<string, number>, b: Record<string, number>): number {
  const [small, large] = Object.keys(a).length <= Object.keys(b).length ? [a, b] : [b, a];
  let dot = 0;
  for (const k in small) if (large[k]) dot += small[k] * large[k];
  const na = Math.sqrt(Object.values(a).reduce((s, x) => s + x * x, 0));
  const nb = Math.sqrt(Object.values(b).reduce((s, x) => s + x * x, 0));
  if (!na || !nb) return 0;
  return dot / (na * nb);
}

interface IndexedChunk extends RetrievedChunk {
  _vec: Record<string, number>;
}

/** 预构建索引：每个文档按句子切 chunk，并缓存向量（模块加载时计算一次） */
const CHUNKS: IndexedChunk[] = (() => {
  const out: IndexedChunk[] = [];
  for (const doc of KNOWLEDGE_BASE) {
    const sentences = doc.content
      .split(/(?<=[。！？\n])/)
      .map((s) => s.trim())
      .filter(Boolean);
    sentences.forEach((s, i) => {
      out.push({
        id: `${doc.id}-c${i}`,
        title: doc.title,
        source: doc.source,
        content: s,
        score: 0,
        _vec: toVec(tokenize(`${doc.title} ${s}`)),
      });
    });
  }
  return out;
})();

/**
 * 外部知识库来源（由 knowledge 项目通过 api-key 提供对外检索 API）。
 * 配置优先级：运行时 setKnowledgeSource() > 环境变量 KNOWLEDGE_BASE_URL / KNOWLEDGE_API_KEY。
 * 这样 agent-platform 的「企业知识库检索」即可直接挂载 knowledge 项目作为生产级 RAG 底座。
 */
export interface KnowledgeSource {
  baseUrl: string;
  apiKey: string;
}
let externalSource: KnowledgeSource | null = null;
export function setKnowledgeSource(cfg: KnowledgeSource | null): void {
  externalSource = cfg;
}
export function getKnowledgeSource(): KnowledgeSource | null {
  return externalSource;
}
// 模块加载时尝试从环境变量引导（knowledge 项目签发的 api-key）
if (process.env.KNOWLEDGE_BASE_URL && process.env.KNOWLEDGE_API_KEY) {
  setKnowledgeSource({ baseUrl: process.env.KNOWLEDGE_BASE_URL, apiKey: process.env.KNOWLEDGE_API_KEY });
}

/**
 * 调用 knowledge 项目对外检索 API（POST /v1/retrieve，Bearer api-key）。
 * 返回字段与本地 RetrievedChunk 完全对齐（id / title / content / score / source），
 * 因此 search_docs 工具与前端 retrieval.result 渲染均无需改动。
 */
export async function retrieveExternal(query: string, topK: number, cfg: KnowledgeSource): Promise<RetrievedChunk[]> {
  const url = cfg.baseUrl.replace(/\/+$/, "") + "/v1/retrieve";
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ query, top_k: topK }),
  });
  if (!res.ok) throw new Error(`knowledge 检索失败 HTTP ${res.status}`);
  const data = (await res.json()) as unknown;
  const arr = Array.isArray(data) ? data : (((data as { results?: unknown[] })?.results ?? []) as unknown[]);
  return arr.slice(0, topK).map((d, i) => {
    const o = d as Record<string, unknown>;
    return {
      id: String(o.id ?? `k-${i}`),
      title: String(o.title ?? ""),
      content: String(o.content ?? ""),
      score: Number(o.score ?? 0),
      source: String(o.source ?? ""),
    };
  });
}

/**
 * 在知识库中检索与 query 最相关的文档片段。
 * 若已配置外部知识库（knowledge 项目），优先走外部检索；失败则回退本地 demo 检索，
 * 保证「企业知识库检索」在任意环境下都不会中断（也与前端 retrieval.result 渲染解耦）。
 * @param query 检索关键词 / 问题
 * @param topK 返回前 K 个片段
 * @param minScore 本地检索的最小相似度阈值（外部检索忽略）
 * @param external 显式指定的外部来源（不传则读全局配置）
 */
export async function retrieve(
  query: string,
  topK = 3,
  minScore = 0.04,
  external?: KnowledgeSource | null,
): Promise<RetrievedChunk[]> {
  const src = external ?? getKnowledgeSource();
  if (src) {
    try {
      return await retrieveExternal(query, topK, src);
    } catch (e) {
      console.warn("[knowledge] 外部检索失败，回退本地 demo 检索：", (e as Error)?.message ?? e);
    }
  }
  // 本地 demo 检索（字符 bigram + 词频向量 + 余弦相似度）
  const qv = toVec(tokenize(query));
  const scored = CHUNKS.map((c) => ({ ...c, score: Number(cosine(qv, c._vec).toFixed(4)) }))
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
  return scored.map(({ _vec, ...rest }) => rest);
}
