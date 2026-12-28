import type { ProviderId } from "./catalog.js";

export type ProviderErrorCode =
  | "missing-key"
  /** The key holds a character no request can carry (`sendableKey`), so
   *  nothing was sent. Never retryable. */
  | "unusable-key"
  | "http"
  | "network"
  /** A certificate or proxy failure (audit S3) — an intercepting corporate
   *  proxy Herta's transport does not trust, a misconfigured proxy, an expired
   *  or mismatched certificate. Split out from "network" because the fix is a
   *  machine setting, not a retry: the generic "connection lost, please
   *  resend" sends the user around a loop that can never succeed. Never
   *  retryable. */
  | "network-tls"
  | "sse"
  /** Wall-clock stall: the server accepted the request but stopped sending
   *  bytes (no response headers within the headers deadline, or no SSE bytes
   *  within the idle deadline). Headers-phase stalls are retryable (nothing
   *  was consumed); mid-stream stalls are not (partial output already
   *  yielded). */
  | "stall"
  | "tool-args"
  /** The model declined the request (Claude's `stop_reason: "refusal"`,
   *  ADR 0088 §18), or GPT's policy check did (`policyRefusalOf`). Never
   *  retryable: the same request is declined again. */
  | "refusal";

export interface ProviderErrorInit {
  code: ProviderErrorCode;
  message: string;
  retryable: boolean;
  status?: number;
  /** The provider's own code for it, as its error body states it. The HTTP
   *  status alone does not say what is wrong: each provider spells a bad key
   *  and a spent balance its own way (`providerFaultOf`). */
  apiCode?: string;
  /** How long the provider asked to be left alone before the next try, when
   *  its answer said so (`retryAfterMsOf`). */
  retryAfterMs?: number;
  cause?: unknown;
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly apiCode?: string;
  readonly retryAfterMs?: number;
  /** Whose API failed. Set by the call that threw (`observedCall`), so no
   *  adapter has to remember it at each `throw`. */
  provider?: ProviderId;

  constructor(init: ProviderErrorInit) {
    super(
      init.message,
      init.cause === undefined ? undefined : { cause: init.cause },
    );
    this.name = "ProviderError";
    this.code = init.code;
    this.retryable = init.retryable;
    if (init.status !== undefined) this.status = init.status;
    if (init.apiCode !== undefined) this.apiCode = init.apiCode;
    if (init.retryAfterMs !== undefined) this.retryAfterMs = init.retryAfterMs;
  }
}

/** Say whose API `err` came from, once. */
export function nameProvider(err: unknown, provider: ProviderId): void {
  if (err instanceof ProviderError) err.provider ??= provider;
}

/** What a failed call means for the person who can do something about it. */
export type ProviderFault =
  | "no-key"
  | "key-rejected"
  /** The key as stored cannot be sent at all. */
  | "key-unusable"
  | "no-balance"
  /** A spend limit or a daily quota: waiting a moment does not help. */
  | "limit-reached"
  | "rate-limited"
  /** The account, or the region it is used from, may not make the call. */
  | "no-access"
  /** The model, or the address it is asked at, is not there: retired,
   *  renamed, or closed to this account. */
  | "model-unavailable"
  | "busy"
  | "server-error";

// The providers' documented codes (read 2026-12-16; a made-up key was tried
// on GPT and Gemini). OpenAI answers a spent balance with a 429, as it does a
// rate limit, and Gemini a bad key with a 400.
const FAULT_OF_CODE: ReadonlyMap<string, ProviderFault> = new Map([
  ["invalid_api_key", "key-rejected"],
  ["API_KEY_INVALID", "key-rejected"],
  ["authentication", "key-rejected"],
  ["authentication_error", "key-rejected"],
  ["credit_balance_exhausted", "no-balance"],
  ["insufficient_quota", "no-balance"],
  ["billing_error", "no-balance"],
  ["payment_required", "no-balance"],
  ["organization_spend_limit_exceeded", "limit-reached"],
  ["project_spend_limit_exceeded", "limit-reached"],
  ["api_key_spend_limit_exceeded", "limit-reached"],
  ["organization_usage_limit_exceeded", "limit-reached"],
  ["enforced_spend_limit_reached", "limit-reached"],
  ["quota_exceeded", "limit-reached"],
  ["permission_denied", "no-access"],
  // OpenAI's, with a 404, or a 403 for a project the model is closed to.
  ["model_not_found", "model-unavailable"],
  ["server_is_overloaded", "busy"],
]);

/** A 400 that says there is no such model, as DeepSeek words it ("Model Not
 *  Exist", "The supported API model names are …"). A 400 that names the model
 *  for any other reason is about the request, which is ours. */
