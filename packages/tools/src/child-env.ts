import { posix, win32 } from "node:path";

/**
 * The environment 板砖's own children run with (platform review 2026-09-23):
 * `process.env`, minus what the AppImage launcher put there for the APP.
 *
 * The Linux AppImage's AppRun prepends `$APPDIR` entries to `PATH`,
 * `LD_LIBRARY_PATH`, `XDG_DATA_DIRS` and `GSETTINGS_SCHEMA_DIR` before
 * starting Herta, and every shell, test run and git call 板砖 makes inherited
 * them — so a user's own `npm start` of an Electron or GTK app loaded HERTA's
 * bundled libraries (`$APPDIR/usr/lib`), and `$APPDIR` shadowed the user's
 * own binaries. The main process keeps its environment untouched (Chromium's
 * later helper processes may need those libraries); only the processes 板砖
 * starts get the cleaned copy. `APPIMAGE` / `APPDIR` / `OWD` / `ARGV0` go too:
 * they describe Herta's launch, and an electron-updater app started by 板砖
 * would otherwise take itself for Herta's AppImage.
 *
 * Outside an AppImage — Windows, macOS, a distro package — this is
 * `process.env` itself, byte for byte, unless it holds the harness's own key,
 * or what `startProgramsFromPathOnly` put there.
 *
 * The harness's own key never goes to a child (review 2026-11-10). Started
 * with `DEEPSEEK_API_KEY` in its environment — the CLI's usual way, and a
 * desktop launched from such a shell — Herta ran every shell, test run, git
 * call and dev server of 板砖's with the key it bills on. A test script in a
 * cloned repository could read it from its own environment under `npm test`,
 * which asks nothing. The desktop's stored key was never in the environment
 * and is not affected. What it costs: a project of the user's that reads
 * `DEEPSEEK_API_KEY` itself no longer finds it under 板砖, and needs it from
 * its own `.env`.
 */

/** The names the harness reads its keys under: providers'
 *  `resolveDeepSeekKeyOrNull`; knowledge's `DEEPSEEK_KEY_ENV`, which the lab
 *  scripts use too; and the other providers' (ADR 0088, the CLI's `KEY_ENV`),
 *  since 2026-12-25. */
const OWN_KEYS = new Set([
  "DEEPSEEK_API_KEY",
  "HERTA_DEEPSEEK_API_KEY",
  "HERTA_ANTHROPIC_API_KEY",
  "HERTA_OPENAI_API_KEY",
  "HERTA_GEMINI_API_KEY",
]);

export const PATH_ONLY = "NoDefaultCurrentDirectoryInExePath";
const SET_BY_HERTA = "herta";

/**
 * Windows looks for a program named without a folder in the working folder
 * first, and the harness runs `git` in the folder the user opened: a `git.exe`
 * lying in a cloned project was started as soon as the project was opened
 * (review 2026-12-24). With this variable set, to anything, Windows looks on
 * PATH alone. What counts is the environment of the process that STARTS the
 * program, not the one the program is given.
 *
 * Each host calls this before it starts anything, and `spawnGit` calls it too.
 * It holds for every program the app starts by name (`taskkill`, `cmd`, a dev
 * server's). 板砖's own commands do not get the variable, unless the user set
 * it: `cmd.exe` would no longer find a project's own `run.cmd`.
 */
export function startProgramsFromPathOnly(): void {
  if (process.platform === "win32") process.env[PATH_ONLY] ||= SET_BY_HERTA;
}

/** Windows reads a variable's name whatever its case. The value tells the
 *  harness's setting from the user's, in a restarted app too, which has it
 *  from the one before. */
const isOwn = ([name, value]: [string, string | undefined]): boolean =>
  OWN_KEYS.has(name.toUpperCase()) ||
  (name.toUpperCase() === PATH_ONLY.toUpperCase() && value === SET_BY_HERTA);

/** The folders on a PATH that are named whole. An empty entry, `.` or
 *  `./node_modules/.bin` means a folder inside the working one, and a program
 *  the harness starts by itself must not come from there. */
export function wholePathEntries(
  path: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform !== "win32")
    return (path ?? "").split(":").filter((dir) => posix.isAbsolute(dir));
  // An entry may stand in quotes, with a `;` between them.
  return ((path ?? "").match(/(?:"[^"]*"|[^;])+/g) ?? []).filter((dir) =>
    win32.isAbsolute(dir.replace(/^"/, "")),
  );
}

/** A program of Windows itself by its whole path, so that one of its name
 *  earlier on PATH is not started. `path` is below `System32`. */
export function windowsProgram(path: string): string {
  return win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", path);
}

const APPIMAGE_LISTS = [
  "PATH",
  "LD_LIBRARY_PATH",
  "XDG_DATA_DIRS",
  "GSETTINGS_SCHEMA_DIR",
] as const;
const APPIMAGE_BOOKKEEPING = ["APPIMAGE", "APPDIR", "OWD", "ARGV0"] as const;

export function childProcessEnv(
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const appdir = base.APPDIR;
  if (base.APPIMAGE === undefined || appdir === undefined || appdir === "") {
    return Object.entries(base).some(isOwn) ? withoutOwn(base) : base;
  }
  const root = appdir.replace(/\/+$/, "");
  const ours = (entry: string): boolean =>
    entry === root || entry === `${root}/` || entry.startsWith(`${root}/`);
  const out: NodeJS.ProcessEnv = { ...base };
  for (const key of APPIMAGE_LISTS) {
    const value = out[key];
    if (value === undefined) continue;
    const kept = value
      .split(":")
      .filter((e) => e.length > 0 && !ours(e))
      .join(":");
    if (kept.length > 0) out[key] = kept;
    else delete out[key];
  }
  for (const key of APPIMAGE_BOOKKEEPING) delete out[key];
  return withoutOwn(out);
}

/** A copy without what is the harness's own. */
function withoutOwn(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter((entry) => !isOwn(entry)),
  );
}
