import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ProviderConfigList, type ProviderConfigSummary, type ProviderConfigViewEx, type SaveProviderConfig } from "../../lib/api";
import { useStore } from "../../store";
import {
  PROVIDER_PRESETS,
  ProviderConfig,
  resolveField,
} from "@agent-platform/core";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Select, SelectItem } from "../../components/ui/select";
import { Switch, Slider } from "../../components/ui/switch";
import { Eye, EyeOff, PenLine, FileCog, PlugZap, Save, Loader2, ShieldCheck, Layers, Trash2, Star, Plus } from "lucide-react";

const blank = (name = "新配置集"): ProviderConfig => ({
  name,
  provider: "openai",
  baseUrl: "",
  apiKey: "",
  model: "",
  organizationId: "",
  temperature: 0.7,
  maxTokens: 4096,
  enabled: true,
});

export function ModelProviderSettings() {
  const wsId = useStore((s) => s.workspaceId);
  const [list, setList] = useState<ProviderConfigList | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [view, setView] = useState<ProviderConfigViewEx | null>(null);
  const [form, setForm] = useState<ProviderConfig>(blank());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const set = <K extends keyof ProviderConfig>(k: K, v: ProviderConfig[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  /** 重新拉取集列表（不改当前选中项） */
  const refreshList = useCallback(async () => {
    if (!wsId) return null;
    const lst = await api.providerList(wsId);
    setList(lst);
    return lst;
  }, [wsId]);

  /** 加载某个集到编辑表单；isNew=true 时进入新建态（空白表单） */
  const selectSet = useCallback(
    async (name: string, opts?: { isNew?: boolean; originalName?: string }) => {
      if (!wsId) return;
      setLoading(true);
      setIsNew(!!opts?.isNew);
      try {
        if (opts?.isNew) {
          setSelected(name);
          setView(null);
          setForm({ ...blank(name) });
          return;
        }
        setSelected(name);
        const v = await api.providerView(wsId, name);
        setView(v);
        setForm((f) => ({
          ...f,
          name: v.name,
          provider: (v.page.provider as ProviderConfig["provider"]) ?? "openai",
          baseUrl: v.page.baseUrl ?? "",
          apiKey: "", // 出于安全，密钥永不回显到输入框
          model: v.page.model ?? "",
          organizationId: v.page.organizationId ?? "",
          temperature: v.page.temperature ?? 0.7,
          maxTokens: v.page.maxTokens ?? 4096,
          enabled: v.page.enabled ?? true,
        }));
      } finally {
        setLoading(false);
      }
    },
    [wsId],
  );

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const lst = await refreshList();
        if (lst && lst.sets.length) await selectSet(lst.activeName);
        else if (lst) await selectSet(lst.activeName, { isNew: false });
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshList]);

  const resolved = useMemo(() => {
    const env = view?.env;
    // 「启用该配置集」关闭时，页面配置完全忽略，运行时回退 .env —— 预览同步反映
    if (!form.enabled) {
      return {
        baseUrl: { value: env?.baseUrl ?? "", source: "env" as const },
        apiKey: { value: env?.apiKeyMasked ?? "", source: "env" as const },
        model: { value: env?.model ?? "", source: "env" as const },
      };
    }
    const apiKey = view?.page.hasApiKey
      ? { value: "(已保存)", source: "page" as const }
      : resolveField(form.apiKey, env?.apiKeyMasked ? "•••• (来自 .env)" : undefined);
    return {
      baseUrl: resolveField(form.baseUrl, env?.baseUrl),
      apiKey,
      model: resolveField(form.model, env?.model),
    };
  }, [form.baseUrl, form.apiKey, form.model, form.enabled, view]);

  function onProviderChange(p: string) {
    const preset = PROVIDER_PRESETS[p as keyof typeof PROVIDER_PRESETS];
    setForm((f) => ({
      ...f,
      provider: p as ProviderConfig["provider"],
      baseUrl: f.baseUrl ? f.baseUrl : preset.defaultBaseUrl,
      model: f.model ? f.model : preset.defaultModel,
    }));
  }

  async function save() {
    if (!wsId) return;
    if (!form.name.trim()) {
      setToast("请填写配置集名称");
      return;
    }
    setSaving(true);
    try {
      const payload: SaveProviderConfig = {
        ...form,
        name: form.name.trim(),
        originalName: isNew ? undefined : view?.name,
      };
      await api.saveProvider(wsId, payload);
      setToast(isNew ? "已创建配置集" : "已加密保存至数据库，运行时优先使用页面配置");
      await refreshList();
      await selectSet(payload.name);
    } catch (e: any) {
      setToast(e.message || "保存失败");
    } finally {
      setSaving(false);
      setTimeout(() => setToast(null), 2800);
    }
  }

  async function test() {
    if (!wsId || !selected) return;
    setTesting(true);
    try {
      const r = await api.testProvider(wsId, selected);
      setToast(`✅ 连通成功（${r.latencyMs}ms · ${r.model}）`);
    } catch (e: any) {
      setToast(e.message || "连接失败");
    } finally {
      setTesting(false);
      setTimeout(() => setToast(null), 2800);
    }
  }

  async function activate(name: string) {
    if (!wsId) return;
    try {
      await api.activateProvider(wsId, name);
      setToast(`已将「${name}」设为工作空间激活集`);
      await refreshList();
    } catch (e: any) {
      setToast(e.message || "激活失败");
    } finally {
      setTimeout(() => setToast(null), 2800);
    }
  }

  async function remove(name: string) {
    if (!wsId) return;
    if (!window.confirm(`确定删除配置集「${name}」吗？\n删除后：若它正被激活则自动回退到其他集（优先 default）；绑定它的专家将改为跟随工作空间激活集。`)) return;
    try {
      const res = await api.deleteProvider(wsId, name);
      setToast(`已删除「${name}」`);
      const lst = await refreshList();
      // 选中项被删/回退后，自动选中新的激活集
      const next = lst?.activeName ?? res.activeName;
      await selectSet(next);
    } catch (e: any) {
      setToast(e.message || "删除失败");
    } finally {
      setTimeout(() => setToast(null), 2800);
    }
  }

  if (loading && !list) return <div className="text-muted text-sm">加载中…</div>;

  const FieldBadge = ({ source }: { source: "page" | "env" }) =>
    source === "page" ? (
      <Badge variant="secondary">
        <PenLine className="w-3 h-3" /> 页面配置 · 生效
      </Badge>
    ) : (
      <Badge variant="outline">
        <FileCog className="w-3 h-3" /> 回退 .env · 只读
      </Badge>
    );

  return (
    <div>
      <div className="flex items-start justify-between mb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">模型 Provider 配置</h1>
          <p className="text-sm text-muted mt-1">
            支持多套命名配置集（如生产/测试/不同厂商），可随时切换或绑定到不同专家。页面配置优先级最高，未填写时自动回退到后端
            <code className="text-zinc-300 bg-card px-1 py-0.5 rounded text-[12px] mx-1">.env</code>。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={test} disabled={testing || isNew}>
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />} 测试连接
          </Button>
          <Button variant="outline" onClick={() => selectSet("新配置集", { isNew: true })}>
            <Plus className="w-4 h-4" /> 新建配置集
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} 保存配置
          </Button>
        </div>
      </div>

      {/* 配置集切换条 */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {list?.sets.map((s: ProviderConfigSummary) => {
          const active = s.name === selected;
          return (
            <div
              key={s.id}
              className={`group flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition cursor-pointer ${
                active
                  ? "border-indigo-500/60 bg-indigo-500/10 text-white"
                  : "border-line bg-card text-muted hover:text-zinc-200 hover:border-zinc-600"
              }`}
              onClick={() => selectSet(s.name)}
            >
              {s.isActive && <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />}
              <span className="font-medium">{s.name}</span>
              {!s.isActive && (
                <button
                  type="button"
                  title="设为激活集"
                  onClick={(e) => {
                    e.stopPropagation();
                    activate(s.name);
                  }}
                  className="opacity-0 group-hover:opacity-100 text-muted hover:text-amber-300 p-0.5"
                >
                  <Star className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                title="删除配置集"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(s.name);
                }}
                className="opacity-0 group-hover:opacity-100 text-muted hover:text-red-300 p-0.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
        <div
          className="flex items-center gap-1 rounded-lg border border-dashed border-line px-3 py-1.5 text-sm text-muted hover:text-zinc-200 hover:border-zinc-600 cursor-pointer"
          onClick={() => selectSet("新配置集", { isNew: true })}
        >
          <Plus className="w-3.5 h-3.5" /> 新建
        </div>
      </div>

      <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/[0.06] px-4 py-3 mb-5 flex items-start gap-3">
        <Layers className="w-4 h-4 text-indigo-400 mt-0.5 shrink-0" />
        <div className="text-[13px] leading-relaxed text-zinc-300">
          <span className="font-medium text-white">配置解析顺序（高 → 低）：</span>
          <span className="inline-flex items-center gap-1 mx-1 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[12px]">① 页面配置 (DB)</span>
          <i className="w-3.5 h-3.5 inline text-muted">›</i>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-700/40 text-zinc-300 text-[12px]">② .env 环境变量</span>
          <div className="mt-1.5 text-muted">
            运行时按「专家绑定集 → 工作空间激活集 → default 集 → .env」逐级回退。每个字段独立判定：页面有值则覆盖 .env；页面为空则回退并展示 .env 的只读占位。密钥仅经 API 加密落库，前端不持久化、不出现在日志。
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_300px] gap-5 items-start">
        <Card>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="block mb-1.5">配置集名称</Label>
                <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="如：生产-OpenAI" />
              </div>
              <div>
                <Label className="block mb-1.5">Provider 类型 <span className="text-zinc-500">（自动填充默认 Base URL）</span></Label>
                <Select value={form.provider} onValueChange={onProviderChange}>
                  {Object.entries(PROVIDER_PRESETS).map(([k, v]) => (
                    <SelectItem key={k} value={k}>
                      {v.label}
                    </SelectItem>
                  ))}
                </Select>
              </div>
            </div>

            <FieldRow label="Base URL" source={resolved!.baseUrl.source}>
              <Input
                className="font-mono"
                value={form.baseUrl}
                onChange={(e) => set("baseUrl", e.target.value)}
                placeholder={PROVIDER_PRESETS[form.provider].defaultBaseUrl || "https://..."}
              />
              <Hint source={resolved!.baseUrl.source} envText={view?.env.baseUrl} />
            </FieldRow>

            <FieldRow label="API Key" source={resolved!.apiKey.source}>
              <div className="relative">
                <Input
                  type={showKey ? "text" : "password"}
                  className="font-mono pr-10"
                  value={form.apiKey}
                  onChange={(e) => set("apiKey", e.target.value)}
                  placeholder={view?.page.hasApiKey ? "已保存 · 输入新值替换，留空保留" : "sk-..."}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-zinc-200 p-1"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <Hint source={resolved!.apiKey.source} envText={view?.env.apiKeyMasked} secret />
            </FieldRow>

            <div className="grid grid-cols-2 gap-4">
              <FieldRow label="默认模型" source={resolved!.model.source}>
                <Input value={form.model} onChange={(e) => set("model", e.target.value)} placeholder={PROVIDER_PRESETS[form.provider].defaultModel} />
                <Hint source={resolved!.model.source} envText={view?.env.model} />
              </FieldRow>
              <div>
                <Label className="block mb-1.5">Organization ID <span className="text-zinc-500">(可选)</span></Label>
                <Input value={form.organizationId} onChange={(e) => set("organizationId", e.target.value)} placeholder="org-..." />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-1">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <Label>Temperature</Label>
                  <span className="text-xs font-mono text-zinc-300">{form.temperature}</span>
                </div>
                <Slider value={[form.temperature]} onValueChange={([v]) => set("temperature", v)} />
              </div>
              <div>
                <Label className="block mb-1.5">Max Tokens</Label>
                <Input type="number" value={form.maxTokens} onChange={(e) => set("maxTokens", Number(e.target.value))} />
              </div>
            </div>

            <label className="flex items-center gap-2.5 pt-2 text-sm">
              <Switch checked={form.enabled} onCheckedChange={(v) => set("enabled", v)} />
              启用该配置集
            </label>
            <p className="text-[11px] text-muted -mt-1 pl-[42px]">
              关闭后运行时将<b className="text-zinc-300 font-medium">完全忽略本页面配置</b>，对话回退到后端
              <code className="text-zinc-300 bg-card px-1 py-0.5 rounded text-[11px] mx-0.5">.env</code>；若 .env 也未配置，则无法调用真实模型。
            </p>
          </CardContent>
        </Card>

        <aside className="rounded-xl border border-line bg-card p-4 sticky top-4">
          <CardTitle className="flex items-center gap-2 mb-3">
            <Layers className="w-4 h-4 text-indigo-400" /> 生效配置预览
          </CardTitle>
          <p className="text-xs text-muted mb-3">实时反映后端将采用的最终取值（页面 &gt; .env）。</p>
          <div className="space-y-2.5 text-xs">
            {[
              { k: "Base URL", v: resolved!.baseUrl.value, s: resolved!.baseUrl.source },
              { k: "API Key", v: view?.page.hasApiKey ? "•••• 已配置" : resolved!.apiKey.value ? "••••" + String(resolved!.apiKey.value).slice(-4) : "—", s: resolved!.apiKey.source },
              { k: "模型", v: resolved!.model.value, s: resolved!.model.source },
            ].map((r) => (
              <div key={r.k} className="flex items-center justify-between gap-2 pb-2 border-b border-line/60 last:border-0">
                <span className="text-muted">{r.k}</span>
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate font-mono text-zinc-200">{r.v || "—"}</span>
                  <Badge variant={r.s === "page" ? "secondary" : "outline"}>{r.s === "page" ? "页面" : ".env"}</Badge>
                </span>
              </div>
            ))}
          </div>
          <div className="mt-4 pt-3 border-t border-line text-xs text-muted leading-relaxed flex gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-indigo-400" />
            保存后配置经 API 加密写入数据库。运行时按「专家绑定集 → 工作空间激活集 → default 集 → .env」逐级回退。
          </div>
        </aside>
      </div>

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-lg bg-zinc-900 border border-line text-sm shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

function FieldRow({
  label,
  source,
  children,
}: {
  label: string;
  source: "page" | "env";
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <Label>{label}</Label>
        {source === "page" ? (
          <Badge variant="secondary">
            <PenLine className="w-3 h-3" /> 页面配置 · 生效
          </Badge>
        ) : (
          <Badge variant="outline">
            <FileCog className="w-3 h-3" /> 回退 .env · 只读
          </Badge>
        )}
      </div>
      {children}
    </div>
  );
}

function Hint({ source, envText, secret }: { source: "page" | "env"; envText?: string; secret?: boolean }) {
  if (source === "page") {
    return <p className="text-[11px] text-indigo-300/80 mt-1.5">已覆盖 .env，运行时采用此值。</p>;
  }
  return (
    <p className="text-[11px] text-muted mt-1.5">
      页面未填写，将{secret ? "回退" : "使用"} .env：
      <span className="font-mono text-zinc-400">{envText || "（未配置）"}</span>（只读占位）
    </p>
  );
}
