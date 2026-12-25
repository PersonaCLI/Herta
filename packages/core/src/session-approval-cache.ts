import type { EventBus } from "./event-bus.js";
import type { RiskLevel } from "./permission-engine.js";
import { programScope } from "./program-identity.js";
import { WRITING_TOOLS } from "./tool-kinds.js";
import type { AgentEvent, PermissionRequest } from "./types/events.js";

/**
 * Tools whose workspace_write approval can be remembered — each keyed by a
 * per-call SCOPE discriminator:
 *   - the editor → the constant "task" scope: one remember covers ALL file
 *     writes for the REMAINDER OF THE CURRENT 板砖 TASK (ADR 0026, owner
 *     decision 2026-07-24 — the T3.4 per-path key re-prompted for every new
 *     file of a multi-file commission).
 *   - bash → the program its rule derived, argv[0] (the binary) — a
 *     remembered `npm test` must not cover `python attacker.py`, so commands
 *     keep the discriminator. The files a line writes with `>` are file
 *     writes, whichever program printed them (2026-12-24).
 *
 * The cache's LIFETIME is what bounds the file-write grant: it is cleared
 * when the backend brief ends (`wireTaskScopedApprovalCache` below), so no
 * remember outlives the task the user was watching when they granted it.
 * Within that task, every auto-approved write still projects its patch
 * preview into the record (D7) — the evidence trail is unaffected.
 */
const SCOPED_CACHEABLE_TOOLS: ReadonlySet<string> = new Set([
  // The editor's writes share the file-write identity; `bash` is scoped by
  // the program its RULE derived (or not at all).
  "file_write",
  "bash",
]);

/** A file write has one cache identity whichever tool made it: approving
 *  "writes for this task" must cover creating a file AND the follow-up edits
 *  to it, by the editor or by a shell line's `>`. */
function normalizeTool(tool: string): string {
  return WRITING_TOOLS.has(tool) ? "file_write" : tool;
}

/**
 * In-memory, TASK-scoped cache of "yes-and-remember" approvals for the
 * permission prompt (session-scoped until ADR 0026). Destructive and network
 * risks are intentionally excluded (they re-prompt every call), and every
 * cacheable entry REQUIRES a per-call scope — fail-closed, so a scopeless
 * entry can never match every path.
 * See docs/superpowers/specs/2026-05-10-permission-session-cache-design.md
 * and docs/adr/0026-task-scoped-write-approvals.md.
 */
export class SessionApprovalCache {
  private readonly approved = new Set<string>();

  private static keyOf(tool: string, risk: RiskLevel, scope?: string): string {
    const t = normalizeTool(tool);
    return scope === undefined ? `${t}:${risk}` : `${t}:${scope}:${risk}`;
  }

  isCacheable(tool: string, risk: RiskLevel, scope?: string): boolean {
    // A cacheable tool with NO scope is treated as non-cacheable — never fall
    // back to the path-free `tool:risk` key, which would re-open the
    // auto-approve-every-path escalation (audit T3.4).
    return (
      SCOPED_CACHEABLE_TOOLS.has(normalizeTool(tool)) &&
      scope !== undefined &&
      risk === "workspace_write"
    );
  }

  has(tool: string, risk: RiskLevel, scope?: string): boolean {
    return this.approved.has(SessionApprovalCache.keyOf(tool, risk, scope));
  }

  /**
   * Records an approval. Silently no-ops when the (tool, risk, scope) tuple
   * is not cacheable — including a cacheable tool that arrived with no scope
   * (defense-in-depth: a scopeless approval is never remembered).
   */
  add(tool: string, risk: RiskLevel, scope?: string): void {
    if (!this.isCacheable(tool, risk, scope)) return;
    this.approved.add(SessionApprovalCache.keyOf(tool, risk, scope));
  }

  clear(): void {
    this.approved.clear();
  }

  size(): number {
    return this.approved.size;
  }

  list(): readonly string[] {
    return [...this.approved].sort();
  }
}

/**
 * Task-scope lifetime (ADR 0026): clear the approval cache when the backend
 * brief ends — turn.finished OR turn.failed on the BACKEND layer — so a
 * "yes-and-remember" never outlives the 板砖 task it was granted for. The
 * next dispatch starts with a clean slate and re-asks. Wired once where the
 * cache is created (CLI main + app-server SessionImpl); returns the bus
 * unsubscribe.
 */
