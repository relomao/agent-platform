import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from "class-validator";

// 说明：设置类接口设计为「部分更新」语义——前端可只传需要修改的字段，
// 未传字段沿用库内已有值（或默认值），因此除枚举/开关主键外其余字段均可选。

// ============ 成本限额 ============
export class SaveBillingDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyLimit?: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  perRunTokenCap?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  alertThreshold?: number;

  @IsOptional()
  @IsBoolean()
  hardLimit?: boolean;
}

// ============ 审批策略 ============
export class SaveApprovalDto {
  @IsOptional()
  @IsIn(["auto", "required", "manual"])
  mode?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  costThreshold?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  autoApproveBelow?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  approvers?: string[];
}

// ============ 通知设置 ============
export class SaveNotifyDto {
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsString()
  emailAddress?: string | null;

  // SMTP 发信配置（真实邮件发送所需）
  @IsOptional()
  @IsString()
  smtpHost?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort?: number;

  @IsOptional()
  @IsString()
  smtpUser?: string | null;

  @IsOptional()
  @IsString()
  smtpPass?: string | null;

  @IsOptional()
  @IsBoolean()
  smtpSecure?: boolean;

  @IsOptional()
  @IsString()
  fromAddress?: string | null;

  @IsOptional()
  @IsBoolean()
  webhookEnabled?: boolean;

  @IsOptional()
  @IsString()
  webhookUrl?: string | null;

  @IsOptional()
  @IsBoolean()
  onRunComplete?: boolean;

  @IsOptional()
  @IsBoolean()
  onRunFailed?: boolean;

  @IsOptional()
  @IsBoolean()
  onApprovalRequested?: boolean;

  @IsOptional()
  @IsBoolean()
  onRunLimited?: boolean;
}
