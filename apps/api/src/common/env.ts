/** 读取 .env 中的 Provider 回退配置（只读，密钥不在此返回明文给前端） */
export interface EnvProviderSnapshot {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export function readEnvProvider(): EnvProviderSnapshot {
  return {
    baseUrl: process.env.OPENAI_BASE_URL || undefined,
    apiKey: process.env.OPENAI_API_KEY || undefined,
    model: process.env.OPENAI_MODEL || undefined,
  };
}
