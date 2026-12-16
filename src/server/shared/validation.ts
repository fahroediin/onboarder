import { z } from "zod";

/**
 * Checks whether a URL string parses cleanly and uses the `http:` or `https:` protocol.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Creates a trimmed Zod string schema accepting only valid `http:` or `https:` URLs.
 */
export function httpUrlSchema(message: string) {
  return z.string().trim().url(message).refine(isHttpUrl, { message });
}
