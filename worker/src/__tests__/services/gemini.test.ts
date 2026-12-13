import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GeminiResponseError } from "../../domain/gemini";
import { GeminiCallError, geminiClient } from "../../services/gemini";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

describe("geminiClient", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it("skips a null part instead of throwing", async () => {
    const fetchImpl = vi.fn(async () => ok({ candidates: [{ content: { parts: [null, { text: "{}" }] } }] }));
    expect(await geminiClient("k", "m", fetchImpl as unknown as typeof fetch)("hi")).toBe("{}");
  });

  it("posts the prompt with the key in a header, and joins the answer's text parts", async () => {
    const fetchImpl = vi.fn(async () => ok({ candidates: [{ content: { parts: [{ text: '{"A":' }, { text: ' "B"}' }] } }] }));
    const generate = geminiClient("secret-key", "gemini-test", fetchImpl as unknown as typeof fetch);
    expect(await generate("hello")).toBe('{"A": "B"}');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
    expect(url).not.toContain("secret-key");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
    expect(JSON.parse(String(init.body))).toEqual({ contents: [{ parts: [{ text: "hello" }] }] });
  });

  it("throws GeminiCallError with the status on a non-2xx answer, logging only the status", async () => {
    const generate = geminiClient("secret-key", "m", (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch);
    const e = await generate("secret-prompt").catch((x) => x);
    expect(e).toBeInstanceOf(GeminiCallError);
    expect(e.status).toBe(429);
    expect(warn).toHaveBeenCalledWith("gemini: HTTP 429");
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain("secret-key");
    expect(logged).not.toContain("secret-prompt");
  });

  it("logs Google's error status and reason codes, but not its message", async () => {
    const body = {
      error: {
        code: 403,
        message: "Billing for project 12345 is disabled; key secret-key",
        status: "PERMISSION_DENIED",
        details: [
          { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "BILLING_DISABLED", domain: "googleapis.com" },
          { "@type": "type.googleapis.com/google.rpc.Help", links: [] },
        ],
      },
    };
    const generate = geminiClient("secret-key", "m", (async () => new Response(JSON.stringify(body), { status: 403 })) as unknown as typeof fetch);
    const e = await generate("p").catch((x) => x);
    expect(e).toBeInstanceOf(GeminiCallError);
    expect(e.status).toBe(403);
    expect(warn).toHaveBeenCalledWith("gemini: HTTP 403 PERMISSION_DENIED BILLING_DISABLED");
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain("secret-key");
    expect(logged).not.toContain("12345");
  });

  it("logs only codes that look like codes, whatever the error body holds", async () => {
    const body = { error: { status: "not a code secret-key", details: [{ reason: "BAD reason" }, { reason: 7 }, null] } };
    const generate = geminiClient("k", "m", (async () => new Response(JSON.stringify(body), { status: 400 })) as unknown as typeof fetch);
    await generate("p").catch(() => {});
    expect(warn).toHaveBeenCalledWith("gemini: HTTP 400");
  });

  it("throws GeminiCallError without a status when fetch itself fails", async () => {
    const generate = geminiClient("k", "m", (async () => { throw new TypeError("network down"); }) as unknown as typeof fetch);
    const e = await generate("p").catch((x) => x);
    expect(e).toBeInstanceOf(GeminiCallError);
    expect(e.status).toBeNull();
  });

  it.each([
    [{ promptFeedback: { blockReason: "SAFETY" } }],
    [{ candidates: [] }],
    [{ candidates: [{ finishReason: "SAFETY" }] }],
  ])("throws GeminiResponseError on a 200 with no usable candidate: %j", async (body) => {
    const generate = geminiClient("k", "m", (async () => ok(body)) as unknown as typeof fetch);
    await expect(generate("p")).rejects.toBeInstanceOf(GeminiResponseError);
  });

  it("throws GeminiResponseError when the 200 body is not JSON", async () => {
    const generate = geminiClient("k", "m", (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch);
    await expect(generate("p")).rejects.toBeInstanceOf(GeminiResponseError);
  });
});
