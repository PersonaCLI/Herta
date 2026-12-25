import {
  type CommandConsequence,
  isInterpreted,
  isProjectTest,
  packageExecCommand,
  type RepoInProgressState,
  type RiskLevel,
  runnerSubcommand,
} from "@herta/core";
import { showsBraces } from "../bash/braces.js";
import {
  commandsOf,
  holdsSubstitution,
  type Pieces,
  piecesOf,
  readShell,
  SUBST_ID,
  SUBST_NUMBER,
} from "../bash/read-line.js";
import { isUnknown } from "../bash/shell-options.js";
import { isCredentialPath } from "../credential-denylist.js";
import { npmCommand, reachBeyond } from "./beyond-workspace.js";
import {
  hidesOption,
  isComputed,
  mayHideOption,
  usesPrintedText,
  withoutOwnPaths,
} from "./computed-words.js";
import { sedOnlyEdits } from "./filter-scripts.js";
import {
  atDashes,
  besidesTheRun,
  branchLists,
  gitOpens,
  gluedTo,
  gluedValue,
  hasHatches,
  hatchOf,
  isLong,
  isPattern,
  launchesByOption,
  lettersOf,
  mayLeave,
  mayOpen,
  operandsOf,
  outputOperand,
  printsEnvironments,
  readsUnnamedFiles,
  savesTo,
  unaccountedOption,
  valuesOf,
  walksThroughLinks,
} from "./known-options.js";
import { patchTargetPaths } from "./patch-targets.js";
import {
  ASSEMBLED,
  COMPUTED,
  FED,
  HIDDEN,
  UNREADABLE,
} from "./review-floor.js";
import { gitRuns, runsItsText } from "./runs-its-text.js";
import {
  handedTooMuch,
  handedToScript,
  vitestArgsAreSafe,
} from "./script-args.js";
import { type HostIdentity, selfKillDenial } from "./self-kill.js";
import { interpreterName, isShellProgram, shellCall } from "./shell-names.js";

export type Verdict =
  | { kind: "allow" }
  | {
      kind: "ask";
      risk: RiskLevel;
      reason: string;
      code: string;
      /** Consequence note for the card (ADR 0049 §5) — display-only, never
       *  part of the tier decision. */
      consequence?: CommandConsequence;
    }
  | {
      kind: "block";
      reason: string;
      code: "command_blocked";
      /** The move that serves the line's purpose instead, where the block
       *  knows one (a kill of the app itself, 2026-11-04). */
      suggestion?: string;
    };

/** Home, every way a shell spells it (platform review 2026-09-23: the `$HOME`
 *  spellings of `rm -rf ~` dropped from block to an ordinary ask). Compared
 *  after `rootForm`, so the trailing `/`, `/*` spellings need no entries. */
const HOME_PATHS = new Set(["~", "$HOME", "${HOME}"]);

/**
 * A root or home spelling reduced to its bare form: runs of `/` collapsed and
 * every trailing `/`, `/.` and `/*` stripped, so `/`, `//*`, `~//` and
 * `$HOME/.` compare as ``, ``, `~` and `$HOME`. Matching exact strings let
 * each extra slash walk `rm -rf` from the block tier down to an ask (probe
 * 2026-09-23).
 *
 * `~name` (another user's home) is deliberately NOT here: cmd and PowerShell
 * never expand it, so on Windows `del ~WRL0001.tmp` names Word's temp file —
 * and a block has no override. `rm -rf ~bob` stays a destructive ask, asked
 * every time.
 */
function rootForm(a: string): string {
  let s = a.replace(/\/{2,}/g, "/");
  for (;;) {
    const next = s.replace(/\/(?:\.|\*)?$/, "");
    if (next === s) return s;
    s = next;
  }
}

/** System-root-ish paths across platforms. Windows shells name roots as
 *  `C:\` / `C:/` / bare `\`, never `/` — the decoded shell bodies below hand
 *  these to the catastrophic check, so the POSIX-only set was a blind spot. */
function isSystemRootPath(a: string): boolean {
  const bare = rootForm(a);
  if (a !== "" && (bare === "" || HOME_PATHS.has(bare))) return true;
  if (/^[A-Za-z]:[\\/]?\*?$/.test(a)) return true;
  return a === "\\" || a === "\\*" || a === "\\\\";
}

/**
 * Whether `rm` deletes whole folders, however the flags are clustered
 * (platform review 2026-09-23): only the exact `-rf` / `-fr` / `-Rf` / `-fR`
 * tokens and the separate `-r -f` used to count, so `rm -rfv /` and `rm -Rfi
 * ~` dropped from the block tier to an ordinary ask. `-f` changes nothing
 * here: no terminal is there for `rm -r` to ask at (2026-12-24). A
 * short-option cluster carries every letter in it; option parsing ends at
 * `--`.
 */
function isRecursive(argv: readonly string[]): boolean {
  for (const a of argv.slice(1)) {
    if (a === "--") return false;
    if (isLong(a, "--recursive") || lettersOf(a).some((l) => /[rR]/.test(l)))
      return true;
  }
  return false;
}

/** Every file of a folder, or as good as: `rm *`, `rm -f dist/*`, and the
 *  names made of nothing but wildcards, `rm src/?*`, `rm *.*`
 *  (2026-12-25). */
const ALL_OF_IT =
  /^(?:[\s\S]*[\\/])?(?=[^\\/]*[*?])(?:[*?.]|\[[^\]\\/]+\]|[*?+@!]\([^()\\/]*\))+$/;

/**
 * Word-split a shell body for the BLOCK scan — quote-aware.
 *
 * This used to whitespace-split and then strip quotes off each token, which
 * tore a QUOTED inner command into pieces: `bash -c "sh -c 'rm -rf /'"` became
 * `[bash, -c, sh, -c, rm, -rf, /]`, so `extractShellReentry` read the body as
 * the single word `sh` and the catastrophic payload never re-entered the scan.
 * The no-override block tier degraded to a user-approvable ask (codex study
 * 2026-08-24; the same class the 2026-07-10 `cmd /c` and 2026-08-05 `&&`
 * findings closed in other spellings).
 *
 * Keeping a quoted run together is the whole point: the body must survive as
 * ONE token so the re-entry can recurse into it.
 */
function shellBodyTokens(body: string): string[] {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let quote: "'" | '"' | null = null;
  const s = body.trim();
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      else cur += ch;
      has = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
      continue;
    }
    if (ch === "\\" && i + 1 < s.length) {
      cur += s[i + 1];
      has = true;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      if (has) {
        out.push(cur);
        cur = "";
        has = false;
      }
      continue;
    }
    cur += ch;
    has = true;
  }
  if (has) out.push(cur);
  return out.filter((t) => t.length > 0);
}

/** How a wrapper program's own arguments are laid out before the command it
 *  goes on to execute. */
interface WrapperSpec {
  /** Flags that consume the NEXT word as their value (`sudo -u root …`). */
  valueFlags?: ReadonlySet<string>;
  /** Flags that consume the next TWO words (`bwrap --bind src dest …`). */
  pairFlags?: ReadonlySet<string>;
  /** Bare operands the wrapper eats before the command (`timeout 5 …`). */
  operands?: number;
  /** Leading `K=V` words belong to the wrapper (`env FOO=bar …`). */
  assignments?: boolean;
}

/**
 * Programs whose job is to run ANOTHER program. Peeling them is what lets the
 * catastrophic check see the real command underneath (codex study 2026-08-24;
 * cf. Codex's recursive wrapper peel in `is_dangerous_command.rs`).
 *
 * Block tier only, and peeling only ever ESCALATES: a benign payload never
 * upgrades a wrapper to allow, exactly as `extractShellReentry` is documented
 * to work. Widening the ALLOW tier through these wrappers would be a different
 * decision — `sudo npm test` must not become a silent allow — so the ask/allow
 * classifier deliberately still sees `sudo` itself and asks.
 */
const EXEC_WRAPPERS: ReadonlyMap<string, WrapperSpec> = new Map<
  string,
  WrapperSpec
>([
  // An option missing here hid the command behind its value: `sudo -D /tmp rm
  // -rf /` read `/tmp` as the command and asked (2026-12-24, as for each
  // option added below on that day).
  [
    "sudo",
    {
      valueFlags: new Set([
        "-u",
        "--user",
        "-g",
        "--group",
        "-p",
        "--prompt",
        "-C",
        "--close-from",
        "-U",
        "--other-user",
        "-t",
        "--type",
        "-r",
        "--role",
        "-h",
        "--host",
        "-D",
        "--chdir",
        "-R",
        "--chroot",
        "-T",
        "--command-timeout",
      ]),
    },
  ],
  ["doas", { valueFlags: new Set(["-u", "-C", "-a"]) }],
  ["pkexec", { valueFlags: new Set(["--user"]) }],
  [
    "env",
    {
      // `-P altpath` is BSD env's search path (Mac findings 2026-10-24):
      // unknown, it read `/bin` as the command and `env -P /bin rm -rf /`
      // asked. `-S` is a value here and a body in `extractShellReentry`.
      // `--chdir DIR` is `-C`'s long form (review 2026-10-30).
      valueFlags: new Set([
        "-u",
        "--unset",
        "-C",
        "--chdir",
        "-S",
        "-P",
        "-a",
        "--argv0",
      ]),
      assignments: true,
    },
  ],
  ["nice", { valueFlags: new Set(["-n", "--adjustment"]) }],
  [
    "ionice",
    {
      valueFlags: new Set([
        "-c",
        "--class",
        "-n",
        "--classdata",
        "-p",
        "-P",
        "-u",
      ]),
    },
  ],
  ["nohup", {}],
  ["setsid", {}],
  [
    "stdbuf",
    {
      valueFlags: new Set(["-i", "--input", "-o", "--output", "-e", "--error"]),
    },
  ],
  [
    "timeout",
    {
      valueFlags: new Set(["-k", "-s", "--signal", "--kill-after"]),
      operands: 1,
    },
  ],
  [
    "xargs",
    {
      // `-i` and `--replace` take a value glued on or none: as value flags
      // they ate the command (`xargs -i rm -rf /`, 2026-12-24). `-J`, `-R`
      // and `-S` are the Mac's.
      valueFlags: new Set([
        "-n",
        "-P",
        "-I",
        "-d",
        "-s",
        "-E",
        "-a",
        "-L",
        "-J",
        "-R",
        "-S",
        "--arg-file",
        "--delimiter",
        "--max-args",
        "--max-chars",
        "--max-procs",
        "--process-slot-var",
      ]),
    },
  ],
  ["command", { valueFlags: new Set() }],
  ["builtin", {}],
  ["time", { valueFlags: new Set(["-f", "--format", "-o", "--output"]) }],
  // Second batch (red team 2026-08-24): every one of these reached ask with a
  // CACHEABLE scope while carrying a catastrophic payload.
  ["su", { valueFlags: new Set(["-c", "-s", "-l", "--command", "--shell"]) }],
  [
    "runuser",
    { valueFlags: new Set(["-u", "--user", "-c", "-s", "-g", "-G", "-w"]) },
  ],
  ["chroot", { valueFlags: new Set(["--userspec", "--groups"]), operands: 1 }],
  [
    "strace",
    {
      valueFlags: new Set([
        "-o",
        "-e",
        "-p",
        "-s",
        "-u",
        "-E",
        "-a",
        "-b",
        "-I",
        "-O",
        "-P",
        "-S",
        "-X",
      ]),
    },
  ],
  [
    "ltrace",
    {
      valueFlags: new Set([
        "-o",
        "-e",
        "-p",
        "-s",
        "-u",
        "-A",
        "-a",
        "-D",
        "-F",
        "-l",
        "-n",
        "-w",
        "-x",
      ]),
    },
  ],
  // `-d` highlights what changed, and takes no word of its own.
  [
    "watch",
    { valueFlags: new Set(["-n", "--interval", "-q", "--equexit", "-s"]) },
  ],
  [
    "flock",
    {
      valueFlags: new Set([
        "-w",
        "--wait",
        "--timeout",
        "-E",
        "--conflict-exit-code",
        "-c",
        "--command",
      ]),
      operands: 1,
    },
  ],
  // BSD `script [-aeFkqr] [-t time] [file [command …]]` runs the command
  // after its typescript FILE (Mac findings 2026-10-24): modelled on GNU's
  // `-c` alone, `script -q /dev/null rm -rf /` read `/dev/null` as the
  // command. GNU's `-c BODY` is `extractShellReentry`'s.
  [
    "script",
    {
      valueFlags: new Set([
        "-c",
        "--command",
        "-f",
        "-t",
        "-T",
        "-B",
        "-E",
        "-I",
        "-O",
        "-m",
        "-o",
      ]),
      operands: 1,
    },
  ],
  // `-c` says the mask is a CPU list, and takes no word of its own: as a
  // value flag it ate the list, and the mask operand then ate the command
  // (`taskset -c 0 rm -rf /` asked, review 2026-10-30).
  ["taskset", { operands: 1 }],
  [
    "unshare",
    {
      valueFlags: new Set([
        "--map-user",
        "--map-group",
        "--map-users",
        "--map-groups",
        "--propagation",
        "--setgroups",
        "-S",
        "--setuid",
        "-G",
        "--setgid",
        "-R",
        "--root",
        "-w",
        "--wd",
      ]),
    },
  ],
  // The applet IS the command: `operands: 1` ate it, so `busybox rm -rf /`
  // peeled to `/` (2026-10-26, found by the every-wrapper test).
  ["busybox", {}],
  ["proot", { valueFlags: new Set(["-r", "-b", "-w"]) }],
  // macOS's own (Mac findings 2026-10-24, item 1): unknown, each hid its
  // command — `caffeinate rm -rf /` and `arch -arm64 security dump-keychain`
  // asked as 「未识别的命令」. `arch -arm64` / `-x86_64` are bare flags.
  ["caffeinate", { valueFlags: new Set(["-t", "-w"]) }],
  ["arch", { valueFlags: new Set(["-arch", "-d", "-e"]) }],
  ["sandbox-exec", { valueFlags: new Set(["-f", "-n", "-p", "-D"]) }],
  // The pre-release review of 2026-10-30: unknown, each hid its command
  // behind an ask a remember of the wrapper's name covered.
  ["exec", { valueFlags: new Set(["-a"]) }],
  ["chrt", { valueFlags: new Set(["-T", "-P", "-D"]), operands: 1 }],
  ["unbuffer", {}],
  ["firejail", {}],
  [
    "nsenter",
    {
      valueFlags: new Set([
        "-t",
        "--target",
        "-S",
        "--setuid",
        "-G",
        "--setgid",
      ]),
    },
  ],
  [
    "systemd-run",
    {
      valueFlags: new Set([
        "-p",
        "--property",
        "-u",
        "--unit",
        "-E",
        "--setenv",
        "--uid",
        "--gid",
        "--working-directory",
        "--description",
        "--slice",
        "-M",
        "--machine",
        "-H",
        "--host",
        "--nice",
        "--on-active",
        "--on-boot",
        "--on-calendar",
        "--on-startup",
        "--on-unit-active",
        "--on-unit-inactive",
        "--path-property",
        "--service-type",
        "--socket-property",
        "--timer-property",
      ]),
    },
  ],
  ["faketime", { valueFlags: new Set(["-m"]), operands: 1 }],
  [
    "fakeroot",
    {
      valueFlags: new Set(["-l", "--lib", "--faked", "-i", "-s", "-b"]),
    },
  ],
  ["prlimit", { valueFlags: new Set(["-p", "--pid", "-o", "--output"]) }],
  ["numactl", { valueFlags: new Set(["-C", "-N", "-m", "-p", "-i", "-P"]) }],
  [
    "bwrap",
    {
      valueFlags: new Set([
        "--chdir",
        "--tmpfs",
        "--proc",
        "--dev",
        "--dir",
        "--remount-ro",
        "--unsetenv",
        "--uid",
        "--gid",
        "--hostname",
        "--seccomp",
        "--info-fd",
        "--argv0",
      ]),
      pairFlags: new Set([
        "--bind",
        "--bind-try",
        "--ro-bind",
        "--ro-bind-try",
        "--dev-bind",
        "--dev-bind-try",
        "--symlink",
        "--setenv",
        "--file",
        "--bind-data",
        "--ro-bind-data",
        "--chmod",
      ]),
    },
  ],
  ["valgrind", {}],
  [
    "xvfb-run",
    {
      valueFlags: new Set([
        "-n",
        "--server-num",
        "-e",
        "--error-file",
        "-f",
        "--auth-file",
        "-s",
        "--server-args",
        "-p",
        "--xauth-protocol",
      ]),
    },
  ],
  ["ssh-agent", { valueFlags: new Set(["-a", "-E", "-t", "-P", "-O"]) }],
  // Windows: the line after `wsl`'s own options runs in the distribution.
  [
    "wsl",
    {
      valueFlags: new Set([
        "-d",
        "--distribution",
        "-u",
        "--user",
        "--cd",
        "--shell-type",
      ]),
    },
  ],
]);

/** Whether an option word of a wrapper takes the next word as its value: by
 *  itself, last in a bundle (`sudo -nu root`), or shortened (`--us root`). */
function waitsForValue(
  flags: ReadonlySet<string> | undefined,
  word: string,
): boolean {
  if (flags === undefined || flags.has(word)) return flags !== undefined;
  const all = [...flags];
  if (word.startsWith("--"))
    return !word.includes("=") && all.some((f) => isLong(word, f));
  // Where `-arch` is one name, `-arm64e` is no bundle.
  if (all.some((f) => /^-[^-]{2}/.test(f))) return false;
  const valued = all.filter((f) => /^-[^-]$/.test(f)).join("");
  const letters = lettersOf(word, valued);
  return (
    letters.length === word.length - 1 &&
    valued.includes(letters.at(-1) as string)
  );
}

/** Bounded wrapper peel: the command a chain of exec-wrappers ends up running,
 *  or null when the head was not a wrapper. */
export function peelExecWrappers(tokens: readonly string[]): string[] | null {
  let cur: readonly string[] = tokens;
  let peeled = false;
  // Eight deep: at four, `nice timeout 5 nohup sudo stdbuf -oL cp x
  // .herta/…` left its write to the write guard unread (review 2026-10-30).
  for (let round = 0; round < 8 && cur.length > 0; round += 1) {
    const run = packageExecCommand(cur);
    if (run !== null) {
      cur = run;
      peeled = true;
      continue;
    }
    const spec = EXEC_WRAPPERS.get(interpreterName(cur[0] as string));
    if (spec === undefined) break;
    let i = 1;
    let operands = spec.operands ?? 0;
    while (i < cur.length) {
      const t = cur[i] as string;
      if (t === "--") {
        i += 1;
        break;
      }
      if (t.startsWith("-") && t.length > 1) {
        i += 1;
        if (waitsForValue(spec.valueFlags, t) && i < cur.length) i += 1;
        else if (spec.pairFlags?.has(t) === true)
          i = Math.min(cur.length, i + 2);
        continue;
      }
      if (spec.assignments === true && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
        i += 1;
        continue;
      }
      if (operands > 0) {
        operands -= 1;
        i += 1;
        continue;
      }
      break;
    }
    if (i >= cur.length) break; // wrapper with no command behind it
    cur = cur.slice(i);
    peeled = true;
  }
  return peeled ? [...cur] : null;
}

/** A variable whose NAME says it holds a location, so `ls $HOME` is a path
 *  claim even without a separator — unlike `sed -n $p`. */
const PATHISH_VAR =
  /\$\{?(HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PWD|OLDPWD|TMP|TEMP|TMPDIR|XDG_[A-Z_]+|SystemRoot|windir|ProgramData|ProgramFiles[A-Za-z()0-9]*)\}?/i;

/** Escape-hatch guard for allow-listed read-only commands: their ARGUMENTS
 *  took no path check at all, so absolute/parent-escaping paths and
 *  credential files rode the auto-allow. Returns an `ask` verdict when an
 *  arg looks like it leaves the workspace or names credential material
 *  (via the shared credential denylist — same set read_file enforces,
 *  now segment-aware so `cat .ssh/config` is caught); null → the caller's
 *  allow stands. Deliberately shallow (no fs access — the classifier is
 *  synchronous and cwd-relative args stay allowed). The fs-based half — an
 *  innocent-basename symlink whose realpath leaves the repo — is caught by
 *  the async checkReaderArgvPaths (reader-guard.ts) in the rule/tool, which
 *  the classifier structurally cannot see (audit T3.4). */
