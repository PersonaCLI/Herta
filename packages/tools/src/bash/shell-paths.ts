import { execFile, spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { isAbsolute, join, posix, resolve } from "node:path";

/**
 * How the shell spells paths vs how Node does (ADR 0040).
 *
 * On POSIX the two agree. Under Git for Windows' MSYS bash the shell shows
 * `/e/repo/src`, `/c/Users/…`, and maps `%TEMP%` to `/tmp` — and the model
 * copies exactly what `pwd`/`ls` printed into `str_replace_editor.path`,
 * so the editor must understand every spelling the shell produced. The
 * probe asks the shell itself (`cygpath`) once per bash binary and caches.
 */
export interface ShellPaths {
  /** Native (Node) absolute path for a shell-spelled or native path; null
   *  when the text is not an absolute path in either spelling. */
  toNative(p: string): string | null;
  /** How the shell would spell a native absolute path. */
  toShell(nativeAbs: string): string;
  /** True when a shell-side `/tmp` exists as a distinct native directory. */
  readonly tmpNative: string | null;
  /** The shell's patterns never match `.` and `..` (bash 5.2 and later).
   *  Absent: they may, and `cat .?/x` reads a file of the folder above. */
  readonly skipsDots?: boolean;
}

const IDENTITY: ShellPaths = {
  toNative: (p) => (isAbsolute(p) ? resolve(p) : null),
  toShell: (p) => p,
  tmpNative: null,
};

const cache = new Map<string, ShellPaths>();
const priming = new Map<string, Promise<void>>();

const PROBE_ARGS = [
  "--noprofile",
  "--norc",
  "-c",
  'cygpath -w /tmp; echo "$BASH_VERSION"',
];
const PROBE_TIMEOUT_MS = 10_000;

/** What the probe printed: where `/tmp` is, and the shell's version. */
export function pathsFromProbe(stdout: string): ShellPaths {
  const tmp = /^[A-Za-z]:\\.*$/m.exec(stdout)?.[0].trim();
  const [, major = "0", minor = "0"] = /^(\d+)\.(\d+)/m.exec(stdout) ?? [];
  const skipsDots = Number(major) > 5 || (major === "5" && Number(minor) >= 2);
  return makeMsysPaths(tmp === undefined ? null : resolve(tmp), skipsDots);
}

/** Probe once per bash binary; identity mapping on POSIX or when the probe
 *  fails (then only native absolute paths are understood — still correct,
 *  just less forgiving).
 *
 *  Synchronous, because its callers are (tool construction, the permission
 *  rules, a record header). An async caller that can afford to should
 *  `primeShellPaths` first: this probe then finds its answer cached and
 *  spawns nothing. */
export function shellPathsFor(bashPath: string | null): ShellPaths {
  if (process.platform !== "win32" || bashPath === null) return IDENTITY;
  const cached = cache.get(bashPath);
  if (cached !== undefined) return cached;
  let printed = "";
  try {
    const r = spawnSync(bashPath, PROBE_ARGS, {
      encoding: "utf8",
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    printed = r.stdout ?? "";
  } catch {
    // Nothing is known of it.
  }
  const paths = pathsFromProbe(printed);
  cache.set(bashPath, paths);
  return paths;
}

/**
 * The same probe without blocking the thread: fills the cache
 * `shellPathsFor` reads. The synchronous probe ran inside the (synchronous)
 * backend bootstrap — on the desktop app's main thread, a whole bash start
 * at the first session create or open (perf audit 2026-09-20). Never
 * rejects; concurrent calls share one probe; a no-op on POSIX, without a
 * bash, or once the answer is known.
 */
export function primeShellPaths(bashPath: string | null): Promise<void> {
  if (process.platform !== "win32" || bashPath === null)
    return Promise.resolve();
  if (cache.has(bashPath)) return Promise.resolve();
  const inFlight = priming.get(bashPath);
  if (inFlight !== undefined) return inFlight;
  const p = new Promise<void>((settled) => {
    const done = (printed: string): void => {
      // A synchronous probe may have answered meanwhile — first one wins,
      // so nobody ever holds a mapping that later changes under them.
      if (!cache.has(bashPath)) cache.set(bashPath, pathsFromProbe(printed));
      priming.delete(bashPath);
      settled();
    };
    try {
      execFile(
        bashPath,
        PROBE_ARGS,
        { encoding: "utf8", timeout: PROBE_TIMEOUT_MS, windowsHide: true },
        (_err, stdout) => done(stdout),
      );
    } catch {
      done("");
    }
  });
  priming.set(bashPath, p);
  return p;
}

/** The spellings of a path on a drive: its letter, and what follows. Each
 *  opens the file that `C:/x` does (measured 2026-12-25), and one the guards
 *  could not place was a card about a path outside, or about the network, for
 *  a write into `.herta`. */
const DRIVES: readonly RegExp[] = [
  /^([A-Za-z]):([\\/].*)$/s,
  /^\/(?:(?:proc\/)?cygdrive\/)?([A-Za-z])((?:[\\/].*)?)$/s,
  // `\\?\C:\x`: Windows' own names for its devices.
  /^[\\/]{2}[?.][\\/]+([A-Za-z]):((?:[\\/].*)?)$/s,
];
/** `\\localhost\C$\x`: the share Windows makes of every drive. */
const SHARED_DRIVE =
  /^[\\/]{2}(?:[?.][\\/]+UNC[\\/]+)?([^\\/]+)[\\/]+([A-Za-z])\$((?:[\\/].*)?)$/is;

const isThisMachine = (host: string): boolean =>
  /^(?:localhost|127(?:\.\d+){3})$/i.test(host) ||
  host.toLowerCase() === hostname().toLowerCase();

const onDrive = (letter = "", rest = ""): string =>
  resolve(`${letter.toUpperCase()}:${rest === "" ? "\\" : rest}`);

/** `//HOST/C$/x` as the place it is when HOST is this machine, by whatever
 *  name or address: nobody can tell from the line. Only for the checks that
 *  keep commands out of `.herta` and `.git`; to the others such a path is
 *  another machine's (2026-12-25). */
export function onSharedDrive(text: string): string | null {
  const [, , letter, below] = SHARED_DRIVE.exec(text) ?? [];
  return process.platform === "win32" && letter !== undefined
    ? onDrive(letter, below)
    : null;
}

/** Exposed for tests: an MSYS mapping with a known /tmp. */
export function makeMsysPaths(
  tmpNative: string | null,
  skipsDots = true,
): ShellPaths {
  return {
    tmpNative,
    skipsDots,
    toNative(p: string): string | null {
      const typed = String(p).trim();
      // `/c/../c/x` and `///c/x` are `/c/x`; two slashes name a machine.
      const s = /^\/(?:[^/]|\/{2})/.test(typed)
        ? posix.normalize(typed)
        : typed;
      for (const spelling of DRIVES) {
        const m = spelling.exec(s);
        if (m !== null) return onDrive(m[1], m[2]);
      }
      const [, host = "", letter, below] = SHARED_DRIVE.exec(s) ?? [];
      if (letter !== undefined && isThisMachine(host))
        return onDrive(letter, below);
      const tmp = /^\/tmp(\/.*)?$/s.exec(s);
      if (tmp !== null && tmpNative !== null) {
        return resolve(
          join(tmpNative, ...(tmp[1] ?? "").split("/").filter(Boolean)),
        );
      }
      // A bare `/x` root form is ambiguous on Windows (`/usr/bin`, `/etc`
      // are MSYS-internal); not a workspace path either way.
      return null;
    },
    toShell(nativeAbs: string): string {
      const win = resolve(nativeAbs).replace(/\\/g, "/");
      if (tmpNative !== null) {
        const tmp = resolve(tmpNative).replace(/\\/g, "/");
        if (
          win.toLowerCase() === tmp.toLowerCase() ||
          win.toLowerCase().startsWith(`${tmp.toLowerCase()}/`)
        ) {
          return `/tmp${win.slice(tmp.length)}`;
        }
      }
      return win.replace(
        /^([A-Za-z]):/,
        (_, d: string) => `/${d.toLowerCase()}`,
      );
    },
  };
}
