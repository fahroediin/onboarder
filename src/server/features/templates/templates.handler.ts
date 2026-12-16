import { Hono } from "hono";
import { z } from "zod";
import {
  NotFoundError,
  toErrorResponse,
  ValidationError,
} from "../../shared/errors.ts";
import {
  requireSessionRoles,
  type AuthVariables,
} from "../auth/auth.handler.ts";
import type { AuthService } from "../auth/auth.service.ts";
import type { TemplatesService } from "./templates.service.ts";

export interface TemplatesRouteDeps {
  authService: AuthService;
  templatesService: TemplatesService;
}

const templateIdParamSchema = z
  .string()
  .uuid("Template ID must be a valid UUID");

const divisionRoleParamSchema = z.object({
  division: z.string().trim().min(1, "Division is required").max(64),
  roleCode: z.string().trim().min(1, "Role code is required").max(64),
});

async function parseJsonPayload(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }
}

/**
 * Registers role/division SOP template endpoints (`/api/templates*`).
 */
export function createTemplatesRoutes(
  deps: TemplatesRouteDeps,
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
    "/api/templates",
    requireSessionRoles(deps.authService, ["HR", "ADMIN"]),
    async (c) => {
      const items = await deps.templatesService.listTemplates(
        c.get("organizationId"),
      );
      return c.json({ items }, 200);
    },
  );

  router.get(
    "/api/templates/:division/:roleCode",
    requireSessionRoles(deps.authService, ["HR", "ADMIN"]),
    async (c) => {
      const parsed = divisionRoleParamSchema.safeParse({
        division: c.req.param("division"),
        roleCode: c.req.param("roleCode"),
      });
      if (!parsed.success) {
        throw new ValidationError(
          "Invalid division or roleCode parameter",
          parsed.error.flatten(),
        );
      }
      const template = await deps.templatesService.getByDivisionRole(
        c.get("organizationId"),
        parsed.data.division,
        parsed.data.roleCode,
      );
      if (!template) {
        throw new NotFoundError("Role template not found");
      }
      return c.json({ template }, 200);
    },
  );

  const handleUpsert = async (
    orgId: string,
    req: Request,
  ): Promise<Response> => {
    const body = await parseJsonPayload(req);
    const template = await deps.templatesService.upsertTemplate(orgId, body);
    return new Response(JSON.stringify({ template }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  };

  router.put(
    "/api/templates",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => handleUpsert(c.get("organizationId"), c.req.raw),
  );

  router.post(
    "/api/templates",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => handleUpsert(c.get("organizationId"), c.req.raw),
  );

  router.delete(
    "/api/templates/:id",
    requireSessionRoles(deps.authService, ["ADMIN"]),
    async (c) => {
      const parsedId = templateIdParamSchema.safeParse(c.req.param("id"));
      if (!parsedId.success) {
        throw new ValidationError(
          "Invalid template ID",
          parsedId.error.flatten(),
        );
      }
      await deps.templatesService.deleteTemplate(
        c.get("organizationId"),
        parsedId.data,
      );
      return c.json({ status: "ok" }, 200);
    },
  );

  return router;
}
