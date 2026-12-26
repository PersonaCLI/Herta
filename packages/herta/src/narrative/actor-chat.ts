/**
 * Herta on a chat model (ADR 0088 §11–§16).
 *
 * DeepSeek completes her record: the prompt ends on an open `（我 想）` or
 * `（我 说）` and the model writes the block's body. A chat model has no
 * completion mode, so on one the same prompt is sent as a document — the
 * static prefix behind a short frame, everything after it as the one user
 * message — and the model writes the block itself. `chatCompletion` does
 * that behind the completion interface the turn already calls, so the
 * record, the fences, the parser, the beats and the voice stay exactly as
 * they are; what crosses the wire differs, and her line is not supervised
 * (ADR 0088 amendment 2026-12-16): only a live `@板砖` in it is checked.
 *
 * Two forms:
 * - **one-reply** (GPT, Gemini): a thought prompt is answered by ONE reply
 *   holding her thought and then her speech. The thought is returned to the
 *   thought call; the rest of the reply goes on arriving in the background
 *   and answers the speech call that follows, without a second request.
 * - **speech-only** (Claude): nothing asks for her thought (Anthropic's
 *   classifier refused the written thought and repeated refusals suspended
 *   the organization, ADR 0088 §12), and nothing shows one
 *   (`withoutThoughts`); every call is a speech call.
 *
 * What a completion endpoint does with stop sequences is done here: the
 * text a call returns ends before the first one.
 */
import type {
  ActorPromptFrame,
  CompletionEvent,
  CompletionProviderAdapter,
  CompletionRequest,
  ProviderAdapter,
  ProviderEvent,
} from "@herta/core";
import type { AttachedMetaThink, MetaThinkCorpus } from "./meta-think.js";
import { MOOD_STATES } from "./meta-think.js";
import { promptAssetsFor } from "./prompt-assets.js";
import type { PromptLang } from "./prompt-lang.js";

export type ChatForm = "one-reply" | "speech-only";

/** The frames and format notes of the two forms (ADR 0088 §13), prompt
 *  assets compiled with the hints. */
export interface ChatHints {
  /** One reply: her thought, then her speech. */
  readonly oneReplyFrame: string;
  /** Today's thought hint and speech hint merged into one note. */
  readonly oneReplyFormat: string;
  /** Her speech alone. */
  readonly speechFrame: string;
  /** The speech hint less its references to the thought. */
  readonly speechFormat: string;
}

/** A chat model Herta's turn runs on: the provider, and the form. */
export interface ActorChat {
  readonly provider: ProviderAdapter;
  readonly form: ChatForm;
  /** Its window in the harness's estimated tokens (`estimatedWindowOf`,
   *  ADR 0088 amendment 2026-12-12): Claude counts her Chinese at 1.6 times
   *  DeepSeek's count, so DeepSeek's 1M line let through a prompt Claude
   *  refuses. Absent: `ACTOR_WINDOW_TOKENS`. */
  readonly windowTokens?: number;
}

/** The same, with the hints the turn needs: what `ActorTurnDeps.chat`
 *  carries. */
export interface ActorChatTurn extends ActorChat {
  readonly hints: ChatHints;
}

function hintAsset(lang: PromptLang, name: string): string {
  const raw = promptAssetsFor(lang).hints[name]?.trimEnd() ?? "";
  if (raw.length === 0) {
    throw new Error(`prompt asset hints/${name}.txt is missing (${lang})`);
  }
  return raw;
}

export function loadChatHints(lang: PromptLang = "zh"): ChatHints {
  return {
    oneReplyFrame: hintAsset(lang, "chat_one_reply_frame"),
    oneReplyFormat: hintAsset(lang, "chat_one_reply_format"),
    speechFrame: hintAsset(lang, "chat_speech_frame"),
    speechFormat: hintAsset(lang, "chat_speech_format"),
  };
}

/**
 * The mood notes for a chat model (ADR 0088 §14): the owner's notes
 * rewritten so they hold no line a model can lift — the shipped ones were
 * copied into her speech. Empty where no set is written (English, for
 * now): such a session runs without notes, which the bake-off measured as
 * passing on GPT and Gemini.
 */
export function loadChatMetaThinkCorpus(
  lang: PromptLang = "zh",
): MetaThinkCorpus {
  return loadChatMetaThinkCorpusFrom(promptAssetsFor(lang).metaThinkChat);
}

