import { join } from "node:path";
import type { SessionMeta } from "./read-session-file.js";

/** The harness's own home folder, `<home>/.herta`: what it keeps for the
 *  user and not for one workspace — the automatic-review choices, the user
 *  memory, the managed workspaces below. No command may write it, the
 *  managed workspaces excepted (`harnessHomeWriteDenial` in @herta/tools). */
export function harnessHomeDir(home: string): string {
  return join(home, ".herta");
}

/** Where the owner's automatic-review choices are kept, for every workspace
 *  (`WorkspacePermissions`, ADR 0064 amendment 2026-11-12). */
export function reviewChoicesFileFor(home: string): string {
  return join(harnessHomeDir(home), "review-choices.json");
}

/** The managed root that holds per-session backend scratch dirs:
 *  `<home>/.herta/workspaces`. `home` is passed in (os.homedir()) so this is
 *  pure and testable. */
export function workspacesBaseDir(home: string): string {
  return join(harnessHomeDir(home), "workspaces");
}

/** The managed default backend workspace for a session:
 *  `<home>/.herta/workspaces/<sessionId>`. */
export function defaultWorkspaceFor(home: string, sessionId: string): string {
  return join(workspacesBaseDir(home), sessionId);
}

/** The per-language narrative dir: `<workspaceRoot>/.herta/narrative[-en]`.
 *  Herta's live 废案 corpus is split by interaction language so an EN workspace
 *  grows and reads its OWN English memories without ever mixing registers with
 *  the zh corpus (the "separate per-language corpora" design). zh keeps the
 *  original `narrative` dir (no migration); en gets a parallel `narrative-en`.
 *  SINGLE SOURCE OF TRUTH — the dream pass WRITES here and the actor prefix
 *  READS here, so the two must agree; a drift would make the actor read a dir
 *  nothing writes. */
export function narrativeDirFor(
  workspaceRoot: string,
  lang: "zh" | "en",
): string {
  return join(workspaceRoot, ".herta", narrativeDirName(lang));
}

/** Just the narrative dir's NAME (`narrative` | `narrative-en`), for callers
 *  that build a workspace-relative path rather than an absolute one (e.g. the
 *  static-prefix reader). */
export function narrativeDirName(lang: "zh" | "en"): string {
  return lang === "en" ? "narrative-en" : "narrative";
}

/**
 * The order the narrative dir's few-shots load and are listed in: numbered
 * 废案 by their number, then unnumbered (legacy) 废案, then everything else
 * (the `### 记录` pages); a tie by name. The number is compared as a number
 * (review 2026-12-09): a plain sort put `### 废案_100：…` between `_09` and
 * `_10`, so once the dream pass passed 99 each new dream landed in the
 * middle of the block instead of last. Below 100 the two orders agree, so a
 * workspace's prefix bytes do not change.
 */
export function compareNarrativeFiles(a: string, b: string): number {
  const key = (name: string): readonly [number, number] => {
    const m = /^### 废案_(\d+)：/.exec(name);
    if (m?.[1] !== undefined) return [0, Number.parseInt(m[1], 10)];
    return [name.startsWith("### 废案") ? 1 : 2, 0];
  };
  const [ga, na] = key(a);
  const [gb, nb] = key(b);
  if (ga !== gb) return ga - gb;
  if (na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The filename of Herta's page on the Trailblazer in the narrative dir: the
 *  continuation of her bio's 第六章 that the dream pass rewrites as old 废案
 *  fade (knowledge `semanticize.ts`). Its title line is the name minus
 *  `.txt`. SINGLE SOURCE OF TRUTH — the dream pass writes the page, the actor
 *  prefix loads it as a `### 记录` file, and composer predictions read it back
 *  out of that prefix. The `### 记录` prefix is CN structural in both
 *  languages; only the title localizes. Keep it stable: renaming orphans
 *  every workspace's page. */
export function trailblazerNotesFileName(lang: "zh" | "en"): string {
  return lang === "en"
    ? "### 记录：About the Trailblazer.txt"
    : "### 记录：关于开拓者.txt";
}

/** The per-language dream bookkeeping dir (manifest + archive + lock), sibling
 *  of the narrative dir: `<workspaceRoot>/.herta/dream[-en]`. */
export function dreamDirFor(workspaceRoot: string, lang: "zh" | "en"): string {
  return join(workspaceRoot, ".herta", lang === "en" ? "dream-en" : "dream");
}

/** The effective backend workspace for a session, in precedence order:
 *  the latest `workspace_set` line, else the header's `backendWorkspace`
 *  (new sessions stamp this at creation), else the legacy `workspaceRoot`
 *  (sessions that predate the feature). */
export function resolveEffectiveWorkspace(
  meta: SessionMeta,
  latestWorkspaceSet?: string,
): string {
  if (latestWorkspaceSet !== undefined && latestWorkspaceSet.length > 0) {
    return latestWorkspaceSet;
  }
  if (meta.backendWorkspace !== undefined && meta.backendWorkspace.length > 0) {
    return meta.backendWorkspace;
  }
  return meta.workspaceRoot;
}
