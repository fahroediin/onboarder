import { useCallback, useEffect, useState } from "react";
import { OnboardingForm } from "../components/OnboardingForm.tsx";
import { SubjectDetailPanel } from "../components/SubjectDetailPanel.tsx";
import { SubjectsTable } from "../components/SubjectsTable.tsx";
import { api, ApiClientError } from "../lib/api.ts";
import type {
  AccessSubjectRecord,
  RoleTemplateRecord,
  SubjectDetailResponse,
  TriggerOnboardingPayload,
  UserRole,
} from "../lib/types.ts";

interface OnboardingPageProps {
  userRole: UserRole;
  onDataChanged: () => void;
}

export function OnboardingPage({
  userRole,
  onDataChanged,
}: OnboardingPageProps) {
  const [templates, setTemplates] = useState<RoleTemplateRecord[]>([]);
  const [subjects, setSubjects] = useState<AccessSubjectRecord[]>([]);
  const [selectedDetail, setSelectedDetail] =
    useState<SubjectDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState("");
  const [searchFilter, setSearchFilter] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [tplItems, subjItems] = await Promise.all([
        api.listTemplates(),
        api.listSubjects(
          searchFilter.trim() ? { search: searchFilter.trim() } : undefined,
        ),
      ]);
      setTemplates(tplItems);
      setSubjects(subjItems);
      const first = tplItems[0];
      if (first) {
        setSelectedTemplateKey(
          (prev) => prev || `${first.division}::${first.roleCode}`,
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat data onboarding.",
      );
    } finally {
      setLoading(false);
    }
  }, [searchFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function openDetail(subjectId: string): Promise<void> {
    setErrorMsg(null);
    try {
      const detail = await api.getSubjectDetail(subjectId);
      setSelectedDetail(detail);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal membuka detail subjek.",
      );
    }
  }

  async function handleSubmitPayload(
    payload: TriggerOnboardingPayload,
  ): Promise<boolean> {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const created = await api.triggerOnboarding(payload);
      setSuccessMsg(
        `Permintaan onboarding untuk ${created.subject.fullName} berhasil dicatat (${created.ledgerEntries.length} item akses).`,
      );
      await loadData();
      onDataChanged();
      await openDetail(created.subject.id);
      return true;
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengirim permintaan onboarding.",
      );
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="stack">
      <section className="panel stack">
        <div className="panel-header">
          <div>
            <h2>Request Onboarding Karyawan Baru</h2>
            <p className="field-hint">
              Catat episode akses baru berdasarkan template divisi dan role.
              Tugas Tahap 1 akan langsung dikirim ke antrean tim Infra.
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}
        {successMsg && <div className="alert alert-success">{successMsg}</div>}

        <OnboardingForm
          templates={templates}
          selectedTemplateKey={selectedTemplateKey}
          submitting={submitting}
          onSelectTemplateKey={setSelectedTemplateKey}
          onSubmitPayload={handleSubmitPayload}
          onValidationError={(msg) => setErrorMsg(msg)}
        />
      </section>

      {selectedDetail && (
        <SubjectDetailPanel
          key={selectedDetail.subject.id}
          detail={selectedDetail}
          userRole={userRole}
          onRefresh={openDetail}
          onClose={() => setSelectedDetail(null)}
        />
      )}

      <SubjectsTable
        subjects={subjects}
        loading={loading}
        searchFilter={searchFilter}
        onSearchChange={setSearchFilter}
        onReload={() => void loadData()}
        onSelectSubject={(id) => void openDetail(id)}
      />
    </div>
  );
}
