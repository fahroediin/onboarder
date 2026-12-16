import type { FormEvent } from "react";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  AuditLogDto,
  UserRole,
} from "../lib/types.ts";
import { formatDateTimeId, translateProviderLabel } from "../lib/ui-helpers.ts";
import { LedgerStatusBadge } from "./StatusBadges.tsx";

export function canAdvanceStageTwo(
  userRole: UserRole,
  status: AccessSubjectRecord["status"],
): boolean {
  return (
    (userRole === "INFRA" || userRole === "ADMIN") &&
    status === "ONBOARDING_STAGE_1"
  );
}

export function formatSubjectSubtitle(subject: AccessSubjectRecord): string {
  const base = `${subject.division} / ${subject.roleCode}`;
  return subject.externalSubjectKey
    ? `${base} | NIK: ${subject.externalSubjectKey}`
    : base;
}

export function SubjectMetadataGrid({
  subject,
}: {
  subject: AccessSubjectRecord;
}) {
  return (
    <div className="grid-2 subcard">
      <div>
        <strong>Email Perusahaan:</strong>{" "}
        <span>{subject.companyEmail ?? "Belum dibuat"}</span>
      </div>
      <div>
        <strong>Email Google:</strong>{" "}
        <span>{subject.googleAccountEmail ?? "Tidak diisi"}</span>
      </div>
      <div>
        <strong>Username GitHub:</strong>{" "}
        <span>{subject.githubUsername ?? "Tidak diisi"}</span>
      </div>
      <div>
        <strong>Jadwal Offboarding:</strong>{" "}
        <span>{formatDateTimeId(subject.offboardEffectiveAt)}</span>
      </div>
    </div>
  );
}

export function SubjectProfileEditForm({
  googleAccountEmail,
  githubUsername,
  personalEmail,
  busy,
  onChangeGoogleEmail,
  onChangeGithubUsername,
  onChangePersonalEmail,
  onSubmit,
}: {
  googleAccountEmail: string;
  githubUsername: string;
  personalEmail: string;
  busy: boolean;
  onChangeGoogleEmail: (val: string) => void;
  onChangeGithubUsername: (val: string) => void;
  onChangePersonalEmail: (val: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="subcard stack" onSubmit={onSubmit}>
      <h4>Perbarui Akun Google / Profil Subjek</h4>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="edit-google-email">Email Akun Google</label>
          <input
            id="edit-google-email"
            type="email"
            placeholder="nama@gmail.com"
            value={googleAccountEmail}
            onChange={(e) => onChangeGoogleEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="edit-github-username">Username GitHub</label>
          <input
            id="edit-github-username"
            type="text"
            placeholder="username-github"
            value={githubUsername}
            onChange={(e) => onChangeGithubUsername(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="edit-personal-email">Email Pribadi</label>
          <input
            id="edit-personal-email"
            type="email"
            placeholder="nama@contoh.com"
            value={personalEmail}
            onChange={(e) => onChangePersonalEmail(e.target.value)}
          />
        </div>
        <div className="row-actions">
          <button type="submit" className="btn-secondary" disabled={busy}>
            {busy ? "Menyimpan..." : "Simpan Profil"}
          </button>
        </div>
      </div>
    </form>
  );
}

export function StageTwoAdvanceForm({
  companyEmail,
  busy,
  onChangeEmail,
  onSubmit,
}: {
  companyEmail: string;
  busy: boolean;
  onChangeEmail: (val: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="subcard stack" onSubmit={onSubmit}>
      <h4>Lanjutkan ke Tahap 2 (Isi Email Perusahaan)</h4>
      <div className="grid-2">
        <div className="field">
          <label htmlFor="advance-company-email">Email Perusahaan</label>
          <input
            id="advance-company-email"
            type="email"
            placeholder="nama@example.com"
            value={companyEmail}
            onChange={(e) => onChangeEmail(e.target.value)}
            required
          />
        </div>
        <div className="row-actions">
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Memproses..." : "Aktifkan Tahap 2"}
          </button>
        </div>
      </div>
    </form>
  );
}

export function AccessLedgerTable({
  entries,
  busyId,
  onRetry,
}: {
  entries: AccessLedgerEntryRecord[];
  busyId: string | null;
  onRetry: (entryId: string) => void;
}) {
  return (
    <div>
      <h4>Access Ledger ({entries.length} Item)</h4>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Layanan</th>
              <th>Mode</th>
              <th>Tahap</th>
              <th>Target</th>
              <th>Status</th>
              <th>Catatan / Error</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const canRetry =
                entry.status === "FAILED" ||
                entry.status === "REVOCATION_FAILED";
              return (
                <tr key={entry.id}>
                  <td>{translateProviderLabel(entry.provider)}</td>
                  <td>{entry.executionMode}</td>
                  <td>Tahap {entry.stage}</td>
                  <td className="mono">{entry.targetResource}</td>
                  <td>
                    <LedgerStatusBadge status={entry.status} />
                  </td>
                  <td>
                    {entry.lastError ? (
                      <span className="field-hint">{entry.lastError}</span>
                    ) : (
                      <span>{entry.evidenceNote ?? "-"}</span>
                    )}
                  </td>
                  <td>
                    {canRetry ? (
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={busyId === entry.id}
                        onClick={() => onRetry(entry.id)}
                      >
                        {busyId === entry.id ? "Memproses..." : "Coba Ulang"}
                      </button>
                    ) : (
                      "-"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AuditLogTable({ logs }: { logs: AuditLogDto[] }) {
  return (
    <div>
      <h4>Riwayat Audit Terbaru</h4>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Waktu</th>
              <th>Aksi</th>
              <th>Tipe Aktor</th>
              <th>ID Aktor</th>
            </tr>
          </thead>
          <tbody>
            {logs.slice(0, 10).map((log) => (
              <tr key={log.id}>
                <td>{formatDateTimeId(log.createdAt)}</td>
                <td className="mono">{log.action}</td>
                <td>{log.actorType}</td>
                <td className="mono">{log.actorId ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