/** No mood notes at all. */
export const NO_META_THINK: MetaThinkCorpus =
  loadChatMetaThinkCorpusFrom(undefined);

function loadChatMetaThinkCorpusFrom(
  chat: ReturnType<typeof promptAssetsFor>["metaThinkChat"],
): MetaThinkCorpus {
  const surface = (
    source: Readonly<Record<string, string>> | undefined,
  ): MetaThinkCorpus["preThink"] => {
    const out = {} as Record<(typeof MOOD_STATES)[number], string>;
    for (const state of MOOD_STATES) {
      out[state] = (source?.[state] ?? "").trimEnd();
    }
    return out;
  };
  return {
    preThink: surface(chat?.preThink),
    preSpeak: surface(chat?.preSpeak),
  };
}

/**
 * Where the mood notes go on a chat model. Both forms put them just before
 * the Trailblazer's message (the attachment's think anchor), as the
 * bake-off did: one reply carries the thinking note and the speaking note
 * together; her speech alone carries only the speaking note — no note about
 * thinking reaches a model that is never asked to think aloud. Expiry
 * carries over: a speaking note the driver dropped stays dropped.
 */
export function chatAttachment(
  attached: AttachedMetaThink | undefined,
  form: ChatForm,
): AttachedMetaThink | undefined {
  if (attached === undefined) return undefined;
  const notes =
    form === "one-reply"
      ? [attached.preThinkText, attached.preSpeakText]
          .filter((t) => t.trim().length > 0)
          .join("\n\n")
      : withoutThoughts(attached.preSpeakText);
  return {
    ...attached,
    beforeSpeakIndex: attached.beforeThinkIndex,
    preThinkText: notes,
    preSpeakText: form === "one-reply" ? "" : notes,
  };
}

const THOUGHT_OPEN = "（我 想）";
const THOUGHT_CLOSE = "（/我 想）";
const SPEECH_OPEN = "（我 说）";

const THOUGHT_BLOCK = new RegExp(
  `${THOUGHT_OPEN}[\\s\\S]*?${THOUGHT_CLOSE}\\n*`,
  "g",
);

/** What the prompt texts say about her thoughts outside the blocks, and the
 *  same sentence without it. `actor-chat.test.ts` holds each to the shipped
 *  text, so one that is reworded there cannot pass unnoticed here. */
export const THOUGHT_MENTIONS: readonly (readonly [string, string])[] = [
  // The speaking note, 默认.
  ["说出口的话要比想的短", "说出口的话要短"],
  // The English EnvSet's rule about the language.
  ["every word I say and every word I think is", "every word I say is"],
  ["（我 说）, （我 想）, → 系统", "（我 说）, → 系统"],
  ["what I say, what I think — is", "what I say — is"],
];

/**
 * A prompt text with her thoughts taken out, for a model that is never to
 * write one: the static prefix carries over a hundred in its 废案, and
 * Anthropic names examples that show reasoning in tags as a possible trigger
 * of its `reasoning_extraction` refusals. What had Opus 5.5 refuse her on
 * 2026-12-16 was the other half, the notes on her rewritten lines
 * (`omitSelfCorrections` in actor-prompt.ts): refused with them, answered ten
 * times of ten without.
 */
export function withoutThoughts(text: string): string {
  let out = text.replace(THOUGHT_BLOCK, "");
  for (const [said, left] of THOUGHT_MENTIONS) out = out.replaceAll(said, left);
  return out;
}

/** A completion adapter over a chat model; `dispose` lets go of its replies:
 *  one still arriving may end, for its token counts, and is cut if it runs
 *  on. */
export interface ChatCompletion extends CompletionProviderAdapter {
  dispose(): void;
}

/** What a completion prompt is, as a chat request: the block it opens, the
 *  system text, and the one user message. */
