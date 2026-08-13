import { useEffect, useState } from "react";
import { api, ApprovalView } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { CheckCircle2, GitBranch, Loader2 } from "lucide-react";

const MODE_LABEL: Record<ApprovalView["mode"], string> = {
  auto: "自动审批（低于上限自动通过）",
  required: "全部需审批",
  manual: "仅超额需审批",
};

export function ApprovalSettings() {
  const workspaceId = useStore((s) => s.workspaceId);
  const [form, setForm] = useState<ApprovalView>({
    mode: "auto",
    costThreshold: 0,
    autoApproveBelow: 0,
    approvers: [],
  });
  const [approversText, setApproversText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    setLoading(true);
    api
      .getApproval(workspaceId)
      .then((v) => {
        setForm(v);
        setApproversText(v.approvers.join(", "));
      })
      .catch((e) => setToast(e instanceof Error ? e.message : "加载失败"))
      .finally(() => {
        setLoading(false);
        setLoaded(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  async function save() {
    if (!workspaceId) return;
    const approvers = approversText
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    setSaving(true);
    try {
      const saved = await api.saveApproval(workspaceId, { ...form, approvers });
      setForm(saved);
      setApproversText(saved.approvers.join(", "));
      setLoaded(true);
      setToast("审批策略已保存");
    } catch (e) {
      setToast(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-zinc-100">
          <GitBranch className="w-5 h-5 text-indigo-400" /> 审批策略
        </h1>
        <p className="mt-1 text-sm text-muted">
          控制高成本运行是否需要人工审批。可在自动 / 全部 / 仅超额三种模式间切换，并指定审批人。
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> 加载中…
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>审批规则</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div>
              <Label>审批模式</Label>
              <select
                value={form.mode}
                onChange={(e) => setForm({ ...form, mode: e.target.value as ApprovalView["mode"] })}
                className="w-full rounded-lg border border-line bg-bg px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
              >
                {(Object.keys(MODE_LABEL) as ApprovalView["mode"][]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABEL[m]}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label>触发审批的预估成本阈值（仅超额模式）</Label>
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={form.costThreshold}
                  onChange={(e) => setForm({ ...form, costThreshold: Number(e.target.value) })}
                />
                <p className="mt-1 text-[11px] text-muted">预估成本超过该值时进入审批流程（0 = 全部）。</p>
              </div>
              <div>
                <Label>自动通过的预估成本上限（自动模式）</Label>
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={form.autoApproveBelow}
                  onChange={(e) => setForm({ ...form, autoApproveBelow: Number(e.target.value) })}
                />
                <p className="mt-1 text-[11px] text-muted">低于该值的运行跳过审批直接执行。</p>
              </div>
            </div>

            <div>
              <Label>审批人邮箱（逗号或换行分隔）</Label>
              <textarea
                value={approversText}
                onChange={(e) => setApproversText(e.target.value)}
                rows={3}
                placeholder="alice@corp.com, bob@corp.com"
                className="w-full rounded-lg border border-line bg-bg px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center gap-3 pt-1">
              <Button onClick={save} disabled={saving}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                保存
              </Button>
              {!loaded && !saving && <span className="text-xs text-muted">尚未保存</span>}
            </div>
          </CardContent>
        </Card>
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
