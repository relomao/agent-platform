import { IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, Min, MinLength } from "class-validator";

export class SaveAgentDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsString()
  @MinLength(1)
  systemPrompt!: string;

  /** 绑定到该专家的工具名列表（对应 TOOL_DEFINITIONS 中的 function.name） */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tools?: string[];

  @IsOptional()
  @IsString()
  model?: string | null;

  @IsNumber()
  @Min(0)
  @Max(2)
  temperature!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  color?: string | null;

  /** 绑定的模型配置集名（ProviderConfig.name）；留空 = 跟随工作空间激活集 */
  @IsOptional()
  @IsString()
  providerConfigName?: string | null;
}
