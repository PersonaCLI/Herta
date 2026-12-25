import { readdir, realpath } from "node:fs/promises";
import { basename, join, parse, relative, resolve } from "node:path";
import { foldName, isCredentialPath } from "../credential-denylist.js";
import {
  isLinkText,
  linkTextsAmong,
  listedAs,
  lookingOnce,
  openedAs,
  shellLinkIn,
  shellLinkOn,
  UNTOLD_LINK,
} from "../links.js";
import {
  globSegmentMatches,
  openedByWindows,
  resolveSafePath,
  type SafePathDenied,
} from "../path-safety.js";
import { readerPathCandidates } from "./classifier.js";
import { comparedByDiff, gitOpens } from "./known-options.js";

/**
 * The fs-based half of the reader-argv guard (audit T3.4). The synchronous
 * classifier can only inspect argv TEXT, so a workspace file with an innocent
 * basename that is actually a SYMLINK to `~/.ssh/id_rsa` (or anywhere outside
 * the repo) passed `readerArgvGuard` and was auto-allowed — the OS followed
 * the link and the credential's contents entered the tool result, the
 * evidence store, `.herta/logs`, and the prompt tail. read_file /
 * search_text / glob already realpath every target through
 * resolveSafePath; run_command's readers were the one gap.
 *
 * This mirrors that: for each file-path operand of an allow-listed reader,
 * canonicalize it against the EFFECTIVE cwd and, if it resolves to an
 * existing file whose real target leaves the workspace or names credential
 * material, DENY (matching read_file's hard-deny; ask would be worse — the
 * displayed command `cat notes.txt` HIDES that it really reads id_rsa, so the
 * user can't knowingly approve it).
 *
 * Only EXISTING operands are checked: a grep/find PATTERN or a not-yet-created
 * name doesn't resolve to a file (realpath throws) and is skipped, so no false
 * denials — and a reader can't exfiltrate a file that doesn't exist. The
 * textual absolute/parent/credential-name cases stay in the classifier's
 * `readerArgvGuard` (ask), where the user sees the real target.
 *
 * Returns the first denial, or null when every operand is safe / not a reader.
 * Runs in the permission rule (where deny gates execution) AND at tool
 * execution time (defense-in-depth against a symlink swapped in the window
 * between the permission check and the spawn).
 *
 * Read carve-outs (large-document lab, 2026-08-23): this guard only ever
 * judges the operands of a READ-ONLY command, so it carries the same three
 * read carve-outs `str_replace_editor view` has — attachments (ADR 0033),
 * harness evidence (ADR 0025 slice 2) and the redacted logs (ADR 0036). It
 * did not, and under the minimal contract (the default since 2026-08-17)
 * that was the ONLY reader without them: `sed -n '1,400p'
 * .herta/attachments/<sid>/report.pdf.txt` was hard-denied with "denied
 * segment: .herta", while `str_replace_editor view` of the same path passed.
 * A one-screen document survived on `view` alone; anything longer hit the
 * 16K clip whose note says "grep -n inside the file" — and grep was denied.
 * 板砖 worked around it by `cp`-ing the document into the workspace root
 * (an ask, and a copy of the user's document in their repo — the storage
 * shape ADR 0033 rejected) or by hiding the path in a shell variable (an
 * unrecognised command, so one approval card per chunk). The structural
 * `.herta` denial is the only check the carve-outs skip: the credential
 * basename/directory denylist still runs on the realpath'd target, and
 * every shell output is redacted before it reaches the model or the record.
 */
const READER_CARVE_OUTS = {
  allowAttachmentPaths: true,
  allowHarnessReadPaths: true,
  allowEvidenceExcerptPaths: true,
} as const;
/**
 * A recovery hint for the one denial that reads as a dead end (live vision
 * probe, 2026-08-27).
 *
 * `.herta/` holds settings, project memory and every transcript, so listing
 * it stays denied — but the model's orientation reflex is `ls`/`find` over
 * the directory it was pointed at, and a bare "denied segment: .herta" told
 * it the attachments were unreachable. In two of three live briefs it then
 * gave up without ever opening the file it had been handed the path to.
 *
 * The carve-out it needed was already there: `.herta/attachments/<session>/`
 * and below IS readable, by path. This says so, at the exact moment the
 * model is deciding whether to give up. The GUARD is unchanged — an allow is
 * still earned, not widened (ADR 0045's lesson); only the message improves.
 */
