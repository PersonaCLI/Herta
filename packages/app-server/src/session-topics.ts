import type { SessionTopic, TerminalRecord } from "@herta/core";

/** How many topics a session keeps: what the rail can still draw as lines.
 *  One is written per genuine title change, at most one per
 *  RETITLE_EVERY_N_TURNS user turns, so one session used for a year goes
 *  many times past it. */
export const TOPIC_HISTORY_CAP = 100;

/** The latest of them, kept however close they stand. */
export const TOPICS_KEPT_WHOLE = 50;

/** Max characters of the anchoring user message kept as the card preview. */
export const TOPIC_ANCHOR_TEXT_MAX = 80;

/** Truncate an anchor message for the topic entry's preview line. */
export function topicAnchorText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > TOPIC_ANCHOR_TEXT_MAX
    ? `${flat.slice(0, TOPIC_ANCHOR_TEXT_MAX)}…`
    : flat;
}

/**
 * One topic fewer, for a history past the cap: among the older ones, the one
 * whose neighbours stand closest together in the record. So the rail goes on
 * reaching the session's first topic, and its older lines stay spread evenly
 * over what was said. Dropping the oldest instead lost everything before the
 * last hundred (review 2026-12-24, A1-4).
 */
function thinned(topics: readonly SessionTopic[]): SessionTopic[] {
  let drop = 1;
  let least = Number.POSITIVE_INFINITY;
  for (let i = 1; i < topics.length - TOPICS_KEPT_WHOLE; i++) {
    const before = topics[i - 1]?.anchorIndex ?? 0;
    const after = topics[i + 1]?.anchorIndex ?? 0;
    if (after - before >= least) continue;
    least = after - before;
    drop = i;
  }
  return topics.filter((_, i) => i !== drop);
}

/**
 * Append a topic for a freshly generated title, or return null when the
 * title did NOT change (the periodic retitle re-derived the same one — the
 * conversation stayed on topic, no boundary). Past TOPIC_HISTORY_CAP the
 * older ones are thinned out.
 */
export function appendTopic(
  topics: readonly SessionTopic[],
  entry: SessionTopic,
): SessionTopic[] | null {
  const last = topics[topics.length - 1];
  if (last !== undefined && last.title === entry.title) return null;
  const next = [...topics, entry];
  return next.length > TOPIC_HISTORY_CAP ? thinned(next) : next;
}

/**
 * Drop topics a rewind invalidated. Returns the same reference when nothing
 * changed.
 *
 * TWO ways a topic dies, and the second one is the whole point (user
 * 2026-07-30 — after rewinding the turn that started a new topic, the rail
 * still showed its tick):
 *
 * - Its anchor is gone: the block it jumps to no longer exists.
 * - The turn that CREATED it is gone: `bornAtLength` is the record length the
 *   retitle needed to happen at all, so a record now shorter than that has
 *   withdrawn it. This is not implied by the anchor, because the anchor is the
 *   title WINDOW's first user block — after a re-entry retitle that is a
 *   message from hours ago, which survives the rewind untouched.
 *
 * Topics without `bornAtLength` (pre-2026-07-30 sidecars) are judged on the
 * anchor alone, exactly as before.
 */
export function pruneTopics(
  topics: readonly SessionTopic[],
  recordLength: number,
): readonly SessionTopic[] {
  const alive = (t: SessionTopic): boolean =>
    t.anchorIndex < recordLength &&
    (t.bornAtLength === undefined || t.bornAtLength <= recordLength);
  if (topics.every(alive)) return topics;
  return topics.filter(alive);
}

/**
 * Backfill for sessions titled BEFORE the topic history existed: their
 * sidecar has a title but no topics, so the rail would stay empty until the
 * next retitle. Synthesize the first entry from the existing title, anchored
 * at the record's first user block. In-memory only — it persists with the
 * next real title write. Null when there is nothing to synthesize (no
 * title, no user block, or a history already exists).
 */
export function synthesizeInitialTopic(
  title: string | null,
  topics: readonly SessionTopic[],
  record: TerminalRecord,
): SessionTopic | null {
  if (title === null || topics.length > 0) return null;
  for (let i = 0; i < record.length; i++) {
    const block = record[i];
    if (block?.kind === "user") {
      return {
        title,
        anchorIndex: i,
        anchorText: topicAnchorText(block.text),
        at: block.at ?? new Date().toISOString(),
      };
    }
  }
  return null;
}

/**
 * The topics after the user renames the session (ADR 0072 §3, owner
 * 2026-09-30): a rename names the CURRENT topic, so the last entry takes the
 * name — its anchor, its text and its birth stay, since the topic began
 * where it began. With no entries yet, the first is synthesized from the
 * name, as a reopen would (`record` is the whole record; `[]` leaves that
 * to the reopen).
 */
export function renameCurrentTopic(
  topics: readonly SessionTopic[],
  title: string,
  record: TerminalRecord,
): readonly SessionTopic[] {
  const last = topics[topics.length - 1];
  if (last !== undefined) return [...topics.slice(0, -1), { ...last, title }];
  const first = synthesizeInitialTopic(title, topics, record);
  return first === null ? topics : [first];
}