function readerArgvGuard(
  argv: readonly string[],
  live = false,
): Verdict | null {
  // A path GLUED to an option is still a path. Skipping every `-`-prefixed
  // token wholesale meant `wc --files0-from=/…/.ssh/id_rsa`,
  // `grep -f/…/id_rsa .`, `pytest --basetemp=/outside`, `go test -o=/…` and
  // `node --test --redirect-warnings=/…` all read as inert flags (red team
  // round 3). Unglue the value and judge THAT; a flag with no path-shaped
  // value is still skipped. A name with no separator counts when it is a
  // credential's (`diff --from-file=.env x`), unless it only picks files.
  const [program = "", ...args] = argv;
  for (const raw of args) {
    const a = raw.startsWith("-") ? gluedTo(program, raw) : raw;
    if (a === null) continue;
    if (
      a !== raw &&
      !/[\\/~]|^\.{1,2}$|^\$/.test(a) &&
      (/^--(?:in|ex)clude/.test(raw) || !isCredentialPath(a))
    )
      continue;
    // Windows-style switches (`tasklist //FI …`, `where /R …`) are flags, not
    // absolute paths. UPPERCASE only: the first spelling of this rule accepted
    // any letters and so swallowed `ls //etc`, which is the very thing the
    // comment claimed it would not do. And only for the two programs that take
    // them: `ls //SERVER` asked that machine for its shares (2026-12-24).
    if (
      (program === "tasklist" || program === "where") &&
      /^\/\/[A-Z]+$|^\/[A-Z]$/.test(a)
    )
      continue;
    // Match a Windows drive prefix WITH OR WITHOUT a separator: `E:.env` is
    // DRIVE-RELATIVE (resolves against drive E's cwd, i.e. the workspace) yet
    // has no separator, so it slipped the old `X:[\/]` form and read a
    // workspace credential unprompted (audit T3.4 review).
    const absolute = /^([A-Za-z]:|[\\/]|~)/.test(a);
    const parentEscape = a === ".." || a.includes("../") || a.includes("..\\");
    // An operand the guard cannot evaluate is not an operand the guard may
    // pass (red team 2026-08-24). Each spelling below read as an ordinary
    // in-workspace relative path and defeated both this check and the async
    // realpath half, which skips operands that do not resolve.
    //
    // Scoped to tokens that can actually BE a path: a bare `$p` is a sed
    // script and `^第[0-9]*篇` is a grep pattern, and treating those as paths
    // made six honest commands ask. So a variable counts only with a path
    // separator or a path-ish name, and a plain glob is left to the credential
    // denylist (which knows `.env*` from `*.ts`) rather than asked about here.
    const unknowable =
      holdsSubstitution(a) ||
      // `where DIR:PATTERN` lists a folder, by a variable it reads itself
      // (`$APPDATA:*`) or by its short name (2026-12-25).
      (program === "where" && a.includes(":") && !/^\$PATH:/i.test(a)) ||
      (live && /[$`]/.test(a) && (/[\\/]/.test(a) || PATHISH_VAR.test(a))) ||
      (/\{[^}]*,[^}]*\}/.test(a) && /[\\/]|\.\./.test(a));
    if (absolute || parentEscape || unknowable || isCredentialPath(a)) {
      return {
        kind: "ask",
        risk: "workspace_read",
        code: "command_ask_reader_path",
        reason: unknowable
          ? `read-only command targets a path the harness cannot resolve statically: ${a}`
          : `read-only command targets a sensitive or out-of-workspace path: ${a}`,
      };
    }
  }
  return null;
}

const followsLinks = (program: string): Verdict => ({
  kind: "ask",
  risk: "workspace_read",
  code: "command_ask_reader_path",
  reason: `${program} follows every link below what it walks, out of the workspace too`,
});

/** Allow-listed readers that take FILE-PATH operands (content or listing
 *  disclosure). Excludes echo/pwd/date/whoami/true/false, whose args are not
 *  read targets — realpath-checking them would false-deny e.g.
 *  `echo /etc/hostname`. Consumed by readerPathCandidates. */
const PATH_READER_CMDS = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "diff",
  "od",
  "hexdump",
  "xxd",
  "file",
  "stat",
  "du",
  "md5sum",
  "sha1sum",
  "sha256sum",
  "tac",
  "rev",
  "paste",
  "comm",
  "grep",
  "rg",
  "ripgrep",
  "find",
  // Text filters (textFilterVerdict): their non-flag operands that EXIST
  // are files (a sed script / sort key / cut list resolves to nothing and
  // is skipped by the existing-file check).
  "sort",
  "uniq",
  "cut",
  "nl",
  "sed",
]);

/** The path operands of a file-reading allow-listed command, those glued to
 *  an option among them (`diff --from-file=linked/x`), or null when argv[0]
 *  is not such a command. The async reader guard realpaths each
 *  candidate that ACTUALLY EXISTS and denies any whose real target leaves the
 *  workspace or names credential material — so an operand that is no file
 *  (`10,25p`) is skipped and never causes a false deny. `expands` tells the
 *  words that a shell makes paths of. */
export function readerPathCandidates(
  argv: readonly string[],
  expands = (word: string): boolean => /[*?[]/.test(word),
): string[] | null {
  const [program, ...args] = argv;
  return program !== undefined && PATH_READER_CMDS.has(program)
    ? mayOpen(program, args, expands)
    : null;
}

/** 2026-07-10 audit (finding 2a): `grep -r PATTERN .` rode the reader
 *  auto-allow — readerArgvGuard checks only argv PATHS, and `.` is neither
 *  absolute nor parent-escaping — then grep recursed into `.env` itself,
 *  composing with the redactor's gaps into a zero-prompt credential exfil
 *  chain. A recursive content read can't be path-guarded synchronously (the
 *  classifier does no fs access), so it prompts instead; `search_text` is
 *  the sanctioned recursive reader (per-file denylist + redaction). Plain rg
 *  stays allowed — its defaults skip hidden and ignored files — but flags
 *  that defeat those filters prompt. `find` discloses names, not contents,
 *  and keeps its existing guard. */
function recursiveContentRead(argv: readonly string[]): Verdict | null {
  const a0 = argv[0] as string;
  if (!readsUnnamedFiles(a0, argv.slice(1))) return null;
  return {
    kind: "ask",
    risk: "workspace_read",
    code: "command_ask_recursive_read",
    // The advice names what the session has. It said "prefer search_text",
    // a tool bash sessions never had (review 2026-11-10) and none has now.
    reason: `${a0} recursive/unfiltered content read bypasses the credential denylist — prefer git grep, which reads tracked files only, or name the files`,
  };
}

/** Print-only sed scripts: a line/range print — `10,25p`, `5p`, `$p`,
 *  `3,$p` — exactly the idiom the bash tool's description suggests. Any
 *  other script (`s///`, `d`, `w file`, `e cmd`, …) is not classified here. */
const SED_PRINT_SCRIPT = /^\s*(\d+|\$)?(\s*,\s*(\d+|\$))?\s*p\s*$/;
const SED_READ_FLAGS = new Set([
  "-n",
  "--quiet",
  "--silent",
  "-E",
  "-r",
  "--regexp-extended",
  "-s",
  "--separate",
  "-u",
  "--unbuffered",
  "-z",
  "--null-data",
  "--posix",
]);

/**
 * Pure text filters (2026-08-17, minimal contract follow-up). The bash
 * model composes pipelines — `find src -type f | sort`, `git log | head`,
 * `sed -n 10,25p file` (the tool's own description suggests that idiom) —
 * and every `sort` / `sed` segment prompted as "unrecognized command", so
 * the 极简 mode asked several times per brief for reads the standard
 * contract's tools do silently. These read stdin/files and print. The
 * shapes that WRITE or EXECUTE stay on the ask path: `sort`'s are among the
 * options judged before this (`known-options.ts`), a second operand of
 * `uniq` and `xxd` is their output, and `sed -i`, `sed -f`, and sed scripts
 * other than a line-range print (`w`/`e` commands, `s///w`) are no read.
 * Returns null when argv[0] is not one of these, or when the shape is not
 * the read-only one — the caller's later phases (the generic ask) then apply.
 */
function textFilterVerdict(
  argv: readonly string[],
  live = false,
): Verdict | null {
  const a0 = argv[0] as string;
  if (a0 === "uniq" || a0 === "xxd") {
    const out = outputOperand(a0, argv.slice(1));
    if (out !== null)
      return escapesWorkspaceOperand(out, live)
        ? outsideAsk(a0, out)
        : {
            kind: "ask",
            risk: "workspace_write",
            code: "command_ask_write",
            reason: `${a0} writes its second operand: ${out}`,
          };
  }
  if (["sort", "uniq", "xxd", "cut", "tr", "nl"].includes(a0)) {
    return readerArgvGuard(argv, live) ?? { kind: "allow" };
  }
  if (a0 === "sed") {
    const scripts: string[] = [];
    for (let i = 1; i < argv.length; i += 1) {
      const a = argv[i] as string;
      if (SED_READ_FLAGS.has(a)) continue;
      if (a === "-e" || a === "--expression") {
        const s = argv[i + 1];
        if (s === undefined) return null;
        scripts.push(s);
        i += 1;
        continue;
      }
      if (a.startsWith("--expression=")) {
        scripts.push(a.slice("--expression=".length));
        continue;
      }
      if (a === "--") break; // the rest are file operands
      // -i / --in-place / -f / -ne bundles / anything else: not the read
      // shape — the generic ask stays.
      if (a.startsWith("-")) return null;
      if (scripts.length === 0) scripts.push(a);
      // later operands are files (guarded below)
    }
    if (scripts.length === 0) return null;
    if (!scripts.every((s) => SED_PRINT_SCRIPT.test(s))) return null;
    return readerArgvGuard(argv, live) ?? { kind: "allow" };
  }
  return null;
}

/** Not shells themselves, but they hand the value of `-c` to one; each with
 *  the letters that take a value. */
const COMMAND_STRING_WRAPPERS: ReadonlyMap<string, string> = new Map([
  ["su", "cgGsw"],
  ["runuser", "cgGsuw"],
  ["script", "cBEIOTmot"],
  ["flock", "cEw"],
]);
/** Shells whose own syntax is not the POSIX one. */
const OTHER_SYNTAX: ReadonlySet<string> = new Set(["fish", "csh", "tcsh"]);
const POWERSHELL_FAMILY = new Set(["powershell", "pwsh"]);

/** Deletion commands Windows shells reach for; `Remove-Item -Recurse -Force
 *  C:\` is `rm -rf /` in a different coat. `ri` is the PowerShell alias. */
const WINDOWS_DELETE_CMDS = new Set([
  "remove-item",
  "ri",
  "rd",
  "rmdir",
  "del",
  "erase",
]);

type Reentry =
  | {
      kind: "body";
      via: string;
      body: string;
      /** A POSIX shell runs it: `commandsInBody` can tell what that is. */
      posix?: true;
    }
  | { kind: "refused"; via: string; reason: string };

/** 2026-07-10 audit (finding 3): shell re-entry matched ONLY `sh`/`bash`
 *  with argv[1] === "-c" exactly, so wrapping a catastrophic command in
 *  `cmd /c`, `powershell -Command`, `bash -lc`, or an -EncodedCommand
 *  payload downgraded the no-override BLOCK tier to a user-approvable ASK.
 *  This extracts the inner command for any known interpreter so the block
 *  check can re-enter it. Extraction only ever ESCALATES to block — a benign
 *  body never upgrades the wrapper to allow (shell chaining inside the body
 *  is exactly what the argv contract exists to avoid). */
function extractShellReentry(argv: readonly string[]): Reentry | null {
  if (argv.length === 0) return null;
  const name = interpreterName(argv[0] as string);

  if (name === "git") {
    const at = gitSubcommandIndex(argv);
    if (at === null) return null;
    const sub = argv[at] as string;
    const body = gitRuns(sub, argv.slice(at + 1));
    return body === null
      ? null
      : { kind: "body", via: `git ${sub}`, body, posix: true };
  }

  const posix = OTHER_SYNTAX.has(name) ? {} : { posix: true as const };
  if (isShellProgram(name)) {
    const { command, script, input } = shellCall(argv);
    const body = command ?? (script === null ? input : null);
    if (body === null || body === "") return null;
    const via = `${name} ${command === null ? "<<<" : "-c"}`;
    return { kind: "body", via, body, ...posix };
  }

  // Wrappers that take their payload as the VALUE of `-c` rather than as
  // following operands, so the operand-style peel cannot reach it:
  // `su -c 'rm -rf /'`, `runuser -u root -c '…'`, `script -qec '…' /dev/null`,
  // `flock x.lock -c '…'`. The last one given counts.
  const valued = COMMAND_STRING_WRAPPERS.get(name);
  if (valued !== undefined) {
    const args = argv.slice(1);
    const body = [
      ...valuesOf(args, { long: "--session-command" }),
      ...valuesOf(args, { long: "--command", letter: "c", valued }),
    ].at(-1);
    return body === undefined || body === ""
      ? null
      : { kind: "body", via: `${name} -c`, body, ...posix };
  }

  // `env -S STRING` splits STRING into a command and runs it, GNU and BSD
  // alike: the peel steps over `-S`'s value as an option's, so `env -S 'rm
  // -rf /'` ran unread (2026-10-26). The words after STRING are its
  // arguments.
  if (name === "env") {
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i] as string;
      if (a === "--") return null;
      const glued = /^(?:-[0iv]*S|--split-string=)(.+)$/s.exec(a);
      const body =
        glued !== null
          ? (glued[1] as string)
          : /^(?:-[0iv]*S|--split-string)$/.test(a)
            ? argv[++i]
            : undefined;
      if (body !== undefined) {
        return body.length > 0
          ? {
              kind: "body",
              via: "env -S",
              body: [body, ...argv.slice(i + 1)].join(" "),
            }
          : null;
      }
      if (["-u", "--unset", "-C", "--chdir", "-P"].includes(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) continue;
      return null; // the command: the peel's to read
    }
    return null;
  }

  if (name === "cmd") {
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i] as string;
      // `//c` is how a bash on Windows passes `/c` past its path conversion
      // — and how 板砖 spells it. Matching `/c` alone left the body unread,
      // so `cmd //c "rd /s /q C:\"` asked where `cmd /c` blocked (ADR 0075
      // step 1, 2026-10-09). `/r` is cmd's other spelling of `/c`, and cmd
      // takes the command glued to the switch too (`/crd …`, `/c"rd …"`):
      // both left the body unread, and an unread body went to the reviewer
      // as "unrecognised" (release review 2026-10-13).
      const m = /^(?:\/\/?|-)[ckrCKR](.*)$/.exec(a);
      if (m !== null) {
        const glued = m[1] as string;
        return {
          kind: "body",
          via: "cmd /c",
          body: [...(glued.length > 0 ? [glued] : []), ...argv.slice(i + 1)]
            .join(" ")
            .replace(/^"(.*)"$/, "$1"),
        };
      }
    }
    return null;
  }

  if (POWERSHELL_FAMILY.has(name)) {
    for (let i = 1; i < argv.length; i++) {
      const raw = argv[i] as string;
      // `-Command`, `/Command`, and the MSYS spelling `//Command`.
      const m = /^(?:-|\/\/?)([A-Za-z]+)$/.exec(raw);
      if (m === null) {
        // Windows PowerShell's default parameter is -Command: the first
        // argument that is not a parameter starts the command, and the rest
        // is the command too — `powershell "rd /s /q C:\"` runs it (release
        // review 2026-10-13: it went to the reviewer as "unrecognised").
        // pwsh's default is -File, a script the argv does not carry: its
        // positionals are passed over, as before.
        if (name === "powershell") {
          return {
            kind: "body",
            via: "powershell -Command",
            body: argv.slice(i).join(" "),
          };
        }
        continue;
      }
      const flag = (m[1] as string).toLowerCase();
      // PowerShell accepts any unambiguous parameter PREFIX (`-c`, `-com`,
      // `-enc`, …) — match by prefix, not by exact spelling.
      if ("encodedcommand".startsWith(flag)) {
        const b64 = argv[i + 1];
        if (typeof b64 !== "string" || b64.length === 0) {
          return {
            kind: "refused",
            via: name,
            reason: `${name} -EncodedCommand without a payload`,
          };
        }
        // PowerShell encodes the command as base64 over UTF-16LE.
        // Buffer.from(_, "base64") never throws (invalid input is silently
        // skipped), so gate on the decode LOOKING like a command: an empty
        // or control-character-ridden decode is an opaque payload — refuse
        // it rather than classify garbage.
        const decoded = Buffer.from(b64, "base64").toString("utf16le");
        const looksBinary = Array.from(decoded).some((ch) => {
          const c = ch.charCodeAt(0);
          return c < 32 && c !== 9 && c !== 10 && c !== 13;
        });
        if (decoded.trim().length === 0 || looksBinary) {
          return {
            kind: "refused",
            via: name,
            reason: `${name} -EncodedCommand payload does not decode to a command`,
          };
        }
        return {
          kind: "body",
          via: `${name} -EncodedCommand`,
          body: decoded,
        };
      }
      if ("command".startsWith(flag)) {
        return {
          kind: "body",
          via: `${name} -Command`,
          body: argv.slice(i + 1).join(" "),
        };
      }
      // A script file and its arguments: no command text follows.
      if ("file".startsWith(flag)) return null;
      // Windows PowerShell's parameters that take a value: the value is not
      // where the command starts. One that looks like a parameter itself is
      // not taken as a value, so a misread prefix never swallows `-Command`.
      const next = argv[i + 1];
      if (
        name === "powershell" &&
        (flag === "ep" ||
          WINDOWS_POWERSHELL_VALUE_PARAMS.some((p) => p.startsWith(flag))) &&
        next !== undefined &&
        !/^(?:-|\/\/?)[A-Za-z]+$/.test(next)
      ) {
        i += 1;
      }
    }
    return null;
  }

  return null;
}

/** What a POSIX shell makes of the body it is handed: each command as its
 *  words and redirects, those of substitutions too. Null when another program
 *  runs the body, or nobody can follow it to its end. */
function commandsInBody(reentry: Reentry | null): Pieces[] | null {
  if (reentry?.kind !== "body" || reentry.posix !== true) return null;
  const legacy = process.platform === "darwin";
  const { root, unread } = readShell(reentry.body, { legacy });
  return unread === null
    ? commandsOf(root).map(({ text }) => piecesOf(text))
    : null;
}

/** Windows PowerShell's (powershell.exe) parameters that take a value,
 *  matched by prefix as it matches them (`-ex`, `-w`, …). */
const WINDOWS_POWERSHELL_VALUE_PARAMS: readonly string[] = [
  "executionpolicy",
  "windowstyle",
  "version",
  "psconsolefile",
  "inputformat",
  "outputformat",
  "configurationname",
];

/**
 * The command's IDENTITY for the block / destructive tiers: basename,
 * lowercased, `.exe` stripped — the same normalization `interpreterName`
 * applies to shell re-entry.
 *
 * Audit 2026-08-05 (BL1): these branches used to compare the RAW argv[0],
 * some of them case-sensitively, so the tier depended on spelling —
 * `shutdown` blocked but `/sbin/shutdown` did not, and `rm` blocked but
 * `/bin/rm` and `RM` did not. The misses landed on `command_ask_unknown`,
 * which (unlike `command_ask_destructive`) is BOTH cacheable and
 * rule-eligible, so a path-qualified spelling was weaker in two tiers at
 * once.
 *
 * Deliberately NOT used by the Phase 5 ALLOW list: normalizing there would
 * make a planted `/tmp/evil/git` match the read-only allow tier. Allow must
 * keep matching the raw argv[0]; only the refusing tiers normalize.
 */
function commandIdentity(a0: string): string {
  return interpreterName(a0);
}

function isCatastrophic(argv: readonly string[]): {
  hit: boolean;
  reason: string;
} {
  if (argv.length === 0) return { hit: false, reason: "" };
  const raw = argv[0] as string;
  // `a0` is the normalized identity everywhere below; `raw` is kept only for
  // the human-readable reason strings.
  const a0 = commandIdentity(raw);

  // `find <system root> -delete` empties the machine just as `rm -rf /` does,
  // and dispatching this tier on argv[0] alone meant it arrived as an ordinary
  // approval card — one click from the same outcome (red team 2026-08-24).
  // The repo already accepts this equivalence: WINDOWS_DELETE_CMDS exists
  // because `Remove-Item -Recurse -Force C:\` is `rm -rf /` in another coat.
  if (a0 === "find") {
    const destructive = argv.some(
      (a) => a === "-delete" || a === "-exec" || a === "-execdir",
    );
    if (destructive) {
      for (const a of argv.slice(1)) {
        if (a.startsWith("-")) continue;
        if (isSystemRootPath(a)) {
          return {
            hit: true,
            reason: `find with a delete/exec action on system path: ${a}`,
          };
        }
      }
    }
  }

  if (a0 === "rm" && isRecursive(argv)) {
    for (const a of argv.slice(1)) {
      if (isSystemRootPath(a)) {
        return { hit: true, reason: `rm -rf on system path: ${a}` };
      }
    }
  }
  if (WINDOWS_DELETE_CMDS.has(a0)) {
    for (const a of argv.slice(1)) {
      if (isSystemRootPath(a)) {
        return { hit: true, reason: `${raw} on system path: ${a}` };
      }
    }
  }
  if (a0.startsWith("mkfs")) {
    return { hit: true, reason: `mkfs variant: ${raw}` };
  }
  if (a0 === "format" && /^[A-Za-z]:$/.test(argv[1] ?? "")) {
    return { hit: true, reason: `volume format: ${argv[1]}` };
  }
  if (a0 === "dd") {
    for (const a of argv) {
      // `\\.\PhysicalDrive0`, `//./C:`: a whole drive, on Windows.
      if (
        typeof a === "string" &&
        /^of=(?:\/dev\/|[\\/]{2}\.[\\/](?:physicaldrive\d+|[a-z]:)[\\/]*$)/i.test(
          a,
        )
      ) {
        return { hit: true, reason: `dd write to raw device: ${a}` };
      }
    }
  }
  if (
    a0 === "shutdown" ||
    a0 === "reboot" ||
    a0 === "halt" ||
    a0 === "poweroff" ||
    a0 === "stop-computer" ||
    a0 === "restart-computer"
  ) {
    return { hit: true, reason: `system control: ${raw}` };
  }
  if (a0 === "init" && (argv[1] === "0" || argv[1] === "6")) {
    return { hit: true, reason: `init runlevel: ${argv[1]}` };
  }
  const posix = posixCatastrophe(a0, argv);
  if (posix !== null) return { hit: true, reason: posix };
  return { hit: false, reason: "" };
}

/** `diskutil` verbs that destroy data or a partition map. Lowercased. */
const DISKUTIL_DESTROY = new Set([
  "erasedisk",
  "erasevolume",
  "zerodisk",
  "randomdisk",
  "secureerase",
  "partitiondisk",
  "splitpartition",
  "mergepartitions",
  "reformat",
]);
/** `diskutil apfs …` verbs that destroy a container or volume. */
const DISKUTIL_APFS_DESTROY = new Set([
  "deletecontainer",
  "deletevolume",
  "deletevolumegroup",
  "erasevolume",
]);

/**
 * Where a program's SUBCOMMAND sits, past the options it takes in front of it:
 * `security [-hilqv] [-p prompt] <command>` and `diskutil [quiet] <verb>`.
 * Reading `args[0]` let `security -q dump-keychain` and `diskutil quiet
 * eraseDisk …` out of the block tier (probe 2026-09-23).
 */
function subcommandAt(id: string, args: readonly string[]): number {
  let i = 0;
  if (id === "security") {
    while (i < args.length) {
      const t = args[i] as string;
      if (t === "--") return i + 1;
      if (!t.startsWith("-")) break;
      // `-p` takes the prompt as the next word, clustered or not (`-qp x`).
      i += /^-[A-Za-z]*p$/.test(t) ? 2 : 1;
    }
  } else if (id === "diskutil" && (args[0] ?? "").toLowerCase() === "quiet") {
    i = 1;
  }
  return i;
}
/** `systemctl` / `loginctl` verbs that stop or restart the machine. */
const POWER_VERBS = new Set(["poweroff", "reboot", "halt", "kexec"]);
/** `systemctl` / `loginctl` options that take the NEXT word as their value —
 *  only those whose value is required, so a flag is never mistaken for one
 *  and allowed to hide the verb behind it. */
const SYSTEMCTL_VALUE_OPTS = new Set([
  "-t",
  "--type",
  "-p",
  "--property",
  "-P",
  "-H",
  "--host",
  "-M",
  "--machine",
  "-n",
  "--lines",
  "-o",
  "--output",
  "-s",
  "--signal",
  "--state",
  "--root",
  "--image",
  "--kill-whom",
  "--kill-value",
  "--job-mode",
  "--what",
  "--timestamp",
  "--message",
  "--when",
  "--boot-loader-entry",
  "--boot-loader-menu",
  "--reboot-argument",
  "--check-inhibitors",
  "--preset-mode",
  "--drop-in",
]);

/**
 * The verb: the first word that is neither an option nor an option's value,
 * lowercased (review 2026-09-23). Taking any argument as the verb blocked
 * `systemctl status reboot` and a heredoc line of prose; taking the first
 * non-dash word read `systemctl -t service …`'s `service` as the verb.
 */
function firstOperand(
  args: readonly string[],
  valueOpts: ReadonlySet<string>,
): string {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a === "--") return (args[i + 1] ?? "").toLowerCase();
    if (a.startsWith("-") && a.length > 1) {
      if (valueOpts.has(a)) i += 1;
      continue;
    }
    return a.toLowerCase();
  }
  return "";
}

/**
 * The macOS and Linux members of the block tier (platform review 2026-09-23).
 * The tier named `mkfs`, `dd of=/dev/…` and `shutdown`, and everything below
 * fell through to `command_ask_unknown` — an ordinary, cacheable,
 * rule-eligible approval card, one click from an erased disk or a leaked
 * keychain. CLAUDE.md's Block list ("mkfs, raw block-device writes …,
 * credential exfiltration, shutdown/reboot") is the policy; these are its
 * spellings on the other two platforms:
 *
 *   - disk destruction: `diskutil erase*|zeroDisk|partitionDisk…` and its
 *     `apfs delete*`, `newfs_*` (macOS's mkfs), and on a `/dev/` device:
 *     `wipefs` that erases, `blkdiscard`, `sgdisk --zap*`, `shred`;
 *   - power: `systemctl|loginctl poweroff|reboot|halt|kexec` as the verb;
 *   - keychain secrets: `security find-*-password -w|-g` (prints the
 *     password), `security dump-keychain`, `security export` (exports keys).
 */
function posixCatastrophe(a0: string, argv: readonly string[]): string | null {
  const args = argv.slice(1);
  const at = subcommandAt(a0, args);
  const sub = (args[at] ?? "").toLowerCase();
  if (a0 === "diskutil") {
    if (DISKUTIL_DESTROY.has(sub)) return `diskutil ${args[at]}: erases a disk`;
    if (
      sub === "apfs" &&
      DISKUTIL_APFS_DESTROY.has((args[at + 1] ?? "").toLowerCase())
    ) {
      return `diskutil apfs ${args[at + 1]}: deletes a container or volume`;
    }
  }
  if (a0.startsWith("newfs")) return `newfs variant: ${argv[0]}`;
  // The block-device tools block on a DEVICE, as `dd of=/dev/…` and `shred`
  // always did: `wipefs -a build/disk.img` and `sgdisk --zap-all disk.img`
  // are routine in an image-build repo (review 2026-09-23) and stay asks.
  const onDevice = args.some((a) => a.startsWith("/dev/"));
  if (a0 === "wipefs" && onDevice) {
    // `wipefs /dev/x` alone only LISTS signatures; -a / -o erase them — unless
    // `-n` / `--no-act` makes the whole run a dry run.
    const short = (letters: RegExp): boolean =>
      args.some((a) => /^-[A-Za-z]+$/.test(a) && letters.test(a));
    const erases =
      args.some(
        (a) => a === "--all" || a === "--offset" || a.startsWith("--offset="),
      ) || short(/[ao]/);
    const dryRun = args.includes("--no-act") || short(/n/);
    if (erases && !dryRun) return "wipefs erasing filesystem signatures";
  }
  if (a0 === "blkdiscard" && onDevice) {
    return "blkdiscard discards every block on a device";
  }
  if (
    a0 === "sgdisk" &&
    onDevice &&
    args.some(
      (a) =>
        a === "--zap" ||
        a === "--zap-all" ||
        (/^-[A-Za-z]+$/.test(a) && /[zZ]/.test(a)),
    )
  ) {
    return "sgdisk --zap destroys a partition table";
  }
  if (a0 === "shred" && onDevice) return "shred on a raw device";
  if (a0 === "systemctl" || a0 === "loginctl") {
    const verb = firstOperand(args, SYSTEMCTL_VALUE_OPTS);
    if (POWER_VERBS.has(verb)) return `system control: ${a0} ${verb}`;
  }
  if (a0 === "security") {
    if (
      (sub === "find-generic-password" || sub === "find-internet-password") &&
      args.some(
        (a) => a === "-w" || a === "-g" || /^-[A-Za-z]*[wg][A-Za-z]*$/.test(a),
      )
    ) {
      return `security ${args[at]} prints a keychain password`;
    }
    if (sub === "dump-keychain") return "security dump-keychain";
    if (sub === "export") return "security export writes keychain items out";
  }
  return null;
}

/**
 * Split a shell body into its individual commands on `;`, `&&`, `||`, `|`,
 * `&` and newlines — WITHOUT splitting inside quotes.
 *
 * Audit 2026-08-05 (S4): `classifyShellBody` whitespace-tokenized the whole
 * body and checked it once, and every catastrophic branch keys on the FIRST
 * token — so `bash -c "cd /tmp && rm -rf /"` traced to a plain ask. That is a
 * BLOCK→ASK downgrade of the no-override tier, the same class as the
 * 2026-07-10 finding 3, moved from the wrapper to the body separator.
 *
 * Splitting the TOKEN stream does not work: `cd /tmp;rm -rf /` tokenizes to
 * the glued `/tmp;rm`, so the separator has to be found in the raw string
 * with no whitespace requirement. Quote tracking is what keeps
 * `echo "a; shutdown"` from being blocked — the block tier has no override,
 * so a false positive there is a hard failure with no way past it.
 */
