/**
 * Agent Worker（Phase 5 占位）
 * ---------------------------------------------------------------
 * 当前 MVP 的单 Agent 运行器已在 apps/api 的 Chat 模块内联实现（见 chat/runner.service.ts），
 * 直接通过 SSE 把事件推给前端，满足「流式运行 + Tool Calling + RAG」的第一优先级目标。
 *
 * 后续（PROJECT_.md Phase 5+）将把编排迁移到这里：
 *   1. 用 LangGraph.js 定义 Supervisor 多 Agent 图（Router/Retriever/Tool/Analyst/Writer/Reviewer）
 *   2. 通过 Redis + BullMQ 接收来自 API 的 Run 任务
 *   3. 消费 ProviderConfig（页面 > .env）调用 LLM
 *   4. 把 AgentStreamEvent 写入 Redis Stream / Postgres，供 API 的 SSE 订阅
 *
 * 这样 API 只负责「接收请求 + SSE 推流」，Worker 负责「真正执行」，职责分离、可水平扩展。
 */
import { resolveProvider } from "@agent-platform/core";

// eslint-disable-next-line no-console
console.log("[worker] 占位模式：编排逻辑当前在 apps/api 内联运行。");
console.log("[worker] 后续将在此接入 LangGraph.js + BullMQ，并使用 resolveProvider() 解析模型配置。");

void resolveProvider; // 示例：运行时通过此函数解析「页面 > .env」优先级
