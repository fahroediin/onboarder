import { useState, type FormEvent } from "react";
import type { AccessSubjectRecord } from "../lib/types.ts";

interface SingleOffboardCardProps {
  subjects: AccessSubjectRecord[];
  busy: boolean;
  onExecute: (
    subjectId: string,
    effectiveAt: string | null,
  ) => Promise<boolean>;
  onValidationError: (msg: string) => void;
}

export function SingleOffboardCard({
  subjects,
  busy,
  onExecute,
  onValidationError,
}: SingleOffboardCardProps) {
  const [selectedSubjectId, setSelectedSubjectId] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const effectiveSubjectId = selectedSubjectId || subjects[0]?.id || "";

  function handleReview(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!effectiveSubjectId) {
      onValidationError("Pilih karyawan yang akan di-offboard.");
      return;
    }
    setConfirmOpen(true);
  }

  async function handleConfirm(): Promise<void> {
    const ok = await onExecute(effectiveSubjectId, effectiveAt.trim() || null);
    if (ok) {
      setConfirmOpen(false);
      setEffectiveAt("");
      setSelectedSubjectId("");
    }
  }

  return (
    <section className="panel stack">
      <div>
        <h2>Offboarding Satuan</h2>
        <p className="field-hint">
          Ajukan pencabutan akses untuk satu karyawan, baik seketika maupun
          terjadwal pada tanggal berakhir.
        </p>
      </div>

      <form className="stack" onSubmit={handleReview}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="off-single-subject">Pilih Karyawan</label>
            <select
              id="off-single-subject"
              value={effectiveSubjectId}
              onChange={(e) => {
                setSelectedSubjectId(e.target.value);
                setConfirmOpen(false);
              }}
            >
              {subjects.length === 0 && (
                <option value="">Tidak ada karyawan aktif tersedia</option>
              )}
              {subjects.map((subj) => (
                <option key={subj.id} value={subj.id}>
                  {subj.fullName} ({subj.division}/{subj.roleCode})
                  {subj.companyEmail ? ` - ${subj.companyEmail}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="off-single-date">
              Tanggal Efektif (Opsional, kosongkan untuk seketika)
            </label>
            <input
              id="off-single-date"
              type="date"
              value={effectiveAt}
              onChange={(e) => {
                setEffectiveAt(e.target.value);
                setConfirmOpen(false);
              }}
            />
          </div>
        </div>

        {!confirmOpen ? (
          <div className="row-actions">
            <button
              type="submit"
              className="btn-primary"
              disabled={busy || !effectiveSubjectId}
            >
              Tinjau Offboarding Satuan
            </button>
          </div>
        ) : (
          <div className="confirm-box">
            <strong>Konfirmasi Offboarding Satuan</strong>
            <p>
              Pastikan karyawan terpilih dan tanggal efektif (
              {effectiveAt || "Seketika"}) sudah benar sebelum pencabutan akses
              diproses.
            </p>
            <div className="row-actions">
              <button
                type="button"
                className="btn-danger"
                disabled={busy}
                onClick={() => void handleConfirm()}
              >
                {busy ? "Memproses..." : "Konfirmasi Offboarding"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => setConfirmOpen(false)}
              >
                Batal
              </button>
            </div>
          </div>
        )}
      </form>
    </section>
  );
}