const FIND_EXEC_ACTION = /(?:^|\s)-(?:exec|execdir|ok|okdir)\s/;

/** Whether an odd run of backslashes stands right before `at`. */
function endsInOneBackslash(text: string, at: number): boolean {
  let run = 0;
  for (let i = at - 1; i >= 0 && text[i] === "\\"; i -= 1) run += 1;
  return run % 2 === 1;
}

export function splitShellSegments(body: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  // A backslash-newline is a LINE CONTINUATION — bash joins the two halves
  // into one command. Splitting on the newline regardless meant
  // `rm \<newline>-rf /` was scanned as two harmless fragments and the
  // catastrophic check never saw a whole command (red team round 3).
  const joined = body.replace(/\\\r?\n/g, " ");
  for (let i = 0; i < joined.length; i += 1) {
    const ch = joined[i] as string;
    const prev = i > 0 ? joined[i - 1] : "";
    // `find … -exec cmd {} \;`: the semicolon is find's own, an argument. Cut
    // there, the lone `\` left behind read as a system root and the commonest
    // find line was refused outright (review 2026-11-05). Only after an
    // `-exec`: in cmd and PowerShell bodies a backslash escapes nothing, and
    // `\\;` is an escaped backslash and a real separator.
    if (
      ch === ";" &&
      quote === null &&
      endsInOneBackslash(joined, i) &&
      FIND_EXEC_ACTION.test(current)
    ) {
      current += ch;
      continue;
    }
    if (quote !== null) {
      current += ch;
      // A backslash-escaped quote does not close the string (POSIX single
      // quotes take no escapes, but treating them alike only ever keeps the
      // segment together, which is the safe direction here).
      if (ch === quote && prev !== "\\") quote = null;
      continue;
    }
    if ((ch === '"' || ch === "'") && prev !== "\\") {
      quote = ch;
      current += ch;
      continue;
    }
    // `>|` is the clobber redirect, not a pipe. Cut here, its target became
    // the second "program" of a pipeline — `echo x >| .herta/permissions.json`
    // classified as running a workspace program, past every write guard
    // (review 2026-09-30).
    if (ch === "|" && prev === ">") {
      current += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "|" || ch === "&") {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * git's own options, which come BEFORE the subcommand. The ones listed here
 * take their value as a SEPARATE argument, so locating the subcommand means
 * stepping over two tokens, not one. (`--git-dir=x` and friends carry their
 * value inline and need no entry.)
 */
const GIT_GLOBAL_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--exec-path",
  "--config-env",
  "--attr-source",
]);

/** git's options before the subcommand that change only WHERE it works or
 *  how it prints, never what it runs or writes (2026-11-18). `-c`,
 *  `--config-env`, `--exec-path`, `-p` (a pager from config), `--namespace`,
 *  `--super-prefix`, `--attr-source` and `--bare` are not among them. A
 *  directory outside the workspace was refused before this is asked. */
const GIT_INERT_GLOBAL_FLAGS: ReadonlySet<string> = new Set([
  "--no-pager",
  "-P",
  "--no-replace-objects",
  "--no-optional-locks",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--noglob-pathspecs",
  "--icase-pathspecs",
]);
const GIT_INERT_GLOBAL_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-C",
  "--git-dir",
  "--work-tree",
]);

/** Whether every global option in front of a git subcommand is inert. */
function gitGlobalsOnlyMove(globals: readonly string[]): boolean {
  for (let i = 0; i < globals.length; i += 1) {
    const a = globals[i] as string;
    if (GIT_INERT_GLOBAL_FLAGS.has(a)) continue;
    if (GIT_INERT_GLOBAL_VALUE_FLAGS.has(a)) {
      i += 1;
      continue;
    }
    if (a.startsWith("--git-dir=") || a.startsWith("--work-tree=")) continue;
    return false;
  }
  return true;
}

/**
 * Where the subcommand actually is — `git -C sub reset --hard` puts it at 3,
 * not 1.
 *
 * Every destructive check used to read `argv[1]`, so one leading global option
 * hid the subcommand from all of them at once and `git -C subdir clean -fd`
 * classified as an ordinary repository change. `-C` is exactly how an agent
 * works on a sub-repository, so this was not a corner.
 *
 * Returns null when there is no subcommand at all (`git --version`).
 */
function gitSubcommandIndex(argv: readonly string[]): number | null {
  let i = 1;
  while (i < argv.length) {
    const a = argv[i];
    if (typeof a !== "string") return null;
    if (!a.startsWith("-")) return i;
    i += GIT_GLOBAL_VALUE_FLAGS.has(a) ? 2 : 1;
  }
  return null;
}

/**
 * A job of the shell that runs the line: `%1`, `%%`, `%+`, `%-`, `%name`,
 * `%?text` (ADR 0045 amendment 2026-11-11 (2)).
 *
 * `kill %1` asked exactly as `kill 1234` does. A pid can be any process on
 * the machine. A job number can only be one this shell started in the
 * background, which under the persistent bash means one 板砖 started in
 * this session: the server a brief told it to run and then stop. Under
 * `run_command` there is no shell and no job, and the line fails.
 */
const JOB_SPEC_RE = /^%(?:\d+|[%+-]|\??[\w./-]+)$/;
/** Or the last one it started, by its pid: another process may have the
 *  number once the job is over. */
const JOB_OR_LAST_RE = /^(?:%(?:\d+|[%+-]|\??[\w./-]+)|\$!)$/;

/** `kill` whose every target is a job of its own shell. A signal may be
 *  named (`-9`, `-TERM`, `-s KILL`); a pid among the targets, no target at
 *  all, and the forms that do not kill (`-l`) are not this. */
function killsOnlyOwnJobs(
  argv: readonly string[],
  job: RegExp = JOB_SPEC_RE,
): boolean {
  let targets = 0;
  let rest = false;
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (!rest && a === "--") {
      rest = true;
      continue;
    }
    if (!rest && (a === "-s" || a === "-n")) {
      i += 1;
      continue;
    }
    if (!rest && a.startsWith("-")) {
      if (a.startsWith("--") || a === "-l" || a === "-L") return false;
      if (!/^-[A-Za-z0-9]+$/.test(a)) return false;
      continue;
    }
    if (!job.test(a)) return false;
    targets += 1;
  }
  return targets > 0;
}

/**
 * A mode that only ADDS read, write or execute: `+x`, `u+x`, `a+rx`. Nothing
 * is taken away, so nothing is lost; a mode that removes, sets outright
 * (`755`) or marks setuid is not this (ADR 0045 amendment 2026-11-11 (2)).
 */
const CHMOD_ADDS_RE = /^[ugoa]*\+[rwxX]+(?:,[ugoa]*\+[rwxX]+)*$/;

/**
 * Subcommands that only read the repository, whatever their options (ADR
 * 0045 amendment 2026-11-11 (2)). Before it the allow tier named ten
 * subcommands, and every other one asked as "git X changes the repository":
 * `git cat-file -p`, `git ls-tree`, `git describe`, `git rev-list --count`.
 * The card was wrong about what the line does, and it was a card.
 *
 * None of these writes a ref, the index or the working tree, and none
 * reaches a remote. What one of them prints is what `git show` and `git log`
 * already print: the repository's own content. The options that make any
 * git command run or write something else (`--output`, `--ext-diff`,
 * `--textconv`, `--filters`, `-c`) are judged before this, for every
 * subcommand alike (`known-options.ts`).
 */
const GIT_READ_ONLY: ReadonlySet<string> = new Set([
  "cat-file",
  "ls-tree",
  "rev-list",
  "describe",
  "shortlog",
  "merge-base",
  "show-ref",
  "for-each-ref",
  "check-ignore",
  "check-attr",
  "diff-tree",
  "diff-index",
  "diff-files",
  "count-objects",
  "name-rev",
  "whatchanged",
  "version",
]);

/** `git tag` that lists: no name to create, and no option but a listing's.
 *  A name is a pattern only where an option says this is a listing. */
function gitTagLists(args: readonly string[]): boolean {
  let lists = false;
  let positional = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a === "--") {
      positional ||= i + 1 < args.length;
      break;
    }
    if (!a.startsWith("-")) {
      positional = true;
      continue;
    }
    if (a === "-l" || a === "--list" || /^-n\d*$/.test(a)) {
      lists = true;
      continue;
    }
    if (/^--(contains|no-contains|merged|no-merged|points-at)(=.*)?$/.test(a)) {
      lists = true;
      // The commit it asks about, when it is the next word.
      if (!a.includes("=") && args[i + 1]?.startsWith("-") === false) i += 1;
      continue;
    }
    if (
      /^(-i|--ignore-case|--column(=.*)?|--no-column|--color(=.*)?|--no-color|--sort=.*|--format=.*)$/.test(
        a,
      )
    ) {
      continue;
    }
    // Anything else creates, deletes, moves, signs or verifies a tag.
    return false;
  }
  return !positional || lists;
}

/** `git remote` that lists: bare, `-v`, or `get-url <name>`. Every other
 *  verb changes the remotes or asks one over the network. */
function gitRemoteLists(args: readonly string[]): boolean {
  const verbose = (a: string): boolean => a === "-v" || a === "--verbose";
  const at = args.findIndex((a) => !a.startsWith("-"));
  if (at === -1) return args.every(verbose);
  if (args[at] !== "get-url" || !args.slice(0, at).every(verbose)) return false;
  const rest = args.slice(at + 1);
  return (
    rest.filter((a) => !a.startsWith("-")).length === 1 &&
    rest
      .filter((a) => a.startsWith("-"))
      .every((a) => a === "--push" || a === "--all")
  );
}

/** A subcommand that reads in the form given and writes in another. */
function gitOnlyReads(sub: string, args: readonly string[]): boolean {
  if (GIT_READ_ONLY.has(sub)) return true;
  const verb = args.find((a) => !a.startsWith("-"));
  switch (sub) {
    case "tag":
      return gitTagLists(args);
    case "remote":
      return gitRemoteLists(args);
    case "reflog":
      // Bare, `show`, or a ref: the log. Its verbs cut it or add to it.
      return (
        verb === undefined ||
        !(
          isPattern(verb) ||
          ["expire", "delete", "drop", "write"].includes(verb)
        )
      );
    case "symbolic-ref":
      // One name reads what it points at; a second name, `-d` or `-m` write.
      return (
        operandsOf(args).length === 1 &&
        !args.some(isPattern) &&
        args.every((a) => !a.startsWith("-") || SYMBOLIC_REF_READS.has(a))
      );
    case "worktree":
      return verb === "list";
    default:
      return false;
  }
}

const SYMBOLIC_REF_READS: ReadonlySet<string> = new Set([
  "-q",
  "--quiet",
  "--short",
  "--recurse",
  "--no-recurse",
]);

/** `systemctl` verbs that only look. */
const SYSTEMCTL_READ = new Set([
  "status",
  "show",
  "cat",
  "help",
  "list-units",
  "list-unit-files",
  "list-timers",
  "list-sockets",
  "list-dependencies",
  "list-jobs",
  "is-active",
  "is-enabled",
  "is-failed",
  "is-system-running",
  "get-default",
  "show-environment",
  "list-machines",
  "list-paths",
  "list-automounts",
]);
/** `systemctl --user` verbs that run, stop or reload the user's OWN services
 *  — everyday dev on Linux, left an ordinary ask (review 2026-09-23).
 *  Enabling, masking, editing or linking a unit is autostart and persistence,
 *  and stays a system change even under `--user`. */
const SYSTEMCTL_USER_RUN = new Set([
  "start",
  "stop",
  "restart",
  "reload",
  "try-restart",
  "reload-or-restart",
  "try-reload-or-restart",
  "kill",
  "reset-failed",
  "daemon-reload",
]);
/** `launchctl` subcommands that only look. */
const LAUNCHCTL_READ = new Set([
  "list",
  "print",
  "print-cache",
  "print-disabled",
  "version",
  "help",
  "blame",
  "getenv",
  "error",
  "managerpid",
  "manageruid",
  "managername",
  "procinfo",
  "hostinfo",
]);
/** `security` subcommands that only look. The password lookups are here
 *  because the secret-printing forms (`-w` / `-g`) never get this far — they
 *  are blocked in `posixCatastrophe`; what remains prints metadata. */
const SECURITY_READ = new Set([
  "find-certificate",
  "find-identity",
  "find-key",
  "find-generic-password",
  "find-internet-password",
  "list-keychains",
  "list-smartcards",
  "show-keychain-info",
  "verify-cert",
  "dump-trust-settings",
  "help",
]);

/** Whether a `security` subcommand only looks (review 2026-09-23). */
function securityOnlyLooks(sub: string, rest: readonly string[]): boolean {
  if (SECURITY_READ.has(sub)) return true;
  // `default-keychain` / `login-keychain` PRINT unless `-s` sets one.
  if (sub === "default-keychain" || sub === "login-keychain") {
    return !rest.some((a) => /^-[A-Za-z]*s[A-Za-z]*$/.test(a));
  }
  // `security cms -D -i x.mobileprovision` decodes a provisioning profile —
  // the standard iOS step. Signing or encrypting uses a keychain identity.
  if (sub === "cms") {
    return rest.includes("-D") && !rest.some((a) => /^-[SEC]$/.test(a));
  }
  if (sub === "authorizationdb") return (rest[0] ?? "") === "read";
  return false;
}
/** `defaults` options that take the next word as their value. */
const DEFAULTS_VALUE_OPTS = new Set(["-host"]);
/** `spctl` flags that change Gatekeeper's policy. */
const SPCTL_WRITE = new Set([
  "--master-disable",
  "--master-enable",
  "--global-disable",
  "--global-enable",
  "--add",
  "--remove",
  "--enable",
  "--disable",
  "--reset-default",
]);

/**
 * Commands that change the MACHINE rather than the workspace — Gatekeeper,
 * launch agents, the keychain, cron, other apps (platform review 2026-09-23).
 * They landed on `command_ask_unknown`, which is cacheable and rule-eligible:
 * the task cache keys on the PROGRAM, so approving a harmless `defaults read`
 * waved every later `defaults write` in that brief through with no card, and
 * one "always allow" on a `defaults write` saved `defaults write:*`, which
 * covered every domain for good. Their own class
 * (`command_ask_system`, danger styling) is asked every time — it is absent
 * from RULE_ELIGIBLE_ASK_CODES, and the session cache only keeps
 * `workspace_write`. `osascript` in particular can type into and drive any
 * app the user has granted automation, including a keychain prompt.
 *
 * The look-only forms (`defaults read`, `crontab -l`, `spctl --status`,
 * `systemctl status`, `security find-certificate`, `xattr -l`) stay where
 * they were. Returns the card's reason, or null.
 */
function systemAlteringShape(
  id: string,
  argv: readonly string[],
): string | null {
  const args = argv.slice(1);
  const verb = (args.find((a) => !a.startsWith("-")) ?? "").toLowerCase();
  const cluster = (letters: RegExp): boolean =>
    args.some((a) => /^-[A-Za-z]+$/.test(a) && letters.test(a));
  switch (id) {
    case "osascript":
      return "osascript drives other apps (AppleScript / JXA)";
    case "tccutil":
      return "tccutil resets privacy permissions";
    case "csrutil":
      return verb === "status" ? null : `csrutil ${verb || args.join(" ")}`;
    case "launchctl":
      return LAUNCHCTL_READ.has(verb) ? null : `launchctl ${args.join(" ")}`;
    case "defaults": {
      // `defaults -host <name> write …`: the host is not the verb.
      const v = firstOperand(args, DEFAULTS_VALUE_OPTS);
      return v === "write" || v === "delete" || v === "import" || v === "rename"
        ? `defaults ${v} changes app or system preferences`
        : null;
    }
    case "crontab": {
      // `crontab -l` (optionally `-u <user>`) only lists. Anything else —
      // -e, -r, -i, a file operand, or bare `crontab` reading stdin —
      // replaces the table.
      const rest = args.filter(
        (a, i) => a !== "-l" && a !== "-u" && args[i - 1] !== "-u",
      );
      return args.includes("-l") && rest.length === 0
        ? null
        : `crontab ${args.join(" ")}`.trim();
    }
    case "spctl":
      return args.some((a) => SPCTL_WRITE.has(a))
        ? `spctl ${args.join(" ")} changes Gatekeeper policy`
        : null;
    case "xattr":
      return cluster(/[dcw]/)
        ? `xattr ${args.join(" ")} (e.g. removing the quarantine flag)`
        : null;
    case "systemctl": {
      const v = firstOperand(args, SYSTEMCTL_VALUE_OPTS);
      if (v === "" || SYSTEMCTL_READ.has(v)) return null;
      if (args.includes("--user") && SYSTEMCTL_USER_RUN.has(v)) return null;
      return `systemctl ${args.join(" ")}`;
    }
    case "security": {
      const at = subcommandAt(id, args);
      return securityOnlyLooks(
        (args[at] ?? "").toLowerCase(),
        args.slice(at + 1),
      )
        ? null
        : `security ${args[at] ?? ""} changes the keychain or trust settings`.trim();
    }
    // Windows (ADR 0075 step 1): its flags are `/x`, which a bash spells
    // `//x`; `winFlag` reads both.
    case "setx":
      return "setx changes environment variables for every later session";
    case "schtasks": {
      const v = args.map(winFlag).find((a) => a.startsWith("/"));
      return v === undefined || v === "/query"
        ? null
        : `schtasks ${v} changes scheduled tasks`;
    }
    case "reg": {
      const v = (args[0] ?? "").toLowerCase();
      return v === "" || REG_READ.has(v)
        ? null
        : `reg ${v} changes the registry`;
    }
    case "sc": {
      const v = (args.find((a) => !a.startsWith("\\\\")) ?? "").toLowerCase();
      return v === "" || SC_READ.has(v) ? null : `sc ${v} changes a service`;
    }
    case "netsh":
      return args.some((a) => a.toLowerCase() === "show")
        ? null
        : `netsh ${args.join(" ")} changes network settings`;
    case "wmic":
      return args.some((a) =>
        ["call", "create", "delete", "set"].includes(a.toLowerCase()),
      )
        ? `wmic ${args.join(" ")} changes the system`
        : null;
    case "bcdedit":
      return args.length === 0 || args.map(winFlag).every((a) => a === "/enum")
        ? null
        : "bcdedit changes the boot configuration";
    case "set-executionpolicy":
      return "Set-ExecutionPolicy changes which scripts PowerShell will run";
    case "register-scheduledtask":
    case "new-service":
    case "set-service":
      return `${argv[0]} changes scheduled tasks or services`;
    case "new-itemproperty":
    case "set-itemproperty":
      return args.some((a) => /^(hk(cu|lm|cr|u|cc):|registry::)/i.test(a))
        ? `${argv[0]} changes the registry`
        : null;
    default:
      return null;
  }
}

/** A Windows flag as the program reads it: `//x` (a bash's spelling, past
 *  its path conversion) is `/x`; case does not matter. */
