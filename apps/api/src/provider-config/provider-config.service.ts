import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
  decryptSecret,
  encryptSecret,
  maskSecret,
  PROVIDER_PRESETS,
  ProviderConfig,
  ProviderConfigView,
  resolveProvider,
  ResolvedProvider,
} from "@agent-platform/core";
import { readEnvProvider } from "../common/env";
import { SaveProviderConfigDto } from "./provider-config.dto";
import { ApiException } from "@agent-platform/core";

/** 兜底集名：工作空间未指定激活集、或激活集已被删除时使用 */
const FALLBACK_NAME = "default";

export interface ProviderConfigSummary {
  id: string;
  name: string;
  provider: string;
  model: string | null;
  enabled: boolean;
  hasApiKey: boolean;
  isActive: boolean;
  updatedAt: Date;
}

@Injectable()
export class ProviderConfigService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- 集合操作

  /** 列出工作空间下全部命名配置集 + 当前激活集名 */
  async list(workspaceId: string): Promise<{ sets: ProviderConfigSummary[]; activeName: string }> {
    const [rows, ws] = await Promise.all([
      this.prisma.providerConfig.findMany({
        where: { workspaceId },
        orderBy: { name: "asc" },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId } }),
    ]);
    const activeName = ws?.activeProviderConfigName || FALLBACK_NAME;
    return {
      activeName,
      sets: rows.map((c) => ({
        id: c.id,
        name: c.name,
        provider: c.provider,
        model: c.model,
        enabled: c.enabled,
        hasApiKey: !!c.apiKeyEnc,
        isActive: c.name === activeName,
        updatedAt: c.updatedAt,
      })),
    };
  }

  /** 切换激活集（不存在的集名也允许写入，便于「先激活后创建」，解析时会自动兜底） */
  async setActive(workspaceId: string, name: string) {
    const target = (name || "").trim();
    if (!target) throw new ApiException("VALIDATION_ERROR", "配置集名称不能为空", 400);
    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: { activeProviderConfigName: target },
    });
    return { activeName: target };
  }

  // ---------------------------------------------------------------- 单集读写

  /**
   * GET 视图：某个命名集的页面配置（部分可空）+ .env 只读脱敏快照。
   * name 省略时取当前激活集，保持与旧行为兼容。
   */
  async getView(workspaceId: string, name?: string): Promise<ProviderConfigView & { name: string; activeName: string }> {
    const activeName = await this.activeName(workspaceId);
    const target = (name || "").trim() || activeName;
    const cfg = await this.prisma.providerConfig.findUnique({
      where: { workspaceId_name: { workspaceId, name: target } },
    });
    const env = readEnvProvider();
    const page = cfg
      ? {
          name: cfg.name,
          provider: cfg.provider as ProviderConfig["provider"],
          baseUrl: cfg.baseUrl ?? undefined,
          model: cfg.model ?? undefined,
          organizationId: cfg.organizationId ?? undefined,
          temperature: cfg.temperature,
          maxTokens: cfg.maxTokens,
          enabled: cfg.enabled,
          hasApiKey: !!cfg.apiKeyEnc, // 不返回明文/密文
        }
      : {};
    return {
      name: target,
      activeName,
      page,
      env: {
        baseUrl: env.baseUrl,
        apiKeyMasked: env.apiKey ? maskSecret(env.apiKey) : undefined,
        model: env.model,
      },
    };
  }

  /**
   * PUT：加密保存某个命名集（页面优先）。集名取自 dto.name，不存在则新建。
   * 支持重命名：传 originalName 时，把旧集改名为 dto.name。
   */
  async save(workspaceId: string, dto: SaveProviderConfigDto, originalName?: string) {
    const name = dto.name.trim();
    if (!name) throw new ApiException("VALIDATION_ERROR", "配置集名称不能为空", 400);

    const prevName = (originalName || "").trim() || name;
    const existing = await this.prisma.providerConfig.findUnique({
      where: { workspaceId_name: { workspaceId, name: prevName } },
    });

    // 改名冲突检查
    if (prevName !== name) {
      const clash = await this.prisma.providerConfig.findUnique({
        where: { workspaceId_name: { workspaceId, name } },
      });
      if (clash) throw new ApiException("VALIDATION_ERROR", `配置集「${name}」已存在`, 400);
    }

    // apiKey 仅在本次提供非空时才更新；留空则保留原值（不覆盖）
    let apiKeyEnc = existing?.apiKeyEnc ?? null;
    if (dto.apiKey && dto.apiKey.trim()) {
      apiKeyEnc = encryptSecret(dto.apiKey.trim(), this.encKey());
    }

    const data = {
      name,
      provider: dto.provider,
      baseUrl: dto.baseUrl || null,
      apiKeyEnc,
      model: dto.model || null,
      organizationId: dto.organizationId || null,
      temperature: dto.temperature,
      maxTokens: dto.maxTokens,
      enabled: dto.enabled,
    };

    const cfg = existing
      ? await this.prisma.providerConfig.update({ where: { id: existing.id }, data })
      : await this.prisma.providerConfig.create({ data: { workspaceId, ...data } });

    // 改名后同步修正引用：工作空间激活集 + 绑定该集的 Agent
    if (prevName !== name) {
      await this.prisma.$transaction([
        this.prisma.workspace.updateMany({
          where: { id: workspaceId, activeProviderConfigName: prevName },
          data: { activeProviderConfigName: name },
        }),
        this.prisma.agent.updateMany({
          where: { workspaceId, providerConfigName: prevName },
          data: { providerConfigName: name },
        }),
      ]);
    }

    return { id: cfg.id, name: cfg.name, provider: cfg.provider, updatedAt: cfg.updatedAt };
  }

  /**
   * 删除某个命名集。若被删的是激活集，激活集回退到剩余集（优先 default）；
   * 绑定该集的 Agent 解绑（置 null → 跟随工作空间激活集）。
   */
  async clear(workspaceId: string, name?: string) {
    const activeName = await this.activeName(workspaceId);
    const target = (name || "").trim() || activeName;

    await this.prisma.providerConfig.deleteMany({ where: { workspaceId, name: target } });
    await this.prisma.agent.updateMany({
      where: { workspaceId, providerConfigName: target },
      data: { providerConfigName: null },
    });

    let nextActive = activeName;
    if (activeName === target) {
      const rest = await this.prisma.providerConfig.findMany({
        where: { workspaceId },
        orderBy: { name: "asc" },
      });
      nextActive = rest.find((r) => r.name === FALLBACK_NAME)?.name ?? rest[0]?.name ?? FALLBACK_NAME;
      await this.prisma.workspace.update({
        where: { id: workspaceId },
        data: { activeProviderConfigName: nextActive },
      });
    }
    return { cleared: true, name: target, activeName: nextActive };
  }

  // ---------------------------------------------------------------- 运行时解析

  /**
   * 解析生效配置（页面 > .env），用于运行时调用 LLM。
   * 优先级：显式 preferredName（Agent 绑定）> 工作空间激活集 > default 集 > 纯 .env
   */
  async resolve(workspaceId: string, preferredName?: string | null): Promise<ResolvedProvider> {
    const cfg = await this.pick(workspaceId, preferredName);
    const env = readEnvProvider();

    // 「启用该配置集」关闭时，完全忽略页面配置，运行时回退到 .env（或完全无配置）
    if (cfg && cfg.enabled === false) {
      const fallback = resolveProvider(
        { baseUrl: undefined, apiKey: undefined, model: undefined },
        env,
      );
      fallback.source = { baseUrl: "env", apiKey: "env", model: "env" };
      return fallback;
    }

    const pageApiKey = cfg?.apiKeyEnc ? decryptSecret(cfg.apiKeyEnc, this.encKey()) : undefined;
    const resolved = resolveProvider(
      {
        baseUrl: cfg?.baseUrl ?? undefined,
        apiKey: pageApiKey,
        model: cfg?.model ?? undefined,
      },
      env,
    );
    // model 为空时按页面所选 Provider 预设兜底，避免真实调用被强制成 gpt-4o 而失败
    if (!resolved.model && cfg?.provider) {
      const preset = PROVIDER_PRESETS[cfg.provider as keyof typeof PROVIDER_PRESETS];
      if (preset?.defaultModel) resolved.model = preset.defaultModel;
    }
    // 携带厂商类型，供 LLM provider 层按厂商归一工具调用解析（#24）
    resolved.provider = cfg?.provider;
    return resolved;
  }

  /** 按回退链选出真正生效的配置集记录（可能为 null → 纯 .env） */
  private async pick(workspaceId: string, preferredName?: string | null) {
    const candidates: string[] = [];
    const wanted = (preferredName || "").trim();
    if (wanted) candidates.push(wanted);
    const active = await this.activeName(workspaceId);
    if (!candidates.includes(active)) candidates.push(active);
    if (!candidates.includes(FALLBACK_NAME)) candidates.push(FALLBACK_NAME);

    for (const name of candidates) {
      const cfg = await this.prisma.providerConfig.findUnique({
        where: { workspaceId_name: { workspaceId, name } },
      });
      if (cfg) return cfg;
    }
    return null;
  }

  private async activeName(workspaceId: string): Promise<string> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    return ws?.activeProviderConfigName || FALLBACK_NAME;
  }

  /** 测试连接：解析后真实请求一次模型接口 */
  async test(workspaceId: string, name?: string) {
    const r = await this.resolve(workspaceId, name);
    if (!r.baseUrl) throw new ApiException("VALIDATION_ERROR", "未配置 Base URL（页面与 .env 均为空）", 400);
    if (!r.apiKey) throw new ApiException("VALIDATION_ERROR", "未配置 API Key（页面与 .env 均为空）", 400);

    const t0 = Date.now();
    const res = await fetch(`${r.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${r.apiKey}` },
      body: JSON.stringify({
        model: r.model || "gpt-4o",
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        stream: false,
      }),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ApiException("UPSTREAM_ERROR", `模型接口返回 ${res.status}: ${text.slice(0, 200)}`, 502);
    }
    return { ok: true, latencyMs, model: r.model, source: r.source };
  }

  private encKey(): string {
    const k = process.env.ENCRYPTION_KEY;
    if (!k) throw new ApiException("INTERNAL", "缺少 ENCRYPTION_KEY 环境变量", 500);
    return k;
  }
}
