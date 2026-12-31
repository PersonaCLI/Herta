import {
  type CompletionProviderAdapter,
  type ProviderAdapter,
  type SystemBlock,
  type TerminalRecord,
  type TerminalRecordBlock,
  trailblazerNotesFileName,
} from "@herta/core";
import { chatFrame } from "./actor-chat.js";
import { STOP_CLOSER_USER, STOP_OPENER_USER } from "./actor-turn-stream.js";
import { buildCompactionBody } from "./compact-record.js";
import { parseHertaBlock } from "./parse.js";
import { withPatchOutcomes } from "./patch-outcome.js";
import type { PromptLang } from "./prompt-lang.js";
import { serializeBlock } from "./serialize.js";
import { withoutTimeLines } from "./time-line.js";

/**
 * Composer predictions (owner 2026-10-10, after Codex's): once Herta has
 * finished a reply, guess the Trailblazer's NEXT message, for the composer to
 * offer as a suggestion the user can take with Tab or ignore by typing.
 *
 * WHAT IT READS — the last few turns, with guidance (owner 2026-10-10: "we
 * do not need to send herta's prefix prompt … just last few 大黑塔 and 开拓者's
 * turns plus banzhuan compressed turn with guidance"). A short frame says who
 * is who; then the window from the Trailblazer's `RECENT_TURNS`-th last
 * message on, in the record's own grammar (D8): their messages, Herta's
 * spoken replies (each cut to its last `MAX_REPLY_CHARS`), and each run of
 * 板砖's rows folded into the actor's own compact digest
 * (`buildCompactionBody`, its last `MAX_RUN_LINES` lines); then the voice
 * note; then the open `（开拓者 说）` the model completes. No static prefix,
 * no thoughts. The first build re-sent Herta's whole prompt (~31 000 tokens,
 * nearly all cache hits); its bio, lore and few-shot dialogue were where the
 * inventions came from (「板砖上次那个补丁跑完了吗？」 on a fresh session).
 *
 * TWO PROMPTS (owner 2026-10-11: "split the banzhuan case and normal case").
 * A window with 板砖 in it — a run of his rows, or a message that called
 * him — gets the WORK prompt, which explains `→ 差分协处理器` and @板砖 and
 * points at his next step. Any other window gets the CHAT prompt, which
 * never names him, and a chat line that calls him is dropped: told about
 * 板砖, the model reached for `@板砖` in plain talk, where no one would.
 *
 * WHEN THERE IS NOTHING TO GO ON — a single message and no work of 板砖's
 * (「在吗？」 / 「在。」) — there is no prediction: the model can only invent
 * the request it has not been told.
 *
 * THE VOICE (owner 2026-10-10: "should sounds like 开拓者 talking to 大黑塔")
 * is the owner's own description, and the frame says who the two are to
 * each other — see `VOICE` and `RELATION`.
 *
 * HER NOTES ON THIS TRAILBLAZER (owner 2026-10-11: "when this chapter is
 * updated, we should also update the relationship part in this prompt
 * automatically"). The bio's 第六章 is compiled in and never changes at
 * runtime; what the memory system updates is her page continuing it, which
 * the dream pass rewrites as old 废案 fade. When the workspace has one, it
 * sits between the frame and the turns, word for word, taken from the prefix
 * her session holds (`trailblazerNotesOf`) — the same text she reads,
 * refreshed when hers is, with no file read and no model call of its own.
 *
 * ON A CHAT MODEL (ADR 0088 §17): Claude, GPT and Gemini have no
 * completion mode, so the same window and guidance go as the one user
 * message, less the open `（开拓者 说）`, under one instruction to write the
 * Trailblazer's next message and nothing else (`PREDICTION_CHAT_ASK`). The
 * reply passes the same filter. Nothing here asks for a thought, which is
 * what Anthropic's classifier refused; Claude's three models answered the
 * prediction's own guarded test with no refusal (step 5).
 *
 * WHAT IT NEVER DOES. The prediction is user-side composer chrome (D7): it
 * never enters the record, and Herta never sees it unless the user sends it,
 * when it is simply their message. It is never sent on its own.
 */

/** Which prompt a window gets: `work` when 板砖 is in it, `chat` when not. */
export type PredictionMode = "work" | "chat";

/**
 * Who they are to each other (owner 2026-10-11: "we can also describe the
 * relationship between 大黑塔 and 开拓者"), from her own bio's chapter on the
 * Trailblazer (第六章：关于开拓者): the 「小鬼」 she calls a sample who always
 * stirs up something new just as she loses interest, who keeps coming back
 * to be tested, and whom she bails out when it goes wrong. The bond only —
 * no event of the lore, which the line could take for something that
 * happened (the first build's bio was where its inventions came from).
 */
