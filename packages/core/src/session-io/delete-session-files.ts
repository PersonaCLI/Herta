import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  dispatchJournalPath,
  readDispatchJournal,
} from "../backend/dispatch-journal.js";
import { undoStoreDir } from "../backend/undo-store.js";
import { isPathInside } from "../path-containment.js";
import {
  removeSessionEvidence,
  sessionWebPages,
  sessionWorkspaces,
  webPagesNamedElsewhere,
} from "./evidence-retention.js";
import {
  managedWorkspaceDir,
  removeManagedWorkspace,
  type TrashItem,
} from "./managed-workspace.js";

/**
 * Where a session's recap/compaction sidecar lives. Defined in core so
 * `deleteSessionFiles` below and `@herta/herta`'s recap-cache agree on one
 * path — herta depends on core, so the reverse import would close a cycle.
 */
export function recapCachePath(
  workspaceRoot: string,
  sessionId: string,
): string {
  return join(workspaceRoot, ".herta", "compaction", `${sessionId}.json`);
}

/**
 * Remove every per-session file for `sessionId` from `transcriptDir`:
 * the transcript `<id>.jsonl`, the title sidecar `<id>.title.json`, the
 * run journal `journal/<id>.jsonl` (ADR 0071), and the undo store
 * `undo/<id>/` (ADR 0074).
 *
 * If `workspacesBaseDir` is given, also take away the managed backend
 * workspace directory at `<workspacesBaseDir>/<sessionId>`, if it exists
 * (`managed-workspace.ts`: its `.herta` for good, the rest to the recycle
 * bin where the host has one). It goes last: everything else of the session
 * is gone when it is the one thing that cannot move.  The target
 * path is validated to be strictly inside the base (rejects empty, `..`, or
 * any traversal) so a malformed id can never escape the base.  An external
 * "set" workspace lives outside the base and is therefore never touched here.
 *
 * Idempotent — a missing file or directory is not an error (`rm` with
 * `force: true` swallows ENOENT). Other I/O errors propagate. The file list
 * is kept in one place so a future per-session sidecar is a one-line addition.
 *
 * The session's command logs go with it, what was attached to it, and its
 * last run's saved tool results, from every workspace the session's file
 * names (owner 2026-11-12 and 2026-12-29, `evidence-retention.ts`). They used
 * to stay for good. The results of its earlier runs are not named anywhere
 * once the journal has moved on; the thirty-day sweep takes those.
 *
 * Async since 2026-09-03: the managed workspace is where 板砖 clones and
 * installs, so it can hold a `node_modules` of tens of thousands of files —
 * the recursive delete ran synchronously on the Electron main thread and the
 * sidebar click looked hung for seconds. The ordering the sync call protected
 * (close → settle the turn → delete) lives in the caller's lifecycle
 * serializer, which awaits this.
 */
export async function deleteSessionFiles(
  transcriptDir: string,
  sessionId: string,
  workspacesBaseDir?: string,
  /** Workspace root, for the recap sidecar under `.herta/compaction` (audit
   *  BL8) — it lives outside `transcriptDir`, so deleting a session used to
   *  leave it behind forever. Optional: callers without a root keep the old
   *  behaviour rather than guessing a path. */
  workspaceRoot?: string,
  /** Where the host has a recycle bin: what 板砖 made in the managed
   *  workspace goes there, and stays put where the bin refuses it (ADR
   *  0091). Without it the folder is removed for good. */
  trashItem?: TrashItem,
  /** Told of each folder of attached copies that could not be removed,
   *  because another program holds one. The session is gone all the same,
   *  and nothing else leads to the folder any more. */
  onAttachmentsKept?: (dir: string) => void,
): Promise<void> {
  // Same containment rule as the workspace-dir guard below (audit 2026-07-13
  // T1.2): the transcript/title joins were the one unguarded id→path sink, so
  // a traversal id could remove an arbitrary `.jsonl` anywhere on disk.
  const dir = resolve(transcriptDir);
  const files = [
    resolve(dir, `${sessionId}.jsonl`),
    resolve(dir, `${sessionId}.title.json`),
    // The run journal (ADR 0071), in the `journal/` folder beside them.
    resolve(dispatchJournalPath(dir, sessionId)),
  ];
  // Read before they go: where the session worked, and its last run.
  const contained = files.every((f) => isPathInside(dir, f, { strict: true }));
  const worked = contained ? await sessionWorkspaces(files[0] as string) : [];
  // The web pages it fetched (owner 2026-11-16): one file per URL, so a page
  // another session's record also names stays (`webPagesNamedElsewhere`).
  const fetched = contained ? await sessionWebPages(files[0] as string) : [];
  const shared =
    fetched.length > 0
      ? await webPagesNamedElsewhere(dir, files[0] as string, fetched)
      : new Set<string>();
  const lastRun = contained
    ? ((await readDispatchJournal(files[2] as string)) ?? []).find(
        (e) => e.kind === "start",
      )
    : undefined;
  for (const f of files) {
    if (!isPathInside(dir, f, { strict: true })) continue;
    await rm(f, { force: true });
  }
  if (contained) {
    await removeSessionEvidence({
      sessionId,
      workspaceRoots: [
        ...(workspaceRoot !== undefined ? [workspaceRoot] : []),
        ...worked,
        ...(lastRun?.kind === "start" && lastRun.workspaceRoot !== undefined
          ? [lastRun.workspaceRoot]
          : []),
      ],
      runIds: lastRun?.kind === "start" ? [lastRun.taskId] : [],
      webPages: fetched.filter((page) => !shared.has(page)),
      ...(onAttachmentsKept !== undefined ? { onAttachmentsKept } : {}),
    });
  }
  // The undo store (ADR 0074 §2): a folder of kept edits per session, in
  // the `undo/` folder beside them. Contained like the files above.
  const undoBase = resolve(dir, "undo");
  const undoDir = resolve(undoStoreDir(dir, sessionId));
  if (isPathInside(undoBase, undoDir, { strict: true })) {
    await rm(undoDir, { recursive: true, force: true });
  }

  if (workspaceRoot !== undefined) {
    // Same containment rule as above — the sidecar path is id-derived too.
    const compactionDir = resolve(workspaceRoot, ".herta", "compaction");
    const sidecar = resolve(recapCachePath(workspaceRoot, sessionId));
    if (isPathInside(compactionDir, sidecar, { strict: true })) {
      await rm(sidecar, { force: true });
    }
  }

  if (workspacesBaseDir === undefined) return;
  const target = managedWorkspaceDir(workspacesBaseDir, sessionId);
  if (target === null) return;
  await removeManagedWorkspace(target, trashItem);
}
