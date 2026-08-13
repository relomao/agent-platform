// 显式具名再导出：避免 `export *` 经 tsc 编译为 __exportStar 后，
// Rollup 在构建 Web 时无法静态识别具名导出（导致 resolveField 等报 "is not exported"）。
// 这里把各子模块的全部导出逐一列出，确保 API（tsc）与 Web（Rollup）两端都能识别。
export {
  PROVIDER_PRESETS,
  PROVIDER_KEYS,
  ProviderEnum,
  ProviderConfigSchema,
  resolveField,
  resolveProvider,
} from "./provider";
export type {
  ProviderType,
  ProviderConfig,
  ProviderConfigView,
  ResolvedSource,
  ResolvedProvider,
} from "./provider";

export { encryptSecret, decryptSecret, maskSecret } from "./crypto";

export { toSSE } from "./events";
export type { AgentStreamEvent } from "./events";

export { ERROR_CODES, apiError, ApiException } from "./errors";
export type { ApiErrorShape } from "./errors";
