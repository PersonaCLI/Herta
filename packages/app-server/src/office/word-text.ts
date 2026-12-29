import type { PageMarkerLang } from "@herta/core";
import {
  append,
  cleanOutlineTitle,
  type ExtractedDocument,
  MAX_OUTLINE_ENTRIES,
  type OutlineEntry,
} from "../extracted-document.js";
import { mainPartOf, relationshipsOf, targetOfType } from "./package.js";
import { EquationText } from "./word-equation.js";
import { WordNumbering } from "./word-numbering.js";
import { WordStyles } from "./word-styles.js";
import { symbolText } from "./word-symbol.js";
import { walkXml, xmlAttr } from "./xml.js";
import { openZip, partText } from "./zip.js";

/**
 * A Word document as text (ADR 0038 §3; amendment 2026-12-29).
 *
 * A line a paragraph, and a table's row on one line with a tab between two
 * cells. With it goes what Word writes on the page and the paragraphs only
 * point at: the numbers of its clauses, and its footnotes and endnotes, each
 * marked where it stands and written out at the end. Of what the file keeps
 * and the page does not show (deleted text, field codes, the copy of a text
 * box an older Word would draw) nothing is taken: a document with tracked
 * changes reads, and counts its clauses, as it would with all of them
 * accepted.
 */

const MAX_PART_BYTES = 128 * 1024 * 1024;

/** Elements whose whole content is left out. */
const SKIPPED: ReadonlySet<string> = new Set([
  "mc:Fallback",
  // Text a tracked change took away, or moved from here.
  "w:del",
  "w:moveFrom",
  // What a paragraph or a cell was before a tracked change.
  "w:pPrChange",
  "w:rPrChange",
  "w:tcPrChange",
  "w:trPrChange",
  "w:tblPrChange",
  "w:sectPrChange",
  // Tab stops: `w:tab` there is where a tab goes to, not a tab.
  "w:tabs",
  // The reading over a character, which would land in the middle of a word.
  "w:rt",
]);

export interface WordParts {
  readonly numbering?: string;
  readonly styles?: string;
  readonly footnotes?: string;
  readonly endnotes?: string;
  readonly lang?: PageMarkerLang;
}

interface Heading {
  readonly level: number;
  readonly title: string;
}

/** A line of the text, or a paragraph of several (`w:br`). */
interface Line {
  readonly text: string;
  readonly headings: readonly Heading[];
}

interface Paragraph {
  text: string;
  style?: string;
  outline?: number;
  list?: string;
  listLevel?: number;
  /** Known once its properties have closed: a list counts its paragraphs in
   *  the order they begin, and a text box in one comes before its end. */
  label?: string;
  /** A tracked change took its end away: what is left of it belongs to the
   *  next paragraph, and no list counts it. */
  endGone?: boolean;
  /** The equation being read, until it closes. */
  equation?: EquationText;
  /** The text boxes anchored in it, which stand after it. */
  readonly aside: Line[];
}

/** The body, a cell, a text box or a note, as it fills. */
interface Flow {
  readonly lines: Line[];
  /** What is left of a paragraph without its end, until another begins. */
  carried: Paragraph | null;
}

interface Row {
  readonly cells: { readonly lines: readonly Line[]; readonly span: number }[];
  /** Columns the row leaves out at its start. */
  before: number;
  span: number;
  /** A tracked change took the row away. */
  gone: boolean;
}

type NoteKind = "footnote" | "endnote";

/** A note where the text marks it: with its number, or with a mark of its
 *  own (`w:customMarkFollows`), which is not counted. */
interface NoteMark {
  readonly kind: NoteKind;
  readonly id: string;
  mark: string;
}

const PICTURE_MARKS: Readonly<Record<PageMarkerLang, string>> = {
  zh: "（图）",
  en: "(figure)",
};

const NOTE_NAMES: Readonly<
  Record<PageMarkerLang, Readonly<Record<NoteKind, string>>>
> = {
  zh: { footnote: "脚注", endnote: "尾注" },
  en: { footnote: "footnote ", endnote: "endnote " },
};

const NOTES_MARKERS: Readonly<
  Record<PageMarkerLang, Readonly<Record<NoteKind, string>>>
