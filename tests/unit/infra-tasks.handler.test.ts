import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ForbiddenError, NotFoundError } from "../../src/server/shared/errors";
import {
  loginInfraCookie,
  setupTechBeInfraHarness,
} from "../helpers/infra-tasks-harness";
import { HR_ACTOR, INFRA_ACTOR } from "../helpers/onboarding-harness";

describe("InfraTasks HTTP Routes & Queue Filtering", () => {
  it("enforces RBAC, validates UUID and kind query params, and isolates org tenants", async () => {
    const harness = await setupTechBeInfraHarness();

    expect((await harness.app.request("/api/infra-tasks")).status).toBe(401);
    const hrCookie = await loginInfraCookie(harness.app, "hr@example.com");
    const infraCookie = await loginInfraCookie(
      harness.app,
      "infra@example.com",
    );
    const adminCookie = await loginInfraCookie(
      harness.app,
      "admin@example.com",
    );

    expect(
      (
        await harness.app.request("/api/infra-tasks", {
          headers: { cookie: hrCookie },
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await harness.app.request("/api/infra-tasks?kind=INVALID", {
          headers: { cookie: infraCookie },
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await harness.app.request(
          "/api/infra-tasks/not-a-uuid/complete-provision",
          {
            method: "POST",
            headers: {
              cookie: infraCookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({}),
          },
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await harness.app.request(
          "/api/infra-tasks/not-a-uuid/complete-revocation",
          {
            method: "POST",
            headers: {
              cookie: adminCookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({}),
          },
        )
      ).status,
    ).toBe(400);

    const episode = await harness.onboardingService.triggerOnboarding(
      harness.orgId,
      {
        externalSubjectKey: "EMP-7004",
        fullName: "Dina Marlina",
        githubUsername: "dina-dev",
        division: "TECH",
        roleCode: "DEV-BE",
      },
      HR_ACTOR,
    );
    const outsystems = episode.ledgerEntries.find(
      (e) => e.provider === "OUTSYSTEMS",
    );
    expect(outsystems).toBeDefined();
    if (!outsystems) return;

    const allOpenRes = await harness.app.request("/api/infra-tasks?kind=", {
      headers: { cookie: infraCookie },
    });
    expect(allOpenRes.status).toBe(200);
    const listSchema = z.object({
      items: z.array(
        z.object({
          taskKind: z.enum(["PROVISION", "REVOCATION"]),
          entry: z.object({ id: z.string().uuid(), provider: z.string() }),
          subject: z.object({ id: z.string().uuid(), fullName: z.string() }),
        }),
      ),
    });
    const allOpenBody = listSchema.parse(await allOpenRes.json());
    expect(allOpenBody.items).toHaveLength(3);
    expect(allOpenBody.items.every((i) => i.taskKind === "PROVISION")).toBe(
      true,
    );

    const revOnlyRes = await harness.app.request(
      "/api/infra-tasks?kind=REVOCATION",
      { headers: { cookie: adminCookie } },
    );
    expect(revOnlyRes.status).toBe(200);
    expect(listSchema.parse(await revOnlyRes.json()).items).toHaveLength(0);

    const provisionRes = await harness.app.request(
      `/api/infra-tasks/${outsystems.id}/complete-provision`,
      {
        method: "POST",
        headers: { cookie: infraCookie, "content-type": "application/json" },
        body: JSON.stringify({
          externalIdentifier: "dina.os",
          evidenceNote: "OutSystems ready",
        }),
      },
    );
    expect(provisionRes.status).toBe(200);

    await expect(
      harness.infraTasksService.completeProvisionTask(
        randomUUID(),
        outsystems.id,
        {},
        INFRA_ACTOR,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      harness.infraTasksService.completeRevocationTask(
        harness.orgId,
        outsystems.id,
        {},
        HR_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
