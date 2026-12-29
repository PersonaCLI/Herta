/**
 * What a session's delete does with its managed workspace, the folder under
 * `~/.herta/workspaces/<session id>` where 板砖 works when the Trailblazer
 * picked no folder (ADR 0091).
 *
 * The folder holds two things that are not alike. Its `.herta` is what the
 * harness kept of the conversation (logs, attachment copies, fetched pages):
 * deleting the conversation deletes that. Everything else is what 板砖 made,
 * the user's own work, and it used to go the same way, past the Recycle Bin,
 * on a button that named only the session (review 2026-12-24).
 */
import { lstat, readdir, rm, rmdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isPathInside } from "../path-containment.js";

/** How long the workspace delete keeps retrying a busy directory. The
 *  holders are short-lived: the repository probe's `git` (fire-and-forget
 *  at close, ADR 0058) and the backend's shell exit within a few hundred
 *  milliseconds; the deadline only bounds a pathological case. */
const DEADLINE_MS = 5_000;
const PAUSE_MS = 250;

/** Moves a file or a folder to the system's recycle bin; rejects, with
 *  everything still in place, when it cannot. The desktop hands in
 *  Electron's `shell.trashItem`. */
export type TrashItem = (path: string) => Promise<void>;

/** What a later try may not meet again. */
const TRANSIENT: ReadonlySet<string> = new Set([
  "EBUSY",
  "ENOTEMPTY",
  "EPERM",
  "EMFILE",
  "ENFILE",
]);

interface RetryOpts {
  readonly deadlineMs?: number;
  readonly pauseMs?: number;
}

/** `<base>/<sessionId>`, or null for an id that would lead out of the base
 *  (empty, `..`, any traversal). A folder the user picked is never under the
 *  base, so a real project can never be reached from here. */
export function managedWorkspaceDir(
  workspacesBaseDir: string,
  sessionId: string,
): string | null {
  const base = resolve(workspacesBaseDir);
  const target = resolve(base, sessionId);
  return isPathInside(base, target, { strict: true }) ? target : null;
}

/**
 * Remove a directory tree, retrying while a child process still holds it.
 *
 * Windows: a process's cwd holds its directory. `close()` does not await the
 * repository probe's `git` or the backend's shell, so the managed workspace
 * can still be some child's cwd for a moment after the session closes. The
 * whole remove is retried until the deadline, counted from the first refusal
 * (a large tree takes its time before one); the last error propagates so a
 * delete that truly cannot happen is still reported, never swallowed.
 *
 * Node's own `maxRetries` stays out of it. On a busy directory it never
 * engages (2026-09-16), and on a held file it tries again in every folder
 * above the file, each time all over: a delete with an attached copy open in
 * Word went on for minutes before it said so (2026-12-29).
 *
 * `opts` exists for the unit test: the remove and the deadline are
 * injectable so a busy directory can be simulated without holding one.
 */
export async function rmTreeWithRetry(
  target: string,
  opts: RetryOpts & { readonly rmImpl?: typeof rm } = {},
): Promise<void> {
  const rmImpl = opts.rmImpl ?? rm;
  const pauseMs = opts.pauseMs ?? PAUSE_MS;
  let deadline: number | null = null;
  for (;;) {
    try {
      await rmImpl(target, { recursive: true, force: true });
      return;
    } catch (err) {
      const { code } = err as { code?: string };
      deadline ??= Date.now() + (opts.deadlineMs ?? DEADLINE_MS);
      if (!TRANSIENT.has(code ?? "") || Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}

const isMissing = (err: unknown): boolean =>
  (err as { code?: string }).code === "ENOENT";

/**
 * Take a session's managed workspace away: its `.herta` for good, the rest
 * to the recycle bin. Nothing of the rest is ever deleted for good: where
 * the bin does not take the folder (it is switched off, a document in the
 * folder is open, the drive has none), the folder stays as it is and the
 * error says so. A folder that holds nothing else is simply removed.
 *
 * Without `trashItem` (a host with no recycle bin to offer) the whole folder
 * is removed, as before ADR 0091.
 */
export async function removeManagedWorkspace(
  dir: string,
  trashItem?: TrashItem,
  opts: RetryOpts = {},
): Promise<void> {
  if (trashItem === undefined) {
    await rmTreeWithRetry(dir, opts);
    return;
  }
  let link: boolean;
  try {
    link = (await lstat(dir)).isSymbolicLink();
  } catch (err) {
    if (isMissing(err)) return;
    throw err;
  }
  if (link) {
    // Only the link is the session's; what it leads to is somebody's folder.
    await rm(dir, { force: true });
    return;
  }
  const deadlineMs = opts.deadlineMs ?? DEADLINE_MS;
  const pauseMs = opts.pauseMs ?? PAUSE_MS;
  const deadline = Date.now() + deadlineMs;
  await rmTreeWithRetry(join(dir, ".herta"), { deadlineMs, pauseMs });
  for (;;) {
    try {
      // `rmdir`, which refuses a folder with anything in it: a file that
      // appears after the look is not deleted.
      if ((await readdir(dir)).length === 0) await rmdir(dir);
      else await trashItem(dir);
      // The move is believed when the folder is gone.
      await lstat(dir);
      throw new Error(`still there after the move: ${dir}`);
    } catch (err) {
      if (isMissing(err)) return;
      // Any refusal is tried again: the bin's own say no more than
      // "aborted", also for a folder some program is only just leaving.
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}

export interface WorkspaceFileCount {
  readonly files: number;
  /** The count stopped at its limit: there are more. */
  readonly more: boolean;
}

/** Folders no one counts as files of theirs: what an install or git fills.
 *  They go to the recycle bin with the rest. */
const NOT_COUNTED: ReadonlySet<string> = new Set(["node_modules", ".git"]);
const COUNT_FILES_MAX = 1_000;
const COUNT_DIRS_MAX = 2_000;

/**
 * How many files the folder holds that the Trailblazer would miss, for the
 * line beside 确认删除. Its own `.herta` is left out, and so is what an
 * install or git filled. Links count as themselves and are not followed.
 * Bounded in files and in folders; a missing or unreadable folder counts
 * nothing.
 */
export async function countWorkspaceFiles(
  dir: string,
  limits: { readonly files?: number; readonly dirs?: number } = {},
): Promise<WorkspaceFileCount> {
  const maxFiles = limits.files ?? COUNT_FILES_MAX;
  const maxDirs = limits.dirs ?? COUNT_DIRS_MAX;
  const root = await lstat(dir).catch(() => null);
  if (root === null || !root.isDirectory()) return { files: 0, more: false };
  let files = 0;
  let dirs = 0;
  const pending = [dir];
  for (;;) {
    const at = pending.pop();
    if (at === undefined) return { files, more: false };
    dirs += 1;
    if (dirs > maxDirs) return { files, more: true };
    const entries = await readdir(at, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (at === dir && e.name.toLowerCase() === ".herta") continue;
      if (e.isDirectory()) {
        if (!NOT_COUNTED.has(e.name)) pending.push(join(at, e.name));
        continue;
      }
      if (files === maxFiles) return { files, more: true };
      files += 1;
    }
  }
}
