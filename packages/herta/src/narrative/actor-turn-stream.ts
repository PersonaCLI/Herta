// Completion-stream side of the actor turn: the stop sequences and the
// stream text helpers (stray-tag stripping, the first-stop cut), the
// abort-flush / abandon helpers for paced controllers, the stream consumer
// (`consumePhaseTwoStream`), the phase-2 generation funnel (`runPhaseTwo`)
// and the empty-body retry ladders that re-drive it. Extracted from
// actor-turn.ts on 2026-09-03 (owner's request: the file had grown to 3,200
// lines); bodies and comments are verbatim. The Slice 10 single-phase
// consumer (`consumeBranchStream` + its surface detector) went with its path
// the same day.

import type { CompletionProviderAdapter, TerminalRecord } from "@herta/core";
import { type ActorPrompt, serializeActorPrompt } from "./actor-prompt.js";
import type {
  ActorTurnDeps,
  PhaseTwoSink,
  Surface,
  ThoughtSpeculation,
} from "./actor-turn-deps.js";
import { resolveHints } from "./actor-turn-prompts.js";
import {
  isPlaceholderOnly,
  type RetryCause,
  retryCause,
  stripHintScaffolding,
} from "./block-shape.js";
import type { SlowStreamController } from "./streaming-sink.js";
import { safeEmitBoundary } from "./streaming-sink.js";
import {
  buildSupervisorVetoHint,
  FINAL_RETRY_BODY_SEED,
  STOP_SPEECH_CLOSE,
  STOP_THOUGHT_CLOSE,
} from "./thought-hint.js";

/**
 * Tag the model uses when hallucinating the user's next message —
 * if the close tag for Herta's own surface (`（/我 说）` / `（/我 想）`)
 * gets skipped, the model often rolls straight into emitting
 * `（开拓者 说）` followed by a fabricated user turn. Stopping on
 * the opening of this tag keeps the runaway content out of the
 * record and out of the prompt for the next turn.
 *
 * Defensive: Herta never writes this string in regular speech
 * (full-width parens + space + open tag is a corpus envelope, not
 * natural prose), so adding it as a stop sequence has zero false-
 * positive risk on valid runs.
 */
export const STOP_OPENER_USER = "（开拓者 说）";

/**
 * The user turn's CLOSE tag, the other half of the runaway (soak
 * 2026-09-18, the 被顶嘴版 scene): the model fabricated the user's reply
 * WITHOUT its open tag — so `STOP_OPENER_USER` never fired — then wrote
 * `（/开拓者 说）` and rolled into a second, thought-shaped analysis, all
 * inside one speech block that the supervisor passed. Herta never writes
 * this string either, so stopping on it cuts at least the half that
 * follows the fabricated turn; the fabricated line itself is the
 * supervisor's to catch.
 */
export const STOP_CLOSER_USER = "（/开拓者 说）";

/**
 * Page breaks in the prompt's OWN grammar (voice register lab 2026-09-23,
 * ADR 0070). The static prefix is one book of pages — `### 废案_NN：…`,
 * `### 记录：…`, `### 此刻`, EnvSet's `---` + `### 关于…` sections — and a
 * block that has run out of things to say sometimes turns the page instead
 * of closing its tag: 「### 关于这台终端」「### 关于#0988」「### 关于我的
 * 房间…」, thousands of characters of invented autobiography, in thoughts
 * AND speeches (5 blocks of ~900 across 9 runs, older than the seeds and
 * hints of that day). A bare `---` rule turned up only inside such pages.
 * No block of hers contains either — no seed 说 / 想 block does — so a line
 * that opens a page ends the block, exactly like a close tag.
 *
 * Line-anchored on purpose: `#### `, a mid-line `### `, a diff's
 * `--- a/x` and a `- item` list line are left alone. Matched as if the body
 * began a line (`firstStopIndexAtLineStart`), because a page heading can be
 * the block's very FIRST line — the `\n` before it is the prompt's, not the
 * model's (1 of the 5).
 */
export const STOP_PAGE_HEADING = "\n### ";
export const STOP_PAGE_RULE = "\n---\n";

/**
 * Stop sequences passed to the LLM provider. The two surface close
 * tags terminate Herta's own surface as expected; `（开拓者 说）` and
 * `（/开拓者 说）` catch the runaway cases where the model skips its own
 * close tag and emits the user's next-turn envelope, with or without
 * its open tag; the two page breaks catch the runaway into a new page.
 * DeepSeek accepts at most 16 (a 17th is a 400, probed 2026-09-23).
 *
 * History note: an earlier revision also watched mid-stream for
 * inline `read_file("…")` / `list_files("…")` calls and aborted the
 * stream client-side via a linked `AbortController`. Inline tools
 * were removed entirely in the 2026-05-23 sweep because the model
 * occasionally hallucinated calls against non-existent paths during
 * casual conversation. File reads / directory listings are now
 * delegated to the backend via `@板砖`.
 */
const STOP_SEQS = [
  STOP_SPEECH_CLOSE,
  STOP_THOUGHT_CLOSE,
  STOP_OPENER_USER,
  STOP_CLOSER_USER,
  STOP_PAGE_HEADING,
  STOP_PAGE_RULE,
] as const;

/** Stray duplicate open tags the model sometimes re-emits mid-body. The
 *  commit path removes them (`stripStrayOpenTags`); slice 4 removes them
 *  from the LIVE stream too, so what types on screen equals what commits. */
const STRAY_OPEN_TAGS = ["（我 说）", "（我 想）"] as const;

/** Emit-boundary hold set for the live stream (slice 4): stop sequences PLUS
 *  the stray open tags, so a tag split across provider chunks is held until
 *  resolved and `stripStrayFromChunk` only ever sees complete tags. Used for
 *  the emit boundary ONLY — end-of-stream cleaning keeps STOP_SEQS (a
 *  dangling partial `（我` at stream end is committed verbatim, and streams
 *  verbatim via the final tail flush: still equal). */
const LIVE_EMIT_HOLD_SEQS = [...STOP_SEQS, ...STRAY_OPEN_TAGS] as const;

/** Chunk-local half of `stripStrayOpenTags` for the live stream: drops
 *  complete stray tags, no trim (the stream's own leading-skip/trailing-hold
 *  owns whitespace). Chunk-local equals whole-string because
 *  `LIVE_EMIT_HOLD_SEQS` guarantees a tag never spans emitted chunks. */
