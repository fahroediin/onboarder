import { sql } from "drizzle-orm";
import type { Hono } from "hono";
import { expect } from "vitest";
import { createApp } from "../../src/server/app.ts";
import {
  createDb,
  pingDatabase,
  type DbClient,
} from "../../src/server/db/client.ts";
import { runMigrations } from "../../src/server/db/migrate.ts";
import { seedDatabase } from "../../src/server/db/seed.ts";
import { createDrizzleAuthRepo } from "../../src/server/features/auth/auth.repo.ts";
import { AuthService } from "../../src/server/features/auth/auth.service.ts";
import { createDrizzleConnectorsRepo } from "../../src/server/features/connectors/connectors.repo.ts";
import { ConnectorsService } from "../../src/server/features/connectors/connectors.service.ts";
import { createAdapterRegistry } from "../../src/server/features/connectors/registry.ts";
import { createDrizzleInfraTasksRepo } from "../../src/server/features/infra-tasks/infra-tasks.repo.ts";
import { InfraTasksService } from "../../src/server/features/infra-tasks/infra-tasks.service.ts";
import { createDrizzleJobsRepo } from "../../src/server/features/jobs/boss.repo.ts";
import { createSmtpSlaNotifier } from "../../src/server/features/offboarding/offboarding.notifier.ts";
import { createDrizzleOffboardingRepo } from "../../src/server/features/offboarding/offboarding.repo.ts";
import { OffboardingService } from "../../src/server/features/offboarding/offboarding.service.ts";
import { createDrizzleOnboardingRepo } from "../../src/server/features/onboarding/onboarding.repo.ts";
import { OnboardingService } from "../../src/server/features/onboarding/onboarding.service.ts";
import { createDrizzleTemplatesRepo } from "../../src/server/features/templates/templates.repo.ts";
import { TemplatesService } from "../../src/server/features/templates/templates.service.ts";
import {
  createMockAdapterFetch,
  createMockSmtpTransportFactory,
} from "../e2e/e2e-adapters.ts";
import { createSyncJobScheduler } from "../e2e/e2e-jobs.ts";

const TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

async function truncateAndSeed(db: DbClient): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      audit_logs,
      idempotency_keys,
      access_ledger_entries,
      access_subjects,
      role_templates,
      connector_configs,
      api_keys,
      sessions,
      users,
      organizations
    RESTART IDENTITY CASCADE`,
  );
  await seedDatabase(db, "qa");
}

async function configureMockConnectors(
  connectorsService: ConnectorsService,
  orgId: string,
): Promise<void> {
  await connectorsService.upsertConnectorConfig(orgId, "GITHUB_ORG", {
    executionMode: "AUTO_API",
    isEnabled: true,
    publicConfig: {
      org: "company-org",
      apiBaseUrl: "https://mock-github.local",
      teamIdMap: { engineering: 101, "backend-core": 102 },
    },
    secrets: { githubToken: "ghp_db_test_token" },
  });
  await connectorsService.upsertConnectorConfig(orgId, "GOOGLE_DRIVE", {
    executionMode: "AUTO_API",
    isEnabled: true,
    publicConfig: {
      clientId: "mock-client-id",
      tokenUrl: "https://mock-oauth.local/token",
      driveBaseUrl: "https://mock-drive.local",
      supportsAllDrives: true,
    },
    secrets: {
      clientSecret: "mock-client-secret",
      googleRefreshToken: "mock-refresh-token",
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
    },
    secrets: { smtpPass: "mock-smtp-pass" },
  });
}

export async function loginCookie(app: Hono, email: string): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Onboarder123!" }),
  });
  expect(res.status).toBe(200);
  const pair = res.headers.get("set-cookie")?.split(";")[0];
  if (!pair) throw new Error("Missing Set-Cookie header");
  return pair;
}

export async function setupDbIntegrationHarness(dbUrl: string): Promise<{
  db: DbClient;
  app: Hono;
  hrisApiKey: string;
}> {
  await runMigrations(dbUrl);
  const db = createDb(dbUrl);
  await truncateAndSeed(db);

  const authRepo = createDrizzleAuthRepo(db);
  const authService = new AuthService(authRepo);
  const templatesService = new TemplatesService(createDrizzleTemplatesRepo(db));
  const connectorsRepo = createDrizzleConnectorsRepo(db);
  const connectorsService = new ConnectorsService(
    connectorsRepo,
    TEST_ENCRYPTION_KEY,
  );
  const mockFetch = createMockAdapterFetch();
  const mockSmtp = createMockSmtpTransportFactory();
  const adapterRegistry = createAdapterRegistry({
    connectorsService,
    fetchFn: mockFetch,
    createTransport: mockSmtp,
  });
  const jobScheduler = createSyncJobScheduler({
    jobsRepo: createDrizzleJobsRepo(db),
    templatesService,
    adapterRegistry,
  });
  const onboardingService = new OnboardingService({
    repo: createDrizzleOnboardingRepo(db),
    templatesService,
    jobScheduler,
    companyEmailDomain: "example.com",
    connectorsRepo,
  });
  const infraTasksService = new InfraTasksService({
    repo: createDrizzleInfraTasksRepo(db),
    onboardingService,
    companyEmailDomain: "example.com",
  });
  const offboardingService = new OffboardingService({
    repo: createDrizzleOffboardingRepo(db),
    jobScheduler,
    slaNotifier: createSmtpSlaNotifier({
      connectorsService,
      createTransport: mockSmtp,
    }),
    slaHours: 24,
    defaultHourWib: 17,
  });

  const adminUser = await authRepo.findUserByEmail("admin@example.com");
  if (!adminUser) throw new Error("Seeded admin user not found");
  await configureMockConnectors(connectorsService, adminUser.organizationId);
  const createdKey = await authService.createApiKey(
    adminUser.organizationId,
    "HRIS DB Test",
    adminUser.id,
  );

  const app = createApp({
    system: {
      nodeEnv: "test",
      checkDb: () => pingDatabase(db),
      checkQueue: async () => true,
      resetState: async () => undefined,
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

  return { db, app, hrisApiKey: createdKey.rawKey };
}
