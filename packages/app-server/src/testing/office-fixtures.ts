import { strToU8, zipSync } from "fflate";

/**
 * Office packages built by hand for the readers' tests (ADR 0038 amendment
 * 2026-12-29): each part is the raw XML a test gives, wrapped the way Office
 * wraps it, so a test shows the markup it is about and nothing else.
 */

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const TYPES =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MAIN = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  x: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
} as const;

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface Rel {
  readonly id: string;
  readonly type: string;
  readonly target: string;
}

function rels(list: readonly Rel[]): string {
  return `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="${TYPES}/${r.type}" Target="${r.target}"/>`,
    )
    .join("")}</Relationships>`;
}

export function makePackage(parts: Readonly<Record<string, string>>): Buffer {
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries({ "[Content_Types].xml": "<Types/>", ...parts }).map(
          ([name, xml]) => [name, strToU8(xml)],
        ),
      ),
    ),
  );
}

// ---- Word -------------------------------------------------------------------

export function makeWord(parts: {
  readonly body: string;
  readonly numbering?: string;
  readonly styles?: string;
  readonly footnotes?: string;
  readonly endnotes?: string;
  /** Word on the web writes `word/document2.xml`. */
  readonly main?: string;
}): Buffer {
  const main = parts.main ?? "word/document.xml";
  const wrap = (root: string, xml: string): string =>
    `${HEAD}<w:${root} xmlns:w="${MAIN.w}">${xml}</w:${root}>`;
  const list: Rel[] = [];
  const out: Record<string, string> = {
    "_rels/.rels": rels([{ id: "rId1", type: "officeDocument", target: main }]),
    [main]: wrap("document", `<w:body>${parts.body}</w:body>`),
  };
  for (const [name, root] of [
    ["numbering", "numbering"],
    ["styles", "styles"],
    ["footnotes", "footnotes"],
    ["endnotes", "endnotes"],
  ] as const) {
    const xml = parts[name];
    if (xml === undefined) continue;
    list.push({
      id: `rId${list.length + 1}`,
      type: name,
      target: `${name}.xml`,
    });
    out[`word/${name}.xml`] = wrap(root, xml);
  }
  out[`word/_rels/${main.slice("word/".length)}.rels`] = rels(list);
  return makePackage(out);
}

/** A paragraph of plain text with the given properties. */
export function wp(text: string, properties = ""): string {
  return `<w:p>${properties === "" ? "" : `<w:pPr>${properties}</w:pPr>`}<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
}

// ---- Excel ------------------------------------------------------------------

export function makeWorkbook(book: {
  readonly sheets: readonly {
    readonly name: string;
    /** What the sheet's `<worksheet>` holds. */
    readonly xml: string;
    readonly state?: "hidden" | "veryHidden";
  }[];
  /** `<si>` elements. */
  readonly strings?: string;
  readonly styles?: string;
  readonly date1904?: boolean;
}): Buffer {
  const list: Rel[] = book.sheets.map((_, i) => ({
    id: `rId${i + 1}`,
    type: "worksheet",
    target: `worksheets/sheet${i + 1}.xml`,
  }));
  const wrap = (root: string, xml: string): string =>
    `${HEAD}<${root} xmlns="${MAIN.x}" xmlns:r="${TYPES}">${xml}</${root}>`;
  const out: Record<string, string> = {
    "_rels/.rels": rels([
      { id: "rId1", type: "officeDocument", target: "xl/workbook.xml" },
    ]),
    "xl/workbook.xml": wrap(
      "workbook",
      `${book.date1904 === true ? '<workbookPr date1904="1"/>' : ""}<sheets>${book.sheets
        .map(
          (s, i) =>
            `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state === undefined ? "" : ` state="${s.state}"`} r:id="rId${i + 1}"/>`,
        )
        .join("")}</sheets>`,
    ),
  };
  for (const [i, s] of book.sheets.entries()) {
    out[`xl/worksheets/sheet${i + 1}.xml`] = wrap("worksheet", s.xml);
  }
  if (book.strings !== undefined) {
    list.push({
      id: "rId901",
      type: "sharedStrings",
      target: "sharedStrings.xml",
    });
    out["xl/sharedStrings.xml"] = wrap("sst", book.strings);
  }
  if (book.styles !== undefined) {
    list.push({ id: "rId902", type: "styles", target: "styles.xml" });
    out["xl/styles.xml"] = wrap("styleSheet", book.styles);
  }
  out["xl/_rels/workbook.xml.rels"] = rels(list);
  return makePackage(out);
}

