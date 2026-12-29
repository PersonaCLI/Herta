import { describe, expect, it } from "vitest";
import {
  gridXml,
  makePackage,
  makeWorkbook,
} from "../testing/office-fixtures.js";
import {
  columnIndex,
  columnLetters,
  dateKindOfFormat,
  formatNumber,
  formatSerial,
  openWorkbook,
  type SheetBatch,
  type SheetRow,
  type Workbook,
} from "./spreadsheet.js";

/**
 * The one sheet reader (ADR 0038 and 0054 amendments 2026-12-29). What the
 * ingest makes of it is `sheet-text.test.ts`'s, what the viewer does the
 * viewer's own.
 */

function open(bytes: Uint8Array): Workbook {
  const book = openWorkbook(bytes);
  if (book === null) throw new Error("not a workbook");
  return book;
}

function rowsOf(book: Workbook, sheet = 0, columns?: number): SheetRow[] {
  const ref = book.sheets[sheet];
  if (ref === undefined) throw new Error("no such sheet");
  const batches = book.rowsOf(ref, columns === undefined ? {} : { columns });
  return [...batches].flatMap((b) => b.rows);
}

const words = (rows: readonly SheetRow[]): (string | undefined)[][] =>
  rows.map((r) => Array.from(r.cells, (c) => c?.text));

describe("what a cell says", () => {
  it("column letters both ways", () => {
    expect([0, 25, 26, 701, 702].map(columnLetters)).toEqual([
      "A",
      "Z",
      "AA",
      "ZZ",
      "AAA",
    ]);
    expect(["A", "zz", "AA", "A1", ""].map(columnIndex)).toEqual([
      0, 701, 26, -1, -1,
    ]);
  });

  it("a format is a date by its letters outside quotes, brackets and escapes", () => {
    for (const [code, kind] of [
      ["yyyy-mm-dd", "date"],
      ['yyyy"年"m"月"d"日"', "date"],
      ["[$-409]mmm d, yyyy", "date"],
      ["h:mm:ss", "time"],
      ["yyyy-mm-dd h:mm", "datetime"],
      ["[h]:mm:ss", "elapsed"],
      ["0.00%", null],
      ["#,##0.00", null],
      ["General", null],
      ['"Day: "0', null],
      ["[Red]0.0", null],
      ["@", null],
    ] as const) {
      expect(dateKindOfFormat(code), code).toBe(kind);
    }
  });

  it("the styles Excel offers for a date end in a section for text, and are dates", () => {
    for (const [code, kind] of [
      ["yyyy/m/d;@", "date"],
      ["m/d/yyyy;@", "date"],
      ['yyyy"年"m"月"d"日";@', "date"],
      ['[DBNum1][$-804]yyyy"年"m"月"d"日";@', "date"],
      ["[$-804]aaaa;@", "date"],
      ["[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy", "date"],
      ["yyyy/m/d\\ h:mm;@", "datetime"],
      ["[$-409]h:mm:ss\\ AM/PM;@", "time"],
      ["[h]:mm:ss;@", "elapsed"],
      // A date in a later section only is not what the number is.
      ["0.00;yyyy/m/d", null],
      ["@", null],
    ] as const) {
      expect(dateKindOfFormat(code), code).toBe(kind);
    }
  });

  it("a character written as `_x000D_` is that character, in every place a text stands", () => {
    const xml =
      '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c>' +
      '<c r="B1" t="inlineStr"><is><t>a_x0009_b</t></is></c>' +
      '<c r="C1" t="str"><f>A1</f><v>c_x000D_d_x0000_</v></c>' +
      // An underscore of the text's own, and one that starts nothing.
      '<c r="D1" t="inlineStr"><is><t>_x005F_x000D_ my_x_axis</t></is></c></row></sheetData>';
    const strings = "<si><t>第一行_x000D_\n第二行</t></si>";
    const book = open(makeWorkbook({ sheets: [{ name: "A", xml }], strings }));
    expect(words(rowsOf(book))).toEqual([
      ["第一行\n第二行", "a\tb", "c\nd", "_x000D_ my_x_axis"],
    ]);
  });

  it("a serial number is the day or the time it stands for, on both epochs", () => {
    expect(formatSerial(45000, "date", false)).toBe("2023-03-15");
    expect(formatSerial(45000.5, "datetime", false)).toBe(
      "2023-03-15 12:00:00",
    );
    expect(formatSerial(0.75, "time", false)).toBe("18:00:00");
    expect(formatSerial(1.5, "elapsed", false)).toBe("36:00:00");
    expect(formatSerial(1, "date", true)).toBe("1904-01-02");
    // Past the calendar's end the number says more than "Invalid Date".
    expect(formatSerial(1e12, "date", false)).toBe("1000000000000");
  });

  it("a number has no float noise", () => {
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(1234567.891)).toBe("1234567.891");
    expect(formatNumber(1e21)).toBe("1e+21");
  });

  it("the workbook's own epoch and formats decide what a number is", () => {
    const xml =
      '<sheetData><row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>0.5</v></c><c r="C1" s="0"><v>1</v></c></row></sheetData>';
    const styles =
      '<numFmts><numFmt numFmtId="164" formatCode="yyyy/m/d"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs>';
    const sheets = [{ name: "A", xml }];
    expect(words(rowsOf(open(makeWorkbook({ sheets, styles }))))).toEqual([
      ["1899-12-31", "12:00:00", "1"],
    ]);
    expect(
      words(rowsOf(open(makeWorkbook({ sheets, styles, date1904: true })))),
    ).toEqual([["1904-01-02", "12:00:00", "1"]]);
  });
});

