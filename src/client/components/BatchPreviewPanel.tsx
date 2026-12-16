import type { BatchMatchItem, BatchMatchPreview } from "../lib/types.ts";
import { BatchMatchRow, BatchSummaryBadges } from "./BatchPreviewParts.tsx";

interface BatchPreviewPanelProps {
  preview: BatchMatchPreview;
  resolvedIds: Record<number, string>;
  confirmOpen: boolean;
  submitting: boolean;
  onSelectCandidate: (index: number, subjectId: string) => void;
  onRequestConfirm: () => void;
  onCancelConfirm: () => void;
  onConfirmExecute: () => void;
}

function isItemReady(
  item: BatchMatchItem,
  resolvedIds: Record<number, string>,
): boolean {
  if (item.matchStatus === "MATCHED" && item.matchedSubject) {
    return true;
  }
  return item.matchStatus === "AMBIGUOUS" && Boolean(resolvedIds[item.index]);
}

export function BatchPreviewPanel({
  preview,
  resolvedIds,
  confirmOpen,
  submitting,
  onSelectCandidate,
  onRequestConfirm,
  onCancelConfirm,
  onConfirmExecute,
}: BatchPreviewPanelProps) {
  const readyCount = preview.items.filter((item) =>
    isItemReady(item, resolvedIds),
  ).length;

  const hasBlockers =
    preview.summary.notFound > 0 ||
    preview.summary.alreadyOffboarding > 0 ||
    preview.summary.duplicates > 0 ||
    readyCount !== preview.items.length ||
    preview.items.length === 0;

  return (
    <div className="stack subcard">
      <div className="panel-header">
        <h4>Hasil Pratinjau Pencocokan Batch</h4>
        <BatchSummaryBadges summary={preview.summary} />
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Baris Input</th>
              <th>Tanggal Efektif</th>
              <th>Status Pencocokan</th>
              <th>Karyawan Terpilih</th>
            </tr>
          </thead>
          <tbody>
            {preview.items.map((item) => (
              <BatchMatchRow
                key={`${item.index}-${item.query}`}
                item={item}
                selectedCandidateId={resolvedIds[item.index] ?? ""}
                onSelectCandidate={onSelectCandidate}
              />
            ))}
          </tbody>
        </table>
      </div>

      {hasBlockers && (
        <div className="alert alert-warn">
          Pastikan seluruh baris berstatus Cocok atau kandidat ambigu telah
          dipilih sebelum mengeksekusi offboarding batch.
        </div>
      )}

      {!confirmOpen ? (
        <div className="row-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={hasBlockers}
            onClick={onRequestConfirm}
          >
            Lanjutkan ke Konfirmasi ({readyCount} Karyawan)
          </button>
        </div>
      ) : (
        <div
          className="confirm-box"
          role="region"
          aria-label="Konfirmasi Batch"
        >
          <strong>Konfirmasi Eksekusi Offboarding Batch</strong>
          <p>
            Anda akan mengajukan pencabutan akses untuk {readyCount} karyawan.
            Akses dengan tanggal efektif hari ini atau lebih awal akan segera
            masuk proses pencabutan.
          </p>
          <div className="row-actions">
            <button
              type="button"
              className="btn-danger"
              disabled={submitting}
              onClick={onConfirmExecute}
            >
              {submitting
                ? "Memproses..."
                : "Konfirmasi dan Eksekusi Offboarding Batch"}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={submitting}
              onClick={onCancelConfirm}
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
