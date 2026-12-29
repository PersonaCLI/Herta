import type { PageMarkerLang } from "@herta/core";
import {
  cleanOutlineTitle,
  type ExtractedDocument,
  MAX_OUTLINE_ENTRIES,
  type OutlineEntry,
} from "../extracted-document.js";
import {
  openWorkbook,
  type SheetRef,
  type SheetRow,
  type Workbook,
} from "./spreadsheet.js";

/**
 * A workbook as text (ADR 0038 amendment 2026-12-29): a line a row, a tab
 * between two cells, each sheet under a line of its own that names it.
 *
 * Blank rows stand as blank lines, so the k-th line under a sheet's name is
 * the sheet's row k and a cell can be cited. A long run of them is one line
 * that says which rows it stands for, and the count goes on from there.
 */

/** Past this the text is not taken and the file is what there is to read: a
 *  part of a table would pass for all of it (ADR 0033's rule), and 板砖 has
 *  better ways into a million rows than their text. */
export const MAX_WORKBOOK_TEXT_CHARS = 10_000_000;

/** A run of blank rows longer than this is one line. */
const MAX_BLANK_LINES = 20;

export function sheetMarkerShape(lang: PageMarkerLang): string {
  return lang === "en" ? "── sheet N: name ──" : "── 工作表 N：名称 ──";
}

function sheetMarkerLine(
  n: number,
  sheet: SheetRef,
  lang: PageMarkerLang,
): string {
  const name = sheet.name.replace(/\s+/g, " ");
  if (lang === "en")
    return `── sheet ${n}: ${name}${sheet.hidden ? " (hidden)" : ""} ──`;
  return `── 工作表 ${n}：${name}${sheet.hidden ? "（隐藏）" : ""} ──`;
}

function blankRowsLine(from: number, to: number, lang: PageMarkerLang): string {
  return lang === "en"
    ? `(rows ${from}–${to} are blank)`
    : `（第 ${from}–${to} 行为空）`;
}

/** A row on one line. What broke lines inside a cell is a space here, and
 *  the empty cells after the last one are not written. */
function lineOf(row: SheetRow): string {
  const cells: string[] = [];
  let filled = 0;
  for (let c = 0; c < row.cells.length; c += 1) {
    const cell = row.cells[c];
    const text =
      cell === undefined
        ? ""
        : cell.formula !== undefined
          ? `=${cell.formula}`
          : cell.text;
    const clean = /[\t\r\n]/.test(text)
      ? text.replace(/[\t\r\n]+/g, " ").trim()
      : text;
    cells.push(clean);
    if (clean.trim().length > 0) filled = cells.length;
  }
  return cells.slice(0, filled).join("\t");
}

export function extractWorkbookText(
  bytes: Uint8Array,
  opts: {
    readonly lang: PageMarkerLang;
    /** Between two batches of rows: whoever waits on this thread hears that
     *  it is still at work. */
    readonly onStep?: () => void;
    readonly maxChars?: number;
  },
): ExtractedDocument {
  const book: Workbook | null = openWorkbook(bytes);
  if (book === null) return { ok: false, reason: "unsupported" };
  const maxChars = opts.maxChars ?? MAX_WORKBOOK_TEXT_CHARS;
  const sheets = book.sheets.length;
  const lines: string[] = [];
  const outline: OutlineEntry[] = [];
  let chars = 0;
  let filledRows = 0;
  const push = (line: string): void => {
    lines.push(line);
    chars += line.length + 1;
  };
  for (const [i, sheet] of book.sheets.entries()) {
    if (i > 0) push("");
    if (outline.length < MAX_OUTLINE_ENTRIES)
      outline.push({
        level: 1,
        title: cleanOutlineTitle(sheet.name),
        line: lines.length + 1,
      });
    push(sheetMarkerLine(i + 1, sheet, opts.lang));
    // The sheet's row that the next line stands for, from 0.
    let next = 0;
    for (const batch of book.rowsOf(sheet)) {
      opts.onStep?.();
      for (const row of batch.rows) {
        const line = lineOf(row);
        if (line.length === 0) continue;
        if (row.index - next > MAX_BLANK_LINES) {
          push(blankRowsLine(next + 1, row.index, opts.lang));
        } else {
          for (; next < row.index; next += 1) push("");
        }
        push(line);
        next = row.index + 1;
        filledRows += 1;
      }
      if (chars > maxChars) return { ok: false, reason: "too_large", sheets };
    }
  }
  if (filledRows === 0) return { ok: false, reason: "empty", sheets };
  return {
    ok: true,
    text: lines.join("\n"),
    sheets,
    // One sheet needs no list of sheets.
    ...(outline.length > 1 ? { outline } : {}),
  };
}
