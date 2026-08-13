import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Check, CheckCircle2, Loader2, Plus } from "lucide-react";

interface Ws {
  id: string;
  name: string;
  organizationId: string;
  role?: string;
}

export function WorkspaceSettings() {
  const workspaceId = useStore((s) => s.workspaceId);
  const setWorkspaceId = useStore((s) => s.setWorkspaceId);
  const [list, setList] = useState<Ws[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      setList(await api.workspaces());
    } catch (e) {
      setToast(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  function switchTo(id: string) {
    setWorkspaceId(id);
    setToast("已切换到该工作空间");
  }

  async function create() {
    const name = newName.trim();
    if (name.length < 2) {
      setToast("名称至少 2 个字符");
      return;
    }
    setCreating(true);
    try {
      const ws = await api.createWorkspace(name);
      setNewName("");
      await load();
      setWorkspaceId(ws.id);
      setToast("工作空间已创建并切换");
    } catch (e) {
      setToast(e instanceof Error ? e.message : "创建失败");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">工作空间</h1>
        <p className="mt-1 text-sm text-muted">
          切换当前工作空间，或新建一个。模型 Provider、对话与配额均按工作空间隔离。
        </p>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>新建工作空间</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Label>名称</Label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：市场团队"
              maxLength={40}
              onKeyDown={(e) => {
                if (e.key === "Enter") create();
              }}
            />
          </div>
          <Button onClick={create} disabled={creating}>
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            创建
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> 加载中…
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-card/50 p-10 text-center text-sm text-muted">
          还没有工作空间
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((ws) => {
            const current = ws.id === workspaceId;
            return (
              <Card key={ws.id} className={current ? "border-indigo-500/50" : ""}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-zinc-100">{ws.name}</div>
                      <div className="mt-1 font-mono text-[11px] text-muted">{ws.id}</div>
                    </div>
                    {ws.role && <Badge variant="secondary">{ws.role}</Badge>}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    {current ? (
                      <Badge>
                        <Check className="w-3 h-3" /> 当前
                      </Badge>
                    ) : (
                      <span />
                    )}
                    <Button variant="outline" onClick={() => switchTo(ws.id)} disabled={current}>
                      {current ? "使用中" : "切换"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 border border-line bg-zinc-950 px-4 py-3 text-sm text-zinc-100 shadow-2xl"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300" />
          {toast}
        </div>
      )}
    </div>
  );
}