const RELATION: Record<PromptLang, string> = {
  zh: "大黑塔是天才俱乐部的天才，向来嫌人笨、爱使唤人；开拓者是她嘴里的「小鬼」，一个每当她快要失去兴趣时总能折腾出新花样的研究样本。两人很熟：她嘴上不饶人，真出了事会来捞人；开拓者敬她的本事，却从不捧着她，常回来找她帮忙，也常被她拉去测东西。",
  en: 'The Herta is a genius of the Genius Society who finds most people dull and orders them about; the Trailblazer is her "kid", a research sample who always stirs up something new just as she is losing interest. They know each other well: she never spares them a sharp word, yet steps in when things go wrong; the Trailblazer respects her ability without ever fawning over her, often comes to her for help, and is often roped into testing her things.',
};

/** Who is who, before the recent turns. NEVER persisted. */
export const PREDICTION_FRAME: Record<
  PredictionMode,
  Record<PromptLang, string>
> = {
  work: {
    zh: `〔${RELATION.zh}下面是两人在终端里最近几轮的对话：（开拓者 说）是开拓者打的话，（我 说）是大黑塔说的话，→ 差分协处理器 是板砖干活的摘要。开拓者要板砖动手干活时，会在话里写 @板砖。〕`,
    en: `〔${RELATION.en} Below are their last few turns in the terminal: （开拓者 说） is what the Trailblazer typed, （我 说） is what the Herta said, and → 差分协处理器 is a digest of what 板砖 did. When the Trailblazer wants 板砖 to do the work, they write @板砖 in the line.〕`,
  },
  chat: {
    zh: `〔${RELATION.zh}下面是两人在终端里最近几轮的对话：（开拓者 说）是开拓者打的话，（我 说）是大黑塔说的话。〕`,
    en: `〔${RELATION.en} Below are their last few turns in the terminal: （开拓者 说） is what the Trailblazer typed, and （我 说） is what the Herta said.〕`,
  },
};

/**
 * How the Trailblazer talks — the owner's own words (2026-10-11). A note
 * written from the game's dialogue choices (questions, echoes, jabs; median
 * 9 characters) made every line read like a choice in the game, "weird for
 * conversation"; the scan stays in ADR 0076.
 */
const VOICE: Record<PromptLang, string> = {
  zh: "开拓者说话随性，有时冷不丁来句玩笑或调侃，有时会称呼她为「黑塔」或「黑塔女士」。",
  en: 'The Trailblazer talks casually, now and then with a sudden joke or a tease, and sometimes calls her "Herta" or "Madam Herta".',
};

/** What the line is for, per prompt. */
const LEAD: Record<PredictionMode, Record<PromptLang, string>> = {
  work: {
    zh: "接下来是开拓者在终端里打给大黑塔的下一句，一句话，八十字以内。多半是让板砖接着做下一步（就像平时一样写 @板砖，把活交代清楚），或者回她刚才那句；只提上面真实出现过的文件、命令和结果，不编造没发生过的事。",
    en: "What follows is the Trailblazer's next line to the Herta, typed into the terminal: one line, fifty words at most. Most likely the next step for 板砖 (they write @板砖 as usual and say what to do), or an answer to her last line; mention only files, commands and results that actually appear above, and invent nothing that did not happen.",
  },
  chat: {
    zh: "接下来是开拓者在终端里打给大黑塔的下一句，一句，二十来个字以内。多半是接着她刚才那句往下说；只接上面聊过的话，不编造没发生过的事。",
    en: "What follows is the Trailblazer's next line to the Herta, typed into the terminal: one line, about fifteen words at most. Most likely it carries on from her last line; keep to what was said above, and invent nothing that did not happen.",
  },
};

const CLOSE: Record<PromptLang, string> = {
  zh: "不复述说过的话，不替大黑塔说话。",
  en: "Don't repeat what was already said, and don't speak for the Herta.",
};

const hint = (mode: PredictionMode): Record<PromptLang, string> => ({
  zh: `〔${LEAD[mode].zh}${VOICE.zh}${CLOSE.zh}〕`,
  en: `〔${LEAD[mode].en} ${VOICE.en} ${CLOSE.en}〕`,
});

/** The note before the opened `（开拓者 说）`. NEVER persisted. */
export const PREDICTION_HINT: Record<
  PredictionMode,
  Record<PromptLang, string>
> = { work: hint("work"), chat: hint("chat") };

