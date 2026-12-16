import {
  isTransientHttpStatus,
  readNonEmptyString,
  readResponseJson,
  TransientAdapterError,
  type ProvisionRequest,
  type ProvisionResult,
  type RevokeRequest,
  type RevokeResult,
} from "../port.ts";
import type { DecryptedConnectorConfig } from "../connectors.service.ts";
import {
  extractExternalId,
  extractPmEmail,
  extractPmToken,
  handlePmApiError,
} from "./pm-tool.clients.ts";

function resolveTrelloBoard(
  cfg: DecryptedConnectorConfig,
  ctx: ProvisionRequest | RevokeRequest,
): string | null {
  return (
    readNonEmptyString(cfg.config.publicConfig, "boardId") ??
    readNonEmptyString(cfg.config.publicConfig, "board") ??
    ctx.template?.pmTargets[0]?.board ??
    ctx.template?.pmTargets[0]?.project ??
    null
  );
}

export async function provisionTrello(
  fetchFn: typeof fetch,
  cfg: DecryptedConnectorConfig,
  ctx: ProvisionRequest,
): Promise<ProvisionResult> {
  const apiKey = cfg.secrets["apiKey"];
  const apiToken = extractPmToken(cfg);
  const boardId = resolveTrelloBoard(cfg, ctx);
  const email = extractPmEmail(ctx);
  if (!apiKey || !apiToken || !boardId || !email) {
    return {
      mode: "AUTO_API",
      status: "FAILED",
      errorMessage:
        "Trello provisioning requires apiKey, apiToken, boardId, and subject email.",
    };
  }
  const apiBase =
    readNonEmptyString(cfg.config.publicConfig, "apiBaseUrl") ??
    "https://api.trello.com";
  const url = `${apiBase.replace(/\/+$/, "")}/1/boards/${encodeURIComponent(boardId)}/members?key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(apiToken)}`;
  const res = await fetchFn(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      fullName: ctx.subject.fullName,
      type: "normal",
    }),
  });
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(`Trello provision failed (${res.status})`);
  }
  if (!res.ok) {
    return {
      mode: "AUTO_API",
      status: "FAILED",
      errorMessage: await handlePmApiError(res, "Trello provision"),
    };
  }
  return {
    mode: "AUTO_API",
    status: "PROVISIONED",
    externalIdentifier: extractExternalId(await readResponseJson(res), email),
  };
}

export async function revokeTrello(
  fetchFn: typeof fetch,
  cfg: DecryptedConnectorConfig,
  ctx: RevokeRequest,
): Promise<RevokeResult> {
  const apiKey = cfg.secrets["apiKey"];
  const apiToken = extractPmToken(cfg);
  const boardId = resolveTrelloBoard(cfg, ctx);
  const memberId = ctx.entry.externalIdentifier ?? extractPmEmail(ctx);
  if (!apiKey || !apiToken || !boardId || !memberId) {
    return {
      mode: "AUTO_API",
      status: "REVOCATION_FAILED",
      errorMessage:
        "Trello revocation requires apiKey, apiToken, boardId, and member identifier.",
    };
  }
  const apiBase =
    readNonEmptyString(cfg.config.publicConfig, "apiBaseUrl") ??
    "https://api.trello.com";
  const url = `${apiBase.replace(/\/+$/, "")}/1/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(memberId)}?key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(apiToken)}`;
  const res = await fetchFn(url, { method: "DELETE" });
  if (isTransientHttpStatus(res.status)) {
    throw new TransientAdapterError(`Trello revoke failed (${res.status})`);
  }
  if (res.ok || res.status === 404) {
    return { mode: "AUTO_API", status: "REVOKED" };
  }
  return {
    mode: "AUTO_API",
    status: "REVOCATION_FAILED",
    errorMessage: await handlePmApiError(res, "Trello revoke"),
  };
}
