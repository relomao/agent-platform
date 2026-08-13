import { useEffect, useState } from "react";
import { api, BillingView } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { CheckCircle2, Loader2, Wallet } from "lucide-react";

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${
        checked ? "bg-indigo-600" : "bg-zinc-700"
      }`}
      role="switch"
      aria-checked={checked}
    >
      <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition ${checked ? "translate-x-5" : "translate-x-0.5"}`} />
    </button>
  );
}

export function BillingSettings() {
  const workspaceId = useStore((s) => s.workspaceId);
  const [form, setForm] = useState<BillingView>({
    monthlyLimit: 0,
    currency: "CNY",
    perRunTokenCap: 0,
    alertThreshold: 0.8,
    hardLimit: false,
  });
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    setLoading(true);
    api
      .getBilling(workspaceId)
      .then(setForm)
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

  const dirty =
    loaded &&
    (form.monthlyLimit !== 0 ||
      form.currency !== "CNY" ||
      form.perRunTokenCap !== 0 ||
      form.alertThreshold !== 0.8 ||
      form.hardLimit !== false);

  async function save() {
    if (!workspaceId) return;
    setSaving(true);
    try {
      const saved = await api.saveBilling(workspaceId, form);
      setForm(saved);
      setLoaded(true);
      setToast("成本限额已保存");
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
          <Wallet className="w-5 h-5 text-indigo-400" /> 成本限额
        </h1>
        <p className="mt-1 text-sm text-muted">
          为当前工作空间设置预算与用量上限。达到阈值时触发告警，硬阻断模式下超额将拒绝新运行。
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> 加载中…
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>预算与用量</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label>月度预算上限（0 = 不限制）</Label>
                <Input
                  type="number"
                  min={0}
                  step={10}
                  value={form.monthlyLimit}
                  onChange={(e) => setForm({ ...form, monthlyLimit: Number(e.target.value) })}
                />
              </div>
              <div>
                <Label>币种</Label>
                <select
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
                >
                  <option value="CNY">CNY（人民币）</option>
                  <option value="USD">USD（美元）</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label>单次运行 Token 上限（0 = 不限制）</Label>
                <Input
                  type="number"
                  min={0}
                  step={100}
                  value={form.perRunTokenCap}
                  onChange={(e) => setForm({ ...form, perRunTokenCap: Number(e.target.value) })}
                />
              </div>
              <div>
                <Label>告警阈值：{Math.round(form.alertThreshold * 100)}%</Label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(form.alertThreshold * 100)}
                  onChange={(e) => setForm({ ...form, alertThreshold: Number(e.target.value) / 100 })}
                  className="mt-2 w-full accent-indigo-500"
                />
                <p className="mt-1 text-[11px] text-muted">月度用量达到该比例时发送告警。</p>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-4 py-3">
              <div>
                <div className="text-sm text-zinc-100">超额硬阻断</div>
                <div className="text-[11px] text-muted">开启后，超出月度预算的新运行将被拒绝。</div>
              </div>
              <Toggle checked={form.hardLimit} onChange={(v) => setForm({ ...form, hardLimit: v })} />
            </div>

            <div className="flex items-center gap-3 pt-1">
              <Button onClick={save} disabled={saving}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                保存
              </Button>
              {!dirty && !saving && <span className="text-xs text-muted">默认配置，可在需要时调整</span>}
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