describe("a sheet, a batch of rows at a time", () => {
  const long = (rows: number): string =>
    gridXml(
      Array.from({ length: rows }, (_, r) => [r * 7919, `row ${r * 104_729}`]),
    );

  it("a reader stops where it has enough, and nothing after that is read", () => {
    const book = open(
      makeWorkbook({ sheets: [{ name: "A", xml: long(50_000) }] }),
    );
    const sheet = book.sheets[0];
    if (sheet === undefined) throw new Error("no sheet");
    const batches: SheetBatch[] = [];
    let rows = 0;
    for (const batch of book.rowsOf(sheet)) {
      batches.push(batch);
      rows += batch.rows.length;
      if (rows >= 100) break;
    }
    expect(rows).toBeLessThan(5_000);
    // Whole rows only, none lost at a seam between two pieces.
    const all = rowsOf(book);
    expect(all).toHaveLength(50_000);
    expect(all.every((r, i) => r.index === i && r.cells.length === 2)).toBe(
      true,
    );
  });

  it("the strings are read once, for whichever sheet comes first, and a sheet left half way does not stop them", () => {
    const strings = Array.from(
      { length: 60_000 },
      (_, i) => `<si><t>条目 ${i * 7919}</t></si>`,
    ).join("");
    const cell = (n: number): string =>
      `<sheetData><row r="1"><c r="A1" t="s"><v>${n}</v></c></row></sheetData>`;
    const book = open(
      makeWorkbook({
        sheets: [
          { name: "A", xml: cell(1) },
          { name: "B", xml: cell(59_999) },
        ],
        strings,
      }),
    );
    const [a, b] = book.sheets;
    if (a === undefined || b === undefined) throw new Error("no sheets");
    // The first sheet's reader is left while the strings are being read.
    const first = book.rowsOf(a);
    expect(first.next().value).toEqual({ rows: [] });
    first.return();
    expect(words(rowsOf(book, 1))).toEqual([[`条目 ${59_999 * 7919}`]]);
    // Nothing is waited for again.
    const again = book.rowsOf(a).next();
    expect(again.done).toBe(false);
    expect(words((again.value as SheetBatch).rows)).toEqual([["条目 7919"]]);
  });

  it("no more columns than asked for, and says when something was left out", () => {
    const xml =
      '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="C1"><v>3</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="C2" s="4"/></row></sheetData>';
    const rows = rowsOf(
      open(makeWorkbook({ sheets: [{ name: "A", xml }] })),
      0,
      2,
    );
    expect(words(rows)).toEqual([["1"], ["1"]]);
    // A cell that is only dressed is nothing left out.
    expect(rows.map((r) => r.cut)).toEqual([true, false]);
  });

  it("widths come where the rows begin; what names no cell is placed by its order", () => {
    const xml =
      '<cols><col min="1" max="2" width="18"/><col min="4" max="4" width="30.5"/></cols><sheetData><row><c><v>1</v></c><c><v>2</v></c></row><row r="5"><c r="B5"><v>3</v></c><c><v>4</v></c></row><row><c><v>5</v></c></row></sheetData>';
    const book = open(makeWorkbook({ sheets: [{ name: "A", xml }] }));
    const sheet = book.sheets[0];
    if (sheet === undefined) throw new Error("no sheet");
    const batches = [...book.rowsOf(sheet)];
    expect(batches.find((b) => b.widths !== undefined)?.widths).toEqual([
      18,
      18,
      undefined,
      30.5,
    ]);
    const rows = batches.flatMap((b) => b.rows);
    expect(rows.map((r) => r.index)).toEqual([0, 4, 5]);
    expect(words(rows)).toEqual([["1", "2"], [undefined, "3", "4"], ["5"]]);
  });

  it("a workbook under another prefix, and one whose list of parts is absolute, read the same", () => {
    const R =
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const book = open(
      makePackage({
        "xl/workbook.xml": `<x:workbook xmlns:x="urn:m" xmlns:rel="${R}"><x:sheets><x:sheet name="A &amp; B" sheetId="1" rel:id="rId1"/></x:sheets></x:workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${R}/worksheet" Target="/xl/worksheets/s.xml"/></Relationships>`,
        "xl/worksheets/s.xml":
          '<x:worksheet xmlns:x="urn:m"><x:sheetData><x:row r="1"><x:c r="A1" t="str"><x:f>B1</x:f><x:v>a &lt; b</x:v></x:c></x:row></x:sheetData></x:worksheet>',
      }),
    );
    expect(book.sheets.map((s) => s.name)).toEqual(["A & B"]);
    expect(words(rowsOf(book))).toEqual([["a < b"]]);
  });

  it("a ZIP that is no workbook is null, and bytes that are no ZIP throw", () => {
    expect(openWorkbook(makePackage({ "hello.txt": "hi" }))).toBeNull();
    expect(() => openWorkbook(new Uint8Array([1, 2, 3]))).toThrow();
  });
});
