import type {
  ProvisioningAdapter,
  ProvisionRequest,
  ProvisionResult,
  RevokeRequest,
  RevokeResult,
} from "../port.ts";

/**
 * Creates a stateless provisioning adapter for manual Infra task providers.
 */
export function createManualTaskAdapter(): ProvisioningAdapter {
  return {
    async provision(_ctx: ProvisionRequest): Promise<ProvisionResult> {
      return { mode: "MANUAL_TASK", status: "PENDING_EXECUTION" };
    },

    async revoke(_ctx: RevokeRequest): Promise<RevokeResult> {
      return { mode: "MANUAL_TASK", status: "REVOCATION_PENDING" };
    },
  };
}
