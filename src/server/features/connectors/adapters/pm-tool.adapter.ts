import type {
  ProvisioningAdapter,
  ProvisionRequest,
  ProvisionResult,
  RevokeRequest,
  RevokeResult,
} from "../port.ts";
import {
  provisionHuly,
  provisionJira,
  revokeHuly,
  revokeJira,
} from "./pm-tool.clients.ts";
import { provisionTrello, revokeTrello } from "./pm-tool.trello.ts";

export interface PmToolAdapterDeps {
  fetchFn?: typeof fetch;
}

/**
 * Creates a configurable PM Tool adapter supporting HULY (MANUAL_TASK or AUTO_API), JIRA, and TRELLO.
 */
export function createPmToolAdapter(
  deps: PmToolAdapterDeps = {},
): ProvisioningAdapter {
  const fetchFn = deps.fetchFn ?? fetch;

  return {
    async provision(ctx: ProvisionRequest): Promise<ProvisionResult> {
      const cfg = ctx.connectorConfig;
      if (!cfg) {
        return { mode: "MANUAL_TASK", status: "PENDING_EXECUTION" };
      }
      if (!cfg.config.isEnabled) {
        return {
          mode: "AUTO_API",
          status: "FAILED",
          errorMessage: "PM Tool connector is disabled.",
        };
      }
      if (cfg.config.executionMode === "MANUAL_TASK") {
        return { mode: "MANUAL_TASK", status: "PENDING_EXECUTION" };
      }
      if (cfg.config.pmProvider === "JIRA")
        return provisionJira(fetchFn, cfg, ctx);
      if (cfg.config.pmProvider === "TRELLO")
        return provisionTrello(fetchFn, cfg, ctx);
      return provisionHuly(fetchFn, cfg, ctx);
    },

    async revoke(ctx: RevokeRequest): Promise<RevokeResult> {
      const cfg = ctx.connectorConfig;
      if (!cfg) {
        return { mode: "MANUAL_TASK", status: "REVOCATION_PENDING" };
      }
      if (!cfg.config.isEnabled) {
        return {
          mode: "AUTO_API",
          status: "REVOCATION_FAILED",
          errorMessage: "PM Tool connector is disabled.",
        };
      }
      if (cfg.config.executionMode === "MANUAL_TASK") {
        return { mode: "MANUAL_TASK", status: "REVOCATION_PENDING" };
      }
      if (cfg.config.pmProvider === "JIRA")
        return revokeJira(fetchFn, cfg, ctx);
      if (cfg.config.pmProvider === "TRELLO")
        return revokeTrello(fetchFn, cfg, ctx);
      return revokeHuly(fetchFn, cfg, ctx);
    },
  };
}
