import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "@herta/core";

/** One draft the model wrote for an episode, as it wrote it, and what the
 *  deterministic checks said of it. */
export interface DraftAttempt {
  readonly text: string;
  readonly errors: readonly string[];
  /** Its voice score and what the critique objected to, once it was scored. */
  readonly scored?: string;
}

/**
 * Keep what an archived episode's drafts were, beside the reason.
 *
 * A ledger entry is terminal and held one line, so a page lost to a format
 * error left nothing to read the cause from: two of ten episodes went that
 * way on 2026-12-16 and neither draft could be looked at afterwards.
 *
 * Written as a command log of the session the episode came from
 * (`<session id>-dream-<hash>.log`), so `evidence-retention.ts` already says
 * how long it stays: until that session is deleted, thirty days at most.
 * Nothing reads it back. Never throws: a diagnostic must not stop a pass.
 */
export function keepRejectedDrafts(opts: {
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly episodeHash: string;
  readonly model: string;
  readonly reason: string;
  readonly at: string;
  readonly attempts: readonly DraftAttempt[];
}): void {
  if (opts.attempts.length === 0) return;
  const name = `${opts.sessionId.replace(/[^A-Za-z0-9_-]/g, "_")}-dream-${opts.episodeHash.slice(0, 8)}.log`;
  const drafts = opts.attempts.map(
    (a, i) =>
      `===== draft ${i + 1} of ${opts.attempts.length}: ${
        a.errors.length === 0 ? "passed the checks" : a.errors.join("; ")
      }${a.scored !== undefined ? `\n${a.scored}` : ""}\n\n${a.text}`,
  );
  try {
    const dir = join(opts.workspaceRoot, ".herta", "logs");
    mkdirSync(dir, { recursive: true });
    writeFileAtomicSync(
      join(dir, name),
      `${[
        `dream episode ${opts.episodeHash}`,
        `at ${opts.at}`,
        `model ${opts.model}`,
        `archived: ${opts.reason}`,
        "",
        drafts.join("\n\n"),
      ].join("\n")}\n`,
    );
  } catch {
    // the pass goes on without it
  }
}
