import { SubjectStatusBadge } from "../components/StatusBadges.tsx";
import type { AccessSubjectRecord } from "../lib/types.ts";
import { formatDateTimeId } from "../lib/ui-helpers.ts";

interface SubjectsTableProps {
  subjects: AccessSubjectRecord[];
  loading: boolean;
  searchFilter: string;
  onSearchChange: (value: string) => void;
  onReload: () => void;
  onSelectSubject: (subjectId: string) => void;
}

export function SubjectsTable({
  subjects,
  loading,
  searchFilter,
  onSearchChange,
  onReload,
  onSelectSubject,
}: SubjectsTableProps) {
  return (
    <section className="panel stack">
      <div className="panel-header">
        <h3>Daftar Episode Karyawan ({subjects.length})</h3>
        <div className="row-actions">
          <input
            aria-label="Cari karyawan"
            type="search"
            placeholder="Cari nama, email, atau NIK..."
            value={searchFilter}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          <button type="button" className="btn-secondary" onClick={onReload}>
            Muat Ulang
          </button>
        </div>
      </div>

      {loading ? (
        <p className="field-hint">Memuat daftar episode...</p>
      ) : subjects.length === 0 ? (
        <p className="field-hint">Belum ada episode onboarding tercatat.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nama</th>
                <th>Divisi / Role</th>
                <th>Email Perusahaan</th>
                <th>Status</th>
                <th>Diperbarui</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((subject) => (
                <tr key={subject.id}>
                  <td>
                    <strong>{subject.fullName}</strong>
                    {subject.externalSubjectKey && (
                      <div className="field-hint mono">
                        {subject.externalSubjectKey}
                      </div>
                    )}
                  </td>
                  <td>
                    {subject.division} / {subject.roleCode}
                  </td>
                  <td>{subject.companyEmail ?? "Menunggu Infra"}</td>
                  <td>
                    <SubjectStatusBadge status={subject.status} />
                  </td>
                  <td>{formatDateTimeId(subject.updatedAt)}</td>
                  <td>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => onSelectSubject(subject.id)}
                    >
                      Lihat Detail
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
