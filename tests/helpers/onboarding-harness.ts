import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { expect } from "vitest";
import { createAuthRoutes } from "../../src/server/features/auth/auth.handler";
import { buildLedgerExpansion } from "../../src/server/features/onboarding/onboarding.schemas";
import { createOnboardingRoutes } from "../../src/server/features/onboarding/onboarding.handler";
import { OnboardingService } from "../../src/server/features/onboarding/onboarding.service";
import { TemplatesService } from "../../src/server/features/templates/templates.service";
import { toErrorResponse } from "../../src/server/shared/errors";
import type { ActorContext, JobScheduler } from "../../src/server/shared/types";
import { buildAuthTestHarness, extractSessionCookie } from "./auth-fake";
import { InMemoryTemplatesRepo, SAMPLE_TECH_BE_BUNDLE } from "./fakes";
import { InMemoryOnboardingRepo } from "./onboarding-fake";

export const SYSTEM_ACTOR: ActorContext = {
  actorType: "SYSTEM",
  actorId: null,
  actorRole: "SYSTEM",
};

export const HR_ACTOR: ActorContext = {
  actorType: "USER",
  actorId: randomUUID(),
  actorRole: "HR",
};

export const INFRA_ACTOR: ActorContext = {
  actorType: "USER",
  actorId: randomUUID(),
  actorRole: "INFRA",
};

export function setupOnboardingHarness() {
  const authHarness = buildAuthTestHarness();
  const templatesRepo = new InMemoryTemplatesRepo();
  const templatesService = new TemplatesService(templatesRepo);
  const onboardingRepo = new InMemoryOnboardingRepo();
  const stageTwoCalls: string[] = [];

  const scheduler: JobScheduler = {
    enqueueStageTwo: async (_orgId, subjectId) => {
      stageTwoCalls.push(subjectId);
    },
    scheduleOffboard: async () => {},
    cancelScheduledOffboard: async () => {},
    enqueueRevocations: async () => {},
  };

  const service = new OnboardingService({
    repo: onboardingRepo,
    templatesService,
    jobScheduler: scheduler,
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
    createOnboardingRoutes({
      authService: authHarness.authService,
      onboardingService: service,
    }),
  );

  return {
    ...authHarness,
    app,
    templatesService,
    onboardingRepo,
    service,
    stageTwoCalls,
  };
}

export async function setupTechBeHarness() {
  const harness = setupOnboardingHarness();
  await harness.templatesService.upsertTemplate(
    harness.orgId,
    SAMPLE_TECH_BE_BUNDLE,
  );
  return harness;
}

export function techBeInput(
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  return { division: "TECH", roleCode: "DEV-BE", ...overrides };
}

export async function loginCookie(app: Hono, email: string): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Onboarder123!" }),
  });
  expect(res.status).toBe(200);
  return extractSessionCookie(res.headers.get("set-cookie"));
}

export function postHrisOnboardEvent(
  app: Hono,
  apiKey: string,
  idempotencyKey: string,
  body: unknown,
) {
  return app.request("/api/v1/events/onboard", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

export function makeRaceWinnerFixture(orgId: string, subjectId: string) {
  const now = new Date();
  const winnerRecord = {
    id: randomUUID(),
    organizationId: orgId,
    endpoint: "POST:/api/v1/events/onboard",
    key: "race-key-1",
    requestHash: "hash-1",
    responseStatus: 201,
    responseBody: {
      subject: {
        id: subjectId,
        organizationId: orgId,
        externalSubjectKey: "EMP-99",
        fullName: "Race Winner",
        personalEmail: null,
        companyEmail: null,
        googleAccountEmail: null,
        githubUsername: "race-dev",
        division: "TECH",
        roleCode: "DEV-BE",
        status: "ONBOARDING_STAGE_1",
        offboardEffectiveAt: null,
        offboardJobId: null,
        slaReminderSentAt: null,
        createdAt: now,
        updatedAt: now,
      },
      ledgerEntries: [],
    },
    createdAt: now,
  };
  const expanded = buildLedgerExpansion(
    {
      id: randomUUID(),
      organizationId: orgId,
      division: "TECH",
      roleCode: "DEV-BE",
      displayName: "BE",
      requiredAccounts: ["MAIL_ROUNDCUBE"],
      githubTeams: [],
      driveFolders: [],
      pmTargets: [],
      sopLinks: [],
      emailTemplateBody: "",
      createdAt: now,
      updatedAt: now,
    },
    { companyEmail: null },
  );
  const episodeInput = {
    organizationId: orgId,
    actor: HR_ACTOR,
    normalized: {
      externalSubjectKey: "EMP-99",
      fullName: "Race Winner",
      personalEmail: null,
      companyEmail: null,
      googleAccountEmail: null,
      githubUsername: "race-dev",
      division: "TECH",
      roleCode: "DEV-BE",
    },
    initialSubjectStatus: expanded.initialSubjectStatus,
    plannedEntries: expanded.entries,
    idempotency: {
      endpoint: "POST:/api/v1/events/onboard",
      key: "race-key-1",
      requestHash: "hash-1",
    },
  };
  return { winnerRecord, episodeInput };
}