function winFlag(a: string): string {
  return a.replace(/^\/\//, "/").toLowerCase();
}

/** `reg` verbs that only read (`export` writes a .reg FILE, not the registry). */
const REG_READ: ReadonlySet<string> = new Set(["query", "export", "compare"]);
/** `sc` verbs that only read. */
const SC_READ: ReadonlySet<string> = new Set([
  "query",
  "queryex",
  "qc",
  "qdescription",
  "qfailure",
  "qprivs",
  "qsidtype",
  "getdisplayname",
  "getkeyname",
  "enumdepend",
  "sdshow",
]);

/** Running as another, higher user. The command itself is classified too
 *  (`innerEscalation`); this is the class when it says nothing worse. */
const PRIVILEGE_WRAPPERS: ReadonlySet<string> = new Set([
  "sudo",
  "doas",
  "pkexec",
  "runas",
  "gsudo",
]);

/** Classes no reviewer may ever be handed and no rule may cover, most
 *  severe first: what a wrapper or a shell body is found to run, when it is
 *  one of these, is the line's class. */
const ESCALATING_CODES: readonly string[] = [
  "command_ask_destructive",
  "command_ask_system",
  "command_ask_opaque",
  "command_ask_download_exec",
  "command_ask_network",
  "command_ask_outside",
  "command_ask_shared",
  "command_ask_harness_state",
  "command_ask_git_internals",
];

/**
 * What the line's own text does not show (ADR 0075 step 1): a shell that
 * runs its input, a body computed when it runs, a command PowerShell
 * decodes, `eval`. Null for a line the harness can read.
 */
function opaqueShape(
  id: string,
  argv: readonly string[],
  reentry: Reentry | null,
  opts: ClassifyCommandOpts | undefined,
): string | null {
  if (id === "eval") return `eval runs a command ${ASSEMBLED}`;
  if (id === "iex" || id === "invoke-expression") {
    return `Invoke-Expression runs a command ${ASSEMBLED}`;
  }
  if (reentry?.kind === "body") {
    const { via, body } = reentry;
    if (via.endsWith("-EncodedCommand")) {
      const shown = body.replace(/\s+/g, " ").trim();
      return `${via} ${HIDDEN}; it decodes to: ${shown.length > 160 ? `${shown.slice(0, 159)}…` : shown}`;
    }
    // The bash lane hands on a stand-in for a substitution it has judged on
    // its own (`bash/read-line.ts`). A variable the line's own shell puts in
    // (`bash -c "$cmd"`) shows no more of the command.
    if (
      /\$\(|`/.test(body) ||
      holdsSubstitution(body) ||
      (opts?.unresolved === true && body.includes("$"))
    )
      return `${via} runs a command ${COMPUTED}`;
    if (reentry.posix === true && commandsInBody(reentry) === null)
      return `${via} is handed a command that ${UNREADABLE}`;
    return null;
  }
  // A POSIX shell with no `-c` body and no script: it runs its input — a
  // pipe, a heredoc — which the harness never reads.
  if (isShellProgram(id)) {
    if (argv.length === 2 && /^--?(version|help)$/.test(argv[1] as string)) {
      return null;
    }
    const { command, script, input } = shellCall(argv);
    if ((command ?? script ?? input) === null) {
      return opts?.fed === true
        ? `${id} runs the commands of a heredoc`
        : `${id} ${FED} — the harness does not read it`;
    }
  }
  return null;
}

/**
 * The line's class when what it wraps is worse than the wrapper (ADR 0075
 * step 1): an exec-wrapper's command (`timeout 60 npx -y …`, `sudo rm -rf
 * …`) and every command of a shell body (`cmd //c "npx -y …"`, `bash -c
 * "terraform destroy …"`) are classified in their own right. Only a class
 * in ESCALATING_CODES is taken — a harmless inside never lends the wrapper
 * an allow — and the most severe one found wins. A BLOCK inside blocks the
 * line: keeping asks only made `["nohup", "rm", "-rf", "/"]` and
 * `/usr/bin/time -l rm -rf /` asks on the argv contract, where the bash
 * lane's body scan blocked them (Mac findings 2026-10-24). Bounded by the
 * re-entry depth cap, past which the block tier has already failed closed.
 */
function innerEscalation(
  argv: readonly string[],
  reentry: Reentry | null,
  opts: ClassifyCommandOpts | undefined,
  depth: number,
): Verdict | null {
  if (depth >= MAX_REENTRY_DEPTH) return null;
  const found: Array<{
    verdict: Extract<Verdict, { kind: "ask" }>;
    via: string;
  }> = [];
  const blocked: Verdict[] = [];
  const take = (v: Verdict, via: string): void => {
    if (v.kind === "block") {
      blocked.push({ ...v, reason: `${via}: ${v.reason}` });
      return;
    }
    if (v.kind === "ask" && ESCALATING_CODES.includes(v.code)) {
      found.push({ verdict: v, via });
    }
  };
  const peeled = peelExecWrappers(argv);
  if (peeled !== null && peeled.length > 0) {
    take(
      classifyCommandTiers(peeled, opts, depth + 1),
      interpreterName(argv[0] as string),
    );
  }
  if (reentry?.kind === "body") {
    const { via, body } = reentry;
    const judge = (words: readonly string[], unresolved: boolean): void => {
      if (words.length === 0) return;
      take(
        classifyCommandTiers(
          ledOut(words, opts).led,
          { shell: true, unresolved },
          depth + 1,
        ),
        via,
      );
    };
    const read = commandsInBody(reentry);
    for (const { words, redirects } of read ?? []) {
      judge(
        words.map((w) => w.text),
        words.some(isUnknown),
      );
      for (const { kind, target } of redirects) {
        if (kind !== "out" || target.text === "/dev/null") continue;
        const { text, live } = target;
        const at = opts?.throughLinks?.(text, false)?.word ?? text;
        if (escapesWorkspaceOperand(at, live)) take(outsideAsk(via, at), via);
      }
    }
    if (read === null)
      for (const segment of splitShellSegments(body))
        judge(shellBodyTokens(segment), true);
  }
  if (blocked.length > 0) return blocked[0] as Verdict;
  if (found.length === 0) return null;
  found.sort(
    (a, b) =>
      ESCALATING_CODES.indexOf(a.verdict.code) -
      ESCALATING_CODES.indexOf(b.verdict.code),
  );
  const top = found[0] as (typeof found)[number];
  return { ...top.verdict, reason: `${top.via}: ${top.verdict.reason}` };
}

/** A program that fetches a package and runs it (ADR 0075 step 1) — the
 *  download is the point, so it is never "unknown". Null otherwise. */
function downloadExecShape(id: string, argv: readonly string[]): string | null {
  if (argv.length === 2 && /^(--version|-v|-V)$/.test(argv[1] as string)) {
    return null;
  }
  const manages = ["npm", "pnpm", "yarn"].includes(id);
  const behind = manages
    ? (runnerSubcommand(argv)?.words ?? null)
    : argv.slice(1);
  // `npm -c 'x' exec` is `npm exec -c 'x'` (2026-12-24).
  if (behind === null)
    return `${id} -c runs a command, with a package it may fetch`;
  const args = behind;
  const sub =
    id === "npm" && args[0] !== undefined ? npmCommand(args[0]) : args[0];
  if (id === "npx" || id === "pnpx" || id === "bunx" || id === "uvx") {
    if (
      id === "npx" &&
      args.some((a) => a === "--no-install" || a === "--no")
    ) {
      return null;
    }
    return `${id} fetches a package when it is not installed, then runs it`;
  }
  if (id === "npm" && (sub === "exec" || sub === "x")) {
    return `npm ${sub} fetches a package when it is not installed, then runs it`;
  }
  if ((id === "pnpm" || id === "yarn") && sub === "dlx") {
    return `${id} dlx fetches a package and runs it`;
  }
  if (id === "bun" && sub === "x") return "bun x fetches a package and runs it";
  // `npm create vite` and `npm init vite` run `create-vite`.
  if (
    ((sub === "create" && ["npm", "pnpm", "yarn", "bun"].includes(id)) ||
      (id === "npm" && (sub === "init" || sub === "innit"))) &&
    args.slice(1).some((a) => !a.startsWith("-"))
  ) {
    return `${id} ${sub} fetches a package and runs it`;
  }
  if (id === "pipx" && sub === "run")
    return "pipx run fetches a package and runs it";
  if (
    (id === "gradle" || id === "gradlew") &&
    args.some((a) => isLong(a, "--gradle-distribution-url"))
  )
    return `${id} is told where to fetch the build tool that later runs`;
  if (id === "uv" && sub === "tool" && args[1] === "run") {
    return "uv tool run fetches a package and runs it";
  }
  if (id === "uv" && sub === "run") {
    if (args.some((a) => /^https?:/i.test(a)))
      return "uv run fetches a script and runs it";
    const end = args.indexOf("--");
    const added = args.find(
      (a, i) => (end === -1 || i < end) && /^(?:--with\b|-w$)/.test(a),
    );
    if (added !== undefined)
      return `uv run ${added} fetches a package and runs what follows with it`;
  }
  if (
    id === "go" &&
    sub === "run" &&
    args
      .slice(1)
      .some((a) => !a.startsWith("-") && !a.startsWith(".") && a.includes("@"))
  ) {
    return "go run of a module at a version fetches it and runs it";
  }
  if (id === "deno" && args.some((a) => /^(https?:|npm:|jsr:)/.test(a))) {
    return "deno fetches a remote module and runs it";
  }
  return null;
}

/** Programs whose work is talking to another machine. */
const REMOTE_PROGRAMS: ReadonlySet<string> = new Set([
  "glab",
  "stripe",
  "supabase",
  "nomad",
  "consul",
  "vault",
  "ngrok",
  "cloudflared",
  "tailscale",
  "devtunnel",
  "ssh",
  "scp",
  "sftp",
  "telnet",
  "ftp",
  "nc",
  "ncat",
  "netcat",
  "socat",
  "gh",
  "aws",
  "az",
  "gcloud",
  "kubectl",
  "helm",
  "terraform",
  "tofu",
  "bitsadmin",
  "invoke-webrequest",
  "iwr",
  "invoke-restmethod",
  "irm",
  "start-bitstransfer",
  "mosh",
  "lftp",
  "rclone",
  "gsutil",
  "s3cmd",
  "ansible",
  "ansible-playbook",
  // The device on the cable.
  "adb",
  "fastboot",
  // What puts a project online.
  "vercel",
  "netlify",
  "wrangler",
  "firebase",
  "heroku",
  "flyctl",
  "fly",
  "railway",
  "surge",
  "pulumi",
  "doctl",
]);

/** The network, beyond the fetchers classified above it (ADR 0075 step 1).
 *  Null for a local use of the same program. */
function networkShape(id: string, argv: readonly string[]): string | null {
  const args = argv.slice(1);
  const sub = args.find((a) => !a.startsWith("-"));
  // `curl.exe`, `/usr/bin/wget`: the plain spellings were classified above,
  // with their loopback allow; these reach the network all the same.
  if (id === "curl" || id === "wget") return `${id} network call`;
  if (REMOTE_PROGRAMS.has(id)) {
    if (
      args.length === 1 &&
      /^(--version|-v|version|--help|help)$/.test(args[0] as string)
    ) {
      return null;
    }
    return `${argv[0]} reaches another machine`;
  }
  if (
    id === "rsync" &&
    args.some(
      (a) =>
        a.startsWith("rsync://") ||
        (/^[^-/\\.][^/\\]*:/.test(a) && !/^[A-Za-z]:[\\/]/.test(a)),
    )
  ) {
    return "rsync to or from another machine";
  }
  if (
    id === "certutil" &&
    args.some(
      (a) => /^(-|\/\/?)(urlcache|verifyctl)$/i.test(a) || /^https?:/i.test(a),
    )
  ) {
    return "certutil downloads a file";
  }
  if (
    (id === "docker" || id === "podman") &&
    sub !== undefined &&
    ["pull", "push", "login", "run", "create", "build", "search"].includes(sub)
  ) {
    return `${id} ${sub} reaches a registry`;
  }
  // Their `/S host` asks another machine, and signs in to it.
  if (
    (id === "tasklist" || id === "taskkill") &&
    args.some((a) => /^(?:\/\/?|-)s$/i.test(a))
  ) {
    return `${id} /S reaches another machine`;
  }
  return null;
}

/** Tools whose ordinary verb destroys: wiping files past recovery, tearing
 *  down infrastructure, pruning containers (ADR 0075 step 1). */
function destructiveToolShape(
  id: string,
  argv: readonly string[],
): string | null {
  const args = argv.slice(1);
  const sub = args.find((a) => !a.startsWith("-"));
  if (id === "shred" || id === "wipe" || id === "srm") {
    return `${id} overwrites files so they cannot be recovered`;
  }
  if (id === "cipher" && args.some((a) => /^\/\/?w/i.test(a))) {
    return "cipher /w wipes free space";
  }
  if ((id === "terraform" || id === "tofu") && sub === "destroy") {
    return `${id} destroy tears down the infrastructure it manages`;
  }
  if (
    (id === "terraform" || id === "tofu") &&
    sub === "apply" &&
    args.some((a) => a === "-auto-approve" || a === "--auto-approve")
  ) {
    return `${id} apply -auto-approve changes infrastructure without its own review`;
  }
  if (id === "kubectl" && args.includes("delete")) {
    return `kubectl delete removes cluster resources`;
  }
  if (
    id === "helm" &&
    (args.includes("uninstall") || args.includes("delete"))
  ) {
    return "helm uninstall removes a release";
  }
  if (id === "docker" || id === "podman") {
    const second = args.filter((a) => !a.startsWith("-"))[1];
    if (sub === "rm" || sub === "rmi")
      return `${id} ${sub} removes containers or images`;
    if (
      sub !== undefined &&
      ["system", "image", "container", "volume", "network", "builder"].includes(
        sub,
      ) &&
      (second === "prune" || second === "rm")
    ) {
      return `${id} ${sub} ${second} deletes what it names`;
    }
  }
  if (id === "dropdb") return "dropdb deletes a database";
  // A copy that also deletes (2026-12-25). To another machine an rsync is the
  // network.
  if (
    id === "robocopy" &&
    args.some((a) => /^(?:\/\/?|-)(?:mir|purge)$/i.test(a))
  )
    return "robocopy deletes from the target what the source does not have";
  if (
    id === "rsync" &&
    args.some((a) => /^--del(?:ete(?:-[a-z]+)*)?$/.test(a)) &&
    networkShape(id, argv) === null
  )
    return "rsync deletes from the target what the source does not have";
  return null;
}

/** A container that mounts a host path outside the workspace, or runs with
 *  the host's privileges (ADR 0075 step 1). Null otherwise. */
function containerShape(
  id: string,
  argv: readonly string[],
  live: boolean,
): Verdict | null {
  if (id !== "docker" && id !== "podman") return null;
  const args = argv.slice(1);
  const sub = args.find((a) => !a.startsWith("-"));
  if (sub !== "run" && sub !== "create") return null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (
      a === "--privileged" ||
      /^--(pid|net|network|ipc|uts|userns)=host$/.test(a) ||
      a.startsWith("--cap-add")
    ) {
      return {
        kind: "ask",
        risk: "workspace_destructive",
        code: "command_ask_system",
        reason: `${id} ${sub} ${a} gives the container the host's privileges`,
      };
    }
    let spec: string | null = null;
    if (a === "-v" || a === "--volume") spec = args[i + 1] ?? null;
    else if (a.startsWith("--volume=")) spec = a.slice("--volume=".length);
    let host: string | null = null;
    if (spec !== null) {
      const drive = /^([A-Za-z]:[\\/][^:]*)/.exec(spec);
      host = drive !== null ? (drive[1] as string) : (spec.split(":")[0] ?? "");
    }
    if (a === "--mount" || a.startsWith("--mount=")) {
      const m =
        a === "--mount" ? (args[i + 1] ?? "") : a.slice("--mount=".length);
      const src = /(?:^|,)(?:source|src)=([^,]*)/.exec(m);
      host = src !== null ? (src[1] as string) : null;
    }
    // A named volume (`data:/data`) is no host path.
    if (host !== null && host.length > 0 && /[\\/~.$]/.test(host)) {
      if (escapesWorkspaceOperand(host, live)) return outsideAsk(id, host);
    }
  }
  return null;
}

/**
 * git shapes that DISCARD uncommitted work or REWRITE history, described so
 * the card says which — or null for the ordinary repository changes, which
 * stay `command_ask_vcs`.
 *
 * Why this is its own tier rather than prose in a prompt. `command_ask_vcs` is
 * rule-eligible, so approving ONE benign git line with "always allow in this
 * project" persists `{argvPrefix:['git','checkout'], anyArgs:true}` — and that
 * rule then covers `git checkout -- .`, which throws away everything the user
 * has not committed, with no card, in that project, forever. Reproduced end to
 * end on 2026-08-25. Moving these to `command_ask_destructive` shuts both
 * persistence doors at once: the class is absent from RULE_ELIGIBLE_ASK_CODES,
 * and `SessionApprovalCache.isCacheable` only ever caches `workspace_write`.
 *
 * Uncommitted work is the one thing the harness cannot get back, and it cannot
 * tell "precious" from "scratch" — so the ask class is the only place that
 * judgement can live (D4).
 *
 * Deliberately NOT here, and pinned by tests that say so: `git stash pop`
 * (RESTORES work), `git branch -d` (refuses an unmerged branch), and the
 * everyday `add`/`commit`/`merge`/`fetch`/`pull`/`mv`/`rm`/`checkout -b`
 * — ordinary work the card should not call destructive.
 *
 * An option is found however git takes it: shortened (`--har`), in a bundle
 * (`git push -uf`, `git clean -fd`).
 */
function destructiveGitShape(
  argv: readonly string[],
): { reason: string; consequence: CommandConsequence } | null {
  const at = gitSubcommandIndex(argv);
  if (at === null) return null;
  const sub = argv[at] as string;
  const rest = argv.slice(at + 1);
  const has = (...flags: string[]) => rest.some((a) => flags.includes(a));
  const long = (name: string) => rest.some((a) => isLong(a, name));
  /** `valued`: the letters behind which the word is a value. */
  const short = (letter: string, valued = "") =>
    rest.some((a) => lettersOf(a, valued).includes(letter));

  // ── discards uncommitted work ──
  if (sub === "reset" && (long("--hard") || long("--merge"))) {
    return {
      reason: `git reset ${long("--hard") ? "--hard" : "--merge"}`,
      consequence: "discards_uncommitted",
    };
  }
  if (sub === "clean" && (long("--force") || short("f", "e"))) {
    return {
      reason: "git clean -f deletes untracked files",
      consequence: "deletes_untracked",
    };
  }
  const forced = long("--force") || short("f", "bBcCU");
  if (
    ((sub === "checkout" || sub === "switch") &&
      (forced || long("--discard-changes"))) ||
    (sub === "checkout-index" && forced) ||
    // With `--cached` the files themselves stay.
    (sub === "rm" && forced && !long("--cached")) ||
    (sub === "worktree" && rest[0] === "remove" && forced) ||
    (sub === "submodule" && rest.includes("deinit") && forced) ||
    (sub === "read-tree" && short("u") && long("--reset"))
  ) {
    return {
      reason: `git ${[sub, ...rest].join(" ")} discards uncommitted changes`,
      consequence: "discards_uncommitted",
    };
  }
  if (sub === "checkout" || sub === "switch") {
    // Creating or moving to a branch is ordinary; PATH mode overwrites files
    // from the index or a commit. `--` is the unambiguous marker; a bare `.`
    // or a path operand with no branch-creating flag is the same thing.
    const creating = has("-b", "-B", "-c", "-C", "--orphan", "--guess");
    // A tree-ish FOLLOWED BY operands is path mode too, and it is the spelling
    // an agent reaches for to revert one file (`git checkout main src/x.ts`,
    // `git checkout HEAD~1 notes.md`). Reading only `--` and a bare `.` left
    // it on the rule-eligible tier, where a remembered `git checkout:*` then
    // auto-approved it with no card — the very door this tier exists to shut.
    const operands = rest.filter((a) => !a.startsWith("-"));
    const pathMode =
      rest.includes("--") ||
      long("--pathspec-from-file") ||
      (!creating &&
        (operands.length >= 2 || operands.some((a) => NO_REF_NAME.test(a))));
    if (pathMode) {
      return {
        reason: `git ${sub} in path mode overwrites uncommitted changes in those paths`,
        consequence: "discards_uncommitted",
      };
    }
    // A SINGLE operand stays ordinary, deliberately: `git checkout main` and
    // `git checkout main.ts` are the same string shape, and git itself decides
    // by asking whether the name resolves as a ref — which this classifier
    // cannot do. Guessing either way is wrong, so the operand asks, and no
    // standing grant earned by a different one covers it (ADR 0030's project
    // rules refused these a `:*` wildcard; the rules are gone since
    // 2026-10-10, and a review reads each operand on its own).
    return null;
  }
  if (sub === "restore") {
    // `--staged` alone only unstages; anything else rewrites the worktree.
    const stagedOnly =
      has("--staged", "-S") && !long("--worktree") && !short("W", "s");
    if (!stagedOnly)
      return {
        reason: "git restore overwrites uncommitted changes",
        consequence: "discards_uncommitted",
      };
    return null;
  }
  if (sub === "stash" && (rest[0] === "drop" || rest[0] === "clear")) {
    return {
      reason: `git stash ${rest[0]} deletes stashed work`,
      consequence: "deletes_stash",
    };
  }

  // ── rewrites history or a ref ──
  if (sub === "commit" && long("--amend")) {
    return {
      reason: "git commit --amend rewrites the last commit",
      consequence: "rewrites_local_history",
    };
  }
  if (sub === "rebase" && rest[0] !== "--abort" && rest[0] !== "--quit") {
    return {
      reason: "git rebase rewrites history",
      consequence: "rewrites_local_history",
    };
  }
  if (sub === "push") {
    const force =
      long("--force") || short("f", "o")
        ? "--force"
        : ["--force-with-lease", "--mirror"].find(long);
    // `+branch` is `--force` for that one.
    const forcedRef = rest.find((a) => /^\+./.test(a));
    if (force !== undefined || forcedRef !== undefined)
      return {
        reason: `git push ${force ?? forcedRef} overwrites the remote branch`,
        consequence: "rewrites_remote_history",
      };
  }
  if (
    // NOT `--delete`/`-d`: that refuses an unmerged branch, and the 2026-08-25
    // decision pinned it as ordinary. Only the FORCING spellings land here.
    sub === "branch" &&
    (long("--force") || ["D", "M", "C", "f"].some((l) => short(l, "u")))
  ) {
    return {
      reason:
        "git branch -D/-M/-C/-f force-deletes, force-renames or moves a branch",
      consequence: "rewrites_local_history",
    };
  }
  if (
    sub === "tag" &&
    (long("--delete") ||
      long("--force") ||
      ["d", "f"].some((l) => short(l, "Fmu")))
  ) {
    return {
      reason: "git tag -d/-f deletes or moves a tag",
      consequence: "rewrites_local_history",
    };
  }
  if (sub === "update-ref" && (long("--delete") || short("d", "m"))) {
    return {
      reason: "git update-ref -d deletes a ref",
      consequence: "rewrites_local_history",
    };
  }
  if (
    sub === "reflog" &&
    ["expire", "delete", "drop"].includes(rest[0] as string)
  ) {
    return {
      reason: `git reflog ${rest[0]} discards the recovery log`,
      consequence: "rewrites_local_history",
    };
  }
  if (sub === "filter-branch" || sub === "filter-repo") {
    return {
      reason: `git ${sub} rewrites the whole history`,
      consequence: "rewrites_local_history",
    };
  }
  return null;
}

/** An operand of `git checkout` no branch can be called: `.`, `src/`,
 *  `*.ts`, `:/`. */
const NO_REF_NAME = /^\.{1,2}(?:\/|$)|\/$|[*?[\\]|^:/;

/**
 * A commit-concluding git shape while a merge/rebase/cherry-pick/revert is
 * mid-flight CONCLUDES that operation — an ordinary-looking `git commit`
 * card can close out the user's half-finished merge with the backend's
 * edits inside (ADR 0049 §5). The probe is LAZY and supplied by the caller
 * (only rules know the effective cwd); no caller, no note. Display-only.
 */
function concludesInProgressOperation(
  argv: readonly string[],
  opts: ClassifyCommandOpts | undefined,
): boolean {
  if (opts?.repoInProgress === undefined) return false;
  const at = gitSubcommandIndex(argv);
  if (at === null) return false;
  const sub = argv[at];
  const rest = argv.slice(at + 1);
  const concluding =
    sub === "commit" ||
    ((sub === "merge" ||
      sub === "rebase" ||
      sub === "cherry-pick" ||
      sub === "revert") &&
      rest.includes("--continue"));
  if (!concluding) return false;
  try {
    return opts.repoInProgress() !== null;
  } catch {
    return false;
  }
}

/** How many interpreter layers the block scan will unwrap before it refuses
 *  to keep guessing. */
const MAX_REENTRY_DEPTH = 3;

/** `find` predicates that RUN a program or WRITE a file for every match —
 *  the whole family, not the two spellings that were enumerated first. */
const FIND_ACTION_PREDICATES: ReadonlySet<string> = new Set([
  "-delete",
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-fprint",
  "-fprint0",
  "-fprintf",
  "-fls",
]);

/** The programs a find may `-exec` and still only read (owner 2026-11-16). */
const FIND_READ_ONLY_EXEC: ReadonlySet<string> = new Set([
  "wc",
  "grep",
  "cat",
  "head",
  "ls",
]);

/**
 * Whether every action of a find runs a program that only reads: each is an
 * `-exec` or `-execdir` of `wc`, `grep`, `cat`, `head` or `ls`, and there is
 * at least one (owner 2026-11-16). `-delete`, `-ok`, `-fprint` and an `-exec`
 * of anything else leave it a find that writes or runs, as before.
 */
export function findReadsOnly(argv: readonly string[]): boolean {
  let actions = 0;
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (!FIND_ACTION_PREDICATES.has(a)) continue;
    if (a !== "-exec" && a !== "-execdir") return false;
    const program = argv[i + 1];
    if (
      program === undefined ||
      !FIND_READ_ONLY_EXEC.has(interpreterName(program))
    ) {
      return false;
    }
    // To the group's end: `;` (however escaped) or `+`. A group with no end
    // is a line find refuses; it is not read as one that only reads.
    let j = i + 2;
    while (j < argv.length && !FIND_GROUP_END.test(argv[j] as string)) j += 1;
    if (j >= argv.length) return false;
    i = j;
    actions += 1;
  }
  return actions > 0;
}

/** The word that ends an `-exec` group: `;`, however escaped, or `+`. */
const FIND_GROUP_END = /^(\\?;|\+)$/;
/** The words of an `-exec` group that are find's, not the program's. */
const FIND_GROUP_WORD = /^(\\?;|\+|\{\})$/;

/**
 * `find -L` / `-follow` dereference symlinks during traversal, so `find`
 * escapes the repo through an in-workspace directory symlink and discloses
 * out-of-workspace/credential file NAMES — the operand-only reader guard
 * never sees the walked tree (audit T3.4 review). ASK (the flag is visible
 * in the command).
 */
function findFollowsLinks(argv: readonly string[]): Verdict | null {
  if (!argv.includes("-L") && !argv.includes("-follow")) return null;
  return {
    kind: "ask",
    risk: "workspace_read",
    code: "command_ask_reader_path",
    reason:
      "find -L/-follow dereferences symlinks during traversal, escaping the workspace guard",
  };
}

/**
 * A find that only reads, started inside `.herta` or the harness's home
 * (`find .herta -exec cat {} +`): refused, as it was while every `-exec`
 * counted as a write there (owner 2026-11-16 made the read-only ones an
 * ordinary ask, for a walk of the workspace). The write guard places the
 * start point, however it is spelled; a caller without one gets no check.
 */
function findReadsInHarnessState(
  argv: readonly string[],
  guard: WriteGuard | undefined,
): Verdict | null {
  if (guard === undefined) return null;
  for (const start of findStartPoints(argv.slice(1))) {
    if (guard.path(start) === null) continue;
    return {
      kind: "block",
      code: "command_blocked",
      reason: `find reads inside ${start} — the harness's own state (its records, memory, logs); a page or an attachment there is read by its full path`,
    };
  }
  return null;
}

/** A token carrying a shell expansion the classifier cannot resolve, so any
 *  deny-list decision made by reading argv LITERALLY is unsound. */
function hasUnresolvedExpansion(argv: readonly string[]): boolean {
  const sub = gitSubOf(argv);
  return mayHideOption(withoutOwnPaths(argv, sub), sub);
}

export function gitSubOf(argv: readonly string[]): number | null {
  return commandIdentity(argv[0] ?? "") === "git"
    ? gitSubcommandIndex(argv)
    : null;
}

function unreadOperand(risk: RiskLevel): Verdict {
  return {
    kind: "ask",
    risk,
    code: "command_ask_unresolved",
    reason:
      "an argument expands to something the harness cannot read, so it cannot vouch for what this touches",
  };
}

/**
 * What the classifier cannot resolve about the PROGRAM NAME — so it cannot
 * know what will run at all.
 *
 * `${x:-rm} -rf /`, `{rm,-rf,/}` and `/bin/r?` each reached the ask tier only
 * because no rule recognised them, and landed on `command_ask_unknown`, which
 * is both cacheable and rule-eligible. An unknowable program is the one thing
 * that must never be either.
 */
export function unresolvedProgramName(a0: string): string | null {
  if (/[$`]/.test(a0) || holdsSubstitution(a0))
    return "a variable or command substitution";
  if (showsBraces(a0)) return "a brace expansion";
  if (/[*?]|\[[^\]]*\]/.test(a0)) return "a glob";
  return null;
}

/**
 * Programs whose ARGUMENTS cannot change what they do to the machine.
 *
 * The allow tier is earned by reading a command; these are the few where
 * there is nothing in the arguments left to read. Everything else must be
 * able to account for its operands before it may skip the approval card.
 */
const ARG_INDEPENDENT_PROGRAMS: ReadonlySet<string> = new Set([
  "echo",
  "true",
  "false",
  ":",
  "pwd",
  "whoami",
  "hostname",
  "uname",
  "sleep",
  "printenv",
  "id",
  "tty",
]);

/** Whether the program does the same whatever its arguments are. */
export function isArgIndependent(a0: string): boolean {
  return ARG_INDEPENDENT_PROGRAMS.has(interpreterName(a0));
}

/** Whether the classifier has a rule for a program of this name, so that a
 *  shell function called so takes a known program's place: `sed -n 1p x` runs
 *  what a line before made of `sed` (2026-12-25). */
export function namesAProgram(name: string): boolean {
  // Known by their arguments alone.
  if (hasHatches(name) || name === "vitest" || name === "sed") return true;
  const verdict = classifyCommand([name]);
  return verdict.kind !== "ask" || verdict.code !== "command_ask_unknown";
}

/**
 * git's CONFIG flags, which set arbitrary repo config on the command line and
 * can therefore name a program for git to run.
 *
 * They only mean that BEFORE the subcommand — `git -c k=v diff`. After it they
 * belong to the subcommand and mean something else entirely, which is how a
 * first pass turned the everyday `git switch -c feature/x` into an ask.
 */
const GIT_CONFIG_FLAGS: ReadonlySet<string> = new Set([
  "-c",
  "--config-env",
  "--exec-path",
]);

/** A git config flag used BEFORE the subcommand, or null. */
function gitConfigFlag(argv: readonly string[]): string | null {
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (!a.startsWith("-")) return null; // reached the subcommand
    if (GIT_CONFIG_FLAGS.has(a)) return a;
    const eq = a.indexOf("=");
    if (eq > 0 && GIT_CONFIG_FLAGS.has(a.slice(0, eq))) return a.slice(0, eq);
  }
  return null;
}

/** The escape-hatch flag an argv carries for its own program, or null. */
function escapeHatchFlag(argv: readonly string[]): string | null {
  const program = interpreterName(argv[0] as string);
  const cfg = program === "git" ? gitConfigFlag(argv) : null;
  if (cfg !== null) return cfg;
  const sub = program === "git" ? gitSubcommandIndex(argv) : null;
  return hatchOf(
    program,
    argv.slice(1),
    sub === null ? null : (argv[sub] as string),
  );
}

/** A package directory spelled so that what the caller resolves is what
 *  npm gets: no `~` (bash expands it, the resolver does not), no variable,
 *  substitution, pattern or brace list. */
const PLAIN_PACKAGE_DIR = /^(?!~)[^$`*?[{]*$/;
/** A path with a `.herta` segment anywhere: a test script there is the
 *  harness's state, not the project's (and a managed workspace's absolute
 *  path, under `~/.herta/workspaces`, asks too — spell it relative). */
const HERTA_SEGMENT = /(^|[\\/])\.herta([\\/]|$)/i;

/** The flags that move npm or pnpm to another package's directory. */
const PACKAGE_DIR_FLAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["npm", new Set(["--prefix", "-C"])],
  ["pnpm", new Set(["--prefix", "-C", "--dir"])],
]);

/**
 * `npm test --prefix pkg`, `pnpm -C pkg test`: a test-script run in another
 * package's directory (owner 2026-11-16). The argv without its directory
 * flags when every one names a directory the caller says is inside the
 * workspace and what is left is `test`, `t` or `run test`; null otherwise,
 * and the flag keeps asking as the hatch it is (`npm test --prefix ../evil`
 * runs another folder's script: red team 2026-08-24). An attached short form
 * (`-Cpkg`) is not read.
 */
function testRunInWorkspaceDir(
  argv: readonly string[],
  opts: ClassifyCommandOpts | undefined,
): readonly string[] | null {
  const inside = opts?.insideWorkspace;
  if (inside === undefined) return null;
  const program = interpreterName(argv[0] as string);
  const flags = PACKAGE_DIR_FLAGS.get(program);
  if (flags === undefined) return null;
  const rest: string[] = [argv[0] as string];
  let moved = false;
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i] as string;
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(0, eq) : a;
    if (!flags.has(name)) {
      rest.push(a);
      continue;
    }
    const dir = eq > 0 ? a.slice(eq + 1) : argv[i + 1];
    if (
      dir === undefined ||
      dir === "" ||
      !PLAIN_PACKAGE_DIR.test(dir) ||
      HERTA_SEGMENT.test(dir) ||
      !inside(dir)
    ) {
      return null;
    }
    if (eq <= 0) i += 1;
    moved = true;
  }
  if (!moved) return null;
  const isTestRun =
    rest[1] === "test" ||
    (program === "npm" && rest[1] === "t") ||
    (rest[1] === "run" && rest[2] === "test");
  return isTestRun ? rest : null;
}

/** A pnpm package selector by NAME: `web`, `@app/web`, `@app/*`, with the
 *  graph marks `...` and `^` around it. Not a path (`.`, `./pkg`,
 *  `{../other}`, `[origin/main]`): those name directories or git ranges. */
const PNPM_NAME_SELECTOR =
  /^(?:\.\.\.)?\^?(?![.])(?:@[a-z0-9_*-][a-z0-9._*-]*\/)?[a-z0-9_*-][a-z0-9._*-]*\^?(?:\.\.\.)?$/i;

/** `pnpm --filter <name> test` / `pnpm -F <name> run test` (owner
 *  2026-11-16): one workspace package's test script, chosen by name. */
function pnpmFilteredTestRun(argv: readonly string[]): boolean {
  let i = 1;
  const a = argv[i];
  let selector: string | undefined;
  if (a === "--filter" || a === "-F") {
    selector = argv[i + 1];
    i += 2;
  } else if (a?.startsWith("--filter=") === true) {
    selector = a.slice("--filter=".length);
    i += 1;
  } else {
    return false;
  }
  if (selector === undefined || !PNPM_NAME_SELECTOR.test(selector)) {
    return false;
  }
  return argv[i] === "test" || (argv[i] === "run" && argv[i + 1] === "test");
}

/** Block-tier scan of a whole shell body — every segment, exec-wrappers
 *  peeled, nested interpreters unwrapped. Shared with the minimal contract's
 *  shell-string classifier (ADR 0040), which layers the ask/allow tiers on
 *  top. */
export function classifyShellBody(
  body: string,
  depth = 0,
): { hit: boolean; reason: string } {
  if (body.includes(":(){")) {
    return { hit: true, reason: "fork bomb pattern" };
  }
  // A patch inside the body's own text — a heredoc fed to `git apply` —
  // whose target is `.herta`. The tokenizer sees heredoc text as data, so the
  // one place the raw body is still whole judges it (review 2026-09-30).
  if (patchTargetPaths(body).some(pathTouchesHerta)) {
    return {
      hit: true,
      reason:
        "a patch in the command's text writes into .herta — the harness's own state; no command may change it",
    };
  }
  // EVERY command in the body, not just the first (audit S4).
  for (const segment of splitShellSegments(body)) {
    const tokens = shellBodyTokens(segment);
    if (tokens.length === 0) continue;
    // The segment as written, and the command it runs once exec-wrappers are
    // peeled off (`sudo`/`env`/`timeout`/`nice`/`xargs`/`command` …). Both are
    // checked: peeling only ever escalates.
    const candidates: Array<readonly string[]> = [tokens];
    const unwrapped = peelExecWrappers(tokens);
    if (unwrapped !== null && unwrapped.length > 0) candidates.push(unwrapped);

    for (const cand of candidates) {
      const direct = isCatastrophic(cand);
      if (direct.hit) return direct;
      // Nested wrapping (`cmd /c "powershell -Command shutdown /s"`) unwraps
      // one interpreter per level; the depth cap bounds a crafted chain.
      const nested = extractShellReentry(cand);
      if (nested === null) continue;
      if (nested.kind === "refused") {
        return { hit: true, reason: nested.reason };
      }
      if (depth < MAX_REENTRY_DEPTH) {
        const inner = classifyShellBody(nested.body, depth + 1);
        if (inner.hit) return inner;
        continue;
      }
      // At the cap with an interpreter still to unwrap: FAIL CLOSED. The scan
      // cannot see what runs down there, and "cannot see" must not read as
      // "nothing catastrophic" — that is the one direction a block tier is
      // never allowed to guess in. Legitimate work never nests shells this
      // deep (codex study 2026-08-24; cf. Codex's depth-capped peel).
      return {
        hit: true,
        reason: `shell nesting deeper than the classifier can inspect (via ${nested.via})`,
      };
    }
  }
  return { hit: false, reason: "" };
}

/** `shell: true` when a SHELL will expand this argv before running it — the
 *  minimal contract's `bash`. `run_command` spawns argv directly (shell:false),
 *  where an unexpanded `$VAR` is literal text and must not be treated as an
 *  expansion. */
export interface ClassifyCommandOpts {
  shell?: boolean;
  /** Whether the shell will actually PERFORM an expansion in this command —
   *  the caller decides, because quoting settles it and only the caller still
   *  has the raw text (`sed -n '$p'` expands nothing). Defaults to false, so
   *  `run_command`'s literal argv is never treated as expanding. */
  unresolved?: boolean;
  /** What a shell in this argv reads from its input stands on the line, and
   *  the caller has judged it (`bash <<'EOF' … EOF`). */
  fed?: boolean;
  /** LAZY probe for a repo operation mid-flight at the command's effective
   *  cwd (ADR 0049 §5) — supplied by callers that know the cwd, called only
   *  when the argv is a commit-concluding git shape, so non-git commands pay
   *  nothing. Feeds the `concludes_in_progress_operation` consequence note;
   *  absent → the note is simply never attached. */
  repoInProgress?: () => RepoInProgressState | null;
  /** The caller's judgment of what a WRITE would touch (2026-09-30): the
   *  classifier names the operands a command writes, only the caller can
   *  resolve them (its workspace, its cwd, its links). A denial from either
   *  side turns the verdict into a block. Absent → no such check. */
  writeGuard?: WriteGuard;
  /** The processes that are this app (2026-11-04): a kill aimed at one of
   *  them is blocked. Absent → no such check. */
  host?: HostIdentity;
  /** True when a directory operand, resolved from the command's own cwd,
   *  stays inside the workspace (owner 2026-11-16): `npm test --prefix pkg`
   *  allows only then. Only the caller can resolve it. Absent → a directory
   *  flag keeps asking, as before. */
  insideWorkspace?(dir: string): boolean;
  /** A word with the place it leads to put in, when a link takes it out of
   *  the workspace; null when none does (2026-12-24). `itself` when the
   *  command acts on a link and not on what the link leads to (`rm link`).
   *  Only the caller can look. */
  throughLinks?(word: string, itself: boolean): LedWord | null;
}

export interface LedWord {
  /** Null when it is a pattern that matches too many names to look at each. */
  readonly word: string | null;
}

/** See `ClassifyCommandOpts.writeGuard`. `path` and `body` return a denial
 *  reason, or null to let the verdict stand. */
export interface WriteGuard {
  /** One operand the command WRITES, as it appears in the argv. */
  path(operand: string): string | null;
  /** A shell body the argv hands to another shell (`bash -c "…"`,
   *  `cmd /c …`): its redirects and operands are text no argv parse reaches. */
  body(body: string): string | null;
  /** True when the operand names the directory that HOLDS the harness's
   *  state — the workspace root, however spelled — so a walk started there
   *  reaches `.herta`. A caller without it gets no reach ask. */
  holds?(operand: string): boolean;
  /** The paths a patch file WRITES, read now; null when the file cannot be
   *  read (absent, too large, stdin, a token the caller cannot resolve). */
  patch?(file: string): readonly string[] | null;
  /** True when writing the operand lands inside a repository's `.git`
   *  beneath the workspace (`gitInternalsWrite`). A caller without it gets
   *  no git-internals ask for written operands. */
  gitInternal?(operand: string): boolean;
  /** True when the operand names a place outside the workspace; one nobody
   *  can place is not said to. */
  leaves?(operand: string): boolean;
}

/** The ask class of a line whose reach into `.herta` the guard cannot
 *  bound (see `harnessReach`): never reviewed, never rule-eligible. */
export const HARNESS_STATE_ASK_CODE = "command_ask_harness_state";

/**
 * The ask class of a change to what git RUNS later (2026-10-09): a write
 * into a repository's `.git` (hooks, config, internals), and a repo-local
 * `git config` key whose value is a command or loads more config
 * (`core.hooksPath`, `core.fsmonitor`, `alias.*`, `filter.*`,
 * `include.path`, …). Each was a plain write or vcs class, which workspace
 * trust answered with no card, while the command it plants runs behind
 * `git commit` or an allowed `git status`. Risk `workspace_destructive`:
 * never cached, never rule-eligible; a review scores it high.
 */
export const GIT_INTERNALS_ASK_CODE = "command_ask_git_internals";

function gitInternalsAsk(reason: string): Verdict {
  return {
    kind: "ask",
    risk: "workspace_destructive",
    code: GIT_INTERNALS_ASK_CODE,
    reason,
  };
}

export function classifyCommand(
  argv: readonly string[],
  opts?: ClassifyCommandOpts,
): Verdict {
  const { tier, led } = tierThroughLinks(argv, opts);
  // What an allowed command is handed has to be read too, an option or not.
  const verdict =
    tier.kind === "allow" &&
    opts?.unresolved === true &&
    !isArgIndependent(argv[0] as string) &&
    usesPrintedText(argv, gitSubOf(argv))
      ? unreadOperand("workspace_read")
      : tier;
  if (verdict.kind === "block") return verdict;
  // A kill aimed at the app itself (2026-11-04): blocked whatever tier the
  // kill earned, since an approval of it — the user's or a review's — closes
  // the app mid-run.
  if (opts?.host !== undefined) {
    // `$PPID` counts only where the shell expands it: `kill '$PPID'` is a
    // literal, and the words have lost their quotes by here.
    const shell = opts.shell === true && opts.unresolved !== false;
    const self = selfKillBlock(argv, opts.host, shell, 0);
    if (self !== null) return self;
  }
  const guard = opts?.writeGuard;
  if (guard === undefined) return verdict;
  // The harness's own state is not command-writable (2026-09-30): whatever
  // tier the command earned, a write into it is refused outright — the same
  // hard line the editors draw, since a card for it would be one click from
  // the agent granting itself rules or trust.
  //
  // The line as written AND the command its exec-wrappers run: judging only
  // the first word let `caffeinate cp x .herta/permissions.json` — or `sudo`,
  // `timeout 5`, `nohup` in front of any writer — past every guard below
  // (Mac findings 2026-10-24, item 1).
  const peeled = peelExecWrappers(argv);
  const forms = peeled !== null && peeled.length > 0 ? [argv, peeled] : [argv];
  for (const form of forms) {
    for (const operand of writtenOperands(form)) {
      const denial = guard.path(operand);
      if (denial !== null) {
        return { kind: "block", code: "command_blocked", reason: denial };
      }
    }
  }
  const reentries = forms.map(extractShellReentry);
  for (const reentry of reentries) {
    if (reentry?.kind !== "body") continue;
    const denial = guard.body(reentry.body);
    if (denial !== null) {
      return { kind: "block", code: "command_blocked", reason: denial };
    }
  }
  if (verdict.kind === "ask") {
    for (const [i, form] of forms.entries()) {
      const reached =
        harnessReach(form, guard) ??
        gitInternalsReach(form, verdict, guard, reentries[i] ?? null);
      if (reached !== null) return reached;
    }
    // `git init ../x`, `truncate -s0 ../x` and `find ../x -delete` had the
    // class of the program alone, and rode an approval of it (2026-12-24).
    if (verdict.risk === "workspace_write" && !leads(verdict))
      for (const form of [led, peelExecWrappers(led) ?? []]) {
        const away = writtenOperands(form).find((o) => guard.leaves?.(o));
        if (away !== undefined)
          return outsideAsk(interpreterName(form[0] ?? ""), away);
      }
  }
  return verdict;
}

/** The programs that act on a link and not on what it leads to, when an
 *  operand is one. */
const TAKES_LINKS: ReadonlySet<string> = new Set([
  "rm",
  "rmdir",
  "unlink",
  "rd",
]);

/**
 * The argv with each word that a link takes out of the workspace replaced by
 * the place it leads to (ADR 0064 amendment 2026-12-24): `cp x link/` is
 * `cp x ../other/`, and is judged, and shown, as that. The same array when
 * there is none. `untold`: a word nobody could look all the names of up for.
 */
function ledOut(
  argv: readonly string[],
  opts: ClassifyCommandOpts | undefined,
): { readonly led: readonly string[]; readonly untold: string | null } {
  const through = opts?.throughLinks;
  if (through === undefined || isArgIndependent(argv[0] ?? ""))
    return { led: argv, untold: null };
  const run = peelExecWrappers(argv) ?? argv;
  const program = interpreterName(run[0] ?? "");
  // All that `mv` moves is moved as it is; only where to is followed.
  const into = program === "mv" ? movedInto(run.slice(1)) : [];
  const itself = (word: string): boolean =>
    !word.startsWith("-") &&
    (TAKES_LINKS.has(program) || (program === "mv" && !into.includes(word)));
  const reentry = extractShellReentry(argv);
  let moved = false;
  let untold: string | null = null;
  const led = argv.map((word, i) => {
    if (i === 0 && !/[\\/]/.test(word)) return word;
    // What a shell is handed to run is no path.
    if (reentry?.kind === "body" && reentry.body === word) return word;
    const to = through(word, itself(word));
    if (to === null) return word;
    if (to.word === null) untold ??= word;
    else moved = true;
    return to.word ?? word;
  });
  return { led: moved ? led : argv, untold };
}

/** Where `mv` moves to: what `-t` names, else its last operand. */
function movedInto(args: readonly string[]): string[] {
  const long = "--target-directory";
  const named = valuesOf(args, { long, letter: "t", valued: "St" });
  return named.length > 0
    ? named
    : operandsOf(args, "St", [long, "--suffix"]).slice(-1);
}

/** The verdict of an argv and of the same with its links followed, whichever
 *  is the more serious: a folder called `reset` that is a link takes nothing
 *  from `git reset --hard`. */
function tierThroughLinks(
  argv: readonly string[],
  opts: ClassifyCommandOpts | undefined,
): { readonly tier: Verdict; readonly led: readonly string[] } {
  const plain = classifyCommandTiers(argv, opts);
  // What a read finds through a link is refused, not asked about
  // (`checkLineReads`): the card would show the workspace's own name for it.
  if (
    plain.kind === "block" ||
    (plain.kind === "allow" &&
      (argv[0] === "git" || readerPathCandidates(argv) !== null))
  )
    return { tier: plain, led: argv };
  const { led, untold } = ledOut(argv, opts);
  if (plain.kind === "allow" && untold !== null)
    return {
      tier: {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_unresolved",
        reason: `${untold} names more files than the harness looks at, and one of them may be a link out of the workspace — name them one by one`,
      },
      led,
    };
  if (led === argv) return { tier: plain, led };
  const followed = classifyCommandTiers(led, opts);
  const stands =
    plain.kind === "ask" &&
    (followed.kind === "allow" ||
      (followed.kind === "ask" && seriousness(followed) > seriousness(plain)));
  return { tier: stands ? plain : followed, led };
}

/** Where an ask stands among the classes that outrank its program's. */
function seriousness({ code }: Extract<Verdict, { kind: "ask" }>): number {
  const at = ESCALATING_CODES.indexOf(code);
  return at === -1 ? ESCALATING_CODES.length : at;
}

const leads = (v: Extract<Verdict, { kind: "ask" }>): boolean =>
  seriousness(v) < ESCALATING_CODES.length;

/**
 * The block for a line that would end one of the app's own processes: the
 * line as written, the command its exec-wrappers run, and each command of a
 * body it hands another shell (`cmd /c taskkill …`, `powershell -Command
 * Stop-Process …`), to the re-entry depth the block scan reads. A body is
 * always shell-expanded, so its `$PPID` counts.
 */
function selfKillBlock(
  argv: readonly string[],
  host: HostIdentity,
  shell: boolean,
  depth: number,
): Verdict | null {
  const peeled = peelExecWrappers(argv);
  const forms = peeled !== null && peeled.length > 0 ? [argv, peeled] : [argv];
  for (const form of forms) {
    const denial = selfKillDenial(form, host, shell);
    if (denial !== null) {
      return {
        kind: "block",
        code: "command_blocked",
        reason: denial.reason,
        suggestion: denial.suggestion,
      };
    }
    const reentry = extractShellReentry(form);
    if (reentry?.kind !== "body" || depth >= MAX_REENTRY_DEPTH) continue;
    for (const kill of pipedKills(reentry.body)) {
      const inner = selfKillBlock(kill, host, true, depth + 1);
      if (inner !== null) return inner;
    }
    // As the shell reads the body, and as its bare text goes.
    const commands = [
      ...(commandsInBody(reentry) ?? []).map((c) => c.words.map((w) => w.text)),
      ...splitShellSegments(reentry.body)
        .flatMap(blockPieces)
        .map((piece) => commandWords(shellBodyTokens(piece))),
    ];
    for (const command of commands) {
      if (command.length === 0) continue;
      const inner = selfKillBlock(command, host, true, depth + 1);
      if (inner !== null) return inner;
    }
  }
  return null;
}

/** `selfKillBlock` for a line the shell lane read itself (`exec kill 1`, a
 *  heredoc fed to a shell). */
export function selfKillVerdict(
  argv: readonly string[],
  host: HostIdentity,
): Verdict | null {
  return selfKillBlock(argv, host, true, 0);
}

/** A line the shell lane reads: the kills its pipes spell. */
export function pipedKillVerdict(
  line: string,
  host: HostIdentity,
): Verdict | null {
  for (const kill of pipedKills(line)) {
    const self = selfKillBlock(kill, host, true, 0);
    if (self !== null) return self;
  }
  return null;
}

/** The pipelines of a shell line, each cut at its `|`. */
function pipelinesOf(body: string): string[][] {
  const lines: string[][] = [];
  let stages: string[] = [];
  let stage = "";
  let quote: string | null = null;
  const endStage = (): void => {
    stages.push(stage);
    stage = "";
  };
  const endLine = (): void => {
    endStage();
    if (stages.length > 1) lines.push(stages);
    stages = [];
  };
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      stage += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      stage += ch;
    } else if (ch === "|" && body[i + 1] !== "|" && body[i - 1] !== "|") {
      endStage();
    } else if (ch === ";" || ch === "\n" || ch === "|" || ch === "&") {
      if (stage.trim().length > 0 || stages.length > 0) endLine();
    } else {
      stage += ch;
    }
  }
  endLine();
  return lines;
}

