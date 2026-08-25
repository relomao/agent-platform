import { create } from "zustand";

/** 单条检索引用（来自 retrieval.result 事件），用于可信提示与证据链 */
export interface Citation {
  id: string;
  title: string;
  content: string;
  score: number;
  source: string;
}

/** 一次对话中的单条消息（用户 / 助手） */
export interface Turn {
  role: "user" | "assistant";
  content: string;
  tools?: string[];
  docs?: number;
  /** 检索结果引用（来自 retrieval.result 事件） */
  citations?: Citation[];
  /** 本次运行检索返回 0 篇：回答未基于检索证据，需提示用户 */
  noEvidence?: boolean;
  /** agent.ask 反问：本轮需用户补充信息，渲染内联表单（Q3） */
  ask?: {
    agent: string;
    question: string;
    fields?: Array<{ key: string; label: string; type: "text" | "select"; options?: string[] }>;
  };
  toolResults?: Array<{ tool: string; result: unknown }>;
  /** Q5 工具失败 / 超时：标红展示 + 提供重试 / 换模型按钮 */
  failedTools?: Array<{ tool: string; error: string; kind: "timeout" | "error"; retriable: boolean }>;
  /** Q7 阶段进度：路由→检索→工具→生成 的可视化阶段 */
  stages?: Array<{ stage: string; label: string; status: "active" | "done" }>;
  agent?: string;
  /** Q4：该气泡对应的 runId，用于「运行详情」跳转 */
  runId?: string;
}

/** 每个工作空间独立的对话切片（支持多标签 / 多会话复用） */
export interface ChatSlice {
  turns: Turn[];
  sessionId: string | null;
  busy: boolean;
  status: string;
  disconnected: boolean;
  awaitingApproval: boolean;
  awaitingAsk: boolean;
  askForm: Record<string, string>;
  costWarn: { usedPercent: number; estimatedCostUsd: number; monthlyLimitUsd: number } | null;
  toolApproval: { tool: string; reason: string } | null;
  guidance: { suggestions: string[]; canHandoff: boolean; notifyOnRecovery: boolean } | null;
}

function emptySlice(): ChatSlice {
  return {
    turns: [],
    sessionId: null,
    busy: false,
    status: "",
    disconnected: false,
    awaitingApproval: false,
    awaitingAsk: false,
    askForm: {},
    costWarn: null,
    toolApproval: null,
    guidance: null,
  };
}

interface ChatStore {
  slices: Record<string, ChatSlice>;
  /** 确保某工作空间存在切片（首次访问时惰性初始化） */
  ensure: (ws: string) => void;
  setTurns: (ws: string, t: Turn[] | ((prev: Turn[]) => Turn[])) => void;
  patchTurn: (ws: string, idx: number, p: Partial<Turn>) => void;
  setField: <K extends keyof ChatSlice>(ws: string, key: K, val: ChatSlice[K]) => void;
  resetWs: (ws: string) => void;
}

export const useChatStore = create<ChatStore>((set, get) => ({
  slices: {},
  ensure: (ws) => {
    if (!get().slices[ws]) {
      set((s) => ({ slices: { ...s.slices, [ws]: emptySlice() } }));
    }
  },
  setTurns: (ws, t) =>
    set((s) => {
      const prev = s.slices[ws] ?? emptySlice();
      const next = typeof t === "function" ? (t as (p: Turn[]) => Turn[])(prev.turns) : t;
      return { slices: { ...s.slices, [ws]: { ...prev, turns: next } } };
    }),
  patchTurn: (ws, idx, p) =>
    set((s) => {
      const prev = s.slices[ws] ?? emptySlice();
      const turns = prev.turns.map((x, i) => (i === idx ? { ...x, ...p } : x));
      return { slices: { ...s.slices, [ws]: { ...prev, turns } } };
    }),
  setField: (ws, key, val) =>
    set((s) => {
      const prev = s.slices[ws] ?? emptySlice();
      return { slices: { ...s.slices, [ws]: { ...prev, [key]: val } } };
    }),
  resetWs: (ws) =>
    set((s) => ({ slices: { ...s.slices, [ws]: emptySlice() } })),
}));
