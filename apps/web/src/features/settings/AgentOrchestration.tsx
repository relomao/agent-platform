import { useCallback, useEffect, useState } from "react";
import { api, type AgentView, type SaveAgentDto, type ToolRegistryEntry } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Select, SelectItem } from "../../components/ui/select";
import { Switch, Slider } from "../../components/ui/switch";
import { Plus, Pencil, Trash2, Workflow, Save, Loader2, X, Check, Power, Layers } from "lucide-react";

const COLOR_OPTIONS = [
  { value: "indigo", label: "靛蓝" },
  { value: "sky", label: "天蓝" },
  { value: "emerald", label: "翠绿" },
  { value: "amber", label: "琥珀" },
  { value: "violet", label: "紫" },
  { value: "rose", label: "玫红" },
  { value: "slate", label: "石板" },
];

const COLOR: Record<string, { dot: string; badge: string; ring: string }> = {
  indigo: { dot: "bg-indigo-500", badge: "bg-indigo-500/15 text-indigo-300", ring: "border-indigo-500/40" },
  sky: { dot: "bg-sky-500", badge: "bg-sky-500/15 text-sky-300", ring: "border-sky-500/40" },
  emerald: { dot: "bg-emerald-500", badge: "bg-emerald-500/15 text-emerald-300", ring: "border-emerald-500/40" },
  amber: { dot: "bg-amber-500", badge: "bg-amber-500/15 text-amber-300", ring: "border-amber-500/40" },
  violet: { dot: "bg-violet-500", badge: "bg-violet-500/15 text-violet-300", ring: "border-violet-500/40" },
  rose: { dot: "bg-rose-500", badge: "bg-rose-500/15 text-rose-300", ring: "border-rose-500/40" },
  slate: { dot: "bg-slate-500", badge: "bg-slate-500/15 text-slate-300", ring: "border-slate-500/40" },
};

const colorOf = (c?: string | null) => COLOR[c ?? ""] ?? COLOR.indigo;