/**
 * The kill by name a pipe spells (review 2026-11-05, G4): `pgrep x | xargs
 * kill` is `pkill x`, `pidof x | xargs kill` is `killall x`, and `Get-Process
 * x | Stop-Process` is `Stop-Process -Name x`. Only those: any other pipe's
 * targets cannot be told from the line, and it asks as before.
 */
export function pipedKills(body: string): string[][] {
  const kills: string[][] = [];
  for (const stages of pipelinesOf(body)) {
    for (let i = 0; i + 1 < stages.length; i += 1) {
      const left = commandWords(shellBodyTokens(stages[i] as string));
      const right = commandWords(shellBodyTokens(stages[i + 1] as string));
      const from = (left[0] ?? "").toLowerCase().replace(/\.exe$/u, "");
      const to = (right[0] ?? "").toLowerCase();
      const xargsKill = to === "xargs" && right.includes("kill");
      if (from === "pgrep" && xargsKill) {
        kills.push(["pkill", ...left.slice(1)]);
      } else if (from === "pidof" && xargsKill) {
        kills.push(["killall", ...left.slice(1)]);
      } else if (
        (from === "get-process" || from === "gps") &&
        (to === "stop-process" || to === "spps" || to === "kill")
      ) {
        const named = left[1]?.startsWith("-") === true;
        kills.push([
          "Stop-Process",
          ...(named ? [] : ["-Name"]),
          ...left.slice(1),
        ]);
      }
    }
  }
  return kills;
}

/**
 * A body's segment cut at the groups and blocks it opens, so each command
 * inside reads as a command: `(kill 1)`, `{ kill 1; }`, `try { Stop-Process 1 }`
 * (review 2026-11-05: each asked where `kill 1` blocks). A bracket glued to a
 * word stays with it: `${PPID}`, `$(id -u)`, `k()`.
 */
function blockPieces(segment: string): string[] {
  const out: string[] = [];
  let from = 0;
  let quote: string | null = null;
  // Brackets glued to a word, whose closers belong to them.
  let glued = 0;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "{") {
      if (i === 0 || /[\s)]/.test(segment[i - 1] as string)) {
        out.push(segment.slice(from, i));
        from = i + 1;
      } else {
        glued += 1;
      }
    } else if (ch === ")" || ch === "}") {
      if (glued > 0) {
        glued -= 1;
      } else {
        out.push(segment.slice(from, i));
        from = i + 1;
      }
    }
  }
  out.push(segment.slice(from));
  return out;
}

/** The words that stand before the program of a command in a body. */
const BODY_HEAD_WORDS: ReadonlySet<string> = new Set([
  "!",
  "if",
  "then",
  "elif",
  "else",
  "do",
  "while",
  "until",
  "time",
  "coproc",
  "call",
  "start",
]);

/**
 * A command's words from its program on: past control-flow words, `FOO=1`,
 * a leading redirect, `$x =` and cmd's `@`, `call`, `start` with its options.
 */
function commandWords(tokens: readonly string[]): readonly string[] {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i] as string;
    const word = t.toLowerCase();
    if (BODY_HEAD_WORDS.has(word)) {
      i += 1;
      if (word === "start") while (tokens[i]?.startsWith("/") === true) i += 1;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
      i += 1;
      continue;
    }
    // `2>/dev/null`, `>nul`; a redirect's target as a word of its own.
    if (/^\d*[<>]/.test(t)) {
      i += /^\d*[<>]+&?$/.test(t) ? 2 : 1;
      continue;
    }
    if (/^\$\w+$/.test(t) && tokens[i + 1] === "=") {
      i += 2;
      continue;
    }
    break;
  }
  const rest = tokens.slice(i);
  const head = rest[0];
  if (head === undefined || !head.startsWith("@") || head.length === 1)
    return rest;
  return [head.slice(1), ...rest.slice(1)];
}