/** How many of the Trailblazer's messages the prediction reads back. */
export const RECENT_TURNS = 3;
/** A reply longer than this keeps only its end — what she said last is what
 *  the next line answers. Messages are kept whole up to the same bound. */
export const MAX_REPLY_CHARS = 400;
/** A 板砖 run's digest keeps its header and its last lines: what it did last
 *  is what the next line follows. */
export const MAX_RUN_LINES = 12;
/** A typed line is short: anything longer is the model writing a speech.
 *  A step for 板砖 says what to do, so it runs longer: in the desktop app
 *  (2026-10-12) every next step after a real run was 100–130 characters,
 *  and a cap of 60 for both dropped them all. Each language is counted in
 *  what its prompt asks in — Chinese in characters (八十字以内), English in
 *  words ("fifty words at most"): one cap in characters for both dropped a
 *  compliant 35-word English step, some 200 characters (release review
 *  2026-10-13). English keeps the headroom Chinese has over its ask: half
 *  again for a step, double for talk. */
const MAX_PREDICTION: Record<
  PredictionMode,
  { readonly zhChars: number; readonly enWords: number }
> = {
  chat: { zhChars: 60, enWords: 30 },
  work: { zhChars: 120, enWords: 75 },
};

/** Whether the line is longer than its mode allows in its language. */
function tooLong(
  text: string,
  mode: PredictionMode,
  lang: PromptLang,
): boolean {
  const cap = MAX_PREDICTION[mode];
  return lang === "en"
    ? text.split(/\s+/).length > cap.enWords
    : [...text].length > cap.zhChars;
}
/** A cap on the completion, past the longest line kept; a line it cuts off
 *  is dropped, not shown half-written. */
const PREDICTION_MAX_TOKENS = 160;
/** The likely line, not an inventive one: a live check (2026-10-10) at the
 *  default had the Trailblazer recall typos and errands that never happened. */
const PREDICTION_TEMPERATURE = 0.5;
/** Zero-width characters — the serializer breaks `@板砖` in user text with
 *  one, and the model copies what it reads. */
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

export interface PredictionDeps {
  readonly provider: CompletionProviderAdapter;
  readonly model: string;
  /** On a chat model (ADR 0088 §17): its adapter, asked in place of the
   *  completion call. */
  readonly chat?: ProviderAdapter;
  /** The record as the turn left it, ending on Herta's speech. */
  readonly record: TerminalRecord;
  readonly lang: PromptLang;
  /** Her page on this Trailblazer (`trailblazerNotesOf`), when there is one. */
  readonly notes?: string;
  /** How a request ended: `null` answered, else the provider's error. Not
   *  told for an abort, nor when there was nothing to ask. The stand-down
   *  counts it (ADR 0088 §19): the prediction runs after every turn with no
   *  one asking for it, so a refusing provider must not be asked forever. */
  readonly onOutcome?: (error: unknown) => void;
}

/**
 * The one instruction the window goes under on a chat model (ADR 0088
 * §17), as the system text. NEVER persisted.
 */
export const PREDICTION_CHAT_ASK: Record<PromptLang, string> = {
  zh: "下面是一段终端对话的记录。只回开拓者接下来要打的那一句话本身，别的什么都不写：不带（开拓者 说）这样的标签，不加引号，不作说明。",
  en: "Below is the record of a conversation in a terminal. Reply with only the line the Trailblazer types next, and nothing else: no （开拓者 说） tag, no quotes, no explanation.",
};

/**
 * The prediction's prompt as a chat request: the instruction as the system
 * text, and the window with its guidance, less the open tag a completion
 * would continue, as the one user message. Pure.
 */
export function predictionChatRequest(
  prompt: PredictionPrompt,
  lang: PromptLang,
): { readonly system: string; readonly user: string } {
  const text = prompt.text.trimEnd();
  const user = text.endsWith(STOP_OPENER_USER)
    ? text.slice(0, -STOP_OPENER_USER.length).trimEnd()
    : text;
  return { system: PREDICTION_CHAT_ASK[lang], user };
}

/** Quotes a chat model may put around the whole line. */
const WRAPPING_QUOTES: readonly (readonly [string, string])[] = [
  ["「", "」"],
  ["『", "』"],
  ["“", "”"],
  ['"', '"'],
];

/**
 * A chat reply as a completion's body would read: the open tag it wrote
 * itself dropped, and one pair of quotes around the whole line taken off.
 * What follows the line (a closing tag, a block of hers) is left for
 * `acceptPrediction`, which cuts at it. Pure.
 */
