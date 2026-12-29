import { type PageMarkerLang, pageMarkerLine } from "@herta/core";
import {
  append,
  cleanOutlineTitle,
  type ExtractedDocument,
  MAX_OUTLINE_ENTRIES,
  type OutlineEntry,
} from "../extracted-document.js";
import {
  mainPartOf,
  type Relationship,
  relationshipsOf,
  targetOfType,
} from "./package.js";
import {
  localName,
  relationshipAttr,
  unescapeOfficeText,
  walkXml,
  xmlAttr,
} from "./xml.js";
import { openZip, partText, type ZipArchive } from "./zip.js";

/**
 * A deck as text (ADR 0038 amendment 2026-12-29): each slide under the page
 * line a PDF's page has, so a slide is found, read and cited the same way.
 *
 * On it, in the order PowerPoint itself reads a slide out: the text of its
 * shapes, a table's row on one line, the text of a SmartArt graphic, then the
 * speaker's notes under their name. The footer, the date and the slide's
 * number say nothing about it and are left out. A picture or a chart is
 * counted, so nobody takes what was read for all that the slide shows.
 */

const MAX_PART_BYTES = 64 * 1024 * 1024;

/** Text a slide repeats from its design. */
const FURNITURE: ReadonlySet<string> = new Set(["sldNum", "dt", "ftr", "hdr"]);
const TITLES: ReadonlySet<string> = new Set(["title", "ctrTitle"]);

interface DrawnText {
  readonly lines: readonly string[];
  readonly title: string;
  readonly hidden: boolean;
  readonly pictures: number;
  readonly charts: number;
  /** Relationship ids of the SmartArt graphics' data. */
  readonly diagrams: readonly string[];
}

/**
 * The text of a drawing part: a slide, its notes, a SmartArt graphic's data.
 * `only` keeps the text of one kind of placeholder and nothing else.
 */
function textOfDrawing(xml: string, only?: string): DrawnText {
  const lines: string[] = [];
  const title: string[] = [];
  const diagrams: string[] = [];
  let hidden = false;
  let pictures = 0;
  let charts = 0;
  let placeholder: string | undefined;
  /** Inside the copy an older PowerPoint would draw instead. */
  let fallback = 0;
  let row: string[] | null = null;
  let cell: string[] | null = null;
  let para: string | null = null;
  let level = 0;
  let inText = false;
  let slideNumber = false;
  walkXml(xml, {
    open(tag, attrs) {
      const name = localName(tag);
      if (name === "Fallback") fallback += 1;
      if (fallback > 0) return;
      switch (name) {
        case "sld":
          hidden = xmlAttr(attrs, "show") === "0";
          break;
        case "ph":
          // A placeholder of no named type holds the slide's content.
          placeholder = xmlAttr(attrs, "type") ?? "body";
          break;
        case "pic":
          pictures += 1;
          break;
        case "graphicData":
          if (/\/chart(?:ex)?$/.test(xmlAttr(attrs, "uri") ?? "")) charts += 1;
          break;
        case "relIds": {
          const id = relationshipAttr(attrs, "dm");
          if (id !== undefined) diagrams.push(id);
          break;
        }
        case "tr":
          row = [];
          break;
        case "tc":
          cell = [];
          break;
        case "p":
          para = "";
          level = 0;
          break;
        case "pPr":
          level = Number(xmlAttr(attrs, "lvl") ?? 0) || 0;
          break;
        case "br":
          if (para !== null) para += "\n";
          break;
        case "fld":
          slideNumber = xmlAttr(attrs, "type") === "slidenum";
          break;
        case "t":
          // A SmartArt point's own box (`dgm:t`) holds paragraphs.
          inText = !tag.startsWith("dgm:");
          break;
      }
    },
    close(tag) {
      const name = localName(tag);
      if (name === "Fallback") {
        fallback -= 1;
        return;
      }
      if (fallback > 0) return;
      switch (name) {
        case "t":
          inText = false;
          break;
        case "fld":
          slideNumber = false;
          break;
        case "p": {
          const text = unescapeOfficeText(para ?? "").trim();
          para = null;
          if (text.length === 0) break;
          if (cell !== null) {
            cell.push(text.replace(/\s*\n\s*/g, " "));
            break;
          }
          if (only !== undefined && placeholder !== only) break;
          if (placeholder !== undefined && FURNITURE.has(placeholder)) break;
          if (placeholder !== undefined && TITLES.has(placeholder)) {
            title.push(text);
          }
          lines.push("  ".repeat(Math.min(level, 8)) + text);
          break;
        }
        case "tc":
          row?.push((cell ?? []).join(" "));
          cell = null;
          break;
        case "tr": {
          const line = (row ?? []).join("\t").trimEnd();
          if (line.length > 0) lines.push(line);
          row = null;
          break;
        }
        case "sp":
        case "pic":
        case "graphicFrame":
          placeholder = undefined;
          break;
      }
    },
    text(text) {
      if (inText && !slideNumber && fallback === 0 && para !== null)
        para += text;
    },
  });
  return {
    lines,
    title: title.join(" "),
    hidden,
    pictures,
    charts,
    diagrams,
  };
}

