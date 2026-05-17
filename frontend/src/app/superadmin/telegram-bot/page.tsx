"use client";

import { useCallback, useEffect, useState } from "react";

import {
  getSupportTelegramSettings,
  patchSupportTelegramSettings,
  testSupportTelegramSettings,
  type SupportTelegramSettingsDTO,
} from "@/lib/support-api";
import { getToken } from "@/lib/token";

const DEFAULT_TEMPLATE =
  "New support ticket #{{ticket_id}}\nFrom: {{user_email}}\nCategory: {{category}}\nPriority: {{priority}}\nSubject: {{subject}}\nMessage:\n{{message}}";

export default function SuperadminTelegramBotPage() {
  const token = getToken() ?? "";
  const [form, setForm] = useState<SupportTelegramSettingsDTO>({
    enabled: false,
    bot_token: "",
    chat_id: "",
    message_template: DEFAULT_TEMPLATE,
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setErr(null);
    try {
      const data = await getSupportTelegramSettings(token);
      setForm({
        enabled: data.enabled,
        bot_token: data.bot_token ?? "",
        chat_id: data.chat_id ?? "",
        message_template: data.message_template || DEFAULT_TEMPLATE,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load telegram settings");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!token) return;
    setSaving(true);
    setErr(null);
    setOk(null);
    try {
      const saved = await patchSupportTelegramSettings(token, form);
      setForm(saved);
      setOk("Settings saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  async function sendTest() {
    if (!token) return;
    setTesting(true);
    setErr(null);
    setOk(null);
    try {
      await testSupportTelegramSettings(token, "Test message from support module.");
      setOk("Test message sent.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send test");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl text-[13px]">
      <p className="mb-4 text-muted">
        Configure Telegram notifications for new support tickets. Message text is fully editable via template placeholders.
      </p>
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      {ok ? <div className="mb-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-[#3b6d11]">{ok}</div> : null}

      <div className="space-y-4 rounded-[12px] border border-border bg-bg p-5">
        <label className="flex items-center gap-2 text-[13px] font-medium text-ink">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))}
          />
          Enable telegram notifications
        </label>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-subtle">Bot token</label>
          <input
            type="text"
            value={form.bot_token}
            onChange={(e) => setForm((prev) => ({ ...prev, bot_token: e.target.value }))}
            placeholder="123456789:AA..."
            className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-subtle">Chat ID</label>
          <input
            type="text"
            value={form.chat_id}
            onChange={(e) => setForm((prev) => ({ ...prev, chat_id: e.target.value }))}
            placeholder="12345678"
            className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-subtle">
            Message template
          </label>
          <textarea
            value={form.message_template}
            onChange={(e) => setForm((prev) => ({ ...prev, message_template: e.target.value }))}
            className="min-h-[180px] w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
          />
          <p className="mt-1 text-[11px] text-subtle">
            Placeholders: {"{{ticket_id}}"}, {"{{user_email}}"}, {"{{category}}"}, {"{{priority}}"}, {"{{subject}}"},{" "}
            {"{{status}}"}, {"{{message}}"}
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          disabled={saving || loading}
          onClick={() => void save()}
          className="rounded-lg bg-ink px-5 py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save settings"}
        </button>
        <button
          type="button"
          disabled={testing || loading}
          onClick={() => void sendTest()}
          className="rounded-lg border border-border2 px-4 py-2 text-[13px] font-medium hover:bg-bg2 disabled:opacity-50"
        >
          {testing ? "Sending..." : "Send test"}
        </button>
      </div>
    </div>
  );
}
