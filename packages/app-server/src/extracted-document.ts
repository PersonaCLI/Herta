import type { PdfPicture } from "./pdf-pictures.js";

/**
 * What reading a document gives, whatever the format (ADR 0038): its text,
 * or why there is none. Apart from the readers, so that each of them and
 * their caller can name it without naming each other.
 */

/**
 * One entry of a document's own outline (2026-08-23): a PDF bookmark, a Word
 * heading, a workbook's sheet, a slide's title. `line` is where it starts in
 * the EXTRACTED text (for a PDF and a deck, the page marker's line, since a
 * bookmark points at a page and not at a line), so 板砖 can `sed -n` straight
 * to it. Deterministic: read from the file's structure, never inferred from
 * its prose, so an absent outline is a fact about the document.
 */
export interface OutlineEntry {
  /** 1-based nesting depth. */
  readonly level: number;
  readonly title: string;
  /** PDF and deck only; 1-based. */
  readonly page?: number;
  /** 1-based line in the extracted text. */
  readonly line: number;
}

export type ExtractedDocument =
  | {
      readonly ok: true;
      readonly text: string;
      /** A PDF's pages, a deck's slides. */
      readonly pages?: number;
      /** A workbook's sheets. */
      readonly sheets?: number;
      /** Present only when the document carries one (see OutlineEntry). */
      readonly outline?: readonly OutlineEntry[];
      /** PDF only, when `pictures` was asked for and the document draws any:
       *  the pictures, each standing in `text` as its `pictureToken` line. */
      readonly pictures?: readonly PdfPicture[];
    }
  | {
      readonly ok: false;
      readonly reason:
        | "empty"
        | "encrypted"
        | "too_many_pages"
        /** More text than is worth taking, or a part no reader would hold. */
        | "too_large"
        | "unsupported"
        | "parse_error";
      /** When the document opened far enough to count. */
      readonly pages?: number;
      readonly sheets?: number;
    };

/** Outline ceiling, entries and depth. A textbook's bookmarks run to a few
 *  hundred; past this the sidecar stops being a map and becomes a second
 *  document. Depth 4 keeps chapter/section/subsection/item; deeper bookmark
 *  trees are index-grade detail 板砖 finds faster by grep. */
export const MAX_OUTLINE_ENTRIES = 400;
export const MAX_OUTLINE_DEPTH = 4;
const MAX_OUTLINE_TITLE_CHARS = 120;

/** Many at the end of a list. `push(...many)` hands each over as an argument,
 *  and a couple of hundred thousand of those overflow the stack. */
export function append<T>(to: T[], many: readonly T[]): void {
  for (const one of many) to.push(one);
}

export function cleanOutlineTitle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_OUTLINE_TITLE_CHARS);
}