function stripStrayFromChunk(chunk: string, surface: Surface): string {
  if (surface === "thought") return chunk.replaceAll("（我 想）", "");
  return chunk.replaceAll("（我 说）", "").replaceAll("（我 想）", "");
}

/**
 * Temperature ladder for the empty-speech retry path. The first
 * (non-retry) attempt uses the provider/model's baked-in default
 * (DeepSeek's chat default is 1.3 per their public parameter-settings
 * guide). When that attempt returns an empty body, successive retries
 * bump the temperature to break the model out of the deterministic
 * empty-output trap: it's emitting `（/我 说）` at position 0 because
 * the preceding thought + meta-think context led it to assign very
 * high probability mass to the close tag. Sampling at a higher
 * temperature spreads that mass and gives the model a chance to write
 * actual content first.
 *
 * Anchor: the provider's default temperature is 1.0 (DeepSeek
 * completion default). Gentle +0.1 bumps per retry keep the sampler
 * within a narrow band around that anchor. Bigger jumps (revision
 * history had 1.5 / 1.7 / 1.8) caused the retry's content to drift
 * in tone away from the rest of the turn — a high-temperature reply
 * mid-turn reads as a different speaker than the surrounding speech.
 * The +0.1 ladder gives the sampler just enough room to escape the
 * close-tag local minimum without also blowing the voice apart.
 *   1.0   ← attempt 1 (provider default, no override)
 *   1.1   ← retry 1
 *   1.2   ← retry 2
 *   1.3   ← retry 3
 *
 * Length matters: max number of retries is `EMPTY_SPEECH_RETRY_TEMPERATURES.length`.
 * After that many failures the actor terminates the turn quietly
 * (returning the partial record), same as the pre-2026-05-23 behavior
 * but reached only after exhausting the ladder.
 */
const EMPTY_SPEECH_RETRY_TEMPERATURES = [1.1, 1.2, 1.3] as const;

/**
 * Output-token cap on the PRIMARY actor completions (slice 3). A runaway
 * generation (no close tag, stop sequences never matched) used to stream
 * until the provider's own limit, locking the turn for its whole duration.
 * Sized far above the longest legitimate （我 想）/（我 说） block (a few
 * hundred CJK chars ≈ a few hundred tokens) so real speech is never
 * clipped. Deliberate asymmetry: the SUPERVISOR stays UNCAPPED — it runs in
 * thinking mode, where a token cap truncates reasoning and garbles the
 * verdict; its hang protection is SUPERVISOR_DEADLINE_MS instead (standing
 * user constraint — do not add a cap there).
 */
const PRIMARY_COMPLETION_MAX_TOKENS = 2048;

/**
 * How many times a speech cut at that cap is continued (owner 2026-11-11:
 * "Continue it").
 *
 * The cap is there for a runaway, and it also cut what was not one: a long
 * answer asked for by name. The finish reason was not read, so a speech
 * that stopped at token 2 048 in the middle of a sentence was committed as
 * a whole one, and nothing on screen said otherwise (review 2026-11-10).
 * The substrate has the remedy in it: the block so far goes onto the end
 * of the prompt and the next completion writes on from its last character.
 * It is still one block, in her words, with no mark of the seam.
 *
 * Twice, so a speech may run to three caps' worth. A runaway now runs three
 * times as long before it is stopped, which is the price; past that a
 * speech is cut where it stands, as before. A thought is not continued:
 * nobody is waiting to read its end, and she speaks next either way. Nor is
 * a beat, whose cap is short on purpose.
 *
 * An answer during a run is (owner 2026-11-12: "Answers during a run"). It
 * is a reply to the user like any other, and one cut at its own cap (600)
 * was committed as whole in the same way. The same number of times, at its
 * own cap, in `streamInRunSpeech`.
 */
export const MAX_SPEECH_CONTINUATIONS = 2;

/**
 * Index of the FIRST complete stop marker in `buffered`, or `buffered.length`
 * when none is present. Fence-fuzz finding (2026-07-09): a provider that
 * fails to honor its stop sequences can stream text PAST a complete
 * `（/我 说）` / `（/我 想）` / `（开拓者 说）` — the commit path always
 * truncated at a marker, but the LIVE path streamed the marker plus the
 * runaway tail to the screen (streamed != committed, envelope text visible).
 * Both paths now cut at this index: it is exactly where a stop-honoring
 * provider would have ended the stream, so on well-behaved providers this is
 * a no-op.
 */
export function firstStopIndex(
  buffered: string,
  stops: readonly string[],
): number {
  let min = buffered.length;
  for (const stop of stops) {
    const i = buffered.indexOf(stop);
    if (i >= 0 && i < min) min = i;
  }
  return min;
}

/**
 * `firstStopIndex` with the body read as the start of a line — which it is:
 * every actor prompt ends in a complete open tag plus `\n`. Only a stop that
 * begins with `\n` (the page breaks) can tell the difference; for every
 * other stop this is `firstStopIndex` exactly. A body that OPENS with a
 * page heading gets 0 — nothing of it is hers.
 */
export function firstStopIndexAtLineStart(
  buffered: string,
  stops: readonly string[],
): number {
  return Math.max(0, firstStopIndex(`\n${buffered}`, stops) - 1);
}

/** `safeEmitBoundary` read the same way, so a body that has so far written
 *  only `#`, `##` or `###` is held from its first character until the next
 *  delta says whether a page is opening. Its end-of-stream use is the
 *  dangling-prefix strip (`buffered.slice(0, …)`). */
export function safeEmitBoundaryAtLineStart(
  buffered: string,
  stops: readonly string[],
): number {
  return Math.max(0, safeEmitBoundary(`\n${buffered}`, stops) - 1);
}

/**
 * How much of a growing body may be shown (`end`): up to a tail that could
 * still become one of `holds`, and never past a complete stop. `closed` says
 * a complete stop is there. Every one of `stops` is in `holds`.
 *
 * `from` is the `end` this gave before the body grew, 0 at first. Nothing
 * that matters can begin before it: a stop that had begun there was either
 * complete, and `end` was at most its start, or unfinished, and it was the
 * held tail. So a delta reads only what came since, not the whole reply
 * again (ADR 0068 §27). A body that was CUT starts over from 0.
 */