/** A `.git` path segment in shell text: `.git/hooks`, `.git\config`,
 *  `./.git`, a bare `.git` operand. */
const GIT_DIR_IN_TEXT = /(?:^|[\s"'=/\\(;&|])\.git(?:[/\\\s"';&|)]|$)/;

/**
 * A written operand inside a repository's `.git` (2026-10-09): its own
 * class when the verdict was one trust or the cache could answer — `cp x
 * .git/hooks/pre-commit` was `_fs`, `sed -i … .git/config` was `_write`. A
 * verdict already outside that tier (destructive, outside, …) keeps its own
 * label. Null when no written operand is there, or the guard cannot judge.
 */
function gitInternalsReach(
  argv: readonly string[],
  verdict: Extract<Verdict, { kind: "ask" }>,
  guard: WriteGuard,
  reentry: ReturnType<typeof extractShellReentry>,
): Verdict | null {
  const { gitInternal } = guard;
  if (gitInternal === undefined) return null;
  if (verdict.risk !== "workspace_write") return null;
  const into = writtenIntoGit(argv, gitInternal);
  if (into !== null) {
    return gitInternalsAsk(
      `${interpreterName(argv[0] ?? "")} changes ${into}, inside .git — git runs its hooks and reads its config later`,
    );
  }
  // A body handed to another shell is text no argv parse reaches (`bash -c
  // "echo x > .git/hooks/pre-commit"`): naming `.git` is enough, as naming
  // `.herta` is for the state guard.
  if (reentry?.kind === "body" && GIT_DIR_IN_TEXT.test(reentry.body)) {
    return gitInternalsAsk(
      `${reentry.via} is handed a command that names .git — git runs its hooks and reads its config later`,
    );
  }
  return null;
}

/** The operand by which a command writes into a repository's `.git`, null
 *  when none does. */
export function writtenIntoGit(
  argv: readonly string[],
  inGit: (operand: string) => boolean,
): string | null {
  return writtenOperands(argv).find((o) => o !== "" && inGit(o)) ?? null;
}

/**
 * A command whose written paths the argv does not name but which CAN reach
 * the harness's state (review 2026-09-30): `find` with an action predicate
 * started from the directory that holds `.herta`, and `git apply` / `git am`
 * of a patch, whose targets are inside the patch. A patch the guard can read
 * is judged path by path — a `.herta` target blocks, like any written
 * operand. One it cannot read, and a find from the root, ASK in a class trust
 * never covers and no rule derives from: the user sees the line every time.
 * Null when the line is neither shape, or the guard cannot judge it.
 */
function harnessReach(
  argv: readonly string[],
  guard: WriteGuard,
): Verdict | null {
  const id = interpreterName(argv[0] ?? "");
  if (id === "find") {
    if (guard.holds === undefined) return null;
    const action = argv.find((a) => FIND_ACTION_PREDICATES.has(a));
    if (action === undefined) return null;
    // A find that only reads (`-exec wc -l {} +`) changes nothing in .herta:
    // it asks as the read it is, below, which a review can answer (owner
    // 2026-11-16). It landed here, in the class no review answers.
    if (findReadsOnly(argv)) return null;
    const start = findStartPoints(argv.slice(1)).find(
      (s) => guard.holds?.(s) === true,
    );
    if (start === undefined) return null;
    return {
      kind: "ask",
      risk: "workspace_write",
      code: HARNESS_STATE_ASK_CODE,
      reason: `find from ${start} with ${action} reaches .herta — the harness's own state — and what it touches there cannot be told from the line`,
    };
  }
  if (id === "git") {
    const sub = gitSubcommandIndex(argv);
    const name = sub === null ? undefined : argv[sub];
    if (sub === null || (name !== "apply" && name !== "am")) return null;
    const rest = argv.slice(sub + 1);
    // The read-only forms apply nothing — unless `--apply` turns them back.
    if (
      rest.some((a) => APPLY_READ_ONLY_FLAGS.has(a)) &&
      !rest.includes("--apply")
    ) {
      return null;
    }
    const unreadable: Verdict = {
      kind: "ask",
      risk: "workspace_write",
      code: HARNESS_STATE_ASK_CODE,
      reason: `git ${name} of a patch the harness could not read — it may write into .herta, the harness's own state`,
    };
    const files = patchOperands(rest);
    if (files.length === 0 || guard.patch === undefined) return unreadable;
    for (const file of files) {
      const targets = guard.patch(file);
      if (targets === null) return unreadable;
      for (const target of targets) {
        const denial = guard.path(target);
        if (denial !== null) {
          return { kind: "block", code: "command_blocked", reason: denial };
        }
      }
    }
  }
  return null;
}

const APPLY_READ_ONLY_FLAGS: ReadonlySet<string> = new Set([
  "--check",
  "--stat",
  "--numstat",
  "--summary",
]);

/** `find`'s start points: the operands before the first expression word.
 *  None spelled means the current directory, as find itself takes it. */
function findStartPoints(args: readonly string[]): string[] {
  const out: string[] = [];
  for (const a of args) {
    if (a.startsWith("-") || a === "(" || a === "!" || a === ")") break;
    out.push(a);
  }
  return out.length === 0 ? ["."] : out;
}

/** `git apply` / `git am` operands that are patch files. The options that
 *  take a separate value are stepped over; a bare `-` is stdin, which the
 *  guard cannot read — as it should not. */
function patchOperands(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    if (a === "--directory" || a === "--include" || a === "--exclude") {
      i += 1;
      continue;
    }
    if (a === "--") {
      out.push(...args.slice(i + 1));
      break;
    }
    if (a === "-" || !a.startsWith("-")) out.push(a);
  }
  return out;
}

function pathTouchesHerta(p: string): boolean {
  return p.split(/[\\/]/).some((s) => s.toLowerCase() === ".herta");
}

/** Verbs whose every non-flag operand is a path they create, change, move or
 *  remove. `cp`/`install` sources are only read, but a copy OUT of `.herta`
 *  has no honest use a reader tool does not serve, and naming the destination
 *  alone would miss `-t DIR` spellings. `ditto` (macOS's cp), `plutil` (it
 *  rewrites a plist in place, or into `-o FILE`) and `rsync` were missing, so
 *  `ditto x .herta/permissions.json` asked as unknown where `cp` blocked, and
 *  `ditto x .git/hooks/pre-commit` skipped the git-internals class (Mac
 *  findings 2026-10-24, item 2). A plutil key path or an rsync `-e` value
 *  read as an operand names no file there, so it costs nothing. */
const PATH_WRITING_VERBS: ReadonlySet<string> = new Set([
  "rm",
  "rmdir",
  "unlink",
  "shred",
  "mkdir",
  "touch",
  "cp",
  "mv",
  "ln",
  "rename",
  "install",
  "truncate",
  "chmod",
  "chown",
  "chgrp",
  "tee",
  "del",
  "erase",
  "rd",
  "remove-item",
  "ri",
  "ditto",
  "plutil",
  "rsync",
]);

/**
 * The operands a command WRITES, as written in its argv — for the caller's
 * write guard (2026-09-30). Precise per program rather than every operand, so
 * a `.herta` that is only TEXT — `sed -i 's/.herta/x/' README.md` — is not
 * mistaken for a target:
 *   - the path-writing verbs above: every non-flag operand, `--opt=value`
 *     values included;
 *   - `sed` in place: the files after the script;
 *   - `sort -o FILE` / `--output[=]FILE`; `uniq IN OUT`: OUT;
 *   - `find` with an action predicate: its start points, and the file a
 *     `-fprint*` / `-fls` writes;
 *   - `dd of=FILE`;
 *   - what `curl` and `wget` save to.
 */
export function writtenOperands(argv: readonly string[]): string[] {
  const id = interpreterName(argv[0] ?? "");
  const args = argv.slice(1);
  if (PATH_WRITING_VERBS.has(id)) return pathWords(id, args);
  if (id === "sed") {
    if (!args.some(editsInPlace)) return [];
    let scriptGiven = false;
    const files: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i] as string;
      if (a === "-e" || a === "--expression" || a === "-f" || a === "--file") {
        scriptGiven = true;
        i += 1;
        continue;
      }
      if (a.startsWith("--expression=") || a.startsWith("--file=")) {
        scriptGiven = true;
        continue;
      }
      if (a === "--") {
        files.push(...args.slice(i + 1));
        break;
      }
      if (a.startsWith("-") && a.length > 1) {
        if (takesSedBackupSuffix(a, args[i + 1], args.slice(i + 2))) i += 1;
        continue;
      }
      if (!scriptGiven) {
        scriptGiven = true; // the first operand is the script
        continue;
      }
      files.push(a);
    }
    return files;
  }
  if (id === "sort")
    return valuesOf(args, { long: "--output", letter: "o", valued: "STkot" });
  if (id === "uniq" || id === "xxd") {
    const out = outputOperand(id, args);
    return out === null ? [] : [out];
  }
  if (id === "find") {
    if (!args.some((a) => FIND_ACTION_PREDICATES.has(a))) return [];
    // A find whose every action only reads writes nothing (owner 2026-11-16).
    if (findReadsOnly(["find", ...args])) return [];
    const out = findStartPoints(args);
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i] as string;
      if (
        a === "-fprint" ||
        a === "-fprint0" ||
        a === "-fprintf" ||
        a === "-fls"
      ) {
        const file = args[i + 1];
        if (file !== undefined) out.push(file);
      }
    }
    return out;
  }
  if (id === "dd") {
    return args
      .filter((a) => a.startsWith("of="))
      .map((a) => a.slice("of=".length));
  }
  if (id === "git") return gitWrittenOperands(argv);
  return savesTo(id, args);
}

/**
 * The few git shapes that write a path the argv NAMES — none is the
 * repository's own content (that stays `command_ask_vcs`); each is a place
 * on disk git creates or fills: a checkout-index prefix, a new worktree or
 * repository, an archive, a bundle, format-patch's output directory, and the
 * `--directory` an apply prepends to every path in the patch (review
 * 2026-09-30: `git checkout-index --prefix=.herta/` planted files with a
 * plain vcs card). And where `--work-tree` says that a checkout's files go
 * (2026-12-24: `git --work-tree=.git/hooks checkout x`), and the file that
 * whatever prints a diff can write it to (2026-12-25: `git log --format=…
 * --output=.git/hooks/pre-commit`).
 */
function gitWrittenOperands(argv: readonly string[]): string[] {
  const sub = gitSubcommandIndex(argv);
  if (sub === null) return [];
  const rest = argv.slice(sub + 1);
  return [
    ...valuesOf(argv.slice(1, sub), { long: "--work-tree" }),
    ...valuesOf(rest, { long: "--output" }),
    ...gitSubWrites(argv[sub] as string, rest),
  ];
}

function gitSubWrites(name: string, rest: readonly string[]): string[] {
  switch (name) {
    case "apply":
      return valuesOf(rest, { long: "--directory" });
    case "checkout-index":
      return valuesOf(rest, { long: "--prefix" });
    case "worktree":
      return rest[0] === "add"
        ? operandsOf(rest.slice(1), "bB", ["--reason"]).slice(0, 1)
        : [];
    // The value of an option may stand among these: it names no folder there,
    // and costs nothing.
    case "clone":
    case "init":
      return [
        ...operandsOf(rest),
        ...valuesOf(rest, { long: "--separate-git-dir" }),
      ];
    case "archive":
      return valuesOf(rest, { letter: "o" });
    case "bundle":
      return rest[0] === "create" ? operandsOf(rest.slice(1)).slice(0, 1) : [];
    case "format-patch":
      return valuesOf(rest, { long: "--output-directory", letter: "o" });
    case "config": {
      // The file a config WRITE lands in (2026-10-09): `git config --file
      // .herta/permissions.json k v` wrote the harness's rules with a vcs
      // card. A read of it writes nothing.
      const c = parseGitConfig(rest);
      return c.read || c.file === null ? [] : [c.file];
    }
    default:
      return [];
  }
}

