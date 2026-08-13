import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, Min, MinLength } from "class-validator";
import { PROVIDER_KEYS } from "@agent-platform/core";

export class SaveProviderConfigDto {
  @IsString()
  @MinLength(1)
  name!: string;

  /** 重命名场景：传旧集名，服务端会把该集改名为 name，并同步修正激活集/Agent 绑定引用 */
  @IsOptional()
  @IsString()
  originalName?: string;

  @IsIn(PROVIDER_KEYS as readonly string[])
  provider!: string;

  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsOptional()
  @IsString()
  apiKey?: string; // 明文仅在请求中传输一次，落库即加密

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  organizationId?: string;

  @IsNumber()
  @Min(0)
  @Max(2)
  temperature!: number;

  @IsInt()
  @Min(1)
  @Max(256000)
  maxTokens!: number;

  @IsBoolean()
  enabled!: boolean;
}

/** 切换工作空间当前激活的配置集 */
export class SetActiveProviderConfigDto {
  @IsString()
  @MinLength(1)
  name!: string;
}