export function liveEmitEnd(
  buffered: string,
  holds: readonly string[],
  stops: readonly string[],
  from: number,
): { readonly end: number; readonly closed: boolean } {
  // The body begins a line; what follows `from` carries its own breaks.
  const rest = from === 0 ? `\n${buffered}` : buffered.slice(from);
  const stop = firstStopIndex(rest, stops);
  const end = Math.min(safeEmitBoundary(rest, holds), stop);
  return {
    end: from === 0 ? Math.max(0, end - 1) : from + end,
    closed: stop < rest.length,
  };
}

/** Strip stray duplicate open tags the model sometimes re-emits mid-body
 *  (e.g. `[s1] （我 说） [s2]`) so the literal tag never leaks into the
 *  committed block or future prompts. Surface-aware: thought text strips only
 *  `（我 想）`; speech strips both (defensive cross-surface wander). Applied to
 *  the first pass AND every retry reassignment — the veto retry used to skip
 *  it, so a retry re-emitting the tag streamed it to the user verbatim. */
export function stripStrayOpenTags(text: string, surface: Surface): string {
  if (surface === "thought") {
    return text.replaceAll("（我 想）", "").trim();
  }
  return text.replaceAll("（我 说）", "").replaceAll("（我 想）", "").trim();
}

/**
 * Route a turn interrupt into a POST-VERDICT paced drain (slice 3). The
 * reveal runs on the sink's own setTimeout ticks, so the loop-boundary
 * `signal.aborted` check can never stop it — a stop click during a long
 * paced drain used to lock the app until the drain finished (minutes for a
 * long body). Arm this immediately before `await controller.fastForward()`
 * and disarm right after: on abort, `flushRemainder` lands the remaining
 * tail in ONE delta (fast-forward, never truncate — the flushed text equals
 * the text the turn commits) and resolves the drain's `done`, unblocking
 * the await. Scoped to post-verdict drains ONLY: an abort before the text is
 * released keeps it as far as it was shown (`recordAsStopped`), so an
 * unapproved candidate never flashes fully on screen.
 */
export function armAbortFlush(
  signal: AbortSignal,
  controller: SlowStreamController | undefined,
): () => void {
  if (controller?.flushRemainder === undefined) return () => {};
  const onAbort = (): void => controller.flushRemainder?.();
  if (signal.aborted) {
    onAbort();
    return () => {};
  }
  signal.addEventListener("abort", onAbort, { once: true });
  return () => signal.removeEventListener("abort", onAbort);
}

/** Best-effort terminal call for a live/slow controller that is being
 *  abandoned on a THROW path (a provider error, an interrupt with nothing of
 *  the line to keep): the sink contract
 *  requires exactly one terminal method or its output stream stays parked in
 *  the verdict hold. The contractual done-rejection is swallowed (it is the
 *  expected outcome of cancelling); sink teardown errors are best-effort. */
export async function abandonController(
  controller:
    | { done: Promise<void>; cancelAndBackspace(): Promise<void> }
    | undefined,
): Promise<void> {
  if (controller === undefined) return;
  controller.done.catch(() => undefined);
  try {
    await controller.cancelAndBackspace();
  } catch {
    // Sink teardown is best-effort on an already-failing path.
  }
}

/**
 * Empty-speech recovery ladder. Drives up to
 * `EMPTY_SPEECH_RETRY_TEMPERATURES.length` retry attempts of phase-2
 * speech with `isSpeechRetry: true` (PHASE_TWO_SPEECH_RETRY_HINT) and
 * a rising temperature ladder. Exits as soon as the model produces
 * non-empty content, OR returns the final still-empty result after
 * exhausting the ladder.
 *
 * All attempts pass `deferStreaming: true` — the caller (actor's
 * supervisor block or veto-retry path) is responsible for rendering
 * the eventual non-empty text via `slowStreamSpeech` + fastForward
 * (on supervisor OK) or for committing it without rendering on
 * supervisor-veto. The caller also handles the "still empty after
 * the ladder" fallback (typically: terminate the turn gracefully).
 *
 * Used in two places:
 *   1. After the initial phase-2 speech if it came back empty
 *      (post-meta-think failure mode).
 *   2. After the supervisor-veto-retry if THAT came back empty
 *      (the veto-retry's vetoHint failed to elicit content;
 *      bumping temperature is the documented recovery per
 *      DeepSeek's parameter-settings guide).
 *
 * Always returns `{ surface: "speech", text }` — the caller relies
 * on the surface for downstream branching.
 */
export async function recoverEmptySpeech(opts: {
  deps: ActorTurnDeps;
  record: TerminalRecord;
  priorTurnLength: number;
  signal: AbortSignal;
  recap?: string;
  recapBoundaryIndex?: number;
  /** What the attempt that sent us here did wrong. Recomputed after every
   *  ladder attempt, so the correction always matches the LAST failure
   *  rather than the first one. */
  cause?: RetryCause;
}): Promise<{ surface: Surface; text: string }> {
  let cause: RetryCause = opts.cause ?? "empty";
  // On a chat model (ADR 0088 §15): asked once more with the retry hint,
  // then the `……` seed — no temperature to climb, and a chat model is not
  // continued from a seed.
  if (opts.deps.chat !== undefined) {
    const once = await runPhaseTwo({
      deps: opts.deps,
      record: opts.record,
      priorTurnLength: opts.priorTurnLength,
      surface: "speech",
      signal: opts.signal,
      isSpeechRetry: true,
      ...(opts.recap !== undefined ? { recap: opts.recap } : {}),
      recapBoundaryIndex: opts.recapBoundaryIndex ?? 0,
      retryAttemptIndex: 0,
      retryCause: cause,
      deferStreaming: true,
    });
    return retryCause(once.text) === undefined
      ? once
      : { surface: "speech", text: FINAL_RETRY_BODY_SEED };
  }
  let result: { surface: Surface; text: string } = {
    surface: "speech",
    text: "",
  };
  for (
    let attempt = 0;
    attempt < EMPTY_SPEECH_RETRY_TEMPERATURES.length;
    attempt += 1
  ) {
    const temperature = EMPTY_SPEECH_RETRY_TEMPERATURES[attempt];
    const phaseTwoOpts: Parameters<typeof runPhaseTwo>[0] = {
      deps: opts.deps,
      record: opts.record,
      priorTurnLength: opts.priorTurnLength,
      surface: "speech",
      signal: opts.signal,
      isSpeechRetry: true,
      ...(opts.recap !== undefined ? { recap: opts.recap } : {}),
      recapBoundaryIndex: opts.recapBoundaryIndex ?? 0,
      // Per-attempt hint variant from PHASE_TWO_SPEECH_RETRY_HINTS:
      //   idx 0 → base ("you closed empty, write a sentence")
      //   idx 1 → specific-point anchor
      //   idx 2 → mechanical first-character forcing
      retryAttemptIndex: attempt,
      retryCause: cause,
      // Defer sink streaming — caller drives rendering once the
      // recovery returns (typically via the supervisor block's
      // slowStreamSpeech path).
      deferStreaming: true,
    };
    if (temperature !== undefined) {
      phaseTwoOpts.temperature = temperature;
    }
    result = await runPhaseTwo(phaseTwoOpts);
    // Keep climbing the ladder on a slot-only completion too — accepting the
    // first `{需要说的话}` would spend the retries and still commit garbage.
    const next = retryCause(result.text);
    if (next === undefined) break;
    cause = next;
  }
  return result;
}

