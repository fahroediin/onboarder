import { Hono } from "hono";
import { toErrorResponse, ValidationError } from "../../shared/errors.ts";
import {
  requireSessionRoles,
  type AuthVariables,
} from "../auth/auth.handler.ts";
import type { AuthService } from "../auth/auth.service.ts";
import { parseUuidOrThrow } from "../onboarding/onboarding.schemas.ts";
import type { InfraTasksService } from "./infra-tasks.service.ts";

export interface InfraTasksRouteDeps {
  authService: AuthService;
  infraTasksService: InfraTasksService;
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

/**
 * Registers Infra task queue and manual provision/revocation completion endpoints (`/api/infra-tasks*`).
 */
export function createInfraTasksRoutes(
  deps: InfraTasksRouteDeps,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  router.onError((err) => {
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });

  router.get(
    "/api/infra-tasks",
    requireSessionRoles(deps.authService, ["INFRA", "ADMIN"]),
    async (c) => {
      const items = await deps.infraTasksService.listOpenTasks(
        c.get("organizationId"),
        c.req.query("kind"),
      );
      return c.json({ items }, 200);
    },
  );

  router.post(
    "/api/infra-tasks/:entryId/complete-provision",
    requireSessionRoles(deps.authService, ["INFRA", "ADMIN"]),
    async (c) => {
      const entryId = parseUuidOrThrow(c.req.param("entryId"), "entryId");
      const body = await parseOptionalJsonPayload(c.req.raw);
      const result = await deps.infraTasksService.completeProvisionTask(
        c.get("organizationId"),
        entryId,
        body,
        c.get("actor"),
      );
      return c.json(result, 200);
    },
  );

  router.post(
    "/api/infra-tasks/:entryId/complete-revocation",
    requireSessionRoles(deps.authService, ["INFRA", "ADMIN"]),
    async (c) => {
      const entryId = parseUuidOrThrow(c.req.param("entryId"), "entryId");
      const body = await parseOptionalJsonPayload(c.req.raw);
      const result = await deps.infraTasksService.completeRevocationTask(
        c.get("organizationId"),
        entryId,
        body,
        c.get("actor"),
      );
      return c.json(result, 200);
    },
  );

  return router;
}
