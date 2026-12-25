/**
 * Where in one word a path may begin (ADR 0026 and ADR 0064 amendments
 * 2026-12-24).
 *
 * `tar -C../x`, `link /OUT:..\x`, `cc -Wl,-o,x`, `lib @x`, `mytool in=a,x`:
 * only the program knows which part of a word it opens. The guards looked
 * behind `--out=` and `-C` alone, so a program allowed for the task wrote
 * outside the workspace by any other spelling.
 */
export interface Part {
  /** What stands in front of it in the word, and behind it. */
  readonly front: string;
  readonly path: string;
  readonly rest: string;
}

/** What may stand in front of a path, or end one. */
export const SIGN = /[\s=:,;@+|"'`()[\]{}<>!#?&]/;

/** Names on a disk are no longer. */
const LONGEST_NAME = 255;

/** A part, and what tells whether it can be a path without reading it to its
 *  end: a text of a hundred thousand letters has as many of them. */
export interface Begun extends Part {
  /** The first name in it, null when no name is as long. */
  readonly name: string | null;
  /** Where that name ends in the word. */
  readonly nameEnd: number;
  /** Whether a `..` stands in it. */
  readonly climbs: boolean;
}

/** For each place in a word the next one where a pattern matches, the word's
 *  length where none does. */
export function nextOf(word: string, pattern: RegExp): Int32Array {
  const next = new Int32Array(word.length + 1).fill(word.length);
  let from = 0;
  for (const { index } of word.matchAll(pattern)) {
    next.fill(index, from, index + 1);
    from = index + 1;
  }
  return next;
}

/** For each place in a word the one behind the last letter in front of it that
 *  is no dot and no blank: Windows takes those off a name. */
function solidOf(word: string): Int32Array {
  const solid = new Int32Array(word.length + 1);
  for (let i = 1; i <= word.length; i += 1) {
    const ch = word[i - 1];
    solid[i] = ch === "." || ch === " " ? (solid[i - 1] as number) : i;
  }
  return solid;
}

/**
 * The parts of a word that may each be a path, the whole word first: what
 * stands behind each sign, and behind each letter of `-xvClink` and
 * `-o2link`, to the word's end and to the next sign.
 *
 * The colon of `C:/x` is no sign, but only where `hasDrive` knows the letter
 * for a drive and a path may begin with it: `-o:/c/x` and `k=v:/c/x` hold the
 * path `/c/x`, and rode an approval as a file of a drive O or V
 * (2026-12-25). In `file:///C:/x` and `-C:/x` one begins with the letter.
 */
export function* partsOf(
  word: string,
  hasDrive: (letter: string) => boolean = () => false,
): Generator<Begun> {
  const signs: number[] = [];
  /** Those that are the colon of a drive's letter glued to what is in front. */
  const drives: number[] = [];
  for (let i = 0; i < word.length; i += 1) {
    if (!SIGN.test(word[i] as string)) continue;
    if (endsDrive(word, i)) {
      const begins = i === 1 || SIGN.test(word[i - 2] as string);
      if (!begins) drives.push(signs.length);
      else if (hasDrive(word[i - 1] as string)) continue;
    }
    signs.push(i);
  }
  const { length } = word;
  const slash = nextOf(word, /[\\/]/g);
  const solid = solidOf(word);
  const lastClimb = [...word.matchAll(/[\\/](?=\.\.(?:[\\/]|$))/g)].at(-1);
  const part = (start: number, end: number): Begun => {
    const path = word.slice(start, end);
    const nameEnd = Math.min(slash[start] as number, end);
    const at = [nameEnd, solid[nameEnd] as number].find(
      (e) => e - start <= LONGEST_NAME,
    );
    return {
      front: word.slice(0, start),
      path,
      rest: word.slice(end),
      name: at === undefined ? null : word.slice(start, at),
      nameEnd,
      climbs:
        /^\.\.(?:[\\/]|$)/.test(path) ||
        (end === length
          ? (lastClimb?.index ?? -1) >= start
          : /[\\/]\.\.(?:[\\/]|$)/.test(path)),
    };
  };
  const from = function* (start: number, sign = length): Generator<Begun> {
    for (const end of sign < length ? [length, sign] : [length])
      if (end > start && (start > 0 || end < length)) yield part(start, end);
  };
  yield part(0, length);
  const [first] = signs;
  if (!word.startsWith("-")) yield* from(0, first);
  const letters = /^-[A-Za-z0-9]+/.exec(word)?.[0].length ?? 0;
  for (let start = 2; start <= letters; start += 1) yield* from(start, first);
  for (const [i, at] of signs.entries())
    if (!beginsAddress(word, at + 1)) yield* from(at + 1, signs[i + 1]);
  for (const i of drives) yield* from((signs[i] as number) - 1, signs[i + 1]);
}

/** A colon as in `C:/x`: one letter in front, which no word ends in. */
const endsDrive = (word: string, at: number): boolean =>
  word[at] === ":" &&
  /[\\/]/.test(word[at + 1] ?? "") &&
  /(?:^|[^A-Za-z0-9])[A-Za-z]$/.test(word.slice(Math.max(0, at - 2), at));

/** The host of `https://…`: two slashes that name no machine of this
 *  network. `file://…` does. */
const beginsAddress = (word: string, at: number): boolean =>
  word.startsWith("//", at) &&
  /(?:^|[^\w+.-])(?!file:)[A-Za-z][\w+.-]+:$/i.test(
    word.slice(Math.max(0, at - 24), at),
  );
