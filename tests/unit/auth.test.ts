import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  hashPassword,
  verifyPassword,
} from "../../src/server/features/auth/auth.service";
import {
  buildAuthTestHarness,
  extractSessionCookie,
} from "../helpers/auth-fake";

async function loginAs(
  app: ReturnType<typeof buildAuthTestHarness>["app"],
  email: string,
  password = "Onboarder123!",
): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  return extractSessionCookie(res.headers.get("set-cookie"));
}

describe("password hashing", () => {
  it("hashes with scrypt salt:derived format compatible with seed.ts and verifies via timingSafeEqual", () => {
    const hash = hashPassword("Onboarder123!");
    expect(hash.split(":")).toHaveLength(2);
    expect(verifyPassword("Onboarder123!", hash)).toBe(true);
    expect(verifyPassword("WrongPassword!", hash)).toBe(false);
    expect(verifyPassword("Onboarder123!", "invalid-hash-format")).toBe(false);

    const seedSalt = randomBytes(16).toString("hex");
    const seedDerived = scryptSync("Onboarder123!", seedSalt, 64).toString(
      "hex",
    );
    expect(verifyPassword("Onboarder123!", `${seedSalt}:${seedDerived}`)).toBe(
      true,
    );
  });
});

describe("auth routes, RBAC, and HRIS API keys", () => {
  it("logs in, sets HTTP-only SameSite=Lax cookie, serves /api/auth/me, and logs out", async () => {
    const { app } = buildAuthTestHarness();

    const badLogin = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "hr@example.com", password: "wrong" }),
    });
    expect(badLogin.status).toBe(401);

    const inactiveLogin = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "inactive@example.com",
        password: "Onboarder123!",
      }),
    });
    expect(inactiveLogin.status).toBe(401);

    const loginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "hr@example.com",
        password: "Onboarder123!",
      }),
    });
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("set-cookie");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    const loginBody = z
      .object({
        user: z.object({
          email: z.string(),
          role: z.string(),
          passwordHash: z.unknown().optional(),
        }),
      })
      .parse(await loginRes.json());
    expect(loginBody.user.email).toBe("hr@example.com");
    expect(loginBody.user.role).toBe("HR");
    expect(loginBody.user.passwordHash).toBeUndefined();

    const cookie = extractSessionCookie(setCookie);
    const meRes = await app.request("/api/auth/me", { headers: { cookie } });
    expect(meRes.status).toBe(200);

    const logoutRes = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await app.request("/api/auth/me", {
      headers: { cookie },
    });
    expect(meAfterLogout.status).toBe(401);
  });

  it("rejects expired sessions with 401", async () => {
    const { app } = buildAuthTestHarness(-1000);
    const cookie = await loginAs(app, "hr@example.com");
    const meRes = await app.request("/api/auth/me", { headers: { cookie } });
    expect(meRes.status).toBe(401);
  });

  it("denies HR with 403 on INFRA and ADMIN endpoints and rejects unauthenticated requests with 401", async () => {
    const { app } = buildAuthTestHarness();

    const unauthRes = await app.request("/api/test/infra-only");
    expect(unauthRes.status).toBe(401);

    const hrCookie = await loginAs(app, "hr@example.com");
    const hrCallsInfra = await app.request("/api/test/infra-only", {
      headers: { cookie: hrCookie },
    });
    expect(hrCallsInfra.status).toBe(403);

    const hrCallsAdmin = await app.request("/api/admin/api-keys", {
      headers: { cookie: hrCookie },
    });
    expect(hrCallsAdmin.status).toBe(403);

    const infraCookie = await loginAs(app, "infra@example.com");
    const infraCallsInfra = await app.request("/api/test/infra-only", {
      headers: { cookie: infraCookie },
    });
    expect(infraCallsInfra.status).toBe(200);
  });

  it("creates, validates, lists, and revokes HRIS API keys via X-API-Key", async () => {
    const { app, orgId } = buildAuthTestHarness();

    const missingKeyRes = await app.request("/api/v1/events/onboard", {
      method: "POST",
    });
    expect(missingKeyRes.status).toBe(401);

    const adminCookie = await loginAs(app, "admin@example.com");
    const createKeyRes = await app.request("/api/admin/api-keys", {
      method: "POST",
      headers: {
        cookie: adminCookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "HRIS Production" }),
    });
    expect(createKeyRes.status).toBe(201);
    const created = z
      .object({
        apiKey: z.object({
          id: z.string(),
          keyPrefix: z.string(),
          keyHash: z.unknown().optional(),
        }),
        rawKey: z.string(),
      })
      .parse(await createKeyRes.json());
    expect(created.rawKey.length).toBeGreaterThan(20);
    expect(created.apiKey.keyPrefix).toBe(created.rawKey.slice(0, 12));
    expect(created.apiKey.keyHash).toBeUndefined();

    const listRes = await app.request("/api/admin/api-keys", {
      headers: { cookie: adminCookie },
    });
    expect(listRes.status).toBe(200);
    const listed = z
      .object({
        items: z.array(
          z.object({
            id: z.string(),
            keyPrefix: z.string(),
            rawKey: z.unknown().optional(),
            keyHash: z.unknown().optional(),
          }),
        ),
      })
      .parse(await listRes.json());
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.rawKey).toBeUndefined();
    expect(listed.items[0]?.keyHash).toBeUndefined();

    const hrisRes = await app.request("/api/v1/events/onboard", {
      method: "POST",
      headers: { "X-API-Key": created.rawKey },
    });
    expect(hrisRes.status).toBe(200);
    expect(await hrisRes.json()).toEqual({
      organizationId: orgId,
      actor: {
        actorType: "API_KEY",
        actorId: created.apiKey.id,
        actorRole: "SYSTEM",
      },
    });

    const invalidIdRevoke = await app.request(
      "/api/admin/api-keys/not-a-uuid",
      {
        method: "DELETE",
        headers: { cookie: adminCookie },
      },
    );
    expect(invalidIdRevoke.status).toBe(400);
    expect(await invalidIdRevoke.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });

    const notFoundRevoke = await app.request(
      `/api/admin/api-keys/${randomUUID()}`,
      {
        method: "DELETE",
        headers: { cookie: adminCookie },
      },
    );
    expect(notFoundRevoke.status).toBe(404);

    const revokeRes = await app.request(
      `/api/admin/api-keys/${created.apiKey.id}`,
      {
        method: "DELETE",
        headers: { cookie: adminCookie },
      },
    );
    expect(revokeRes.status).toBe(200);

    const afterRevokeRes = await app.request("/api/v1/events/onboard", {
      method: "POST",
      headers: { "X-API-Key": created.rawKey },
    });
    expect(afterRevokeRes.status).toBe(401);
  });
});
