import { existsSync, statSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import {
  isAbsolute,
  join,
  parse,
  relative as relativePath,
  resolve,
  sep,
} from "node:path";
import { harnessHomeDir, isPathInside, workspacesBaseDir } from "@herta/core";
import {
  foldName,
  hasCredentialSequence,
  isCredentialBasename,
  isSensitiveSegment,
} from "./credential-denylist.js";
import { landingOf } from "./links.js";

export interface SafePathOk {
  ok: true;
  resolved: string;
  relative: string;
}
export interface SafePathDenied {
  ok: false;
  code: "path_denied" | "path_outside_workspace";
  message: string;
}
export type SafePathResult = SafePathOk | SafePathDenied;

/** Whole-directory-tree denials (audit T3.4): `.git` protects git internals;
 *  `.herta` is harness-owned state (memory, capsules, logs, transcript,
 *  secrets, keys) that no TOOL has any business reading or writing — the
 *  harness writes it via direct node:fs, never through resolveSafePath, so
 *  this denies the tool path without touching legitimate harness writes.
 *  Promoted from the former `.herta/keys` PAIR (which left the rest of
 *  `.herta` tool-writable). Credential basenames + `.ssh`/`.aws`/`.gnupg`
 *  segments are owned by credential-denylist.ts (shared with the run_command
 *  classifier). */
const DENY_SEGMENTS_EXACT = [".git", ".herta"];

/**
 * Harness-evidence prefixes a READ may opt into (ADR 0025 slice 2).
 * `.herta` stays a whole-tree denial for every mutation and for listing;
 * these two subtrees hold ONLY output the harness itself wrote FOR the
 * model, so letting `read_file` (and only `read_file`) follow the "full
 * output at <path>" pointers is re-reading what the model already saw in
 * truncated form, not a new information channel. Everything else under
 * `.herta` (memory, capsules, transcript, keys) stays denied.
 *
 * Redaction is NOT uniform across the two, and the claim that it was is what
 * this paragraph used to say (audit BL17). `run_command` logs ARE
 * secret-redacted at capture time; `.herta/tool-results` is written verbatim,
 * because `read_file` is the one tool whose output never passes through
 * `redactSecrets` — redacting on the way to disk would desync the persisted
 * bytes from what the model already received and break offset/limit re-reads
 * of the same file.
 *
 * That is sound for THIS boundary: the model is re-reading its own prior tool
 * output, so redaction would hide nothing it has not already seen. It stops
 * being sound the moment those bytes reach a surface the model's own context
 * is not already equivalent to. Any future EXPORT path — a bug-report bundle,
 * a support upload, a "share this session" feature — must redact at that
 * boundary, and must not assume the file on disk is already clean.
 *
 * Symlink safety: the check runs on the POST-realpath relative path, so
 * a symlink planted inside `.herta/logs/` pointing at `.herta/keys/…`
 * (or outside the workspace) resolves to its target first and is judged
 * on where it actually lands — the carve-out cannot be used as a hop.
 * The credential-basename check below still applies inside the carve-out
 * (fail-closed for anything key-shaped, whoever wrote it).
 */
const HARNESS_READ_PREFIXES = [".herta/logs/", ".herta/tool-results/"];

/**
 * User-supplied documents the 开拓者 attached to a session (ADR 0033).
 *
 * A THIRD class, deliberately not folded into HARNESS_READ_PREFIXES above,
 * because the two carve-outs answer different questions and one flag meaning
 * both would leave the next reader guessing which applied:
 *
 *   - HARNESS_READ_PREFIXES is for NAVIGATING harness internals — output the
 *     harness wrote for the model, which the model has already seen in
 *     truncated form. `read_file` only. `show_excerpt` is deliberately
 *     excluded (ADR 0027 §5, pinned by a test): presenting harness internals
 *     to the user is not what that tool is for.
 *   - This one is USER CONTENT that merely happens to live under a harness
 *     directory, so it is stored session-scoped and disappears with the
 *     session. Presenting it back to the user is precisely the point — a
 *     document Herta can read but can never quote would answer half the
 *     request — so `show_excerpt` DOES get this one.
 *
 * Same guarantees as the harness carve-out and for the same reasons: judged on
 * the POST-realpath relative path, so a symlink planted in the attachments dir
 * is resolved to its target and judged on where it lands; must be a file
 * strictly beneath the prefix; skips only the structural `.herta` denial, so
 * the credential-basename and credential-directory checks still run over
 * whatever the user handed us.
 *
 * `.herta/web/` rides the same flag (ADR 0080): the pages `web_fetch` stored,
 * redacted at write. Content brought into the session rather than harness
 * internals — 板砖 reads the rest of a page there, quotes it back with
 * `show_excerpt`, and cites it in `report_finding`.
 */
const ATTACHMENT_READ_PREFIXES = [
  ".herta/attachments/",
  ".herta/web/",
  // What the page steps saw: whole trees and screenshots (ADR 0083 §11).
  ".herta/browser/",
];

/**
 * Shell-output evidence the model may EXCERPT back to the user (ADR 0036,
 * amending ADR 0027 §5's blanket exclusion — persona E2E 2026-08-11).
 *
 * A FOURTH class, and deliberately `.herta/logs/` ONLY — not
 * `.herta/tool-results/`, though both are readable via the harness carve-out
 * above. The asymmetry is the redaction boundary documented on
 * HARNESS_READ_PREFIXES: `run_command` logs pass `redactSecrets` at capture
 * time, so quoting them to the user surfaces nothing the redactor let
 * through; `tool-results` is written VERBATIM (a deliberate choice — see
 * that comment), so presenting it would turn an unredacted internal file
 * into user-facing text. Quote-grade evidence is the redacted subtree alone.
 *
 * Why amend §5 at all: the E2E showed the one honest way to answer "念给我
 * 听那行输出" is a bounded excerpt of the persisted log — the backend tried
 * exactly that three times and was denied, leaving paraphrase (or worse) as
 * the only path to a receipt the user asked to hear verbatim.
 */
const EVIDENCE_EXCERPT_PREFIXES = [".herta/logs/"];

/**
 * The one harness directory a DISCOVERY tool may enter (persona re-test
 * 2026-08-11 residual).
 *
 * ADR 0036 opened `.herta/logs/` to `read_file`/`show_excerpt` by full path,
 * which is enough only if you already know the filename — and the names are
 * `<uuid>-call_NN_<opaque>.log`. Both re-test arcs watched the backend burn
 * calls guessing (`.herta/logs/*call_00*`, then `.herta/logs/*`, then
 * `.herta` itself → path_denied), and in one of them Herta filled the gap by
 * reciting the log line from memory. A receipt you cannot FIND is barely a
 * receipt.
 *
 * Deliberately its own constant, not a member of the prefix lists above,
 * because it is the only carve-out that must also match the directory ITSELF
 * (`.herta/logs`, no trailing slash) — the others are strictly-beneath file
 * reads. `.herta` stays denied (its siblings are keys, memory, transcripts),
 * and `.herta/tool-results` stays denied for discovery exactly as it is for
 * excerpting: it is written unredacted.
 */
const EVIDENCE_DISCOVERY_ROOT = ".herta/logs";

function isWindows(): boolean {
  return process.platform === "win32";
}

/**
 * Fold the case the FILESYSTEM folds. Windows always; macOS too (platform
 * review 2026-09-23): APFS and HFS+ are case-insensitive by default, so there
 * `.GIT/hooks/…` IS `.git/hooks/…` and a `Head` file completes a bare-repo
 * shape git will run hooks from — while the old Windows-only fold compared
 * them case-sensitively and let both through. A case-SENSITIVE APFS volume
 * (a rare, deliberate format) makes this stricter than needed: an unrelated
 * `.GIT` directory is denied there, which is the fail-closed direction.
 * Linux filesystems are case-sensitive, so nothing folds. macOS folds as
 * the credential checks do (`foldName`): APFS opens `objectſ` for `objects`
 * (Mac findings 2026-10-24, item 5); NTFS does not fold `ſ`.
 */
function caseNormalize(s: string): string {
  if (process.platform === "darwin") return foldName(s);
  return isWindows() ? s.toLowerCase() : s;
}

/** The name Win32 will ACTUALLY open for a path component (audit T3.4 review):
 *  CreateFileW trims trailing dots and spaces, and an NTFS alternate-data-
 *  stream suffix (`name::$DATA`) opens the default stream `name`. Without this
 *  normalization the write path — which re-joins a NONEXISTENT basename
 *  verbatim (write_new_file never realpaths a live inode) — compared `.env `
 *  / `id_rsa.` / `.git ` / `.env::$DATA` against the denylist, all misses, yet
 *  the write landed on the denied target after the OS trimmed the suffix.
 *  POSIX keeps trailing dots/spaces significant and allows colons, so this is
 *  a Windows-only normalization. */
export function winCanonicalizeSegment(seg: string): string {
  if (!isWindows()) return seg;
  return seg.replace(/:.*$/, "").replace(/[. ]+$/, "");
}

/**
 * The path a program of Windows opens for a native one, null when it is the
 * same (2026-12-25). Win32 takes the dots off the end of a name, blanks too,
 * and a stream's name: `rg KEY 'link./x'` read through `link` and `rg KEY
 * 'key.pem '` the key, where Node and Git Bash's own programs find nothing.
 */
export function openedByWindows(path: string): string | null {
  if (!isWindows()) return null;
  const { root } = parse(path);
  const names = path.slice(root.length).split(/[\\/]/);
  const opened = names.map((name) => winCanonicalizeSegment(name) || name);
  return opened.some((name, i) => name !== names[i])
    ? join(root, ...opened)
    : null;
}

/** git's own `is_git_directory` shape: a HEAD file beside `objects/` and
 *  `refs/` directories. A directory shaped like this is a bare repo to git —
 *  it will happily run hooks from it. Sync and cheap (three stats), callable
 *  from the sync shell classifier. */
function isGitDirShaped(dir: string): boolean {
  try {
    const head = join(dir, "HEAD");
    return (
      existsSync(head) &&
      statSync(head).isFile() &&
      existsSync(join(dir, "objects")) &&
      statSync(join(dir, "objects")).isDirectory() &&
      existsSync(join(dir, "refs")) &&
      statSync(join(dir, "refs")).isDirectory()
    );
  } catch {
    return false;
  }
}

/** True when `dir` holds an entry named `name` matching `kind` — name folded
 *  the way the filesystem folds it (Windows opens `head` for `HEAD`). */
function hasEntry(dir: string, name: string, kind: "file" | "dir"): boolean {
  try {
    const p = join(dir, name);
    if (!existsSync(p)) return false;
    const st = statSync(p);
    return kind === "file" ? st.isFile() : st.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Denial message when WRITING `resolvedAbsolute` would create — or feed —
 * a bare-repo shape outside `.git` (ADR 0049 §6), else null.
 *
 * The vector: git treats any directory holding the `HEAD`+`objects/`+`refs/`
 * triple as a bare repository and runs hooks from it, so a write that
 * completes the triple at the workspace root (or any subdirectory the shell
 * can cd into) plus one ordinary git command is code execution — and the
 * per-segment `.git` denial never fires because no segment is `.git`.
 *
 * Deliberately the PRECISE rule, not a name blocklist: plenty of honest
 * projects have `objects/` or `hooks/` directories, so a write is denied only
 * when it is the FINAL missing piece of the triple or lands in the hooks /
 * internals of a directory that already has the whole shape. Sync fs, bounded
 * by path depth. Exported for the bash redirect guard.
 */
export function gitDirShapeWriteDenial(
  workspaceRoot: string,
  resolvedAbsolute: string,
): string | null {
  if (!isPathInside(workspaceRoot, resolvedAbsolute, { strict: true })) {
    return null;
  }
  const rel = relativePath(workspaceRoot, resolvedAbsolute);
  const raw = rel.split(sep);
  for (let i = 0; i < raw.length; i++) {
    const seg = caseNormalize(winCanonicalizeSegment(raw[i] as string));
    if (!GIT_DIR_NAMES.has(seg)) continue;
    const dir = join(workspaceRoot, ...raw.slice(0, i));
    const isLast = i === raw.length - 1;
    // Writing HEAD where objects/ and refs/ already sit completes the triple.
    // POSIX git wants the exact spelling `HEAD`; a case-insensitive
    // filesystem opens `head` for it, which caseNormalize mirrors.
    if (isLast && seg === caseNormalize("HEAD")) {
      if (hasEntry(dir, "objects", "dir") && hasEntry(dir, "refs", "dir")) {
        return `writing ${rel} would complete a bare-repository shape (HEAD beside objects/ and refs/) — git would run hooks from this directory`;
      }
    }
    // Writing INTO objects/ or refs/ where HEAD and the other half already
    // exist completes it from the other side.
    if (!isLast && (seg === "objects" || seg === "refs")) {
      const sibling = seg === "objects" ? "refs" : "objects";
      if (hasEntry(dir, "HEAD", "file") && hasEntry(dir, sibling, "dir")) {
        return `writing ${rel} would complete a bare-repository shape at ${dir === workspaceRoot ? "the workspace root" : dir} — git would run hooks from this directory`;
      }
    }
    // Hooks inside an already-complete shape are the payload itself.
    if (!isLast && seg === "hooks" && isGitDirShaped(dir)) {
      return `writing ${rel} targets the hooks of a bare-repository-shaped directory — git runs these as programs`;
    }
  }
  return null;
}

/** The names {@link gitDirShapeWriteDenial} looks at. */
const GIT_DIR_NAMES: ReadonlySet<string> = new Set([
  "objects",
  "refs",
  "hooks",
  caseNormalize("HEAD"),
]);

/** Where a path leads ({@link landingOf}), as two of them can be compared: on
 *  macOS the Data volume's firmlink spelling is folded too, and the name is
 *  taken in NFC — APFS opens either normalization. */
const canonical = (path: string): string => darwinCanonical(landingOf(path));

/** `/System/Volumes/Data/Users/x` IS `/Users/x` on macOS — the firmlink,
 *  which even the native realpath leaves as spelled — and an NFD name is the
 *  NFC one. Identity elsewhere. */
function darwinCanonical(p: string): string {
  if (process.platform !== "darwin") return p;
  const DATA = "/System/Volumes/Data";
  const unlinked = p.startsWith(`${DATA}/`) ? p.slice(DATA.length) : p;
  return unlinked.normalize("NFC");
}

/** Both on one UNC share or neither: canonicalizing a share the workspace
 *  is not on would block the main thread on a network timeout for nothing
 *  (ADR 0068), and it cannot be the workspace. */
function mayShareSpelling(root: string, target: string): boolean {
  const unc = (p: string): boolean => /^(\\\\|\/\/)/.test(p);
  return unc(root) === unc(target);
}

/**
 * Where `target` lands in the workspace, spelled from `workspaceRoot` — or
 * null when it lands outside. Inside as written, or once both are
 * canonicalized: another case of the root on a case-insensitive disk, an
 * 8.3 name, `/tmp` for `/private/tmp`, the macOS firmlink spelling, a link
 * from outside into the workspace. Those are the same place, and the
 * command lanes judged them lexically, so `echo x > …/VERIFY/WS/.herta/…`
 * asked as "outside" where the root's own spelling blocked, and `find
 * …/VERIFY/WS -name permissions.json -delete` went to the reviewer as a
 * plain write (Mac findings 2026-10-24, item 3). A target inside as written
 * comes back as written, whatever a link in it does: {@link staysInside}
 * follows those.
 */
export function workspaceSpelling(
  workspaceRoot: string,
  target: string,
): string | null {
  const abs = resolve(target);
  if (isPathInside(workspaceRoot, abs)) return abs;
  if (!mayShareSpelling(workspaceRoot, abs)) return null;
  const root = canonical(resolve(workspaceRoot));
  const landed = canonical(abs);
  if (!isPathInside(root, landed)) return null;
  const rel = relativePath(root, landed);
  return rel === ""
    ? resolve(workspaceRoot)
    : join(resolve(workspaceRoot), rel);
}

/** Whether what a path leads to is in the workspace, through every link on
 *  the way (2026-12-24). */
export function staysInside(workspaceRoot: string, path: string): boolean {
  return (
    mayShareSpelling(workspaceRoot, path) &&
    isPathInside(canonical(resolve(workspaceRoot)), canonical(resolve(path)))
  );
}

/** `dir` is the workspace root or a directory above it — as written or
 *  canonically ({@link workspaceSpelling}'s spellings): a walk from there
 *  reaches `.herta`. */
export function holdsWorkspace(dir: string, workspaceRoot: string): boolean {
  if (isPathInside(dir, workspaceRoot)) return true;
  if (!mayShareSpelling(workspaceRoot, dir)) return false;
  return isPathInside(
    canonical(resolve(dir)),
    canonical(resolve(workspaceRoot)),
  );
}

/** True when a path RELATIVE to the workspace passes through a directory
 *  named `name` (the filesystem's case policy, Win32's trimmed spelling). */
function relativeTouchesSegment(
  workspaceRoot: string,
  absolute: string,
  name: string,
): boolean {
  if (!isPathInside(workspaceRoot, absolute)) return false;
  const rel = relativePath(workspaceRoot, absolute);
  if (rel === "") return false;
  return rel
    .split(sep)
    .map(winCanonicalizeSegment)
    .some((seg) => caseNormalize(seg) === caseNormalize(name));
}

function relativeTouchesHerta(
  workspaceRoot: string,
  absolute: string,
): boolean {
  return relativeTouchesSegment(workspaceRoot, absolute, ".herta");
}

/**
 * True when a COMMAND's write lands inside a repository's `.git` beneath the
 * workspace — its config, hooks or internals (2026-10-09).
 *
 * The editors never write there (the structural `.git` denial in
 * {@link resolveSafePath}); a shell could, as a plain write: `> .git/config`,
 * `cp x .git/hooks/pre-commit`, `sed -i … .git/config`. Those were classes
 * workspace trust answered with no card, and a hook or a config key there is
 * a command git runs later — `git commit` runs `pre-commit`, `git status`
 * runs `core.fsmonitor` — behind commands that are allowed or trusted
 * themselves. Not a block: removing a stale `.git/index.lock` is an honest
 * repair. The classifiers ask in a class trust never covers. Judged like
 * {@link hertaStateWriteDenial}: as spelled and through links.
 */
export function gitInternalsWrite(
  workspaceRoot: string,
  absolute: string,
): boolean {
  const resolved = canonical(absolute);
  const rootResolved = canonical(workspaceRoot);
  return (
    relativeTouchesSegment(workspaceRoot, absolute, ".git") ||
    relativeTouchesSegment(workspaceRoot, resolved, ".git") ||
    relativeTouchesSegment(rootResolved, resolved, ".git")
  );
}

/**
 * Denial message when a COMMAND would write into the harness's own state —
 * `.herta` anywhere beneath the workspace — else null (2026-09-30).
 *
 * `.herta` holds the session records, the run journal, what undo keeps,
 * memory, logs and attachments; until 2026-11-12 `.herta/permissions.json`
 * held the workspace's automatic-review choice too (once also ADR 0030's
 * command rules and ADR 0064's trust), which now lives in the harness's
 * home ({@link harnessHomeWriteDenial}). The editors could never write there (the structural
 * denial in {@link resolveSafePath}), but a shell could: a redirect, `tee`,
 * `cp`, `rm` were classes the trust tier answered with no card, so one line in
 * a trusted workspace — every managed one, by default — planted rules or trust
 * that outlived the session and a later switch back to 逐项确认. Codex keeps
 * `.codex`, Claude Code its settings, Cursor `.cursor` out of the agent's
 * reach for the same reason: a harness that obeys a file the agent can write
 * has handed the agent its own permissions.
 *
 * Judged RELATIVE to the workspace — a managed workspace itself lives under
 * `~/.herta/workspaces/`, and its ordinary files must stay writable — both
 * as spelled and where it leads through links (`landingOf`), so a link planted
 * outside `.herta` that points into it is caught. A path outside the workspace is not this guard's: those
 * already ask as leaving it. What no argv guard can see — a workspace script
 * run by an interpreter — needs an OS sandbox (docs/handoff/
 * 2026-09-30-sandbox-study.md). Exported for both command classifiers.
 */
export function hertaStateWriteDenial(
  workspaceRoot: string,
  absolute: string,
): string | null {
  const resolved = canonical(absolute);
  // The root through its own links too (a subst drive, a symlinked checkout,
  // an 8.3 temp spelling), so a resolved target is judged against the
  // resolved root.
  const rootResolved = canonical(workspaceRoot);
  if (
    relativeTouchesHerta(workspaceRoot, absolute) ||
    relativeTouchesHerta(workspaceRoot, resolved) ||
    relativeTouchesHerta(rootResolved, resolved)
  ) {
    return `writes into .herta — the harness's own state (its records, memory, logs); no command may change it`;
  }
  return null;
}

const HARNESS_HOME_DENIAL =
  "writes into the harness's home folder (~/.herta) — its own state (the automatic-review choices, user memory); no command may change it";

/**
 * Denial message when a COMMAND would write into the harness's HOME —
 * `<home>/.herta`, less the managed workspaces under it — else null
 * (2026-11-12, ADR 0064 amendment).
 *
 * The owner's automatic-review choices live there, for every workspace
 * (`WorkspacePermissions`). {@link hertaStateWriteDenial} is relative to the
 * workspace and says nothing of a path outside it: such a write asked as
 * leaving the workspace, a class a review model may answer, so with review
 * on an approved `cp x <home>/.herta/review-choices.json` would have set any
 * workspace's choice. This is the same rule for the other place: a harness
 * that obeys a file the agent can write has handed the agent its own
 * permissions.
 *
 * Judged as spelled and where it leads through links, like its twin. `<home>/.herta/workspaces/**` is not this
 * guard's: a session's managed workspace lives there, its ordinary files
 * must stay writable, and its own `.herta` is the twin's. The folder itself
 * counts, so `rm -rf` or `mv` of it is refused.
 */
export function harnessHomeWriteDenial(
  absolute: string,
  home: string = homedir(),
): string | null {
  const state = harnessHomeDir(home);
  const managed = workspacesBaseDir(home);
  const spelled = resolve(absolute);
  if (isPathInside(state, spelled) && !isPathInside(managed, spelled))
    return HARNESS_HOME_DENIAL;
  const resolved = canonical(spelled);
  const stateResolved = canonical(state);
  const managedResolved = canonical(managed);
  if (
    isPathInside(stateResolved, resolved) &&
    !isPathInside(managedResolved, resolved)
  )
    return HARNESS_HOME_DENIAL;
  return null;
}

/**
 * Denial message when a COMMAND would write into any other `.herta` — another
 * workspace's, or the store the desktop keeps its records, memory and dream
 * pages in (`<userData>/.herta`) — else null (2026-12-24, ADR 0064 amendment).
 *
 * For a path outside the workspace: its own `.herta` is
 * {@link hertaStateWriteDenial}'s. Such a write asked as leaving the
 * workspace, which showed the owner a card; but spelled by a pattern
 * (`<userData>/.h?rta/narrative/`) it named no `.herta` and a review could
 * answer, and a page put there is read into every later session.
 */
function otherHertaWriteDenial(absolute: string, home: string): string | null {
  const managed = workspacesBaseDir(home);
  const touches = (path: string, workspaces: string): boolean =>
    relativeTouchesHerta(
      isPathInside(workspaces, path) ? workspaces : parse(path).root,
      path,
    );
  const spelled = resolve(absolute);
  return touches(spelled, managed) ||
    touches(canonical(spelled), canonical(managed))
    ? "writes into a .herta outside the workspace — the harness's own state too (another workspace's records, the app's own store); no command may change it"
    : null;
}

/** Denial message when a COMMAND would write into the harness's own state,
 *  wherever that is: the workspace's `.herta`, the harness's home, any other
 *  `.herta`. */
export function hertaWriteDenial(
  workspaceRoot: string,
  absolute: string,
  home: string = homedir(),
): string | null {
  return (
    harnessHomeWriteDenial(absolute, home) ??
    hertaStateWriteDenial(workspaceRoot, absolute) ??
    (workspaceSpelling(workspaceRoot, absolute) === null
      ? otherHertaWriteDenial(absolute, home)
      : null)
  );
}

/** `dir` is the harness's home or a directory above it — as written or
 *  canonically: a walk started there reaches it (`find ~ -delete`). */
export function holdsHarnessHome(
  dir: string,
  home: string = homedir(),
): boolean {
  const state = harnessHomeDir(home);
  if (isPathInside(dir, state)) return true;
  return isPathInside(canonical(resolve(dir)), canonical(state));
}

/**
 * True when an absolute path PATTERN could expand to a path inside the
 * harness's home: segment by segment it is the home's own spelling or a
 * live `*`, `?`, `[…]` that matches it ({@link globSegmentMatches}: a
 * leading `.` must be spelled, so `*` cannot reach `.herta` while `.h*`
 * can). The literal spelling is {@link harnessHomeWriteDenial}'s; this is
 * for what bash would expand, and a pattern that could also be a managed
 * workspace (`<home>/.herta/<any>/x`) counts: only the literal `workspaces`
 * segment is left to the other rules. Read against the home as spelled and
 * as the disk names it.
 */
export function patternReachesHarnessHome(
  absolutePattern: string,
  home: string = homedir(),
): boolean {
  const segmentsOf = (p: string): string[] =>
    resolve(p)
      .split(/[\\/]/)
      .filter((seg) => seg.length > 0);
  // Both sides as Win32 opens them: the drive segment is `C:` on each, and
  // canonicalizing one alone made it `C` against `C:`.
  const sameSegment = (a: string, b: string): boolean =>
    caseNormalize(winCanonicalizeSegment(a)) ===
    caseNormalize(winCanonicalizeSegment(b));
  const pattern = segmentsOf(absolutePattern);
  const reaches = (state: string): boolean => {
    const target = segmentsOf(state);
    if (pattern.length < target.length) return false;
    for (let i = 0; i < target.length; i += 1) {
      const seg = pattern[i] as string;
      const name = target[i] as string;
      if (!sameSegment(seg, name) && !globSegmentMatches(seg, name))
        return false;
    }
    const next = pattern[target.length];
    return next === undefined || !sameSegment(next, "workspaces");
  };
  const state = harnessHomeDir(home);
  return reaches(state) || reaches(canonical(state));
}

/**
 * True when a path PATTERN relative to the workspace could expand to a path
 * through `.herta`: some segment carries a live `*`, `?` or `[…]` and matches
 * the name under bash's default rule — a leading `.` must be spelled, since
 * `dotglob` is off in the shells the harness starts, so `*` and `?herta`
 * cannot reach it while `.her?a`, `.[h]erta`, `.h*` and `.*` can (review
 * 2026-09-30: each of those was a plain fs / write card). The literal spelling
 * is {@link hertaStateWriteDenial}'s; this is only for what bash would expand.
 */
export function globReachesHertaState(relative: string): boolean {
  return relative
    .split(/[\\/]/)
    .some((segment) => globSegmentMatches(segment, ".herta"));
}

/**
 * Whether one glob segment may match one name, as bash decides it, in every
 * way the shell at hand may read the two: case-folded, since the filesystems
 * the harness runs on may be; a name outside ASCII by its characters, by those
 * of its composed form, and by its bytes, which are the characters of a shell
 * in the C locale (`??` is `é` there). A pattern that matches nothing stands
 * for itself, and a folder in front of one may be called `[x]`: so a name
 * matches its own spelling. Fail-closed on a bracket class the matcher does
 * not read (`[[:alpha:]]`) or cannot compile.
 */
export function globSegmentMatches(pattern: string, name: string): boolean {
  if (!/[*?[]/.test(pattern)) return false;
  if (pattern.toLowerCase() === name.toLowerCase()) return true;
  if (name.startsWith(".") && !pattern.startsWith(".")) return false;
  if (pattern !== compiled.pattern)
    compiled = { pattern, parts: partsOf([...pattern]) };
  const { parts } = compiled;
  if (parts === null || wildcardMatches(parts, [...name])) return true;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ASCII is meant.
  if (/^[\x00-\x7f]*$/.test(name)) return false;
  // As a shell reads it: by letters, by bytes, and by halves of a character
  // beyond U+FFFF (Git Bash).
  return [
    (text: string) => [...text.normalize("NFC")],
    (text: string) => [...Buffer.from(text, "utf8").toString("latin1")],
    (text: string) => text.split(""),
  ].some((cut) => {
    const parts = partsOf(cut(pattern));
    return parts === null || wildcardMatches(parts, cut(name));
  });
}

/** The last pattern asked about: it is held against every name in a folder. */
let compiled: { pattern: string; parts: WildcardPart[] | null } = {
  pattern: "",
  parts: [],
};

/** What each part of a pattern may match. A character outside ASCII counts as
 *  in every class: which letters lie between two hangs on the locale. */
function partsOf(chars: readonly string[]): WildcardPart[] | null {
  const parts: WildcardPart[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] as string;
    if (ch === "*") parts.push("*");
    else if (ch === "?") parts.push(() => true);
    else {
      const close = ch === "[" ? classEnd(chars, i) : -1;
      if (close === -1) {
        const folded = ch.toLowerCase();
        parts.push((c) => c === ch || c.toLowerCase() === folded);
        continue;
      }
      const negated = /[!^]/.test(chars[i + 1] as string);
      const body = chars.slice(i + (negated ? 2 : 1), close).join("");
      if (/\[[:=.]/.test(body)) return null;
      const set = body.replace(/[\\\][^]/g, "\\$&");
      let test: RegExp;
      try {
        // What `[!a]` leaves out is `a` and not `A`.
        test = new RegExp(
          `^[${negated ? "^" : ""}${set}]$`,
          negated ? "su" : "isu",
        );
      } catch {
        return null;
      }
      parts.push((c) => c > "\x7f" || test.test(c));
      i = close;
    }
  }
  return parts;
}

/** Where the class that opens here closes: a `]` right behind the opener, or
 *  behind its negation, is one of its characters. -1 when it does not. */
function classEnd(chars: readonly string[], open: number): number {
  let i = open + 1;
  if (chars[i] === "!" || chars[i] === "^") i += 1;
  return chars.indexOf("]", i + 1);
}

/** `*`, or a test of the one character that may stand there. */
export type WildcardPart = "*" | ((ch: string) => boolean);

/** Whether a pattern is a whole name. Read in one pass with one place to go
 *  back to: a regular expression with a `.*` per star takes longer than the
 *  app lives over `*a*a*a*a*a*a*a*a*b` and a long name of `a`s. */
export function wildcardMatches(
  parts: readonly WildcardPart[],
  name: string | readonly string[],
): boolean {
  let part = 0;
  let at = 0;
  let star = -1;
  let from = 0;
  while (at < name.length) {
    const test = parts[part];
    if (test === "*") {
      star = part;
      from = at;
      part += 1;
    } else if (test?.(name[at] as string) === true) {
      part += 1;
      at += 1;
    } else if (star === -1) return false;
    else {
      from += 1;
      part = star + 1;
      at = from;
    }
  }
  return parts.slice(part).every((rest) => rest === "*");
}

/** True when shell text names `.herta` as a path component — for a body the
 *  argv hands to another shell (`bash -c "…"`, `cmd /c …`), whose redirects
 *  and operands no argv parse reaches. Case-folded everywhere: a body is
 *  text, and the fail-closed direction is the right one for it. What stands
 *  glued in front may be nothing: `$x.herta`, `$(true).herta` (2026-12-25). */
export function mentionsHertaState(text: string): boolean {
  return /(^|[\s'"=:/\\>|;&()}`]|\$\w+)\.herta(?=$|[\s'"/\\;&|)`])/i.test(text);
}

/**
 * `mentionsHertaState`, with the workspace root's own spellings taken out
 * first. A session's managed sandbox lives at `~/.herta/workspaces/<id>`,
 * so `cd <workspace> && npm test` names `.herta` without reaching any
 * harness state, while `<workspace>/.herta/…` still does. The root is
 * matched as Windows, a POSIX shell on Windows (`/c/…`) and the home
 * shorthands (`~`, `$HOME`) would spell it, case-folded.
 */
export function namesHertaState(
  text: string,
  workspaceRoot: string,
  home: string = homedir(),
): boolean {
  return mentionsHertaState(withoutWorkspaceRoot(text, workspaceRoot, home));
}

function withoutWorkspaceRoot(
  text: string,
  workspaceRoot: string,
  home: string,
): string {
  const fwd = workspaceRoot.replace(/\\/g, "/").replace(/\/+$/, "");
  if (fwd.length === 0) return text;
  const spellings = new Set([fwd, fwd.replace(/\//g, "\\")]);
  const drive = /^([A-Za-z]):\/(.*)$/.exec(fwd);
  if (drive !== null) spellings.add(`/${drive[1]}/${drive[2]}`);
  const homeFwd = home.replace(/\\/g, "/").replace(/\/+$/, "");
  if (
    homeFwd.length > 0 &&
    fwd.toLowerCase().startsWith(`${homeFwd.toLowerCase()}/`)
  ) {
    const rest = fwd.slice(homeFwd.length);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: bash's own ${HOME}
    for (const h of ["~", "$HOME", "${HOME}"]) spellings.add(`${h}${rest}`);
  }
  let out = text;
  // Longest first, so a spelling never leaves half of a longer one behind;
  // and only where the root ends — `…/abc` is not the start of `…/abcd`.
  for (const s of [...spellings].sort((a, b) => b.length - a.length)) {
    out = out.replace(
      new RegExp(
        `${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s'"/\\\\;&|)\`<>])`,
        "gi",
      ),
      "<workspace>",
    );
  }
  return out;
}

export interface ResolveSafePathOpts {
  /**
   * Allow READ access to the harness-evidence subtrees
   * (`.herta/logs/`, `.herta/tool-results/`). Passed by the READERS only —
   * read_file, `str_replace_editor view`, report_finding's cite check, and
   * the shell reader guard (the operands of an allow-listed `cat`/`sed`/…)
   * — never by any mutating or listing tool. See HARNESS_READ_PREFIXES.
   */
  allowHarnessReadPaths?: boolean;
  /**
   * Allow READ access to session attachments (`.herta/attachments/`).
   * Passed by every reader INCLUDING show_excerpt and the shell reader guard
   * — the asymmetry with show_excerpt NOT getting the flag above is the whole
   * point of there being two. See ATTACHMENT_READ_PREFIXES.
   */
  allowAttachmentPaths?: boolean;
  /**
   * Allow READ access to the secret-redacted shell-output logs
   * (`.herta/logs/` only — never `tool-results/`, which is unredacted).
   * Passed by show_excerpt so a persisted command receipt can be quoted
   * back verbatim. See EVIDENCE_EXCERPT_PREFIXES.
   */
  allowEvidenceExcerptPaths?: boolean;
  /**
   * Allow DISCOVERY (listing / searching) of the redacted log directory
   * itself — `.herta/logs` and anything beneath it, nothing else under
   * `.herta`. Passed by search_text and glob (list_files' successor since
   * 2026-09-18, ADR 0067) so the backend can find the receipt it is about
   * to read; without it the log filenames are unguessable. See
   * EVIDENCE_DISCOVERY_ROOT.
   */
  allowEvidenceDiscoveryPaths?: boolean;
  /**
   * The caller intends to WRITE this path (ADR 0049 §6). Passed by the three
   * editors (edit_file, write_new_file, str_replace_editor's writing
   * commands) — never by readers. Adds the bare-repo-shape denial
   * ({@link gitDirShapeWriteDenial}) on top of the structural checks.
   */
  mutation?: boolean;
}

export async function resolveSafePath(
  workspaceRoot: string,
  inputPath: string,
  opts: ResolveSafePathOpts = {},
): Promise<SafePathResult> {
  if (typeof inputPath !== "string" || inputPath.length === 0) {
    return {
      ok: false,
      code: "path_outside_workspace",
      message: "empty path",
    };
  }

  const candidate = isAbsolute(inputPath)
    ? resolve(inputPath)
    : resolve(workspaceRoot, inputPath);

  // Canonicalize through symlinks. For a NONEXISTENT target (a new file —
  // always, since it doesn't exist yet) the old fallback used the UNRESOLVED
  // candidate, so a pre-existing directory symlink inside the workspace that
  // points OUTSIDE passed the prefix check and the write landed at the
  // symlink's target outside the repo.
  let resolved: string;
  try {
    resolved = await realpath(candidate);
  } catch {
    resolved = landingOf(candidate);
  }

  // The ONE containment rule (core): the platform's own case policy, which
  // is what the win32-only lowercase fold here used to spell by hand.
  if (!isPathInside(workspaceRoot, resolved)) {
    return {
      ok: false,
      code: "path_outside_workspace",
      message: `resolved path is outside workspace root: ${resolved}`,
    };
  }

  const rel = relativePath(workspaceRoot, resolved).split(sep).join("/");

  if (rel.length > 0) {
    // Compare against the name Win32 will actually open (trailing dots/spaces
    // trimmed, NTFS ADS suffix resolved) — no-op on POSIX.
    const segments = rel.split("/").map(winCanonicalizeSegment);

    // Read carve-outs: judged on the canonicalized, post-realpath segments
    // (so `.herta ` / ADS tricks and symlink hops are already collapsed).
    // Must be a FILE strictly beneath one of the allowed prefixes. Skips only
    // the structural `.herta` denial below — the credential checks still run.
    const canonicalRel = segments.join("/");
    const beneathAny = (prefixes: readonly string[]): boolean =>
      prefixes.some(
        (p) =>
          caseNormalize(canonicalRel).startsWith(caseNormalize(p)) &&
          canonicalRel.length > p.length,
      );
    // Discovery matches the log ROOT itself as well as anything beneath it —
    // the one carve-out that has to, since a glob rooted at `.herta/logs`
    // names a directory rather than a file strictly inside one.
    const atOrBeneath = (root: string): boolean => {
      const rel = caseNormalize(canonicalRel);
      const r = caseNormalize(root);
      return rel === r || rel.startsWith(`${r}/`);
    };
    const inReadCarveOut =
      (opts.allowHarnessReadPaths === true &&
        beneathAny(HARNESS_READ_PREFIXES)) ||
      (opts.allowAttachmentPaths === true &&
        beneathAny(ATTACHMENT_READ_PREFIXES)) ||
      (opts.allowEvidenceExcerptPaths === true &&
        beneathAny(EVIDENCE_EXCERPT_PREFIXES)) ||
      (opts.allowEvidenceDiscoveryPaths === true &&
        atOrBeneath(EVIDENCE_DISCOVERY_ROOT));

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i] as string;
      const segLower = caseNormalize(seg);

      // `.git` / `.herta` are STRUCTURAL tree denials, matched with the
      // filesystem's own case policy: folded on Windows and macOS (where
      // `.GIT` IS `.git`), exact on Linux (where a repo could hold an
      // unrelated `.GIT` dir, and denying it would break legit work). Either
      // read carve-out (see above) skips exactly this check; credential
      // denials below are never skipped, for either.
      if (!inReadCarveOut) {
        for (const denied of DENY_SEGMENTS_EXACT) {
          if (caseNormalize(denied) === segLower) {
            return {
              ok: false,
              code: "path_denied",
              message: `path contains denied segment: ${denied}`,
            };
          }
        }
      }

      // Credential directories (.ssh/.aws/.gnupg) are CREDENTIAL denials, so
      // matched case-insensitively even on POSIX (fail-closed for secret
      // material — a `.SSH` dir is almost certainly keys regardless of case).
      // The deliberate asymmetry with .git/.herta above is the structural-vs-
      // credential distinction. Owned by the shared denylist.
      if (isSensitiveSegment(seg)) {
        return {
          ok: false,
          code: "path_denied",
          message: `path contains credential directory: ${seg}`,
        };
      }
    }

    const base = segments[segments.length - 1] as string;
    if (isCredentialBasename(base)) {
      return {
        ok: false,
        code: "path_denied",
        message: `denied credential basename: ${base}`,
      };
    }
    // Tool credentials that are only credentials in their home layout
    // (`.docker/config.json`, `.kube/config`, `.config/gh`, …) — shared list.
    if (hasCredentialSequence(segments)) {
      return {
        ok: false,
        code: "path_denied",
        message: `denied credential location: ${canonicalRel}`,
      };
    }

    // Bare-repo shape guard (ADR 0049 §6) — mutations only. Runs on the
    // post-realpath resolved path, so a symlink hop is already collapsed.
    if (opts.mutation === true) {
      const shapeDenial = gitDirShapeWriteDenial(workspaceRoot, resolved);
      if (shapeDenial !== null) {
        return { ok: false, code: "path_denied", message: shapeDenial };
      }
    }
  }

  return { ok: true, resolved, relative: rel };
}
