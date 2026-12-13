/**
 * The one network call: Gemini's generateContent REST endpoint. The key goes
 * in a header so it never lands in a URL or a log; only status codes are
 * logged. Services take a GenerateText, so tests never reach the network.
 */

import { GeminiResponseError } from "../domain/gemini";

export type GenerateText = (prompt: string) => Promise<string>;

/** An alias for the current Flash-Lite; GEMINI_MODEL overrides it. */
export const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";

/** Gemini could not be reached, or answered with an HTTP error. */
export class GeminiCallError extends Error {
  readonly status: number | null;

  constructor(status: number | null) {
    super(status === null ? "Gemini could not be reached" : `Gemini answered HTTP ${status}`);
    this.status = status;
  }
}

interface GenerateContentBody {
  candidates?: { content?: { parts?: ({ text?: unknown } | null)[] } }[];
}

/** A code such as PERMISSION_DENIED or BILLING_DISABLED: safe to log. */
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * The status and ErrorInfo reasons from a Google error body, which say why a
 * call was refused. Only values shaped like codes are kept: the free-text
 * message can name the project, and anything else is not trusted into a log.
 */
function errorCodes(body: unknown): string[] {
  const error = (body as { error?: { status?: unknown; details?: unknown } } | null)?.error;
  const reasons = Array.isArray(error?.details)
    ? error.details.map((d) => (d as { reason?: unknown } | null)?.reason)
    : [];
  return [error?.status, ...reasons].filter((c): c is string => typeof c === "string" && CODE.test(c));
}

export function geminiClient(apiKey: string, model: string, fetchImpl?: typeof fetch): GenerateText {
  return async (prompt) => {
    let res: Response;
    try {
      res = await (fetchImpl ?? fetch)(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        },
      );
    } catch {
      console.warn("gemini: request failed");
      throw new GeminiCallError(null);
    }
    if (!res.ok) {
      const codes = errorCodes(await res.json().catch(() => null));
      console.warn(["gemini: HTTP " + res.status, ...codes].join(" "));
      throw new GeminiCallError(res.status);
    }
    const body = await res.json().catch(() => null) as GenerateContentBody | null;
    const parts = body?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) throw new GeminiResponseError("no candidate");
    return parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
  };
}
