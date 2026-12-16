import { useState, type FormEvent } from "react";
import { api, ApiClientError } from "../lib/api.ts";
import type { InfraTaskItem } from "../lib/types.ts";
import { translateProviderLabel } from "../lib/ui-helpers.ts";
import { LedgerStatusBadge } from "./StatusBadges.tsx";

interface InfraTaskCardProps {
  task: InfraTaskItem;
  onCompleted: (message: string) => Promise<void>;
}

export function InfraTaskCard({ task, onCompleted }: InfraTaskCardProps) {
  const { entry, subject, taskKind } = task;
  const isMailRoundcube = entry.provider === "MAIL_ROUNDCUBE";
  const [companyEmail, setCompanyEmail] = useState(subject.companyEmail ?? "");
  const [externalIdentifier, setExternalIdentifier] = useState(
    entry.externalIdentifier ?? "",
  );
  const [evidenceNote, setEvidenceNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    if (taskKind === "PROVISION" && isMailRoundcube && !companyEmail.trim()) {
      setErrorMsg("Email perusahaan wajib diisi untuk tugas Email Roundcube.");
      return;
    }

    setSubmitting(true);
    try {
      if (taskKind === "PROVISION") {
        await api.completeProvisionTask(entry.id, {
          companyEmail: isMailRoundcube ? companyEmail.trim() : undefined,
          externalIdentifier: externalIdentifier.trim() || undefined,
          evidenceNote: evidenceNote.trim() || undefined,
        });
        await onCompleted(
          `Tugas provisioning ${translateProviderLabel(entry.provider)} untuk ${subject.fullName} telah diselesaikan.`,
        );
      } else {
        await api.completeRevocationTask(entry.id, {
          evidenceNote: evidenceNote.trim() || undefined,
        });
        await onCompleted(
          `Pencabutan ${translateProviderLabel(entry.provider)} untuk ${subject.fullName} telah dikonfirmasi.`,
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyelesaikan tugas Infra.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="subcard stack">
      <div className="panel-header">
        <div>
          <strong>
            {subject.fullName} ({subject.division} / {subject.roleCode})
          </strong>
          <div className="field-hint">
            {translateProviderLabel(entry.provider)} | Target:{" "}
            <span className="mono">{entry.targetResource}</span>
          </div>
          {subject.companyEmail && (
            <div className="field-hint">
              Email Perusahaan: {subject.companyEmail}
            </div>
          )}
        </div>
        <div className="row-actions">
          <span
            className={
              taskKind === "REVOCATION"
                ? "badge badge-danger"
                : "badge badge-info"
            }
          >
            {taskKind === "REVOCATION" ? "Pencabutan" : "Provisioning"}
          </span>
          <LedgerStatusBadge status={entry.status} />
        </div>
      </div>

      {entry.lastError && (
        <div className="alert alert-warn">
          Error sebelumnya: {entry.lastError}
        </div>
      )}
      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <form className="stack" onSubmit={(e) => void handleSubmit(e)}>
        <div className="grid-2">
          {taskKind === "PROVISION" && isMailRoundcube && (
            <div className="field">
              <label htmlFor={`email-${entry.id}`}>
                Email Perusahaan (Wajib untuk Tahap 2)
              </label>
              <input
                id={`email-${entry.id}`}
                type="email"
                placeholder="nama@example.com"
                value={companyEmail}
                onChange={(e) => setCompanyEmail(e.target.value)}
                required
              />
            </div>
          )}

          {taskKind === "PROVISION" && (
            <div className="field">
              <label htmlFor={`ext-${entry.id}`}>
                Identifier / Username Akun (Opsional)
              </label>
              <input
                id={`ext-${entry.id}`}
                type="text"
                placeholder="Contoh: username OutSystems / VPN"
                value={externalIdentifier}
                onChange={(e) => setExternalIdentifier(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor={`note-${entry.id}`}>
              Catatan Bukti Penyelesaian (Opsional)
            </label>
            <input
              id={`note-${entry.id}`}
              type="text"
              placeholder="Contoh: Akun dibuat di server mail / dinonaktifkan"
              value={evidenceNote}
              onChange={(e) => setEvidenceNote(e.target.value)}
            />
          </div>
        </div>

        <div className="row-actions">
          <button
            type="submit"
            className={taskKind === "REVOCATION" ? "btn-danger" : "btn-primary"}
            disabled={submitting}
          >
            {submitting
              ? "Menyimpan..."
              : taskKind === "REVOCATION"
                ? "Konfirmasi Pencabutan Selesai"
                : "Tandai Selesai Provisioning"}
          </button>
        </div>
      </form>
    </article>
  );
}
