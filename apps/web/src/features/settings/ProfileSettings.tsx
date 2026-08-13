import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { CheckCircle2, Loader2 } from "lucide-react";

function Avatar({ name, email }: { name?: string; email: string }) {
  const letter = (name?.trim() || email || "?").charAt(0).toUpperCase();
  return (
    <div className="grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-xl font-semibold text-white">
      {letter}
    </div>
  );
}

export function ProfileSettings() {
  const user = useStore((s) => s.user);
  const setUser = useStore((s) => s.setUser);
  const [name, setName] = useState(user?.name ?? "");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // store 中无用户信息时兜底拉取一次
  useEffect(() => {
    if (!user) api.me().then(setUser).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (user?.name !== undefined) setName(user.name);
  }, [user?.name]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const dirty = name.trim() !== (user?.name ?? "");

  async function save() {
    if (name.trim().length < 2) {
      setToast("姓名至少 2 个字符");
      return;
    }
    setLoading(true);
    try {
      const updated = await api.updateMe(name.trim());
      setUser(updated);
      setToast("个人信息已保存");
    } catch (e) {
      setToast(e instanceof Error ? e.message : "保存失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">个人信息</h1>
        <p className="mt-1 text-sm text-muted">查看与编辑你的账号资料。邮箱用于登录，不可修改。</p>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row">
        <Card className="shrink-0 lg:w-72">
          <CardContent className="flex flex-col items-center gap-3 p-6 text-center">
            <Avatar name={user?.name} email={user?.email ?? ""} />
            <div>
              <div className="text-sm font-medium text-zinc-100">{user?.name || "—"}</div>
              <div className="text-xs text-muted">{user?.email}</div>
            </div>
            <Badge variant="secondary">已登录</Badge>
          </CardContent>
        </Card>

        <Card className="flex-1">
          <CardHeader>
            <CardTitle>账号资料</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>姓名</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="你的名字"
                maxLength={40}
              />
              <p className="mt-1 text-[11px] text-muted">将展示在对话界面与团队成员列表中。</p>
            </div>
            <div>
              <Label>邮箱（登录账号，不可修改）</Label>
              <Input value={user?.email ?? ""} readOnly disabled className="opacity-60" />
            </div>
            <div>
              <Label>用户 ID</Label>
              <Input value={user?.id ?? ""} readOnly disabled className="font-mono text-xs opacity-60" />
            </div>
            <div className="flex items-center gap-3 pt-2">
              <Button onClick={save} disabled={loading || !dirty}>
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                保存修改
              </Button>
              {!dirty && <span className="text-xs text-muted">无改动</span>}
            </div>
          </CardContent>
        </Card>
      </div>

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
