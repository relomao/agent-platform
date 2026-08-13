import { Injectable, Logger } from "@nestjs/common";
import * as nodemailer from "nodemailer";
import { ApiException } from "@agent-platform/core";
import { PrismaService } from "../prisma/prisma.service";

export type NotifyEvent = "run.completed" | "run.failed" | "approval_requested" | "run.limited";

@Injectable()
export class NotifierService {
  private readonly logger = new Logger(NotifierService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 按工作空间通知配置，向启用渠道外发事件（不阻塞运行调度） */
  async send(workspaceId: string, event: NotifyEvent, payload: Record<string, unknown>) {
    const cfg = await this.prisma.notificationConfig.findUnique({ where: { workspaceId } });
    if (!cfg) return;
    if (event === "run.completed" && !cfg.onRunComplete) return;
    if (event === "run.failed" && !cfg.onRunFailed) return;
    if (event === "approval_requested" && !cfg.onApprovalRequested) return;
    if (event === "run.limited" && !cfg.onRunLimited) return;

    const body = JSON.stringify({ event, workspaceId, timestamp: new Date().toISOString(), ...payload });

    if (cfg.webhookEnabled && cfg.webhookUrl) {
      try {
        await fetch(cfg.webhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
      } catch (e) {
        this.logger.warn(`Webhook 发送失败 (${event}): ${String(e)}`);
      }
    }

    if (cfg.emailEnabled && cfg.emailAddress) {
      // 真实邮件发送：需配置 SMTP；未配置完整时仅记录日志，不阻塞运行
      await this.sendEmail(cfg, event, body).catch((e) =>
        this.logger.warn(`邮件发送失败 (${event}): ${String(e)}`),
      );
    }
  }

  /** 发送测试邮件，用于校验 SMTP 配置是否正确 */
  async testEmail(workspaceId: string): Promise<{ ok: boolean }> {
    const cfg = await this.prisma.notificationConfig.findUnique({ where: { workspaceId } });
    if (!cfg) throw new ApiException("NOTIFY_NOT_FOUND", "通知配置不存在，请先保存", 404);
    if (!cfg.emailEnabled) throw new ApiException("SMTP_DISABLED", "邮件通知未启用，请先在通知设置中开启邮件通知", 400);
    if (!cfg.emailAddress) throw new ApiException("SMTP_NO_RECIPIENT", "未填写接收邮箱", 400);
    try {
      await this.sendEmail(
        cfg,
        "test",
        `这是一封来自 Agent Platform 的测试邮件。\n时间：${new Date().toISOString()}\n如果你收到这封邮件，说明 SMTP 配置正确。`,
      );
    } catch (e: any) {
      throw new ApiException("SMTP_SEND_FAILED", "邮件发送失败：" + (e?.message ?? String(e)), 502);
    }
    return { ok: true };
  }

  /** 通过 SMTP 真实发送邮件（nodemailer）。SMTP 不完整时仅告警不抛错。 */
  private async sendEmail(
    cfg: {
      smtpHost: string | null;
      smtpPort: number;
      smtpUser: string | null;
      smtpPass: string | null;
      smtpSecure: boolean;
      fromAddress: string | null;
      emailAddress: string | null;
    },
    event: string,
    text: string,
  ) {
    if (!cfg.smtpHost || !cfg.smtpUser || !cfg.smtpPass || !cfg.emailAddress) {
      this.logger.warn(`[email] 工作空间 ${cfg.emailAddress ?? "?"} 的 SMTP 未完整配置，跳过发送（事件 ${event}）`);
      return;
    }
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort || 465,
      secure: cfg.smtpSecure ?? true,
      auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
    });
    await transporter.sendMail({
      from: cfg.fromAddress || cfg.smtpUser,
      to: cfg.emailAddress,
      subject: `[Agent Platform] ${this.titleFor(event)}`,
      text,
    });
    this.logger.log(`[email→${cfg.emailAddress}] 已发送事件 ${event}`);
  }

  /** 事件 → 邮件主题中文标题（让通知更易读） */
  private titleFor(event: string): string {
    switch (event) {
      case "run.completed":
        return "运行完成";
      case "run.failed":
        return "运行失败";
      case "run.limited":
        return "运行触发上限已中止";
      case "approval_requested":
        return "需要人工审批";
      case "test":
        return "测试邮件";
      default:
        return event;
    }
  }
}
