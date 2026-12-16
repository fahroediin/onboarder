import { Hono } from "hono";
import { toErrorResponse, ValidationError } from "../../shared/errors.ts";
import {
  requireHrisApiKey,
  requireSessionRoles,
  type AuthVariables,
} from "../auth/auth.handler.ts";
import type { AuthService } from "../auth/auth.service.ts";
import {
  normalizePreviewBatchInput,
  normalizeSingleOffboardInput,
  parseUuidOrThrow,
  previewBatchSchema,
  triggerOffboardBodySchema,
} from "./offboarding.schemas.ts";
import type { OffboardingService } from "./offboarding.service.ts";

export interface OffboardingRouteDeps {
  authService: AuthService;
  offboardingService: OffboardingService;
}

async function parseJsonPayload(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }
}

async function parseOptionalJsonPayload(req: Request): Promise<unknown> {
  const rawText = await req.text();
  if (rawText.trim() === "") {
    return {};
  }
  try {
    return JSON.parse(rawText);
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

/**
 * Registers HRIS offboarding webhooks (`/api/v1/events/offboard*`) and portal offboarding endpoints (`/api/offboarding*`).
 */
export function createOffboardingRoutes(
  deps: OffboardingRouteDeps,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  router.onError((err) => {
    const mapped = toErrorResponse(err);
    return jsonResponse(mapped.body, mapped.status);
  });

  router.post(
    "/api/v1/events/offboard",
    requireHrisApiKey(deps.authService),
    async (c) => {
      const body = await parseJsonPayload(c.req.raw);
      const idempotencyKey = c.req.header("idempotency-key")?.trim();
      const result = await deps.offboardingService.triggerHrisSingleOffboard(
        c.get("organizationId"),
        body,
        c.get("actor"),
        idempotencyKey,
      );
      return jsonResponse(
        { subject: result.subject, ledgerEntries: result.ledgerEntries },
        result.statusCode,
      );
    },
  );

  router.post(
    "/api/v1/events/offboard-batch",
    requireHrisApiKey(deps.authService),
    async (c) => {
      const body = await parseJsonPayload(c.req.raw);
      const idempotencyKey = c.req.header("idempotency-key")?.trim();
      const result = await deps.offboardingService.triggerBatchOffboard(
        c.get("organizationId"),
        body,
        c.get("actor"),
        idempotencyKey,
        "POST:/api/v1/events/offboard-batch",
      );
      return jsonResponse(
        {
          items: result.items.map((item) => ({
            subject: item.subject,
            ledgerEntries: item.ledgerEntries,
          })),
        },
        result.statusCode,
      );
    },
  );

  router.post(
    "/api/offboarding/preview-batch",
    requireSessionRoles(deps.authService, ["HR", "ADMIN"]),
    async (c) => {
      const rawBody = await parseJsonPayload(c.req.raw);
      const parsed = previewBatchSchema.safeParse(
        normalizePreviewBatchInput(rawBody),
      );
      if (!parsed.success) {
        throw new ValidationError(
          "Invalid batch preview payload",
          parsed.error.flatten(),
        );
      }
      const preview = await deps.offboardingService.previewBatchMatches(
        c.get("organizationId"),
        parsed.data.lines.map((line) => ({
          query: line.query,
          effectiveAt:
            line.effectiveAt instanceof Date
              ? line.effectiveAt.toISOString()
              : (line.effectiveAt ?? undefined),
        })),
      );
      return c.json(preview, 200);
    },
  );

  router.post(
    "/api/offboarding/batch",
    requireSessionRoles(deps.authService, ["HR", "ADMIN"]),
    async (c) => {
      const body = await parseJsonPayload(c.req.raw);
      const idempotencyKey = c.req.header("idempotency-key")?.trim();
      const result = await deps.offboardingService.triggerBatchOffboard(
        c.get("organizationId"),
        body,
        c.get("actor"),
        idempotencyKey,
        "POST:/api/offboarding/batch",
      );
      return jsonResponse(
        {
          items: result.items.map((item) => ({
            subject: item.subject,
            ledgerEntries: item.ledgerEntries,
          })),
        },
        result.statusCode,
      );
    },
  );

  router.get(
    "/api/offboarding/monitoring",
    requireSessionRoles(deps.authService, ["HR", "INFRA", "ADMIN"]),
    async (c) => {
      const items = await deps.offboardingService.listMonitoring(
        c.get("organizationId"),
      );
      return c.json({ items }, 200);
    },
  );

  router.post(
    "/api/offboarding/:subjectId",
    requireSessionRoles(deps.authService, ["HR", "ADMIN"]),
    async (c) => {
      const subjectId = parseUuidOrThrow(
        c.req.param("subjectId"),
        "subject ID",
      );
      const rawBody = await parseOptionalJsonPayload(c.req.raw);
      const parsed = triggerOffboardBodySchema.safeParse(
        normalizeSingleOffboardInput(rawBody),
      );
      if (!parsed.success) {
        throw new ValidationError(
          "Invalid offboarding payload",
          parsed.error.flatten(),
        );
      }
      const idempotencyKey = c.req.header("idempotency-key")?.trim();
      const result = await deps.offboardingService.triggerOffboard(
        c.get("organizationId"),
        subjectId,
        parsed.data.effectiveAt,
        c.get("actor"),
        idempotencyKey,
        `POST:/api/offboarding/${subjectId}`,
      );
      return jsonResponse(
        { subject: result.subject, ledgerEntries: result.ledgerEntries },
        result.statusCode,
      );
    },
  );

  router.post(
    "/api/offboarding/:subjectId/cancel",
    requireSessionRoles(deps.authService, ["HR", "ADMIN"]),
    async (c) => {
      const subjectId = parseUuidOrThrow(
        c.req.param("subjectId"),
        "subject ID",
      );
      const result = await deps.offboardingService.cancelScheduledOffboard(
        c.get("organizationId"),
        subjectId,
        c.get("actor"),
      );
      return c.json(result, 200);
    },
  );

  return router;
}
