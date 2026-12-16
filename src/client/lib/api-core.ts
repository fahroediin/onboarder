import { z } from "zod";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export async function requestJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
  });

  const text = await res.text();
  let jsonBody: unknown = {};
  if (text.trim().length > 0) {
    try {
      jsonBody = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new ApiClientError(
          res.status,
          "HTTP_ERROR",
          `Permintaan gagal dengan status ${res.status}`,
        );
      }
      throw new ApiClientError(
        res.status,
        "INVALID_RESPONSE",
        "Respons server bukan format JSON yang valid.",
      );
    }
  }

  if (!res.ok) {
    const parsedErr = errorEnvelopeSchema.safeParse(jsonBody);
    if (parsedErr.success) {
      throw new ApiClientError(
        res.status,
        parsedErr.data.error.code,
        parsedErr.data.error.message,
      );
    }
    throw new ApiClientError(
      res.status,
      "HTTP_ERROR",
      `Permintaan gagal dengan status ${res.status}`,
    );
  }

  return schema.parse(jsonBody);
}
