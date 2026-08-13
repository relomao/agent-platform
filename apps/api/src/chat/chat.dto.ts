import { IsOptional, IsString, MinLength } from "class-validator";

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
