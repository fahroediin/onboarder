import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { resolveUniqueConflict } from "../../src/server/features/onboarding/onboarding.repo";
import { ConflictError } from "../../src/server/shared/errors";
import { SAMPLE_TECH_BE_BUNDLE } from "../helpers/fakes";
import {
  loginCookie,
  makeRaceWinnerFixture,
  setupOnboardingHarness,
} from "../helpers/onboarding-harness";

describe("Portal Onboarding Routes, UUID Validation & Retry", () => {
  it("lists, fetches detail, validates UUID params, advances stage 2, and retries failed entries", async () => {
    const { app, orgId, templatesService, onboardingRepo, stageTwoCalls } =
      setupOnboardingHarness();
    await templatesService.upsertTemplate(orgId, SAMPLE_TECH_BE_BUNDLE);

    expect((await app.request("/api/onboarding")).status).toBe(401);
    const hrCookie = await loginCookie(app, "hr@example.com");
    const infraCookie = await loginCookie(app, "infra@example.com");

    const createRes = await app.request("/api/onboarding", {
      method: "POST",
      headers: { cookie: hrCookie, "content-type": "application/json" },
      body: JSON.stringify({
        externalSubjectKey: "EMP-6006",
        fullName: "Nadia Putri",
        githubUsername: "nadia-dev",
        division: "TECH",
        roleCode: "DEV-BE",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = z
      .object({
        subject: z.object({ id: z.string().uuid() }),
        ledgerEntries: z.array(
          z.object({ id: z.string().uuid(), provider: z.string() }),
        ),
      })
      .parse(await createRes.json());

    expect(
      (
        await app.request("/api/onboarding/not-a-uuid", {
          headers: { cookie: hrCookie },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request("/api/onboarding/entries/not-a-uuid/retry", {
          method: "POST",
          headers: { cookie: hrCookie },
        })
      ).status,
    ).toBe(400);

    const hrAdvanceRes = await app.request(
      `/api/onboarding/${created.subject.id}/advance-stage-2`,
      {
        method: "POST",
        headers: { cookie: hrCookie, "content-type": "application/json" },
        body: JSON.stringify({ companyEmail: "nadia@example.com" }),
      },
    );
    expect(hrAdvanceRes.status).toBe(403);

    const infraAdvanceRes = await app.request(
      `/api/onboarding/${created.subject.id}/advance-stage-2`,
      {
        method: "POST",
        headers: { cookie: infraCookie, "content-type": "application/json" },
        body: JSON.stringify({ companyEmail: "nadia@example.com" }),
      },
    );
    expect(infraAdvanceRes.status).toBe(200);
    expect(stageTwoCalls).toEqual([created.subject.id]);

    const listRes = await app.request(
      "/api/onboarding?status=ONBOARDING_STAGE_2&search=Nadia",
      { headers: { cookie: hrCookie } },
    );
    expect(listRes.status).toBe(200);
    const listBody = z
      .object({ items: z.array(z.object({ id: z.string() })) })
      .parse(await listRes.json());
    expect(listBody.items).toHaveLength(1);

    const detailRes = await app.request(
      `/api/onboarding/${created.subject.id}`,
      {
        headers: { cookie: hrCookie },
      },
    );
    expect(detailRes.status).toBe(200);

    const ghEntry = created.ledgerEntries.find(
      (e) => e.provider === "GITHUB_ORG",
    );
    expect(ghEntry).toBeDefined();
    if (!ghEntry) return;

    const illegalRetryRes = await app.request(
      `/api/onboarding/entries/${ghEntry.id}/retry`,
      { method: "POST", headers: { cookie: hrCookie } },
    );
    expect(illegalRetryRes.status).toBe(409);

    onboardingRepo.setEntryStatusForTest(
      orgId,
      ghEntry.id,
      "FAILED",
      "GitHub 503",
    );
    const retryRes = await app.request(
      `/api/onboarding/entries/${ghEntry.id}/retry`,
      { method: "POST", headers: { cookie: hrCookie } },
    );
    expect(retryRes.status).toBe(200);
    expect(stageTwoCalls).toHaveLength(2);
  });

  it("updates googleAccountEmail via PATCH /api/onboarding/:id, treats blank query params as undefined, and enforces RBAC and OFFBOARDED guard", async () => {
    const { app, orgId, repo, templatesService, onboardingRepo } =
      setupOnboardingHarness();
    await templatesService.upsertTemplate(orgId, SAMPLE_TECH_BE_BUNDLE);
    const hrCookie = await loginCookie(app, "hr@example.com");
    const infraCookie = await loginCookie(app, "infra@example.com");

    const createRes = await app.request("/api/onboarding", {
      method: "POST",
      headers: { cookie: hrCookie, "content-type": "application/json" },
      body: JSON.stringify({
        externalSubjectKey: "EMP-8008",
        fullName: "Rama Wijaya",
        githubUsername: "rama-dev",
        division: "TECH",
        roleCode: "DEV-BE",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = z
      .object({ subject: z.object({ id: z.string().uuid() }) })
      .parse(await createRes.json());

    const blankFilterRes = await app.request(
      "/api/onboarding?status=&search=",
      {
        headers: { cookie: hrCookie },
      },
    );
    expect(blankFilterRes.status).toBe(200);

    expect(
      (
        await app.request(`/api/onboarding/${created.subject.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ googleAccountEmail: "rama@gmail.com" }),
        })
      ).status,
    ).toBe(401);

    const outsider = repo.seedUser({
      organizationId: orgId,
      email: "guest@example.com",
      fullName: "Guest User",
      role: "HR",
      password: "Onboarder123!",
    });
    Reflect.set(outsider, "role", "AUDITOR");
    const guestCookie = await loginCookie(app, "guest@example.com");
    const rbacRes = await app.request(`/api/onboarding/${created.subject.id}`, {
      method: "PATCH",
      headers: { cookie: guestCookie, "content-type": "application/json" },
      body: JSON.stringify({ googleAccountEmail: "rama@gmail.com" }),
    });
    expect(rbacRes.status).toBe(403);

    const patchRes = await app.request(
      `/api/onboarding/${created.subject.id}`,
      {
        method: "PATCH",
        headers: { cookie: infraCookie, "content-type": "application/json" },
        body: JSON.stringify({ googleAccountEmail: "Rama.Baru@Gmail.com" }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patched = z
      .object({
        subject: z.object({
          googleAccountEmail: z.string().nullable(),
          githubUsername: z.string().nullable(),
        }),
      })
      .parse(await patchRes.json());
    expect(patched.subject.googleAccountEmail).toBe("rama.baru@gmail.com");
    expect(patched.subject.githubUsername).toBe("rama-dev");

    onboardingRepo.setSubjectStatusForTest(
      orgId,
      created.subject.id,
      "OFFBOARDED",
    );
    const offboardedPatchRes = await app.request(
      `/api/onboarding/${created.subject.id}`,
      {
        method: "PATCH",
        headers: { cookie: hrCookie, "content-type": "application/json" },
        body: JSON.stringify({ googleAccountEmail: "other@gmail.com" }),
      },
    );
    expect(offboardedPatchRes.status).toBe(409);
  });

  it("replays idempotency winner when concurrent trigger hits access_subjects_active_key_uidx", async () => {
    const orgId = randomUUID();
    const subjectId = randomUUID();
    const { winnerRecord, episodeInput } = makeRaceWinnerFixture(
      orgId,
      subjectId,
    );

    const activeKeyError = Object.assign(new Error("duplicate key"), {
      code: "23505",
      constraint: "access_subjects_active_key_uidx",
    });

    const replayed = await resolveUniqueConflict(
      async () => winnerRecord,
      activeKeyError,
      episodeInput,
    );
    expect(replayed.replayed).toBe(true);
    expect(replayed.subject.id).toBe(subjectId);

    await expect(
      resolveUniqueConflict(async () => null, activeKeyError, episodeInput),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
