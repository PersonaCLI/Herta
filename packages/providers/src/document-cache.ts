import type { ProviderPromptFrame } from "@herta/core";

/**
 * The prompt cache for a message that grows, on Claude (ADR 0088 amendment
 * 2026-12-14) and on GPT (amendment 2026-12-26).
 *
 * Herta's record reaches a chat model as one user message, the whole
 * conversation as one document, and every call sends it again with more at
 * the end. Both providers cache a prompt only up to a place an earlier
 * request marked, the end of a block, so one block that grew on every call
 * never matched: each call wrote the whole record to the cache again, at
 * 1.25 times the input price, and read none of it.
 *
 * The document now goes in pieces, cut where only the text before the cut
 * decides, so two documents that begin the same are cut the same way. The
 * planner marks up to three cuts a call: the furthest an earlier call
 * marked that this one still shares (a read), the furthest this one shares
 * with the call before it (what the next call will most likely share too),
 * and its own last cut. The text is unchanged: the pieces join back to it
 * exactly. With the system text's own mark that is four, the most either
 * API writes for one request.
 */

/** About how many characters a piece holds. */
export const DOCUMENT_PIECE_CHARS = 4_000;

/** How many earlier calls a planner keeps per system text. */
const KEPT_CALLS = 3;

/** How many system texts a planner keeps calls for. */
const KEPT_KEYS = 4;

/**
 * Where `text` is cut into pieces: after the first blank line (`\n\n`) at or
 * past each multiple of `size`. A cut depends only on the text before it,
 * so a text that shares a beginning with another is cut at the same places
 * across all of it. A piece of nothing but whitespace (the API refuses one)
 * is joined to the next: whether to cut is still decided by the text before
 * the cut.
 */
export function documentCuts(
  text: string,
  size = DOCUMENT_PIECE_CHARS,
): number[] {
  const cuts: number[] = [];
  let j = 1;
  while (j * size < text.length) {
    const at = text.indexOf("\n\n", j * size);
    if (at < 0) break;
    const cut = at + 2;
    if (cut >= text.length) break;
    const from = cuts.at(-1) ?? 0;
    if (/\S/.test(text.slice(from, cut))) cuts.push(cut);
    // Every multiple up to `at` finds this same blank line.
    j = Math.floor(at / size) + 1;
  }
  // The last piece, which no later text decides, must hold something too.
  const last = cuts.at(-1);
  if (last !== undefined && !/\S/.test(text.slice(last))) cuts.pop();
  return cuts;
}

/**
 * A hash of the text before each cut, so a planner can tell which cuts two
 * documents share without keeping either. Two FNV-1a hashes over the UTF-16
 * units: a collision would cost one cache miss, never a wrong answer, as
 * the API compares the text itself.
 */
export function prefixHashes(
  text: string,
  cuts: readonly number[],
): Map<number, string> {
  const out = new Map<number, string>();
  let a = 0x811c9dc5;
  let b = 0x01000193;
  let i = 0;
  for (const cut of cuts) {
    for (; i < cut; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193) >>> 0;
      b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
    }
    out.set(cut, `${a.toString(36)}.${b.toString(36)}`);
  }
  return out;
}

/**
 * The frame's one document, or undefined: an actor frame (no backend
 * system) of one user message with text and no tools — a chat model's
 * completion of Herta's record, Flow's word, the prediction. 板砖's frames
 * grow by whole messages, which the providers' own breakpoints cover.
 */
export function documentOf(frame: ProviderPromptFrame): string | undefined {
  if ("backendSystem" in frame) return undefined;
  if (frame.toolSchemas.length > 0 || frame.messages.length !== 1) {
    return undefined;
  }
  const only = frame.messages[0];
  return only?.role === "user" && only.text.length > 0 ? only.text : undefined;
}

/** One piece of a document; `mark` asks the API to cache up to its end. */
export interface DocumentPiece {
  readonly text: string;
  readonly mark: boolean;
}

interface SentDocument {
  readonly hashes: ReadonlyMap<number, string>;
  readonly marks: readonly number[];
}

/**
 * Plans each call's pieces and marks from the calls before it with the same
 * system text (one planner per provider, so per model and key). It keeps
 * hashes, not text.
 */
export class DocumentCachePlanner {
  private readonly sent = new Map<string, SentDocument[]>();

  plan(key: string, text: string): DocumentPiece[] {
    const cuts = documentCuts(text);
    const hashes = prefixHashes(text, cuts);
    const earlier = this.sent.get(key) ?? [];
    const shares = (cut: number, d: SentDocument): boolean => {
      const h = d.hashes.get(cut);
      return h !== undefined && h === hashes.get(cut);
    };
    // Read: the furthest cut an earlier call marked and this one shares.
    let read = 0;
    for (const d of earlier) {
      for (const m of d.marks) if (m > read && shares(m, d)) read = m;
    }
    // Kept: the furthest cut this call shares with the one before it.
    let kept = 0;
    const previous = earlier.at(-1);
    if (previous !== undefined) {
      for (const c of cuts) {
        if (!shares(c, previous)) break;
        kept = c;
      }
    }
    const end = cuts.at(-1) ?? 0;
    const marks = [...new Set([read, kept, end])]
      .filter((c) => c > 0)
      .sort((x, y) => x - y);
    this.remember(key, [...earlier, { hashes, marks }].slice(-KEPT_CALLS));

    const marked = new Set(marks);
    const pieces: DocumentPiece[] = [];
    let from = 0;
    for (const cut of [...cuts, text.length]) {
      pieces.push({ text: text.slice(from, cut), mark: marked.has(cut) });
      from = cut;
    }
    return pieces;
  }

  private remember(key: string, calls: SentDocument[]): void {
    this.sent.delete(key);
    this.sent.set(key, calls);
    while (this.sent.size > KEPT_KEYS) {
      const oldest = this.sent.keys().next().value;
      if (oldest === undefined) break;
      this.sent.delete(oldest);
    }
  }
}
