import type { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { DbClient } from "../../src/server/db/client.ts";
import {
  loginCookie,
  setupDbIntegrationHarness,
} from "./workflow.db.harness.ts";

const TEST_DB_URL = process.env["TEST_DATABASE_URL"] ?? "";

const subjectResponseSchema = z.object({
  subject: z.object({
    id: z.string().uuid(),
    status: z.string(),
    companyEmail: z.string().nullable(),
    externalSubjectKey: z.string().nullable(),
  }),
  ledgerEntries: z.array(
    z.object({
      id: z.string().uuid(),
      provider: z.string(),
      executionMode: z.string(),
      status: z.string(),
    }),
  ),
});

const taskListSchema = z.object({
  items: z.array(
    z.object({
      entry: z.object({
        id: z.string().uuid(),
        provider: z.string(),
        status: z.string(),
      }),
      subject: z.object({ id: z.string().uuid() }),
      taskKind: z.enum(["PROVISION", "REVOCATION"]),
    }),
  ),
});

describe.runIf(Boolean(TEST_DB_URL))(
  "PostgreSQL end-to-end workflow integration",
  () => {
    let db: DbClient;
    let app: Hono;
    let hrisApiKey = "";

    beforeAll(async () => {
      const harness = await setupDbIntegrationHarness(TEST_DB_URL);
      db = harness.db;
      app = harness.app;
      hrisApiKey = harness.hrisApiKey;
    }, 30_000);

    afterAll(async () => {
      if (db) await db.$client.end();
    });

    it("covers templates, HRIS idempotency & 23505 race, Stage 2, full offboarding, and re-hire", async () => {
      const adminCookie = await loginCookie(app, "admin@example.com");
      const infraCookie = await loginCookie(app, "infra@example.com");

      const tplRes = await app.request("/api/templates", {
        method: "POST",
        headers: {
          cookie: adminCookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          division: "DATA",
          roleCode: "DATA-ENG",
          displayName: "Data Engineer",
          requiredAccounts: ["MAIL_ROUNDCUBE", "SOP_EMAIL"],
          githubTeams: [],
          driveFolders: [],
          pmTargets: [],
          sopLinks: [],
          emailTemplateBody: "Selamat datang di tim Data.",
        }),
      });
      expect(tplRes.status).toBe(200);

      const postOnboard = (key: string, payload: Record<string, unknown>) =>
        app.request("/api/v1/events/onboard", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": hrisApiKey,
            "idempotency-key": key,
          },
          body: JSON.stringify(payload),
        });

      const primaryPayload = {
        external_subject_key: "EMP-DB-001",
        full_name: "Budi PostgreSQL",
        personal_email: "budi.db@contoh.com",
        google_account_email: "budi.db@gmail.com",
        github_username: "budidb",
        division: "TECH",
        role_code: "DEV-BE",
      };

      const firstRes = await postOnboard("hris-evt-db-1", primaryPayload);
      expect(firstRes.status).toBe(201);
      const firstBody = subjectResponseSchema.parse(await firstRes.json());
      expect(firstBody.subject.status).toBe("ONBOARDING_STAGE_1");
      expect(firstBody.ledgerEntries).toHaveLength(7);

      const replayRes = await postOnboard("hris-evt-db-1", primaryPayload);
      expect(replayRes.status).toBe(201);
      expect(
        subjectResponseSchema.parse(await replayRes.json()).subject.id,
      ).toBe(firstBody.subject.id);

      const mismatchRes = await postOnboard("hris-evt-db-1", {
        ...primaryPayload,
        full_name: "Different Name",
      });
      expect(mismatchRes.status).toBe(409);

      const racePayload = {
        external_subject_key: "EMP-DB-RACE",
        full_name: "Race Subject",
        github_username: "racesubject",
        division: "TECH",
        role_code: "DEV-BE",
      };
      const [raceA, raceB] = await Promise.all([
        postOnboard("hris-evt-race-1", racePayload),
        postOnboard("hris-evt-race-1", racePayload),
      ]);
      expect(raceA.status).toBe(201);
      expect(raceB.status).toBe(201);
      expect(subjectResponseSchema.parse(await raceB.json()).subject.id).toBe(
        subjectResponseSchema.parse(await raceA.json()).subject.id,
      );

      const activeCollision = await postOnboard(
        "hris-evt-dup-key",
        primaryPayload,
      );
      expect(activeCollision.status).toBe(409);

      const mailEntry = firstBody.ledgerEntries.find(
        (e) => e.provider === "MAIL_ROUNDCUBE",
      );
      expect(mailEntry).toBeDefined();
      const mailDoneRes = await app.request(
        `/api/infra-tasks/${mailEntry?.id}/complete-provision`,
        {
          method: "POST",
          headers: { cookie: infraCookie, "content-type": "application/json" },
          body: JSON.stringify({ companyEmail: "budi.db@example.com" }),
        },
      );
      expect(mailDoneRes.status).toBe(200);

      const detailAfterStage2 = subjectResponseSchema.parse(
        await (
          await app.request(`/api/onboarding/${firstBody.subject.id}`, {
            headers: { cookie: infraCookie },
          })
        ).json(),
      );
      expect(detailAfterStage2.subject.status).toBe("ONBOARDING_STAGE_2");
      for (const p of ["GITHUB_ORG", "GOOGLE_DRIVE", "SOP_EMAIL"]) {
        const entry = detailAfterStage2.ledgerEntries.find(
          (e) => e.provider === p,
        );
        expect(entry?.status).toBe("PROVISIONED");
      }

      const openProv = taskListSchema.parse(
        await (
          await app.request("/api/infra-tasks?kind=PROVISION", {
            headers: { cookie: infraCookie },
          })
        ).json(),
      );
      for (const task of openProv.items) {
        if (task.subject.id !== firstBody.subject.id) continue;
        const done = await app.request(
          `/api/infra-tasks/${task.entry.id}/complete-provision`,
          { method: "POST", headers: { cookie: infraCookie } },
        );
        expect(done.status).toBe(200);
      }

      const activeDetail = subjectResponseSchema.parse(
        await (
          await app.request(`/api/onboarding/${firstBody.subject.id}`, {
            headers: { cookie: infraCookie },
          })
        ).json(),
      );
      expect(activeDetail.subject.status).toBe("ACTIVE");

      const offRes = await app.request("/api/v1/events/offboard", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": hrisApiKey,
          "idempotency-key": "hris-off-db-1",
        },
        body: JSON.stringify({ external_subject_key: "EMP-DB-001" }),
      });
      expect(offRes.status).toBe(200);

      const openRev = taskListSchema.parse(
        await (
          await app.request("/api/infra-tasks?kind=REVOCATION", {
            headers: { cookie: infraCookie },
          })
        ).json(),
      );
      for (const task of openRev.items) {
        if (task.subject.id !== firstBody.subject.id) continue;
        const revDone = await app.request(
          `/api/infra-tasks/${task.entry.id}/complete-revocation`,
          { method: "POST", headers: { cookie: infraCookie } },
        );
        expect(revDone.status).toBe(200);
      }

      const offboardedDetail = subjectResponseSchema.parse(
        await (
          await app.request(`/api/onboarding/${firstBody.subject.id}`, {
            headers: { cookie: infraCookie },
          })
        ).json(),
      );
      expect(offboardedDetail.subject.status).toBe("OFFBOARDED");
      expect(
        offboardedDetail.ledgerEntries.every((e) => e.status === "REVOKED"),
      ).toBe(true);

      const rehireRes = await postOnboard("hris-evt-db-rehire", primaryPayload);
      expect(rehireRes.status).toBe(201);
      const rehireBody = subjectResponseSchema.parse(await rehireRes.json());
      expect(rehireBody.subject.id).not.toBe(firstBody.subject.id);
      expect(rehireBody.subject.externalSubjectKey).toBe("EMP-DB-001");
      expect(rehireBody.subject.status).toBe("ONBOARDING_STAGE_1");
    });
  },
);