> = {
  zh: { footnote: "── 脚注 ──", endnote: "── 尾注 ──" },
  en: { footnote: "── footnotes ──", endnote: "── endnotes ──" },
};

class WordReader {
  private readonly numbering: WordNumbering;
  private readonly styles: WordStyles;
  private readonly lang: PageMarkerLang;
  /** The notes in the order the text marks them. */
  readonly marked: NoteMark[] = [];

  private readonly counts: Record<NoteKind, number> = {
    footnote: 0,
    endnote: 0,
  };

  constructor(parts: WordParts) {
    this.numbering = new WordNumbering(parts.numbering ?? "");
    this.styles = new WordStyles(parts.styles ?? "");
    this.lang = parts.lang ?? "zh";
  }

  /** The lines of the body, or of each note in a part that holds notes. */
  read(xml: string): {
    readonly body: readonly Line[];
    readonly notes: ReadonlyMap<string, readonly Line[]>;
  } {
    const body: Flow = { lines: [], carried: null };
    const notes = new Map<string, readonly Line[]>();
    let flow = body;
    let para: Paragraph | null = null;
    /** What a cell, a text box or a note interrupts. */
    const around: { flow: Flow; para: Paragraph | null }[] = [];
    const rows: Row[] = [];
    /** Whose properties are being read: a tracked deletion named there took
     *  away the paragraph's end, or the row. */
    let properties: "w:pPr" | "w:trPr" | null = null;
    /** A note's own mark: the rest of the run that marks it. */
    let ownMark: NoteMark | null = null;
    let inText = false;
    let skipped = "";
    let depth = 0;
    /** Nothing follows for it to run on into. */
    const settle = (): void => {
      const left = flow.carried;
      flow.carried = null;
      if (left === null) return;
      if (left.text.trim().length > 0)
        flow.lines.push({ text: left.text, headings: [] });
      append(flow.lines, left.aside);
    };
    const enter = (): readonly Line[] => {
      around.push({ flow, para });
      flow = { lines: [], carried: null };
      para = null;
      return flow.lines;
    };
    const leave = (): readonly Line[] => {
      settle();
      const { lines } = flow;
      const outer = around.pop();
      if (outer !== undefined) {
        flow = outer.flow;
        para = outer.para;
      }
      return lines;
    };
    const put = (text: string): void => {
      if (para === null) return;
      if (ownMark !== null) ownMark.mark += text;
      else if (para.equation !== undefined) para.equation.write(text);
      else para.text += text;
    };
    const markNote = (note: NoteMark): void => {
      this.marked.push(note);
      put(`[${NOTE_NAMES[this.lang][note.kind]}${note.mark}]`);
    };
    const reference = (kind: NoteKind, attrs: string): void => {
      const id = xmlAttr(attrs, "w:id") ?? "";
      const own = xmlAttr(attrs, "w:customMarkFollows");
      if (own !== undefined && !/^(?:0|false|off)$/.test(own)) {
        ownMark = { kind, id, mark: "" };
        return;
      }
      this.counts[kind] += 1;
      markNote({ kind, id, mark: String(this.counts[kind]) });
    };

    walkXml(xml, {
      open: (tag, attrs) => {
        if (depth > 0) {
          if (tag === skipped) depth += 1;
          return;
        }
        if (SKIPPED.has(tag)) {
          if (tag === "w:del" || tag === "w:moveFrom") {
            const row = rows.at(-1);
            if (properties === "w:pPr" && para !== null) {
              para.endGone = true;
              para.label = "";
            } else if (properties === "w:trPr" && row !== undefined) {
              row.gone = true;
            }
          }
          skipped = tag;
          depth = 1;
          return;
        }
        switch (tag) {
          case "w:p":
            para = {
              text: flow.carried?.text ?? "",
              aside: flow.carried?.aside ?? [],
              ...(rows.some((r) => r.gone) ? { label: "" } : {}),
            };
            flow.carried = null;
            return;
          case "w:pPr":
          case "w:trPr":
            properties = tag;
            return;
          case "w:tbl":
            settle();
            return;
          case "w:tr":
            rows.push({ cells: [], before: 0, span: 1, gone: false });
            return;
          case "w:gridBefore": {
            const row = rows.at(-1);
            if (row !== undefined) row.before = spanOf(attrs);
            return;
          }
          case "w:tc": {
            const row = rows.at(-1);
            if (row !== undefined) row.span = 1;
            enter();
            return;
          }
          case "w:gridSpan": {
            const row = rows.at(-1);
            if (row !== undefined) row.span = spanOf(attrs);
            return;
          }
          case "w:txbxContent":
            enter();
            return;
          case "w:footnote":
          case "w:endnote":
            notes.set(xmlAttr(attrs, "w:id") ?? "", enter());
            return;
          case "w:t":
          case "m:t":
            inText = true;
            return;
        }
        if (para === null) return;
        const val = xmlAttr(attrs, "w:val");
        switch (tag) {
          case "w:pStyle":
            para.style = val;
            return;
          case "w:outlineLvl":
            if (val !== undefined && /^\d+$/.test(val))
              para.outline = Number(val);
            return;
          case "w:numId":
            para.list = val;
            return;
          case "w:ilvl":
            para.listLevel = Number(val ?? 0) || 0;
            return;
          case "w:tab":
          case "w:ptab":
            put("\t");
            return;
          case "w:br":
          case "w:cr":
            put("\n");
            return;
          case "w:noBreakHyphen":
            put("-");
            return;
          case "w:sym":
            put(
              symbolText(
                xmlAttr(attrs, "w:font") ?? "",
                xmlAttr(attrs, "w:char") ?? "",
              ),
            );
            return;
          case "w:footnoteReference":
            reference("footnote", attrs);
            return;
          case "w:endnoteReference":
            reference("endnote", attrs);
            return;
          // A picture, in the markup of either age of Word.
          case "pic:pic":
          case "v:imagedata":
            put(PICTURE_MARKS[this.lang]);
            return;
          case "m:oMath":
            para.equation ??= new EquationText();
            return;
        }
        para.equation?.open(tag, attrs);
      },
      close: (tag) => {
        if (depth > 0) {
          if (tag === skipped) depth -= 1;
          return;
        }
        switch (tag) {
          case "w:t":
          case "m:t":
            inText = false;
            return;
          case "w:trPr":
            properties = null;
            return;
          case "w:pPr":
            properties = null;
            if (para !== null) para.label ??= this.labelOf(para);
            return;
          case "w:r": {
            const own = ownMark;
            ownMark = null;
            if (own !== null)
              markNote({ ...own, mark: own.mark.trim() || "*" });
            return;
          }
          case "m:oMath": {
            const equation = para?.equation;
            if (para === null || equation === undefined) return;
            para.equation = undefined;
            put(equation.text());
            return;
          }
          case "w:p":
            if (para === null) return;
            if (para.endGone === true) flow.carried = para;
            else append(flow.lines, this.linesOf(para));
            para = null;
            return;
          case "w:tc": {
            const lines = leave();
            const row = rows.at(-1);
            row?.cells.push({ lines, span: row.span });
            return;
          }
          case "w:tr": {
            const row = rows.pop();
            if (row?.gone === false) append(flow.lines, linesOfRow(row));
            return;
          }
          case "w:txbxContent": {
            const lines = leave();
            append(para?.aside ?? flow.lines, lines);
            return;
          }
          case "w:footnote":
          case "w:endnote":
            leave();
            return;
        }
        para?.equation?.close(tag);
      },
      text(text) {
        if (inText && depth === 0) put(text);
      },
    });
    settle();
    return { body: body.lines, notes };
  }

