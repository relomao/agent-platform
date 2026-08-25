import { z } from "zod";

/**
 * Provider 预设：切换类型时自动填充默认 Base URL / 模型。
 * 注意：仅在页面该字段为空时才自动填充，避免覆盖用户已配置的覆盖值。
 */
export const PROVIDER_PRESETS = {
  openai: { label: "OpenAI", defaultBaseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o" },
  deepseek: { label: "DeepSeek", defaultBaseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat" },
  anthropic: { label: "Anthropic", defaultBaseUrl: "https://api.anthropic.com", defaultModel: "claude-3-5-sonnet-latest" },
  qwen: { label: "通义千问", defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-max" },
  azure: { label: "Azure OpenAI", defaultBaseUrl: "https://{resource}.openai.azure.com", defaultModel: "gpt-4o" },
  custom: { label: "自定义", defaultBaseUrl: "", defaultModel: "" },
} as const;

export const PROVIDER_KEYS = ["openai", "deepseek", "anthropic", "qwen", "azure", "custom"] as const;

export const ProviderEnum = z.enum(PROVIDER_KEYS);
export type ProviderType = z.infer<typeof ProviderEnum>;

/** 页面级配置（可空 → 回退 .env）。这是前端表单 / API 保存的载荷。 */
export const ProviderConfigSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1, "请填写配置集名称"),
  provider: ProviderEnum,
  baseUrl: z.string().url("Base URL 格式不正确").or(z.literal("")).optional(),
  apiKey: z.string().optional(),
  model: z.string().optional(),
  organizationId: z.string().optional(),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(1).max(256000),
  enabled: z.boolean(),
});
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

/** 后端 GET 返回的完整视图：页面已存配置（可能部分为空）+ .env 只读快照 */
export interface ProviderConfigView {
  page: Partial<ProviderConfig> & { hasApiKey?: boolean };
  env: {
    baseUrl?: string;
    apiKeyMasked?: string; // .env 密钥只返回脱敏占位，绝不返回明文
    model?: string;
  };
}

export type ResolvedSource = "page" | "env";

/**
 * 核心优先级解析（字段级，独立判定）：
 *   页面有值 → 采用页面值，source = "page"
 *   页面为空 → 采用 .env，source = "env"
 * 前后端共用同一函数，保证解析一致。
 */
export function resolveField<T>(
  pageVal: T | undefined | null | "",
  envVal: T | undefined,
): { value: T | undefined; source: ResolvedSource } {
  if (pageVal !== undefined && pageVal !== null && pageVal !== "") {
    return { value: pageVal, source: "page" };
  }
  return { value: envVal, source: "env" };
}

/** 将多个字段解析为“生效配置”，供运行时使用（页面 > .env） */
export interface ResolvedProvider {
  baseUrl: string;
  apiKey: string; // 明文（来自 page 或运行时解密后的 env），仅在服务端内存中使用
  model: string;
  /** 厂商类型（openai/deepseek/qwen/anthropic/azure/custom）。用于 provider 层归一工具调用解析；缺省按 OpenAI 兼容处理。 */
  provider?: string;
  source: { baseUrl: ResolvedSource; apiKey: ResolvedSource; model: ResolvedSource };
}

export function resolveProvider(
  page: Partial<ProviderConfig>,
  env: { baseUrl?: string; apiKey?: string; model?: string },
): ResolvedProvider {
  const baseUrl = resolveField(page.baseUrl, env.baseUrl);
  const apiKey = resolveField(page.apiKey, env.apiKey);
  const model = resolveField(page.model, env.model);
  return {
    baseUrl: baseUrl.value ?? "",
    apiKey: apiKey.value ?? "",
    model: model.value ?? "",
    source: { baseUrl: baseUrl.source, apiKey: apiKey.source, model: model.source },
  };
}