function hintFor(candidate: string, code: string): string {
  if (code !== "path_denied") return "";
  const normalized = candidate.replace(/\\/g, "/");
  if (!/(^|\/)\.herta(\/|$)/.test(normalized)) return "";
  return " (listing .herta is denied; an attachment under .herta/attachments/<session>/, or a page web_fetch saved under .herta/web/, is readable directly by its full path)";
}

/** What one pass over a line's reads has seen so far: thousands of its words
 *  may name one file, or files of one folder (2026-12-25). */
export class Looks {
  /** For `lookingOnce`. */
  readonly places = new Map<string, unknown>();
  /** Words that were found to be fine. */
  readonly fine = new Set<string>();
  private readonly folders = new Map<string, Promise<Entry[] | null>>();

  entriesOf(folder: string): Promise<Entry[] | null> {
    const known = this.folders.get(folder) ?? entriesOf(folder);
    this.folders.set(folder, known);
    return known;
  }
}

/** What a shell line knows of its words, and a plain argv does not. */
export interface LineWords {
  readonly looks?: Looks;
  /** The shell's spelling of an absolute path as the native one (Git Bash's
   *  `/c/Users/…`): read raw, it resolved to `C:\c\Users\…`, which does not
   *  exist, and was skipped (review 2026-10-30). */
  native?(path: string): string | null;
  /** The line asks, and its card shows this path: the owner decides. */
  shown?(path: string): boolean;
  /** The shell makes the paths it matches of this word. */
  expands?(word: string): boolean;
}

/** More names than are looked at before a line runs. The owner may know the
 *  folders, so the line asks where one that was looked at is refused. */
export interface TooMany {
  readonly ok: false;
  readonly code: "too_many";
  readonly message: string;
}

const tooMany = (message: string): TooMany => ({
  ok: false,
  code: "too_many",
  message,
});

/** What a permission rule makes of it. */
export const askAbout = ({ message }: TooMany) =>
  ({
    kind: "ask",
    risk: "workspace_read",
    code: "command_ask_recursive_read",
    reason: message,
  }) as const;

export async function checkReaderArgvPaths(
  workspaceRoot: string,
  effectiveCwd: string,
  argv: readonly string[],
  line: LineWords = {},
): Promise<SafePathDenied | TooMany | null> {
  const { native } = line;
  const check = (paths: readonly string[]) =>
    checkReadPaths(workspaceRoot, effectiveCwd, paths, undefined, line);
  if (argv[0] === "git") {
    // In a folder that is no repository `git diff a b` opens both, through a
    // link too. What git keeps track of it may show, whatever its name.
    for (const path of new Set(gitOpens(argv[1] ?? "", argv.slice(2)))) {
      const denial = await check([path]);
      if (denial?.code === "path_outside_workspace") return denial;
    }
    return null;
  }
  const candidates = readerPathCandidates(argv, line.expands);
  if (candidates === null) return null;
  const denial = await check(candidates);
  if (denial !== null || argv[0] !== "diff") return denial;
  const printed = await printedByDiff(argv.slice(1), (p) =>
    resolve(effectiveCwd, native?.(p) ?? p),
  );
  if (printed === null)
    return tooMany(
      `diff prints the files both folders hold, a credential among them too, and they hold more than ${MAX_DIFFED} names, too many to check — compare smaller folders, or leave some out with --exclude=<name>`,
    );
  return checkReadPaths(
    workspaceRoot,
    effectiveCwd,
    printed,
    (path) =>
      `diff would print ${relative(effectiveCwd, path)} (leave it out with --exclude=${basename(path)})`,
  );
}

/** Past this many names a `diff` of folders is not looked through. */
const MAX_DIFFED = 20_000;

