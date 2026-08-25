import { useCallback, useEffect, useState } from "react";
import { api, type CreateMcpServerDto, type McpServerView, type UpdateMcpServerDto } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Boxes, Loader2, PlugZap, RefreshCw, Save, Trash2 } from "lucide-react";

function blankForm(): CreateMcpServerDto {
  return {
    name: "",
    url: "",
    command: "",
    args: [],
    transport: "http",
    authType: "none",
    secret: "",
    readOnlyHint: false,
    toolNamePrefix: "",
    enabled: true,
  };
}

/** 把 "k=v" 多行文本解析为对象（忽略空行/无 = 的行） */
function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || !t.includes("=")) continue;
    const i = t.indexOf("=");
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

export function McpServersSettings() {
  const wsId = useStore((s) => s.workspaceId);
  const [servers, setServers] = useState<McpServerView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CreateMcpServerDto>(blankForm());
  const [envText, setEnvText] = useState("");
  const [argsText, setArgsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const isStdio = form.transport === "stdio";

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    try {
      setServers(await api.listMcpServers(wsId));
    } catch (e: any) {
      flash(`加载失败：${e?.message ?? e}`);
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    load();
  }, [load]);

  const openNew = () => {
    setEditingId(null);
    setForm(blankForm());
    setEnvText("");
    setArgsText("");
    setShowForm(true);
  };

  const openEdit = (s: McpServerView) => {
    setEditingId(s.id);
    setForm({
      name: s.name,
      url: s.url ?? "",
      command: s.command ?? "",
      args: s.args ?? [],
      transport: s.transport,
      authType: s.authType,
      readOnlyHint: s.readOnlyHint,
      toolNamePrefix: s.toolNamePrefix ?? "",
      enabled: s.enabled,
      secret: "",
    });
    setEnvText("");
    setArgsText((s.args ?? []).join(" "));
    setShowForm(true);
  };

  const set = <K extends keyof CreateMcpServerDto>(k: K, v: CreateMcpServerDto[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    if (!wsId) return;
    if (!form.name?.trim()) {
      flash("名称必填");
      return;
    }
    if (isStdio) {
      if (!form.command?.trim()) {
        flash("stdio 模式必须提供命令");
        return;
      }
    } else if (!form.url?.trim()) {
      flash("远程模式必须提供服务地址 URL");
      return;
    }
    setSaving(true);
    try {
      // 构建提交体：stdio 解析 args/env；远程填 url
      const payload: CreateMcpServerDto = {
        ...form,
        args: isStdio ? argsText.split(/\s+/).filter(Boolean) : undefined,
        env: isStdio && envText.trim() ? parseEnv(envText) : undefined,
      };
      if (editingId) {
        const dto: UpdateMcpServerDto = { ...payload };
        if (!dto.secret) delete dto.secret;
        if (isStdio) {
          // 远程型专有字段清空，避免误传
          delete (dto as any).url;
        } else {
          delete (dto as any).command;
          delete (dto as any).args;
          delete (dto as any).env;
        }
        await api.updateMcpServer(wsId, editingId, dto);
        flash("已更新");
      } else {
        await api.createMcpServer(wsId, payload as CreateMcpServerDto);
        flash("已创建");
      }
      setShowForm(false);
      await load();
    } catch (e: any) {
      flash(`保存失败：${e?.message ?? e}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!wsId) return;
    if (!confirm("确认删除该 MCP Server？")) return;
    try {
      await api.deleteMcpServer(wsId, id);
      flash("已删除");
      await load();
    } catch (e: any) {
      flash(`删除失败：${e?.message ?? e}`);
    }
  };

  const sync = async (id: string) => {
    if (!wsId) return;
    setSyncingId(id);
    try {
      await api.syncMcpServer(wsId, id);
      flash("同步完成");
      await load();
    } catch (e: any) {
      flash(`同步失败：${e?.message ?? e}`);
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Boxes className="h-5 w-5 text-indigo-400" />
          <h2 className="text-lg font-semibold text-zinc-100">MCP 服务</h2>
        </div>
        {!showForm && (
          <Button onClick={openNew}>
            <PlugZap className="mr-1 h-4 w-4" /> 接入 MCP Server
          </Button>
        )}
      </div>

      {toast && (
        <div className="rounded-md border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-sm text-indigo-200">
          {toast}
        </div>
      )}

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? "编辑 MCP Server" : "接入 MCP Server"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>名称 *</Label>
                <Input value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} placeholder="如 公司内部工单" />
              </div>
              <div>
                <Label>传输协议</Label>
                <select
                  className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm text-zinc-100"
                  value={form.transport}
                  onChange={(e) => set("transport", e.target.value as "http" | "sse" | "stdio")}
                >
                  <option value="http">Streamable HTTP</option>
                  <option value="sse">SSE</option>
                  <option value="stdio">本地进程 (stdio)</option>
                </select>
              </div>

              {isStdio ? (
                <>
                  <div className="sm:col-span-2">
                    <Label>命令 *（可执行文件，不含 shell）</Label>
                    <Input
                      value={form.command ?? ""}
                      onChange={(e) => set("command", e.target.value)}
                      placeholder="如 npx 或 /usr/local/bin/my-mcp-server"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>参数（空格分隔，可选）</Label>
                    <Input
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      placeholder="--port 3000 --foo bar"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>环境变量（每行 KEY=VALUE，可选，加密存储）</Label>
                    <textarea
                      className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm text-zinc-100"
                      rows={3}
                      value={envText}
                      onChange={(e) => setEnvText(e.target.value)}
                      placeholder={"API_KEY=xxx\nBASE_URL=https://..."}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="sm:col-span-2">
                    <Label>服务地址 URL *</Label>
                    <Input
                      value={form.url ?? ""}
                      onChange={(e) => set("url", e.target.value)}
                      placeholder="https://host/mcp 或 https://host/sse"
                    />
                  </div>
                  <div>
                    <Label>鉴权方式</Label>
                    <select
                      className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm text-zinc-100"
                      value={form.authType}
                      onChange={(e) => set("authType", e.target.value as "none" | "bearer" | "header")}
                    >
                      <option value="none">无</option>
                      <option value="bearer">Bearer Token</option>
                      <option value="header">自定义请求头</option>
                    </select>
                  </div>
                  {(form.authType === "bearer" || form.authType === "header") && (
                    <div>
                      <Label>{form.authType === "bearer" ? "Token（Bearer）" : "密钥（header 模式下作值）"}</Label>
                      <Input
                        type="password"
                        value={form.secret ?? ""}
                        onChange={(e) => set("secret", e.target.value)}
                        placeholder={editingId ? "留空保留原值" : ""}
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <Label>工具名前缀（可选）</Label>
                <Input
                  value={form.toolNamePrefix ?? ""}
                  onChange={(e) => set("toolNamePrefix", e.target.value)}
                  placeholder="留空则自动取服务名"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={!!form.readOnlyHint}
                onChange={(e) => set("readOnlyHint", e.target.checked)}
              />
              只读服务（不视为写操作，跳过人工审批）
            </label>
            <label className="flex items-center gap-2 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={!!form.enabled}
                onChange={(e) => set("enabled", e.target.checked)}
              />
              启用（参与工具注册）
            </label>
            <div className="flex gap-2 pt-1">
              <Button onClick={submit} disabled={saving}>
                {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />} 保存
              </Button>
              <Button variant="ghost" onClick={() => setShowForm(false)}>
                取消
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      ) : (
        <div className="space-y-3">
          {servers && servers.length === 0 && (
            <p className="text-sm text-zinc-500">尚未接入任何 MCP Server。</p>
          )}
          {servers?.map((s) => (
            <Card key={s.id}>
              <CardContent className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-zinc-100">{s.name}</span>
                    <Badge variant={s.enabled ? "default" : "outline"}>{s.transport.toUpperCase()}</Badge>
                    {!s.readOnlyHint && <Badge className="bg-red-500/15 text-red-300">写型</Badge>}
                    {s.hasSecret && <Badge variant="secondary">已配置密钥</Badge>}
                    {s.hasEnv && <Badge variant="secondary">已配置环境变量</Badge>}
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" className="h-8 px-2 py-1" onClick={() => sync(s.id)} disabled={syncingId === s.id}>
                      {syncingId === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    </Button>
                    <Button variant="ghost" className="h-8 px-2 py-1" onClick={() => openEdit(s)}>
                      编辑
                    </Button>
                    <Button variant="ghost" className="h-8 px-2 py-1" onClick={() => remove(s.id)}>
                      <Trash2 className="h-4 w-4 text-red-400" />
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-zinc-500">
                  {s.transport === "stdio" ? s.command : s.url}
                </p>
                {s.lastError ? (
                  <p className="text-xs text-red-400">同步错误：{s.lastError}</p>
                ) : (
                  <p className="text-xs text-zinc-500">
                    最近同步：{s.lastSyncAt ? new Date(s.lastSyncAt).toLocaleString() : "尚未"}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