  private labelOf(p: Paragraph): string {
    const list = p.list ?? this.styles.listOf(p.style);
    // List 0 is Word's way to take a paragraph out of its style's list.
    if (list === undefined || list === "0") return "";
    const level =
      p.listLevel ??
      this.styles.listLevelOf(p.style) ??
      (p.style === undefined
        ? undefined
        : this.numbering.levelOfStyle(list, p.style)) ??
      0;
    return this.numbering.next(list, level);
  }

  private linesOf(p: Paragraph): Line[] {
    const text = (p.label ?? this.labelOf(p)) + p.text;
    const level = this.styles.headingLevel(p.style, p.outline);
    const title = cleanOutlineTitle(text.trimStart().split("\n")[0]);
    return [
      {
        text,
        headings:
          level !== undefined && title.length > 0 ? [{ level, title }] : [],
      },
      ...p.aside,
    ];
  }
}

function spanOf(attrs: string): number {
  const n = Number(xmlAttr(attrs, "w:val"));
  return Number.isInteger(n) && n > 0 && n < 100 ? n : 1;
}

/** A row on one line. A row of one cell is a box round some text, as often
 *  as not the whole page of a form: its paragraphs stay lines. */
function linesOfRow(row: Row): readonly Line[] {
  const [first] = row.cells;
  if (row.cells.length === 1 && first !== undefined) return first.lines;
  let text = "\t".repeat(row.before);
  const headings: Heading[] = [];
  for (const [i, cell] of row.cells.entries()) {
    if (i > 0) text += "\t";
    text += cell.lines
      .map((l) => l.text.replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 0)
      .join(" ");
    // A merged cell takes the columns it covers.
    text += "\t".repeat(cell.span - 1);
    for (const line of cell.lines) append(headings, line.headings);
  }
  return [{ text: text.replace(/\t+$/, ""), headings }];
}

