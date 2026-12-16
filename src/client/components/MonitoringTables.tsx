import type {
  AccessLedgerEntryRecord,
  OffboardingMonitoringItem,
} from "../lib/types.ts";
import { formatDateTimeId, translateProviderLabel } from "../lib/ui-helpers.ts";
import { SubjectStatusBadge } from "./StatusBadges.tsx";

function summarizeProgress(entries: AccessLedgerEntryRecord[]): {
  autoRevoked: number;
  autoTotal: number;
  manualRevoked: number;
  manualTotal: number;
  pendingLabels: string[];
} {
  let autoRevoked = 0;
  let autoTotal = 0;
  let manualRevoked = 0;
  let manualTotal = 0;
  const pendingLabels: string[] = [];

  for (const entry of entries) {
    if (entry.executionMode === "AUTO_API") {
      autoTotal += 1;
      if (entry.status === "REVOKED") autoRevoked += 1;
    } else {
      manualTotal += 1;
      if (entry.status === "REVOKED") {
        manualRevoked += 1;
      } else {
        pendingLabels.push(translateProviderLabel(entry.provider));
      }
    }
  }
  return { autoRevoked, autoTotal, manualRevoked, manualTotal, pendingLabels };
}

export function InProgressMonitoringTable({
  items,
  onSelectSubject,
}: {
  items: OffboardingMonitoringItem[];
  onSelectSubject: (subjectId: string) => void;
}) {
  if (items.length === 0) {
    return (
      <p className="field-hint">
        Tidak ada proses offboarding berjalan saat ini.
      </p>
    );
  }
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Nama / Role</th>
            <th>Efektif</th>
            <th>Auto API</th>
            <th>Tugas Infra</th>
            <th>SLA</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const prog = summarizeProgress(item.ledgerEntries);
            return (
              <tr key={item.subject.id}>
                <td>
                  <strong>{item.subject.fullName}</strong>
                  <div className="field-hint">
                    {item.subject.division} / {item.subject.roleCode}
                  </div>
                  {prog.pendingLabels.length > 0 && (
                    <div className="field-hint">
                      Menunggu Infra: {prog.pendingLabels.join(", ")}
                    </div>
                  )}
                </td>
                <td>{formatDateTimeId(item.subject.offboardEffectiveAt)}</td>
                <td>
                  {prog.autoRevoked}/{prog.autoTotal} Dicabut
                </td>
                <td>
                  {prog.manualRevoked}/{prog.manualTotal} Selesai
                </td>
                <td>
                  {item.isSlaOverdue ? (
                    <span className="badge badge-danger">Melewati SLA</span>
                  ) : (
                    <span className="badge badge-info">Dalam Batas SLA</span>
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => onSelectSubject(item.subject.id)}
                  >
                    Detail
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ScheduledMonitoringTable({
  items,
  canCancel,
  busyId,
  onSelectSubject,
  onCancelScheduled,
}: {
  items: OffboardingMonitoringItem[];
  canCancel: boolean;
  busyId: string | null;
  onSelectSubject: (subjectId: string) => void;
  onCancelScheduled: (subjectId: string) => void;
}) {
  if (items.length === 0) {
    return <p className="field-hint">Tidak ada offboarding terjadwal.</p>;
  }
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Nama / Role</th>
            <th>Tanggal Efektif</th>
            <th>Status</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.subject.id}>
              <td>
                <strong>{item.subject.fullName}</strong>
                <div className="field-hint">
                  {item.subject.division} / {item.subject.roleCode}
                </div>
              </td>
              <td>{formatDateTimeId(item.subject.offboardEffectiveAt)}</td>
              <td>
                <SubjectStatusBadge status={item.subject.status} />
              </td>
              <td>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => onSelectSubject(item.subject.id)}
                  >
                    Detail
                  </button>
                  {canCancel && (
                    <button
                      type="button"
                      className="btn-danger btn-sm"
                      disabled={busyId === item.subject.id}
                      onClick={() => onCancelScheduled(item.subject.id)}
                    >
                      {busyId === item.subject.id
                        ? "Membatalkan..."
                        : "Batalkan Jadwal"}
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
