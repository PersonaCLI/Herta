import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors.js";
import { checkModel, failureOf } from "./check-model.js";

const SSE = { "content-type": "text/event-stream" };
const JSON_TYPE = { "content-type": "application/json" };

const chatOk = [
  `data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: { content: "ok" } }] })}`,
  `data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}`,
  "data: [DONE]",
  "",
].join("\n\n");

const completionOk = [
  `data: ${JSON.stringify({ choices: [{ text: " 4", index: 0, finish_reason: "stop" }] })}`,
  "data: [DONE]",
  "",
].join("\n\n");

type Call = { url: string; body: Record<string, unknown> };

/** A fetch that answers each path with the given response, and records
 *  what was sent. */
function fakeFetch(
  answer: (url: string) => Response,
  calls: Call[] = [],
): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    calls.push({
      url: u,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    return answer(u);
  }) as typeof fetch;
}

describe("checkModel (ADR 0088 amendment 2026-12-04)", () => {
  it("a DeepSeek name: one short chat call with a tool and no thinking, then a one-line completion", async () => {
    const calls: Call[] = [];
    const result = await checkModel({
      model: "deepseek-v5-pro",
      key: "sk-test",
      fetchImpl: fakeFetch(
        (u) =>
          new Response(
            u.endsWith("/beta/completions") ? completionOk : chatOk,
            {
              status: 200,
              headers: SSE,
            },
          ),
        calls,
      ),
    });
    expect(result).toEqual({ ok: true, completion: true });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/chat/completions",
      "/beta/completions",
    ]);
    const chat = calls[0]?.body ?? {};
    expect(chat.model).toBe("deepseek-v5-pro");
    expect(chat.thinking).toEqual({ type: "disabled" });
    expect(chat.max_tokens).toBe(16);
    expect(JSON.stringify(chat.tools)).toContain("noop");
    expect(calls[1]?.body.max_tokens).toBe(4);
  });

  it("a DeepSeek name its completion mode turns away still answers in chat", async () => {
    const result = await checkModel({
      model: "deepseek-v5-pro",
      key: "sk-test",
      fetchImpl: fakeFetch((u) =>
        u.endsWith("/beta/completions")
          ? new Response(
              '{"error":{"message":"the supported API model names are deepseek-flash or deepseek-v4-pro"}}',
              { status: 400, headers: JSON_TYPE },
            )
          : new Response(chatOk, { status: 200, headers: SSE }),
      ),
    });
    expect(result).toEqual({ ok: true, completion: false });
  });

  it("a name the provider does not serve, a turned-away key, a 400 about the model", async () => {
    const answer = (status: number, message: string) =>
      fakeFetch(
        () =>
          new Response(JSON.stringify({ error: { message } }), {
            status,
            headers: JSON_TYPE,
          }),
      );
    expect(
      await checkModel({
        model: "gpt-6.3-sol",
        key: "sk",
        fetchImpl: answer(404, "The model `gpt-6.3-sol` does not exist"),
      }),
    ).toEqual({ ok: false, reason: "unknown_model", status: 404 });
    expect(
      await checkModel({
        model: "gemini-5-neon",
        key: "k",
        fetchImpl: answer(401, "bad key"),
      }),
    ).toEqual({ ok: false, reason: "key_rejected", status: 401 });
    expect(
      await checkModel({
        model: "deepseek-v9",
        key: "sk",
        fetchImpl: answer(400, "Model Not Exist"),
      }),
    ).toEqual({ ok: false, reason: "unknown_model", status: 400 });
    expect(
      await checkModel({
        model: "gpt-6.3-sol",
        key: "sk",
        fetchImpl: answer(500, "server"),
      }),
    ).toEqual({ ok: false, reason: "failed", status: 500 });
  });

  it("no key is no call", async () => {
    const calls: Call[] = [];
    expect(
      await checkModel({
        model: "claude-opus-6",
        key: "  ",
        fetchImpl: fakeFetch(() => new Response(""), calls),
      }),
    ).toEqual({ ok: false, reason: "no_key" });
    expect(calls).toHaveLength(0);
  });

  it("a key no request can carry is a turned-away key, not a dead connection (2026-12-28)", async () => {
    const calls: Call[] = [];
    expect(
      await checkModel({
        model: "gpt-6.2-sol",
        key: "ｓｋ-wide",
        fetchImpl: fakeFetch(() => new Response(""), calls),
      }),
    ).toMatchObject({ ok: false, reason: "key_rejected" });
    expect(calls).toHaveLength(0);
  });

  it("reads a refusal, a suspension and a dropped connection for what they are", () => {
    expect(
      failureOf(
        new ProviderError({ code: "refusal", message: "no", retryable: false }),
      ),
    ).toEqual({ ok: false, reason: "refused" });
    expect(
      failureOf(
        new ProviderError({
          code: "http",
          status: 403,
          message: "This organization has been suspended",
          retryable: false,
        }),
      ),
    ).toEqual({ ok: false, reason: "suspended", status: 403 });
    expect(
      failureOf(
        new ProviderError({
          code: "network",
          message: "socket hang up",
          retryable: true,
        }),
      ),
    ).toEqual({ ok: false, reason: "unreachable" });
  });
});
