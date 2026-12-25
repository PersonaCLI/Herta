/**
 * Backend inference error classification + bounded retry (gap 1, 2026-06-20).
 *
 * The backend turn loop's provider call used to turn ANY error into a flat
 * `turn.failed` — a transient SSE drop or a 429 killed the whole `@板砖`
 * invocation. This maps each failure to a NAMED reason with a retry decision
 * and bounds the retry loop deterministically (D4: safety/robustness is harness
 * code, never persona prose).
 *
 * Two independent bounds:
 *   - a window of time from the call's first failure (RETRY_WINDOW_MS). Until
 *     2026-12-25 it was a count, one free retry per reason and three more,
 *     spent in 6 to 30 seconds: a Wi-Fi that dropped for ten seconds ended a
 *     long run as failed. The waits grow and count in full, so it holds
 *     fifteen retries at most;
 *   - a turn iteration cap (MAX_TURN_ITERATIONS) on the outer tool-loop.
 *
 * A call that used them up is an OUTAGE: the provider could not be reached for
 * longer than the retries last. The run stops where it stands and can be
 * continued (ADR 0071 amendment 2026-12-25). A failure nobody expects to pass
 * (a key, a balance, a refusal, a bad request) ends the run as failed, at once.
 *
 * Provider-patterns-first: a 4xx (content-filter / auth / bad request) is
 * classified terminal from its code+status and is NEVER downgraded to a
 * retryable "transient" error — even if the provider's `retryable` flag says
 * otherwise. The other way round the flag counts: a 429 or a 5xx the provider
 * layer marked not retryable (a spent balance, a spend limit, an
 * `x-should-retry: false`) is answered the same however long we wait.
 *
 * Core must not depend on `@herta/providers`, so the thrown `ProviderError` is
 * matched structurally (duck-typed) rather than by `instanceof`.
 */

/** How long one provider call goes on being retried, counted from its first
 *  failure. Two to three minutes with the attempt and the wait in flight:
 *  past a router's restart, a short outage and a per-minute rate limit. */
export const RETRY_WINDOW_MS = 150_000;

/** Outer tool-loop iteration cap per backend turn (a runaway-loop backstop;
 *  set generously so real tasks never hit it). */
export const MAX_TURN_ITERATIONS = 100;

/** Largest single backoff of our own, so exponential growth can't park a
 *  retry for minutes. A wait the provider asks for may be longer. */
export const MAX_BACKOFF_MS = 30_000;

/** The longest wait a provider may ask for and be given. One that asks for
 *  more (a daily quota) is not going to answer this run now. */
export const MAX_ASKED_WAIT_MS = 5 * 60_000;

/** The longest one attempt counts for in the window: a reply that went silent
 *  takes this long to be known. One that streams for minutes and drops counts
 *  no less, or it would be paid for fifteen times. */
const MAX_ATTEMPT_MS = 120_000;

export type BackendErrorReason =
  | "rate-limited"
  | "server-error"
  | "stream-dropped"
  | "network"
  | "stall"
  | "bad-request"
  | "missing-key"
  | "malformed-tool-args"
  /** The model declined the request (ADR 0088 §18): the same request is
   *  declined again, so it is never retried. */
  | "refused"
  | "unknown";

export interface BackendErrorClass {
  readonly reason: BackendErrorReason;
  readonly retryable: boolean;
  /** Base backoff (ms) before the first retry of this reason; 0 when terminal. */
  readonly baseBackoffMs: number;
  /** The wait the provider asked for, when it did. */
  readonly retryAfterMs?: number;
}

/** Structural match for `@herta/providers`'s ProviderError without importing it
 *  (would invert the core→providers dependency). */
interface ProviderErrorLike {
  readonly name: string;
  readonly code: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: unknown;
}

function isProviderErrorLike(err: unknown): err is ProviderErrorLike {
  if (typeof err !== "object" || err === null) return false;
  const e = err as Record<string, unknown>;
  return (
    e.name === "ProviderError" &&
    typeof e.code === "string" &&
    typeof e.retryable === "boolean"
  );
}

const retry = (
  reason: BackendErrorReason,
  baseBackoffMs: number,
  retryAfterMs?: unknown,
): BackendErrorClass => ({
  reason,
  retryable: true,
  baseBackoffMs,
  ...(typeof retryAfterMs === "number" && retryAfterMs > 0
    ? { retryAfterMs }
    : {}),
});

const terminal = (reason: BackendErrorReason): BackendErrorClass => ({
  reason,
  retryable: false,
  baseBackoffMs: 0,
});

/**
 * Map a thrown inference error to a named reason + retry decision. Abort errors
 * must be filtered by the caller BEFORE this (they are control flow, not
 * failures). A non-ProviderError is treated as terminal `unknown` — never
 * blind-retried.
 */
