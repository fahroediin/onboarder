import { useState, type FormEvent } from "react";
import { api, ApiClientError } from "../lib/api.ts";
import type { PublicApiKey } from "../lib/types.ts";
import { formatDateTimeId } from "../lib/ui-helpers.ts";

interface ApiKeysSectionProps {
  apiKeys: PublicApiKey[];
  onReload: () => Promise<void>;
}

export function ApiKeysSection({ apiKeys, onReload }: ApiKeysSectionProps) {
  const [label, setLabel] = useState("");
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleCreate(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMsg(null);
    setCreatedRawKey(null);
    if (!label.trim()) {
      setErrorMsg("Label API key wajib diisi.");
      return;
    }
    setBusy(true);
    try {
      const created = await api.createApiKey(label.trim());
      setCreatedRawKey(created.rawKey);
      setLabel("");
      await onReload();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuat API key.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string): Promise<void> {
    setErrorMsg(null);
    setBusy(true);
    try {
      await api.revokeApiKey(id);
      await onReload();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mencabut API key.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack">
      <div>
        <h2>API Key Integrasi HRIS</h2>
        <p className="field-hint">
          Kelola kunci API header X-API-Key untuk endpoint webhook HRIS masa
          depan (/api/v1/events/onboard dan /api/v1/events/offboard).
        </p>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {createdRawKey && (
        <div className="alert alert-warn" role="status">
          <strong>Salin API Key Baru Sekarang:</strong>{" "}
          <span className="mono">{createdRawKey}</span>
          <div className="field-hint">
            Kunci ini hanya ditampilkan satu kali dan tidak dapat dilihat lagi.
          </div>
        </div>
      )}

      <form className="grid-2" onSubmit={(e) => void handleCreate(e)}>
        <div className="field">
          <label htmlFor="api-key-label">Label API Key</label>
          <input
            id="api-key-label"
            type="text"
            placeholder="Contoh: HRIS Produksi"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            required
          />
        </div>
        <div className="row-actions">
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Membuat..." : "Buat API Key HRIS"}
          </button>
        </div>
      </form>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Label</th>
              <th>Prefix</th>
              <th>Status</th>
              <th>Terakhir Dipakai</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {apiKeys.length === 0 ? (
              <tr>
                <td colSpan={5} className="field-hint">
                  Belum ada API key terdaftar.
                </td>
              </tr>
            ) : (
              apiKeys.map((key) => (
                <tr key={key.id}>
                  <td>{key.label}</td>
                  <td className="mono">{key.keyPrefix}...</td>
                  <td>
                    {key.revokedAt ? (
                      <span className="badge badge-danger">Dicabut</span>
                    ) : (
                      <span className="badge badge-success">Aktif</span>
                    )}
                  </td>
                  <td>{formatDateTimeId(key.lastUsedAt)}</td>
                  <td>
                    {!key.revokedAt ? (
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        disabled={busy}
                        onClick={() => void handleRevoke(key.id)}
                      >
                        Cabut Kunci
                      </button>
                    ) : (
                      "-"
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
