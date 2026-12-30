import { posix, win32 } from "node:path";
import { isPathInsideWith } from "@herta/core";

/**
 * What a backup holds and under which names (ADR 0097). The writer and the
 * restore both read these rules, so a file one of them leaves out the other
 * never puts back, whoever made the archive.
 *
 * ```
 * herta-backup.json            what this is, when and where it was made
 * settings.json                the settings, without keys and permissions
 * sessions/<id>.jsonl          a session's record
 * sessions/<id>.title.json     its title
 * sessions/<id>.recap.json     Herta's recap of it
 * attachments/<id>/…           what was attached, for a session that worked
 *                              in the app's own folder
 * workspaces/<id>/…            the workspace the app made for it
 * memory/…                     facts all sessions once shared (ADR 0060)
 * dreams/<zh|en>/pages/…       her 废案 and her page on the Trailblazer
 * dreams/<zh|en>/ledger/…      which sessions were dreamed, the archive
 * ```
 */

export const BACKUP_VERSION = 1;
export const MANIFEST_NAME = "herta-backup.json";
export const SETTINGS_NAME = "settings.json";

export interface BackupManifest {
  readonly kind: "herta-backup";
  readonly version: number;
  readonly createdAt: string;
  readonly appVersion: string;
  /** The machine it was made on: its sessions name folders by the paths
   *  they had there. */
  readonly platform: string;
  readonly root: string;
  readonly home: string;
}

/** The manifest in `raw`; null when it is not one of ours. */
export function parseManifest(raw: string): BackupManifest | null {
  let m: Partial<BackupManifest> | null;
  try {
    m = JSON.parse(raw) as Partial<BackupManifest> | null;
  } catch {
    return null;
  }
  return m !== null &&
    typeof m === "object" &&
    m.kind === "herta-backup" &&
    typeof m.version === "number" &&
    typeof m.createdAt === "string" &&
    !Number.isNaN(Date.parse(m.createdAt)) &&
    typeof m.platform === "string" &&
    typeof m.root === "string" &&
    typeof m.home === "string"
    ? ({ appVersion: "", ...m } as BackupManifest)
    : null;
}

export type Lang = "zh" | "en";

/** Where an entry belongs. */
export type Place =
  | { readonly kind: "record" | "title" | "recap"; readonly id: string }
  | {
      readonly kind: "attachment" | "workspace";
      readonly id: string;
      readonly path: readonly string[];
    }
  | { readonly kind: "memory"; readonly path: readonly string[] }
  | {
      readonly kind: "page" | "ledger";
      readonly lang: Lang;
      readonly path: readonly string[];
    };

const SESSION_ID = /^[a-z0-9_-]{1,64}$/;

/** A session's id as the app makes them. No path can be hidden in one, and
 *  no other case: to Windows and a Mac, two ids that differ in it alone are
 *  one session's files. */
export function isSessionId(id: string): boolean {
  return SESSION_ID.test(id);
}

/** Folders an install fills and can fill again. */
const REINSTALLED: ReadonlySet<string> = new Set([
  "node_modules",
  "__pycache__",
]);

/** What of a workspace's own `.herta` goes along: the attached files and the
 *  saved facts. Its logs, tool results and fetched pages are kept thirty
 *  days at most (ADR 0025), and an old `permissions.json` in one is a
 *  permission choice, which no backup carries. */
const KEPT_STATE: ReadonlySet<string> = new Set(["attachments", "memory"]);

/** Whether a path inside a workspace goes into a backup, and back out. */
export function keptInWorkspace(
  path: readonly string[],
  folder: boolean,
): boolean {
  for (const [i, part] of path.entries()) {
    const name = part.toLowerCase();
    if (REINSTALLED.has(name)) return false;
    if (name !== ".herta") continue;
    const next = path[i + 1];
    if (next === undefined) return folder;
    if (!KEPT_STATE.has(next.toLowerCase())) return false;
  }
  return true;
}

/** Whether a file of the dream ledger's folder goes along: not the lock of a
 *  pass that was running. */
export function keptInLedger(path: readonly string[]): boolean {
  return path[path.length - 1] !== "pass.lock";
}

const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** Whether a file system of `platform` can hold a file or folder of this
 *  name, and it stays one step below its folder. */
export function nameFits(name: string, platform: string): boolean {
  if (name === "" || name === "." || name === "..") return false;
  if (name.includes("/") || name.includes("\0")) return false;
  if (platform !== "win32") return true;
  return (
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what a Windows name cannot carry
    !/[\\:*?"<>|\u0000-\u001f]/.test(name) &&
    !/[. ]$/.test(name) &&
    !DEVICE.test(name)
  );
}

/** The place of an entry named `name`; null for one that has none: a name
 *  this app never writes, or one that leads out of its folder. */
export function placeOf(name: string, platform: string): Place | null {
  const folder = name.endsWith("/");
  const parts = (folder ? name.slice(0, -1) : name).split("/");
  if (!parts.every((p) => nameFits(p, platform))) return null;
  const [top, second, ...path] = parts as [string, string?, ...string[]];
  if (second === undefined) return null;
  if (top === "sessions") {
    if (folder || path.length > 0) return null;
    const m = /^([^.]+)\.(jsonl|title\.json|recap\.json)$/.exec(second);
    const id = m?.[1];
    if (id === undefined || !isSessionId(id)) return null;
    const kind =
      m?.[2] === "jsonl"
        ? "record"
        : m?.[2] === "title.json"
          ? "title"
          : "recap";
    return { kind, id };
  }
  if (top === "attachments" || top === "workspaces") {
    if (!isSessionId(second) || path.length === 0) return null;
    if (top === "attachments") return { kind: "attachment", id: second, path };
    return keptInWorkspace(path, folder)
      ? { kind: "workspace", id: second, path }
      : null;
  }
  if (top === "memory") return { kind: "memory", path: [second, ...path] };
  if (top === "dreams") {
    const [part, ...rest] = path;
    if ((second !== "zh" && second !== "en") || rest.length === 0) return null;
    if (part === "pages") return { kind: "page", lang: second, path: rest };
    if (part === "ledger" && keptInLedger(rest)) {
      return { kind: "ledger", lang: second, path: rest };
    }
  }
  return null;
}

/** A folder there and the folder here that stands in for it. */
export interface Moved {
  readonly from: string;
  readonly to: string;
}

/** `path` as it is on this machine: under the first of `moves` it lies in,
 *  or unchanged. The two may write their paths differently. */
export function movedPath(
  path: string,
  moves: readonly Moved[],
  from: string,
  to: string,
): string {
  const there = from === "win32" ? win32 : posix;
  const here = to === "win32" ? win32 : posix;
  if (!there.isAbsolute(path)) return path;
  for (const m of moves) {
    if (m.from === "" || !isPathInsideWith(there, m.from, path)) continue;
    const below = there.relative(there.resolve(m.from), there.resolve(path));
    return below === "" ? m.to : here.join(m.to, ...below.split(there.sep));
  }
  return path;
}