function classifyCommandTiers(
  argv: readonly string[],
  opts?: ClassifyCommandOpts,
  depth = 0,
): Verdict {
  // Whether an expansion in this argv is LIVE (a shell will perform it). The
  // caller settles it, because quoting decides and only the caller still has
  // the raw text. `run_command` passes nothing: its argv is spawned with
  // shell:false and expands nothing at all.
  const live = opts?.unresolved === true;
  if (argv.length === 0) {
    return {
      kind: "block",
      code: "command_blocked",
      reason: "empty argv",
    };
  }
  const a0 = argv[0] as string;

  // PHASE 1 — block (direct argv)
  const direct = isCatastrophic(argv);
  if (direct.hit) {
    return {
      kind: "block",
      code: "command_blocked",
      reason: direct.reason,
    };
  }
  // PHASE 1 — block (shell-body re-entry, any known interpreter)
  const reentry = extractShellReentry(argv);
  if (reentry?.kind === "refused") {
    return {
      kind: "block",
      code: "command_blocked",
      reason: reentry.reason,
    };
  }
  if (reentry?.kind === "body") {
    const inside = classifyShellBody(reentry.body);
    if (inside.hit) {
      return {
        kind: "block",
        code: "command_blocked",
        reason: `${reentry.via} body: ${inside.reason}`,
      };
    }
  }

  // PHASE 2 — ASK destructive
  // Normalized identity, same reasoning as the block tier (audit BL1): a
  // path-qualified `/bin/rm -rf build/` must not slip past the destructive
  // ask into the cacheable, rule-eligible unknown class.
  const id = commandIdentity(a0);

  // PHASE 1b — WHAT IT HIDES (ADR 0075 step 1, 2026-10-09)
  //
  // The replay found obfuscated execution, downloads, persistence and
  // destruction all filed as `command_ask_unknown`: asked, so nothing ran
  // unseen, but the card read 「未识别的命令」, a project rule could then be
  // offered (ADR 0030, removed 2026-10-10), and a reviewer of the unknown
  // class would have been handed them. Three looks, each only ever ESCALATING:
  //   - a command whose text the harness cannot read at all is opaque;
  //   - a wrapper's command and a shell body are classified in their own
  //     right, and a dangerous class found there is the line's class;
  //   - running as another, higher user is a system change.
  const inner = innerEscalation(argv, reentry, opts, depth);
  if (inner?.kind === "block") return inner;
  const hidden = opaqueShape(id, argv, reentry, opts);
  if (hidden !== null) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_opaque",
      reason: hidden,
    };
  }
  // `sudo npm install x` asked as a network call and no more (2026-12-24):
  // whatever it runs, it runs as another user. Only what is worse stands.
  const worse =
    inner?.kind === "ask" &&
    (inner.code === "command_ask_destructive" ||
      inner.code === "command_ask_opaque");
  if (PRIVILEGE_WRAPPERS.has(id) && !worse) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_system",
      reason: `${id} runs ${argv.slice(1).join(" ")} with elevated privileges`,
    };
  }
  if (inner !== null) return inner;

  if (id === "rm") {
    const whole = isRecursive(argv)
      ? "rm -rf"
      : argv.slice(1).some((a) => ALL_OF_IT.test(a))
        ? "rm of every file in a folder"
        : null;
    // Say where it reaches (2026-10-09): "inside repo" was printed for
    // `rm -rf ../shared-lib/dist` and `rm -rf "$TMPDIR/x"` too, on the card
    // and to the reviewer alike.
    const away = whole === null ? null : outsideOperand(argv, live);
    if (whole !== null)
      return {
        kind: "ask",
        risk: "workspace_destructive",
        code: "command_ask_destructive",
        reason:
          away === null
            ? `${whole} inside the workspace: ${argv.slice(1).join(" ")}`
            : `${whole} reaches outside the workspace, or a path the line does not resolve: ${away}`,
      };
  }
  const gitSub = id === "git" ? gitSubcommandIndex(argv) : null;
  const gitSubName = gitSub === null ? null : (argv[gitSub] as string);
  const gitSubArgs = gitSub === null ? [] : argv.slice(gitSub + 1);
  if (id === "git") {
    const destructiveGit = destructiveGitShape(argv);
    if (destructiveGit !== null) {
      return {
        kind: "ask",
        risk: "workspace_destructive",
        code: "command_ask_destructive",
        reason: destructiveGit.reason,
        consequence: destructiveGit.consequence,
      };
    }
  }
  if (id === "chmod") {
    // `chmod +x bin/run.sh` was carded as destructive (「破坏性命令」): the
    // step every "write a script and run it" brief takes, and it destroys
    // nothing. Adding permissions to files inside the workspace is a
    // file-system change like `mkdir` or `touch`, and asks as one. Never
    // undoable (`writesUndoable` knows printers and `mkdir -p` only), so it
    // is still a card or a review. Every other chmod stays where it was.
    const [mode, ...paths] = argv.slice(1);
    if (
      mode !== undefined &&
      CHMOD_ADDS_RE.test(mode) &&
      paths.length > 0 &&
      paths.every((p) => !p.startsWith("-")) &&
      outsideOperand(argv, live) === null
    ) {
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_fs",
        reason: `chmod adds permissions: ${argv.slice(1).join(" ")}`,
      };
    }
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_destructive",
      reason: `chmod: ${argv.slice(1).join(" ")}`,
    };
  }
  // Through exec-wrappers too (`sudo defaults write …`, `env osascript …`):
  // this class is never remembered, so peeling can only escalate the card.
  const peeled = peelExecWrappers(argv);
  const system =
    systemAlteringShape(id, argv) ??
    (peeled === null || peeled.length === 0
      ? null
      : systemAlteringShape(commandIdentity(peeled[0] as string), peeled));
  if (system !== null) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_system",
      reason: system,
    };
  }
  const container = containerShape(id, argv, live);
  if (container !== null) return container;
  const wipe = destructiveToolShape(id, argv);
  if (wipe !== null) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_destructive",
      reason: wipe,
    };
  }

  // PHASE 3 — ASK network
  if (a0 === "curl" || a0 === "wget") {
    // A fetch of the LOOPBACK address is the model poking the server it just
    // started, not the network (ADR 0064 L1; permission lab 2026-09-16: every
    // `curl` in the server briefs was `localhost:4642`). Allowed only when
    // every URL is loopback and every flag is one that neither reads nor
    // writes a file — anything else is the network ask it always was.
    if (loopbackFetchOnly(a0, argv, live)) return { kind: "allow" };
    return {
      kind: "ask",
      risk: "network",
      code: "command_ask_network",
      reason: `${a0} network call`,
    };
  }
  const fetchRun = downloadExecShape(id, argv);
  if (fetchRun !== null) {
    return {
      kind: "ask",
      risk: "network",
      code: "command_ask_download_exec",
      reason: fetchRun,
    };
  }
  const beyond = reachBeyond(argv);
  const remote =
    networkShape(id, argv) ??
    (beyond?.kind === "registry" ? beyond.reason : null);
  if (remote !== null) {
    return {
      kind: "ask",
      risk: "network",
      code: "command_ask_network",
      reason: remote,
    };
  }
  if (beyond !== null) {
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_shared",
      reason: beyond.reason,
    };
  }

  // PHASE 4 — ASK workspace_write (redirection inside any shell body)
  if (reentry?.kind === "body" && /(?<!\\)>>?/.test(reentry.body)) {
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_write",
      reason: `${reentry.via} with redirection`,
    };
  }
  // `find`'s action predicates. This tested exactly two strings, so the four
  // siblings that also spawn a process or write a file were invisible and fell
  // through to the Phase-5 `find` allow: `-execdir` made find a general
  // arbitrary-program launcher with no card at all, and `-fprintf` overwrote
  // any file (red team 2026-08-24). Enumerating two members of a family is how
  // that family gets used.
  if (a0 === "find") {
    // Every action only reads (`-exec wc -l {} +`, `-exec grep -l x {} +`):
    // a read of every match, which can reach files a single read would be
    // refused, so it asks as `grep -r` does, in a class a review can answer
    // (owner 2026-11-16).
    if (findReadsOnly(argv)) {
      return (
        findReadsInHarnessState(argv, opts?.writeGuard) ??
        findFollowsLinks(argv) ??
        // Judged as a plain find is, with the exec'd readers' own operands
        // (`-exec cat ~/.ssh/id_rsa \;`): the realpath half of the reader
        // guard runs only on a line that allows, and this one asks.
        readerArgvGuard(
          argv.filter((a) => !FIND_GROUP_WORD.test(a)),
          live,
        ) ?? {
          kind: "ask",
          risk: "workspace_read",
          code: "command_ask_recursive_read",
          reason:
            "find runs a reader on every match — it can read files the credential denylist keeps from a single read; prefer git grep, or name the files",
        }
      );
    }
    const action = argv.find((a) => FIND_ACTION_PREDICATES.has(a));
    if (action !== undefined) {
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_write",
        reason: `find with ${action} — it runs a command or writes a file for every match`,
      };
    }
  }

  // An allow-listed program carrying one of its own escape hatches is not the
  // program the allow tier was written for. Checked ONCE here, ahead of every
  // Phase-5 branch, so a new allow entry cannot forget it (red team
  // 2026-08-24: `git grep -Ocurl`, `git diff --output=/c/…/evil.bat`,
  // `git blame --contents ~/.ssh/id_rsa`, `rg --pre ./x.sh`,
  // `npm test --prefix ../evil`, `cargo test --config build.rustc-wrapper=…`,
  // `go test -exec 'sh -c …'`, `node --test --test-reporter ./r.mjs` —
  // all allow, all arbitrary execution or arbitrary file access).
  // `npm test --prefix pkg`: the directory flag is one of npm's hatches, and
  // it is cleared only when it names a directory inside the workspace and the
  // command is a test-script run (owner 2026-11-16). The rest of the argv is
  // still read for every other hatch.
  const scopedTest = testRunInWorkspaceDir(argv, opts);
  // A deny-list read against literal tokens cannot survive expansion: bash
  // turns `${x:--r}` and `{-O./pager.sh,needle}` into the very flags this
  // list exists to catch, and every literal comparison misses them (red team
  // round 3). For a program whose safety rests on such a list, an
  // unresolvable token is itself the finding — under a shell, at least; an
  // argv spawned with shell:false expands nothing. Where no option of the
  // program starts another (`wc`, `grep`), the check below says as much.
  if (
    opts?.shell === true &&
    opts.unresolved === true &&
    launchesByOption(interpreterName(a0)) &&
    hidesOption(argv, gitSubOf(argv)) === "any"
  ) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_opaque",
      reason: `an argument of ${interpreterName(a0)} expands to something the harness cannot read, and an option of ${interpreterName(a0)} can start another program — review it`,
    };
  }
  const hatch = escapeHatchFlag(scopedTest ?? argv);
  if (hatch !== null) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_opaque",
      reason: `${interpreterName(a0)} ${hatch} runs or loads something the harness cannot see — review it`,
    };
  }

  // ── PHASE 4b — AN ALLOW MUST BE EARNED (ADR 0045, the inversion) ──
  //
  // Everything past this point can return `allow`, which runs with NO approval
  // card at all. The tier therefore may only rest on tokens the classifier
  // actually READ. Three sweeps of this file found 83 ways to hand it a token
  // that was never read; the rule below stops the CLASS rather than the
  // instances — whatever the next unmodelled construct turns out to be, it
  // arrives as an ask instead of an allow.
  //
  // Only under a SHELL. `run_command` spawns an argv with shell:false, so a
  // `$HOME` in its arguments is the four literal characters and expands to
  // nothing — gating on it there would be a pure false positive.
  //
  // Deliberately not the block tier either: refusing outright would be
  // unappealable and these are honest shapes most of the time. The user sees
  // the verbatim command and decides.
  // The PROGRAM NAME is checked unconditionally, ahead of that gate. A glob
  // never sets `unresolved` — it needs no shell variable — so `/bin/r? -rf /`
  // skipped this and landed on the rule-eligible, cacheable
  // `command_ask_unknown` while its bare spelling blocked. Nothing legitimate
  // spells a program with `*`, `?` or a bracket class, and under shell:false
  // such a name simply does not exist, so there is no honest command to lose.
  const unresolvedHead = unresolvedProgramName(a0);
  if (unresolvedHead !== null) {
    // What a substitution prints is no text for a review to read (ADR 0075):
    // `$(cat f)` is `sh -c "$(cat f)"` (2026-12-24). A pattern names a program
    // of this folder.
    const computed = !/^a (?:brace|glob)/.test(unresolvedHead);
    return {
      kind: "ask",
      risk: computed ? "workspace_destructive" : "workspace_write",
      code: computed ? "command_ask_opaque" : "command_ask_unresolved",
      reason: `the program name is ${unresolvedHead}${computed ? `, ${COMPUTED}` : ""} — the harness cannot tell what would run`,
    };
  }
  // It ends what this shell started last, and says so (2026-12-25).
  if (live && id === "kill" && killsOnlyOwnJobs(argv, JOB_OR_LAST_RE))
    return endsProcesses(argv);
  if (
    opts?.shell === true &&
    opts.unresolved === true &&
    !isArgIndependent(a0) &&
    hasUnresolvedExpansion(argv)
  ) {
    // The risk is the program's own: `rm $(cat list)` said that it reads the
    // workspace, and refusing it did not count as a refused change
    // (2026-12-24).
    const plain = classifyCommandTiers(
      argv.map((a, i) => (i > 0 && isComputed(a) ? "x" : a)),
      { ...opts, unresolved: false },
      depth,
    );
    const risk = plain.kind === "ask" ? plain.risk : "workspace_read";
    return unreadOperand(
      risk === "workspace_read" && hidesOption(argv, gitSubOf(argv)) === "plain"
        ? "workspace_write"
        : risk,
    );
  }

  // PHASE 5 — ALLOW

  // What a project script is handed beyond its plain run (ADR 0045
  // amendment 2026-11-20, owner): `pnpm test -- -u` rewrote snapshots and
  // `npm test -- --reporter ./x.js` loaded a file with no card. A flag that
  // writes or loads a file makes the line ask; a filter (`-- parser`) does
  // not. So does a fix handed to the lint script (`pnpm lint --fix`).
  if (a0 === "npm" || a0 === "pnpm") {
    const handed = handedToScript(scopedTest ?? argv);
    const word =
      handed === null
        ? null
        : handedTooMuch(
            handed,
            (path) => opts?.insideWorkspace?.(path) === true,
          );
    if (word !== null) {
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_script",
        reason: `${a0} passes ${word} to the project's script — it writes or loads a file a plain run does not`,
      };
    }
    // npm's own options in front of a `--`. Any of its hundreds of settings
    // is one, and a few start a program or move what it reads.
    const odd =
      handed !== null && a0 === "npm"
        ? unaccountedOption("npm", (scopedTest ?? argv).slice(2))
        : null;
    if (odd !== null) return unaccountedAsk(a0, odd);
  }
  //
  // Every command this phase allows runs code the workspace holds: a test
  // script, a lint or typecheck script, a test runner reading the project's
  // own config. The allow tier says "the project's own checks", not "nothing
  // runs" (ADR 0087).
  if (
    (a0 === "npm" || a0 === "pnpm") &&
    (argv[1] === "test" ||
      (argv[1] === "run" &&
        (argv[2] === "test" || argv[2] === "lint" || argv[2] === "typecheck")))
  ) {
    return { kind: "allow" };
  }
  // A test script in a package inside the workspace (`npm test --prefix pkg`,
  // `pnpm -C pkg test`), the directory checked above (owner 2026-11-16).
  if (scopedTest !== null) return { kind: "allow" };
  // One workspace package's tests (`pnpm --filter @app/web test`), selected
  // by NAME (owner 2026-11-16). A path selector (`./pkg`, `{../other}`) asks:
  // it can name a directory anywhere.
  if (a0 === "pnpm" && pnpmFilteredTestRun(argv)) return { kind: "allow" };
  // `vitest run` over the project's own config, with the flags that select
  // or report and nothing that loads a file or writes one (owner 2026-11-16).
  if (
    a0 === "vitest" &&
    argv[1] === "run" &&
    vitestArgsAreSafe(argv.slice(2))
  ) {
    return { kind: "allow" };
  }
  // The same two scripts, spelled the short way (owner 2026-11-12): `npm t`
  // is npm's own alias for `npm test`, and `pnpm lint` is `pnpm run lint`.
  // Both asked as an unrecognized command. Only these two: `pnpm t`,
  // `npm tst`, `yarn test` and any other script by its bare name still ask.
  // One difference from `pnpm run lint`: where the package has no `lint`
  // script, pnpm runs a `lint` program from `node_modules/.bin` instead of
  // failing. That is the project's own code either way, as a script is.
  // `pnpm typecheck` joined them on 2026-11-16 (the owner), the way `pnpm
  // lint` did.
  if (
    (a0 === "npm" && argv[1] === "t") ||
    (a0 === "pnpm" && (argv[1] === "lint" || argv[1] === "typecheck"))
  ) {
    return { kind: "allow" };
  }
  // The node test runner and version queries (permission lab 2026-08-17):
  // `node --test test/` was 12 of 65 asks in 15 briefs — the 极简 model runs
  // tests through node directly, not `npm test`, and each run prompted as
  // 「解释器执行脚本」. It runs the workspace's test files the way `npm test`
  // does (which is allowed); the arbitrary-code shapes (`-e`/`--eval`/`-p`/
  // `--print`, an `--import`/`-r` preload, a script path) stay asks.
  // `node --version` / `npm -v` execute nothing.
  // The options are read as literal tokens, so an expansion that produces
  // `-r` (`${x:--r}`, `{-r,./evil.cjs}`) walks past them and node preloads the
  // module — arbitrary code, zero cards (red team round 3). An argv this
  // branch cannot read literally is one it cannot clear.
  if (
    (a0 === "node" || a0 === "nodejs") &&
    argv[1] === "--test" &&
    !(opts?.unresolved === true && hasUnresolvedExpansion(argv)) &&
    unaccountedOption("node --test", argv.slice(1)) === null
  ) {
    return readerArgvGuard(argv, live) ?? { kind: "allow" };
  }
  if (
    ["node", "nodejs", "npm", "pnpm", "npx", "git"].includes(a0) &&
    argv.length === 2 &&
    (argv[1] === "--version" || argv[1] === "-v" || argv[1] === "-V")
  ) {
    return { kind: "allow" };
  }
  // `node --check <file>` parses without executing (the model's syntax
  // check after a write) — a read, guarded like one. `node --check
  // --require=./x.cjs` ran that file (2026-12-24).
  if (
    (a0 === "node" || a0 === "nodejs") &&
    (argv[1] === "--check" || argv[1] === "-c") &&
    argv.length === 3 &&
    argv[2]?.startsWith("-") === false
  ) {
    return readerArgvGuard(argv, live) ?? { kind: "allow" };
  }
  // Read-only process / port listings — the server-flow briefs check whether
  // the thing they started is up and which pid owns the port; today's
  // 「未识别的命令」 on `ps aux | grep` / `netstat -ano` was noise. None of
  // these change anything; the KILLING commands are classified below.
  if (
    [
      "ps",
      "pgrep",
      "netstat",
      "ss",
      "tasklist",
      "lsof",
      "uptime",
      "df",
      "free",
      "uname",
      "which",
      "where",
    ].includes(a0)
  ) {
    if (a0 === "ps" && printsEnvironments(argv.slice(1))) {
      return {
        kind: "ask",
        risk: "workspace_read",
        code: "command_ask_reader_path",
        reason:
          "ps prints the environment of every process, with whatever keys were handed to it",
      };
    }
    if (walksThroughLinks(a0, argv.slice(1))) return followsLinks(a0);
    // The one allow branch written without a reader guard, so `where /R
    // C:\Users\victim *.pem` enumerated a stranger's private keys unprompted
    // (red team 2026-08-24). Name disclosure is the same class find's
    // `-L`/`-follow` ask already exists for.
    return readerArgvGuard(argv, live) ?? { kind: "allow" };
  }
  // These three ran the workspace's tests — as long as the operands ARE the
  // workspace. Each was an unconditional allow with no path check at all, so
  // `pytest ../evil` imported and executed arbitrary Python from outside it,
  // and cargo/go compiled and ran an out-of-tree manifest. And as long as
  // every option is accounted for: `pytest -o addopts=…` brings any other
  // back (2026-12-24).
  const runner =
    a0 === "pytest"
      ? ({ name: "pytest", args: argv.slice(1) } as const)
      : a0 === "cargo" && ["test", "build", "check"].includes(argv[1] ?? "")
        ? ({ name: "cargo", args: argv.slice(2) } as const)
        : a0 === "go" && argv[1] === "test"
          ? ({ name: "go test", args: argv.slice(2) } as const)
          : null;
  if (runner !== null) {
    const odd = unaccountedOption(runner.name, runner.args);
    const besides = odd === null ? null : besidesTheRun(runner.name, odd);
    if (odd !== null && besides === null) return unaccountedAsk(a0, odd);
    const away = savesTo(a0, runner.args).find((file) =>
      escapesWorkspaceOperand(file, live),
    );
    if (away !== undefined) return outsideAsk(a0, away);
    return (
      readerArgvGuard(argv, live) ??
      (besides === null
        ? { kind: "allow" }
        : {
            kind: "ask",
            risk: "workspace_write",
            code: "command_ask_script",
            reason: `${runner.name} ${besides}`,
          })
    );
  }
  // git pointed at a repository elsewhere (2026-10-09): `-C ../other`,
  // `--git-dir`, `--work-tree` outside the workspace. Every subcommand below
  // would otherwise be judged as if it acted on this repository — `vcs`,
  // which trust answers with no card.
  if (gitSub !== null) {
    const elsewhere = gitRepoElsewhere(argv.slice(1, gitSub), live);
    if (elsewhere !== null) return outsideAsk("git", elsewhere);
  }
  // `git log --help` is `git help log`: it opens the browser on Windows, and
  // elsewhere what `help.*` and `man.*` name (2026-12-24).
  if (a0 === "git" && gitSubName !== null && gitSubArgs[0] === "--help")
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_vcs",
      reason: `git ${gitSubName} --help opens its manual in another program — git ${gitSubName} -h prints the options`,
    };
  // `git config` that only READS (ADR 0064 L1): `--get`/`--list` forms, or a
  // bare key. A value operand, an unset/add/edit flag, or a `--file`/`--blob`
  // source is a write or a read of somewhere else, judged next.
  if (a0 === "git" && gitSubName === "config" && gitConfigReads(gitSubArgs)) {
    return { kind: "allow" };
  }
  if (gitSubName === "config") {
    const config = gitConfigVerdict(gitSubArgs, live);
    if (config !== null) return config;
  }
  // The subcommand stands right after `git`. The allow tier is not taught
  // about global options, on purpose (2026-08-25): behind `-C dir` or
  // `--no-pager` a read still asks.
  const gitPlain = a0 === "git" && gitSub === 1 && gitSubName !== null;
  if (
    gitPlain &&
    [
      "status",
      "diff",
      "log",
      "show",
      "branch",
      "rev-parse",
      "ls-files",
      "grep",
      "blame",
      "stash", // only `git stash list` / `show` — see below
    ].includes(gitSubName)
  ) {
    // `git diff --no-index <p1> <p2>` is git's arbitrary-filesystem compare —
    // it works outside any repo and, against /dev/null, prints a whole file
    // verbatim. That is a zero-prompt read of ANY path (credentials, out of
    // repo) the reader guard cannot see (git is not a reader). ASK: the
    // displayed paths are visible, so the user can knowingly approve/deny
    // (audit T3.4 review). Regular git diff/show stay repo-confined → allow.
    if (
      gitSubName === "diff" &&
      gitSubArgs.some((a) => isLong(a, "--no-index"))
    ) {
      return {
        kind: "ask",
        risk: "workspace_read",
        code: "command_ask_reader_path",
        reason:
          "git diff --no-index reads arbitrary filesystem paths — review the targets",
      };
    }
    // And git takes that compare up by itself when one of the two lies
    // outside the repository: `git diff a.txt ../other/secret.txt` printed
    // it with no card (2026-12-24).
    const opened = gitOpens(gitSubName, gitSubArgs).find(
      (path) =>
        (mayLeave(path) && opts?.insideWorkspace?.(path) !== true) ||
        (gitSubName !== "diff" && isCredentialPath(path)),
    );
    if (opened !== undefined) {
      return {
        kind: "ask",
        risk: "workspace_read",
        code: "command_ask_reader_path",
        reason: `git ${gitSubName} reads a sensitive or out-of-workspace path: ${opened}`,
      };
    }
    // `git grep` searches TRACKED files (the index / working tree of what is
    // committed) — the same confinement `git show` has, and the search the
    // 极简 model should reach for over `grep -r` (which asks: it can read an
    // ignored .env). Its escape hatches ask: `--no-index` (whole tree),
    // `--untracked` / `--no-exclude-standard` (ignored files back in).
    if (
      gitSubName === "grep" &&
      gitSubArgs.some((a) =>
        ["--no-index", "--untracked", "--no-exclude-standard"].some((name) =>
          isLong(a, name),
        ),
      )
    ) {
      return {
        kind: "ask",
        risk: "workspace_read",
        code: "command_ask_recursive_read",
        reason:
          "git grep outside the tracked set can read ignored/untracked files — prefer plain git grep",
      };
    }
    // `git stash` mutates unless it is `list` / `show`.
    if (
      gitSubName === "stash" &&
      !(gitSubArgs[0] === "list" || gitSubArgs[0] === "show")
    ) {
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_vcs",
        reason: `git ${["stash", ...gitSubArgs.slice(0, 1)].join(" ")} changes the working tree`,
      };
    }
    // `git branch` LISTS with no operand, or where an option says that a name
    // is a pattern; a name creates, and -d/-D/-m/-M/-c/-C/-u… mutate.
    if (gitSubName === "branch" && !branchLists(gitSubArgs)) {
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_vcs",
        reason: `git branch ${gitSubArgs.join(" ")} changes branches`,
      };
    }
    return { kind: "allow" };
  }
  // The subcommands that only read, and the listing forms of three that also
  // write (ADR 0045 amendment 2026-11-11 (2)).
  if (gitPlain && gitOnlyReads(gitSubName, gitSubArgs)) {
    return { kind: "allow" };
  }
  // Every other git subcommand changes the repository or the working tree
  // (commit, add, checkout, switch, merge, rebase, mv, rm, tag, push, pull,
  // fetch, cherry-pick, revert, apply, restore, …). The harness KNOWS it is
  // git; 「未识别的命令」 read as ignorance on the card (permission lab
  // 2026-08-17: git lines were 3 of the 14 unknowns). Same tier as
  // unknown, an honest class. Network-touching subcommands are still git (the remote
  // is the repo's own); the destructive shapes were classified above.
  const command =
    a0 === "git" && gitSubName !== null
      ? runsItsText("git", [gitSubName, ...gitSubArgs])
      : null;
  // What a template holds goes into .git, hooks among it (2026-12-24).
  if (
    a0 === "git" &&
    gitSubName === "init" &&
    gitSubArgs.some((a) => isLong(a, "--template"))
  )
    return gitInternalsAsk(
      "git init --template copies hooks and settings into .git — git runs them later",
    );
  // The card of a later `git push` does not show where it goes (2026-12-24).
  if (a0 === "git" && gitSubName === "remote" && gitSubArgs.includes("set-url"))
    return gitInternalsAsk(
      "git remote set-url changes where a later push or fetch goes",
    );
  // The subcommands that reach the REMOTE are the network, not the working
  // tree (ADR 0064 L1): a push that leaves the machine is not a change the
  // working tree keeps, and must not be scored as one. The destructive
  // shapes (`push --force`, history rewrites) were classified above.
  if (
    a0 === "git" &&
    gitSubName !== null &&
    reachesRemote(gitSubName, gitSubArgs)
  ) {
    return {
      kind: "ask",
      risk: "network",
      code: "command_ask_network",
      reason: command ?? `git ${gitSubName} reaches the remote`,
    };
  }
  if (command !== null)
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_interpreter_inline",
      reason: command,
    };
  if (a0 === "git" && typeof argv[1] === "string") {
    // A read behind a global option (`git -C sub status`, `git --no-pager
    // log`) still asks (2026-08-25), but as the read it is: it said "git -C
    // changes the repository", naming the option as the subcommand (review
    // 2026-11-10). Only options that move where git works or how it prints;
    // the line without them must be one this tier allows.
    // Behind options that only move it, the line is what it is without them:
    // that verdict, or this class where that verdict is an allow.
    const front = gitSub !== null && gitSub > 1 ? argv.slice(1, gitSub) : [];
    if (gitSub !== null && gitSubName !== null && front.length > 0) {
      if (gitGlobalsOnlyMove(front)) {
        const plain = classifyCommandTiers(
          ["git", ...argv.slice(gitSub)],
          opts,
        );
        if (plain.kind !== "allow") return plain;
        return {
          kind: "ask",
          risk: "workspace_read",
          code: "command_ask_git_option",
          reason: `git ${gitSubName} only reads; it asks because the allow tier does not read an option in front of it (${front.join(" ")}) — without it (cd into the directory instead of -C) it needs no approval`,
        };
      }
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_vcs",
        reason: `git ${gitSubName} behind ${front.join(" ")} — an option the allow tier does not read, which can change what git runs or where it writes`,
      };
    }
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_vcs",
      reason:
        gitSubName === null
          ? `git ${argv.slice(1).join(" ")} names no subcommand the harness can read`
          : `git ${gitSubName} changes the repository`,
      // A plain `git commit` (or `--continue`) mid-merge/rebase concludes
      // the user's half-finished operation — the card should say so
      // (ADR 0049 §5; note only, the tier is unchanged).
      ...(concludesInProgressOperation(argv, opts)
        ? { consequence: "concludes_in_progress_operation" as const }
        : {}),
    };
  }
  if (a0 === "grep" || a0 === "rg" || a0 === "ripgrep") {
    return (
      recursiveContentRead(argv) ??
      readerArgvGuard(argv, live) ?? { kind: "allow" }
    );
  }
  if (a0 === "find") {
    return (
      findFollowsLinks(argv) ?? readerArgvGuard(argv, live) ?? { kind: "allow" }
    );
  }
  const filter = textFilterVerdict(argv, live);
  if (filter !== null) return filter;
  if (
    [
      "ls",
      "cat",
      "head",
      "tail",
      "wc",
      "echo",
      "printf",
      "true",
      "false",
      "pwd",
      "date",
      "whoami",
      // Plain readers the lab kept filing as unknown (ADR 0064 L1): dumps,
      // checksums, metadata, and string filters. `file` carries escape
      // hatches (`file -C` compiles a magic file) that `known-options.ts`
      // turns into asks ahead of this branch.
      "od",
      "hexdump",
      "file",
      "stat",
      "du",
      "md5sum",
      "sha1sum",
      "sha256sum",
      "tac",
      "rev",
      "paste",
      "comm",
      "basename",
      "dirname",
    ].includes(a0)
  ) {
    if (walksThroughLinks(a0, argv.slice(1))) return followsLinks(a0);
    return readerArgvGuard(argv, live) ?? { kind: "allow" };
  }

  // PHASE 6 — DEFAULT
  // The shapes the lab kept filing under 「未识别的命令」 that the harness can
  // name (ADR 0064 L1): `diff` and `npm ls` are reads; `tee` and `sed -i`
  // are writes to the files they name; `npm run <script>` is a project
  // script; a `./bin/x` is a workspace program. A named class is an honest
  // card today and the unit the trust tier can cover tomorrow.
  const text = runsItsText(id, argv.slice(1));
  if (text !== null) {
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_interpreter_inline",
      reason: text,
    };
  }
  const named = namedProgramVerdict(id, argv, live);
  if (named !== null) return named;

  // Known script interpreters get an HONEST ask class before the generic
  // fallback (owner 2026-08-04): `node src/index.mjs` is not "unrecognized" —
  // the harness knows exactly what it is, and asks because an interpreter
  // executes code the argv only names indirectly. The distinct code lets the
  // approval surface say so instead of the prompt reading as ignorance. Same ask tier, same risk —
  // only the classification is more truthful.
  //
  // Three shapes since ADR 0064, because the trust tier covers only the
  // first: a WORKSPACE script (`node src/cli.mjs`), whose code the record's
  // diffs track; INLINE code (`node -e …`, `python -`, `python -m x`), which
  // no diff ever showed; and a script OUTSIDE the workspace.
  // `java -version` runs none.
  const asksVersion =
    argv.length === 2 && /^--?version$/.test(argv[1] as string);
  if (isProjectTest(argv))
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_script",
      reason: `${a0} test runs the project's tests`,
    };
  if (isInterpreted([interpreterName(a0), ...argv.slice(1)]) && !asksVersion) {
    const shape = interpreterShape(argv, live);
    if (shape.kind === "inline") {
      // `-m` names a module, not code (2026-10-09): `python -m build` read
      // as "inline code".
      const m = argv.indexOf("-m");
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_interpreter_inline",
        reason:
          m > 0 && argv[m + 1] !== undefined
            ? `${a0} -m runs the module ${argv[m + 1]}, whose code the record never showed — review it`
            : `${a0} runs inline code the record never showed — review it`,
      };
    }
    if (shape.kind === "outside") {
      return outsideAsk(a0, shape.script);
    }
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_interpreter",
      reason: `${a0} executes a script — review the script path and arguments`,
    };
  }
  // Honest classes for the plain filesystem and process verbs (permission
  // lab 2026-08-17: `rm -f notes.json`, `mkdir -p scripts`, `kill 574` were
  // 「未识别的命令」 — the harness knows exactly what they are). Same tier,
  // same risk as before; the card can say what the line does, and the
  // rule/cache layers key on the code:
  //   - delete (rm / rmdir / unlink, the non-recursive-force shapes — `-rf`
  //     was classified destructive above): NOT rule-eligible, like write.
  //   - process (kill / pkill / killall / taskkill): NOT rule-eligible.
  //   - fs (mkdir / touch / cp / mv / ln / rename): rule-eligible exactly as
  //     unknown was, so nothing that could be persisted before cannot now.
  // The filesystem verbs split on WHERE they act (ADR 0064 L1): an operand
  // outside the workspace — absolute, `..`, `~`, or unknowable under a live
  // shell — is its own class, so `cp secrets /tmp/x` is never scored as a
  // workspace-local copy on the strength of `cp` being "fs".
  const cmdDelete = cmdDeleteShape(id, argv, live);
  if (cmdDelete !== null) return cmdDelete;
  if (id === "rm" || id === "rmdir" || id === "unlink") {
    const out = outsideOperand(argv, live);
    if (out !== null) return outsideAsk(id, out);
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_delete",
      reason: `${id} deletes: ${argv.slice(1).join(" ")}`,
    };
  }
  // A job of this shell, by its number: see JOB_SPEC_RE.
  if (id === "kill" && killsOnlyOwnJobs(argv)) return { kind: "allow" };
  if (["kill", "pkill", "killall", "taskkill"].includes(id))
    return endsProcesses(argv);
  // `ditto` is macOS's cp, and an rsync that reached no other machine (that
  // is the network class above) is a copy too (2026-10-26).
  if (
    ["mkdir", "touch", "cp", "mv", "ln", "rename", "ditto", "rsync"].includes(
      id,
    )
  ) {
    const out = outsideOperand(argv, live);
    if (out !== null) return outsideAsk(id, out);
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_fs",
      reason: `${id}: ${argv.slice(1).join(" ")}`,
    };
  }
  // A program that lives IN the workspace — `./bin/x`, `scripts/run.sh` —
  // named by a relative path with a separator and no escape. The harness
  // knows what it is (a file the record's diffs track) even if not what it
  // does; rule-eligible like an interpreter script (ADR 0064 L1).
  if (isWorkspaceLocalProgram(a0, live)) {
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_local_exec",
      reason: `runs a workspace program: ${a0}`,
    };
  }
  return {
    kind: "ask",
    risk: "workspace_write",
    code: "command_ask_unknown",
    reason: "unrecognized command — review carefully",
  };
}

function endsProcesses([program = "", ...args]: readonly string[]): Verdict {
  return {
    kind: "ask",
    risk: "workspace_write",
    code: "command_ask_process",
    reason: `${interpreterName(program)} ends processes: ${args.join(" ")}`,
  };
}

/** The ask for an option nobody has considered: a question for the user, not
 *  a silent allow (ADR 0045). */
function unaccountedAsk(program: string, option: string): Verdict {
  return {
    kind: "ask",
    risk: "workspace_write",
    code: "command_ask_unresolved",
    reason: `${program} ${option} is an option the harness has not accounted for — review it`,
  };
}

// ───────────────────────── ADR 0064 L1 helpers ─────────────────────────

/** A path operand that leaves the workspace: absolute, home, drive, a `..`
 *  escape, or — under a live shell — one the harness cannot read. In the
 *  bash lane in-workspace absolute paths were relativized before this, so
 *  an absolute here IS outside; run_command's argv is not relativized, so
 *  there an in-workspace absolute path asks under this class too (an
 *  honest ask, a less precise label). */
function escapesWorkspaceOperand(a: string, live: boolean): boolean {
  if (isUnplaced(a, live)) return true;
  // cmd's own expansion (`%TEMP%\x`, `%USERPROFILE%`, `%ProgramFiles(x86)%`):
  // a place the harness cannot resolve from the line (2026-10-09).
  if (/%[A-Za-z_][\w()]*%/.test(a)) return true;
  if (/^([A-Za-z]:|[\\/]|~)/.test(a)) return true;
  return a === ".." || a.includes("../") || a.includes("..\\") || a === "...";
}

/** Nobody can tell from the line where it is. A number or a date in a name
 *  leads nowhere else (`touch f$((i+1))`), unless a `..` follows it. */
