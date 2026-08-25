import { IsIn, IsOptional, IsString, MinLength } from "class-validator";

export class CreateRunDto {
  @IsString()
  @MinLength(1)
  message!: string;

  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsOptional()
  @IsString()
  model?: string;
}

/** Phase 2 工具级审批决策 */
export class DecideToolApprovalDto {
  @IsIn(["approve", "reject"])
  decision!: "approve" | "reject";
}