export function classifyBackendInferenceError(err: unknown): BackendErrorClass {
  if (isProviderErrorLike(err)) {
    switch (err.code) {
      case "sse":
        return retry("stream-dropped", 500);
      case "network":
        return retry("network", 800);
      case "stall":
        // Whatever its flag says. The flag is the provider layer's own (H1):
        // false once a reply had begun, because Herta's half-spoken line must
        // not be spoken twice. Here nothing of a reply is used until it is
        // whole — no tool runs, nothing reaches the transcript — so a reply
        // that went silent is retried as one whose connection dropped always
        // was (review 2026-12-24).
        return retry("stall", 800);
      case "missing-key":
        return terminal("missing-key");
      // Defensive fallback only. The OpenAI-compatible stream no longer
      // THROWS on unparseable tool arguments — it marks the call
      // (`ToolCallRequest.malformedArgs`) and the turn loop answers it with a
      // model-visible result, because killing the brief discarded work the
      // model could have recovered from. Kept terminal for any other provider
      // that still raises it: never blind-retry a call we could not read.
      case "tool-args":
        return terminal("malformed-tool-args");
      case "refusal":
        return terminal("refused");
      case "http": {
        const status = err.status;
        if (status === 429) {
          return err.retryable
            ? retry("rate-limited", 2000, err.retryAfterMs)
            : terminal("rate-limited");
        }
        if (status !== undefined && status >= 500) {
          return err.retryable
            ? retry("server-error", 800, err.retryAfterMs)
            : terminal("server-error");
        }
        if (status !== undefined && status >= 400) {
          // 4xx (content-filter / auth / not-found): never retry, regardless of
          // the provider's retryable flag — provider-patterns win.
          return terminal("bad-request");
        }
        // No status: trust the provider's own retryable flag as a last resort.
        return err.retryable
          ? retry("server-error", 800, err.retryAfterMs)
          : terminal("bad-request");
      }
      default:
        return terminal("unknown");
    }
  }
  return terminal("unknown");
}

export type RetryDecision =
  | { readonly kind: "retry"; readonly backoffMs: number }
  | {
      readonly kind: "surface";
      readonly detail: string;
      /** The failure was one that passes, and it outlasted the retries: the
       *  run can be continued. False for one that would only fail again. */
      readonly outage: boolean;
    };

/**
 * Per-provider-call retry budget. Construct a fresh one for each new inference
 * call; it tracks how long the call has been failing. Jitter keeps concurrent
 * sessions off lockstep; inject `random` and `now` for tests.
 *
 * A wait counts as what it was meant to be, however long it took: a laptop
 * that sleeps through one wakes with the rest of its retries, on a network
 * that needs a moment to come back.
 */
export class BackendRetryState {
  private retries = 0;
  /** Time since the call's first failure, as the window counts it. */
  private spentMs = 0;
  private lastWaitMs = 0;
  /** When the attempt in flight began: as planned, until `waited` says. */
  private attemptAt: number | undefined;

  constructor(
    private readonly random: () => number = Math.random,
    private readonly now: () => number = Date.now,
  ) {}

  /** The wait is over and the next attempt begins. */
  waited(): void {
    this.attemptAt = this.now();
  }

  /** Decide whether to retry the failed call or surface it. Advances the budget. */
  decide(cls: BackendErrorClass): RetryDecision {
    if (!cls.retryable) {
      return { kind: "surface", detail: "not retryable", outage: false };
    }

    const at = this.now();
    if (this.attemptAt !== undefined) {
      const attempt = Math.max(0, at - this.attemptAt);
      this.spentMs += this.lastWaitMs + Math.min(attempt, MAX_ATTEMPT_MS);
    }

    const asked = cls.retryAfterMs ?? 0;
    if (asked > MAX_ASKED_WAIT_MS) {
      return {
        kind: "surface",
        detail: `the provider asks for a wait of ${Math.ceil(asked / 60_000)} minutes`,
        outage: true,
      };
    }
    if (this.spentMs >= RETRY_WINDOW_MS) {
      return {
        kind: "surface",
        detail: `gave up after ${this.retries} retries in ${Math.round(this.spentMs / 1000)}s`,
        outage: true,
      };
    }

    this.retries += 1;
    const exp = Math.min(
      cls.baseBackoffMs * 2 ** (this.retries - 1),
      MAX_BACKOFF_MS,
    );
    const own = Math.round(exp * (0.5 + this.random() * 0.5));
    this.lastWaitMs = Math.max(own, asked);
    this.attemptAt = at + this.lastWaitMs;
    return { kind: "retry", backoffMs: this.lastWaitMs };
  }
}
