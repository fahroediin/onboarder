import { randomUUID } from "node:crypto";
import { createApp } from "../../src/server/app";
import { createOffboardingRoutes } from "../../src/server/features/offboarding/offboarding.handler";
import type {
  SlaNotifier,
  SlaReminderPayload,
} from "../../src/server/features/offboarding/offboarding.notifier";
import { OffboardingService } from "../../src/server/features/offboarding/offboarding.service";
import { OnboardingService } from "../../src/server/features/onboarding/onboarding.service";
import { TemplatesService } from "../../src/server/features/templates/templates.service";
import type {
  ActorContext,
  JobScheduler,
  SubjectStatus,
} from "../../src/server/shared/types";
import { buildAuthTestHarness, extractSessionCookie } from "./auth-fake";
import { InMemoryTemplatesRepo, SAMPLE_TECH_BE_BUNDLE } from "./fakes";
import { InMemoryOffboardingRepo } from "./offboarding-fake";
import { InMemoryOnboardingRepo } from "./onboarding-fake";
import { createFakeLedgerStore } from "./onboarding-records";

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

export const ADMIN_ACTOR: ActorContext = {
  actorType: "USER",
  actorId: randomUUID(),
  actorRole: "ADMIN",
};

export async function setupOffboardingHarness(nowFn?: () => Date) {
  const authHarness = buildAuthTestHarness();
  const store = createFakeLedgerStore();
  const onboardingRepo = new InMemoryOnboardingRepo(store);
  const adminInfraEmails = new Map<string, string[]>([
    [authHarness.orgId, ["infra@example.com", "admin@example.com"]],
  ]);
  const offboardingRepo = new InMemoryOffboardingRepo(store, adminInfraEmails);
  const templatesService = new TemplatesService(new InMemoryTemplatesRepo());
  await templatesService.upsertTemplate(
    authHarness.orgId,
    SAMPLE_TECH_BE_BUNDLE,
  );

  const scheduledOffboards: Array<{ subjectId: string; effectiveAt: Date }> =
    [];
  const cancelledOffboards: string[] = [];
  const cancelledOffboardCalls: Array<{ subjectId: string; jobId?: string }> =
    [];
  const revokeEnqueueCalls: string[] = [];
  const slaReminders: SlaReminderPayload[] = [];

  const jobScheduler: JobScheduler = {
    enqueueStageTwo: async () => {},
    scheduleOffboard: async (_orgId, subjectId, effectiveAt) => {
      scheduledOffboards.push({ subjectId, effectiveAt });
      const s = store.subjectsById.get(subjectId);
      if (s) {
        store.subjectsById.set(subjectId, {
          ...s,
          offboardJobId: `job-${subjectId}`,
        });
      }
    },
    cancelScheduledOffboard: async (_orgId, subjectId, jobIdOverride) => {
      cancelledOffboards.push(subjectId);
      cancelledOffboardCalls.push({ subjectId, jobId: jobIdOverride });
      const s = store.subjectsById.get(subjectId);
      if (s) {
        store.subjectsById.set(subjectId, { ...s, offboardJobId: null });
      }
    },
    enqueueRevocations: async (_orgId, subjectId) => {
      revokeEnqueueCalls.push(subjectId);
    },
  };

  let shouldSendSla = true;
  const slaNotifier: SlaNotifier = {
    sendSlaReminder: async (payload) => {
      if (!shouldSendSla) {
        return false;
      }
      slaReminders.push(payload);
      return true;
    },
  };

  const onboardingService = new OnboardingService({
    repo: onboardingRepo,
    templatesService,
    jobScheduler,
    companyEmailDomain: "example.com",
  });

  const offboardingService = new OffboardingService({
    repo: offboardingRepo,
    jobScheduler,
    slaNotifier,
    slaHours: 24,
    defaultHourWib: 17,
    now: nowFn,
  });

  const app = createApp({
    system: {
      nodeEnv: "test",
      checkDb: async () => true,
      checkQueue: async () => true,
      resetState: async () => {},
    },
    auth: { authService: authHarness.authService, secureCookie: false },
    offboarding: { authService: authHarness.authService, offboardingService },
  });
  // Ensure createOffboardingRoutes is also mounted cleanly via app.ts
  void createOffboardingRoutes;

  return {
    ...authHarness,
    app,
    store,
    onboardingRepo,
    offboardingRepo,
    onboardingService,
    offboardingService,
    scheduledOffboards,
    cancelledOffboards,
    cancelledOffboardCalls,
    revokeEnqueueCalls,
    slaReminders,
    setSlaSendEnabled: (enabled: boolean) => {
      shouldSendSla = enabled;
    },
  };
}