export function AgentOrchestration() {
  const wsId = useStore((s) => s.workspaceId);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [registry, setRegistry] = useState<ToolRegistryEntry[]>([]);
  const [providerSets, setProviderSets] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [editing, setEditing] = useState<SaveAgentDto & { id?: string } | null>(null);
  const [isNew, setIsNew] = useState(false);

  const reload = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    try {
      const [list, tools, prov] = await Promise.all([
        api.listAgents(wsId),
        api.agentToolRegistry(wsId),
        api.providerList(wsId).catch(() => null),
      ]);
      setAgents(list);
      setRegistry(tools);
      setProviderSets(prov ? prov.sets.map((s) => s.name) : []);
    } catch (e: any) {
      setToast(e.message || "加载失败");
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    reload();
  }, [reload]);

  function blank(): SaveAgentDto & { id?: string } {
    return {
      name: "",
      description: "",
      systemPrompt: "",
      tools: [],
      model: null,
      temperature: 0.7,
      order: agents.length,
      isActive: true,
      color: "indigo",
      providerConfigName: null,
    };
  }

  function openNew() {
    setIsNew(true);
    setEditing(blank());
  }
  function openEdit(a: AgentView) {
    setIsNew(false);
    setEditing({ ...a });
  }
  function closeEditor() {
    setEditing(null);
  }

  function set<K extends keyof SaveAgentDto>(k: K, v: SaveAgentDto[K]) {
    setEditing((d) => (d ? { ...d, [k]: v } : d));
  }

  async function save() {
    if (!wsId || !editing) return;
    if (!editing.name.trim() || !editing.systemPrompt.trim()) {
      setToast("名称与系统提示词为必填");
      return;
    }
    setSaving(true);
    try {
      if (isNew) await api.createAgent(wsId, editing);
      else await api.updateAgent(wsId, editing.id!, editing);
      setToast(isNew ? "已创建专家" : "已保存修改");
      closeEditor();
      await reload();
    } catch (e: any) {
      setToast(e.message || "保存失败");
    } finally {
      setSaving(false);
      setTimeout(() => setToast(null), 2600);
    }
  }

  async function toggleActive(a: AgentView) {
    if (!wsId) return;
    try {
      await api.updateAgent(wsId, a.id, { ...a, isActive: !a.isActive });
      await reload();
    } catch (e: any) {
      setToast(e.message || "操作失败");
    }
  }

  async function remove(a: AgentView) {
    if (!wsId) return;
    if (!window.confirm(`确定删除专家「${a.name}」吗？\n删除后 Supervisor 将不再把它纳入调度。`)) return;
    try {
      await api.deleteAgent(wsId, a.id);
      setToast("已删除");
      await reload();
    } catch (e: any) {
      setToast(e.message || "删除失败");
    }
  }

  if (loading) return <div className="text-muted text-sm">加载中…</div>;

  return (
    <div>
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Agent 编排</h1>
          <p className="text-sm text-muted mt-1">
            配置多 Agent 调度系统中的专家。Supervisor 只会把问题派发给<span className="text-zinc-300">已启用</span>的专家，
            关闭即退出调度但保留配置。
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="w-4 h-4" /> 新建专家
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {agents.map((a) => {
          const c = colorOf(a.color);
          return (
            <Card key={a.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${c.dot}`} />
                    <span className="font-medium truncate">{a.name}</span>
                    {a.isActive ? (
                      <Badge variant="secondary" className={c.badge}>已启用</Badge>
                    ) : (
                      <Badge variant="outline">已停用</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => openEdit(a)}
                      className="p-1.5 rounded-md text-muted hover:text-zinc-200 hover:bg-card"
                      title="编辑"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => remove(a)}
                      className="p-1.5 rounded-md text-muted hover:text-red-300 hover:bg-red-500/10"
                      title="删除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-muted mt-2 line-clamp-2">{a.description || "（无描述）"}</p>

                <div className="flex items-center gap-2 mt-3 flex-wrap">
                  <Badge variant="outline">
                    <Workflow className="w-3 h-3" /> {a.tools.length} 个工具
                  </Badge>
                  {a.model && <Badge variant="outline">模型 {a.model}</Badge>}
                  <Badge variant="outline">
                    <Layers className="w-3 h-3" /> {a.providerConfigName ?? "跟随激活集"}
                  </Badge>
                  <span className="text-[11px] text-muted">温度 {a.temperature}</span>
                </div>

                <div className="flex items-center gap-2 mt-3 pt-3 border-t border-line/60">
                  <Power className="w-3.5 h-3.5 text-muted" />
                  <span className="text-xs text-muted">启用调度</span>
                  <Switch checked={a.isActive} onCheckedChange={() => toggleActive(a)} />
                </div>
              </CardContent>
            </Card>
          );
        })}
        {agents.length === 0 && (
          <div className="col-span-full text-center text-muted text-sm py-10">
            暂无专家，点击右上角「新建专家」开始配置。
          </div>
        )}
      </div>

      {editing && (
        <EditorModal
          draft={editing}
          isNew={isNew}
          registry={registry}
          providerSets={providerSets}
          saving={saving}
          onChange={set}
          onSave={save}
          onClose={closeEditor}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-lg bg-zinc-900 border border-line text-sm shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

function EditorModal({
  draft,
  isNew,
  registry,
  providerSets,
  saving,
  onChange,
  onSave,
  onClose,
}: {
  draft: SaveAgentDto & { id?: string };
  isNew: boolean;
  registry: ToolRegistryEntry[];
  providerSets: string[];
  saving: boolean;
  onChange: <K extends keyof SaveAgentDto>(k: K, v: SaveAgentDto[K]) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const toggleTool = (name: string) => {
    const has = draft.tools.includes(name);
    onChange("tools", has ? draft.tools.filter((t) => t !== name) : [...draft.tools, name]);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 overflow-y-auto">
      <div className="w-full max-w-2xl my-8 rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-line">
          <h2 className="font-semibold flex items-center gap-2">
            <Workflow className="w-4 h-4 text-indigo-400" />
            {isNew ? "新建专家" : "编辑专家"}
          </h2>
          <button onClick={onClose} className="text-muted hover:text-zinc-200 p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 max-h-[70vh] overflow-y-auto">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="block mb-1.5">名称</Label>
              <Input value={draft.name} onChange={(e) => onChange("name", e.target.value)} placeholder="如：数据分析师" />
            </div>
            <div>
              <Label className="block mb-1.5">主题色</Label>
              <Select value={draft.color ?? "indigo"} onValueChange={(v) => onChange("color", v)}>
                {COLOR_OPTIONS.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <Label className="block mb-1.5">描述</Label>
            <Input
              value={draft.description ?? ""}
              onChange={(e) => onChange("description", e.target.value)}
              placeholder="一句话说明该专家擅长什么（会展示在调度提示中）"
            />
          </div>

          <div>
            <Label className="block mb-1.5">系统提示词（System Prompt）</Label>
            <textarea
              value={draft.systemPrompt}
              onChange={(e) => onChange("systemPrompt", e.target.value)}
              rows={5}
              className="w-full rounded-lg bg-bg border border-line px-3 py-2 text-sm outline-none focus:border-indigo-500 resize-y"
              placeholder="你是……"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="block mb-1.5">模型 <span className="text-zinc-500">（留空=工作空间默认）</span></Label>
              <Input
                value={draft.model ?? ""}
                onChange={(e) => onChange("model", e.target.value || null)}
                placeholder="如 deepseek-chat"
              />
            </div>
            <div>
              <Label className="block mb-1.5">排序权重 <span className="text-zinc-500">（越小越靠前）</span></Label>
              <Input
                type="number"
                value={draft.order}
                onChange={(e) => onChange("order", Number(e.target.value))}
              />
            </div>
          </div>

          <div>
            <Label className="block mb-1.5">
              <Layers className="w-3.5 h-3.5 inline mr-1 text-indigo-400" />
              模型配置集
              <span className="text-zinc-500">（专家优先使用此集；留空=跟随工作空间激活集）</span>
            </Label>
            <Select
              value={draft.providerConfigName ?? ""}
              onValueChange={(v) => onChange("providerConfigName", v || null)}
            >
              <SelectItem value="">跟随工作空间激活集</SelectItem>
              {providerSets.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </Select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label>Temperature</Label>
              <span className="text-xs font-mono text-zinc-300">{draft.temperature}</span>
            </div>
            <Slider value={[draft.temperature]} onValueChange={([v]) => onChange("temperature", v)} />
          </div>

          <div>
            <Label className="block mb-2">绑定工具</Label>
            <div className="grid grid-cols-2 gap-2">
              {registry.map((t) => {
                const checked = draft.tools.includes(t.name);
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => toggleTool(t.name)}
                    className={`flex items-start gap-2 text-left rounded-lg border px-3 py-2 text-xs transition ${
                      checked ? "border-indigo-500/50 bg-indigo-500/10" : "border-line bg-bg hover:border-zinc-600"
                    }`}
                  >
                    <span className={`mt-0.5 ${checked ? "text-indigo-300" : "text-muted"}`}>
                      {checked ? <Check className="w-3.5 h-3.5" /> : <span className="w-3.5 h-3.5 block" />}
                    </span>
                    <span className="min-w-0">
                      <span className="font-mono text-zinc-200 block truncate">{t.name}</span>
                      <span className="text-muted block leading-snug">{t.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2.5 pt-1 text-sm">
            <Switch checked={draft.isActive ?? true} onCheckedChange={(v) => onChange("isActive", v)} />
            启用该专家（参与 Supervisor 调度）
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-line">
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button onClick={onSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} 保存
          </Button>
        </div>
      </div>
    </div>
  );
}
