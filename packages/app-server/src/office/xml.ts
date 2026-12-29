/**
 * Just enough XML for the Office readers (ADR 0038 amendment 2026-12-29):
 * a walk over the tags and the text of a part, with no tree built and no DOM
 * asked for. The reading thread has none, and a tree of a long contract or a
 * large sheet costs seconds where the walk costs milliseconds.
 *
 * No document type is honoured, so an entity a file declares for itself
 * expands to nothing.
 */
export interface XmlHandler {
  /** `attrs` is the start tag's attribute text as written (`xmlAttr`). An
   *  empty element (`<w:tab/>`) is an open and a close. */
  open(name: string, attrs: string): void;
  close(name: string): void;
  /** Character data, entities decoded. */
  text(text: string): void;
}

const SLASH = 0x2f;
const BANG = 0x21;
const QUESTION = 0x3f;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const GREATER = 0x3e;
const EQUALS = 0x3d;

/** Where the start tag opened at `from` ends: the first `>` outside a quoted
 *  value, which may hold one. -1 when the tag never ends. */
function tagEnd(xml: string, from: number): number {
  let quote = 0;
  for (let i = from; i < xml.length; i += 1) {
    const c = xml.charCodeAt(i);
    if (quote !== 0) {
      if (c === quote) quote = 0;
    } else if (c === QUOTE || c === APOSTROPHE) quote = c;
    else if (c === GREATER) return i;
  }
  return -1;
}

export function walkXml(xml: string, on: XmlHandler): void {
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      on.text(decodeXmlText(xml.slice(i)));
      return;
    }
    if (lt > i) on.text(decodeXmlText(xml.slice(i, lt)));
    const next = xml.charCodeAt(lt + 1);
    if (next === SLASH) {
      const gt = xml.indexOf(">", lt);
      if (gt < 0) return;
      on.close(xml.slice(lt + 2, gt).trimEnd());
      i = gt + 1;
    } else if (next === BANG) {
      if (xml.startsWith("<!--", lt)) {
        const end = xml.indexOf("-->", lt + 4);
        if (end < 0) return;
        i = end + 3;
      } else if (xml.startsWith("<![CDATA[", lt)) {
        const end = xml.indexOf("]]>", lt + 9);
        if (end < 0) return;
        on.text(xml.slice(lt + 9, end));
        i = end + 3;
      } else {
        const gt = xml.indexOf(">", lt);
        if (gt < 0) return;
        i = gt + 1;
      }
    } else if (next === QUESTION) {
      const end = xml.indexOf("?>", lt);
      if (end < 0) return;
      i = end + 2;
    } else {
      const gt = tagEnd(xml, lt + 1);
      if (gt < 0) return;
      const empty = xml.charCodeAt(gt - 1) === SLASH;
      const inner = xml.slice(lt + 1, empty ? gt - 1 : gt);
      const space = inner.search(/\s/);
      const name = space < 0 ? inner : inner.slice(0, space);
      on.open(name, space < 0 ? "" : inner.slice(space));
      if (empty) on.close(name);
      i = gt + 1;
    }
  }
}

/** `w:t` → `t`. Writers differ in prefixes; where two vocabularies share a
 *  name, the reader looks at the whole one. */
export function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon < 0 ? name : name.slice(colon + 1);
}

/** One attribute's value out of a start tag's attribute text, by the whole
 *  name as written (`w:val`), entities decoded. A name starts after white
 *  space, so `r:id` is not `id`. */
export function xmlAttr(attrs: string, name: string): string | undefined {
  for (
    let at = attrs.indexOf(name);
    at >= 0;
    at = attrs.indexOf(name, at + name.length)
  ) {
    if (at > 0 && !isSpace(attrs.charCodeAt(at - 1))) continue;
    let i = at + name.length;
    while (isSpace(attrs.charCodeAt(i))) i += 1;
    if (attrs.charCodeAt(i) !== EQUALS) continue;
    i += 1;
    while (isSpace(attrs.charCodeAt(i))) i += 1;
    const quote = attrs.charCodeAt(i);
    if (quote !== QUOTE && quote !== APOSTROPHE) continue;
    const end = attrs.indexOf(quote === QUOTE ? '"' : "'", i + 1);
    return end < 0 ? undefined : decodeXmlText(attrs.slice(i + 1, end));
  }
  return undefined;
}

/** A relationship's id on a tag (`r:id`, `r:dm`), whatever the prefix: the
 *  bare `id` beside it is another thing. */
export function relationshipAttr(
  attrs: string,
  name: string,
): string | undefined {
  const m = new RegExp(`\\s[\\w.-]+:${name}\\s*=\\s*["']([^"']*)["']`).exec(
    attrs,
  );
  return m === null ? undefined : decodeXmlText(m[1] ?? "");
}

function isSpace(code: number): boolean {
  return code === 0x20 || (code >= 0x09 && code <= 0x0d);
}

/** The five entities and numeric references; anything else stands as
 *  written, but for a number that names no character, which is nothing. */
export function decodeXmlText(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(lt|gt|amp|quot|apos));/g,
    (
      _match,
      hex: string | undefined,
      dec: string | undefined,
      named: string | undefined,
    ) => {
      if (named !== undefined) return NAMED[named] ?? "";
      const code =
        hex !== undefined ? Number.parseInt(hex, 16) : Number(dec ?? "");
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    },
  );
}

/** Excel and PowerPoint write a character XML has no way to hold as
 *  `_x000D_`, and an underscore that would read as the start of one as
 *  `_x005F_`. A line's end is one, however it is made up; any other control
 *  character is nothing. */
export function unescapeOfficeText(s: string): string {
  if (!s.includes("_x")) return s;
  return s
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d)
        return String.fromCharCode(code);
      return code === 0x0b ? "\n" : "";
    })
    .replace(/\r\n?/g, "\n");
}

const NAMED: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};
