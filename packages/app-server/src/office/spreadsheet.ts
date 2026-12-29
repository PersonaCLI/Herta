import { mainPartOf, relationshipsOf, targetOfType } from "./package.js";
import {
  decodeXmlText,
  localName,
  relationshipAttr,
  unescapeOfficeText,
  walkXml,
  xmlAttr,
} from "./xml.js";
import { openZip, partText, partTextPieces } from "./zip.js";

/**
 * The one reader of a workbook (ADR 0038 and 0054 amendments 2026-12-29):
 * the ingest writes its cells out as text, and the viewer draws them. So the
 * two agree on what a cell says.
 *
 * Sheet order and names, cell values, shared and inline strings, formulas'
 * stored results, booleans, errors, and the one question of format that
 * changes what a number MEANS: is it a date, a time or a length of time.
 * Fonts, fills and borders are the spreadsheet's dress, not its content.
 *
 * A sheet comes a batch of rows at a time, inflated and scanned as it goes,
 * so a reader stops where it has enough, and the desktop's window gives its
 * thread back between two batches. The big parts are scanned with patterns
 * over their XML: the grammar is narrow and regular (rows of cells of one
 * value), which is what makes that honest here.
 *
 * No DOM and nothing of Node: the window runs this module too.
 */
export type CellType = "n" | "s" | "b" | "e" | "d" | "t";

export interface Cell {
  /** As it is shown. */
  readonly text: string;
  readonly type: CellType;
  /** Of a formula its writer never worked out, which has no value to show:
   *  the formula. `text` is then empty. */
  readonly formula?: string;
}

export interface SheetRow {
  /** 0-based. */
  readonly index: number;
  /** By column; a cell with nothing in it is a hole. */
  readonly cells: readonly (Cell | undefined)[];
  /** Cells past the asked-for columns were left out. */
  readonly cut: boolean;
}

export interface SheetBatch {
  readonly rows: readonly SheetRow[];
  /** Column widths in characters, by column; on the batch where the sheet's
   *  rows begin. */
  readonly widths?: readonly (number | undefined)[];
}

export interface SheetRef {
  readonly name: string;
  readonly part: string;
  /** Not on Excel's own tabs, and still the workbook's content. */
  readonly hidden: boolean;
}

export interface Workbook {
  readonly sheets: readonly SheetRef[];
  /**
   * A sheet's rows, in the order of the file. The first sheet read also
   * reads what every sheet needs (the strings, the formats); those steps
   * bring empty batches, and a later sheet goes on from where they stopped.
   */
  rowsOf(
    sheet: SheetRef,
    opts?: { readonly columns?: number },
  ): Generator<SheetBatch, void, void>;
}

/** What a workbook's own page, a list of sheets, may take. */
const MAX_WORKBOOK_BYTES = 32 * 1024 * 1024;
/** The string table is kept whole while the workbook is read. */
const MAX_STRINGS_BYTES = 128 * 1024 * 1024;
/** A sheet is not kept: this bounds the time one takes, not the memory. */
const MAX_SHEET_BYTES = 512 * 1024 * 1024;

/** As many columns as Excel has. */
const MAX_COLUMNS = 16_384;

const NO_ROWS: SheetBatch = { rows: [] };

/** `A` → 0, `Z` → 25, `AA` → 26; -1 for anything but letters. */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    const v = ch.charCodeAt(0) - 64;
    if (v < 1 || v > 26) return -1;
    n = n * 26 + v;
  }
  return n - 1;
}

