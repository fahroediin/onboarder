import { Hono } from "hono";
import { toErrorResponse, ValidationError } from "../../shared/errors.ts";
import {
  requireHrisApiKey,
  requireSessionRoles,
  type AuthVariables,
} from "../auth/auth.handler.ts";
import type { AuthService } from "../auth/auth.service.ts";
import {
  advanceStageTwoSchema,
  normalizeAdvanceRawInput,
  parseUuidOrThrow,
} from "./onboarding.schemas.ts";
import type { OnboardingService } from "./onboarding.service.ts";

export interface OnboardingRouteDeps {
  authService: AuthService;
  onboardingService: OnboardingService;
}

async function parseJsonPayload(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function blankToUndefined(value: string | undefined): string | undefined {
  return value !== undefined && value.trim().length > 0 ? value : undefined;
}

/**
 * Registers HRIS ingestion (`/api/v1/events/onboard`) and portal onboarding endpoints (`/api/onboarding*`).
 */
export function createOnboardingRoutes(
  deps: OnboardingRouteDeps,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  router.onError((err) => {
    const mapped = toErrorResponse(err);
    return jsonResponse(mapped.body, mapped.status);
  });

  router.post(
    "/api/v1/events/onboard",
    requireHrisApiKey(deps.authService),
    async (c) => {
      const body = await parseJsonPayload(c.req.raw);
      const idempotencyKey = c.req.header("idempotency-key")?.trim();
      const result = await deps.onboardingService.triggerOnboarding(
        c.get("organizationId"),
        body,
        c.get("actor"),
        idempotencyKey,
        "POST:/api/v1/events/onboard",
      );
      return jsonResponse(
        { subject: result.subject, ledgerEntries: result.ledgerEntries },
        result.statusCode,
      );
    },
  );

  router.get(
    "/api/onboarding",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    async (c) => {
      const items = await deps.onboardingService.listSubjects(
        c.get("organizationId"),
        {
          status: blankToUndefined(c.req.query("status")),
          division: blankToUndefined(c.req.query("division")),
          search: blankToUndefined(c.req.query("search")),
          limit: blankToUndefined(c.req.query("limit")),
          offset: blankToUndefined(c.req.query("offset")),
        },
      );
      return c.json({ items }, 200);
    },
  );

  router.post(
    "/api/onboarding",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    async (c) => {
      const body = await parseJsonPayload(c.req.raw);
      const idempotencyKey = c.req.header("idempotency-key")?.trim();
      const result = await deps.onboardingService.triggerOnboarding(
        c.get("organizationId"),
        body,
        c.get("actor"),
        idempotencyKey,
        "POST:/api/onboarding",
      );
      return jsonResponse(
        { subject: result.subject, ledgerEntries: result.ledgerEntries },
        result.statusCode,
      );
    },
  );

  router.post(
    "/api/onboarding/entries/:entryId/retry",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    async (c) => {
      const entryId = parseUuidOrThrow(c.req.param("entryId"), "entryId");
      const result = await deps.onboardingService.retryLedgerEntry(
        c.get("organizationId"),
        entryId,
        c.get("actor"),
      );
      return c.json(result, 200);
    },
  );

  router.get(
    "/api/onboarding/:id",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    async (c) => {
      const subjectId = parseUuidOrThrow(c.req.param("id"), "subject ID");
      const detail = await deps.onboardingService.getSubjectDetail(
        c.get("organizationId"),
        subjectId,
      );
      return c.json(detail, 200);
    },
  );

  router.patch(
    "/api/onboarding/:id",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    async (c) => {
      const subjectId = parseUuidOrThrow(c.req.param("id"), "subject ID");
      const rawBody = await parseJsonPayload(c.req.raw);
      const subject = await deps.onboardingService.updateSubjectProfile(
        c.get("organizationId"),
        subjectId,
        rawBody,
        c.get("actor"),
      );
      return c.json({ subject }, 200);
    },
  );

  router.post(
    "/api/onboarding/:id/advance-stage-2",
    requireSessionRoles(deps.authService, ["INFRA", "ADMIN"]),
    async (c) => {
      const subjectId = parseUuidOrThrow(c.req.param("id"), "subject ID");
      const rawBody = await parseJsonPayload(c.req.raw);
      const parsed = advanceStageTwoSchema.safeParse(
        normalizeAdvanceRawInput(rawBody),
      );
      if (!parsed.success) {
        throw new ValidationError(
          "Invalid Stage 2 advancement payload",
          parsed.error.flatten(),
        );
      }
      const result = await deps.onboardingService.advanceToStageTwo(
        c.get("organizationId"),
        subjectId,
        parsed.data.companyEmail,
        c.get("actor"),
      );
      return c.json(result, 200);
    },
  );

  return router;
}
