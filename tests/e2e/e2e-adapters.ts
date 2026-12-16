import type { SmtpTransportFactory } from "../../src/server/features/connectors/adapters/sop-email.adapter.ts";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function getRequestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function handleGithubMock(url: string, method: string): Response | null {
  const prefix = "https://mock-github.local";
  if (!url.startsWith(prefix)) return null;
  const route = url.slice(prefix.length);

  if (method === "GET" && route.startsWith("/users/")) {
    return jsonResp({ id: 9001 }, 200);
  }
  if (
    method === "POST" &&
    route.startsWith("/orgs/") &&
    route.endsWith("/invitations")
  ) {
    return jsonResp({ id: 7001 }, 201);
  }
  if (
    method === "DELETE" &&
    route.startsWith("/orgs/") &&
    route.includes("/memberships/")
  ) {
    return new Response(null, { status: 204 });
  }
  return null;
}

function handleGoogleMock(
  url: string,
  method: string,
  nextPermId: () => string,
): Response | null {
  if (url === "https://mock-oauth.local/token" && method === "POST") {
    return jsonResp({ access_token: "mock-google-access-token" }, 200);
  }
  if (
    !url.startsWith("https://mock-drive.local/drive/v3/files/") ||
    !url.includes("/permissions")
  ) {
    return null;
  }
  if (method === "POST") {
    return jsonResp({ id: nextPermId() }, 200);
  }
  if (method === "DELETE") {
    return new Response(null, { status: 204 });
  }
  return null;
}

/**
 * Creates a deterministic in-process `fetch` stub simulating GitHub Org and Google OAuth2/Drive APIs.
 */
export function createMockAdapterFetch(): typeof fetch {
  let permSeq = 0;
  const nextPermId = (): string => {
    permSeq += 1;
    return `perm-${permSeq}`;
  };

  return async (input, init) => {
    const url = getRequestUrl(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const res =
      handleGithubMock(url, method) ??
      handleGoogleMock(url, method, nextPermId);
    if (res) return res;

    throw new Error(`Unhandled mock adapter HTTP call: ${method} ${url}`);
  };
}

/**
 * Creates a mock Nodemailer transport factory that captures messages in memory without network I/O.
 */
export function createMockSmtpTransportFactory(
  sentMessages: Array<{ to: string; subject: string }> = [],
): SmtpTransportFactory {
  return () => ({
    async sendMail(message) {
      sentMessages.push({ to: message.to, subject: message.subject });
      return { messageId: `<mock-${sentMessages.length}@example.com>` };
    },
  });
}
