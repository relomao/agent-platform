import { NestFactory } from "@nestjs/core";
import { Logger } from "@nestjs/common";
import { WorkerModule } from "./worker.module";

/**
 * 独立 Worker 进程入口。
 * 与 API（main.ts，HTTP + SSE）完全分离：本进程只消费 RunJob 队列并执 LangGraph 执行图。
 * 启动方式：pnpm worker（见 package.json 的 worker 脚本）。
 */
async function bootstrap() {
  const logger = new Logger("WorkerBootstrap");
  // 单个运行抛出的未捕获异常不应拖垮整个 Worker 进程：记录并继续
  process.on("uncaughtException", (e) => logger.error("uncaughtException: " + String(e?.message ?? e)));
  process.on("unhandledRejection", (e) => logger.error("unhandledRejection: " + String((e as any)?.message ?? e)));
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ["log", "warn", "error"] });
  await app.init();
  logger.log("Worker 应用已初始化，开始消费任务队列。");
}

bootstrap().catch((e) => {
  // 启动失败直接退出，由进程管理器/容器重启
  // eslint-disable-next-line no-console
  console.error("Worker 启动失败:", e);
  process.exit(1);
});
