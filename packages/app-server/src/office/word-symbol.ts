/**
 * A character of a symbol font (`w:sym`), as the character it is drawn like
 * (ADR 0038 amendment 2026-12-29). The file holds a place in the font, which
 * means nothing without it: left out, `5±0.1` read as `50.1`, and a form lost
 * the box that is ticked.
 */

/** Adobe's Symbol encoding, from 0x21, 0xa0 and 0xc0. */
const SYMBOL =
  "!∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼";
const SYMBOL_SIGNS = "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…";
const SYMBOL_MATHS = "ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑";

/** The boxes and ticks of the two fonts forms are made with. */
const BOXES: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  wingdings: {
    111: "□",
    168: "□",
    251: "✗",
    252: "✓",
    253: "☒",
    254: "☑",
  },
  "wingdings 2": {
    79: "✗",
    80: "✓",
    81: "☒",
    82: "☑",
    83: "☒",
    84: "☒",
    163: "□",
  },
};

/** What stands for a character that cannot be told. */
const UNKNOWN = "\ufffd";

export function symbolText(font: string, char: string): string {
  const code = Number.parseInt(char, 16);
  if (!Number.isInteger(code) || code <= 0x20 || code > 0xffff) return "";
  const name = font.trim().toLowerCase();
  // A font's own places are kept at 0xf000 and up, or plainly.
  const own = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
  if (name === "symbol") {
    const table =
      own >= 0xc0
        ? ([SYMBOL_MATHS, 0xc0] as const)
        : own >= 0xa0
          ? ([SYMBOL_SIGNS, 0xa0] as const)
          : ([SYMBOL, 0x21] as const);
    return table[0][own - table[1]] ?? UNKNOWN;
  }
  const boxes = BOXES[name];
  if (boxes !== undefined) return boxes[own] ?? UNKNOWN;
  return code >= 0xe000 && code <= 0xf8ff ? UNKNOWN : String.fromCharCode(code);
}
