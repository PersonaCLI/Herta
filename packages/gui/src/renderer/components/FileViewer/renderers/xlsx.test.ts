import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Cell,
  columnLetters,
  openWorkbook,
  PartTooLargeError,
  type SheetBatch,
  type Workbook,
} from "@herta/app-server/spreadsheet";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { GridData } from "./GridView.js";
import {
  MAX_SHEET_COLS,
  MAX_SHEET_ROWS,
  SheetReading,
  type SheetState,
} from "./xlsx.js";

// import.meta.dirname, not a file URL: under the jsdom environment
// import.meta.url is the page's origin, which readFileSync refuses.
const fixture = new Uint8Array(
  readFileSync(join(import.meta.dirname, "__fixtures__", "fixture.xlsx")),
);

/** To its end, as a tab left open reads it. */
function toEnd(reading: SheetReading): SheetState {
  let state = reading.read(50);
  while (state.kind === "reading") state = reading.read(50);
  return state;
}

function gridOf(book: Workbook, sheet: number): GridData {
  const ref = book.sheets[sheet];
  if (ref === undefined) throw new Error("no such sheet");
  const state = toEnd(new SheetReading(book, ref));
  if (state.kind !== "read") throw new Error(`the sheet is ${state.kind}`);
  return state.grid;
}

function open(bytes: Uint8Array): Workbook {
  const book = openWorkbook(bytes);
  if (book === null) throw new Error("not a workbook");
  return book;
}

const textsOf = (grid: GridData, row: number): (string | undefined)[] =>
  Array.from(grid.rows[row] ?? [], (c) => (c as Cell | undefined)?.text);

describe("a sheet for the grid (ADR 0054 §4) — an openpyxl-written workbook", () => {
  const book = open(fixture);
  const sales = gridOf(book, 0);

  it("lists the sheets in workbook order, empty ones included", () => {
    expect(book.sheets.map((s) => s.name)).toEqual(["Sales", "Empty", "Wide"]);
    expect(gridOf(book, 1).rowCount).toBe(0);
    const wide = gridOf(book, 2);
    expect([wide.rowCount, wide.colCount]).toEqual([3, 30]);
    expect(textsOf(wide, 2)[29]).toBe("r3c30");
  });

  it("reads shared strings (CJK included), numbers without float noise, booleans, and dates by style", () => {
    expect(textsOf(sales, 0)).toEqual([
      "Region",
      "Units",
      "Price",
      "Date",
      "Ok",
      "Note",
    ]);
    expect(textsOf(sales, 1)).toEqual([
      "North",
      "12",
      "3.5",
      "2026-09-03",
      "TRUE",
      "plain",
    ]);
    // 0.1 + 0.2 — no 0.30000000000000004
    expect(textsOf(sales, 2)).toEqual([
      "South 南区",
      expect.any(String),
      "0.3",
      "2026-01-02 13:45:00",
      "FALSE",
      "mixed 中文",
    ]);
    expect(textsOf(sales, 3).slice(1, 4)).toEqual([
      "1000000",
      "1234567.891",
      "1999-12-31",
    ]);
    const types = Array.from(
      sales.rows[1] ?? [],
      (c) => (c as Cell | undefined)?.type,
    );
    expect(types).toEqual(["s", "n", "n", "d", "b", "s"]);
  });

  it("a formula without a cached value shows nothing rather than the formula text", () => {
    expect(textsOf(sales, 4)[1] ?? "").toBe("");
  });

  it("custom number formats: a percent is a number, a date format is a date, a time format is a time", () => {
    expect(textsOf(sales, 7).slice(3, 6)).toEqual([
      "0.5",
      "2023-03-15",
      "18:00:00",
    ]);
  });

  it("a merged range shows its anchor's value; column widths come in pixels", () => {
    expect(textsOf(sales, 6)[0]).toBe("merged title");
    expect(sales.colWidths?.[0]).toBe(18 * 7 + 5);
    expect(sales.colWidths?.[5]).toBe(30 * 7 + 5);
    expect(sales.colWidths?.[1]).toBeUndefined();
  });
});

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A workbook of one sheet of the given rows. */
function bookOf(rows: string): Workbook {
  return open(
    zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook xmlns:r="${R}"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
      ),
    }),
  );
}

const rowsUpTo = (n: number): string =>
  Array.from(
    { length: n },
    (_, r) => `<row r="${r + 1}"><c r="A${r + 1}"><v>${r * 7919}</v></c></row>`,
  ).join("");

describe("a sheet for the grid — its bounds and its turns", () => {
  it("stops at the first row past the cap that holds something, and says so", () => {
    const grid = gridOf(bookOf(rowsUpTo(MAX_SHEET_ROWS + 3)), 0);
    expect([grid.rowCount, grid.rowsCapped]).toEqual([MAX_SHEET_ROWS, true]);
    // Rows that are only dressed, as Excel writes them to the sheet's end.
    const dressed = gridOf(
      bookOf(
        `${rowsUpTo(2)}<row r="${MAX_SHEET_ROWS + 9}" s="1"><c r="A${MAX_SHEET_ROWS + 9}" s="1"/></row>`,
      ),
      0,
    );
    expect([dressed.rowCount, dressed.rowsCapped]).toEqual([2, false]);
  });

  it("stops at the last column of the cap, and says so", () => {
    const cells = Array.from(
      { length: MAX_SHEET_COLS + 2 },
      (_, c) => `<c r="${columnLetters(c)}1"><v>${c}</v></c>`,
    ).join("");
    const grid = gridOf(bookOf(`<row r="1">${cells}</row>`), 0);
    expect([grid.colCount, grid.colsCapped]).toEqual([MAX_SHEET_COLS, true]);
  });

  it("a turn takes a little and the next goes on from there", () => {
    const book = bookOf(rowsUpTo(MAX_SHEET_ROWS));
    const sheet = book.sheets[0];
    if (sheet === undefined) throw new Error("no sheet");
    const reading = new SheetReading(book, sheet);
    const counts: number[] = [];
    let state = reading.read(0);
    while (state.kind === "reading") {
      counts.push(state.grid.rowCount);
      state = reading.read(0);
    }
    expect(counts.length).toBeGreaterThan(2);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    expect(state.kind === "read" && state.grid.rowCount).toBe(MAX_SHEET_ROWS);
    // Read, it stays read.
    expect(reading.read(0)).toEqual(state);
  });

  it("a part that is damaged, or too large, says which", () => {
    const failing = (err: Error): Workbook => ({
      sheets: [{ name: "A", part: "a.xml", hidden: false }],
      // biome-ignore lint/correctness/useYield: it fails before its first batch.
      *rowsOf(): Generator<SheetBatch, void, void> {
        throw err;
      },
    });
    const state = (book: Workbook): SheetState => {
      const sheet = book.sheets[0];
      if (sheet === undefined) throw new Error("no sheet");
      return toEnd(new SheetReading(book, sheet));
    };
    expect(state(failing(new Error("damaged zip: a.xml")))).toEqual({
      kind: "failed",
    });
    expect(state(failing(new PartTooLargeError("a.xml")))).toEqual({
      kind: "too_large",
    });
  });
});
