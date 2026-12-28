import type { TerminalRecord } from "@herta/core";
import { pageElementWords } from "@herta/core/page-element";
import { chipifyPicks, type FileChip, type PagePick } from "./file-mention.js";
import { type ComposerQuote, quotesBack } from "./quote-format.js";

/**
 * What a composer holds unsent: the words with their chips, and the quotes
 * above them. One session's, kept while another is open (ADR 0063 amendment
 * 2026-12-28) and in the window's memory only: a message can hold a password
 * or a key, and nothing here is written to disk. Its pictures are main's to
 * keep (`UnsentPictures` in app-server), as staged pictures always were.
 */
export interface ComposerDraft {
  readonly text: string;
  readonly chips: readonly FileChip[];
  readonly quotes: readonly ComposerQuote[];
}

export const EMPTY_DRAFT: ComposerDraft = { text: "", chips: [], quotes: [] };

export function isEmptyDraft(draft: ComposerDraft): boolean {
  return draft.text.trim().length === 0 && draft.quotes.length === 0;
}

/** Every element picked on the page this composer knows of (ADR 0083 §4):
 *  the ones it placed and the ones the record's messages carry, by line. */
export function knownPicksOf(
  placed: ReadonlyMap<string, PagePick>,
  record: TerminalRecord,
): PagePick[] {
  const all = new Map(placed);
  for (const b of record) {
    if (b.kind !== "user") continue;
    for (const p of b.picks ?? []) all.set(p.line, p);
  }
  return [...all.values()];
}

/** A picked element's chip label: the element in the session's words, as
 *  Herta reads it (`按钮「Sign in」`). */
export const pickLabelIn =
  (lang: "zh" | "en") =>
  (pick: PagePick): string =>
    pageElementWords(pick.element, lang);

/** `draft` with a message that was waiting put back in front of it, its
 *  quotes and picked elements as chips: where Stop puts a held message (ADR
 *  0063 §1.9). A null message leaves the draft as it is. */
export function withReturned(
  draft: ComposerDraft,
  message: string | null,
  picks: readonly PagePick[],
  lang: "zh" | "en",
): ComposerDraft {
  if (message === null) return draft;
  const { quotes, rest } = quotesBack(message);
  const back = chipifyPicks(rest, picks, pickLabelIn(lang));
  const typed = draft.text.trim().length > 0;
  return {
    text:
      back.text.length === 0
        ? draft.text
        : typed
          ? `${back.text}\n\n${draft.text}`
          : back.text,
    chips: [...back.chips, ...(typed ? draft.chips : [])],
    quotes: [...quotes, ...draft.quotes],
  };
}
