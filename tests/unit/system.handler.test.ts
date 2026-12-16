import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app";
import { createSystemRoutes } from "../../src/server/features/system/system.handler";

describe("system operational endpoints", () => {
  it("reports healthy status when db and queue probes succeed", async () => {
    const app = createSystemRoutes({
      nodeEnv: "production",
      checkDb: vi.fn().mockResolvedValue(true),
      checkQueue: vi.fn().mockResolvedValue(true),
      resetState: vi.fn(),
    });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      dependencies: { database: "up", queue: "up" },
    });
  });

  it("returns 503 when database probe fails", async () => {
    const app = createSystemRoutes({
      nodeEnv: "development",
      checkDb: vi.fn().mockResolvedValue(false),
      checkQueue: vi.fn().mockResolvedValue(true),
      resetState: vi.fn(),
    });
    const res = await app.request("/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: "degraded",
      dependencies: { database: "down", queue: "up" },
    });
  });

  it("returns 503 when queue probe fails", async () => {
    const app = createSystemRoutes({
      nodeEnv: "test",
      checkDb: vi.fn().mockResolvedValue(true),
      checkQueue: vi.fn().mockResolvedValue(false),
      resetState: vi.fn(),
    });
    const res = await app.request("/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: "degraded",
      dependencies: { database: "up", queue: "down" },
    });
  });

  it("does not mount /admin/reset-state in production", async () => {
    const prodApp = createSystemRoutes({
      nodeEnv: "production",
      checkDb: async () => true,
      checkQueue: async () => true,
      resetState: vi.fn(),
    });
    const res = await prodApp.request("/admin/reset-state", { method: "POST" });
    expect(res.status).toBe(404);
  });

  it("mounts /admin/reset-state in test/dev and invokes resetState", async () => {
    const resetState = vi.fn().mockResolvedValue(undefined);
    const devApp = createSystemRoutes({
      nodeEnv: "test",
      checkDb: async () => true,
      checkQueue: async () => true,
      resetState,
    });
    const res = await devApp.request("/admin/reset-state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seed: "qa" }),
    });
    expect(res.status).toBe(200);
    expect(resetState).toHaveBeenCalledWith("qa");
  });

  it("defaults /admin/reset-state seed mode to dev when body is empty", async () => {
    const resetState = vi.fn().mockResolvedValue(undefined);
    const app = createApp({
      system: {
        nodeEnv: "development",
        checkDb: async () => true,
        checkQueue: async () => true,
        resetState,
      },
    });
    const res = await app.request("/admin/reset-state", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", seed: "dev" });
    expect(resetState).toHaveBeenCalledWith("dev");
  });

  it("maps invalid reset-state JSON to 400 VALIDATION_ERROR via createApp", async () => {
    const app = createApp({
      system: {
        nodeEnv: "test",
        checkDb: async () => true,
        checkQueue: async () => true,
        resetState: vi.fn(),
      },
    });
    const res = await app.request("/admin/reset-state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad-json",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });
});
