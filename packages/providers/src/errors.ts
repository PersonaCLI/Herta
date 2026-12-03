export type ProviderErrorCode =
  | "missing-key"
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
   *  ADR 0088 §18). Never retryable: the same request is declined again. */
  | "refusal";

export interface ProviderErrorInit {
  code: ProviderErrorCode;
  message: string;
  retryable: boolean;
  status?: number;
  cause?: unknown;
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(init: ProviderErrorInit) {
    super(
      init.message,
      init.cause === undefined ? undefined : { cause: init.cause },
    );
    this.name = "ProviderError";
    this.code = init.code;
    this.retryable = init.retryable;
    if (init.status !== undefined) this.status = init.status;
  }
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