/** What a slide shows and this text does not. */
function unreadNote(
  slide: DrawnText,
  lang: PageMarkerLang,
): string | undefined {
  const { pictures, charts } = slide;
  if (pictures + charts === 0) return undefined;
  if (lang === "en") {
    const parts = [
      ...(pictures > 0
        ? [`${pictures} ${pictures === 1 ? "picture" : "pictures"}`]
        : []),
      ...(charts > 0 ? [`${charts} ${charts === 1 ? "chart" : "charts"}`] : []),
    ];
    return `(not read on this page: ${parts.join(", ")})`;
  }
  const parts = [
    ...(pictures > 0 ? [`${pictures} 张图片`] : []),
    ...(charts > 0 ? [`${charts} 个图表`] : []),
  ];
  return `（本页另有 ${parts.join("、")}，未读取）`;
}

function slideTextOf(
  zip: ZipArchive,
  part: string,
  lang: PageMarkerLang,
): {
  readonly title: string;
  readonly lines: readonly string[];
  /** The slide holds text of its own; what is said ABOUT a slide is none. */
  readonly filled: boolean;
} {
  const slide = textOfDrawing(partText(zip, part, MAX_PART_BYTES) ?? "");
  const rels: ReadonlyMap<string, Relationship> = relationshipsOf(zip, part);
  const lines = [...slide.lines];
  for (const id of slide.diagrams) {
    const data = rels.get(id);
    if (data === undefined || data.external) continue;
    append(
      lines,
      textOfDrawing(partText(zip, data.target, MAX_PART_BYTES) ?? "").lines,
    );
  }
  const notesPart = targetOfType(rels, "notesSlide");
  const notes =
    notesPart === null
      ? []
      : textOfDrawing(partText(zip, notesPart, MAX_PART_BYTES) ?? "", "body")
          .lines;
  if (notes.length > 0) {
    lines.push(`${lang === "en" ? "Notes: " : "备注："}${notes.join("\n")}`);
  }
  const filled = lines.length > 0;
  if (slide.hidden) {
    lines.unshift(lang === "en" ? "(a hidden slide)" : "（隐藏的幻灯片）");
  }
  const unread = unreadNote(slide, lang);
  if (unread !== undefined) lines.push(unread);
  return { title: cleanOutlineTitle(slide.title), lines, filled };
}

export function extractDeckText(
  bytes: Uint8Array,
  opts: {
    readonly lang: PageMarkerLang;
    readonly maxPages: number;
    readonly onPage?: (done: number, total: number) => void;
  },
): ExtractedDocument {
  const zip = openZip(bytes);
  const main = mainPartOf(zip, "ppt/presentation.xml");
  if (main === null) return { ok: false, reason: "unsupported" };
  const rels = relationshipsOf(zip, main);
  const slides: string[] = [];
  walkXml(partText(zip, main, MAX_PART_BYTES) ?? "", {
    open(tag, attrs) {
      if (localName(tag) !== "sldId") return;
      const rel = rels.get(relationshipAttr(attrs, "id") ?? "");
      if (rel !== undefined && !rel.external) slides.push(rel.target);
    },
    close() {},
    text() {},
  });
  const pages = slides.length;
  if (pages > opts.maxPages)
    return { ok: false, reason: "too_many_pages", pages };
  opts.onPage?.(0, pages);
  const chunks: string[] = [];
  const outline: OutlineEntry[] = [];
  let nextLine = 1;
  let filled = false;
  for (const [i, part] of slides.entries()) {
    const slide = slideTextOf(zip, part, opts.lang);
    filled ||= slide.filled;
    if (slide.title.length > 0 && outline.length < MAX_OUTLINE_ENTRIES) {
      outline.push({
        level: 1,
        title: slide.title,
        page: i + 1,
        line: nextLine,
      });
    }
    const chunk = [pageMarkerLine(i + 1, opts.lang), ...slide.lines].join("\n");
    chunks.push(chunk);
    nextLine += chunk.split("\n").length + 1;
    opts.onPage?.(i + 1, pages);
  }
  if (!filled) return { ok: false, reason: "empty", pages };
  return {
    ok: true,
    text: chunks.join("\n\n"),
    pages,
    ...(outline.length > 0 ? { outline } : {}),
  };
}
