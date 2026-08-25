import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * 弱相关阈值。knowledge 的 /v1/retrieve 将 RRF 分数按 max 归一化到 (0,1]，
 * 最优命中 = 1.0。低于此值视为「弱相关」，在引用角标与来源卡上做黄色提示。
 * 该值偏前端展示，真正调参属于 knowledge 侧的 RRF/阈值固化（见 #12/#15）。
 */
export const WEAK_SCORE = 0.5;
/** 单条超过该字数的助手/用户消息默认折叠 */
export const FOLD_CHARS = 1200;
/** 轻量虚拟滚动：消息超过该数量时折叠早期消息（点击展开全部） */
export const EARLY_LIMIT = 40;

/** 工具/检索结果预览：过长截断，避免撑破卡片 */
export function previewResult(r: unknown): string {
  const s = typeof r === "string" ? r : JSON.stringify(r);
  return s.length > 140 ? s.slice(0, 140) + "…" : s;
}

/** Markdown 渲染的轻量组件样式（代码块/行内码/链接） */
export const mdComponents = {
  code: (props: any) => {
    const { node, ...rest } = props;
    return <code className="rounded bg-zinc-800 px-1 py-0.5 text-[12px]" {...rest} />;
  },
  pre: (props: any) => {
    const { node, ...rest } = props;
    return <pre className="rounded bg-zinc-900 border border-line p-2 overflow-x-auto text-[12px] my-1" {...rest} />;
  },
  a: (props: any) => {
    const { node, ...rest } = props;
    return <a className="text-indigo-300 underline" target="_blank" rel="noreferrer" {...rest} />;
  },
};

/** 三个跳动的圆点：在首个 token 到达前作为"思考中"指示，覆盖路由与专家决策两段死等 */
export function Dots() {
  return (
    <span className="inline-flex items-center gap-1 text-indigo-400">
      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "0ms" }} />
      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "150ms" }} />
      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: "300ms" }} />
    </span>
  );
}

export { ReactMarkdown, remarkGfm };