/** `<sheetData>` of rows of inline strings and numbers, from row 1 on; an
 *  empty string is a cell that is not there. */
export function gridXml(
  rows: readonly (readonly (string | number)[])[],
): string {
  return `<sheetData>${rows
    .map(
      (cells, r) =>
        `<row r="${r + 1}">${cells
          .map((v, c) => {
            const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
            if (v === "") return "";
            return typeof v === "number"
              ? `<c r="${ref}"><v>${v}</v></c>`
              : `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
          })
          .join("")}</row>`,
    )
    .join("")}</sheetData>`;
}

// ---- PowerPoint -------------------------------------------------------------

export function makeDeck(
  slides: readonly {
    /** What the slide's `<p:spTree>` holds. */
    readonly shapes: string;
    readonly hidden?: boolean;
    /** What its notes page's `<p:spTree>` holds. */
    readonly notes?: string;
    /** The `<dgm:ptLst>` of a SmartArt graphic, related as `rId9`. */
    readonly diagram?: string;
  }[],
): Buffer {
  const ns = `xmlns:p="${MAIN.p}" xmlns:a="${MAIN.a}" xmlns:r="${TYPES}"`;
  const tree = (shapes: string): string =>
    `<p:cSld><p:spTree>${shapes}</p:spTree></p:cSld>`;
  const out: Record<string, string> = {
    "_rels/.rels": rels([
      { id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" },
    ]),
    // The order of the show is this list's, not the parts' numbers.
    "ppt/presentation.xml": `${HEAD}<p:presentation ${ns}><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
      .join("")}</p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels(
      slides.map((_, i) => ({
        id: `rId${i + 1}`,
        type: "slide",
        target: `slides/slide${slides.length - i}.xml`,
      })),
    ),
  };
  for (const [i, s] of slides.entries()) {
    const n = slides.length - i;
    out[`ppt/slides/slide${n}.xml`] =
      `${HEAD}<p:sld ${ns}${s.hidden === true ? ' show="0"' : ""}>${tree(s.shapes)}</p:sld>`;
    const list: Rel[] = [];
    if (s.notes !== undefined) {
      list.push({
        id: "rId2",
        type: "notesSlide",
        target: `../notesSlides/notesSlide${n}.xml`,
      });
      out[`ppt/notesSlides/notesSlide${n}.xml`] =
        `${HEAD}<p:notes ${ns}>${tree(s.notes)}</p:notes>`;
    }
    if (s.diagram !== undefined) {
      list.push({
        id: "rId9",
        type: "diagramData",
        target: `../diagrams/data${n}.xml`,
      });
      out[`ppt/diagrams/data${n}.xml`] =
        `${HEAD}<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="${MAIN.a}"><dgm:ptLst>${s.diagram}</dgm:ptLst></dgm:dataModel>`;
    }
    out[`ppt/slides/_rels/slide${n}.xml.rels`] = rels(list);
  }
  return makePackage(out);
}

/** A shape of text paragraphs, in a placeholder of the given type if any. */
export function shape(
  paragraphs: readonly string[],
  placeholder?: string,
): string {
  const ph =
    placeholder === undefined
      ? ""
      : `<p:nvPr><p:ph${placeholder === "" ? "" : ` type="${placeholder}"`}/></p:nvPr>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/>${ph}</p:nvSpPr><p:txBody><a:bodyPr/>${paragraphs
    .map((t) => `<a:p><a:r><a:t>${esc(t)}</a:t></a:r></a:p>`)
    .join("")}</p:txBody></p:sp>`;
}
