"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProviderConfigSchema = exports.ProviderEnum = exports.PROVIDER_KEYS = exports.PROVIDER_PRESETS = void 0;
exports.resolveField = resolveField;
exports.resolveProvider = resolveProvider;
const zod_1 = require("zod");
/**
 * Provider 预设：切换类型时自动填充默认 Base URL / 模型。
 * 注意：仅在页面该字段为空时才自动填充，避免覆盖用户已配置的覆盖值。
 */
exports.PROVIDER_PRESETS = {
    openai: { label: "OpenAI", defaultBaseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o" },
    deepseek: { label: "DeepSeek", defaultBaseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat" },
    anthropic: { label: "Anthropic", defaultBaseUrl: "https://api.anthropic.com", defaultModel: "claude-3-5-sonnet-latest" },
    qwen: { label: "通义千问", defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-max" },
    azure: { label: "Azure OpenAI", defaultBaseUrl: "https://{resource}.openai.azure.com", defaultModel: "gpt-4o" },
    custom: { label: "自定义", defaultBaseUrl: "", defaultModel: "" },
};
exports.PROVIDER_KEYS = ["openai", "deepseek", "anthropic", "qwen", "azure", "custom"];
exports.ProviderEnum = zod_1.z.enum(exports.PROVIDER_KEYS);
/** 页面级配置（可空 → 回退 .env）。这是前端表单 / API 保存的载荷。 */
exports.ProviderConfigSchema = zod_1.z.object({
    id: zod_1.z.string().optional(),
    name: zod_1.z.string().min(1, "请填写配置集名称"),
    provider: exports.ProviderEnum,
    baseUrl: zod_1.z.string().url("Base URL 格式不正确").or(zod_1.z.literal("")).optional(),
    apiKey: zod_1.z.string().optional(),
    model: zod_1.z.string().optional(),
    organizationId: zod_1.z.string().optional(),
    temperature: zod_1.z.number().min(0).max(2),
    maxTokens: zod_1.z.number().int().min(1).max(256000),
    enabled: zod_1.z.boolean(),
});
/**
 * 核心优先级解析（字段级，独立判定）：
 *   页面有值 → 采用页面值，source = "page"
 *   页面为空 → 采用 .env，source = "env"
 * 前后端共用同一函数，保证解析一致。
 */
function resolveField(pageVal, envVal) {
    if (pageVal !== undefined && pageVal !== null && pageVal !== "") {
        return { value: pageVal, source: "page" };
    }
    return { value: envVal, source: "env" };
}
function resolveProvider(page, env) {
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
