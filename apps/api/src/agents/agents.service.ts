import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { TOOL_DEFINITIONS } from "../chat/tools";
import { McpRegistryService } from "../mcp/mcp-registry.service";
import { SaveAgentDto } from "./agents.dto";

/** runner 在调度时所需的精简 agent 结构（与 runner.service 的 AgentConfig 对齐） */
export interface RuntimeAgent {
  id: string;
  name: string;
  description: string | null;
  systemPrompt: string;
  tools: string[];
  model: string | null;
  temperature: number;
  /** 绑定的模型配置集名；null = 跟随工作空间激活集 */
  providerConfigName: string | null;
}

export interface ToolRegistryEntry {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** 首次进入某工作空间且无任何专家时，注入的默认 4 个专家（与历史硬编码行为一致） */
const DEFAULT_AGENTS: Array<{
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  tools: string[];
  model: string | null;
  temperature: number;
  order: number;
  isActive: boolean;
  color: string;
}> = [
  {
    id: "general",
    name: "通用助手",
    description: "处理日常对话、开放式问答、写作与解释类问题，不需要调用专门工具。",
    systemPrompt:
      "你是企业智能助手的通用分身，擅长开放式问答、解释与写作。保持简洁专业；若问题明显需要实时数据、计算、知识库检索或翻译，请建议用户由专门的专家处理。",
    tools: [],
    model: null,
    temperature: 0.7,
    order: 0,
    isActive: true,
    color: "indigo",
  },
  {
    id: "data_analyst",
    name: "数据分析师",
    description: "处理数值计算、实时数据查询（天气、时间）、需要推理与量化的任务。",
    systemPrompt:
      "你是数据分析师，擅长数值计算与实时数据解读。当问题需要当前时间、天气、数值计算时，主动调用对应工具后再给出带数据的结论。",
    tools: ["get_current_time", "calculator", "get_weather"],
    model: null,
    temperature: 0.3,
    order: 1,
    isActive: true,
    color: "sky",
  },
  {
    id: "retrieval_expert",
    name: "检索专家",
    description: "处理需要企业内部资料、产品文档、排错指引、计费/审批说明等基于知识库的问题。",
    systemPrompt:
      "你是检索专家，负责从企业知识库查找权威资料。当问题涉及产品、接入、排错、计费、审批、FAQ 时，先调用 search_docs 检索，再基于检索内容回答，并注明资料来源。",
    tools: ["search_docs"],
    model: null,
    temperature: 0.3,
    order: 2,
    isActive: true,
    color: "emerald",
  },
  {
    id: "translator",
    name: "翻译与外部资料官",
    description: "处理文本翻译、查询公开外部资料（如 GitHub 用户）、或用户想要趣味冷知识。",
    systemPrompt:
      "你是翻译与外部资料官，负责跨语言翻译、查询公开外部资料（如 GitHub 用户）、以及趣味冷知识。主动调用 translate_text / get_github_user / get_cat_fact 等工具。",
    tools: ["translate_text", "get_github_user", "get_cat_fact"],
    model: null,
    temperature: 0.5,
    order: 3,
    isActive: true,
    color: "amber",
  },
];

@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mcp: McpRegistryService,
  ) {}

  /** 列出某工作空间全部专家（含未启用），按 order 升序，供编排设置页使用。
   *  若该空间尚无任何专家，先注入默认 4 个（工厂预设），保证页面非空且可编辑。 */
  async list(workspaceId: string) {
    const count = await this.prisma.agent.count({ where: { workspaceId } });
    if (count === 0) await this.seedDefaults(workspaceId);
    return this.prisma.agent.findMany({
      where: { workspaceId },
      orderBy: { order: "asc" },
    });
  }

  /** 可用工具注册表：后端代码定义的全部工具 + 本工作空间已接入的 MCP 工具（名称 + 描述 + 参数），供 UI 勾选绑定 */
  async getToolRegistry(workspaceId: string): Promise<ToolRegistryEntry[]> {
    const native = TOOL_DEFINITIONS.map((d) => ({
      name: d.function.name,
      description: d.function.description,
      parameters: d.function.parameters as Record<string, unknown>,
    }));
    let mcp: ToolRegistryEntry[] = [];
    try {
      const defs = await this.mcp.getMcpToolDefs(workspaceId);
      mcp = defs.map((d) => ({
        name: d.name,
        description: d.description,
        parameters: d.parameters,
      }));
    } catch {
      // MCP 注册表不可用时降级：仅返回内置工具，不阻断专家编辑页
      mcp = [];
    }
    return [...native, ...mcp];
  }

  /** 创建专家 */
  async create(workspaceId: string, dto: SaveAgentDto) {
    const max = await this.prisma.agent.findFirst({
      where: { workspaceId },
      orderBy: { order: "desc" },
      select: { order: true },
    });
    const agent = await this.prisma.agent.create({
      data: {
        workspaceId,
        name: dto.name,
        description: dto.description ?? null,
        systemPrompt: dto.systemPrompt,
        tools: dto.tools ?? [],
        model: dto.model ?? null,
        temperature: dto.temperature,
        order: dto.order ?? (max ? max.order + 1 : 0),
        isActive: dto.isActive ?? true,
        color: dto.color ?? null,
        providerConfigName: normalizeSetName(dto.providerConfigName),
      },
    });
    return agent;
  }

  /** 更新专家 */
  async update(workspaceId: string, id: string, dto: SaveAgentDto) {
    await this.assertOwned(workspaceId, id);
    return this.prisma.agent.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description ?? null,
        systemPrompt: dto.systemPrompt,
        tools: dto.tools ?? [],
        model: dto.model ?? null,
        temperature: dto.temperature,
        order: dto.order ?? 0,
        isActive: dto.isActive ?? true,
        color: dto.color ?? null,
        providerConfigName: normalizeSetName(dto.providerConfigName),
      },
    });
  }

  /** 单个专家详情（含跨空间归属校验） */
  async findOne(workspaceId: string, id: string) {
    await this.assertOwned(workspaceId, id);
    return this.prisma.agent.findUnique({ where: { id } });
  }

  /** 删除专家 */
  async remove(workspaceId: string, id: string) {
    await this.assertOwned(workspaceId, id);
    await this.prisma.agent.delete({ where: { id } });
    return { deleted: true };
  }

  /** 返回当前工作空间内启用且按 order 排序的活跃专家，供 Supervisor 调度使用。
   *  若该空间尚无任何专家，则注入默认 4 个后重新查询；若全部被关闭，则回退到任意最早一条，避免调度崩溃。 */
  async getActiveAgents(workspaceId: string): Promise<RuntimeAgent[]> {
    const active = await this.prisma.agent.findMany({
      where: { workspaceId, isActive: true },
      orderBy: { order: "asc" },
    });
    if (active.length > 0) return active.map(toRuntime);

    const total = await this.prisma.agent.count({ where: { workspaceId } });
    if (total === 0) {
      await this.seedDefaults(workspaceId);
      const seeded = await this.prisma.agent.findMany({
        where: { workspaceId, isActive: true },
        orderBy: { order: "asc" },
      });
      if (seeded.length > 0) return seeded.map(toRuntime);
    }

    // 全被关闭时的兜底：取任意一条（按 order）继续服务
    const any = await this.prisma.agent.findFirst({
      where: { workspaceId },
      orderBy: { order: "asc" },
    });
    return any ? [toRuntime(any)] : [];
  }

  /** 首次进入时注入默认专家（仅当该空间完全没有专家记录） */
  private async seedDefaults(workspaceId: string) {
    const count = await this.prisma.agent.count({ where: { workspaceId } });
    if (count > 0) return;
    await this.prisma.agent.createMany({
      data: DEFAULT_AGENTS.map((a) => ({ ...a, workspaceId })),
    });
  }

  private async assertOwned(workspaceId: string, id: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id }, select: { workspaceId: true } });
    if (!agent || agent.workspaceId !== workspaceId) {
      throw new Error("AGENT_NOT_FOUND");
    }
  }
}

/** 空串 / undefined 统一归一为 null，表示「跟随工作空间激活集」 */
function normalizeSetName(v?: string | null): string | null {
  const s = (v ?? "").trim();
  return s ? s : null;
}

function toRuntime(a: {
  id: string;
  name: string;
  description: string | null;
  systemPrompt: string;
  tools: string[];
  model: string | null;
  temperature: number;
  providerConfigName?: string | null;
}): RuntimeAgent {
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    systemPrompt: a.systemPrompt,
    tools: a.tools ?? [],
    model: a.model,
    temperature: a.temperature,
    providerConfigName: a.providerConfigName ?? null,
  };
}
