import { mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { defaultWorkspaceFor } from "@herta/core";
import type { PromptLang } from "@herta/herta";

/**
 * Whether the folder a session works in can be worked in, asked before
 * anything is put there (review 2026-12-24).
 *
 * The session's own sandbox (`~/.herta/workspaces/<session id>`) is made here
 * on first use. A folder the owner chose is theirs: one that was moved,
 * renamed or deleted, or whose drive is not connected, used to be made again
 * at its old path, empty, and 板砖 worked in it as if it were the project.
 * Now the answer is no, and nothing is created.
 */
export async function workspaceReady(
  root: string,
  sessionId: string | undefined,
): Promise<boolean> {
  if (
    sessionId !== undefined &&
    root === defaultWorkspaceFor(homedir(), sessionId)
  ) {
    await mkdir(root, { recursive: true });
    return true;
  }
  try {
    return (await stat(root)).isDirectory();
  } catch {
    return false;
  }
}

/** A dispatch into a folder that is not there. The bridge shows the message
 *  as the run's failure, as it does for a machine without a bash. */
export class WorkspaceMissingError extends Error {
  readonly code = "workspace_missing";
  constructor(lang: PromptLang, root: string) {
    super(
      lang === "en"
        ? `the workspace folder does not exist or cannot be opened: ${root}. Make sure its drive is connected, or set the workspace again.`
        : `工作区不存在或无法打开：${root}。请确认所在磁盘已连接，或重新设置工作区。`,
    );
    this.name = "WorkspaceMissingError";
  }
}
