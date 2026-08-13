import { useEffect, useState } from "react";
import { api, NotifyView } from "../../lib/api";
import { useStore } from "../../store";
import { Button } from "../../components/ui/button";
import { Input, Label } from "../../components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Bell, CheckCircle2, Loader2 } from "lucide-react";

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

function SwitchRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-4 py-3">
      <div className="pr-4">
        <div className="text-sm text-zinc-100">{title}</div>
        <div className="text-[11px] text-muted">{desc}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  );
}

export function NotificationSettings() {
  const workspaceId = useStore((s) => s.workspaceId);
  const [form, setForm] = useState<NotifyView>({
    emailEnabled: false,
    emailAddress: null,
    smtpHost: null,
    smtpPort: 465,
    smtpUser: null,
    smtpPass: null,
    smtpSecure: true,
    fromAddress: null,
    webhookEnabled: false,
    webhookUrl: null,
    onRunComplete: true,
    onRunFailed: true,
    onApprovalRequested: true,
    onRunLimited: true,
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    setLoading(true);
    api
      .getNotify(workspaceId)
      .then(setForm)
      .catch((e) => setToast(e instanceof Error ? e.message : "加载失败"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  async function save() {
    if (!workspaceId) return;
    setSaving(true);
    try {
      const saved = await api.saveNotify(workspaceId, {
        ...form,
        emailAddress: form.emailAddress?.trim() || null,
        smtpHost: form.smtpHost?.trim() || null,
        smtpUser: form.smtpUser?.trim() || null,
        smtpPass: form.smtpPass || null,
        fromAddress: form.fromAddress?.trim() || null,
        webhookUrl: form.webhookUrl?.trim() || null,
      });
      setForm(saved);
      setToast("通知设置已保存");
    } catch (e) {
      setToast(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function testEmail() {
    if (!workspaceId) return;
    setTesting(true);
    try {
      await api.testNotify(workspaceId);
      setToast("测试邮件已发送，请检查收件箱");
    } catch (e) {
      setToast(e instanceof Error ? e.message : "测试邮件发送失败");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-zinc-100">
          <Bell className="w-5 h-5 text-indigo-400" /> 通知设置
        </h1>
        <p className="mt-1 text-sm text-muted">
          配置运行与审批事件的通知渠道。可同时启用邮件与 Webhook，并选择关注的事件类型。
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> 加载中…
        </div>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>邮件通知</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-4 py-3">
                <div>
                  <div className="text-sm text-zinc-100">启用邮件通知</div>
                  <div className="text-[11px] text-muted">通过邮件接收事件提醒。</div>
                </div>
                <Toggle checked={form.emailEnabled} onChange={(v) => setForm({ ...form, emailEnabled: v })} />
              </div>
              <div>
                <Label>接收邮箱</Label>
                <Input
                  type="email"
                  value={form.emailAddress ?? ""}
                  disabled={!form.emailEnabled}
                  onChange={(e) => setForm({ ...form, emailAddress: e.target.value })}
                  placeholder="ops@corp.com"
                />
              </div>

              <div className="rounded-lg border border-line bg-bg p-4 space-y-4">
                <div className="text-sm font-medium text-zinc-100">SMTP 发信配置</div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <Label>SMTP 服务器</Label>
                    <Input
                      value={form.smtpHost ?? ""}
                      disabled={!form.emailEnabled}
                      onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                      placeholder="smtp.example.com"
                    />
                  </div>
                  <div>
                    <Label>端口</Label>
                    <Input
                      type="number"
                      value={form.smtpPort ?? 465}
                      disabled={!form.emailEnabled}
                      onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) || 465 })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>发件账号</Label>
                    <Input
                      value={form.smtpUser ?? ""}
                      disabled={!form.emailEnabled}
                      onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                      placeholder="user@example.com"
                    />
                  </div>
                  <div>
                    <Label>授权码 / 密码</Label>
                    <Input
                      type="password"
                      value={form.smtpPass ?? ""}
                      disabled={!form.emailEnabled}
                      onChange={(e) => setForm({ ...form, smtpPass: e.target.value })}
                      placeholder="应用专用密码"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-3 py-2">
                  <div>
                    <div className="text-sm text-zinc-100">SSL/TLS 加密</div>
                    <div className="text-[11px] text-muted">关闭则使用 STARTTLS（端口 587）。</div>
                  </div>
                  <Toggle checked={form.smtpSecure} onChange={(v) => setForm({ ...form, smtpSecure: v })} />
                </div>
                <div>
                  <Label>发件人显示地址（可选）</Label>
                  <Input
                    value={form.fromAddress ?? ""}
                    disabled={!form.emailEnabled}
                    onChange={(e) => setForm({ ...form, fromAddress: e.target.value })}
                    placeholder="Agent Platform <no-reply@example.com>"
                  />
                </div>
                <Button variant="outline" disabled={!form.emailEnabled || testing} onClick={testEmail}>
                  {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
                  发送测试邮件
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Webhook 通知</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-4 py-3">
                <div>
                  <div className="text-sm text-zinc-100">启用 Webhook</div>
                  <div className="text-[11px] text-muted">向指定地址 POST 事件 JSON。</div>
                </div>
                <Toggle checked={form.webhookEnabled} onChange={(v) => setForm({ ...form, webhookEnabled: v })} />
              </div>
              <div>
                <Label>Webhook URL</Label>
                <Input
                  value={form.webhookUrl ?? ""}
                  disabled={!form.webhookEnabled}
                  onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })}
                  placeholder="https://hooks.slack.com/..."
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>事件类型</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <SwitchRow
                title="运行完成"
                desc="Agent 运行成功结束时通知。"
                checked={form.onRunComplete}
                onChange={(v) => setForm({ ...form, onRunComplete: v })}
              />
              <SwitchRow
                title="运行失败"
                desc="Agent 运行报错时通知。"
                checked={form.onRunFailed}
                onChange={(v) => setForm({ ...form, onRunFailed: v })}
              />
              <SwitchRow
                title="审批请求"
                desc="有运行进入审批队列时通知。"
                checked={form.onApprovalRequested}
                onChange={(v) => setForm({ ...form, onApprovalRequested: v })}
              />
              <SwitchRow
                title="运行触发上限"
                desc="单次运行达到 token 上限被中止时通知（护栏事件）。"
                checked={form.onRunLimited}
                onChange={(v) => setForm({ ...form, onRunLimited: v })}
              />
            </CardContent>
          </Card>

          <div className="flex items-center gap-3">
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              保存
            </Button>
          </div>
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
