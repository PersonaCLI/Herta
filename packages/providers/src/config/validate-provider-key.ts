import { ANTHROPIC_API_BASE } from "../anthropic/provider.js";
import { GEMINI_API_BASE } from "../gemini/provider.js";
import { OPENAI_API_BASE } from "../openai/provider.js";
import { providerFetch } from "../transport.js";
import {
  type KeyValidation,
  type ValidateKeyOpts,
  validateDeepSeekKey,
} from "./validate-deepseek-key.js";

/** The providers a key can be checked for (ADR 0088 §20). */
export type KeyedProvider = "deepseek" | "anthropic" | "openai" | "gemini";

/**
 * Check a provider's key before it is stored (ADR 0088 §20), the way
 * `validateDeepSeekKey` checks DeepSeek's: one `GET …/models`, which costs no
 * tokens. The model list is the cheapest call each of the three answers with
 * the key's verdict:
 *
 *  - Claude: `x-api-key` and `anthropic-version`; a bad key is 401.
 *  - GPT: a Bearer token; a bad key is 401.
 *  - Gemini: `x-goog-api-key`; a bad key is 400 (`API_KEY_INVALID`), a key
 *    whose project may not call the API 403. A GET with no body has nothing
 *    else a 400 could be about.
 *
 * The deadline is 15 s, not DeepSeek's 8: OpenAI's list, which takes no page
 * size, came back in about 6 s on 2026-12-02.
 *
 * `"unreachable"` — a network failure, a timeout, or any other status — means
 * the key could not be confirmed either way: the caller saves it, flagged.
 * Main-process / CLI use only: the raw key must not reach the renderer.
 */
export async function validateProviderKey(
  provider: KeyedProvider,
  key: string,
  opts: ValidateKeyOpts = {},
): Promise<KeyValidation> {
  if (provider === "deepseek") return validateDeepSeekKey(key, opts);
  const trimmed = key.trim();
  if (trimmed === "") return "rejected";
  const request = modelsRequest(provider, trimmed, opts.baseUrl);
  const fetchImpl = opts.fetchImpl ?? providerFetch();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  try {
    const res = await fetchImpl(request.url, {
      method: "GET",
      headers: request.headers,
      signal: controller.signal,
    });
    if (res.ok) return "valid";
    if (res.status === 401 || res.status === 403) return "rejected";
    if (provider === "gemini" && res.status === 400) return "rejected";
    return "unreachable";
  } catch {
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

function modelsRequest(
  provider: Exclude<KeyedProvider, "deepseek">,
  key: string,
  baseUrl: string | undefined,
): { url: string; headers: Record<string, string> } {
  switch (provider) {
    case "anthropic":
      return {
        url: `${baseUrl ?? ANTHROPIC_API_BASE}/v1/models?limit=1`,
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      };
    case "openai":
      return {
        url: `${baseUrl ?? OPENAI_API_BASE}/v1/models`,
        headers: { authorization: `Bearer ${key}` },
      };
    case "gemini":
      return {
        url: `${baseUrl ?? GEMINI_API_BASE}/v1beta/models?pageSize=1`,
        headers: { "x-goog-api-key": key },
      };
  }
}
