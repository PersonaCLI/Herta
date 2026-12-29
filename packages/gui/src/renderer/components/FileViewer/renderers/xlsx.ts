import {
  type Cell,
  PartTooLargeError,
  type SheetBatch,
  type SheetRef,
  type Workbook,
} from "@herta/app-server/spreadsheet";
import type { GridData } from "./GridView.js";

/**
 * A sheet for the grid, read a few milliseconds at a time (ADR 0054 §4,
 * amended 2026-12-29). The reading itself is the shared one of
 * `@herta/app-server/spreadsheet`, so a cell says here what Herta was told it
 * says; this is the grid's side of it: the caps, the widths in pixels, and
 * the turns it takes on the window's thread.
 *
 * Bounded in rows and columns, so a million-row export shows its head and
 * says so.
 */
export const MAX_SHEET_ROWS = 10_000;
export const MAX_SHEET_COLS = 256;

export type SheetState =
  /** `grid` is what has been read; more is to come. */
  | { readonly kind: "reading"; readonly grid: GridData }
  | { readonly kind: "read"; readonly grid: GridData }
  | { readonly kind: "too_large" }
  | { readonly kind: "failed" };

/** Excel column width (character units) → px, the common approximation. */
function widthToPx(chars: number): number {
  return Math.round(chars * 7 + 5);
}

/** One sheet's reading. Left when its tab is left, and gone on with when the
 *  tab is opened again. */
export class SheetReading {
  private readonly batches: Generator<SheetBatch, void, void>;
  private readonly rows: (readonly (Cell | undefined)[])[] = [];
  private colCount = 0;
  private colWidths: readonly (number | undefined)[] = [];
  private rowsCapped = false;
  private colsCapped = false;
  private ended: "read" | "too_large" | "failed" | null = null;

  constructor(book: Workbook, sheet: SheetRef) {
    this.batches = book.rowsOf(sheet, { columns: MAX_SHEET_COLS });
  }

  /** Go on for about `ms`, one batch at the least. */
  read(ms: number): SheetState {
    const until = performance.now() + ms;
    try {
      while (this.ended === null) {
        const next = this.batches.next();
        if (next.done === true) this.ended = "read";
        else this.take(next.value);
        if (performance.now() >= until) break;
      }
    } catch (err) {
      this.ended = err instanceof PartTooLargeError ? "too_large" : "failed";
    }
    if (this.ended === "too_large" || this.ended === "failed")
      return { kind: this.ended };
    return {
      kind: this.ended ?? "reading",
      grid: {
        rows: this.rows,
        rowCount: this.rows.length,
        colCount: this.colCount,
        colWidths: this.colWidths,
        rowsCapped: this.rowsCapped,
        colsCapped: this.colsCapped,
      },
    };
  }

  private take(batch: SheetBatch): void {
    if (batch.widths !== undefined)
      this.colWidths = batch.widths.map((w) =>
        w === undefined ? undefined : widthToPx(w),
      );
    for (const row of batch.rows) {
      if (row.cut) this.colsCapped = true;
      // A row that is only dressed holds nothing, past the cap or before it.
      if (row.cells.length === 0) continue;
      if (row.index >= MAX_SHEET_ROWS) {
        this.rowsCapped = true;
        this.ended = "read";
        return;
      }
      this.rows[row.index] = row.cells;
      if (row.cells.length > this.colCount) this.colCount = row.cells.length;
    }
  }
}