export async function triggerStageOneEmployee(
  h: Awaited<ReturnType<typeof setupOffboardingHarness>>,
  input: {
    externalSubjectKey: string;
    fullName: string;
    companyEmail?: string;
  },
) {
  const res = await h.onboardingService.triggerOnboarding(
    h.orgId,
    {
      externalSubjectKey: input.externalSubjectKey,
      fullName: input.fullName,
      companyEmail: input.companyEmail ?? null,
      githubUsername: `${input.externalSubjectKey.toLowerCase()}-gh`,
      division: "TECH",
      roleCode: "DEV-BE",
    },
    HR_ACTOR,
  );
  return res.subject;
}

export async function triggerActiveEmployee(
  h: Awaited<ReturnType<typeof setupOffboardingHarness>>,
  input: {
    externalSubjectKey: string;
    fullName: string;
    companyEmail: string;
    status?: SubjectStatus;
  },
) {
  const subject = await triggerStageOneEmployee(h, input);
  for (const entry of h.store.entriesById.values()) {
    if (entry.subjectId === subject.id) {
      h.onboardingRepo.setEntryStatusForTest(h.orgId, entry.id, "PROVISIONED");
    }
  }
  h.onboardingRepo.setSubjectStatusForTest(
    h.orgId,
    subject.id,
    input.status ?? "ACTIVE",
  );
  const updated = h.store.subjectsById.get(subject.id);
  if (!updated) {
    throw new Error("Missing created subject");
  }
  return updated;
}

export function makeDisabledSopConnectorConfig(orgId: string) {
  return {
    config: {
      id: "c1",
      organizationId: orgId,
      provider: "SOP_EMAIL" as const,
      executionMode: "AUTO_API" as const,
      pmProvider: null,
      isEnabled: false,
      publicConfig: {},
      hasSecret: false,
      secretPreview: null,
      updatedBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    secrets: {},
  };
}

export async function seedBatchScenario(
  h: Awaited<ReturnType<typeof setupOffboardingHarness>>,
) {
  const unique = await triggerActiveEmployee(h, {
    externalSubjectKey: "EMP-101",
    fullName: "Dewi Lestari",
    companyEmail: "dewi.lestari@example.com",
  });
  const amb1 = await triggerActiveEmployee(h, {
    externalSubjectKey: "EMP-102",
    fullName: "Budi Santoso",
    companyEmail: "budi.santoso@example.com",
  });
  const amb2 = await triggerActiveEmployee(h, {
    externalSubjectKey: "EMP-103",
    fullName: "Budi Hartono",
    companyEmail: "budi.hartono@example.com",
  });
  await triggerActiveEmployee(h, {
    externalSubjectKey: "EMP-104",
    fullName: "Dewi Lestari",
    companyEmail: "dewi.old@example.com",
    status: "OFFBOARDED",
  });
  await triggerActiveEmployee(h, {
    externalSubjectKey: "EMP-105",
    fullName: "Raka Pratama",
    companyEmail: "raka@example.com",
    status: "OFFBOARDING_IN_PROGRESS",
  });
  return { unique, amb1, amb2 };
}

export async function loginAs(
  app: ReturnType<typeof createApp>,
  email: string,
): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Onboarder123!" }),
  });
  return extractSessionCookie(res.headers.get("set-cookie"));
}