export function wireTaskScopedApprovalCache(
  bus: EventBus<AgentEvent>,
  cache: SessionApprovalCache,
): () => void {
  return bus.onAny((event) => {
    if (
      (event.type === "turn.finished" || event.type === "turn.failed") &&
      event.layer === "backend"
    ) {
      cache.clear();
    }
  });
}

/** What "allow for this task" covers beyond the request it is given to: every
 *  later file write, every later command of one program, or both. The card
 *  says it beside the button (ADR 0026 amendment 2026-12-24): a user who
 *  allowed `npm run build` for the task was not told that it covers the other
 *  npm commands too. */
export type RememberReach =
  | { readonly kind: "files" }
  | {
      readonly kind: "program";
      readonly program: string;
      readonly files?: true;
    };

/** One key of the cache. */
export interface Grant {
  readonly tool: string;
  readonly scope: string;
}

/** What an approval for the task stores, and what covers a later request:
 *  every one of its `grants`. */
export interface Remembers {
  readonly scope: string;
  readonly grants: readonly Grant[];
  readonly reach: RememberReach;
}

const FILE_WRITES: Remembers = {
  scope: "task",
  grants: [{ tool: "file_write", scope: "task" }],
  reach: { kind: "files" },
};

/**
 * The per-call cache SCOPE for a permission request, computed identically by
 * every AskResolver so the cache key is consistent (audit T3.4), and its
 * reach in the card's terms. Returns
 * `undefined` when no scope is derivable OR the scope is too weak to be safe —
 * which makes the request non-cacheable (fail-closed), never a broad match.
 *
 * - bash → what `programScope` says of the one program its rule derived: its
 *   name (a benign `npm test` remember must not cover `python attacker.py`),
 *   an interpreter with its script, and nothing for a program whose name does
 *   not constrain the executed code: remembering `python build.py` under
 *   `python` would cover `python -c '<arbitrary code>'` (audit T3.4 review),
 *   and `timeout 600 npm run build` under `timeout` covered `timeout 5 node
 *   -e '<payload>'` (audit 2026-08-05, S5). A line that writes files with `>`
 *   asks for file writes as well, or for nothing else: under its program's
 *   name, one `echo a > a.txt` covered every file (2026-12-24).
 * - the editor → the constant "task" scope (ADR 0026): the remember covers
 *   every file write until the brief ends and the cache is cleared. Still
 *   gated on the rule-RESOLVED path being present — a rule that produced no
 *   canonical target stays non-cacheable (fail-closed).
 */
export function permissionRemembers(
  request: PermissionRequest,
): Remembers | undefined {
  const tool = request.call.tool;
  if (WRITING_TOOLS.has(tool)) {
    const first = request.files?.[0];
    return typeof first === "string" && first.length > 0
      ? FILE_WRITES
      : undefined;
  }
  if (tool === "bash") {
    // The bash RULE derives the effective argv (ADR 0040): the single
    // program a command line really runs, after the model's
    // `cd <workspace> &&` prefix, or nothing when the line runs several
    // programs / an interpreter body / a redirect outside the workspace.
    // A chained line whose every (non-reader, non-builtin) program is the
    // SAME identity scopes by that identity too — `git add && git commit`
    // is a "git" line — because the cache is per program, not per rule.
    const [only, ...more] = request.programs ?? [];
    const files = request.writesFiles === true;
    if (files && only === undefined && request.argv === undefined)
      return FILE_WRITES;
    const program =
      request.argv !== undefined
        ? programScope(request.argv)
        : only === undefined || more.length > 0
          ? undefined
          : programScope([only]);
    if (program === undefined) return undefined;
    // A path names another file from another folder: `cd sub` in one call,
    // and `./build.sh` in the next rode the approval of the one above it
    // (2026-12-24).
    const scope =
      request.cwd !== undefined && /[\\/\s]/.test(program)
        ? `${program} in ${request.cwd}`
        : program;
    const grant = { tool, scope };
    return files
      ? {
          scope,
          grants: [grant, ...FILE_WRITES.grants],
          reach: { kind: "program", program, files },
        }
      : { scope, grants: [grant], reach: { kind: "program", program } };
  }
  return undefined;
}

/** The scope alone. */
export function permissionCacheScope(
  request: PermissionRequest,
): string | undefined {
  return permissionRemembers(request)?.scope;
}
