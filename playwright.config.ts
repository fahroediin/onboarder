import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { chromium, defineConfig } from "@playwright/test";

function clearLoopbackProxy(): void {
  const existingNoProxy =
    process.env["NO_PROXY"] ?? process.env["no_proxy"] ?? "";
  const merged = [existingNoProxy, "127.0.0.1", "localhost"]
    .filter((item) => item.trim().length > 0)
    .join(",");
  process.env["NO_PROXY"] = merged;
  process.env["no_proxy"] = merged;
  delete process.env["http_proxy"];
  delete process.env["https_proxy"];
  delete process.env["HTTP_PROXY"];
  delete process.env["HTTPS_PROXY"];
}

function resolveCachedChromiumExecutable(): string | undefined {
  const defaultPath = chromium.executablePath();
  if (defaultPath && existsSync(defaultPath)) {
    return undefined;
  }
  const cacheRoot =
    process.env["PLAYWRIGHT_BROWSERS_PATH"] ||
    (process.env["LOCALAPPDATA"]
      ? path.join(process.env["LOCALAPPDATA"], "ms-playwright")
      : "");
  if (!cacheRoot || !existsSync(cacheRoot)) {
    return undefined;
  }
  const dirs = readdirSync(cacheRoot)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort()
    .reverse();
  for (const dir of dirs) {
    const candidate = path.join(
      cacheRoot,
      dir,
      "chrome-headless-shell-win64",
      "chrome-headless-shell.exe",
    );
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

clearLoopbackProxy();

const externalBaseUrl = process.env["E2E_BASE_URL"];
const baseURL = externalBaseUrl || "http://127.0.0.1:3100";
const cachedExecutablePath = resolveCachedChromiumExecutable();

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL,
    headless: true,
    trace: "retain-on-failure",
    video: "retain-on-failure",
    ...(cachedExecutablePath
      ? { launchOptions: { executablePath: cachedExecutablePath } }
      : {}),
  },
  ...(externalBaseUrl ? {} : { globalSetup: "./tests/e2e/global-setup.ts" }),
});
