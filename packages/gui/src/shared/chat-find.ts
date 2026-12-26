/**
 * Find in the open session (ADR 0096): which messages hold the words, and
 * where in a message they stand.
 *
 * Shared, because two sides must agree. Main holds the whole record and says
 * which messages match; the renderer holds a window of it and marks the words
 * on the screen. Both read a query as the same pattern. What is searched is
 * what was said — the Trailblazer's messages and Herta's speech — as the chat
 * shows it: in the session's own name for 板砖, without the backticks of an
 * inline span. 板砖's rows are one row in the chat and are not searched.
 *
 * Pure: no DOM, no Node.
 */

import type { TerminalRecord, TerminalRecordBlock } from "@herta/core";
import {
  aliasBanzhuanDisplay,
  aliasBanzhuanPlain,
  brickQueryVariant,
} from "@herta/core/banzhuan-alias";
import { stripDisplayUnsafe } from "@herta/core/text-sanitize";

/** How many matches the list under the find bar names, the latest ones. The
 *  arrows reach every other. */
export const FIND_LIST_MAX = 100;

/** A query is a word or a line, not a document. */
export const FIND_QUERY_MAX = 200;

/** One match in the list: who said it, when, and the words with a little of
 *  what stands round them. */
export interface FindRow {
  /** The message's index in the record. */
  readonly index: number;
  readonly who: "trailblazer" | "herta";
  readonly at?: string;
  readonly before: string;
  readonly hit: string;
  readonly after: string;
}

export interface FindAnswer {
  /** Every matching message's index in the record, newest first. */
  readonly indices: readonly number[];
  /** The latest `FIND_LIST_MAX` of them, to be listed. */
  readonly rows: readonly FindRow[];
}

export const NOTHING_FOUND: FindAnswer = { indices: [], rows: [] };

/**
 * A query as the pattern both sides search by, or null when it holds nothing
 * to search for. Case is ignored and a run of blanks matches any other, a
 * line break included. The query's other form for 板砖 counts as it does in
 * the sidebar's search: an English session shows `Brick`, a Chinese one 板砖,
 * and either name finds it. Characters that cannot be seen are left out, as
 * they are of the messages (`saidText`): a Persian keyboard types one inside
 * a word.
 */
export function findPattern(query: string, lang: "zh" | "en"): RegExp | null {
  const plain = stripDisplayUnsafe(query)
    .replaceAll("`", "")
    .slice(0, FIND_QUERY_MAX);
  const forms = new Set(
    [
      plain,
      lang === "en"
        ? aliasBanzhuanPlain(plain, "en")
        : brickQueryVariant(plain),
    ].flatMap((form) => {
      const words = form.split(/\s+/u).filter((w) => w !== "");
      return words.length === 0 ? [] : [words.map(literal).join("\\s+")];
    }),
  );
  return forms.size === 0 ? null : new RegExp([...forms].join("|"), "giu");
}

const literal = (word: string): string =>
  word.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&");

/** What the chat shows of a message, or null for a block that is not one. */
export function saidText(
  block: TerminalRecordBlock,
  lang: "zh" | "en",
): string | null {
  if (
    block.kind !== "user" &&
    !(block.kind === "herta" && block.surface === "speech")
  )
    return null;
  // A record file is outside this program's hands: a block may lack its text.
  if (typeof block.text !== "string") return null;
  return aliasBanzhuanDisplay(stripDisplayUnsafe(block.text), lang).replaceAll(
    "`",
    "",
  );
}

/** Every message of `record` that holds the query, newest first. */
export function findInRecord(
  record: TerminalRecord,
  query: string,
  lang: "zh" | "en",
): FindAnswer {
  const pattern = findPattern(query, lang);
  if (pattern === null) return NOTHING_FOUND;
  const indices: number[] = [];
  const rows: FindRow[] = [];
  for (let index = record.length - 1; index >= 0; index--) {
    const block = record[index];
    const text = block === undefined ? null : saidText(block, lang);
    if (block === undefined || text === null) continue;
    pattern.lastIndex = 0;
    const m = pattern.exec(text);
    if (m === null) continue;
    indices.push(index);
    if (rows.length === FIND_LIST_MAX) continue;
    rows.push({
      index,
      who: block.kind === "user" ? "trailblazer" : "herta",
      ...(block.at !== undefined ? { at: block.at } : {}),
      ...around(text, m.index, m.index + m[0].length),
    });
  }
  return { indices, rows };
}

/** Where the reader stands once the matches have changed under them: at the
 *  same message while it still matches, else at the nearest older one, else
 *  at the newest. */
export function keptMatch(
  indices: readonly number[],
  current: number | null,
): number | null {
  // Newest first: the first one no later than `current`.
  const older =
    current === null ? undefined : indices.find((index) => index <= current);
  return older ?? indices[0] ?? null;
}

/** What is kept before the words, in halves of a Chinese character's width —
 *  little, so the words themselves stand in the line's first half — and how
 *  many characters after them. */
const BEFORE = 18;
const AFTER = 60;

/** The words and what stands round them, as one line. Cut by code point, so a
 *  character outside the first plane is never halved. */
function around(
  text: string,
  from: number,
  to: number,
): Pick<FindRow, "before" | "hit" | "after"> {
  // A little more than is kept, so a run of blanks at the cut still collapses.
  const before = [...oneLine(text.slice(Math.max(0, from - 200), from))];
  const after = [...oneLine(text.slice(to, to + 400))];
  let cut = before.length;
  for (let room = BEFORE; cut > 0; cut--) {
    room -= (before[cut - 1] ?? "") > "\u2e7f" ? 2 : 1;
    if (room < 0) break;
  }
  return {
    before: `${cut > 0 ? "…" : ""}${before.slice(cut).join("").trimStart()}`,
    hit: oneLine(text.slice(from, to)),
    after: `${after.slice(0, AFTER).join("").trimEnd()}${after.length > AFTER ? "…" : ""}`,
  };
}

const oneLine = (text: string): string => text.replace(/\s+/gu, " ");