export function chatRequestOf(
  prompt: string,
  prefix: string,
  frames: { readonly thought: string; readonly speech: string },
  /** What is sent in the prefix's place. */
  sentPrefix: string = prefix,
): {
  readonly block: "thought" | "speech";
  readonly system: string;
  readonly user: string;
} {
  // The block the prompt opens is the LAST open tag in it: a format hint
  // before it may name either tag.
  const t = prompt.lastIndexOf(THOUGHT_OPEN);
  const s = prompt.lastIndexOf(SPEECH_OPEN);
  const block = t > s ? "thought" : "speech";
  const at = Math.max(t, s);
  const head = prefix.length > 0 && prompt.startsWith(prefix);
  const user = prompt
    .slice(head ? prefix.length : 0, at >= 0 ? at : prompt.length)
    .trim();
  const frame = block === "thought" ? frames.thought : frames.speech;
  return {
    block,
    system: head ? `${frame}\n\n${sentPrefix}` : frame,
    user,
  };
}

/** A chat request of one system text and one user message, as the
 *  adapters take it. */
export function chatFrame(system: string, user: string): ActorPromptFrame {
  return {
    stableSystem: system,
    memoryContext: "",
    retrievedLore: "",
    messages: [{ role: "user", text: user, ts: new Date(0).toISOString() }],
    toolSchemas: [],
  };
}

type Finish = Extract<CompletionEvent, { type: "finish" }>["reason"];

/** The first stop in `text` at or after `from`, or -1. */
function firstStop(text: string, stops: readonly string[], from = 0): number {
  let best = -1;
  for (const stop of stops) {
    if (stop.length === 0) continue;
    const i = text.indexOf(stop, from);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/**
 * Where a reply's own leading tags end. A speech reply opens with
 * `（我 说）`; one that wrote a thought first (it was not asked to) has that
 * thought skipped whole. Returns the index the body starts at, or null
 * while what has arrived could still be a tag.
 */
function speechLead(text: string): number | null {
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/.test(text.charAt(i))) i += 1;
    const rest = text.slice(i);
    if (rest.startsWith(THOUGHT_OPEN)) {
      const close = text.indexOf(THOUGHT_CLOSE, i + THOUGHT_OPEN.length);
      if (close < 0) return null;
      i = close + THOUGHT_CLOSE.length;
      continue;
    }
    if (rest.startsWith(SPEECH_OPEN)) {
      // The body starts at its first character, as a completion's would
      // after the prompt's open tag and newline: a blank line there is not
      // a stop.
      let j = i + SPEECH_OPEN.length;
      while (j < text.length && /\s/.test(text.charAt(j))) j += 1;
      return j < text.length ? j : null;
    }
    if (rest.length === 0) return null;
    if (THOUGHT_OPEN.startsWith(rest) || SPEECH_OPEN.startsWith(rest)) {
      return null;
    }
    return i;
  }
}

/**
 * A speech body from a stream of text: its leading tags dropped, cut at
 * the first stop, ending with the stream's finish. Holds back as many
 * characters as the longest stop, so a stop split across two chunks never
 * leaks its first half.
 */
async function* speechBody(
  chunks: AsyncIterable<string>,
  stops: readonly string[],
  finish: () => Finish,
): AsyncGenerator<CompletionEvent> {
  const hold = Math.max(0, ...stops.map((s) => s.length)) - 1;
  let buf = "";
  let start: number | null = null;
  let emitted = 0;
  for await (const chunk of chunks) {
    buf += chunk;
    if (start === null) {
      start = speechLead(buf);
      if (start === null) continue;
      emitted = start;
    }
    // From what is out already: the hold below keeps back every character a
    // stop could have begun at, so none begins before it.
    const cut = firstStop(buf, stops, emitted);
    if (cut >= 0) {
      if (cut > emitted)
        yield { type: "text-delta", text: buf.slice(emitted, cut) };
      yield { type: "finish", reason: "stop" };
      return;
    }
    const safe = buf.length - hold;
    if (safe > emitted) {
      yield { type: "text-delta", text: buf.slice(emitted, safe) };
      emitted = safe;
    }
  }
  // A reply that ended inside what could still have been a tag has no body.
  if (start === null) {
    yield { type: "finish", reason: finish() };
    return;
  }
  const cut = firstStop(buf, stops, emitted);
  const end = cut >= 0 ? cut : buf.length;
  if (end > emitted)
    yield { type: "text-delta", text: buf.slice(emitted, end) };
  yield { type: "finish", reason: cut >= 0 ? "stop" : finish() };
}

/**
 * The rest of a one-reply after its thought: read in the background as it
 * arrives, so the request is drained at the network's pace whatever the
 * turn does in between, and handed to the speech call that follows.
 */
