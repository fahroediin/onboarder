import { useState, type FormEvent } from "react";
import { api, ApiClientError } from "../lib/api.ts";
import {
  buildConnectorPayload,
  getConnectorFieldSpec,
  initialConnectorValues,
  resetPmProviderValues,
  type ConnectorFieldSpec,
  type ConnectorFormValues,
} from "../lib/connector-form.ts";
import type {
  MaskedConnectorConfig,
  PmProvider,
  ProviderCode,
} from "../lib/types.ts";
import { translateProviderLabel } from "../lib/ui-helpers.ts";

interface ConnectorEditorCardProps {
  provider: ProviderCode;
  existing: MaskedConnectorConfig | undefined;
  onSaved: (message: string) => Promise<void>;
}

function parsePmProviderValue(
  value: string,
): ConnectorFormValues["pmProvider"] | null {
  if (value === "HULY" || value === "JIRA" || value === "TRELLO") {
    return value;
  }
  return null;
}

function ConnectorFieldsGrid({
  provider,
  form,
  spec,
  onChange,
  onSwitchPmProvider,
}: {
  provider: ProviderCode;
  form: ConnectorFormValues;
  spec: ConnectorFieldSpec;
  onChange: (patch: Partial<ConnectorFormValues>) => void;
  onSwitchPmProvider: (next: PmProvider) => void;
}) {
  return (
    <div className="grid-2">
      <div className="field">
        <label htmlFor={`mode-${provider}`}>Mode Eksekusi</label>
        <select
          id={`mode-${provider}`}
          value={form.executionMode}
          onChange={(e) =>
            onChange({
              executionMode:
                e.target.value === "AUTO_API" ? "AUTO_API" : "MANUAL_TASK",
            })
          }
        >
          <option value="MANUAL_TASK">MANUAL_TASK (Antrean Infra)</option>
          <option value="AUTO_API">AUTO_API (Otomatis API)</option>
        </select>
      </div>

      {provider === "PM_TOOL" && (
        <div className="field">
          <label htmlFor={`pm-provider-${provider}`}>Provider PM Tool</label>
          <select
            id={`pm-provider-${provider}`}
            value={form.pmProvider}
            onChange={(e) => {
              const next = parsePmProviderValue(e.target.value);
              if (next) onSwitchPmProvider(next);
            }}
          >
            <option value="HULY">HULY</option>
            <option value="JIRA">JIRA</option>
            <option value="TRELLO">TRELLO</option>
          </select>
        </div>
      )}

      <div className="field">
        <label htmlFor={`a-${provider}`}>{spec.fieldA.label}</label>
        <input
          id={`a-${provider}`}
          type="text"
          value={form.fieldA}
          onChange={(e) => onChange({ fieldA: e.target.value })}
        />
      </div>

      {spec.fieldB && (
        <div className="field">
          <label htmlFor={`b-${provider}`}>{spec.fieldB.label}</label>
          <input
            id={`b-${provider}`}
            type="text"
            value={form.fieldB}
            onChange={(e) => onChange({ fieldB: e.target.value })}
          />
        </div>
      )}

      {spec.fieldC && (
        <div className="field">
          <label htmlFor={`c-${provider}`}>{spec.fieldC.label}</label>
          <input
            id={`c-${provider}`}
            type="text"
            value={form.fieldC}
            onChange={(e) => onChange({ fieldC: e.target.value })}
          />
        </div>
      )}

      {spec.secretLabel && (
        <div className="field">
          <label htmlFor={`sec-${provider}`}>{spec.secretLabel}</label>
          <input
            id={`sec-${provider}`}
            type="password"
            value={form.secretValue}
            onChange={(e) => onChange({ secretValue: e.target.value })}
          />
        </div>
      )}

      {spec.secondarySecretLabel && (
        <div className="field">
          <label htmlFor={`sec2-${provider}`}>
            {spec.secondarySecretLabel}
          </label>
          <input
            id={`sec2-${provider}`}
            type="password"
            value={form.secondarySecret}
            onChange={(e) => onChange({ secondarySecret: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

export function ConnectorEditorCard({
  provider,
  existing,
  onSaved,
}: ConnectorEditorCardProps) {
  const [form, setForm] = useState(() =>
    initialConnectorValues(provider, existing),
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const spec = getConnectorFieldSpec(provider, form.pmProvider);

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    setSaving(true);
    try {
      await api.upsertConnector(
        provider,
        buildConnectorPayload(form, existing),
      );
      setForm((prev) => ({ ...prev, secretValue: "", secondarySecret: "" }));
      await onSaved(
        `Konfigurasi ${translateProviderLabel(provider)} berhasil disimpan.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan konfigurasi konektor.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleGoogleOAuth(): Promise<void> {
    setErrorMsg(null);
    try {
      const { url } = await api.startGoogleDriveOAuth();
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memulai otorisasi Google Drive OAuth2.",
      );
    }
  }

  return (
    <article className="subcard stack">
      <div className="panel-header">
        <div>
          <h3>{translateProviderLabel(provider)}</h3>
          <span className="field-hint mono">{provider}</span>
        </div>
        <span className="badge">
          {existing?.hasSecret
            ? `Rahasia tersimpan (${existing.secretPreview ?? "****"})`
            : "Belum ada rahasia tersimpan"}
        </span>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <form className="stack" onSubmit={(e) => void handleSave(e)}>
        <ConnectorFieldsGrid
          provider={provider}
          form={form}
          spec={spec}
          onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
          onSwitchPmProvider={(next) =>
            setForm((prev) => resetPmProviderValues(prev, next, existing))
          }
        />

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.isEnabled}
            onChange={(e) => setForm({ ...form, isEnabled: e.target.checked })}
          />
          <span>Aktifkan konektor ini</span>
        </label>

        <div className="row-actions">
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Menyimpan..." : "Simpan Konfigurasi"}
          </button>
          {provider === "GOOGLE_DRIVE" && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleGoogleOAuth()}
            >
              Otorisasi Google Drive OAuth2
            </button>
          )}
        </div>
      </form>
    </article>
  );
}
