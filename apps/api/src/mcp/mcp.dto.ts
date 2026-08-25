import { IsArray, IsBoolean, IsEnum, IsOptional, IsString } from "class-validator";

export class CreateMcpServerDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsEnum(["http", "sse", "stdio"])
  transport?: "http" | "sse" | "stdio";

  /** 远程型(http/sse)必填；stdio 可空 */
  @IsOptional()
  @IsString()
  url?: string;

  /** 本地型(stdio)必填：可执行命令 */
  @IsOptional()
  @IsString()
  command?: string;

  /** 本地型(stdio)参数 */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  args?: string[];

  @IsOptional()
  @IsEnum(["none", "bearer", "header"])
  authType?: "none" | "bearer" | "header";

  /** 明文密钥（仅入站，服务端加密存储；bearer 用 Authorization: Bearer <secret>） */
  @IsOptional()
  @IsString()
  secret?: string;

  /** 远程型静态请求头（如 header 鉴权），以对象传入，服务端加密存储 */
  @IsOptional()
  headers?: Record<string, string>;

  /** 本地型(stdio)环境变量，以对象传入，服务端加密存储 */
  @IsOptional()
  env?: Record<string, string>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /** false = 该 Server 工具视为写操作，走高风险审批门控 */
  @IsOptional()
  @IsBoolean()
  readOnlyHint?: boolean;

  /** 工具名前缀；为空时自动取 sanitize(server.name)，前缀始终施加 */
  @IsOptional()
  @IsString()
  toolNamePrefix?: string;
}

export class UpdateMcpServerDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEnum(["http", "sse", "stdio"])
  transport?: "http" | "sse" | "stdio";

  @IsOptional()
  @IsString()
  url?: string;

  @IsOptional()
  @IsString()
  command?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  args?: string[];

  @IsOptional()
  @IsEnum(["none", "bearer", "header"])
  authType?: "none" | "bearer" | "header";

  @IsOptional()
  @IsString()
  secret?: string;

  @IsOptional()
  headers?: Record<string, string>;

  @IsOptional()
  env?: Record<string, string>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  readOnlyHint?: boolean;

  @IsOptional()
  @IsString()
  toolNamePrefix?: string;
}