/** 0 → `A`, 25 → `Z`, 26 → `AA`. */
export function columnLetters(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** The column of a cell's reference (`AB12` → 27), -1 when it has none. */
function columnOfRef(ref: string): number {
  let i = 0;
  while (i < ref.length && !isDigit(ref.charCodeAt(i))) i += 1;
  return i === 0 ? -1 : columnIndex(ref.slice(0, i));
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

// ---- number formats ---------------------------------------------------------

/** `elapsed` is a length of time (`[h]:mm`), which runs past 24 hours. */
type DateKind = "date" | "time" | "datetime" | "elapsed" | null;

/** Built-in formats that are dates (ECMA-376 §18.8.30). 27–36 and 50–58 are
 *  the East Asian ones. */
const BUILTIN_DATE_IDS = new Set([
  14, 15, 16, 17, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56,
  57, 58,
]);
const BUILTIN_TIME_IDS = new Set([18, 19, 20, 21, 32, 33, 45, 47]);
const BUILTIN_DATETIME_ID = 22;
const BUILTIN_ELAPSED_ID = 46;

/** Judge a custom format code: date letters outside quotes, brackets and
 *  escapes mean a date; hours, minutes and seconds only, a time. Its first
 *  section alone says so: Excel ends its own date styles with one for text
 *  (`yyyy/m/d;@`). */
export function dateKindOfFormat(code: string): DateKind {
  const [bare = ""] = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/_./g, "")
    .replace(/\*./g, "")
    .toLowerCase()
    .split(";");
  if (/\[(?:h+|m+|s+)\]/.test(bare)) return "elapsed";
  const stripped = bare.replace(/\[[^\]]*\]/g, "");
  if (stripped === "general" || stripped.includes("@")) return null;
  // `m` is a month beside d/y and a minute beside h/s; alone it is a month.
  // `aaa` is the day of the week in the East Asian styles.
  const dayYear = /[dy]|aaa/.test(stripped);
  const hourSec = /[hs]/.test(stripped);
  const month = /(^|[^a])m/.test(stripped);
  if (dayYear && hourSec) return "datetime";
  if (dayYear) return "date";
  if (hourSec) return "time";
  if (month) return "date";
  return null;
}

function pad(n: number, w = 2): string {
  return String(n).padStart(w, "0");
}

/** Excel's serial number of days as it is shown. `date1904` selects the Mac
 *  epoch. */
