import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BatchPreviewPanel } from "../components/BatchPreviewPanel.tsx";
import { SingleOffboardCard } from "../components/SingleOffboardCard.tsx";
import { api, ApiClientError } from "../lib/api.ts";
import type { AccessSubjectRecord, BatchMatchPreview } from "../lib/types.ts";
import {
  parseBatchOffboardInput,
  translateSubjectStatus,
} from "../lib/ui-helpers.ts";

interface OffboardingPageProps {
  onDataChanged: () => void;
}

export function OffboardingPage({ onDataChanged }: OffboardingPageProps) {
  const [subjects, setSubjects] = useState<AccessSubjectRecord[]>([]);
  const [batchText, setBatchText] = useState("");
  const [sharedEffectiveAt, setSharedEffectiveAt] = useState("");
  const [preview, setPreview] = useState<BatchMatchPreview | null>(null);
  const [resolvedIds, setResolvedIds] = useState<Record<number, string>>({});
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadCandidates = useCallback(async () => {
    try {
      const all = await api.listSubjects();
      const eligible = all.filter(
        (s) =>
          s.status !== "OFFBOARDED" && s.status !== "OFFBOARDING_IN_PROGRESS",
      );
      setSubjects(eligible);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat daftar karyawan aktif.",
      );
    }
  }, []);

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  async function handleExecuteSingle(
    subjectId: string,
    effectiveAt: string | null,
  ): Promise<boolean> {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.triggerSingleOffboard(subjectId, effectiveAt);
      setSuccessMsg(
        `Offboarding untuk ${res.subject.fullName} berhasil diajukan dengan status ${translateSubjectStatus(res.subject.status)}.`,
      );
      await loadCandidates();
      onDataChanged();
      return true;
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memproses offboarding satuan.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewBatch(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setBatchConfirmOpen(false);

    const parsedLines = parseBatchOffboardInput(batchText, sharedEffectiveAt);
    if (parsedLines.length === 0) {
      setErrorMsg("Masukkan minimal satu nama, email, atau NIK karyawan.");
      return;
    }

    setBusy(true);
    try {
      const result = await api.previewBatchOffboard(parsedLines);
      setPreview(result);
      setResolvedIds({});
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memproses pratinjau batch offboarding.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleExecuteBatch(): Promise<void> {
    if (!preview) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const items = preview.items.map((item) => {
        const subjectId =
          item.matchStatus === "MATCHED"
            ? item.matchedSubject?.id
            : resolvedIds[item.index];
        return {
          subjectId,
          effectiveAt: item.effectiveAt ?? undefined,
        };
      });
      const res = await api.triggerBatchOffboard(items);
      setSuccessMsg(
        `Offboarding batch untuk ${res.items.length} karyawan berhasil diajukan.`,
      );
      setBatchText("");
      setSharedEffectiveAt("");
      setPreview(null);
      setResolvedIds({});
      setBatchConfirmOpen(false);
      await loadCandidates();
      onDataChanged();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengeksekusi batch offboarding.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}
      {successMsg && <div className="alert alert-success">{successMsg}</div>}

      <SingleOffboardCard
        subjects={subjects}
        busy={busy}
        onExecute={handleExecuteSingle}
        onValidationError={(msg) => setErrorMsg(msg)}
      />

      <section className="panel stack">
        <div>
          <h2>Offboarding Batch (Daftar Nama)</h2>
          <p className="field-hint">
            Tempel daftar karyawan satu per baris dengan format{" "}
            <span className="mono">Nama | YYYY-MM-DD</span> atau cukup{" "}
            <span className="mono">Nama</span>. Sistem akan mempratinjau
            pencocokan terlebih dahulu sebelum eksekusi.
          </p>
        </div>

        <form className="stack" onSubmit={(e) => void handlePreviewBatch(e)}>
          <div className="field">
            <label htmlFor="off-batch-lines">Daftar Karyawan</label>
            <textarea
              id="off-batch-lines"
              rows={5}
              placeholder={"Andi Wijaya | 2026-12-31\nBudi Santoso"}
              value={batchText}
              onChange={(e) => {
                setBatchText(e.target.value);
                setPreview(null);
                setBatchConfirmOpen(false);
              }}
            />
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="off-batch-shared-date">
                Tanggal Efektif Bersama (Opsional jika tidak ditulis per baris)
              </label>
              <input
                id="off-batch-shared-date"
                type="date"
                value={sharedEffectiveAt}
                onChange={(e) => setSharedEffectiveAt(e.target.value)}
              />
            </div>
          </div>

          <div className="row-actions">
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Memeriksa..." : "Pratinjau Pencocokan"}
            </button>
          </div>
        </form>

        {preview && (
          <BatchPreviewPanel
            preview={preview}
            resolvedIds={resolvedIds}
            confirmOpen={batchConfirmOpen}
            submitting={busy}
            onSelectCandidate={(idx, id) =>
              setResolvedIds((prev) => ({ ...prev, [idx]: id }))
            }
            onRequestConfirm={() => setBatchConfirmOpen(true)}
            onCancelConfirm={() => setBatchConfirmOpen(false)}
            onConfirmExecute={() => void handleExecuteBatch()}
          />
        )}
      </section>
    </div>
  );
}