/**
 * What `diff` prints and its words do not name (2026-12-24): of two folders the
 * files of one name, `.env` among them, with `-r` in the folders below as well
 * and with `-N` those only one side has; of a folder and a file, the folder's
 * file of that name. A plain file in a folder of the workspace is the
 * workspace's own, so only links and the names that may be denied come back.
 * Two folders compared before, by whatever way round, hold nothing new. Null
 * past {@link MAX_DIFFED}.
 */
async function printedByDiff(
  args: readonly string[],
  at: (path: string) => string,
): Promise<string[] | null> {
  const { paths, below, absentToo, leftOut } = comparedByDiff(args);
  const sides = await Promise.all(
    paths.map(at).map(async (path) => {
      return { path, real: (await realOf(path)) ?? path };
    }),
  );
  const pairs = sides.flatMap((a, i) =>
    sides.slice(i + 1).map((b) => ({ a, b })),
  );
  const named = pairs.length;
  const compared = new Set<string>();
  const out: string[] = [];
  let names = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i] as (typeof pairs)[number];
    const once = `${pair.a.real}\0${pair.b.real}`;
    if (compared.has(once)) continue;
    compared.add(once);
    const { path: a } = pair.a;
    const { path: b } = pair.b;
    const inA = await entriesOf(a);
    const inB = await entriesOf(b);
    if (i < named && inA !== null && inB === null)
      out.push(join(a, basename(b)));
    if (i < named && inB !== null && inA === null)
      out.push(join(b, basename(a)));
    for (const [side, inside, opposite, across] of [
      [pair.a, inA, pair.b, inB],
      [pair.b, inB, pair.a, inA],
    ] as const) {
      const folder = side.path;
      const known = new Set(across?.map((e) => foldName(e.name)));
      const plain: string[] = [];
      for (const entry of inside ?? []) {
        names += 1;
        const shared = known.has(foldName(entry.name));
        if ((!shared && !absentToo) || leftOut(entry.name)) continue;
        const path = join(folder, entry.name);
        if (needsLook(entry, path)) out.push(path);
        else if (entry.kind === "file") plain.push(path);
        // One pair for the two folders of a name.
        if (below && entry.kind !== "file" && !(shared && side === pair.b))
          pairs.push({
            a: await enter(side, entry),
            b: await enter(opposite, entry),
          });
      }
      if (names > MAX_DIFFED) return null;
      out.push(...(await linkTextsAmong(plain)));
    }
  }
  return out;
}

/** A folder as it is named, and as it is on disk. */
interface Side {
  readonly path: string;
  readonly real: string;
}

async function enter(side: Side, { name, kind }: Entry): Promise<Side> {
  const path = join(side.path, name);
  const real = kind === "link" ? await realOf(path) : join(side.real, name);
  return { path, real: real ?? path };
}

interface Entry {
  readonly name: string;
  readonly kind: "link" | "folder" | "file";
}

/** Whether something in a folder of the workspace may lie outside, or be kept
 *  from readers for its name. */
const needsLook = ({ name, kind }: Entry, path: string): boolean =>
  kind === "link" || name.startsWith(".") || isCredentialPath(path);

/** What a folder holds, null when it is none. */
async function entriesOf(folder: string): Promise<Entry[] | null> {
  const found = await readdir(folder, { withFileTypes: true }).catch(
    () => null,
  );
  if (found === null) return null;
  return found.flatMap((e) =>
    listedAs(e.name).map((name) => ({
      name,
      kind:
        e.isSymbolicLink() || name !== e.name
          ? "link"
          : e.isDirectory()
            ? "folder"
            : "file",
    })),
  );
}

/**
 * The same realpath check for paths a line READS that are no reader's
 * operands: a shell's `<` input redirect. `cat notes` was denied when
 * `notes` linked to a file outside the workspace, and `cat < notes` was
 * allowed with no card — the tokenizer takes the target out of the words,
 * so the operand check never saw it (Mac findings 2026-10-24, item 4; every
 * POSIX shell). `describe` names the path the way the line spelled it.
 */
