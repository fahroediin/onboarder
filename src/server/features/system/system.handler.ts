import { Hono } from "hono";
import { z } from "zod";
import { ValidationError } from "../../shared/errors.ts";

export interface SystemRouteDeps {
  nodeEnv: "development" | "test" | "production";
  checkDb: () => Promise<boolean>;
  checkQueue: () => Promise<boolean>;
  resetState: (mode: "dev" | "qa") => Promise<void>;
}

const resetStateBodySchema = z.object({
  seed: z.enum(["dev", "qa"]).default("dev"),
});

async function parseResetSeedMode(req: Request): Promise<"dev" | "qa"> {
  const rawText = await req.text();
  if (rawText.trim().length === 0) {
    return "dev";
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }
  const result = resetStateBodySchema.safeParse(parsedJson);
  if (!result.success) {
    throw new ValidationError(
      "Invalid reset-state payload",
      result.error.flatten(),
    );
  }
  return result.data.seed;
}

/**
 * Registers operational health check and non-production state reset endpoints.
 */
export function createSystemRoutes(deps: SystemRouteDeps): Hono {
  const router = new Hono();

  router.get("/health", async (c) => {
    const [dbUp, queueUp] = await Promise.all([
      deps.checkDb().catch(() => false),
      deps.checkQueue().catch(() => false),
    ]);
    const healthy = dbUp && queueUp;
    return c.json(
      {
        status: healthy ? "ok" : "degraded",
        dependencies: {
          database: dbUp ? "up" : "down",
          queue: queueUp ? "up" : "down",
        },
      },
      healthy ? 200 : 503,
    );
  });

  if (deps.nodeEnv !== "production") {
    router.post("/admin/reset-state", async (c) => {
      const seedMode = await parseResetSeedMode(c.req.raw);
      await deps.resetState(seedMode);
      return c.json({ status: "ok", seed: seedMode }, 200);
    });
  }

  return router;
}
