import { randomUUID } from "node:crypto";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "../../src/server/app.ts";
import { SAMPLE_TEMPLATES } from "../../src/server/db/seed-templates.ts";
import {
  AuthService,
  hashPassword,
} from "../../src/server/features/auth/auth.service.ts";
import { ConnectorsService } from "../../src/server/features/connectors/connectors.service.ts";
import { createAdapterRegistry } from "../../src/server/features/connectors/registry.ts";
import { InfraTasksService } from "../../src/server/features/infra-tasks/infra-tasks.service.ts";
import { createSmtpSlaNotifier } from "../../src/server/features/offboarding/offboarding.notifier.ts";
import { OffboardingService } from "../../src/server/features/offboarding/offboarding.service.ts";
import { OnboardingService } from "../../src/server/features/onboarding/onboarding.service.ts";
import { TemplatesService } from "../../src/server/features/templates/templates.service.ts";
import type { UserRole } from "../../src/server/shared/types.ts";
import {
  createMockAdapterFetch,
  createMockSmtpTransportFactory,
} from "./e2e-adapters.ts";
import { createInMemoryJobsRepo, createSyncJobScheduler } from "./e2e-jobs.ts";
import { createMemoryInfraTasksRepo } from "./e2e-infra-repo.ts";
import { createMemoryOffboardingRepo } from "./e2e-offboarding-repo.ts";
import { createMemoryOnboardingRepo } from "./e2e-onboarding-repo.ts";
import {
  clearE2eStore,
  createE2eStore,
  createMemoryAuthRepo,
  createMemoryConnectorsRepo,
  createMemoryTemplatesRepo,
  type E2eStore,
} from "./e2e-store.ts";

const E2E_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const E2E_SEED_PASSWORD = "Onboarder123!";
const DEFAULT_E2E_PORT = 3100;

