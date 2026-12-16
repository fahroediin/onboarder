import { useCallback, useEffect, useState } from "react";
import {
  InProgressMonitoringTable,
  ScheduledMonitoringTable,
} from "../components/MonitoringTables.tsx";
import { SubjectStatusBadge } from "../components/StatusBadges.tsx";
import { SubjectDetailPanel } from "../components/SubjectDetailPanel.tsx";
import { api, ApiClientError } from "../lib/api.ts";
import type {
  OffboardingMonitoringItem,
  SubjectDetailResponse,
  UserRole,
} from "../lib/types.ts";
import { formatDateTimeId } from "../lib/ui-helpers.ts";

interface MonitoringPageProps {
  userRole: UserRole;
  onDataChanged: () => void;
}

export function MonitoringPage({
  userRole,
  onDataChanged,
}: MonitoringPageProps) {
  const [items, setItems] = useState<OffboardingMonitoringItem[]>([]);
  const [selectedDetail, setSelectedDetail] =
    useState<SubjectDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadMonitoring = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await api.listOffboardingMonitoring();
      setItems(data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat data monitoring offboarding.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMonitoring();
  }, [loadMonitoring]);

  async function openDetail(subjectId: string): Promise<void> {
    setErrorMsg(null);
    try {
      const detail = await api.getSubjectDetail(subjectId);
      setSelectedDetail(detail);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat detail offboarding.",
      );
    }
  }

  async function handleCancelScheduled(subjectId: string): Promise<void> {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyId(subjectId);
    try {
      const result = await api.cancelScheduledOffboard(subjectId);
      setSuccessMsg(
        `Jadwal offboarding untuk ${result.subject.fullName} berhasil dibatalkan.`,
      );
      await loadMonitoring();
      onDataChanged();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal membatalkan jadwal offboarding.",
      );
    } finally {
      setBusyId(null);
    }
  }

  const inProgress = items.filter(
    (item) => item.subject.status === "OFFBOARDING_IN_PROGRESS",
  );
  const scheduled = items.filter(
    (item) => item.subject.status === "OFFBOARDING_SCHEDULED",
  );
  const completed = items.filter(
    (item) => item.subject.status === "OFFBOARDED",
  );
  const canCancel = userRole === "HR" || userRole === "ADMIN";

  return (
    <div className="stack">
      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      <section className="panel stack">
        <div className="panel-header">
          <div>
            <h2>Monitoring Offboarding Berjalan ({inProgress.length})</h2>
            <p className="field-hint">
              Status karyawan hanya berubah menjadi Selesai Offboarding setelah
              100 persen item Access Ledger dicabut.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void loadMonitoring()}
          >
            Muat Ulang
          </button>
        </div>

        {loading ? (
          <p className="field-hint">Memuat daftar monitoring...</p>
        ) : (
          <InProgressMonitoringTable
            items={inProgress}
            onSelectSubject={(id) => void openDetail(id)}
          />
        )}
      </section>

      <section className="panel stack">
        <h3>Offboarding Terjadwal Mendatang ({scheduled.length})</h3>
        <ScheduledMonitoringTable
          items={scheduled}
          canCancel={canCancel}
          busyId={busyId}
          onSelectSubject={(id) => void openDetail(id)}
          onCancelScheduled={(id) => void handleCancelScheduled(id)}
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

      {completed.length > 0 && (
        <section className="panel stack">
          <h3>Riwayat Selesai Offboarding ({completed.length})</h3>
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
                {completed.map((item) => (
                  <tr key={item.subject.id}>
                    <td>
                      <strong>{item.subject.fullName}</strong> (
                      {item.subject.division}/{item.subject.roleCode})
                    </td>
                    <td>
                      {formatDateTimeId(item.subject.offboardEffectiveAt)}
                    </td>
                    <td>
                      <SubjectStatusBadge status={item.subject.status} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => void openDetail(item.subject.id)}
                      >
                        Detail
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
