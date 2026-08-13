import type { ToolDef } from "./tools";

/**
 * 可配置的真实 HTTP 工具定义。
 * 运行器会通过 executeHttpTool 发起真实网络请求，无需任何代码改动即可接入外部 API。
 */
export interface HttpToolDef extends ToolDef {
  /** 标记为 HTTP 工具，执行器将发起真实请求 */
  kind: "http";
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  /** 请求 URL，支持 {param} 占位（取自变量入参，自动 URL 编码） */
  url: string;
  /** 静态请求头（如 Content-Type / Authorization） */
  headers?: Record<string, string>;
  /** POST/PUT 请求体模板，支持 {param} 占位（不编码，按原值注入） */
  bodyTemplate?: string;
  /** 从响应 JSON 提取有效结果的 dot-path；若命中数组则取首个元素 */
  resultPath?: string;
  /**
   * 标记为检索类工具：响应数组将被映射为 retrieval 文档并触发 retrieval.result 事件。
   * 后续接入真实 RAG 时，把 search_docs 改成此类 HTTP 工具（isRetrieval: true）即可，runner 无需改动。
   */
  isRetrieval?: boolean;
}

/**
 * 可配置的真实 HTTP 工具注册表。
 * 新增工具只需在此声明（method / url / 参数映射），运行器会自动发起真实请求。
 *
 * 示例 get_weather 调用 wttr.in 公开接口（无需密钥），用于验证端到端真实外网调用。
 */
export const HTTP_TOOL_DEFINITIONS: HttpToolDef[] = [
  {
    name: "get_weather",
    description:
      "获取指定城市的实时天气，包括温度、天气状况、风速、湿度等。当用户询问天气、气温、是否下雨、适合穿衣等相关问题时使用。",
    parameters: {
      type: "object",
      properties: {
        city: { type: "string", description: "城市名（中文或英文均可），如 北京 / Shanghai / Tokyo" },
      },
      required: ["city"],
    },
    kind: "http",
    method: "GET",
    url: "https://wttr.in/{city}?format=j1&lang=zh",
    resultPath: "current_condition.0",
  },

  {
    name: "translate_text",
    description:
      "将文本从一种语言翻译成另一种语言。当用户需要翻译句子、单词，或明确要求把某段文字翻译成某某语言时使用。",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "需要翻译的原文" },
        from: { type: "string", description: "源语言代码，如 en / zh / ja / fr" },
        to: { type: "string", description: "目标语言代码，如 en / zh / ja / fr" },
      },
      required: ["text", "from", "to"],
    },
    kind: "http",
    method: "GET",
    url: "https://api.mymemory.translated.net/get?q={text}&langpair={from}|{to}",
    resultPath: "responseData.translatedText",
  },

  {
    name: "get_github_user",
    description:
      "查询 GitHub 用户公开信息，包括简介、粉丝数、公开仓库数、所在地等。当用户想了解某个 GitHub 账号、开发者时使用。",
    parameters: {
      type: "object",
      properties: {
        username: { type: "string", description: "GitHub 用户名，如 octocat / torvalds" },
      },
      required: ["username"],
    },
    kind: "http",
    method: "GET",
    url: "https://api.github.com/users/{username}",
    headers: { "user-agent": "agent-platform-demo" },
  },

  {
    name: "get_cat_fact",
    description: "获取一条关于猫的趣味冷知识（英文）。当用户想要轻松有趣的冷知识、或测试趣味工具时调用。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    kind: "http",
    method: "GET",
    url: "https://catfact.ninja/fact",
    resultPath: "fact",
  },

  // —— 后续接入真实 RAG 时，把 search_docs 替换为此类 HTTP 工具即可（保留 isRetrieval）——
  // {
  //   name: "search_docs",
  //   description: "在企业知识库中检索相关文档片段，用于回答需要内部资料支撑的问题。",
  //   parameters: {
  //     type: "object",
  //     properties: { query: { type: "string", description: "检索关键词" } },
  //     required: ["query"],
  //   },
  //   kind: "http",
  //   method: "POST",
  //   url: "https://your-rag-endpoint/v1/retrieve",
  //   headers: { "content-type": "application/json", authorization: "Bearer ${RAG_API_KEY}" },
  //   bodyTemplate: '{"query":"{query}","top_k":3}',
  //   isRetrieval: true,
  // },
];