/**
 * Empty-thought recovery ladder. Mirrors `recoverEmptySpeech` for the
 * thought surface — up to `EMPTY_SPEECH_RETRY_TEMPERATURES.length`
 * (the same ladder is reused; the temperature trajectory works equally
 * well for both surfaces) attempts of phase-2 thought with
 * `isThoughtRetry: true` and a rising temperature.
 *
 * Each attempt uses a different `PHASE_TWO_THOUGHT_RETRY_HINTS`
 * variant (base / specific-anchor / mechanical-force) — varying the
 * hint angle gives the model a different framing to break out of the
 * deterministic-empty-output rut, complementing the temperature bump.
 *
 * Exits as soon as the model produces non-empty content, OR returns
 * the final empty result after exhausting the ladder. The caller
 * (actor's main loop's empty-thought branch) handles the still-empty
 * case by incrementing `consecutiveEmptyThoughtIters` and forcing
 * speech on the next iteration.
 *
 * Always returns `{ surface: "thought", text }`.
 */
export async function recoverEmptyThought(opts: {
  deps: ActorTurnDeps;
  record: TerminalRecord;
  priorTurnLength: number;
  signal: AbortSignal;
  recap?: string;
  recapBoundaryIndex?: number;
  /** What the attempt that sent us here did wrong; recomputed after every
   *  attempt, exactly as on the speech ladder. */
  cause?: RetryCause;
}): Promise<{ surface: Surface; text: string }> {
  let cause: RetryCause = opts.cause ?? "empty";
  // On a chat model an empty thought is not asked for again (ADR 0088 §15):
  // the reply's speech, if it had one, is still waiting for the speech call.
  if (opts.deps.chat !== undefined) return { surface: "thought", text: "" };
  let result: { surface: Surface; text: string } = {
    surface: "thought",
    text: "",
  };
  for (
    let attempt = 0;
    attempt < EMPTY_SPEECH_RETRY_TEMPERATURES.length;
    attempt += 1
  ) {
    const temperature = EMPTY_SPEECH_RETRY_TEMPERATURES[attempt];
    const phaseTwoOpts: Parameters<typeof runPhaseTwo>[0] = {
      deps: opts.deps,
      record: opts.record,
      priorTurnLength: opts.priorTurnLength,
      surface: "thought",
      signal: opts.signal,
      isThoughtRetry: true,
      retryAttemptIndex: attempt,
      retryCause: cause,
      ...(opts.recap !== undefined ? { recap: opts.recap } : {}),
      recapBoundaryIndex: opts.recapBoundaryIndex ?? 0,
      // Thought streams write the "(思考中…)" indicator via the sink
      // begin/end protocol; no deferral. Subsequent ladder attempts
      // re-emit the indicator on each call — harmless since the
      // sink's endHertaStream clears it before the next begin.
    };
    if (temperature !== undefined) {
      phaseTwoOpts.temperature = temperature;
    }
    result = await runPhaseTwo(phaseTwoOpts);
    // Slot-only counts as unusable here too: a placeholder thought never
    // reaches the user, but it lands in the record and therefore in next
    // turn's prompt, where it reads as something she actually thought.
    const next = retryCause(result.text);
    if (next === undefined) break;
    cause = next;
  }
  return result;
}

/** What a phase-2 prompt is made of. ONE builder for every caller, so the
 *  speculative first thought below and the ordinary call in `runPhaseTwo`
 *  cannot drift apart — adoption compares their output byte for byte. */
function buildPhaseTwoPrompt(o: {
  deps: Pick<
    ActorTurnDeps,
    "staticPrefix" | "attachedMetaThink" | "lang" | "chat"
  >;
  record: TerminalRecord;
  priorTurnLength: number;
  surface: Surface;
  formatHint: string;
  bodySeed?: string;
  vetoedSpeech?: string;
  recap?: string;
  recapBoundaryIndex: number;
}): string {
  const docPrompt: ActorPrompt = {
    staticPrefix: o.deps.staticPrefix,
    record: o.record,
    priorTurnLength: o.priorTurnLength,
    attachedMetaThink: o.deps.attachedMetaThink,
    metaThinkSurface: o.surface,
    formatHint: o.formatHint,
    openTag: o.surface === "thought" ? "（我 想）" : "（我 说）",
    omitSelfCorrections: o.deps.chat?.form === "speech-only",
    ...(o.bodySeed !== undefined ? { openTagSuffix: o.bodySeed } : {}),
    ...(o.vetoedSpeech !== undefined
      ? { replayBlock: `（我 说）\n${o.vetoedSpeech}\n（/我 说）` }
      : {}),
    ...(o.recap !== undefined ? { recap: o.recap } : {}),
    recapBoundaryIndex: o.recapBoundaryIndex,
    lang: o.deps.lang ?? "zh",
  };
  return serializeActorPrompt(docPrompt);
}

/**
 * A first thought started EARLY, on a guess (ADR 0066 amendment 2026-09-21).
 *
 * Every turn used to run router → thought → speech strictly in that order,
 * because the thought's prompt carries the routed mood's preamble. But the
 * mood usually does not change from one turn to the next, and the router's
 * ~0.65 s sat in front of the first thought on every turn. So the driver
 * starts the thought while the router is still thinking, under the
 * attachment the turn would have IF the mood stays — and `runPhaseTwo`
 * adopts it only when the prompt it builds for real is byte-identical to the
 * one this was asked. Same prompt, same model, same sampling: the turn is
 * what it would have been, only sooner. A wrong guess costs one cancelled
 * request against a cached prefix.
 *
 * Nothing of a speculation reaches the screen or the record until it is
 * adopted: a thought only ever sends the sink a begin and an end (its text
 * is never streamed), and both are held here until `adopt` names the sink.
 */