class ReplyTail {
  private buf: string;
  private pos = 0;
  private done = false;
  private error: unknown = undefined;
  private reason: Finish = "stop";
  private wake: (() => void) | null = null;

  constructor(initial: string) {
    this.buf = initial;
  }

  pump(it: AsyncIterator<ProviderEvent>): void {
    void (async () => {
      try {
        for (;;) {
          const next = await it.next();
          if (next.done === true) break;
          const ev = next.value;
          if (ev.type === "text-delta") this.push(ev.text);
          else if (ev.type === "finish") {
            this.reason =
              ev.reason === "length"
                ? "length"
                : ev.reason === "error"
                  ? "error"
                  : "stop";
            break;
          }
        }
      } catch (err) {
        this.error = err;
      } finally {
        this.done = true;
        this.notify();
      }
    })();
  }

  finish(): Finish {
    return this.reason;
  }

  private push(text: string): void {
    this.buf += text;
    this.notify();
  }

  private notify(): void {
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  async *chunks(): AsyncGenerator<string> {
    for (;;) {
      if (this.pos < this.buf.length) {
        const chunk = this.buf.slice(this.pos);
        this.pos = this.buf.length;
        yield chunk;
        continue;
      }
      if (this.done) {
        if (this.error !== undefined) throw this.error;
        return;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}

/** What a reply may still write after the stop it was cut at, read and
 *  dropped so the adapter reaches the reply's end. */
const DRAIN_CHARS = 2000;

/** How long a reply may go on arriving once its turn is over. */
const COUNTS_WAIT_MS = 10_000;

/**
 * The text deltas of a provider stream, recording how it finished. Read by
 * hand, and NOT closed when the reader stops early at a stop sequence: the
 * rest is read and dropped in the background (up to `DRAIN_CHARS`), because
 * a provider states the call's token counts only at the reply's end — a
 * Claude speech closed at its `（/我 说）` left `usage.jsonl` a call note and
 * no numbers (live check 2026-12-03). A reply that runs on past the cap is
 * cut there.
 */
function textOf(
  events: AsyncIterable<ProviderEvent>,
  onFinish: (reason: Finish) => void,
): AsyncGenerator<string> {
  const it = events[Symbol.asyncIterator]();
  let ended = false;
  const reasonOf = (r: ProviderEvent & { type: "finish" }): Finish =>
    r.reason === "length" ? "length" : r.reason === "error" ? "error" : "stop";
  async function* read(): AsyncGenerator<string> {
    try {
      for (;;) {
        const next = await it.next();
        if (next.done === true) {
          ended = true;
          return;
        }
        const ev = next.value;
        if (ev.type === "text-delta") yield ev.text;
        else if (ev.type === "finish") {
          ended = true;
          onFinish(reasonOf(ev));
          return;
        }
      }
    } finally {
      if (!ended) void drain(it);
    }
  }
  return read();
}

async function drain(it: AsyncIterator<ProviderEvent>): Promise<void> {
  let read = 0;
  try {
    while (read < DRAIN_CHARS) {
      const next = await it.next();
      if (next.done === true) return;
      const ev = next.value;
      if (ev.type === "finish") return;
      if (ev.type === "text-delta") read += ev.text.length;
    }
    await it.return?.();
  } catch {
    // A cancelled or failed tail is no one's concern: the reply was taken.
  }
}

export function chatCompletion(opts: {
  readonly provider: ProviderAdapter;
  readonly form: ChatForm;
  readonly frames: { readonly thought: string; readonly speech: string };
  /** The text every prompt of the turn starts with — the static prefix —
   *  which goes into the system text. "" when there is none (Flow). */
  readonly prefix: string;
}): ChatCompletion {
  const own = new AbortController();
  let tail: ReplyTail | null = null;
  // The prompts still start with the prefix as the turn built it, so it is
  // found by that text and sent as this one: the same bytes every call, which
  // is what the provider's cache needs.
  const sentPrefix =
    opts.form === "speech-only" ? withoutThoughts(opts.prefix) : opts.prefix;

  async function* oneReplyThought(
    events: AsyncIterable<ProviderEvent>,
    stops: readonly string[],
  ): AsyncGenerator<CompletionEvent> {
    // Read by hand: the rest of the reply outlives this call, and a
    // for-await would close the stream when the thought is done.
    const it = events[Symbol.asyncIterator]();
    const ends = [THOUGHT_CLOSE, SPEECH_OPEN, ...stops];
    const hold = Math.max(...ends.map((s) => s.length)) - 1;
    let buf = "";
    let start: number | null = null;
    let emitted = 0;
    for (;;) {
      const next = await it.next();
      if (next.done === true) break;
      const ev = next.value;
      if (ev.type === "finish") break;
      if (ev.type !== "text-delta") continue;
      buf += ev.text;
      if (start === null) {
        let i = 0;
        while (i < buf.length && /\s/.test(buf.charAt(i))) i += 1;
        const rest = buf.slice(i);
        if (
          rest.length === 0 ||
          (THOUGHT_OPEN.startsWith(rest) && rest !== THOUGHT_OPEN) ||
          (SPEECH_OPEN.startsWith(rest) && rest !== SPEECH_OPEN)
        )
          continue;
        if (rest.startsWith(SPEECH_OPEN)) {
          // No thought: the whole reply is the speech.
          tail = new ReplyTail(rest);
          tail.pump(it);
          yield { type: "finish", reason: "stop" };
          return;
        }
        if (rest.startsWith(THOUGHT_OPEN)) {
          let j = i + THOUGHT_OPEN.length;
          while (j < buf.length && /\s/.test(buf.charAt(j))) j += 1;
          if (j >= buf.length) continue;
          start = j;
        } else {
          start = i;
        }
        emitted = start;
      }
      const cut = firstStop(buf, ends, emitted);
      if (cut >= 0) {
        if (cut > emitted)
          yield { type: "text-delta", text: buf.slice(emitted, cut) };
        if (buf.startsWith(THOUGHT_CLOSE, cut)) {
          tail = new ReplyTail(buf.slice(cut + THOUGHT_CLOSE.length));
          tail.pump(it);
        } else if (buf.startsWith(SPEECH_OPEN, cut)) {
          tail = new ReplyTail(buf.slice(cut));
          tail.pump(it);
        } else {
          // Another stop (his tag, a page turn): nothing of hers follows;
          // the rest is read and dropped for its token counts.
          void drain(it);
        }
        yield { type: "finish", reason: "stop" };
        return;
      }
      const safe = buf.length - hold;
      if (safe > emitted) {
        yield { type: "text-delta", text: buf.slice(emitted, safe) };
        emitted = safe;
      }
    }
    // The reply ended with no speech in it: all of it was thought.
    if (start !== null && buf.length > emitted) {
      yield { type: "text-delta", text: buf.slice(emitted) };
    }
    yield { type: "finish", reason: "stop" };
  }

  return {
    streamCompletion(
      request: CompletionRequest,
      signal: AbortSignal,
    ): AsyncIterable<CompletionEvent> {
      const req = chatRequestOf(
        request.prompt,
        opts.prefix,
        opts.frames,
        sentPrefix,
      );
      const stops = request.stop;
      if (req.block === "speech" && tail !== null) {
        const t = tail;
        tail = null;
        return speechBody(t.chunks(), stops, () => t.finish());
      }
      if (req.block === "thought" && opts.form === "speech-only") {
        // Never asked: her thought is not written on this form.
        return (async function* (): AsyncGenerator<CompletionEvent> {
          yield { type: "finish", reason: "stop" };
        })();
      }
      // A reply never kept for its speech call is dropped with the next.
      tail = null;
      const both = AbortSignal.any([signal, own.signal]);
      const events = opts.provider.streamChat(
        chatFrame(req.system, req.user),
        both,
      );
      if (req.block === "thought") return oneReplyThought(events, stops);
      let reason: Finish = "stop";
      return speechBody(
        textOf(events, (r) => {
          reason = r;
        }),
        stops,
        () => reason,
      );
    },
    dispose(): void {
      tail = null;
      // Her line is taken, and the reply still owes its token counts, which
      // come a moment after its last word. Cut at once, the last call of
      // every turn left `usage.jsonl` a call note and no numbers (live check
      // 2026-12-26). An interrupt does cut at once: the call's own signal.
      const cut = setTimeout(() => own.abort(), COUNTS_WAIT_MS);
      cut.unref?.();
    },
  };
}
