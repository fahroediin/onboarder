import { existsSync } from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import {
  createAuthRoutes,
  type AuthRouteDeps,
} from "./features/auth/auth.handler.ts";
import {
  createConnectorsRoutes,
  type ConnectorsRouteDeps,
} from "./features/connectors/connectors.handler.ts";
import {
  createInfraTasksRoutes,
  type InfraTasksRouteDeps,
} from "./features/infra-tasks/infra-tasks.handler.ts";
import {
  createOffboardingRoutes,
  type OffboardingRouteDeps,
} from "./features/offboarding/offboarding.handler.ts";
import {
  createOnboardingRoutes,
  type OnboardingRouteDeps,
} from "./features/onboarding/onboarding.handler.ts";
import {
  createSystemRoutes,
  type SystemRouteDeps,
} from "./features/system/system.handler.ts";
import {
  createTemplatesRoutes,
  type TemplatesRouteDeps,
} from "./features/templates/templates.handler.ts";
import { DomainError, toErrorResponse } from "./shared/errors.ts";

export interface AppDeps {
  system: SystemRouteDeps;
  auth?: AuthRouteDeps;
  templates?: TemplatesRouteDeps;
  connectors?: ConnectorsRouteDeps;
  onboarding?: OnboardingRouteDeps;
  infraTasks?: InfraTasksRouteDeps;
  offboarding?: OffboardingRouteDeps;
}

/**
 * Creates the Hono application with global error mapping and mounted feature routers.
 */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.onError((err) => {
    if (!(err instanceof DomainError)) {
      console.error("Unhandled application error:", err);
    }
    const mapped = toErrorResponse(err);
    return new Response(JSON.stringify(mapped.body), {
      status: mapped.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });

  app.route("/", createSystemRoutes(deps.system));
  if (deps.auth) {
    app.route("/", createAuthRoutes(deps.auth));
  }
  if (deps.templates) {
    app.route("/", createTemplatesRoutes(deps.templates));
  }
  if (deps.connectors) {
    app.route("/", createConnectorsRoutes(deps.connectors));
  }
  if (deps.onboarding) {
    app.route("/", createOnboardingRoutes(deps.onboarding));
  }
  if (deps.infraTasks) {
    app.route("/", createInfraTasksRoutes(deps.infraTasks));
  }
  if (deps.offboarding) {
    app.route("/", createOffboardingRoutes(deps.offboarding));
  }

  mountStaticClient(app);

  return app;
}

function isBackendPath(reqPath: string): boolean {
  return (
    reqPath === "/health" ||
    reqPath === "/api" ||
    reqPath.startsWith("/api/") ||
    reqPath.startsWith("/admin/")
  );
}

function mountStaticClient(app: Hono): void {
  const clientIndexPath = path.resolve(process.cwd(), "dist/client/index.html");
  if (!existsSync(clientIndexPath)) {
    return;
  }

  const serveAsset = serveStatic({ root: "./dist/client" });
  const serveIndex = serveStatic({ root: "./dist/client", path: "index.html" });

  app.use("*", async (c, next) => {
    const isRead = c.req.method === "GET" || c.req.method === "HEAD";
    if (!isRead || isBackendPath(c.req.path)) {
      return next();
    }
    return serveAsset(c, next);
  });

  app.notFound(async (c) => {
    const isRead = c.req.method === "GET" || c.req.method === "HEAD";
    if (
      !isRead ||
      isBackendPath(c.req.path) ||
      c.req.path.startsWith("/assets/")
    ) {
      return c.text("Not Found", 404);
    }
    const res = await serveIndex(c, async () => undefined);
    return res ?? c.text("Not Found", 404);
  });
}
