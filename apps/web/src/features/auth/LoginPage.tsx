import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { auth } from "../../lib/auth";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Boxes, Loader2 } from "lucide-react";

export function LoginPage() {
  const nav = useNavigate();
  const setWorkspaceId = useStore((s) => s.setWorkspaceId);
  const setUser = useStore((s) => s.setUser);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("demo@agent.dev");
  const [name, setName] = useState("Demo");
  const [password, setPassword] = useState("agent123456");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.register(email, name, password);
      auth.setToken(res.accessToken);
      setUser(res.user);
      const ws = await api.workspaces();
      if (ws.length) setWorkspaceId(ws[0].id);
      nav("/chat");
    } catch (e: any) {
      setErr(e.message || "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen grid place-items-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 mb-6 justify-center">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 grid place-items-center">
            <Boxes className="w-5 h-5 text-white" />
          </div>
          <span className="text-lg font-semibold tracking-tight">Agent Orchestrator</span>
        </div>
        <div className="rounded-xl border border-line bg-card p-6 space-y-4">
          <div className="text-center">
            <div className="text-base font-medium">{mode === "login" ? "登录" : "注册"}</div>
            <div className="text-xs text-muted mt-1">企业级多 Agent 编排平台</div>
          </div>
          {mode === "register" && (
            <div>
              <Label className="block mb-1.5">名称</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          )}
          <div>
            <Label className="block mb-1.5">邮箱</Label>
            <Input value={email} onChange={(e) => setEmail(e.target.value)} type="email" />
          </div>
          <div>
            <Label className="block mb-1.5">密码</Label>
            <Input value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
          </div>
          {err && <div className="text-xs text-red-400">{err}</div>}
          <Button className="w-full" onClick={submit} disabled={busy}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "login" ? "登录" : "注册并进入"}
          </Button>
          <div className="text-center text-xs text-muted">
            {mode === "login" ? "没有账号？" : "已有账号？"}
            <button
              className="text-indigo-300 hover:text-indigo-200 ml-1"
              onClick={() => setMode(mode === "login" ? "register" : "login")}
            >
              {mode === "login" ? "去注册" : "去登录"}
            </button>
          </div>
        </div>
        <p className="text-[11px] text-muted text-center mt-4">
          演示账号：demo@agent.dev / agent123456（首次使用请先注册以初始化工作空间）
        </p>
      </div>
    </div>
  );
}
