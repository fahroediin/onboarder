import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { expect } from "vitest";
import { createAuthRoutes } from "../../src/server/features/auth/auth.handler";
import { createInfraTasksRoutes } from "../../src/server/features/infra-tasks/infra-tasks.handler";
import { InfraTasksService } from "../../src/server/features/infra-tasks/infra-tasks.service";
import { OnboardingService } from "../../src/server/features/onboarding/onboarding.service";
import { TemplatesService } from "../../src/server/features/templates/templates.service";
import { toErrorResponse } from "../../src/server/shared/errors";
import type { AccessLedgerEntryRecord } from "../../src/server/features/infra-tasks/infra-tasks.repo";
import type { ActorContext, JobScheduler } from "../../src/server/shared/types";
import { buildAuthTestHarness, extractSessionCookie } from "./auth-fake";
import { InMemoryTemplatesRepo, SAMPLE_TECH_BE_BUNDLE } from "./fakes";
import { InMemoryInfraTasksRepo } from "./infra-tasks-fake";
import { InMemoryOnboardingRepo } from "./onboarding-fake";
import { HR_ACTOR } from "./onboarding-harness";
import { createFakeLedgerStore } from "./onboarding-records";

export const ADMIN_ACTOR: ActorContext = {
  actorType: "USER",
  actorId: randomUUID(),
  actorRole: "ADMIN",
};

export async function triggerTechBeEpisode(
  harness: ReturnType<typeof setupInfraTasksHarness>,
  overrides: {
    externalSubjectKey: string;
    fullName: string;
    companyEmail?: string;
    personalEmail?: string;
  },
) {
  return harness.onboardingService.triggerOnboarding(
    harness.orgId,
    {
      githubUsername: `${overrides.externalSubjectKey.toLowerCase()}-dev`,
      division: "TECH",
      roleCode: "DEV-BE",
      ...overrides,
    },
    HR_ACTOR,
  );
}

export function setupInfraTasksHarness() {
  const authHarness = buildAuthTestHarness();
  const store = createFakeLedgerStore();
  const onboardingRepo = new InMemoryOnboardingRepo(store);
  const infraTasksRepo = new InMemoryInfraTasksRepo(store);
  const templatesRepo = new InMemoryTemplatesRepo();
  const templatesService = new TemplatesService(templatesRepo);
  const stageTwoCalls: string[] = [];

  const scheduler: JobScheduler = {
    enqueueStageTwo: async (_orgId, subjectId) => {
      stageTwoCalls.push(subjectId);
    },
    scheduleOffboard: async () => {},
    cancelScheduledOffboard: async () => {},
    enqueueRevocations: async () => {},
  };

  const onboardingService = new OnboardingService({
    repo: onboardingRepo,
    templatesService,
    jobScheduler: scheduler,
    companyEmailDomain: "example.com",
  });

  const infraTasksService = new InfraTasksService({
    repo: infraTasksRepo,
    onboardingService,
    companyEmailDomain: "example.com",
  });

  const app = new Hono();
  app.onError((err) => {
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });
  app.route("/", createAuthRoutes({ authService: authHarness.authService }));
  app.route(
    "/",
    createInfraTasksRoutes({
      authService: authHarness.authService,
      infraTasksService,
    }),
  );

  return {
    ...authHarness,
    app,
    store,
    onboardingRepo,
    infraTasksRepo,
    templatesService,
    onboardingService,
    infraTasksService,
    stageTwoCalls,
  };
}

export async function setupTechBeInfraHarness() {
  const harness = setupInfraTasksHarness();
  await harness.templatesService.upsertTemplate(
    harness.orgId,
    SAMPLE_TECH_BE_BUNDLE,
  );
  return harness;
}

export function indexTechBeEntries(entries: AccessLedgerEntryRecord[]) {
  const byProvider = new Map(entries.map((e) => [e.provider, e]));
  const mail = byProvider.get("MAIL_ROUNDCUBE");
  const outsystems = byProvider.get("OUTSYSTEMS");
  const vpn = byProvider.get("FORTIGATE_VPN");
  const pm = byProvider.get("PM_TOOL");
  const gh = byProvider.get("GITHUB_ORG");
  const drive = byProvider.get("GOOGLE_DRIVE");
  const sop = byProvider.get("SOP_EMAIL");
  if (!mail || !outsystems || !vpn || !pm || !gh || !drive || !sop) {
    throw new Error("Missing expected TECH/DEV-BE ledger entries");
  }
  return { mail, outsystems, vpn, pm, gh, drive, sop };
}

export async function loginInfraCookie(
  app: Hono,
  email: string,
): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Onboarder123!" }),
  });
  expect(res.status).toBe(200);
  return extractSessionCookie(res.headers.get("set-cookie"));
}