export function startThoughtSpeculation(o: {
  deps: Pick<
    ActorTurnDeps,
    | "provider"
    | "model"
    | "staticPrefix"
    | "attachedMetaThink"
    | "lang"
    | "hints"
  >;
  record: TerminalRecord;
  priorTurnLength: number;
  recap?: string;
  recapBoundaryIndex: number;
  /** The TURN's signal: an interrupt cancels the speculation too. */
  signal: AbortSignal;
}): ThoughtSpeculation {
  const prompt = buildPhaseTwoPrompt({
    deps: o.deps,
    record: o.record,
    priorTurnLength: o.priorTurnLength,
    surface: "thought",
    formatHint: resolveHints(o.deps).phase2Thought,
    ...(o.recap !== undefined ? { recap: o.recap } : {}),
    recapBoundaryIndex: o.recapBoundaryIndex,
  });
  const own = new AbortController();
  const onTurnAbort = (): void => own.abort();
  if (o.signal.aborted) own.abort();
  else o.signal.addEventListener("abort", onTurnAbort, { once: true });

  let settled = false;
  // The indicator, held until adoption.
  let target: PhaseTwoSink | undefined;
  let began = false;
  let ended = false;
  let forwarded = false;
  const held: PhaseTwoSink = {
    beginHertaStream: (surface) => {
      began = true;
      if (target !== undefined) {
        target.beginHertaStream(surface);
        forwarded = true;
      }
    },
    streamHertaToken: () => {
      // A thought's text is never streamed (consumePhaseTwoStream).
    },
    endHertaStream: () => {
      ended = true;
      if (forwarded) target?.endHertaStream();
    },
  };

  const result = consumePhaseTwoStream({
    provider: o.deps.provider,
    model: o.deps.model,
    prompt,
    surface: "thought",
    signal: own.signal,
    sink: held,
  }).finally(() => {
    settled = true;
    o.signal.removeEventListener("abort", onTurnAbort);
  });
  // Never an unhandled rejection: a discarded or never-adopted speculation
  // fails (its own abort) with nobody awaiting it.
  result.catch(() => undefined);

  let taken = false;
  const self: ThoughtSpeculation = {
    prompt,
    take: () => {
      if (taken) return undefined;
      taken = true;
      return self;
    },
    adopt: (sink) => {
      target = sink;
      // Already thinking out loud, not yet done: show it from now on. A
      // thought that finished before adoption has no moment left to show.
      if (began && !ended && sink !== undefined) {
        sink.beginHertaStream("thought");
        forwarded = true;
      }
      return result;
    },
    // A request that already finished has nothing to cancel.
    discard: () => {
      if (!settled) own.abort();
    },
  };
  return self;
}

/**
 * Phase 2 — Slice 13 two-phase generation. Builds a fresh prompt with
 * the attached meta-think section spliced in at the right position
 * (see `serializeActorPrompt` in `actor-prompt.ts`), forces the open
 * tag for the resolved surface, omits the `〔接下来〕` hint, and streams
 * content.
 * Used for both regular iterations and forced-speech (soft-guard)
 * cases.
 *
 * SPEC v0.2 Slice 13 §7.2, §7.3.
 */
