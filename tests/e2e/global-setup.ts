import { startE2eServer } from "./e2e-server.ts";

/**
 * Starts the in-process E2E server when `E2E_BASE_URL` is unset and tears it down without `taskkill`.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  if (process.env["E2E_BASE_URL"]) {
    return async () => undefined;
  }
  const rawPort = process.env["PORT"];
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : Number.NaN;
  const port = Number.isFinite(parsedPort) ? parsedPort : 3100;
  const handle = await startE2eServer(port);
  return async () => {
    await handle.stop();
  };
}