const NO_SUCH_MODEL =
  /\bmodel\b.{0,120}\b(?:not exist|not found|no longer)\b|\bsupported (?:api )?model names\b/i;

/**
 * What is wrong, from the provider's own code first and the HTTP status
 * second. `null` when neither says: a lost connection, or a 400 that is a
 * fault of ours. Reads the error's shape, as `providerFailureOf` does.
 */
export function providerFaultOf(err: unknown): ProviderFault | null {
  if (typeof err !== "object" || err === null) return null;
  const e = err as {
    code?: unknown;
    status?: unknown;
    apiCode?: unknown;
    message?: unknown;
  };
  if (e.code === "missing-key") return "no-key";
  if (e.code === "unusable-key") return "key-unusable";
  const message = typeof e.message === "string" ? e.message : "";
  // Gemini's 403 for a key it blocked is the one it gives a project with no
  // access; only the sentence tells them apart.
  if (e.status === 403 && /api key/i.test(message)) return "key-rejected";
  const stated =
    typeof e.apiCode === "string" ? FAULT_OF_CODE.get(e.apiCode) : undefined;
  if (stated !== undefined) return stated;
  if (typeof e.status !== "number") return null;
  // Claude has sent a spent balance as a plain 400.
  if (e.status === 400 && /credit balance/i.test(message)) return "no-balance";
  if (e.status === 400 && NO_SUCH_MODEL.test(message)) {
    return "model-unavailable";
  }
  switch (e.status) {
    case 401:
      return "key-rejected";
    case 402:
      return "no-balance";
    case 403:
      return "no-access";
    case 404:
    case 410:
      return "model-unavailable";
    case 429:
      return "rate-limited";
    case 503:
    case 529:
      return "busy";
    default:
      return e.status >= 500 ? "server-error" : null;
  }
}

/** Faults a wait does not mend, whatever status they come with. */
const LASTING: ReadonlySet<ProviderFault> = new Set([
  "key-rejected",
  "no-balance",
  "limit-reached",
  "no-access",
  "model-unavailable",
]);

/**
 * Whether a call that was answered with an error may be answered properly a
 * moment later: a rate limit or a server's own error — unless the body's code
 * says what no wait mends (OpenAI answers a spent balance with a 429), or the
 * server says not to repeat it (`x-should-retry: false`).
 */
export function mayPassLater(
  status: number | undefined,
  apiCode?: string,
  headers?: Headers,
): boolean {
  if (status === undefined || (status !== 429 && status < 500)) return false;
  const fault = apiCode === undefined ? undefined : FAULT_OF_CODE.get(apiCode);
  if (fault !== undefined && LASTING.has(fault)) return false;
  return headers?.get("x-should-retry") !== "false";
}

/**
 * The wait an error answer asks for, in ms: `retry-after-ms`, `retry-after`
 * (seconds, or a date), or the `retryDelay` in Google's error details
 * (`"37s"`). Undefined where it asks for none.
 */
export function retryAfterMsOf(
  headers: Headers | undefined,
  details?: unknown,
  now: number = Date.now(),
): number | undefined {
  const asked: number[] = [];
  asked.push(Number.parseFloat(headers?.get("retry-after-ms") ?? ""));
  const after = headers?.get("retry-after")?.trim() ?? "";
  asked.push(
    /^\d+(\.\d+)?$/.test(after)
      ? Number(after) * 1000
      : Date.parse(after) - now,
  );
  for (const d of Array.isArray(details) ? details : []) {
    const delay = (d as { retryDelay?: unknown } | null)?.retryDelay;
    const s = /^(\d+(?:\.\d+)?)s$/.exec(typeof delay === "string" ? delay : "");
    if (s !== null) asked.push(Number(s[1]) * 1000);
  }
  const ms = asked.find((n) => Number.isFinite(n) && n > 0);
  return ms === undefined ? undefined : Math.ceil(ms);
}

/** What a provider error means for a role's standing (ADR 0088 §18, §19):
 *  the model declined, or the provider suspended the account's access. */
export type ProviderFailure = "refusal" | "suspended";

/** A refusal, a suspension, or nothing a stand-down counts. Reads the
 *  error's shape (`ProviderError`'s code and status, through `.cause`), not
 *  its class, so a wrapped error still counts. */
export function providerFailureOf(err: unknown): ProviderFailure | null {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (typeof e === "object" && e !== null && !seen.has(e)) {
    seen.add(e);
    const o = e as {
      code?: unknown;
      status?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (o.code === "refusal") return "refusal";
    if (
      o.status === 403 &&
      typeof o.message === "string" &&
      /suspend/i.test(o.message)
    ) {
      return "suspended";
    }
    e = o.cause;
  }
  return null;
}
