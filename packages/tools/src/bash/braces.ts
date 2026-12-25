/**
 * Brace expansion, as bash's braces.c does it (ADR 0040 amendment
 * 2026-12-24): `src/{a,b}` is two words, `{1..3}` three, `-{o..o}` the one
 * word `-o`.
 *
 * The classifier only knew that a comma between braces makes a word of
 * unknown shape. A range was no brace to it at all, so `sort -{o..o} out in`
 * wrote a file and `git grep -{O..O}./x.sh word` ran a program, both without
 * a card. Expanded here, the words are judged as what the program gets.
 *
 * Only for a word written without a quote, a backslash or an expansion:
 * there the braces and commas are bash's own, and nothing in it is left to
 * be known.
 */

/** Words one word may turn into before nobody counts on. */
const MAX_WORDS = 64;
/** Braces in braces, one in the other. */
const MAX_LEVELS = 16;

class TooMany extends Error {}

/** Whether a word's text shows braces that make several words of it. The
 *  program's argv is only text, so this is all a rule for it can ask. */
export const showsBraces = (text: string): boolean =>
  /\{[^}]*(?:,|\.\.)[^}]*\}/.test(text);

/** The words bash makes of this one, in order; the word itself when its
 *  braces expand to nothing. Null when they would be too many, or hold
 *  characters (`{Z..a}`) that would need a quote. `older`: as bash 3.2 does
 *  it, macOS's own (its braces.c, read 2026-12-25). It has no step
 *  (`{1..9..2}` stays as it is), pads nothing (`{01..03}` is `1 2 3`), and
 *  braces with a `..` that is no sequence end its reading of the word. */
export function expandBraces(word: string, older = false): string[] | null {
  try {
    return expand(word, older).filter((w) => w !== "");
  } catch (err) {
    if (err instanceof TooMany) return null;
    throw err;
  }
}

/** Whether bash 3.2 makes other words of this one than a later bash. */
export function bracesDiffer(word: string): boolean {
  if (!word.includes("{") || !word.includes("..")) return false;
  const [now, before] = [expandBraces(word), expandBraces(word, true)];
  return now?.join("\n") !== before?.join("\n");
}

/** `level`: the braces it stands in. */
function expand(text: string, older: boolean, level = 0): string[] {
  if (level > MAX_LEVELS) throw new TooMany();
  let out = [""];
  // One pair after the other: a word may hold thousands (2026-12-25).
  for (let rest = text; rest !== "" || text === ""; ) {
    const [open, close] = pairIn(rest);
    if (open === rest.length) return product(out, [rest]);
    const inner = rest.slice(open + 1, close);
    let middle: string[];
    if (find(inner, 0, ",") < inner.length)
      middle = alternatives(inner, older, level);
    else {
      const comma = inner.includes(",");
      // What the older bash makes of inner braces nobody has measured.
      if (comma && older) throw new TooMany();
      const numbers = comma ? null : sequence(inner, older);
      if (numbers === null && older) return product(out, [rest]);
      // No word of their own: the braces in them expand, and these stay
      // (`{{1..2}..b}` is `{1..b}` and `{2..b}`).
      middle = numbers ?? expand(inner, older, level + 1).map((w) => `{${w}}`);
    }
    const front = rest.slice(0, open);
    out = product(
      out,
      middle.map((w) => front + w),
    );
    rest = rest.slice(close + 1);
  }
  return out;
}

/** The first `{` that has a `}`, with a comma or a `..` between them; the
 *  text's end when there is none. */
function pairIn(text: string): readonly [number, number] {
  for (let open = 0; ; open += 1) {
    open = find(text, open, "{");
    if (open === text.length) return [open, open];
    const close = find(text, open + 1, "}");
    if (close < text.length) return [open, close];
  }
}

function product(left: readonly string[], right: readonly string[]): string[] {
  if (left.length * right.length > MAX_WORDS) throw new TooMany();
  return left.flatMap((a) => right.map((b) => a + b));
}

/** Where `wanted` stands outside any inner braces, or the text's end. A `}`
 *  only counts once a comma or a `..` came before it. */
function find(text: string, from: number, wanted: "{" | "}" | ","): number {
  let level = 0;
  let parts = wanted === "}" ? 0 : 1;
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === wanted && level === 0 && parts > 0) {
      // `{}` alone is no expansion.
      if (c === "{" && i === 0 && (text.length === 1 || text[1] === "}"))
        continue;
      return i;
    }
    if (c === "{") level += 1;
    else if (c === "}" && level > 0) level -= 1;
    else if (wanted === "}" && level === 0) {
      if (c === ",") parts += 1;
      else if (c === "." && text[i + 1] === "." && text[i + 2] !== "}")
        parts += 1;
    }
  }
  return text.length;
}

/** `a,{b,c},d`: each part expanded in turn. */
function alternatives(inner: string, older: boolean, level: number): string[] {
  const out: string[] = [];
  for (let from = 0; ; ) {
    const end = find(inner, from, ",");
    out.push(...expand(inner.slice(from, end), older, level + 1));
    if (out.length > MAX_WORDS) throw new TooMany();
    if (end === inner.length) return out;
    from = end + 1;
  }
}

/** `1..5`, `a..e`, `01..10..3`; null when it is none. */
function sequence(inner: string, older: boolean): string[] | null {
  const at = inner.indexOf("..");
  if (at <= 0) return null;
  const first = inner.slice(0, at);
  const m = /^([-+]?\d+|[A-Za-z])(?:\.\.([-+]?\d+))?$/.exec(
    inner.slice(at + 2),
  );
  if (m === null || (older && m[2] !== undefined)) return null;
  const last = m[1] as string;
  const step = Math.abs(Number(m[2] ?? 1)) || 1;
  if (/^[A-Za-z]$/.test(first) && /^[A-Za-z]$/.test(last)) {
    const from = first.charCodeAt(0);
    const to = last.charCodeAt(0);
    // Between the capitals and the small letters lie `[`, `\` and others.
    if (/[a-z]/.test(first) !== /[a-z]/.test(last)) throw new TooMany();
    return count(from, to, step).map((n) => String.fromCharCode(n));
  }
  if (!/^[-+]?\d+$/.test(first) || !/\d/.test(last)) return null;
  if (first.length > 9 || last.length > 9) throw new TooMany();
  // `{01..10}` pads every number to the widest end.
  const padded = !older && [first, last].some((s) => /^-?0\d/.test(s));
  const width = padded ? Math.max(first.length, last.length) : 0;
  return count(Number(first), Number(last), step).map((n) =>
    n < 0
      ? `-${String(-n).padStart(width - 1, "0")}`
      : String(n).padStart(width, "0"),
  );
}

function count(from: number, to: number, step: number): number[] {
  const n = Math.floor(Math.abs(to - from) / step) + 1;
  if (n > MAX_WORDS) throw new TooMany();
  const by = to < from ? -step : step;
  return Array.from({ length: n }, (_, i) => from + i * by);
}