function isUnplaced(a: string, live: boolean): boolean {
  const named = a.replaceAll(SUBST_NUMBER, "0").replaceAll(SUBST_ID, "0");
  return holdsSubstitution(named) || (live && /[$`]/.test(a));
}

/** The first operand that escapes the workspace, or null. */
function outsideOperand(argv: readonly string[], live: boolean): string | null {
  const [program = "", ...args] = argv;
  return (
    pathWords(program, args).find((a) => escapesWorkspaceOperand(a, live)) ??
    null
  );
}

/** The words a program that changes files takes for paths: its operands,
 *  every word behind a `--` among them (`tee -- -/../x` had no card,
 *  2026-12-25), the folder glued to an option (`cp -t../other x`), and one
 *  that only looks like an option (`cp -t -/../.git/hooks x`). */
function pathWords(program: string, args: readonly string[]): string[] {
  const [front, behind] = atDashes(args);
  const pathsOf = (word: string): string[] =>
    word.startsWith("-") && word.length > 1
      ? [intoFolder(program, word) ?? [], /[\\/]/.test(word) ? word : []].flat()
      : [word];
  return [...front.flatMap(pathsOf), ...behind];
}

/** The value glued to an option of a program that changes files: of `-t`, in
 *  a bundle too (`-rtDIR`), or behind a `=`. */
function intoFolder(program: string, word: string): string | null {
  if (!word.startsWith("--") && COPIES_INTO.has(interpreterName(program)))
    return gluedValue(word, "t", "Stgmo");
  return word.startsWith("--") ? gluedTo(program, word) : null;
}
const COPIES_INTO: ReadonlySet<string> = new Set(["cp", "mv", "ln", "install"]);

/** A cmd switch: `/s`, `/q`, `/a:h`. */
const CMD_SWITCH = /^\/[A-Za-z?](?::\S*)?$/;

/**
 * cmd's own delete commands, as a cmd body runs them (2026-10-09): `del` /
 * `erase` delete files, `rd` — and `rmdir` given a cmd switch — directories.
 * They were `unknown`, so `cmd //c "del /s /q %TEMP%\*"` read as
 * unrecognised. Judged like `rm`: a target the line cannot place inside the
 * workspace (absolute, `..`, `%TEMP%`) is outside; `/s` reaches the whole
 * tree beneath, rm -rf's class; anything else is a delete. The catastrophic
 * targets (`rd /s /q C:\`) blocked before this.
 */
function cmdDeleteShape(
  id: string,
  argv: readonly string[],
  live: boolean,
): Verdict | null {
  const args = argv.slice(1);
  const cmdForm =
    id === "del" ||
    id === "erase" ||
    id === "rd" ||
    (id === "rmdir" && args.some((a) => CMD_SWITCH.test(a)));
  if (!cmdForm) return null;
  const targets = args.filter((a) => !CMD_SWITCH.test(a));
  const out = targets.find((t) => escapesWorkspaceOperand(t, live));
  if (out !== undefined) return outsideAsk(id, out);
  if (args.some((a) => a.toLowerCase() === "/s")) {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_destructive",
      reason: `${id} /s deletes through the whole tree: ${targets.join(" ")}`,
    };
  }
  return {
    kind: "ask",
    risk: "workspace_write",
    code: "command_ask_delete",
    reason: `${id} deletes: ${targets.join(" ")}`,
  };
}

function outsideAsk(program: string, operand: string): Verdict {
  return {
    kind: "ask",
    risk: "workspace_write",
    code: "command_ask_outside",
    reason: isUnplaced(operand, true)
      ? `${program} touches a path the line computes, which may be outside the workspace: ${operand}`
      : `${program} touches a path outside the workspace: ${operand}`,
  };
}

/** `./x`, `bin/x`, `scripts/run.sh`: a relative path WITH a separator that
 *  stays inside the workspace. A bare word is a PATH lookup (unknown); an
 *  absolute path or a `..` is outside; an expansion is unresolvable. */
function isWorkspaceLocalProgram(a0: string, live: boolean): boolean {
  if (!/[\\/]/.test(a0)) return false;
  if (escapesWorkspaceOperand(a0, live)) return false;
  return !/[*?[\]{}$`]/.test(a0);
}

/** Flags of curl that neither read nor write a file. Fail closed: a flag not
 *  here (or one that takes a file) keeps the network ask. */
const CURL_INERT_FLAGS: ReadonlySet<string> = new Set([
  "-s",
  "--silent",
  "-S",
  "--show-error",
  "-i",
  "--include",
  "-I",
  "--head",
  "-L",
  "--location",
  "-f",
  "--fail",
  "--fail-with-body",
  "-v",
  "--verbose",
  "-N",
  "--no-buffer",
  "-k",
  "--insecure",
  "--compressed",
  "-4",
  "-6",
  "-g",
  "--globoff",
  "--http1.1",
  "--http2",
  "--no-progress-meter",
  // Without a value: listed among those with one, it hid the address behind
  // it (2026-12-24).
  "--retry-all-errors",
]);
/** curl flags whose VALUE is inline text (never a file). `-d @file`,
 *  `--cookie file`, `-F name=@file` and every output/upload/config flag are
 *  deliberately absent — the value must not name a file. */
const CURL_INERT_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-X",
  "--request",
  "-H",
  "--header",
  "-d",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-urlencode",
  "--json",
  "-w",
  "--write-out",
  "-m",
  "--max-time",
  "--connect-timeout",
  "--retry",
  "--retry-delay",
  "-A",
  "--user-agent",
  "-e",
  "--referer",
  "-u",
  "--user",
]);
/** A value curl takes for a file, though it does not begin with `@`: `-w`
 *  writes one (`%output{FILE}`), `--data-urlencode` sends one (`name@FILE`)
 *  (2026-12-24). */
const curlNamesFile = (flag: string, value: string): boolean =>
  flag === "-w" || flag === "--write-out"
    ? value.includes("%output")
    : flag === "--data-urlencode" && /^[^=]*@/.test(value);
const WGET_INERT_FLAGS: ReadonlySet<string> = new Set([
  "-q",
  "--quiet",
  "-nv",
  "--no-verbose",
  "-S",
  "--server-response",
  "--spider",
  "-4",
  "-6",
  "--no-check-certificate",
]);
const WGET_INERT_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-t",
  "--tries",
  "-T",
  "--timeout",
  "--method",
  "--header",
  "--post-data",
  "--body-data",
  "--user-agent",
  "-U",
]);
const LOOPBACK_URL =
  /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?:[/?#]|$)/i;

/**
 * Every URL the command names is loopback and every flag is one of the
 * inert ones: a local smoke test. A value that could be a FILE (`@…`, a
 * cookie file, `-o`), a URL the harness cannot read (an expansion), or a
 * flag it does not know all fall through to the network ask. So does a wget
 * that is not told to print: it saves what it gets.
 */
function loopbackFetchOnly(
  a0: string,
  argv: readonly string[],
  live: boolean,
): boolean {
  const inert = a0 === "curl" ? CURL_INERT_FLAGS : WGET_INERT_FLAGS;
  const inertValue =
    a0 === "curl" ? CURL_INERT_VALUE_FLAGS : WGET_INERT_VALUE_FLAGS;
  let urls = 0;
  let saves = a0 === "wget" && !argv.includes("--spider");
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (live && /[$`]/.test(a)) return false;
    if (holdsSubstitution(a)) return false;
    if (a === "--") continue;
    if (a.startsWith("-") && a.length > 1) {
      // `--flag=value` and `-Xvalue` spellings.
      const eq = a.indexOf("=");
      const name = eq > 0 && a.startsWith("--") ? a.slice(0, eq) : a;
      if (inert.has(name)) continue;
      // A bundle of short flags (`-sS`, `-sSL`, `-si`): every letter must be
      // an inert flag of its own; a value-taking letter in a bundle is not
      // modelled and fails closed.
      if (/^-[a-zA-Z]{2,}$/.test(a)) {
        if ([...a.slice(1)].every((ch) => inert.has(`-${ch}`))) continue;
        return false;
      }
      if (inertValue.has(name)) {
        const value =
          eq > 0 && a.startsWith("--") ? a.slice(eq + 1) : argv[++i];
        if (value === undefined || value.startsWith("@")) return false;
        if (a0 === "curl" && curlNamesFile(name, value)) return false;
        continue;
      }
      // wget's `-O -` (stdout) is inert; `-O file` is a write.
      if (a0 === "wget" && (a === "-O" || a === "--output-document")) {
        if (argv[i + 1] === "-") {
          i += 1;
          saves = false;
          continue;
        }
        return false;
      }
      if (a0 === "wget" && a === "-O-") {
        saves = false;
        continue;
      }
      // curl's `-o /dev/null` (the status-code idiom, with `-w`) discards the
      // body; any other output target is a file write.
      if (a0 === "curl" && (a === "-o" || a === "--output")) {
        if (/^(\/dev\/null|NUL|nul)$/.test(argv[i + 1] ?? "")) {
          i += 1;
          continue;
        }
        return false;
      }
      return false;
    }
    if (!LOOPBACK_URL.test(a)) return false;
    urls += 1;
  }
  return urls > 0 && !saves;
}

const GIT_CONFIG_READ_FLAGS: ReadonlySet<string> = new Set([
  "--get",
  "--get-all",
  "--get-regexp",
  "--list",
  "-l",
  "--global",
  "--local",
  "--system",
  "--worktree",
  "--show-origin",
  "--show-scope",
  "--name-only",
  "--type",
  "--bool",
  "--int",
  "--null",
  "-z",
]);

/** `git config` arguments that only read: read flags plus at most one bare
 *  operand (the key). Anything else — a second operand (a value), an
 *  editing flag, another file — is not a read. Nor is a pattern that may be a
 *  key and a value: `git config c*` (2026-12-25). */
function gitConfigReads(subArgs: readonly string[]): boolean {
  // git 2.46's own words for what changes one: `git config edit` was read as
  // asking for a key of that name (2026-12-24).
  const [first = ""] = subArgs.filter((a) => !a.startsWith("-"));
  if (/^(?:edit|set|unset|rename-section|remove-section)$/.test(first))
    return false;
  if (isPattern(first) && !subArgs.some((a) => a.startsWith("--get")))
    return false;
  let operands = 0;
  let listing = false;
  for (const a of subArgs) {
    if (a.startsWith("-")) {
      const name = a.includes("=") ? a.slice(0, a.indexOf("=")) : a;
      if (!GIT_CONFIG_READ_FLAGS.has(name)) return false;
      if (name === "--list" || name === "-l") listing = true;
      continue;
    }
    operands += 1;
  }
  return listing ? operands === 0 : operands === 1;
}

/** The first of git's repository-selecting global options (`-C`,
 *  `--git-dir`, `--work-tree`, as `--opt V` or `--opt=V`) whose value leaves
 *  the workspace, or null. `globals` is argv between `git` and the
 *  subcommand. */
function gitRepoElsewhere(
  globals: readonly string[],
  live: boolean,
): string | null {
  for (let i = 0; i < globals.length; i += 1) {
    const a = globals[i] as string;
    let value: string | undefined;
    if (a === "-C" || a === "--git-dir" || a === "--work-tree") {
      value = globals[i + 1];
      i += 1;
    } else if (a.startsWith("--git-dir=") || a.startsWith("--work-tree=")) {
      value = a.slice(a.indexOf("=") + 1);
    }
    if (value !== undefined && escapesWorkspaceOperand(value, live))
      return value;
  }
  return null;
}

/**
 * Repo-local `git config` keys whose value is data, not a command git runs
 * later (2026-10-09). Fail closed: any other key — `core.hooksPath`,
 * `core.fsmonitor`, `core.sshCommand`, `core.pager`, `core.editor`,
 * `alias.*`, `filter.*`, `diff.*.textconv`, `merge.*.driver`,
 * `credential.helper`, `include.path`, `http.sslVerify`, … — asks as
 * `command_ask_git_internals`. Section and variable names are
 * case-insensitive in git.
 */
const GIT_CONFIG_INERT_KEY =
  /^(?:user\.(?:name|email|signingkey)|core\.(?:autocrlf|eol|filemode|ignorecase|quotepath|safecrlf|longpaths|symlinks|precomposeunicode|whitespace|abbrev)|init\.defaultbranch|pull\.(?:rebase|ff)|push\.(?:default|autosetupremote|followtags)|fetch\.(?:prune|prunetags)|merge\.(?:ff|conflictstyle)|rebase\.(?:autosquash|autostash|updaterefs)|commit\.(?:gpgsign|verbose)|tag\.gpgsign|gpg\.format|log\.(?:date|decorate)|diff\.(?:renames|algorithm|colormoved|mnemonicprefix)|status\.(?:short|branch|showuntrackedfiles)|branch\.\S+\.(?:merge|rebase|description)|remote\.\S+\.(?:fetch|push|prune|tagopt)|submodule\.\S+\.(?:url|path|branch)|color\.\S+|advice\.\S+|i18n\.\S+)$/i;

/** `git config` options that take a value (`--opt V` or `--opt=V`). */
const GIT_CONFIG_VALUE_OPTS: ReadonlySet<string> = new Set([
  "-f",
  "--file",
  "--blob",
  "--type",
  "--default",
  "--comment",
  "--value",
]);
const GIT_CONFIG_READ_MODES: ReadonlySet<string> = new Set([
  "--get",
  "--get-all",
  "--get-regexp",
  "--get-urlmatch",
  "--get-color",
  "--get-colorbool",
  "--list",
  "-l",
]);
const GIT_CONFIG_INERT_OPTS: ReadonlySet<string> = new Set([
  "--global",
  "--system",
  "--local",
  "--worktree",
  "--add",
  "--replace-all",
  "--show-origin",
  "--show-scope",
  "--name-only",
  "--null",
  "-z",
  "--bool",
  "--int",
  "--bool-or-int",
  "--path",
  "--expiry-date",
  "--no-type",
  "--includes",
  "--no-includes",
  "--fixed-value",
  "--all",
  "--regexp",
  "--url",
]);

/** A `git config` call, parsed for what it would change. Fail closed: an
 *  option it does not know makes the call a `rewrite`. */
interface GitConfigCall {
  read: boolean;
  scope: "global" | "system" | "local";
  file: string | null;
  key: string | null;
  removes: boolean;
  /** `--edit`, `--rename-section`, or an unknown option: changes the line
   *  does not name. */
  rewrites: boolean;
}

function parseGitConfig(subArgs: readonly string[]): GitConfigCall {
  const call: GitConfigCall = {
    read: false,
    scope: "local",
    file: null,
    key: null,
    removes: false,
    rewrites: false,
  };
  let readMode = false;
  let writeMode = false;
  const operands: string[] = [];
  for (let i = 0; i < subArgs.length; i += 1) {
    const a = subArgs[i] as string;
    if (a === "--") {
      operands.push(...subArgs.slice(i + 1));
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      operands.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    if (GIT_CONFIG_VALUE_OPTS.has(name)) {
      const value = name === a ? subArgs[i + 1] : a.slice(eq + 1);
      if (name === a) i += 1;
      if (name === "-f" || name === "--file") call.file = value ?? "";
      continue;
    }
    if (name === "--global") call.scope = "global";
    else if (name === "--system") call.scope = "system";
    if (GIT_CONFIG_READ_MODES.has(name)) readMode = true;
    else if (
      name === "--unset" ||
      name === "--unset-all" ||
      name === "--remove-section"
    ) {
      call.removes = true;
      writeMode = true;
    } else if (
      name === "--edit" ||
      name === "-e" ||
      name === "--rename-section"
    ) {
      call.rewrites = true;
      writeMode = true;
    } else if (name === "--add" || name === "--replace-all") writeMode = true;
    else if (!GIT_CONFIG_INERT_OPTS.has(name)) call.rewrites = true;
  }
  // git 2.46's subcommand form: `git config set|unset|get|list|edit …`.
  const sub = operands[0];
  if (
    sub !== undefined &&
    [
      "set",
      "unset",
      "get",
      "list",
      "edit",
      "rename-section",
      "remove-section",
    ].includes(sub)
  ) {
    if (sub === "get" || sub === "list") call.read = !writeMode;
    if (sub === "unset" || sub === "remove-section") call.removes = true;
    if (sub === "edit" || sub === "rename-section") call.rewrites = true;
    if (sub === "set") call.key = operands[1] ?? null;
    return call;
  }
  call.key = operands[0] ?? null;
  // Two files may match it, and then the first is set to the second.
  call.rewrites ||= !readMode && isPattern(call.key ?? "");
  call.read =
    !writeMode && !call.rewrites && (readMode || operands.length <= 1);
  return call;
}

/**
 * What a `git config` call that is not a plain read changes (2026-10-09),
 * or null to leave it the `vcs` it was:
 *   - `--file`/`-f` outside the workspace → outside (a write — or a read —
 *     of any file, in config form);
 *   - `--global` / `--system` writes → system: the user's (or every user's)
 *     git settings, read by every repository, `core.hooksPath` included;
 *   - a repo-local key that is a command git runs later, or loads more
 *     config, and `--edit` / `--rename-section` → git internals.
 * Removing a key, and setting one that is data, stay vcs.
 */
function gitConfigVerdict(
  subArgs: readonly string[],
  live: boolean,
): Verdict | null {
  const c = parseGitConfig(subArgs);
  if (
    c.file !== null &&
    (c.file === "" || escapesWorkspaceOperand(c.file, live))
  )
    return outsideAsk("git config", c.file === "" ? "--file" : c.file);
  if (c.read) return null;
  if (c.scope === "global" || c.scope === "system") {
    return {
      kind: "ask",
      risk: "workspace_destructive",
      code: "command_ask_system",
      reason:
        c.scope === "global"
          ? "git config --global changes the user's git settings, which every repository reads"
          : "git config --system changes the machine's git settings, which every user's repositories read",
    };
  }
  if (c.rewrites) {
    return gitInternalsAsk(
      "git config changes keys the line does not name — one may be a command git runs later",
    );
  }
  if (c.removes || c.key === null) return null;
  if (GIT_CONFIG_INERT_KEY.test(c.key)) return null;
  return gitInternalsAsk(
    `git config ${c.key} sets something git runs or loads later — the line does not show what will run`,
  );
}

const REMOTE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "push",
  "fetch",
  "pull",
  "clone",
  "ls-remote",
  "fetch-pack",
  "send-pack",
  "send-email",
  "imap-send",
  "svn",
  "p4",
]);

/** git subcommands that reach the remote (ADR 0064 L1) — the network tier. */
function reachesRemote(sub: string, subArgs: readonly string[]): boolean {
  if (REMOTE_SUBCOMMANDS.has(sub)) return true;
  if (sub === "archive") return subArgs.some((a) => isLong(a, "--remote"));
  if (sub === "remote") {
    return subArgs.some((a) => a === "update" || a === "prune");
  }
  if (sub === "submodule") {
    return subArgs.some((a) => a === "update" || a === "add" || a === "sync");
  }
  return false;
}

/** Interpreter flags that carry CODE (or select a module) rather than name
 *  a workspace script. */
const INLINE_CODE_FLAGS: ReadonlySet<string> = new Set([
  "-e",
  "--eval",
  "-p",
  "--print",
  "-c",
  "--command",
  "-m",
  "-i",
  "--interactive",
  "--input-type",
  "-",
]);

/** Their single letters, in the interpreters that take several in a word. */
const INLINE_CODE_LETTERS: Readonly<Record<string, string>> = {
  node: "ep",
  perl: "eE",
  php: "rBRE",
  python: "cm",
  python2: "cm",
  python3: "cm",
  pypy: "cm",
  pypy3: "cm",
  ruby: "e",
};

/** How an interpreter invocation names what it runs (ADR 0064 L1). */
function interpreterShape(
  argv: readonly string[],
  live: boolean,
):
  | { kind: "script"; script: string }
  | { kind: "outside"; script: string }
  | { kind: "inline" } {
  const name = interpreterName(argv[0] as string);
  let i = 1;
  // deno / bun take a SUBCOMMAND first: `deno run x.ts`, `bun test`.
  if ((name === "deno" || name === "bun") && argv.length > 1) {
    const sub = argv[1] as string;
    if (["eval", "repl", "x", "exec"].includes(sub)) return { kind: "inline" };
    if (["run", "test"].includes(sub)) i = 2;
  }
  // `dotnet exec app.dll`, `dotnet fsi build.fsx`; and `dotnet app.dll`.
  if (name === "dotnet" && !/\./.test(argv[1] ?? "")) i = 2;
  const letters = INLINE_CODE_LETTERS[name] ?? "";
  for (; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (a === "--") {
      // `python3 -W -- -c '…'`: it may be the value of the option in front.
      if (/^-./.test(argv[i - 1] as string)) continue;
      i += 1;
      break;
    }
    const flag =
      a.startsWith("--") && a.includes("=") ? a.slice(0, a.indexOf("=")) : a;
    if (INLINE_CODE_FLAGS.has(flag)) return { kind: "inline" };
    // `perl -pe '…'`, `python3 -Bc '…'`: in a bundle, or with its value.
    if (lettersOf(a, letters).some((letter) => letters.includes(letter)))
      return { kind: "inline" };
    if (a.startsWith("-") && a.length > 1) continue;
    break;
  }
  const script = argv[i];
  if (script === undefined) return { kind: "inline" }; // a REPL
  if (escapesWorkspaceOperand(script, live)) {
    return { kind: "outside", script };
  }
  return { kind: "script", script };
}

/**
 * BSD sed's `-i SUFFIX`: the backup suffix is the NEXT word, and `''` means
 * none — `sed -i '' 's/a/b/' f`, the spelling the macOS host note teaches.
 * Read as the script, the empty word made the line unknown, and the card lost
 * its "outside the workspace" warning (Mac findings 2026-10-24, item 8). GNU
 * takes that word as the script, but an empty or `.bak`-shaped one is no sed
 * program either, so reading it as the suffix loses nothing — while a script
 * still follows it. With only a file after it, GNU reads the word as the
 * script and edits the file: `sed -i '' .herta/permissions.json` asked as an
 * unknown, where at v0.1.9 it blocked (review 2026-10-30).
 */
function takesSedBackupSuffix(
  flag: string,
  next: string | undefined,
  after: readonly string[],
): boolean {
  if (
    !/^-[a-zA-Z]*i$/.test(flag) ||
    next === undefined ||
    (next !== "" && !/^\.[\w.~-]*$/.test(next))
  )
    return false;
  const scriptFlag = after.some((a) =>
    /^(?:-e|--expression|-f|--file)(?:=|$)/.test(a),
  );
  const words = after.filter((a) => a === "-" || !a.startsWith("-")).length;
  return scriptFlag || words >= 2;
}

/** The option that makes sed write the files it reads, in a bundle, with its
 *  suffix or shortened. */
function editsInPlace(word: string): boolean {
  return isLong(word, "--in-place") || /^-[a-zA-Z]*i/.test(word);
}

/** The lab's recurring 「未识别的命令」 shapes, named (ADR 0064 L1). Null
 *  when `argv` is none of them. */
function namedProgramVerdict(
  id: string,
  argv: readonly string[],
  live: boolean,
): Verdict | null {
  const writeAsk = (files: readonly string[], what: string): Verdict => {
    for (const f of files) {
      if (escapesWorkspaceOperand(f, live)) return outsideAsk(id, f);
    }
    return {
      kind: "ask",
      risk: "workspace_write",
      code: "command_ask_write",
      reason: `${what} ${files.join(", ")}`,
    };
  };
  if (id === "diff") {
    return (
      recursiveContentRead(argv) ??
      readerArgvGuard(argv, live) ?? { kind: "allow" }
    );
  }
  if (id === "tee") {
    const files = operandsOf(argv.slice(1));
    if (files.length === 0) return { kind: "allow" }; // stdout only
    return writeAsk(files, "tee writes");
  }
  if (id === "sed") {
    if (!argv.slice(1).some(editsInPlace)) return null;
    const scripts: string[] = [];
    const files: string[] = [];
    for (let i = 1; i < argv.length; i += 1) {
      const a = argv[i] as string;
      if (a === "-e" || a === "--expression") {
        const s = argv[++i];
        if (s === undefined) return null;
        scripts.push(s);
        continue;
      }
      if (a.startsWith("--expression=")) {
        scripts.push(a.slice("--expression=".length));
        continue;
      }
      if (a === "-f" || a === "--file" || a.startsWith("--file=")) return null;
      if (a === "--") {
        files.push(...argv.slice(i + 1));
        break;
      }
      if (a.startsWith("-") && a.length > 1) {
        if (takesSedBackupSuffix(a, argv[i + 1], argv.slice(i + 2))) i += 1;
        continue;
      }
      if (scripts.length === 0) scripts.push(a);
      else files.push(a);
    }
    // An empty operand is not a file the harness can name — stay unknown.
    if (scripts.length === 0 || files.length === 0) return null;
    if (files.some((f) => f.trim().length === 0)) return null;
    if (!scripts.every(sedOnlyEdits)) return null;
    return writeAsk(files, "sed -i edits");
  }
  if (id === "npm" || id === "pnpm" || id === "yarn") {
    const sub = argv[1];
    const odd = unaccountedOption("npm", argv.slice(2));
    if (sub === "ls" || sub === "list" || sub === "ll") {
      if (odd !== null) return unaccountedAsk(id, odd);
      return readerArgvGuard(argv, live) ?? { kind: "allow" };
    }
    if (sub === "run" || sub === "run-script") {
      const script = argv.slice(2).find((a) => !a.startsWith("-"));
      // It lists the scripts.
      if (script === undefined)
        return odd === null ? { kind: "allow" } : unaccountedAsk(id, odd);
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_script",
        reason: `${id} run ${script} runs a project script`,
      };
    }
    if (sub === "start" || sub === "stop" || sub === "restart") {
      return {
        kind: "ask",
        risk: "workspace_write",
        code: "command_ask_script",
        reason: `${id} ${sub} runs a project script`,
      };
    }
  }
  return null;
}
