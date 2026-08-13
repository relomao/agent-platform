import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import { ZodError } from "zod";
import { ApiException, apiError } from "@agent-platform/core";

type ResLike = { status(code: number): ResLike; json(body: unknown): void };

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse() as ResLike;

    if (exception instanceof ApiException) {
      return res.status(exception.status).json(apiError(exception.code, exception.message, exception.details));
    }
    if (exception instanceof ZodError) {
      return res.status(400).json(apiError("VALIDATION_ERROR", "参数校验失败", exception.flatten()));
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message = typeof body === "string" ? body : (body as any)?.message ?? exception.message;
      return res.status(status).json(apiError("HTTP_" + status, Array.isArray(message) ? message.join(", ") : message));
    }
    // eslint-disable-next-line no-console
    console.error("[Unhandled]", exception);
    return res.status(500).json(apiError("INTERNAL", "服务器内部错误"));
  }
}
