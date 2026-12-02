"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  GeminiAdminSettingsPublic,
  GeminiModelOption,
  UsageAnalyticsSummary,
} from "@/lib/chat/types";
import { chatApi } from "@/lib/chat/client";
import { useApp } from "@/lib/app-state";
import { Badge, Button, Card, Field, Skeleton, Switch } from "@/components/ui";

export function AdminGeminiSettings() {
  const { toast } = useApp();
  const [settings, setSettings] = useState<GeminiAdminSettingsPublic | null>(null);
  const [models, setModels] = useState<GeminiModelOption[]>([]);
  const [analytics, setAnalytics] = useState<UsageAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Editable fields
  const [newApiKey, setNewApiKey] = useState("");
  const [model, setModel] = useState("gemini-3.8-flash");
  const [temperature, setTemperature] = useState("0.55");
  const [maxOutputTokens, setMaxOutputTokens] = useState("4096");
  const [enabled, setEnabled] = useState(true);
  const [dailyLimit, setDailyLimit] = useState("120");
  const [minuteLimit, setMinuteLimit] = useState("20");
  const [allowDelete, setAllowDelete] = useState(true);
  const [retentionDays, setRetentionDays] = useState("90");

  const loadAll = useCallback(async (refreshModels = false) => {
    setLoading(true);
    try {
      const [sRes, mRes, aRes] = await Promise.all([
        chatApi.getAdminSettings(),
        chatApi.getModels(refreshModels),
        chatApi.getAnalytics(),
      ]);
      const s = sRes.settings;
      setSettings(s);
      setModel(s.model);
      setTemperature(String(s.temperature));
      setMaxOutputTokens(String(s.maxOutputTokens));
      setEnabled(s.enabled);
      setDailyLimit(String(s.perUserDailyLimit));
      setMinuteLimit(String(s.perMinuteRateLimit));
      setAllowDelete(s.allowConversationDelete);
      setRetentionDays(String(s.retentionDays));
      setModels(mRes.models);
      setAnalytics(aRes.analytics);
    } catch (e) {
      toast({ kind: "error", title: "Failed to load Gemini Admin Settings", body: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setTestResult(null);
    try {
      const res = await chatApi.updateAdminSettings({
        ...(newApiKey.trim() ? { geminiApiKey: newApiKey.trim() } : {}),
        model,
        temperature: Number(temperature),
        maxOutputTokens: Number(maxOutputTokens),
        enabled,
        perUserDailyLimit: Number(dailyLimit),
        perMinuteRateLimit: Number(minuteLimit),
        allowConversationDelete: allowDelete,
        retentionDays: Number(retentionDays),
      });
      setSettings(res.settings);
      setNewApiKey("");
      toast({ kind: "success", title: "Gemini AI configuration saved" });
      void loadAll(true);
    } catch (err) {
      toast({ kind: "error", title: "Could not save settings", body: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    try {
      const res = await chatApi.updateAdminSettings({ clearApiKey: true });
      setSettings(res.settings);
      setNewApiKey("");
      toast({ kind: "info", title: "Stored Admin API key removed", body: settings?.envKeyConfigured ? "Falling back to server GEMINI_API_KEY env var." : undefined });
    } catch (err) {
      toast({ kind: "error", title: "Failed to clear key", body: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await chatApi.testConnection(model);
      setTestResult({ ok: true, msg: `Connected to ${res.model} in ${res.latencyMs}ms (${res.sample ?? "OK"})` });
    } catch (err) {
      setTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  if (loading && !settings) {
    return (
      <div className="stack">
        <Skeleton h={180} />
        <Skeleton h={220} />
      </div>
    );
  }

  return (
    <div className="stack">
      {/* Configuration Form */}
      <Card
        title={<span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Bot size={17} /> Gemini AI Product Architect Configuration</span>}
        sub="Server-side encrypted credentials, model selection, rate limits, and retention policy."
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Badge tone={settings?.hasApiKey ? "pos" : "warn"} dot>
              {settings?.hasApiKey ? "API Key Active" : "Key Missing"}
            </Badge>
            <Button size="sm" onClick={() => void loadAll(true)} icon={<RefreshCw size={14} />}>
              Refresh Models
            </Button>
          </div>
        }
      >
        <form onSubmit={handleSave} style={{ display: "grid", gap: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "10px 14px", borderRadius: 12, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
            <div>
              <b>Enable AI Product Architect Chatbot</b>
              <div className="muted" style={{ fontSize: 13 }}>Globally toggle the floating assistant and full-screen studio across the portal.</div>
            </div>
            <Switch checked={enabled} onChange={setEnabled} label="Enable AI Product Architect Chatbot" />
          </div>

          <div className="form-grid">
            <Field
              className="full"
              label="Gemini API Key (Server-Encrypted)"
              htmlFor="gemini-api-key"
              hint={
                settings?.hasApiKey
                  ? `Saved key: ${settings.apiKeyHint} (never revealed in full). Enter a new key only to replace it.`
                  : "Enter your Google AI Studio GEMINI_API_KEY, or configure GEMINI_API_KEY in server environment variables."
              }
            >
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  id="gemini-api-key"
                  name="geminiApiKey"
                  type="password"
                  className="input"
                  autoComplete="off"
                  placeholder={settings?.hasApiKey ? "•••••••••••••••••••••••• (leave blank to keep current)" : "AIza..."}
                  value={newApiKey}
                  onChange={e => setNewApiKey(e.target.value)}
                />
                {settings?.apiKeyHint && !settings.envKeyConfigured && (
                  <Button type="button" onClick={handleClearKey} disabled={saving} icon={<Trash2 size={14} />}>
                    Clear
                  </Button>
                )}
              </div>
            </Field>

            <Field
              label="Gemini Model"
              htmlFor="gemini-model"
              hint="Dynamically verified from Gemini API when key is active."
            >
              <select id="gemini-model" className="select" value={model} onChange={e => setModel(e.target.value)}>
                {models.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} ({m.id}) {m.source === "live_api" ? "· Verified" : ""}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Temperature (0.0 – 2.0)" htmlFor="gemini-temp" hint="Lower = deterministic specs; higher = creative ideation">
              <input
                id="gemini-temp"
                type="number"
                step="0.05"
                min="0"
                max="2"
                className="input"
                value={temperature}
                onChange={e => setTemperature(e.target.value)}
              />
            </Field>

            <Field label="Max Output Tokens" htmlFor="gemini-tokens" hint="128 – 32768">
              <input
                id="gemini-tokens"
                type="number"
                min="128"
                max="32768"
                className="input"
                value={maxOutputTokens}
                onChange={e => setMaxOutputTokens(e.target.value)}
              />
            </Field>

            <Field label="Per-User Daily Request Limit" htmlFor="daily-limit">
              <input
                id="daily-limit"
                type="number"
                min="1"
                max="10000"
                className="input"
                value={dailyLimit}
                onChange={e => setDailyLimit(e.target.value)}
              />
            </Field>

            <Field label="Per-Minute Rate Limit" htmlFor="minute-limit">
              <input
                id="minute-limit"
                type="number"
                min="1"
                max="300"
                className="input"
                value={minuteLimit}
                onChange={e => setMinuteLimit(e.target.value)}
              />
            </Field>

            <Field label="Conversation Retention (days)" htmlFor="retention-days">
              <input
                id="retention-days"
                type="number"
                min="1"
                max="3650"
                className="input"
                value={retentionDays}
                onChange={e => setRetentionDays(e.target.value)}
              />
            </Field>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "10px 14px", borderRadius: 12, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
            <div>
              <b>Allow Users to Delete Conversations</b>
              <div className="muted" style={{ fontSize: 13 }}>When off, only Admins can delete stored AI conversation threads.</div>
            </div>
            <Switch checked={allowDelete} onChange={setAllowDelete} label="Allow Users to Delete Conversations" />
          </div>

          {testResult && (
            <div className={`alert ${testResult.ok ? "info" : "err"}`} role="status">
              {testResult.ok ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
              <span>{testResult.msg}</span>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <Button type="button" onClick={handleTest} loading={testing} icon={<Sparkles size={15} />}>
              Test Gemini Connection
            </Button>
            <Button type="submit" variant="primary" loading={saving} icon={<KeyRound size={15} />}>
              Save Configuration
            </Button>
          </div>
        </form>
      </Card>

      {/* Usage Analytics */}
      {analytics && (
        <>
          <div className="grid k4">
            <Card className="kpi">
              <div className="kpi-label"><Activity size={15} /> Total AI Requests</div>
              <div className="kpi-value">{analytics.totalRequests}</div>
              <div className="kpi-sub">{analytics.requestsToday} today</div>
            </Card>
            <Card className="kpi">
              <div className="kpi-label"><Sparkles size={15} /> Total Tokens</div>
              <div className="kpi-value">{(analytics.totalPromptTokens + analytics.totalCompletionTokens).toLocaleString()}</div>
              <div className="kpi-sub">{analytics.totalPromptTokens.toLocaleString()} in · {analytics.totalCompletionTokens.toLocaleString()} out</div>
            </Card>
            <Card className="kpi">
              <div className="kpi-label"><ShieldCheck size={15} /> Avg Latency</div>
              <div className="kpi-value">{analytics.avgLatencyMs} ms</div>
              <div className="kpi-sub">Streaming & structured ops</div>
            </Card>
            <Card className="kpi">
              <div className="kpi-label"><AlertTriangle size={15} /> Error Events</div>
              <div className={`kpi-value ${analytics.errorCount > 0 ? "neg" : "pos"}`}>{analytics.errorCount}</div>
              <div className="kpi-sub">Logged in ai_error_logs</div>
            </Card>
          </div>

          <div className="grid half">
            <Card title="Usage by User" sub="Requests & token consumption">
              {analytics.byUser.length === 0 ? (
                <p className="muted">No AI usage recorded yet.</p>
              ) : (
                <div className="table-scroll">
                  <table className="dt">
                    <thead>
                      <tr>
                        <th scope="col">User</th>
                        <th scope="col" className="num">Requests</th>
                        <th scope="col" className="num">Tokens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.byUser.map(u => (
                        <tr key={u.userId}>
                          <td><b>{u.userName}</b></td>
                          <td className="num">{u.requests}</td>
                          <td className="num">{u.totalTokens.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card title="Recent AI Errors" sub="Latest Gemini or validation failures">
              {analytics.recentErrors.length === 0 ? (
                <p className="pos">No errors recorded.</p>
              ) : (
                <div className="table-scroll">
                  <table className="dt">
                    <thead>
                      <tr>
                        <th scope="col">Code</th>
                        <th scope="col">Message</th>
                        <th scope="col">Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.recentErrors.map(e => (
                        <tr key={e.id}>
                          <td><span className="tag">{e.errorCode}</span></td>
                          <td style={{ fontSize: 12.5 }}>{e.message}</td>
                          <td className="muted" style={{ fontSize: 12 }}>{new Date(e.createdAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
