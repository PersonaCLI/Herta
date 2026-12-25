import {
  closeSync,
  lstatSync,
  openSync,
  readlinkSync,
  readSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { open } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";

/**
 * Where a path leads on the disk (ADR 0064 amendment 2026-12-24).
 *
 * Judged as it is written, a link says nothing: `echo x > link/new.txt` was a
 * write inside the workspace, and the file was made where the link leads. The
 * guards ask here instead. Synchronous, as the classifier is: a handful of
 * looks per path, each at one name.
 */

/** Links followed one behind the other, as many as the kernel follows. */
const MAX_LINKS = 40;

const onWindows = (): boolean => process.platform === "win32";

/** A look at the disk, null when it has no answer. */
function look<T>(at: () => T): T | null {
  try {
    return at();
  } catch {
    return null;
  }
}

let seen: Map<string, unknown> | null = null;

/** Looks at each place once while `work`, which must not wait, is done: the
 *  words of a line lie in a few folders, and many checks ask about each.
 *  `among` keeps what was seen from one piece of work to the next. */
export function lookingOnce<T>(
  work: () => T,
  among: Map<string, unknown> = seen ?? new Map(),
): T {
  const before = seen;
  seen = among;
  try {
    return work();
  } finally {
    seen = before;
  }
}

/** One such look; `what` is asked of the place. */
export function once<T>(what: string, path: string, at: () => T): T {
  const key = `${what} ${path}`;
  if (seen?.has(key)) return seen.get(key) as T;
  const answer = at();
  seen?.set(key, answer);
  return answer;
}

/** Whether a path names a link itself, of any kind the disk marks as one. */
export function isLink(path: string): boolean {
  const entry = entryAt(path);
  return entry === "shut" || entry?.isSymbolicLink() === true;
}

/** Whether anything of that name is there, one that refuses the look too. */
export const isThere = (path: string): boolean => entryAt(path) !== null;

/** The name on disk, through every link. The NATIVE one: the other keeps the
 *  input's spelling, so on a case-insensitive disk `…/VERIFY/WS` stayed beside
 *  `…/verify/ws` and `.herta` writes through it were not denied (Mac findings
 *  2026-10-24, item 3). */
const realOf = (path: string): string | null =>
  once("real", path, () => look(() => realpathSync.native(path)));

/** The entry itself, a link as a link. "shut" is one that refuses the look. */
const entryAt = (path: string): Stats | "shut" | null =>
  once("entry", path, () => {
    try {
      return lstatSync(path, { throwIfNoEntry: false }) ?? null;
    } catch (err) {
      return isCode(err, "EACCES", "EPERM") ? "shut" : null;
    }
  });

const isCode = (err: unknown, ...codes: string[]): boolean =>
  codes.includes((err as NodeJS.ErrnoException).code ?? "");

/**
 * The place a path leads to, through every link on the way. What is not there
 * yet is added to the folder it would lie in. A link whose target is not there
 * leads to that target all the same: a write through it makes the file THERE.
 * The path itself where nothing resolves (a drive that is gone, links in a
 * circle).
 */
export function landingOf(path: string): string {
  let behind = "";
  let at = path;
  for (let links = 0; links < MAX_LINKS; ) {
    let folder = dirname(at);
    if (entryAt(at) === null) folder = dirname(firstGone(at));
    else {
      const real = realOf(at);
      if (real !== null) return join(real, behind);
      const here = at;
      const link = look(() => readlinkSync(here));
      if (link !== null) {
        links += 1;
        at = openedFrom(folder, link);
        continue;
      }
    }
    if (folder === at) break;
    behind = join(at.slice(folder.length), behind);
    at = folder;
  }
  return path;
}

/** The topmost place on the way to one that is not there which is not there
 *  either. Nothing can lie below it, and nothing below it is looked for: a
 *  word may name thousands of folders. */
function firstGone(path: string): string {
  const way = [path];
  for (let at = dirname(path); at !== way.at(-1); at = dirname(at))
    way.push(at);
  let gone = 0;
  let there = 1;
  const isGone = (i: number): boolean => entryAt(way[i] as string) === null;
  while (there < way.length && isGone(there)) {
    gone = there;
    there *= 2;
  }
  there = Math.min(there, way.length);
  while (there - gone > 1) {
    const between = Math.floor((gone + there) / 2);
    if (isGone(between)) gone = between;
    else there = between;
  }
  return way[gone] as string;
}

/** The path a text names from a folder as the kernel opens it: `..` is the
 *  parent of the folder a link LEADS to, not of the one the link lies in. */
export function openedFrom(folder: string, text: string): string {
  const front = isAbsolute(text) ? parse(text).root : "";
  const from = front === "" ? folder : parse(resolve(folder, text)).root;
  return namesIn(text.slice(front.length)).reduce(entered, from);
}

const namesIn = (path: string): string[] =>
  path.split(onWindows() ? /[\\/]/ : "/");

function entered(at: string, name: string): string {
  if (name === "..") return dirname(realOf(at) ?? at);
  return name === "" || name === "." ? at : join(at, name);
}

/** The path a word names whose `..` stand behind a folder, null when it holds
 *  none. `place` tells where a text without them is: the shell's own spelling
 *  of a path ends in front of the first. */
export function openedAs(
  word: string,
  place: (text: string) => string | null,
): string | null {
  return stepsOf(word, place)?.at(-1) ?? null;
}

/** Where a word with `..` in it stands in front of each, and at its end. */
function stepsOf(
  word: string,
  place: (text: string) => string | null,
): string[] | null {
  const names = namesIn(word);
  const first = names.indexOf("..");
  if (first === -1) return null;
  const front = names.slice(0, first).join("/");
  const from = place(front || (/^[\\/]/.test(word) ? "/" : "."));
  if (from === null) return null;
  const stops: string[] = [];
  let at = from;
  for (const name of names.slice(first)) {
    if (name === "..") stops.push(at);
    at = entered(at, name);
  }
  return [...stops, at];
}

/** What a link of Cygwin's own begins with. */
const LINK_TEXT = "!<symlink>";

/**
 * The link on a word's way that Git Bash follows and no other program on
 * Windows does, or null (2026-12-24). There are three kinds: `name.lnk`,
 * read-only, stands for `name`; a file that begins with `!<symlink>`; and what
 * `ln -s` makes under WSL. To Node the first is not there, the second a plain
 * file and the third refuses every look, so a read through any of them was
 * allowed as a read of nothing. Where they lead only the shell can tell, and
 * the line is refused. A clone can bring the first kind: git-lfs makes the
 * files a project locks read-only.
 */
export function shellLinkIn(
  word: string,
  place: (text: string) => string | null,
): string | null {
  if (!onWindows()) return null;
  const at = place(word);
  const paths = new Set([...(stepsOf(word, place) ?? []), ...(at ? [at] : [])]);
  for (const path of paths) {
    const link = shellLinkOn(path);
    if (link !== null) return link;
  }
  return null;
}

/** The same for one path that is already a native one. */
export function shellLinkOn(path: string): string | null {
  if (!onWindows()) return null;
  let below = "";
  const from = entryAt(path) === null ? firstGone(path) : path;
  for (let at = from; at !== below; at = dirname(at)) {
    below = at;
    const name = shellNameOf(at);
    const entry = entryAt(name);
    // Behind a link of WSL's every look is refused, and at the link itself.
    if (entry === "shut") {
      if (isLinkOfWsl(name)) return at;
      continue;
    }
    if (entry?.isSymbolicLink()) {
      const target = landingOf(name);
      return target === name ? null : shellLinkOn(target);
    }
    if (entry !== null) return holdsLinkText(name, entry) ? at : null;
    if (isShortcut(`${at}.lnk`) || isShortcut(`${at}.exe.lnk`)) return at;
  }
  return null;
}

/** One that refuses a look and can be opened as a link, of a kind Node does
 *  not read. */
function isLinkOfWsl(path: string): boolean {
  try {
    readlinkSync(path);
    return false;
  } catch (err) {
    return isCode(err, "EINVAL");
  }
}

function isShortcut(path: string): boolean {
  const entry = entryAt(path);
  return (
    entry !== null &&
    entry !== "shut" &&
    entry.isFile() &&
    (entry.mode & 0o200) === 0
  );
}

const holdsLinkText = (path: string, entry: Stats): boolean =>
  once("text", path, () => {
    const file = entry.isFile() ? look(() => openSync(path, "r")) : null;
    if (file === null) return false;
    try {
      const start = Buffer.alloc(LINK_TEXT.length);
      const read = look(() => readSync(file, start, 0, start.length, 0)) ?? 0;
      return start.toString("latin1", 0, read) === LINK_TEXT;
    } finally {
      closeSync(file);
    }
  });

/** Whether the file a path leads to is one of those that begin with
 *  `!<symlink>`, asked of many files without holding the thread. */
export async function isLinkText(path: string): Promise<boolean> {
  if (!onWindows()) return false;
  const file = await open(path, "r").catch(() => null);
  if (file === null) return false;
  try {
    const start = Buffer.alloc(LINK_TEXT.length);
    const { bytesRead } = await file.read(start, 0, start.length, 0);
    return start.toString("latin1", 0, bytesRead) === LINK_TEXT;
  } catch {
    return false; // a folder
  } finally {
    await file.close();
  }
}

/** Those of many files that {@link isLinkText} tells, a handful open at a
 *  time. */
export async function linkTextsAmong(
  paths: readonly string[],
): Promise<string[]> {
  if (!onWindows()) return [];
  const out: string[] = [];
  for (let i = 0; i < paths.length; i += 64) {
    const some = paths.slice(i, i + 64);
    const told = await Promise.all(some.map(isLinkText));
    out.push(...some.filter((_, j) => told[j]));
  }
  return out;
}

/** A name in a folder, and the one Git Bash lists `x.lnk` as when that is a
 *  link of its own. */
export function listedAs(name: string): string[] {
  return onWindows() && /\.lnk$/i.test(name)
    ? [name, name.slice(0, -".lnk".length)]
    : [name];
}

/** What the line is told about such a link. */
export const UNTOLD_LINK =
  "a link only Git Bash follows: the harness cannot tell where it leads. Name the file or folder it leads to";

/** The name Git Bash opens where the one it is given is not there: `tool` is
 *  `tool.exe`, for a write as for a read. */
export function shellNameOf(path: string): string {
  return onWindows() &&
    entryAt(path) === null &&
    entryAt(`${path}.exe`) !== null
    ? `${path}.exe`
    : path;
}
