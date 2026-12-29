import { walkXml, xmlAttr } from "./xml.js";

/**
 * What a Word document's paragraph styles say that its text depends on
 * (ADR 0038 amendment 2026-12-29): which are headings, and which are numbered.
 * 第一条 is as often a style's doing as a paragraph's own.
 */
interface ParagraphStyle {
  name?: string;
  basedOn?: string;
  /** 0-based, as the file has it; 9 is body text. */
  outline?: number;
  list?: string;
  listLevel?: number;
}

/** Styles stand on one another; a file that makes a ring of them ends here. */
const MAX_DEPTH = 24;

export class WordStyles {
  private readonly styles = new Map<string, ParagraphStyle>();
  /** The style of a paragraph that names none. */
  private usual: string | undefined;

  constructor(xml: string) {
    let style: ParagraphStyle | null = null;
    walkXml(xml, {
      open: (tag, attrs) => {
        if (tag === "w:style") {
          if (xmlAttr(attrs, "w:type") !== "paragraph") return;
          const id = xmlAttr(attrs, "w:styleId") ?? "";
          style = {};
          this.styles.set(id, style);
          const usual = xmlAttr(attrs, "w:default");
          if (usual === "1" || usual === "true") this.usual = id;
          return;
        }
        if (style === null) return;
        const val = xmlAttr(attrs, "w:val");
        if (tag === "w:name") style.name = val;
        else if (tag === "w:basedOn") style.basedOn = val;
        else if (tag === "w:outlineLvl") style.outline = Number(val);
        else if (tag === "w:numId") style.list = val;
        else if (tag === "w:ilvl") style.listLevel = Number(val);
      },
      close(tag) {
        if (tag === "w:style") style = null;
      },
      text() {},
    });
  }

  /** The first of a style and those it stands on that has an answer. */
  private find<T>(
    id: string | undefined,
    answer: (style: ParagraphStyle) => T | undefined,
  ): T | undefined {
    let at = id ?? this.usual;
    for (let depth = 0; at !== undefined && depth < MAX_DEPTH; depth += 1) {
      const style = this.styles.get(at);
      if (style === undefined) return undefined;
      const found = answer(style);
      if (found !== undefined) return found;
      at = style.basedOn;
    }
    return undefined;
  }

  listOf(id: string | undefined): string | undefined {
    return this.find(id, (s) => s.list);
  }

  listLevelOf(id: string | undefined): number | undefined {
    return this.find(id, (s) => s.listLevel);
  }

  /**
   * A paragraph's heading level (1-based), or undefined for body text. Its
   * own outline level wins, which is what Word's navigation pane reads; then
   * the style's; then the names Word gives its built-in headings. Those are
   * `heading N` whatever the language Word speaks, over an id that is
   * `Heading1` in one and a bare `1` in another.
   */
  headingLevel(
    id: string | undefined,
    own: number | undefined,
  ): number | undefined {
    const outline = own ?? this.find(id, (s) => s.outline);
    if (outline !== undefined) return outline < 9 ? outline + 1 : undefined;
    if (id === undefined) return undefined;
    const style = this.styles.get(id);
    return levelNamed(style?.name ?? id, style === undefined);
  }
}

/** The level a style's name gives. An id stands in for the name of a style
 *  the file does not define; only there is a bare number a heading. */
function levelNamed(name: string, isId: boolean): number | undefined {
  const s = name.trim();
  const m = /^(?:heading|h|标题)\s*([1-9])$/i.exec(s);
  if (m !== null) return Number(m[1]);
  if (isId && /^[1-9]$/.test(s)) return Number(s);
  return /^(?:title|标题)$/i.test(s) ? 1 : undefined;
}
