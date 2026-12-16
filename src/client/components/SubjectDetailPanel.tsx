import { useEffect, useState, type FormEvent } from "react";
import { api, ApiClientError } from "../lib/api.ts";
import type { SubjectDetailResponse, UserRole } from "../lib/types.ts";
import { SubjectStatusBadge } from "./StatusBadges.tsx";
import {
  AccessLedgerTable,
  AuditLogTable,
  canAdvanceStageTwo,
  formatSubjectSubtitle,
  StageTwoAdvanceForm,
  SubjectMetadataGrid,
  SubjectProfileEditForm,
} from "./SubjectDetailSections.tsx";

interface SubjectDetailPanelProps {
  detail: SubjectDetailResponse;
  userRole: UserRole;
  onRefresh: (subjectId: string) => Promise<void>;
  onClose: () => void;
}

export function SubjectDetailPanel({
  detail,
  userRole,
  onRefresh,
  onClose,
}: SubjectDetailPanelProps) {
  const { subject, ledgerEntries, auditLogs } = detail;
  const [companyEmail, setCompanyEmail] = useState(subject.companyEmail ?? "");
  const [googleAccountEmail, setGoogleAccountEmail] = useState(
    subject.googleAccountEmail ?? "",
  );
  const [githubUsername, setGithubUsername] = useState(
    subject.githubUsername ?? "",
  );
  const [personalEmail, setPersonalEmail] = useState(
    subject.personalEmail ?? "",
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setCompanyEmail(subject.companyEmail ?? "");
    setGoogleAccountEmail(subject.googleAccountEmail ?? "");
    setGithubUsername(subject.githubUsername ?? "");
    setPersonalEmail(subject.personalEmail ?? "");
  }, [
    subject.id,
    subject.companyEmail,
    subject.googleAccountEmail,
    subject.githubUsername,
    subject.personalEmail,
  ]);

  const showAdvanceForm = canAdvanceStageTwo(userRole, subject.status);
  const canEditProfile = subject.status !== "OFFBOARDED";

  async function handleUpdateProfile(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    setBusyId("profile");
    try {
      await api.updateOnboardingSubject(subject.id, {
        googleAccountEmail: googleAccountEmail.trim() || null,
        githubUsername: githubUsername.trim() || null,
        personalEmail: personalEmail.trim() || null,
      });
      setFeedback(
        "Profil subjek diperbarui. Klik Coba Ulang pada item gagal jika perlu menjadwalkan ulang.",
      );
      await onRefresh(subject.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memperbarui profil subjek.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleAdvance(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    setBusyId("advance");
    try {
      await api.advanceStageTwo(subject.id, companyEmail.trim());
      setFeedback("Subjek berhasil dilanjutkan ke Tahap 2.");
      await onRefresh(subject.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal melanjutkan ke Tahap 2.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetry(entryId: string): Promise<void> {
    setErrorMsg(null);
    setFeedback(null);
    setBusyId(entryId);
    try {
      await api.retryLedgerEntry(entryId);
      setFeedback("Permintaan coba ulang berhasil dijadwalkan.");
      await onRefresh(subject.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mencoba ulang item.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="panel stack" aria-label="Detail Episode Subjek">
      <div className="panel-header">
        <div>
          <h3>Detail Episode: {subject.fullName}</h3>
          <p className="field-hint">{formatSubjectSubtitle(subject)}</p>
        </div>
        <div className="row-actions">
          <SubjectStatusBadge status={subject.status} />
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onClose}
          >
            Tutup Detail
          </button>
        </div>
      </div>

      {feedback && <div className="alert alert-success">{feedback}</div>}
      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <SubjectMetadataGrid subject={subject} />

      {canEditProfile && (
        <SubjectProfileEditForm
          googleAccountEmail={googleAccountEmail}
          githubUsername={githubUsername}
          personalEmail={personalEmail}
          busy={busyId === "profile"}
          onChangeGoogleEmail={setGoogleAccountEmail}
          onChangeGithubUsername={setGithubUsername}
          onChangePersonalEmail={setPersonalEmail}
          onSubmit={(e) => void handleUpdateProfile(e)}
        />
      )}

      {showAdvanceForm && (
        <StageTwoAdvanceForm
          companyEmail={companyEmail}
          busy={busyId === "advance"}
          onChangeEmail={setCompanyEmail}
          onSubmit={(e) => void handleAdvance(e)}
        />
      )}

      <AccessLedgerTable
        entries={ledgerEntries}
        busyId={busyId}
        onRetry={(id) => void handleRetry(id)}
      />

      <AuditLogTable logs={auditLogs} />
    </section>
  );
}