function seedUsers(store: E2eStore, mode: "dev" | "qa"): void {
  const suffix = mode === "qa" ? "QA" : "Dev";
  const accounts: Array<{ email: string; fullName: string; role: UserRole }> = [
    {
      email: "admin@example.com",
      fullName: `Admin (${suffix})`,
      role: "ADMIN",
    },
    {
      email: "hr@example.com",
      fullName: `Tim HR (${suffix})`,
      role: "HR",
    },
    {
      email: "infra@example.com",
      fullName: `Tim Infra (${suffix})`,
      role: "INFRA",
    },
  ];
  const now = new Date();
  for (const acc of accounts) {
    const id = randomUUID();
    store.usersById.set(id, {
      id,
      organizationId: store.organizationId,
      email: acc.email,
      fullName: acc.fullName,
      role: acc.role,
      passwordHash: hashPassword(E2E_SEED_PASSWORD),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function seedTemplatesAndConnectors(
  orgId: string,
  templatesService: TemplatesService,
  connectorsService: ConnectorsService,
): Promise<void> {
  for (const tpl of SAMPLE_TEMPLATES) {
    await templatesService.upsertTemplate(orgId, tpl);
  }

  await connectorsService.upsertConnectorConfig(orgId, "PM_TOOL", {
    pmProvider: "HULY",
    executionMode: "MANUAL_TASK",
    isEnabled: true,
    publicConfig: {
      workspace: "Engineering",
      notes: "Default Fase 1 Huly dalam mode tugas manual terpantau",
    },
  });

  await connectorsService.upsertConnectorConfig(orgId, "GITHUB_ORG", {
    executionMode: "AUTO_API",
    isEnabled: true,
    publicConfig: {
      org: "company-org",
      apiBaseUrl: "https://mock-github.local",
      teamIdMap: { engineering: 101, "backend-core": 102, "qa-team": 103 },
    },
    secrets: { githubToken: "ghp_mock_token_1234" },
  });

  await connectorsService.upsertConnectorConfig(orgId, "GOOGLE_DRIVE", {
    executionMode: "AUTO_API",
    isEnabled: true,
    publicConfig: {
      clientId: "mock-google-client-id",
      tokenUrl: "https://mock-oauth.local/token",
      driveBaseUrl: "https://mock-drive.local",
      allowCompanyEmailFallback: true,
      supportsAllDrives: true,
    },
    secrets: {
      clientSecret: "mock-google-client-secret",
      googleRefreshToken: "mock-google-refresh-token",
    },
  });

  await connectorsService.upsertConnectorConfig(orgId, "SOP_EMAIL", {
    executionMode: "AUTO_API",
    isEnabled: true,
    publicConfig: {
      smtpHost: "mock-smtp.local",
      smtpPort: 587,
      smtpSecure: false,
      fromEmail: "onboarding@example.com",
      fromName: "ONBOARDER",
    },
    secrets: { smtpPass: "mock-smtp-pass" },
  });
}

export interface E2eServerHandle {
  port: number;
  stop: () => Promise<void>;
}

/**
 * Starts the in-memory E2E server on `127.0.0.1` and returns a handle to stop it cleanly.
 */
export async function startE2eServer(
  port = DEFAULT_E2E_PORT,
): Promise<E2eServerHandle> {
  const store = createE2eStore();
  const authService = new AuthService(createMemoryAuthRepo(store));
  const templatesService = new TemplatesService(
    createMemoryTemplatesRepo(store),
  );
  const connectorsRepo = createMemoryConnectorsRepo(store);
  const connectorsService = new ConnectorsService(
    connectorsRepo,
    E2E_ENCRYPTION_KEY,
  );
  const mockFetch = createMockAdapterFetch();
  const mockSmtp = createMockSmtpTransportFactory();
  const adapterRegistry = createAdapterRegistry({
    connectorsService,
    fetchFn: mockFetch,
    createTransport: mockSmtp,
  });
  const jobScheduler = createSyncJobScheduler({
    jobsRepo: createInMemoryJobsRepo(store),
    templatesService,
    adapterRegistry,
  });
  const onboardingService = new OnboardingService({
    repo: createMemoryOnboardingRepo(store),
    templatesService,
    jobScheduler,
    companyEmailDomain: "example.com",
    connectorsRepo,
  });
  const infraTasksService = new InfraTasksService({
    repo: createMemoryInfraTasksRepo(store),
    onboardingService,
    companyEmailDomain: "example.com",
  });
  const offboardingService = new OffboardingService({
    repo: createMemoryOffboardingRepo(store),
    jobScheduler,
    slaNotifier: createSmtpSlaNotifier({
      connectorsService,
      createTransport: mockSmtp,
    }),
    slaHours: 24,
    defaultHourWib: 17,
  });

  const resetState = async (mode: "dev" | "qa"): Promise<void> => {
    clearE2eStore(store);
    seedUsers(store, mode);
    await seedTemplatesAndConnectors(
      store.organizationId,
      templatesService,
      connectorsService,
    );
  };

  await resetState("qa");

  const app = createApp({
    system: {
      nodeEnv: "test",
      checkDb: async () => true,
      checkQueue: async () => true,
      resetState,
    },
    auth: { authService, secureCookie: false },
    templates: { authService, templatesService },
    connectors: {
      authService,
      connectorsService,
      secureCookie: false,
      fetchFn: mockFetch,
    },
    onboarding: { authService, onboardingService },
    infraTasks: { authService, infraTasksService },
    offboarding: { authService, offboardingService },
  });

  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const instance = serve(
      {
        fetch: app.fetch,
        hostname: "127.0.0.1",
        port,
      },
      () => resolve(instance),
    );
  });

  let stopping: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    if (stopping) return stopping;
    stopping = new Promise((resolve) => {
      const timer = setTimeout(resolve, 250);
      timer.unref();
      if ("closeAllConnections" in server) {
        server.closeAllConnections();
      }
      server.close(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    return stopping;
  };

  return { port, stop };
}

const isCliEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === import.meta.filename;

if (isCliEntrypoint) {
  const rawPort = process.env["PORT"];
  const port = rawPort ? Number.parseInt(rawPort, 10) : DEFAULT_E2E_PORT;
  startE2eServer(port)
    .then((handle) => {
      console.log(
        `E2E in-memory server listening on http://127.0.0.1:${handle.port}`,
      );
      const shutdown = (): void => {
        void handle.stop().finally(() => {
          process.exit(0);
        });
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error("E2E server failed:", err);
      process.exit(1);
    });
}
