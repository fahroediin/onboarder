import { useCallback, useEffect, useState } from "react";
import { InfraTaskCard } from "../components/InfraTaskCard.tsx";
import { api, ApiClientError } from "../lib/api.ts";
import type { InfraTaskItem, InfraTaskKind } from "../lib/types.ts";

interface InfraQueuePageProps {
  onDataChanged: () => void;
}

export function InfraQueuePage({ onDataChanged }: InfraQueuePageProps) {
  const [tasks, setTasks] = useState<InfraTaskItem[]>([]);
  const [kindFilter, setKindFilter] = useState<"" | InfraTaskKind>("");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const items = await api.listInfraTasks(kindFilter || undefined);
      setTasks(items);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat antrean tugas Infra.",
      );
    } finally {
      setLoading(false);
    }
  }, [kindFilter]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  async function handleCompleted(message: string): Promise<void> {
    setSuccessMsg(message);
    await loadTasks();
    onDataChanged();
  }

  return (
    <section className="panel stack">
      <div className="panel-header">
        <div>
          <h2>Antrean Tugas Infra ({tasks.length} Terbuka)</h2>
          <p className="field-hint">
            Selesaikan pembuatan atau pencabutan akun manual dan item yang gagal
            otomatisasi API.
          </p>
        </div>
        <div className="row-actions">
          <select
            aria-label="Filter jenis tugas"
            value={kindFilter}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "PROVISION" || val === "REVOCATION") {
                setKindFilter(val);
              } else {
                setKindFilter("");
              }
            }}
          >
            <option value="">Semua Jenis Tugas</option>
            <option value="PROVISION">Provisioning Saja</option>
            <option value="REVOCATION">Pencabutan Saja</option>
          </select>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void loadTasks()}
          >
            Muat Ulang
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      {loading ? (
        <p className="field-hint">Memuat antrean tugas...</p>
      ) : tasks.length === 0 ? (
        <div className="subcard">
          Tidak ada tugas Infra yang terbuka pada filter ini.
        </div>
      ) : (
        <div className="stack">
          {tasks.map((task) => (
            <InfraTaskCard
              key={task.entry.id}
              task={task}
              onCompleted={handleCompleted}
            />
          ))}
        </div>
      )}
    </section>
  );
}
