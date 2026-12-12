import { ProviderError } from "../errors.js";
import { abortError } from "../openai-compat/abort.js";
import { postJsonWithRetry } from "../openai-compat/retry-post.js";
import { providerFetch } from "../transport.js";

/**
 * A Responses call in background mode with a completion window (ADR 0088
 * amendment items 30, 32, 34): OpenAI's cheaper tier for work that can
 * wait — 40% off with the `8h` window, 30% with `2h`, on GPT-6.2 Astra and
 * Sol when it was built (6.3 Astra, its successor, was not checked). The
 * call is created (`background: true`), then polled until it is done; what
 * it ends as is handed back as the finished response object, for the stream
 * reader's own completed / incomplete / failed handling.
 *
 * Seen live (2026-12-03): the create answers at once with `status: "queued"`
 * and `service_tier: "default"`, `store: false` accepted; one poll of the
 * probe failed on a dropped connection. So a poll that fails on the
 * network is waited out and tried again; one that answers 401 or 403 ends
 * the call. A window that passes with the call still open ends it as a
 * stall. When the call's own signal aborts (the host disposed), a cancel is
 * sent, not awaited; a call left running when the app quits goes on on
 * OpenAI's side and is billed (item 34).
 */
export type CompletionWindow = "2h" | "8h";

export interface BackgroundOpts {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly window: CompletionWindow;
  readonly maxRetries: number;
  readonly headersTimeoutMs: number;
  readonly fetchImpl?: typeof fetch;
  /** Between two polls. Default 15 s. */
  readonly pollMs?: number;
  /** Test seam: the clock. */
  readonly now?: () => number;
}

const WINDOW_MS: Record<CompletionWindow, number> = {
  "2h": 2 * 3_600_000,
  "8h": 8 * 3_600_000,
};
/** Past the window, a margin for the poll that saw it end. */
const WINDOW_MARGIN_MS = 10 * 60_000;
/** Polls in a row that may fail on the network before the call ends. */
const MAX_POLL_FAILURES = 20;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object";

/** The request body's background fields. */
export function backgroundFields(window: CompletionWindow): Obj {
  return {
    background: true,
    background_options: { completion_window: window },
    service_tier: "default",
  };
}

/** Create the call and poll it to its end; resolves to the finished
 *  response object. */
export async function runBackgroundResponse(
  opts: BackgroundOpts,
  body: Obj,
  signal: AbortSignal,
): Promise<Obj> {
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetchImpl ?? providerFetch();
  const res = await postJsonWithRetry(
    {
      url: `${opts.baseUrl}/v1/responses`,
      apiKey: opts.apiKey,
      maxRetries: opts.maxRetries,
      headersTimeoutMs: opts.headersTimeoutMs,
      ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
    },
    JSON.stringify({
      ...body,
      ...backgroundFields(opts.window),
      stream: false,
    }),
    signal,
  );
  let r = (await res.json()) as Obj;
  const id = typeof r.id === "string" ? r.id : "";
  if (id === "") {
    throw new ProviderError({
      code: "sse",
      retryable: false,
      message: "the background response came back without an id",
    });
  }
  const deadline = now() + WINDOW_MS[opts.window] + WINDOW_MARGIN_MS;
  const pollMs = opts.pollMs ?? 15_000;
  const onAbort = (): void => {
    void fetchImpl(`${opts.baseUrl}/v1/responses/${id}/cancel`, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.apiKey}` },
    }).catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    let failures = 0;
    while (r.status === "queued" || r.status === "in_progress") {
      if (now() > deadline) {
        throw new ProviderError({
          code: "stall",
          retryable: false,
          message: `the background response was not done within its ${opts.window} window`,
        });
      }
      await sleep(pollMs, signal);
      try {
        const p = await fetchImpl(`${opts.baseUrl}/v1/responses/${id}`, {
          headers: { authorization: `Bearer ${opts.apiKey}` },
          signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        });
        if (p.status === 401 || p.status === 403 || p.status === 404) {
          const text = await p.text().catch(() => "");
          throw new ProviderError({
            code: "http",
            status: p.status,
            retryable: false,
            message: `${p.status} ${text.slice(0, 200)}`,
          });
        }
        if (!p.ok) throw new Error(`poll answered ${p.status}`);
        r = (await p.json()) as Obj;
        failures = 0;
      } catch (err) {
        if (signal.aborted) throw err;
        if (err instanceof ProviderError) throw err;
        failures += 1;
        if (failures > MAX_POLL_FAILURES) {
          throw new ProviderError({
            code: "network",
            retryable: false,
            message: `the background response could not be polled: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }
    return r;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** The finished response as the stream reader's events: its text, then the
 *  event its status names (a cancelled one reads as failed). */
export async function* eventsOfFinishedResponse(
  r: Obj,
): AsyncGenerator<Obj, void, void> {
  const output = Array.isArray(r.output) ? r.output.filter(isObj) : [];
  for (const item of output) {
    if (item.type !== "message") continue;
    const content = Array.isArray(item.content)
      ? item.content.filter(isObj)
      : [];
    for (const part of content) {
      if (part.type === "output_text" && typeof part.text === "string") {
        yield { type: "response.output_text.delta", delta: part.text };
      }
    }
  }
  const type =
    r.status === "completed"
      ? "response.completed"
      : r.status === "incomplete"
        ? "response.incomplete"
        : "response.failed";
  yield { type, response: r };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const t = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = (): void => {
      clearTimeout(t);
      reject(abortError());
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}
