import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SaveBillingDto, SaveApprovalDto, SaveNotifyDto } from "./settings.dto";

export interface BillingView {
  monthlyLimit: number;
  currency: string;
  perRunTokenCap: number;
  alertThreshold: number;
  hardLimit: boolean;
}

export interface ApprovalView {
  mode: "auto" | "required" | "manual";
  costThreshold: number;
  autoApproveBelow: number;
  approvers: string[];
}

export interface NotifyView {
  emailEnabled: boolean;
  emailAddress: string | null;
  smtpHost: string | null;
  smtpPort: number;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpSecure: boolean;
  fromAddress: string | null;
  webhookEnabled: boolean;
  webhookUrl: string | null;
  onRunComplete: boolean;
  onRunFailed: boolean;
  onApprovalRequested: boolean;
  onRunLimited: boolean;
}

const BILLING_DEFAULTS: BillingView = {
  monthlyLimit: 0,
  currency: "CNY",
  perRunTokenCap: 0,
  alertThreshold: 0.8,
  hardLimit: false,
};

const APPROVAL_DEFAULTS: ApprovalView = {
  mode: "auto",
  costThreshold: 0,
  autoApproveBelow: 0,
  approvers: [],
};

const NOTIFY_DEFAULTS: NotifyView = {
  emailEnabled: false,
  emailAddress: null,
  smtpHost: null,
  smtpPort: 465,
  smtpUser: null,
  smtpPass: null,
  smtpSecure: true,
  fromAddress: null,
  webhookEnabled: false,
  webhookUrl: null,
  onRunComplete: true,
  onRunFailed: true,
  onApprovalRequested: true,
  onRunLimited: true,
};

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- 成本限额 ----
  async getBilling(workspaceId: string): Promise<BillingView> {
    const cfg = await this.prisma.billingConfig.findUnique({ where: { workspaceId } });
    return cfg
      ? {
          monthlyLimit: cfg.monthlyLimit,
          currency: cfg.currency,
          perRunTokenCap: cfg.perRunTokenCap,
          alertThreshold: cfg.alertThreshold,
          hardLimit: cfg.hardLimit,
        }
      : { ...BILLING_DEFAULTS };
  }

  async saveBilling(workspaceId: string, dto: SaveBillingDto): Promise<BillingView> {
    // 部分更新：未传字段沿用库内已有值或默认值
    const existing = await this.prisma.billingConfig.findUnique({ where: { workspaceId } });
    const monthlyLimit = dto.monthlyLimit ?? existing?.monthlyLimit ?? BILLING_DEFAULTS.monthlyLimit;
    const currency = dto.currency ?? existing?.currency ?? BILLING_DEFAULTS.currency;
    const perRunTokenCap = dto.perRunTokenCap ?? existing?.perRunTokenCap ?? BILLING_DEFAULTS.perRunTokenCap;
    const alertThreshold = dto.alertThreshold ?? existing?.alertThreshold ?? BILLING_DEFAULTS.alertThreshold;
    const hardLimit = dto.hardLimit ?? existing?.hardLimit ?? BILLING_DEFAULTS.hardLimit;
    await this.prisma.billingConfig.upsert({
      where: { workspaceId },
      create: { workspaceId, monthlyLimit, currency, perRunTokenCap, alertThreshold, hardLimit },
      update: { monthlyLimit, currency, perRunTokenCap, alertThreshold, hardLimit },
    });
    return this.getBilling(workspaceId);
  }

  // ---- 审批策略 ----
  async getApproval(workspaceId: string): Promise<ApprovalView> {
    const cfg = await this.prisma.approvalPolicy.findUnique({ where: { workspaceId } });
    return cfg
      ? {
          mode: cfg.mode as ApprovalView["mode"],
          costThreshold: cfg.costThreshold,
          autoApproveBelow: cfg.autoApproveBelow,
          approvers: Array.isArray(cfg.approvers) ? (cfg.approvers as string[]) : [],
        }
      : { ...APPROVAL_DEFAULTS };
  }

  async saveApproval(workspaceId: string, dto: SaveApprovalDto): Promise<ApprovalView> {
    // 部分更新：未传字段沿用库内已有值或默认值
    const existing = await this.prisma.approvalPolicy.findUnique({ where: { workspaceId } });
    const mode = (dto.mode ?? existing?.mode ?? APPROVAL_DEFAULTS.mode) as ApprovalView["mode"];
    const costThreshold = dto.costThreshold ?? existing?.costThreshold ?? APPROVAL_DEFAULTS.costThreshold;
    const autoApproveBelow = dto.autoApproveBelow ?? existing?.autoApproveBelow ?? APPROVAL_DEFAULTS.autoApproveBelow;
    const approvers = dto.approvers ?? existing?.approvers ?? APPROVAL_DEFAULTS.approvers;
    await this.prisma.approvalPolicy.upsert({
      where: { workspaceId },
      create: { workspaceId, mode, costThreshold, autoApproveBelow, approvers },
      update: { mode, costThreshold, autoApproveBelow, approvers },
    });
    return this.getApproval(workspaceId);
  }

  // ---- 通知设置 ----
  async getNotify(workspaceId: string): Promise<NotifyView> {
    const cfg = await this.prisma.notificationConfig.findUnique({ where: { workspaceId } });
    return cfg
      ? {
          emailEnabled: cfg.emailEnabled,
          emailAddress: cfg.emailAddress,
          smtpHost: cfg.smtpHost,
          smtpPort: cfg.smtpPort,
          smtpUser: cfg.smtpUser,
          smtpPass: cfg.smtpPass,
          smtpSecure: cfg.smtpSecure,
          fromAddress: cfg.fromAddress,
          webhookEnabled: cfg.webhookEnabled,
          webhookUrl: cfg.webhookUrl,
          onRunComplete: cfg.onRunComplete,
          onRunFailed: cfg.onRunFailed,
          onApprovalRequested: cfg.onApprovalRequested,
          onRunLimited: cfg.onRunLimited,
        }
      : { ...NOTIFY_DEFAULTS };
  }

  async saveNotify(workspaceId: string, dto: SaveNotifyDto): Promise<NotifyView> {
    // 部分更新：未传字段沿用库内已有值或默认值
    const existing = await this.prisma.notificationConfig.findUnique({ where: { workspaceId } });
    const emailEnabled = dto.emailEnabled ?? existing?.emailEnabled ?? NOTIFY_DEFAULTS.emailEnabled;
    const emailAddress = dto.emailAddress ?? existing?.emailAddress ?? NOTIFY_DEFAULTS.emailAddress;
    const smtpHost = dto.smtpHost ?? existing?.smtpHost ?? NOTIFY_DEFAULTS.smtpHost;
    const smtpPort = dto.smtpPort ?? existing?.smtpPort ?? NOTIFY_DEFAULTS.smtpPort;
    const smtpUser = dto.smtpUser ?? existing?.smtpUser ?? NOTIFY_DEFAULTS.smtpUser;
    const smtpPass = dto.smtpPass ?? existing?.smtpPass ?? NOTIFY_DEFAULTS.smtpPass;
    const smtpSecure = dto.smtpSecure ?? existing?.smtpSecure ?? NOTIFY_DEFAULTS.smtpSecure;
    const fromAddress = dto.fromAddress ?? existing?.fromAddress ?? NOTIFY_DEFAULTS.fromAddress;
    const webhookEnabled = dto.webhookEnabled ?? existing?.webhookEnabled ?? NOTIFY_DEFAULTS.webhookEnabled;
    const webhookUrl = dto.webhookUrl ?? existing?.webhookUrl ?? NOTIFY_DEFAULTS.webhookUrl;
    const onRunComplete = dto.onRunComplete ?? existing?.onRunComplete ?? NOTIFY_DEFAULTS.onRunComplete;
    const onRunFailed = dto.onRunFailed ?? existing?.onRunFailed ?? NOTIFY_DEFAULTS.onRunFailed;
    const onApprovalRequested = dto.onApprovalRequested ?? existing?.onApprovalRequested ?? NOTIFY_DEFAULTS.onApprovalRequested;
    const onRunLimited = dto.onRunLimited ?? existing?.onRunLimited ?? NOTIFY_DEFAULTS.onRunLimited;
    await this.prisma.notificationConfig.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        emailEnabled,
        emailAddress,
        smtpHost,
        smtpPort,
        smtpUser,
        smtpPass,
        smtpSecure,
        fromAddress,
        webhookEnabled,
        webhookUrl,
        onRunComplete,
        onRunFailed,
        onApprovalRequested,
        onRunLimited,
      },
      update: {
        emailEnabled,
        emailAddress,
        smtpHost,
        smtpPort,
        smtpUser,
        smtpPass,
        smtpSecure,
        fromAddress,
        webhookEnabled,
        webhookUrl,
        onRunComplete,
        onRunFailed,
        onApprovalRequested,
        onRunLimited,
      },
    });
    return this.getNotify(workspaceId);
  }
}