export function formatSerial(
  serial: number,
  kind: Exclude<DateKind, null>,
  date1904: boolean,
): string {
  if (kind === "elapsed") {
    const seconds = Math.round(Math.abs(serial) * 86_400);
    const sign = serial < 0 ? "-" : "";
    return `${sign}${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  }
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const ms = epoch + serial * 86_400_000;
  const d = new Date(Math.round(ms / 1000) * 1000);
  // Past the calendar's end: the number says more than "Invalid Date".
  if (Number.isNaN(d.getTime())) return formatNumber(serial);
  const ymd = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const hms = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  // A number below 1 is a time of day, whatever its format calls it.
  if (kind === "time" || (kind === "date" && serial > 0 && serial < 1))
    return hms;
  return kind === "date" ? ymd : `${ymd} ${hms}`;
}

/** A number as the grid shows it: no float noise, no exponent for the
 *  common magnitudes. */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  return Number(n.toPrecision(15)).toString();
}

/** Per cell format, what kind of date it is, if any. */
function dateKindsOf(xml: string): readonly DateKind[] {
  const codes = new Map<number, string>();
  const ids: number[] = [];
  let inCells = false;
  walkXml(xml, {
    open(tag, attrs) {
      const name = localName(tag);
      if (name === "numFmt") {
        const code = xmlAttr(attrs, "formatCode");
        if (code !== undefined)
          codes.set(Number(xmlAttr(attrs, "numFmtId")), code);
      } else if (name === "cellXfs") inCells = true;
      else if (name === "xf" && inCells)
        ids.push(Number(xmlAttr(attrs, "numFmtId") ?? 0));
    },
    close(tag) {
      if (localName(tag) === "cellXfs") inCells = false;
    },
    text() {},
  });
  return ids.map((id) => {
    const code = codes.get(id);
    if (code !== undefined) return dateKindOfFormat(code);
    if (id === BUILTIN_DATETIME_ID) return "datetime";
    if (id === BUILTIN_ELAPSED_ID) return "elapsed";
    if (BUILTIN_TIME_IDS.has(id)) return "time";
    return BUILTIN_DATE_IDS.has(id) ? "date" : null;
  });
}

// ---- the scanner ------------------------------------------------------------

const RUBY_RE = /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g;
const TEXT_RE = /<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g;
const STRING_RE = /<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g;
const ROW_RE = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
const CELL_RE = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
const VALUE_RE = /<(?:\w+:)?v\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?v>)/;
const FORMULA_RE = /<(?:\w+:)?f\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?f>)/;
const INLINE_RE = /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/;
const COLUMN_RE = /<(?:\w+:)?col\b([^>]*?)\/?>/g;

/** Some exporters wrap a string in CDATA. */
function charactersOf(raw: string): string {
  if (!raw.includes("<![CDATA[")) return decodeXmlText(raw);
  return raw
    .split("<![CDATA[")
    .map((part, i) => {
      if (i === 0) return decodeXmlText(part);
      const end = part.indexOf("]]>");
      return end < 0
        ? part
        : part.slice(0, end) + decodeXmlText(part.slice(end + 3));
    })
    .join("");
}

/** The text of a string: its runs joined, the reading marks over East Asian
 *  characters left out. */
function richTextOf(inner: string): string {
  const plain = inner.includes("rPh") ? inner.replace(RUBY_RE, "") : inner;
  let s = "";
  for (const m of plain.matchAll(TEXT_RE)) s += charactersOf(m[1] ?? "");
  return unescapeOfficeText(s);
}

/**
 * Cut a part's text after the last whole element of one name, piece by
 * piece: yields text that holds whole elements only, or "" where a piece
 * ended none, and what is left at the end.
 */
function* wholeElements(
  pieces: Generator<string, void, void>,
  element: string,
): Generator<string, void, void> {
  let close = "";
  let waiting: string[] = [];
  // The end of what waits: a closing tag may stand across two pieces.
  let seam = "";
  for (const piece of pieces) {
    if (close === "") {
      // The first piece holds the root element, whose prefix the rest have.
      const root = /<([\w.-]+:)?[\w.-]+[\s>]/.exec(
        piece.replace(/^[\s\S]*?\?>/, ""),
      );
      close = `</${root?.[1] ?? ""}${element}>`;
    }
    const probe = seam + piece;
    const at = probe.lastIndexOf(close);
    if (at < 0) {
      waiting.push(piece);
      seam = probe.slice(-close.length);
      yield "";
      continue;
    }
    const cut = at + close.length - seam.length;
    waiting.push(piece.slice(0, cut));
    yield waiting.join("");
    const rest = piece.slice(cut);
    waiting = [rest];
    seam = rest.slice(-close.length);
  }
  yield waiting.join("");
}

interface CellContext {
  readonly strings: readonly string[];
  readonly dateKinds: readonly DateKind[];
  readonly date1904: boolean;
}

function readCell(
  attrs: string,
  inner: string,
  ctx: CellContext,
): Cell | undefined {
  const type = xmlAttr(attrs, "t") ?? "n";
  if (type === "inlineStr") {
    const is = INLINE_RE.exec(inner)?.[1];
    return is === undefined ? undefined : { text: richTextOf(is), type: "s" };
  }
  const raw = charactersOf(VALUE_RE.exec(inner)?.[1] ?? "");
  if (raw.length === 0) {
    // A formula its writer never worked out (openpyxl's shape): nothing to
    // show, and not "0".
    const formula = charactersOf(FORMULA_RE.exec(inner)?.[1] ?? "");
    return formula.length === 0 ? undefined : { text: "", type: "n", formula };
  }
  switch (type) {
    case "s":
      return { text: ctx.strings[Number(raw)] ?? "", type: "s" };
    case "str":
      return { text: unescapeOfficeText(raw), type: "s" };
    case "b":
      return { text: raw === "1" ? "TRUE" : "FALSE", type: "b" };
    case "e":
      return { text: raw, type: "e" };
    case "d":
      return { text: raw, type: "d" };
    default: {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { text: raw, type: "t" };
      const kind = ctx.dateKinds[Number(xmlAttr(attrs, "s") ?? -1)] ?? null;
      return kind === null
        ? { text: formatNumber(n), type: "n" }
        : { text: formatSerial(n, kind, ctx.date1904), type: "d" };
    }
  }
}

function widthsOf(head: string): readonly (number | undefined)[] {
  const widths: (number | undefined)[] = [];
  const from = /<(?:\w+:)?cols\b[^>]*>/.exec(head);
  if (from === null) return widths;
  for (const m of head.slice(from.index).matchAll(COLUMN_RE)) {
    const attrs = m[1] ?? "";
    const min = Number(xmlAttr(attrs, "min"));
    const max = Number(xmlAttr(attrs, "max"));
    const width = Number(xmlAttr(attrs, "width"));
    if (![min, max, width].every(Number.isFinite)) continue;
    // A width given to every column to the sheet's edge is common; no reader
    // here draws more than the first few hundred.
    for (let c = Math.max(1, min); c <= Math.min(max, 1024); c += 1)
      widths[c - 1] = width;
  }
  return widths;
}

function* sheetBatches(
  pieces: Generator<string, void, void>,
  ctx: CellContext,
  columns: number,
): Generator<SheetBatch, void, void> {
  let begun = false;
  let head = "";
  let nextRow = 0;
  for (const text of wholeElements(pieces, "row")) {
    let data = text;
    let widths: readonly (number | undefined)[] | undefined;
    if (!begun) {
      head += text;
      const start = /<(?:\w+:)?sheetData\b[^>]*>/.exec(head);
      if (start === null) {
        yield NO_ROWS;
        continue;
      }
      begun = true;
      widths = widthsOf(head.slice(0, start.index));
      data = head.slice(start.index + start[0].length);
      head = "";
    }
    const rows: SheetRow[] = [];
    for (const row of data.matchAll(ROW_RE)) {
      const attr = xmlAttr(row[1] ?? "", "r");
      const at = Number(attr);
      const index = attr !== undefined && at >= 1 ? at - 1 : nextRow;
      nextRow = index + 1;
      const cells: (Cell | undefined)[] = [];
      let cut = false;
      let nextColumn = 0;
      for (const c of (row[2] ?? "").matchAll(CELL_RE)) {
        const attrs = c[1] ?? "";
        const ref = xmlAttr(attrs, "r");
        const named = ref === undefined ? -1 : columnOfRef(ref);
        const column = named < 0 ? nextColumn : named;
        nextColumn = column + 1;
        if (column >= columns) {
          // A cell that is only dressed is nothing left out.
          if ((c[2] ?? "") === "") continue;
          cut = true;
          break;
        }
        const cell = readCell(attrs, c[2] ?? "", ctx);
        if (cell !== undefined) cells[column] = cell;
      }
      rows.push({ index, cells, cut });
    }
    yield widths === undefined ? { rows } : { rows, widths };
  }
}

// ---- the workbook -----------------------------------------------------------

/** Open a workbook. Null for a ZIP that is not one; throws for bytes that
 *  are not a whole ZIP. */
export function openWorkbook(bytes: Uint8Array): Workbook | null {
  const zip = openZip(bytes);
  const main = mainPartOf(zip, "xl/workbook.xml");
  if (main === null) return null;
  const rels = relationshipsOf(zip, main);
  const sheets: SheetRef[] = [];
  let date1904 = false;
  walkXml(partText(zip, main, MAX_WORKBOOK_BYTES) ?? "", {
    open(tag, attrs) {
      const name = localName(tag);
      if (name === "workbookPr") {
        const v = xmlAttr(attrs, "date1904");
        date1904 = v === "1" || v === "true";
      } else if (name === "sheet") {
        const rel = rels.get(relationshipAttr(attrs, "id") ?? "");
        // A chart on a sheet of its own has no cells.
        if (rel === undefined || rel.type !== "worksheet") return;
        const state = xmlAttr(attrs, "state");
        sheets.push({
          name: xmlAttr(attrs, "name") ?? `Sheet${sheets.length + 1}`,
          part: rel.target,
          hidden: state === "hidden" || state === "veryHidden",
        });
      }
    },
    close() {},
    text() {},
  });

  let ctx: CellContext | null = null;
  let loading: Generator<void, CellContext, void> | null = null;
  function* load(): Generator<void, CellContext, void> {
    const styles = targetOfType(rels, "styles");
    const dateKinds = dateKindsOf(
      styles === null ? "" : (partText(zip, styles, MAX_WORKBOOK_BYTES) ?? ""),
    );
    yield;
    const strings: string[] = [];
    const table = targetOfType(rels, "sharedStrings");
    if (table !== null) {
      const pieces = partTextPieces(zip, table, MAX_STRINGS_BYTES);
      for (const text of wholeElements(pieces, "si")) {
        for (const m of text.matchAll(STRING_RE))
          strings.push(richTextOf(m[1] ?? ""));
        yield;
      }
    }
    return { strings, dateKinds, date1904 };
  }

  return {
    sheets,
    *rowsOf(sheet, opts = {}) {
      while (ctx === null) {
        loading ??= load();
        // Stepped by hand: ending this generator must not end the one that
        // another sheet's reading goes on with.
        let step: IteratorResult<void, CellContext>;
        try {
          step = loading.next();
        } catch (err) {
          loading = null;
          throw err;
        }
        if (step.done === true) ctx = step.value;
        yield NO_ROWS;
      }
      yield* sheetBatches(
        partTextPieces(zip, sheet.part, MAX_SHEET_BYTES),
        ctx,
        Math.min(opts.columns ?? MAX_COLUMNS, MAX_COLUMNS),
      );
    },
  };
}

export { PartTooLargeError } from "./zip.js";
