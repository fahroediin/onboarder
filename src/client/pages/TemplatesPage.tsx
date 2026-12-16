import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  TemplatesFormCard,
  type TemplateFormState,
} from "../components/TemplatesFormCard.tsx";
import { TemplatesTable } from "../components/TemplatesTable.tsx";
import { api, ApiClientError } from "../lib/api.ts";
import type { RoleTemplateRecord } from "../lib/types.ts";
import { splitCsvList } from "../lib/ui-helpers.ts";

const EMPTY_FORM: TemplateFormState = {
  division: "TECH",
  roleCode: "",
  displayName: "",
  requiredAccounts: ["MAIL_ROUNDCUBE", "SOP_EMAIL"],
  githubTeamsText: "",
  driveFolders: [],
  pmTargets: [],
  sopLinks: [],
  emailTemplateBody: "",
};

export function TemplatesPage() {
  const [templates, setTemplates] = useState<RoleTemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [form, setForm] = useState<TemplateFormState>(EMPTY_FORM);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const items = await api.listTemplates();
      setTemplates(items);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat template role.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  function selectTemplateForEdit(tpl: RoleTemplateRecord): void {
    setForm({
      division: tpl.division,
      roleCode: tpl.roleCode,
      displayName: tpl.displayName,
      requiredAccounts: [...tpl.requiredAccounts],
      githubTeamsText: tpl.githubTeams.join(", "),
      driveFolders: [...tpl.driveFolders],
      pmTargets: [...tpl.pmTargets],
      sopLinks: [...tpl.sopLinks],
      emailTemplateBody: tpl.emailTemplateBody,
    });
    setErrorMsg(null);
    setSuccessMsg(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      const saved = await api.upsertTemplate({
        division: form.division.trim().toUpperCase(),
        roleCode: form.roleCode.trim().toUpperCase(),
        displayName: form.displayName.trim(),
        requiredAccounts: form.requiredAccounts,
        githubTeams: splitCsvList(form.githubTeamsText),
        driveFolders: form.driveFolders,
        pmTargets: form.pmTargets,
        sopLinks: form.sopLinks,
        emailTemplateBody: form.emailTemplateBody,
      });
      setSuccessMsg(
        `Template ${saved.division} / ${saved.roleCode} berhasil disimpan.`,
      );
      await loadTemplates();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan template role.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(tpl: RoleTemplateRecord): Promise<void> {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await api.deleteTemplate(tpl.id);
      setSuccessMsg(
        `Template ${tpl.division} / ${tpl.roleCode} berhasil dihapus.`,
      );
      await loadTemplates();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menghapus template role.",
      );
    }
  }

  return (
    <div className="stack">
      <TemplatesFormCard
        form={form}
        saving={saving}
        errorMsg={errorMsg}
        successMsg={successMsg}
        onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        onReset={() => setForm(EMPTY_FORM)}
        onSave={(e) => void handleSave(e)}
      />

      <TemplatesTable
        templates={templates}
        loading={loading}
        onEdit={selectTemplateForEdit}
        onDelete={(tpl) => void handleDelete(tpl)}
      />
    </div>
  );
}
