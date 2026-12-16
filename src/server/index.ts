import { serve } from "@hono/node-server";
import { sql } from "drizzle-orm";
import { createApp } from "./app.ts";
import { loadEnv } from "./config/env.ts";
import { createDb, pingDatabase, type DbClient } from "./db/client.ts";
import { seedDatabase } from "./db/seed.ts";
import { createDrizzleAuthRepo } from "./features/auth/auth.repo.ts";
import { AuthService } from "./features/auth/auth.service.ts";
import { createDrizzleConnectorsRepo } from "./features/connectors/connectors.repo.ts";
import { ConnectorsService } from "./features/connectors/connectors.service.ts";
import { createAdapterRegistry } from "./features/connectors/registry.ts";
import { createDrizzleInfraTasksRepo } from "./features/infra-tasks/infra-tasks.repo.ts";
import { InfraTasksService } from "./features/infra-tasks/infra-tasks.service.ts";
import { createJobWorker } from "./features/jobs/boss.ts";
import { createSmtpSlaNotifier } from "./features/offboarding/offboarding.notifier.ts";
import { createDrizzleOffboardingRepo } from "./features/offboarding/offboarding.repo.ts";
import { OffboardingService } from "./features/offboarding/offboarding.service.ts";
import { createDrizzleOnboardingRepo } from "./features/onboarding/onboarding.repo.ts";
import { OnboardingService } from "./features/onboarding/onboarding.service.ts";
import { createDrizzleTemplatesRepo } from "./features/templates/templates.repo.ts";
import { TemplatesService } from "./features/templates/templates.service.ts";
import { ForbiddenError } from "./shared/errors.ts";

async function resetDatabaseState(
  db: DbClient,
  nodeEnv: "development" | "test" | "production",
  mode: "dev" | "qa",
): Promise<void> {
  if (nodeEnv === "production") {
    throw new ForbiddenError("State reset is disabled in production");
  }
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
  await seedDatabase(db, mode);
}

async function main(): Promise<void> {
  const env = loadEnv();
  const db = createDb(env.DATABASE_URL);
  const secureCookie = env.NODE_ENV === "production";

  const authService = new AuthService(createDrizzleAuthRepo(db));
  const templatesService = new TemplatesService(createDrizzleTemplatesRepo(db));
  const connectorsRepo = createDrizzleConnectorsRepo(db);
  const connectorsService = new ConnectorsService(
    connectorsRepo,
    env.ENCRYPTION_KEY,
  );
  const adapterRegistry = createAdapterRegistry({ connectorsService });

  let offboardingService: OffboardingService | undefined;
  const boss = createJobWorker({
    connectionString: env.DATABASE_URL,
    db,
    templatesService,
    adapterRegistry,
    onExecuteOffboard: async (organizationId, subjectId) => {
      if (offboardingService) {
        await offboardingService.activateScheduledOffboard(
          organizationId,
          subjectId,
        );
      }
    },
    onOffboardSlaCheck: async () => {
      if (offboardingService) {
        await offboardingService.sendOverdueSlaReminders(new Date());
      }
    },
  });

  offboardingService = new OffboardingService({
    repo: createDrizzleOffboardingRepo(db),
    jobScheduler: boss,
    slaNotifier: createSmtpSlaNotifier({ connectorsService }),
    slaHours: env.OFFBOARDING_SLA_HOURS,
    defaultHourWib: env.OFFBOARDING_DEFAULT_HOUR_WIB,
  });

  const onboardingService = new OnboardingService({
    repo: createDrizzleOnboardingRepo(db),
    templatesService,
    jobScheduler: boss,
    companyEmailDomain: env.COMPANY_EMAIL_DOMAIN,
    connectorsRepo,
  });
  const infraTasksService = new InfraTasksService({
    repo: createDrizzleInfraTasksRepo(db),
    onboardingService,
    companyEmailDomain: env.COMPANY_EMAIL_DOMAIN,
  });

  await boss.start();

  const app = createApp({
    system: {
      nodeEnv: env.NODE_ENV,
      checkDb: () => pingDatabase(db),
      checkQueue: () => boss.isReady(),
      resetState: (mode) => resetDatabaseState(db, env.NODE_ENV, mode),
    },
    auth: { authService, secureCookie },
    templates: { authService, templatesService },
    connectors: { authService, connectorsService, secureCookie },
    onboarding: { authService, onboardingService },
    infraTasks: { authService, infraTasksService },
    offboarding: { authService, offboardingService },
  });

  const server = serve({
    fetch: app.fetch,
    port: env.PORT,
  });

  console.log(
    `Onboarder server listening on port ${env.PORT} (${env.NODE_ENV})`,
  );

  const shutdown = (): void => {
    server.close(() => {
      void boss
        .stop()
        .catch((err) => {
          console.error("Failed to stop pg-boss cleanly:", err);
        })
        .finally(() => {
          void db.$client.end().finally(() => {
            process.exit(0);
          });
        });
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main().catch((err) => {
  console.error("Failed to start Onboarder server:", err);
  process.exit(1);
});