export function chatLineOf(raw: string): string {
  let text = raw.replace(ZERO_WIDTH, "").trim();
  if (text.startsWith(STOP_OPENER_USER)) {
    text = text.slice(STOP_OPENER_USER.length).trim();
  }
  const tag = text.search(/（\/|（我 |（开拓者 /);
  const line = (tag >= 0 ? text.slice(0, tag) : text).trim();
  for (const [open, close] of WRAPPING_QUOTES) {
    const inner = line.slice(open.length, line.length - close.length);
    if (
      line.length > open.length + close.length &&
      line.startsWith(open) &&
      line.endsWith(close) &&
      !inner.includes(open) &&
      !inner.includes(close)
    ) {
      return inner.trim();
    }
  }
  return line;
}

/** A chat reply longer than this is no typed line: reading stops there. */
const PREDICTION_CHAT_MAX_CHARS = 1000;

/** The text of a chat reply, and whether it was cut off (its token cap,
 *  an error finish, or `PREDICTION_CHAT_MAX_CHARS`). */
async function chatReply(
  chat: ProviderAdapter,
  request: { readonly system: string; readonly user: string },
  signal: AbortSignal,
): Promise<{ readonly text: string; readonly cutOff: boolean }> {
  let text = "";
  for await (const ev of chat.streamChat(
    chatFrame(request.system, request.user),
    signal,
  )) {
    if (ev.type === "text-delta") {
      text += ev.text;
      if (text.length > PREDICTION_CHAT_MAX_CHARS)
        return { text, cutOff: true };
    } else if (ev.type === "finish") {
      return { text, cutOff: ev.reason === "length" || ev.reason === "error" };
    }
  }
  return { text, cutOff: false };
}

/** What introduces her page on the Trailblazer. NEVER persisted. */
const NOTES_LEAD: Record<PromptLang, string> = {
  zh: "大黑塔在自己的记录里写过：",
  en: "The Herta wrote in her own notes:",
};

/**
 * Her page on the Trailblazer as her prefix carries it, without its title
 * line — or undefined when the workspace has none yet (or it failed the
 * prefix's own gate, and she does not read it either). Pure.
 */
export function trailblazerNotesOf(
  fewShots: readonly string[],
  lang: PromptLang,
): string | undefined {
  const title = trailblazerNotesFileName(lang).replace(/\.txt$/, "");
  const page = fewShots.find((text) => text.startsWith(`${title}\n`));
  const notes = page?.slice(title.length).trim();
  return notes === undefined || notes.length === 0 ? undefined : notes;
}

/** `text` cut to its last `max` characters, marked as cut. */
function tail(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `…${chars.slice(-max).join("")}`;
}

export interface PredictionPrompt {
  readonly mode: PredictionMode;
  readonly text: string;
}

/**
 * The prediction's whole prompt and which one it is, or null when the
 * record holds nothing to go on. `notes` is her page on the Trailblazer,
 * when the workspace has one. Pure.
 */
export function predictionPrompt(
  stored: TerminalRecord,
  lang: PromptLang,
  notes?: string,
): PredictionPrompt | null {
  // Which previewed edits were made, before the runs are cut apart.
  const record = withPatchOutcomes(stored);
  // The window opens at the Trailblazer's RECENT_TURNS-th last message.
  let start = -1;
  let messages = 0;
  for (let i = record.length - 1; i >= 0 && messages < RECENT_TURNS; i--) {
    if (record[i]?.kind === "user") {
      start = i;
      messages += 1;
    }
  }
  if (start < 0) return null;
  const picked: TerminalRecordBlock[] = [];
  let run: SystemBlock[] = [];
  let runs = 0;
  let called = false;
  const fold = (): void => {
    if (run.length === 0) return;
    const lines = buildCompactionBody(run, lang).split("\n");
    run = [];
    if (lines.join("").trim().length === 0) return;
    const kept =
      lines.length <= MAX_RUN_LINES
        ? lines
        : [lines[0] ?? "", "…", ...lines.slice(-(MAX_RUN_LINES - 1))];
    picked.push({
      kind: "system",
      label: "差分协处理器",
      body: kept.join("\n"),
    });
    runs += 1;
  };
  for (const b of record.slice(start)) {
    if (b.kind === "system") {
      run.push(b);
      continue;
    }
    fold();
    if (b.kind === "user" || (b.kind === "herta" && b.surface === "speech"))
      picked.push({ ...b, text: tail(b.text, MAX_REPLY_CHARS) });
    if (b.kind === "user" && parseHertaBlock(b.text).hasBanzhuanTrigger)
      called = true;
  }
  fold();
  // Nothing to continue from: one message, and no work of 板砖's.
  if (messages < 2 && runs === 0) return null;
  const mode: PredictionMode = runs > 0 || called ? "work" : "chat";
  const turns = withoutTimeLines(picked)
    .map((b) => serializeBlock(b, { lang }))
    .join("\n\n");
  const page =
    notes === undefined ? "" : `〔${NOTES_LEAD[lang]}\n${notes}〕\n\n`;
  return {
    mode,
    text: `${PREDICTION_FRAME[mode][lang]}\n\n${page}${turns}\n\n${PREDICTION_HINT[mode][lang]}\n${STOP_OPENER_USER}\n`,
  };
}