export async function checkReadPaths(
  workspaceRoot: string,
  effectiveCwd: string,
  paths: readonly string[],
  describe: (path: string) => string = (path) =>
    `read-only command targets ${path}`,
  { native, shown, looks = new Looks() }: LineWords = {},
): Promise<SafePathDenied | null> {
  const seeing = <T>(work: () => T): T => lookingOnce(work, looks.places);
  for (const cand of paths) {
    // A word written twice is looked at once: `cat * * …` took minutes.
    const word = `${native !== undefined} ${effectiveCwd} ${cand}`;
    if (looks.fine.has(word) || seeing(() => shown?.(cand))) continue;
    const refused = (
      code: SafePathDenied["code"],
      why: string,
    ): SafePathDenied => ({
      ok: false,
      code,
      message: `${describe(cand)} → ${why}${hintFor(cand, code)}`,
    });
    const untold = (link: string): SafePathDenied =>
      refused(
        "path_outside_workspace",
        `${relative(effectiveCwd, link)} is ${UNTOLD_LINK}`,
      );
    const place = placeIn(effectiveCwd, native);
    const onTheWay = seeing(() => shellLinkIn(cand, place));
    if (onTheWay !== null) return untold(onTheWay);
    const named = seeing(() => placesOf(cand, place));
    // A pattern is read as what bash expands it to: skipping it let `cat
    // l?nked/secret.txt` read through a link `cat linked/secret.txt` was
    // refused for (review 2026-10-30). And as it stands, which is what bash
    // opens when nothing matches: a file called so hid the match (2026-12-24).
    const matches = /[*?[]/.test(cand) ? await globMatches(named, looks) : [];
    if (matches === null)
      return refused(
        "path_denied",
        `the pattern matches more than ${MAX_GLOB_MATCHES} paths, too many to check; name the files, or search with git grep`,
      );
    for (const path of new Set([...named, ...matches])) {
      const real = await realOf(path);
      // Nothing there leaks nothing — unless only the shell can see it.
      if (real === null) {
        const link = seeing(() => shellLinkOn(path));
        if (link !== null) return untold(link);
        continue;
      }
      if (await isLinkText(real)) return untold(path);
      // An existing canonical path; resolveSafePath re-realpaths it
      // (idempotent) and applies the SAME workspace-prefix + credential
      // denylist that guards read_file, inheriting its Windows case handling.
      const r = await resolveSafePath(workspaceRoot, real, READER_CARVE_OUTS);
      if (!r.ok) return refused(r.code, r.message);
    }
    looks.fine.add(word);
  }
  return null;
}

/** Where a text that names a path is. */
function placeIn(
  cwd: string,
  native: LineWords["native"],
): (text: string) => string {
  // resolve() (not join) so a Windows DRIVE-RELATIVE operand like `E:.env`
  // canonicalizes the way the OS actually opens it — against drive E's cwd
  // (the workspace) — instead of the literal `E:\HERTA\E:.env` a naive join
  // produces (which realpaths to ENOENT and was silently skipped, leaking a
  // workspace credential; audit T3.4 review). resolve() also subsumes the
  // genuinely-absolute case.
  return (text) => resolve(cwd, native?.(text) ?? text);
}

/** Where a word is as it is spelled, where the kernel finds it when a `..`
 *  stands behind a link (`ls link/..`), and where a program of Windows does
 *  (`rg x link.`). */
function placesOf(word: string, place: (text: string) => string): string[] {
  const named = [place(word), openedAs(word, place) ?? []].flat();
  return [...named, ...named.flatMap((path) => openedByWindows(path) ?? [])];
}

/** The real path of a file as the shell opens it, `tool.exe` for a `tool`
 *  that is not there; null when nothing is. */
async function realOf(path: string): Promise<string | null> {
  const real = (at: string): Promise<string | null> =>
    realpath(at).catch(() => null);
  return (
    (await real(path)) ??
    (process.platform === "win32" ? await real(`${path}.exe`) : null)
  );
}

/**
 * The folders whose names a line's patterns put on it: bash lists them itself,
 * whatever the program is, and `echo linked/*` told what lies behind a link
 * `ls linked` was refused for (2026-12-24). The first that may not be listed,
 * or null.
 */
export async function checkListedFolders(
  workspaceRoot: string,
  effectiveCwd: string,
  patterns: readonly string[],
  { native, shown, looks = new Looks() }: LineWords = {},
): Promise<SafePathDenied | TooMany | null> {
  const seeing = <T>(work: () => T): T => lookingOnce(work, looks.places);
  for (const pattern of new Set(patterns)) {
    if (seeing(() => shown?.(pattern))) continue;
    const place = placeIn(effectiveCwd, native);
    for (const at of seeing(() => placesOf(pattern, place))) {
      const listed = await foldersListed(at, looks);
      if (listed === null)
        return tooMany(
          `the pattern ${pattern} goes through more than ${MAX_LISTED} names, too many to check for a link out of the workspace — name the folders`,
        );
      const denial = await checkReadPaths(
        workspaceRoot,
        effectiveCwd,
        listed,
        (folder) =>
          `the pattern ${pattern} lists ${relative(effectiveCwd, folder) || "."}`,
        { looks },
      );
      if (denial !== null) return denial;
    }
  }
  return null;
}

/** Past this many names a pattern's folders are not gone through. */
const MAX_LISTED = 20_000;

/** Of the folders a pattern lists, those that need a look: the ones its own
 *  words name, and of those it matches what `needsLook`, a file that Git Bash
 *  takes for a link among them. Null past {@link MAX_LISTED}. */
async function foldersListed(
  abs: string,
  looks: Looks,
): Promise<string[] | null> {
  const { root } = parse(abs);
  const segments = abs.slice(root.length).split(/[\\/]/).filter(Boolean);
  const last = segments.reduce((at, s, i) => (/[*?[]/.test(s) ? i : at), -1);
  let folders = [{ path: root, look: true }];
  const out: string[] = [];
  let names = 0;
  for (const [i, segment] of segments.slice(0, last + 1).entries()) {
    if (!/[*?[]/.test(segment)) {
      folders = folders.map(({ path }) => ({
        path: join(path, segment),
        look: true,
      }));
      continue;
    }
    out.push(...folders.filter((f) => f.look).map((f) => f.path));
    if (i === last) break;
    const below: typeof folders = [];
    for (const { path } of folders) {
      const entries = (await looks.entriesOf(path)) ?? [];
      names += entries.length;
      if (names > MAX_LISTED) return null;
      const files: string[] = [];
      for (const entry of entries) {
        if (!globSegmentMatches(segment, entry.name)) continue;
        const at = join(path, entry.name);
        if (entry.kind === "file") files.push(at);
        else below.push({ path: at, look: needsLook(entry, at) });
      }
      for (const link of await linkTextsAmong(files))
        below.push({ path: link, look: true });
    }
    folders = below;
  }
  return out;
}

/** Past this many matches a read's pattern is refused unread. */
const MAX_GLOB_MATCHES = 1000;

/** The existing paths some patterns name; null past
 *  {@link MAX_GLOB_MATCHES}. */
async function globMatches(
  patterns: readonly string[],
  looks: Looks,
): Promise<string[] | null> {
  const paths: string[] = [];
  for (const pattern of patterns) {
    const found = await matchesOf(pattern, looks);
    if (found === null) return null;
    paths.push(...found);
  }
  return paths;
}

/** Of one pattern, segment by segment, as bash expands it (a leading `.` must
 *  be spelled, `globSegmentMatches`). */
async function matchesOf(abs: string, looks: Looks): Promise<string[] | null> {
  const { root } = parse(abs);
  let paths = [root];
  for (const segment of abs
    .slice(root.length)
    .split(/[\\/]/)
    .filter((s) => s.length > 0)) {
    const next: string[] = [];
    for (const dir of paths) {
      if (!/[*?[]/.test(segment)) {
        next.push(join(dir, segment));
        continue;
      }
      for (const { name } of (await looks.entriesOf(dir)) ?? [])
        if (globSegmentMatches(segment, name)) next.push(join(dir, name));
    }
    if (next.length > MAX_GLOB_MATCHES) return null;
    paths = next;
  }
  return paths;
}
