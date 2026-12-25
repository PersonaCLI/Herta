import { accessSync, constants, opendirSync, statSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { foldName } from "../credential-denylist.js";
import { isLink, listedAs, lookingOnce, once } from "../links.js";
import { globSegmentMatches, winCanonicalizeSegment } from "../path-safety.js";

/**
 * What a pattern names on disk right now, for the few questions whose answer
 * is a NAME and not a path (ADR 0040 amendment 2026-12-24).
 *
 * bash puts the names a pattern matches in its place, and a program reads
 * them like any other word: with a file called `--output=x` in the folder,
 * `git diff *` writes that file, and `-oy` makes `sort *` overwrite `y`. The
 * card would show a star. So the classifier looks, once per pattern, in the
 * directory the command runs in.
 *
 * Synchronous, as the classifier is; bounded for the whole line, so a huge
 * folder costs a card and not a frozen window.
 */

/** Names read for one line: about a tenth of a second. */
const MAX_NAMES = 50_000;
/** What opening a folder takes, in names. */
const FOLDER = 50;
/** Paths a pattern may match before nobody counts on. */
const MAX_PATHS = 2000;

const PATTERN = /[*?[]/;

/** Whether the names a pattern puts on the line may start with a `-`: some
 *  match does, or the folder is too large to tell. */
export function mayBecomeOption(pattern: string, cwd: string): boolean {
  const [first = ""] = pattern.split("/", 1);
  if (!/^[-*?[]/.test(first) || !PATTERN.test(first)) return false;
  const names = namesIn(cwd);
  return (
    names === null ||
    names.some(
      (n) => n.name.startsWith("-") && globSegmentMatches(first, n.name),
    )
  );
}

export interface Matches {
  readonly paths: readonly string[];
  /** Some name in them holds a blank or a pattern character: outside quotes
   *  bash would cut it, or expand it again. */
  readonly loose: boolean;
  /** Those of the paths that need a look of their own: behind a link among
   *  the names, or in a `.git` or `.herta` the pattern matches. Every other
   *  one lies in the folder in front of the pattern. */
  readonly apart: readonly string[];
}

/** The paths a native, absolute pattern matches; null when they are too many
 *  to look at. */
export const matchesOf = (pattern: string): Matches | null =>
  lookingOnce(() => once("matches", pattern, () => lookUp(resolve(pattern))));

function lookUp(abs: string): Matches | null {
  const { root } = parse(abs);
  let found: Name[] = [{ name: root, apart: false }];
  let loose = false;
  let matched = false;
  for (const segment of abs
    .slice(root.length)
    .split(/[\\/]/)
    .filter((s) => s !== "")) {
    if (!PATTERN.test(segment)) {
      found = found.map(({ name, apart }) => {
        const path = join(name, segment);
        return { name: path, apart: apart || (matched && isLink(path)) };
      });
      continue;
    }
    matched = true;
    const next: Name[] = [];
    for (const dir of found) {
      const names = namesIn(dir.name);
      if (names === null) return null;
      for (const { name, apart } of names) {
        if (!globSegmentMatches(segment, name)) continue;
        next.push({ name: join(dir.name, name), apart: apart || dir.apart });
        loose ||= /[\s*?[\]\\]/.test(name);
      }
      if (next.length > MAX_PATHS) return null;
    }
    found = next;
  }
  return {
    paths: found.map((f) => f.name),
    loose,
    apart: found.filter((f) => f.apart).map((f) => f.name),
  };
}

interface Name {
  readonly name: string;
  /** The folder's listing marks it as a link, or it is git's or the
   *  harness's own folder. */
  readonly apart: boolean;
}

const OWN_FOLDER = /^\.(?:git|herta)$/i;

/** The names in a directory, none when there is no such directory (bash
 *  matches nothing there); null when they are too many, or the line's other
 *  patterns took what may be read. */
const namesIn = (dir: string): Name[] | null =>
  once("names", dir, () => readNames(dir));

function readNames(dir: string): Name[] | null {
  const read = once("names read", "", () => ({ count: 0 }));
  read.count += FOLDER;
  if (read.count > MAX_NAMES) return null;
  const names: Name[] = [];
  try {
    // `readdirSync` would read a folder of any size to its end.
    const handle = opendirSync(dir);
    try {
      for (;;) {
        const entry = handle.readSync();
        if (entry === null) return names;
        read.count += 1;
        if (read.count > MAX_NAMES) return null;
        for (const name of listedAs(entry.name))
          names.push({
            name,
            apart:
              entry.isSymbolicLink() ||
              name !== entry.name ||
              OWN_FOLDER.test(name),
          });
      }
    } finally {
      handle.closeSync();
    }
  } catch {
    return [];
  }
}

/**
 * Whether a folder may hold what a name opens there: false only where its
 * listing says that it does not. So a text of thousands of words is told from
 * paths by one look, and not by one for each word (2026-12-25).
 */
export function mayHold(dir: string, name: string): boolean {
  const held = once("held", dir, () => {
    const names = (namesIn(dir) ?? []).map((n) => foldName(n.name));
    return new Set([...names, ...names.map((n) => n.replace(/\.exe$/, ""))]);
  });
  // Too many, or none that anybody shows; and the listing has no short names.
  if (held.size === 0) return true;
  if (process.platform === "win32" && name.includes("~")) return true;
  const opened = winCanonicalizeSegment(name);
  return opened === "" || opened === "." || held.has(foldName(opened));
}

/** Whether a `cd` to this place works now. */
export const canEnter = (dir: string): boolean =>
  once("enter", dir, () => {
    try {
      if (!statSync(dir).isDirectory()) return false;
      if (process.platform !== "win32") accessSync(dir, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