export function walkWordprocessingXml(
  xml: string,
  parts: WordParts = {},
): { text: string; outline: OutlineEntry[] } {
  const reader = new WordReader(parts);
  const lines = [...reader.read(xml).body];
  const lang = parts.lang ?? "zh";
  for (const kind of ["footnote", "endnote"] as const) {
    // Taken first: a note may mark another.
    const marked = reader.marked.filter((note) => note.kind === kind);
    if (marked.length === 0) continue;
    const part = kind === "footnote" ? parts.footnotes : parts.endnotes;
    const { notes } = reader.read(part ?? "");
    const written = marked.flatMap(({ id, mark }): Line[] => {
      const note = (notes.get(id) ?? [])
        .map((l) => l.text.replace(/\s+/g, " ").trim())
        .filter((t) => t.length > 0)
        .join(" ");
      return note.length === 0
        ? []
        : [
            {
              text: `[${NOTE_NAMES[lang][kind]}${mark}] ${note}`,
              headings: [],
            },
          ];
    });
    if (written.length === 0) continue;
    lines.push(
      { text: "", headings: [] },
      { text: NOTES_MARKERS[lang][kind], headings: [] },
    );
    append(lines, written);
  }

  const outline: OutlineEntry[] = [];
  let line = 1;
  for (const l of lines) {
    for (const heading of l.headings) {
      if (outline.length < MAX_OUTLINE_ENTRIES)
        outline.push({ ...heading, line });
    }
    line += l.text.split("\n").length;
  }
  return { text: lines.map((l) => l.text).join("\n"), outline };
}

export function textOfWordprocessingXml(
  xml: string,
  parts: WordParts = {},
): string {
  return walkWordprocessingXml(xml, parts).text;
}

export function extractWordText(
  bytes: Uint8Array,
  opts: { readonly lang: PageMarkerLang },
): ExtractedDocument {
  const zip = openZip(bytes);
  const main = mainPartOf(zip, "word/document.xml");
  // Some other Office file, or any ZIP, that happens to be named .docx.
  if (main === null) return { ok: false, reason: "unsupported" };
  const rels = relationshipsOf(zip, main);
  const partOfType = (type: string): string => {
    const target = targetOfType(rels, type);
    return target === null ? "" : (partText(zip, target, MAX_PART_BYTES) ?? "");
  };
  const { text, outline } = walkWordprocessingXml(
    partText(zip, main, MAX_PART_BYTES) ?? "",
    {
      numbering: partOfType("numbering"),
      styles: partOfType("styles"),
      footnotes: partOfType("footnotes"),
      endnotes: partOfType("endnotes"),
      lang: opts.lang,
    },
  );
  // Pictures alone, as a scan pasted page by page, are no text.
  if (text.replaceAll(PICTURE_MARKS[opts.lang], "").trim().length === 0)
    return { ok: false, reason: "empty" };
  return { ok: true, text, ...(outline.length > 0 ? { outline } : {}) };
}
