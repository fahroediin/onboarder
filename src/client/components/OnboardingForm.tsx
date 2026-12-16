import { useState, type FormEvent } from "react";
import type {
  RoleTemplateRecord,
  TriggerOnboardingPayload,
} from "../lib/types.ts";
import {
  requiresGithubUsername,
  requiresGoogleAccountEmail,
  translateProviderLabel,
  validateOnboardingFormInput,
} from "../lib/ui-helpers.ts";

interface OnboardingFormProps {
  templates: RoleTemplateRecord[];
  selectedTemplateKey: string;
  submitting: boolean;
  onSelectTemplateKey: (key: string) => void;
  onSubmitPayload: (payload: TriggerOnboardingPayload) => Promise<boolean>;
  onValidationError: (message: string) => void;
}

export function OnboardingForm({
  templates,
  selectedTemplateKey,
  submitting,
  onSelectTemplateKey,
  onSubmitPayload,
  onValidationError,
}: OnboardingFormProps) {
  const [fullName, setFullName] = useState("");
  const [externalSubjectKey, setExternalSubjectKey] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [googleAccountEmail, setGoogleAccountEmail] = useState("");
  const [githubUsername, setGithubUsername] = useState("");
  const [companyEmail, setCompanyEmail] = useState("");

  const selectedTemplate =
    templates.find(
      (tpl) => `${tpl.division}::${tpl.roleCode}` === selectedTemplateKey,
    ) ?? null;
  const githubRequired = requiresGithubUsername(selectedTemplate);
  const googleRecommended = requiresGoogleAccountEmail(selectedTemplate);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    const division = selectedTemplate?.division ?? "";
    const roleCode = selectedTemplate?.roleCode ?? "";
    const validationErr = validateOnboardingFormInput(
      { fullName, division, roleCode, githubUsername },
      selectedTemplate,
    );
    if (validationErr) {
      onValidationError(validationErr);
      return;
    }

    const ok = await onSubmitPayload({
      fullName: fullName.trim(),
      externalSubjectKey: externalSubjectKey.trim() || undefined,
      personalEmail: personalEmail.trim() || undefined,
      googleAccountEmail: googleAccountEmail.trim() || undefined,
      githubUsername: githubUsername.trim() || undefined,
      companyEmail: companyEmail.trim() || undefined,
      division,
      roleCode,
    });
    if (ok) {
      setFullName("");
      setExternalSubjectKey("");
      setPersonalEmail("");
      setGoogleAccountEmail("");
      setGithubUsername("");
      setCompanyEmail("");
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void handleSubmit(e)}>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="onb-template">Divisi dan Role</label>
          <select
            id="onb-template"
            value={selectedTemplateKey}
            onChange={(e) => onSelectTemplateKey(e.target.value)}
            required
          >
            {templates.length === 0 && (
              <option value="">Belum ada template role</option>
            )}
            {templates.map((tpl) => {
              const key = `${tpl.division}::${tpl.roleCode}`;
              return (
                <option key={tpl.id} value={key}>
                  {tpl.division} / {tpl.roleCode} ({tpl.displayName})
                </option>
              );
            })}
          </select>
        </div>

        <div className="field">
          <label htmlFor="onb-fullname">Nama Lengkap</label>
          <input
            id="onb-fullname"
            type="text"
            placeholder="Contoh: Andi Wijaya"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="onb-nik">ID Eksternal / NIK (Opsional)</label>
          <input
            id="onb-nik"
            type="text"
            placeholder="Contoh: EMP-2026-014"
            value={externalSubjectKey}
            onChange={(e) => setExternalSubjectKey(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="onb-personal-email">Email Pribadi (Opsional)</label>
          <input
            id="onb-personal-email"
            type="email"
            placeholder="andi@contoh.com"
            value={personalEmail}
            onChange={(e) => setPersonalEmail(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="onb-google-email">
            Email Akun Google{" "}
            {googleRecommended
              ? "(Disarankan untuk Google Drive)"
              : "(Opsional)"}
          </label>
          <input
            id="onb-google-email"
            type="email"
            placeholder="andi@gmail.com"
            value={googleAccountEmail}
            onChange={(e) => setGoogleAccountEmail(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="onb-github">
            Username GitHub{" "}
            {githubRequired ? "(Wajib untuk Role ini)" : "(Opsional)"}
          </label>
          <input
            id="onb-github"
            type="text"
            placeholder="andiwijaya"
            value={githubUsername}
            onChange={(e) => setGithubUsername(e.target.value)}
            required={githubRequired}
          />
          {githubRequired && (
            <span className="field-hint">
              Wajib diisi karena template mencakup akses GitHub Organization.
            </span>
          )}
        </div>

        <div className="field">
          <label htmlFor="onb-company-email">
            Email Perusahaan (Opsional jika sudah aktif)
          </label>
          <input
            id="onb-company-email"
            type="email"
            placeholder="andi@example.com"
            value={companyEmail}
            onChange={(e) => setCompanyEmail(e.target.value)}
          />
        </div>
      </div>

      {selectedTemplate && (
        <div className="subcard stack">
          <strong>Paket Akses Template Terpilih:</strong>
          <div className="row-actions">
            {selectedTemplate.requiredAccounts.map((acc) => (
              <span key={acc} className="badge badge-info">
                {translateProviderLabel(acc)}
              </span>
            ))}
          </div>
          {selectedTemplate.githubTeams.length > 0 && (
            <div className="field-hint">
              Tim GitHub: {selectedTemplate.githubTeams.join(", ")}
            </div>
          )}
        </div>
      )}

      <div className="row-actions">
        <button
          type="submit"
          className="btn-primary"
          disabled={submitting || !selectedTemplate}
        >
          {submitting ? "Mengirim..." : "Ajukan Onboarding"}
        </button>
      </div>
    </form>
  );
}
