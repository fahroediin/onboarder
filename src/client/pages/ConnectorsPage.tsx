import { useCallback, useEffect, useState } from "react";
import { ApiKeysSection } from "../components/ApiKeysSection.tsx";
import { ConnectorEditorCard } from "../components/ConnectorEditorCard.tsx";
import { api, ApiClientError } from "../lib/api.ts";
import type { MaskedConnectorConfig, PublicApiKey } from "../lib/types.ts";
import { ALL_PROVIDER_CODES } from "../lib/ui-helpers.ts";

export function ConnectorsPage() {
  const [connectors, setConnectors] = useState<MaskedConnectorConfig[]>([]);
  const [apiKeys, setApiKeys] = useState<PublicApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [connItems, keyItems] = await Promise.all([
        api.listConnectors(),
        api.listApiKeys(),
      ]);
      setConnectors(connItems);
      setApiKeys(keyItems);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat pengaturan konektor dan API key.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleSaved(message: string): Promise<void> {
    setSuccessMsg(message);
    await loadAll();
  }

  return (
    <div className="stack">
      <section className="panel stack">
        <div>
          <h2>Pengaturan Konektor Integrasi</h2>
          <p className="field-hint">
            Atur mode eksekusi dan kredensial terenkripsi untuk GitHub Org,
            Google Drive, PM Tool (Huly/Jira/Trello), dan SMTP email SOP.
          </p>
        </div>

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}
        {successMsg && <div className="alert alert-success">{successMsg}</div>}

        {loading ? (
          <p className="field-hint">Memuat daftar konektor...</p>
        ) : (
          <div className="stack">
            {ALL_PROVIDER_CODES.map((provider) => {
              const existing = connectors.find((c) => c.provider === provider);
              return (
                <ConnectorEditorCard
                  key={`${provider}-${existing?.updatedAt ?? "new"}`}
                  provider={provider}
                  existing={existing}
                  onSaved={handleSaved}
                />
              );
            })}
          </div>
        )}
      </section>

      <ApiKeysSection apiKeys={apiKeys} onReload={loadAll} />
    </div>
  );
}
