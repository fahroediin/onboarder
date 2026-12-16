import type { ProviderCode } from "../../shared/types.ts";
import type {
  ConnectorsService,
  DecryptedConnectorConfig,
} from "./connectors.service.ts";
import type {
  ProvisioningAdapter,
  ProvisionRequest,
  ProvisionResult,
  RevokeRequest,
  RevokeResult,
} from "./port.ts";
import { createGithubAdapter } from "./adapters/github.adapter.ts";
import { createGoogleDriveAdapter } from "./adapters/google-drive.adapter.ts";
import { createManualTaskAdapter } from "./adapters/manual-task.adapter.ts";
import { createPmToolAdapter } from "./adapters/pm-tool.adapter.ts";
import {
  createSopEmailAdapter,
  type SmtpTransportFactory,
} from "./adapters/sop-email.adapter.ts";

export interface AdapterRegistry {
  resolve(orgId: string, provider: ProviderCode): Promise<ProvisioningAdapter>;
}

export interface AdapterRegistryDeps {
  connectorsService: Pick<ConnectorsService, "getDecryptedConnectorConfig">;
  fetchFn?: typeof fetch;
  createTransport?: SmtpTransportFactory;
}

function bindConfigToAdapter(
  adapter: ProvisioningAdapter,
  resolvedConfig: DecryptedConnectorConfig | null,
): ProvisioningAdapter {
  return {
    provision(ctx: ProvisionRequest): Promise<ProvisionResult> {
      return adapter.provision({
        ...ctx,
        connectorConfig: ctx.connectorConfig ?? resolvedConfig,
      });
    },
    revoke(ctx: RevokeRequest): Promise<RevokeResult> {
      return adapter.revoke({
        ...ctx,
        connectorConfig: ctx.connectorConfig ?? resolvedConfig,
      });
    },
  };
}

/**
 * Creates a tenant-aware registry resolving each provider to its concrete adapter and decrypted config.
 */
export function createAdapterRegistry(
  deps: AdapterRegistryDeps,
): AdapterRegistry {
  const manualAdapter = createManualTaskAdapter();
  const adaptersByProvider: Record<ProviderCode, ProvisioningAdapter> = {
    MAIL_ROUNDCUBE: manualAdapter,
    OUTSYSTEMS: manualAdapter,
    FORTIGATE_VPN: manualAdapter,
    GITHUB_ORG: createGithubAdapter({ fetchFn: deps.fetchFn }),
    GOOGLE_DRIVE: createGoogleDriveAdapter({ fetchFn: deps.fetchFn }),
    PM_TOOL: createPmToolAdapter({ fetchFn: deps.fetchFn }),
    SOP_EMAIL: createSopEmailAdapter({ createTransport: deps.createTransport }),
  };

  return {
    async resolve(
      orgId: string,
      provider: ProviderCode,
    ): Promise<ProvisioningAdapter> {
      const config = await deps.connectorsService.getDecryptedConnectorConfig(
        orgId,
        provider,
      );
      if (config && config.config.executionMode === "MANUAL_TASK") {
        return manualAdapter;
      }
      const adapter = adaptersByProvider[provider] ?? manualAdapter;
      return bindConfigToAdapter(adapter, config);
    },
  };
}
