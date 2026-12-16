import type { FormEvent } from "react";
import type {
  DriveFolderConfig,
  PmTargetConfig,
  ProviderCode,
  SopLinkConfig,
} from "../lib/types.ts";
import {
  ALL_PROVIDER_CODES,
  translateProviderLabel,
} from "../lib/ui-helpers.ts";
import { TemplateBundleEditor } from "./TemplateBundleEditor.tsx";

export interface TemplateFormState {
  division: string;
  roleCode: string;
  displayName: string;
  requiredAccounts: ProviderCode[];
  githubTeamsText: string;
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  emailTemplateBody: string;
}

interface TemplatesFormCardProps {
  form: TemplateFormState;
  saving: boolean;
  errorMsg: string | null;
  successMsg: string | null;
  onChange: (patch: Partial<TemplateFormState>) => void;
  onReset: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
}

export function TemplatesFormCard({
  form,
  saving,
  errorMsg,
  successMsg,
  onChange,
  onReset,
  onSave,
}: TemplatesFormCardProps) {
  function toggleProvider(provider: ProviderCode): void {
    const next = form.requiredAccounts.includes(provider)
      ? form.requiredAccounts.filter((item) => item !== provider)
      : [...form.requiredAccounts, provider];
    onChange({ requiredAccounts: next });
  }

  return (
    <section className="panel stack">
      <div className="panel-header">
        <div>
          <h2>Konfigurasi Role dan SOP Divisi</h2>
          <p className="field-hint">
            Atur paket akun, tim GitHub, folder Google Drive, target PM tool,
            dan tautan SOP per divisi dan role.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={onReset}>
          Buat Template Baru
        </button>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      <form className="stack" onSubmit={onSave}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="tpl-division">Divisi</label>
            <input
              id="tpl-division"
              type="text"
              placeholder="TECH"
              value={form.division}
              onChange={(e) => onChange({ division: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="tpl-role-code">Kode Role</label>
            <input
              id="tpl-role-code"
              type="text"
              placeholder="DEV-BE"
              value={form.roleCode}
              onChange={(e) => onChange({ roleCode: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="tpl-display-name">Nama Tampilan Role</label>
            <input
              id="tpl-display-name"
              type="text"
              placeholder="Backend Developer"
              value={form.displayName}
              onChange={(e) => onChange({ displayName: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="tpl-github-teams">
              Tim GitHub (pisahkan dengan koma)
            </label>
            <input
              id="tpl-github-teams"
              type="text"
              placeholder="engineering, backend-core"
              value={form.githubTeamsText}
              onChange={(e) => onChange({ githubTeamsText: e.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label>Layanan dan Akun Wajib</label>
          <div className="checkbox-grid">
            {ALL_PROVIDER_CODES.map((provider) => (
              <label className="checkbox-row" key={provider}>
                <input
                  type="checkbox"
                  checked={form.requiredAccounts.includes(provider)}
                  onChange={() => toggleProvider(provider)}
                />
                <span>{translateProviderLabel(provider)}</span>
              </label>
            ))}
          </div>
        </div>

        <TemplateBundleEditor
          driveFolders={form.driveFolders}
          pmTargets={form.pmTargets}
          sopLinks={form.sopLinks}
          onChangeDriveFolders={(driveFolders) => onChange({ driveFolders })}
          onChangePmTargets={(pmTargets) => onChange({ pmTargets })}
          onChangeSopLinks={(sopLinks) => onChange({ sopLinks })}
        />

        <div className="field">
          <label htmlFor="tpl-email-body">Pesan Pembuka Email SOP</label>
          <textarea
            id="tpl-email-body"
            rows={3}
            placeholder="Selamat bergabung..."
            value={form.emailTemplateBody}
            onChange={(e) => onChange({ emailTemplateBody: e.target.value })}
          />
        </div>

        <div className="row-actions">
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Menyimpan..." : "Simpan Template Role"}
          </button>
        </div>
      </form>
    </section>
  );
}