export async function runPhaseTwo(opts: {
  deps: ActorTurnDeps;
  record: TerminalRecord;
  priorTurnLength: number;
  surface: Surface;
  signal: AbortSignal;
  /**
   * Long-session recap + boundary, computed once per turn by the main
   * loop and threaded through unchanged. The recap is about OLD dialogue
   * (history before this turn) and is therefore orthogonal to the surface
   * being generated; every retry / recovery / veto path reuses the same
   * value. Defaults to no compaction (`recapBoundaryIndex: 0`).
   */
  recap?: string;
  recapBoundaryIndex?: number;
  /**
   * When true, this is a retry call after the first attempt returned
   * an empty body. Uses `PHASE_TWO_SPEECH_RETRY_HINT` instead of the
   * standard hint, and is only valid for `surface: "speech"`. The
   * caller is expected to retry at most once.
   */
  isSpeechRetry?: boolean;
  /**
   * When true, this is a retry call after the first phase-2 thought
   * attempt returned an empty body (model emitted `（/我 想）` at
   * position 0). Uses `PHASE_TWO_THOUGHT_RETRY_HINT` instead of the
   * standard thought hint, and is only valid for `surface: "thought"`.
   * The caller is expected to retry at most once; if the retry also
   * returns empty, the actor bails to speech for the iteration.
   */
  isThoughtRetry?: boolean;
  /**
   * When set, this call is a supervisor-veto retry. Uses
   * `buildSupervisorVetoHint(supervisorVetoReason)` as the format
   * hint with the reason interpolated. Mutually exclusive with
   * `isSpeechRetry`; if both happen to be set, supervisorVetoReason
   * wins (defensive choice).
   */
  supervisorVetoReason?: string;
  /**
   * When set (and `surface === "thought"`), this call is the rethink
   * stage of the two-stage veto recovery (2026-07-18 rethink-respeak):
   * a FRESH （我 想） that digests the veto reason before the respeak.
   * Uses `buildSupervisorVetoHint(hints.supervisorRethinkTemplate,
   * reason)` — a DOMAIN-NEUTRAL hint that fits receipts vetoes and
   * register vetoes alike (the single-stage veto hint is receipts-
   * flavored and measurably derails non-coding redos; see
   * scripts/respeak-lab.mjs).
   */
  supervisorRethinkReason?: string;
  /**
   * When true (and `surface === "speech"`), this is the respeak stage
   * AFTER a committed rethink thought. Uses the slim static
   * `hints.supervisorRespeak` hint — the veto reason itself lives in
   * the fresh thought already spliced into the record. Mutually
   * exclusive with `supervisorVetoReason` (the reason-bearing hint
   * wins if both are set, defensively).
   */
  isPostRethinkRespeak?: boolean;
  /**
   * When set, the rejected speech body from the prior (vetoed) phase-2
   * speech attempt. The serializer wraps it in `（我 说）...（/我 说）`
   * and splices it after the meta-think section and before the
   * veto-format-hint, so the retry can see what it just said. NEVER
   * persisted — recomputed per retry call.
   *
   * SPEC v0.2 Supervisor design §6.5.
   */
  vetoedSpeech?: string;
  /**
   * When true (and `surface === "speech"`), do not stream the output
   * to `deps.sink` during this call. Used by the actor's main loop to
   * defer rendering until the supervisor verdict is known: on OK, the
   * caller replays the buffered text to the sink; on veto, it is
   * discarded silently and the retry streams normally. NEVER applied
   * when `surface === "thought"` — the thought indicator must still
   * appear during the supervisor wait. Defaults to false.
   *
   * SPEC v0.2 Supervisor design §6.6.
   */
  deferStreaming?: boolean;
  /**
   * Sampling temperature forwarded verbatim to the provider's
   * `streamCompletion` request. `undefined` (the default) uses the
   * provider/model's baked-in default. Currently set by the actor's
   * empty-speech retry ladder which bumps temperature on successive
   * retries (see `EMPTY_SPEECH_RETRY_TEMPERATURES`) to break the model
   * out of a deterministic empty-output trap.
   */
  temperature?: number;
  /**
   * Zero-based attempt index for retry-hint variant selection. Only
   * consulted when `isSpeechRetry === true` OR `isThoughtRetry ===
   * true`. Picks from `PHASE_TWO_SPEECH_RETRY_HINTS[idx]` / the
   * matching thought array — variant 0 is the base "you closed
   * empty" hint, variant 1 anchors on a specific point in the user's
   * message, variant 2 escalates to mechanical first-character
   * forcing. Out-of-range indexes (including `undefined`) fall back
   * to variant 0.
   *
   * Aligned with `EMPTY_SPEECH_RETRY_TEMPERATURES` so the hint
   * variation and temperature bump step together per attempt.
   */
  retryAttemptIndex?: number;
  /**
   * Which speech-retry ladder to draw the hint from — i.e. what the
   * attempt that triggered this retry actually did wrong. Only consulted
   * when `isSpeechRetry === true`; defaults to the empty ladder, which is
   * the historical behaviour and the far more common failure.
   */
  retryCause?: RetryCause;
  /**
   * Live-feed sink for the supervised first-pass speech (SPEC §4). When set,
   * safe-boundary chunks stream to it as they generate (instead of
   * `deferStreaming` buffering silently). Mutually exclusive with
   * `deferStreaming`; only valid for `surface: "speech"`.
   */
  onLiveToken?: (chunk: string) => void;
  /**
   * Told of every chunk of speech as it goes to the sink directly (no
   * controller: the supervisor is off), so that a line whose turn is stopped
   * can be kept as far as it went (`recordAsStopped`).
   */
  onSinkToken?: (chunk: string) => void;
}): Promise<{ surface: Surface; text: string }> {
  const retryIdx = opts.retryAttemptIndex ?? 0;
  const isRetry = opts.isThoughtRetry === true || opts.isSpeechRetry === true;
  // Final-retry body seed: only applies on the LAST attempt of the
  // retry ladder (highest retry index = ladder length - 1). Earlier
  // retries get a fresh chance without the seed so the model can
  // produce naturally-flowing content first. See
  // `FINAL_RETRY_BODY_SEED` JSDoc for the rationale.
  const isFinalRetryAttempt =
    isRetry && retryIdx === EMPTY_SPEECH_RETRY_TEMPERATURES.length - 1;
  const bodySeed = isFinalRetryAttempt ? FINAL_RETRY_BODY_SEED : undefined;

  const hints = resolveHints(opts.deps);
  let formatHint: string;
  if (opts.surface === "thought") {
    if (opts.supervisorRethinkReason !== undefined) {
      formatHint = buildSupervisorVetoHint(
        hints.supervisorRethinkTemplate,
        opts.supervisorRethinkReason,
      );
    } else if (opts.isThoughtRetry === true) {
      // Two ladders here as well — see the speech branch below. A thought
      // that came back as a placeholder did not "close with nothing in it",
      // so the empty ladder's accusation would be wrong in the same way.
      const ladder =
        opts.retryCause === "slot"
          ? hints.thoughtSlotRetry
          : hints.thoughtRetry;
      formatHint = ladder[retryIdx] ?? ladder[0];
    } else {
      formatHint = hints.phase2Thought;
    }
  } else if (opts.supervisorVetoReason !== undefined) {
    formatHint = buildSupervisorVetoHint(
      hints.supervisorVetoTemplate,
      opts.supervisorVetoReason,
    );
  } else if (opts.isPostRethinkRespeak === true) {
    formatHint = hints.supervisorRespeak;
  } else if (opts.isSpeechRetry === true) {
    // Two ladders, picked by WHAT WENT WRONG on the attempt that triggered
    // this retry (2026-08-12). The empty ladder accuses the model of closing
    // early and demands "not blank"; that is the wrong correction for a
    // placeholder, which is not blank at all. `recoverEmptySpeech`
    // recomputes the cause after every attempt, so a run that starts empty
    // and turns into a slot switches ladders mid-flight.
    const ladder =
      opts.retryCause === "slot" ? hints.speechSlotRetry : hints.speechRetry;
    formatHint = ladder[retryIdx] ?? ladder[0];
  } else {
    formatHint = hints.phase2Speech;
  }
  const prompt = buildPhaseTwoPrompt({
    deps: opts.deps,
    record: opts.record,
    priorTurnLength: opts.priorTurnLength,
    surface: opts.surface,
    formatHint,
    ...(bodySeed !== undefined ? { bodySeed } : {}),
    ...(opts.vetoedSpeech !== undefined
      ? { vetoedSpeech: opts.vetoedSpeech }
      : {}),
    ...(opts.recap !== undefined ? { recap: opts.recap } : {}),
    recapBoundaryIndex: opts.recapBoundaryIndex ?? 0,
  });
  opts.deps.onPrompt?.("phase2", prompt);
  opts.deps.onCompletionPrompt?.(prompt);

  // Defer the sink for supervised speech that buffers (no live feed); a live
  // feed routes chunks to onLiveToken instead and the controller owns rendering.
  const liveFeeding =
    opts.onLiveToken !== undefined && opts.surface === "speech";
  const effectiveSink =
    liveFeeding || (opts.deferStreaming === true && opts.surface === "speech")
      ? undefined
      : opts.deps.sink;

  // A thought that was started early, on a guess (ADR 0066 amendment
  // 2026-09-21): it is THIS call's answer if and only if it was asked the
  // byte-identical prompt — then nothing about the turn differs but when the
  // request left. Any difference (the router chose another mood, the record
  // moved) and it is dropped; the ordinary call below runs as if it had
  // never existed. One-shot, first-pass thoughts only: retries and rethinks
  // carry their own hints and temperatures and are never speculated.
  const speculation =
    opts.surface === "thought" && !isRetry && opts.temperature === undefined
      ? opts.deps.thoughtSpeculation?.take()
      : undefined;
  const adopted =
    speculation !== undefined && speculation.prompt === prompt
      ? speculation
      : undefined;
  if (speculation !== undefined && adopted === undefined) speculation.discard();

  let result =
    adopted !== undefined
      ? await adopted.adopt(effectiveSink)
      : await consumePhaseTwoStream({
          provider: opts.deps.provider,
          model: opts.deps.model,
          prompt,
          surface: opts.surface,
          signal: opts.signal,
          ...(effectiveSink !== undefined ? { sink: effectiveSink } : {}),
          ...(liveFeeding ? { onLiveToken: opts.onLiveToken } : {}),
          ...(opts.onSinkToken !== undefined
            ? { onSinkToken: opts.onSinkToken }
            : {}),
          ...(opts.temperature !== undefined
            ? { temperature: opts.temperature }
            : {}),
        });
  // Dump shows the prompt (with the seed already in the open tag if
  // any) + the model's RAW response. The seed is NOT in result.text
  // yet at this point — the consumer only sees the model's text-
  // delta bytes, not the prompt's open-tag-suffix.
  // Raw output goes to the trace BEFORE any repair, so a hint echo stays
  // visible in the dump rather than being silently cleaned up.
  opts.deps.onPrompt?.("phase2-out", `${prompt}${result.text}`);
  // Hint-echo repair (live lab 2026-08-12). runPhaseTwo is the single funnel
  // for every actor generation — first pass, both ladders, rethink, respeak —
  // so repairing here means the usability checks, the ladders and the commit
  // guards downstream all see de-scaffolded text. Ordering is load-bearing in
  // both directions: BEFORE the body seed below (which would otherwise prefix
  // `……` onto a bracket and stop it matching), and before the callers'
  // isUnusableBlock checks (so `〔{需要说的话}〕` unwraps and is then caught
  // as a slot instead of committing).
  const repaired = stripHintScaffolding(result.text);
  if (repaired !== result.text) {
    result = { surface: result.surface, text: repaired };
  }
  // Final-retry body seed: prepend the seed to the committed body
  // so:
  //   - If the model continued after `……`: body is `……{continuation}`.
  //   - If the model closed immediately (model didn't take the cue
  //     in the prompt either): body is just `……` — a non-empty
  //     Herta-voice fallback (dismissive trailing-off / silent
  //     contemplation) instead of the previous silent-failure mode.
  // The seed becomes part of the streamed render too — downstream
  // slow-stream / unified-replay consume `result.text` which now
  // includes the seed at the start.
  if (bodySeed !== undefined) {
    // A slot-only body is DISCARDED rather than prefixed (2026-08-12).
    // `……{需要说的话}` is no longer whole-string slot-shaped, so it would
    // sail past the commit-boundary guard and put the placeholder on screen
    // with an ellipsis in front of it. Dropping it lets the seed stand alone
    // — which is exactly the graceful non-empty fallback this seed exists to
    // provide, and a better end-of-ladder outcome than a dropped turn.
    const body = isPlaceholderOnly(result.text) ? "" : result.text;
    return { surface: result.surface, text: `${bodySeed}${body}` };
  }
  return result;
}

