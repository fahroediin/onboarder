import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { extractSessionCookie } from "../helpers/auth-fake";
import {
  buildTemplatesConnectorsHarness,
  loginAsTestUser,
} from "../helpers/fakes";

describe("Google Drive OAuth2 helper routes", () => {
  it("generates consent URL with CSRF state cookie and stores encrypted refresh token on callback", async () => {
    let tokenRequestCalled = false;
    const fakeFetch: typeof fetch = async (input, init) => {
      tokenRequestCalled = true;
      expect(String(input)).toBe("https://oauth2.googleapis.com/token");
      expect(init?.method).toBe("POST");
      return new Response(
        JSON.stringify({
          access_token: "ya29.access",
          refresh_token: "1//oauth-refresh-token-8899",
          token_type: "Bearer",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const { app, orgId, connectorsService } = buildTemplatesConnectorsHarness({
      fetchFn: fakeFetch,
    });
    const adminCookie = await loginAsTestUser(app, "admin@example.com");
    const hrCookie = await loginAsTestUser(app, "hr@example.com");

    expect(
      (
        await app.request("/api/admin/connectors/google-drive/oauth/start", {
          headers: { cookie: hrCookie },
        })
      ).status,
    ).toBe(403);

    const startRes = await app.request(
      "/api/admin/connectors/google-drive/oauth/start",
      { headers: { cookie: adminCookie } },
    );
    expect(startRes.status).toBe(200);
    const startBody = z
      .object({ url: z.string().url(), state: z.string().min(16) })
      .parse(await startRes.json());
    const authUrl = new URL(startBody.url);
    expect(authUrl.origin).toBe("https://accounts.google.com");
    expect(authUrl.searchParams.get("access_type")).toBe("offline");
    expect(authUrl.searchParams.get("client_id")).toBe("google-client-id-123");

    const oauthStateCookie = extractSessionCookie(
      startRes.headers.get("set-cookie"),
    );

    const badStateRes = await app.request(
      `/api/admin/connectors/google-drive/oauth/callback?code=auth-code-1&state=${randomUUID()}`,
      { headers: { cookie: `${adminCookie}; ${oauthStateCookie}` } },
    );
    expect(badStateRes.status).toBe(400);
    expect(tokenRequestCalled).toBe(false);

    const callbackRes = await app.request(
      `/api/admin/connectors/google-drive/oauth/callback?code=auth-code-1&state=${startBody.state}`,
      { headers: { cookie: `${adminCookie}; ${oauthStateCookie}` } },
    );
    expect(callbackRes.status).toBe(200);
    expect(tokenRequestCalled).toBe(true);

    const callbackText = await callbackRes.text();
    expect(callbackText).not.toContain("1//oauth-refresh-token-8899");
    expect(JSON.parse(callbackText)).toMatchObject({
      connector: {
        provider: "GOOGLE_DRIVE",
        hasSecret: true,
        secretPreview: "****8899",
      },
    });
    const decrypted = await connectorsService.getDecryptedConnectorConfig(
      orgId,
      "GOOGLE_DRIVE",
    );
    expect(decrypted?.secrets["googleRefreshToken"]).toBe(
      "1//oauth-refresh-token-8899",
    );
  });

  it("rejects non-HTTP(S) redirectUri such as javascript:alert(1) with 400 VALIDATION_ERROR", async () => {
    const { app } = buildTemplatesConnectorsHarness({
      googleOAuth: {
        clientId: "google-client-id-123",
        clientSecret: "google-client-secret-456",
        redirectUri: "javascript:alert(1)",
      },
    });
    const adminCookie = await loginAsTestUser(app, "admin@example.com");

    const res = await app.request(
      "/api/admin/connectors/google-drive/oauth/start",
      { headers: { cookie: adminCookie } },
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });
});
