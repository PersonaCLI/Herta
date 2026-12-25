import { mkdir, stat } from "node:fs/promises";

/**
 * Makes a folder in a workspace that is there (ADR 0094). `recursive` alone
 * makes the workspace too: a project folder that was moved away during a run
 * came back empty at its old path, and the next run would have worked in it.
 * Rejects with ENOENT then, and makes nothing.
 */
export async function makeDirInWorkspace(
  workspaceRoot: string,
  dir: string,
): Promise<void> {
  await stat(workspaceRoot);
  await mkdir(dir, { recursive: true });
}

/** What a step says when the folder it works in is gone (`workspace_missing`). */
export function workspaceGoneMessage(workspaceRoot: string): string {
  return `the workspace folder is no longer at ${workspaceRoot}: it was moved, renamed or deleted while this run worked`;
}

export const WORKSPACE_GONE_SUGGESTION =
  "Stop and report this. The user has to set the workspace again; do not create the folder.";