/**
 * Stream phase 2's content. Stop sequences: close tags only (no
 * need for surface-open tags — the surface is forced in the prompt).
 * Uses deferred-begin pattern from Slice 10 hotfix.
 */
async function consumePhaseTwoStream(opts: {
  provider: CompletionProviderAdapter;
  model: string;
  prompt: string;
  surface: Surface;
  signal: AbortSignal;
  sink?: PhaseTwoSink;
  /**
   * Sampling temperature passed verbatim to the provider's
   * `streamCompletion` request. `undefined` (the default) means the
   * provider/model uses its baked-in default (DeepSeek's chat default
   * is 1.3 per their public parameter-settings guide). Used by the
   * empty-speech retry ladder in the actor's main loop, which bumps
   * the temperature on each successive retry to break the model out
   * of a deterministic empty-output trap.
   */
  temperature?: number;
  /**
   * Live-feed sink (SPEC live-feed-supervised-reveal §4). When set, safe-boundary
   * chunks are pushed here (paced by a LiveSlowStreamController) INSTEAD of the
   * immediate `sink.streamHertaToken`. Mutually exclusive with `sink` — the live
   * controller owns begin/render. Leading/trailing-whitespace handling still
   * applies, so the controller never receives the blank line above the speech.
   */
  onLiveToken?: (chunk: string) => void;
  /** Each speech chunk that went to `sink`. See `runPhaseTwo`. */
  onSinkToken?: (chunk: string) => void;
}): Promise<{
  surface: Surface;
  text: string;
}> {
  let buffered = "";
  let emittedTail = 0;
  let beginCalled = false;
  // Tracks whether at least one non-whitespace char has reached the
  // sink. Until true, leading whitespace in the body (the `\n` after
  // the open tag, per the corpus format) is held back so the user
  // doesn't see a blank line above Herta's speech. After it goes
  // true, trailing-whitespace runs are held back too — a run that
  // ends the stream gets dropped; a run followed by more non-ws gets
  // emitted as internal whitespace on the next chunk.
  let bodyStarted = false;

  /**
   * Both speech and thought require non-whitespace to begin. The
   * leading-ws skip in `flushToSink` ensures `streamHertaToken` is
   * never called with a whitespace-only prefix; this guard mirrors
   * the same rule for `beginHertaStream`. Pre-2026-05-23, speech
   * allowed any chunk (including whitespace) to begin, which
   * produced the blank-line-above-speech artifact.
   */
  const shouldBegin = (_s: Surface, chunk: string): boolean => {
    return chunk.trim().length > 0;
  };

  const ensureBegin = (s: Surface, chunk: string): void => {
    if (!beginCalled && shouldBegin(s, chunk) && opts.sink !== undefined) {
      opts.sink.beginHertaStream(s);
      beginCalled = true;
    }
  };

  /**
   * Stream `buffered.slice(emittedTail, safeEnd)` to the sink with
   * leading-ws skip + trailing-ws hold-back.
   */
  const flushToSink = (safeEnd: number): void => {
    if (opts.sink === undefined && opts.onLiveToken === undefined) {
      return; // pure defer/buffer: nothing to emit
    }
    if (safeEnd <= emittedTail) return;
    let start = emittedTail;
    if (!bodyStarted) {
      while (start < safeEnd && /\s/.test(buffered.charAt(start))) {
        start++;
      }
      if (start >= safeEnd) {
        emittedTail = safeEnd;
        return;
      }
      bodyStarted = true;
    }
    let end = safeEnd;
    while (end > start && /\s/.test(buffered.charAt(end - 1))) {
      end--;
    }
    if (end > start) {
      // Slice 4 (streamed == committed): drop complete stray open tags the
      // commit path would remove, so the tag never types on screen only to
      // vanish at the block swap. Also keeps the live-feed `retryAccum`
      // (fed from onLiveToken) consistent with the stripped commit text,
      // so the retract floor indexes exactly what is on screen.
      const chunk = stripStrayFromChunk(
        buffered.slice(start, end),
        opts.surface,
      );
      if (chunk.length === 0) {
        emittedTail = end; // the slice was one whole stray tag — consume it
        return;
      }
      if (opts.onLiveToken !== undefined) {
        // Live path: the LiveSlowStreamController owns begin/render.
        opts.onLiveToken(chunk);
      } else if (opts.surface === "speech") {
        ensureBegin(opts.surface, chunk);
        if (beginCalled && opts.sink !== undefined) {
          opts.sink.streamHertaToken(chunk);
          opts.onSinkToken?.(chunk);
        }
      } else {
        ensureBegin(opts.surface, chunk);
      }
      emittedTail = end;
    }
  };

  // One pass, or more when a speech is cut at the cap: see
  // MAX_SPEECH_CONTINUATIONS.
  for (let pass = 0; ; pass += 1) {
    let cutAtCap = false;
    let safeEnd = 0;
    for await (const ev of opts.provider.streamCompletion(
      {
        model: opts.model,
        // On a later pass the block so far is the end of the prompt.
        prompt: `${opts.prompt}${buffered}`,
        stop: [...STOP_SEQS],
        // Capped (slice 3); the supervisor call is deadline-only by design
        // — see PRIMARY_COMPLETION_MAX_TOKENS.
        maxTokens: PRIMARY_COMPLETION_MAX_TOKENS,
        ...(opts.temperature !== undefined
          ? { temperature: opts.temperature }
          : {}),
      },
      opts.signal,
    )) {
      if (ev.type === "text-delta") {
        buffered += ev.text;
        // LIVE_EMIT_HOLD_SEQS also holds partial STRAY tags (slice 4).
        // A COMPLETE stop marker a misbehaving provider streamed past caps
        // the emit (fence-fuzz, 2026-07-09). The body is read as a line
        // start, so a page heading on its first line never types on screen
        // either (ADR 0070).
        const live = liveEmitEnd(
          buffered,
          LIVE_EMIT_HOLD_SEQS,
          STOP_SEQS,
          safeEnd,
        );
        safeEnd = live.end;
        flushToSink(safeEnd);
        // A continuation that has closed the block is done. The provider
        // stops a completion at a marker it writes whole, and cannot see
        // one whose start was in the prompt.
        if (pass > 0 && live.closed) break;
      } else if (ev.type === "finish") {
        cutAtCap = ev.reason === "length";
        break;
      }
    }
    if (
      !cutAtCap ||
      opts.surface !== "speech" ||
      pass >= MAX_SPEECH_CONTINUATIONS
    ) {
      break;
    }
    // Closed already: the cap caught only what a provider wrote past it.
    if (firstStopIndexAtLineStart(buffered, STOP_SEQS) < buffered.length) {
      break;
    }
    // A marker the cap cut in half is written again from its start, so the
    // provider sees it whole and stops there. Nothing of it was on screen:
    // the emit above never passes this boundary.
    buffered = buffered.slice(
      0,
      safeEmitBoundaryAtLineStart(buffered, STOP_SEQS),
    );
  }

  // Cut exactly at the FIRST complete stop marker
  // when one exists (matching the live emit cap, so streamed == committed;
  // prose ending in `（` right before the marker survives), else strip a
  // dangling partial marker prefix left by a stream that ended mid-marker.
  const phase2StopIdx = firstStopIndexAtLineStart(buffered, STOP_SEQS);
  const withoutClose =
    phase2StopIdx < buffered.length
      ? buffered.slice(0, phase2StopIdx)
      : buffered.slice(0, safeEmitBoundaryAtLineStart(buffered, STOP_SEQS));
  // Trim the committed body so the record matches what reached the
  // sink (the streaming-time skip + hold-back) char-for-char.
  const cleanText = withoutClose.trim();

  if (
    (opts.sink !== undefined || opts.onLiveToken !== undefined) &&
    emittedTail < withoutClose.length
  ) {
    let start = emittedTail;
    let end = withoutClose.length;
    if (!bodyStarted) {
      while (start < end && /\s/.test(withoutClose.charAt(start))) {
        start++;
      }
      if (start < end) bodyStarted = true;
    }
    while (end > start && /\s/.test(withoutClose.charAt(end - 1))) {
      end--;
    }
    if (end > start) {
      // Slice 4: strip a boundary-held complete stray tag + re-trim the
      // exposed trailing whitespace, so streamed == committed at the tail.
      const tailChunk = stripStrayFromChunk(
        withoutClose.slice(start, end),
        opts.surface,
      ).replace(/\s+$/, "");
      if (tailChunk.length > 0) {
        if (opts.onLiveToken !== undefined) {
          // Live path: the LiveSlowStreamController owns begin/render.
          opts.onLiveToken(tailChunk);
        } else if (opts.surface === "speech") {
          ensureBegin(opts.surface, tailChunk);
          if (beginCalled && opts.sink !== undefined) {
            opts.sink.streamHertaToken(tailChunk);
            opts.onSinkToken?.(tailChunk);
          }
        } else {
          ensureBegin(opts.surface, tailChunk);
        }
      }
    }
  }

  if (beginCalled) opts.sink?.endHertaStream();

  return { surface: opts.surface, text: cleanText };
}