/**
 * The Trailblazer's likely next message, or null when there is nothing worth
 * offering (no message to go on, the model skipped it, or the line failed
 * `acceptPrediction`). Rejects only with the caller's abort; a provider
 * failure is null.
 */
export async function predictNextUserMessage(
  deps: PredictionDeps,
  signal: AbortSignal,
): Promise<string | null> {
  const prompt = predictionPrompt(deps.record, deps.lang, deps.notes);
  if (prompt === null) return null;
  let text = "";
  let cutOff = false;
  try {
    if (deps.chat !== undefined) {
      const reply = await chatReply(
        deps.chat,
        predictionChatRequest(prompt, deps.lang),
        signal,
      );
      deps.onOutcome?.(null);
      if (signal.aborted || reply.cutOff) return null;
      return acceptPrediction(
        chatLineOf(reply.text),
        deps.record,
        prompt.mode,
        deps.lang,
      );
    }
    for await (const ev of deps.provider.streamCompletion(
      {
        model: deps.model,
        prompt: prompt.text,
        // The Trailblazer's close ends the line; Herta's next block, or a
        // second Trailblazer block, means the model ran past it.
        stop: [STOP_CLOSER_USER, STOP_OPENER_USER, "（我 说）", "（我 想）"],
        maxTokens: PREDICTION_MAX_TOKENS,
        temperature: PREDICTION_TEMPERATURE,
      },
      signal,
    )) {
      if (ev.type === "text-delta") text += ev.text;
      else if (ev.type === "finish") {
        cutOff = ev.reason === "length";
        break;
      }
    }
  } catch (err) {
    if (signal.aborted) throw err;
    deps.onOutcome?.(err);
    return null;
  }
  deps.onOutcome?.(null);
  if (signal.aborted || cutOff) return null;
  return acceptPrediction(text, deps.record, prompt.mode, deps.lang);
}

/**
 * The line as the composer would show it, or null when it is no message a
 * user would type: empty, more than one line, too long, a tag or hint the
 * model echoed, an action or thought in brackets (「（展示照片）」), a
 * placeholder with no word in it (「xxx」, 「……」), one of the user's last
 * messages again, or — in plain talk — a call to 板砖.
 * Pure.
 */
export function acceptPrediction(
  raw: string,
  record: TerminalRecord,
  mode: PredictionMode,
  lang: PromptLang = "zh",
): string | null {
  let text = raw.replace(ZERO_WIDTH, "");
  // A stop the provider streamed past: keep what came before any tag.
  const tag = text.search(/（\/|（我 |（开拓者 /);
  if (tag >= 0) text = text.slice(0, tag);
  text = text.trim();
  if (text.length === 0) return null;
  if (/[\r\n]/.test(text)) return null;
  if (tooLong(text, mode, lang)) return null;
  if (/[〔〕]/.test(text)) return null;
  if (/^[（(［[【].*[）)］\]】]$/.test(text)) return null;
  // A placeholder, not a line: no word at all, or one letter run (「xxx」,
  // seen live 2026-10-11).
  if (!/[\p{L}\p{N}]/u.test(text) || /^([a-z])\1+$/i.test(text)) return null;
  if (mode === "chat" && parseHertaBlock(text).hasBanzhuanTrigger) return null;
  // A message the window already holds, @板砖 or not (seen live 2026-10-11:
  // the hello.mjs request offered back without its call).
  const line = sameLine(text);
  if (
    record
      .filter((b) => b.kind === "user")
      .slice(-RECENT_TURNS)
      .some((b) => sameLine(b.text) === line)
  )
    return null;
  return text;
}

/** A message as compared for a repeat: no call, no break, one space. */
function sameLine(text: string): string {
  return text
    .replace(ZERO_WIDTH, "")
    .replaceAll("@板砖", "")
    .replace(/\s+/g, " ")
    .trim();
}
