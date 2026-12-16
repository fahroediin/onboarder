import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../../src/server/config/crypto";
import { loadEnv } from "../../src/server/config/env";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  StateTransitionError,
  UnauthorizedError,
  ValidationError,
  toErrorResponse,
} from "../../src/server/shared/errors";

describe("env and crypto", () => {
  it("encrypts and decrypts a third-party secret with AES-256-GCM", () => {
    const key =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const encrypted = encryptSecret("ghp_super_secret_token", key);
    expect(encrypted).not.toContain("ghp_super_secret_token");
    expect(encrypted.split(":")).toHaveLength(3);
    expect(decryptSecret(encrypted, key)).toBe("ghp_super_secret_token");
    expect(() => decryptSecret(encrypted, "f".repeat(64))).toThrow();
  });

  it("rejects malformed ciphertexts and invalid keys", () => {
    const validKey =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    expect(() => encryptSecret("secret", "short")).toThrow();
    expect(() => decryptSecret("not-a-valid-payload", validKey)).toThrow();
  });

  it("rejects missing required env keys and parses valid env", () => {
    expect(() => loadEnv({})).toThrow();
    const env = loadEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/onboarder",
      ENCRYPTION_KEY: "a".repeat(64),
      SESSION_SECRET: "s".repeat(32),
      COMPANY_EMAIL_DOMAIN: "example.com",
    });
    expect(env.COMPANY_EMAIL_DOMAIN).toBe("example.com");
    expect(env.PORT).toBe(3000);
    expect(env.OFFBOARDING_SLA_HOURS).toBe(24);
    expect(env.OFFBOARDING_DEFAULT_HOUR_WIB).toBe(17);
  });

  it("maps DomainError subclasses and unknown errors to structured HTTP error envelopes", () => {
    const transition = toErrorResponse(
      new StateTransitionError("Invalid move"),
    );
    expect(transition.status).toBe(409);
    expect(transition.body.error.code).toBe("STATE_TRANSITION_ERROR");
    expect(transition.body.error.message).toBe("Invalid move");

    expect(toErrorResponse(new ValidationError("Bad input")).status).toBe(400);
    expect(
      toErrorResponse(new UnauthorizedError("Sign in required")).status,
    ).toBe(401);
    expect(toErrorResponse(new ForbiddenError("Access denied")).status).toBe(
      403,
    );
    expect(toErrorResponse(new NotFoundError("Missing record")).status).toBe(
      404,
    );
    expect(toErrorResponse(new ConflictError("Duplicate")).status).toBe(409);

    const unknown = toErrorResponse(new Error("boom"));
    expect(unknown.status).toBe(500);
    expect(unknown.body.error.code).toBe("INTERNAL_ERROR");
  });
});
