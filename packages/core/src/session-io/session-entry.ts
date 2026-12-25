/**
 * What a line of a session file holds, also when it is not whole JSON
 * (review 2026-12-24).
 *
 * One bad line used to lock the session: the reader threw, a year of record
 * was refused for it as "Archive damaged", and nothing in the app led back.
 * Such a line is one of two things:
 *
 *  - a fragment with a whole entry after it. An append that stopped part-way
 *    (a full disk) or a power cut leaves a fragment with no line break, and
 *    the next entry follows it on the same line. That entry is read; the
 *    fragment's own write had failed, and said so then.
 *  - unreadable. The line then stands as one block, which keeps the place of
 *    every block after it: a rewind, the topics, the recap and the run
 *    journal all count blocks.
 *
 * The file is not written to mend it. Its bytes stay as they are, and
 * whatever counts its blocks reads past them by this one rule.
 */

/** Where an entry can begin: the persister writes its kind first. A text
 *  that spells this has its quotes escaped, so it never matches. */
const ENTRY_START = /\{"(?:kind":"(?:user|herta|system)"|_kind":")/gu;

function parseEntry(text: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  return typeof entry.kind === "string" || typeof entry._kind === "string"
    ? entry
    : null;
}

/** The entry on a line, a block or a meta line, or null when none can be
 *  read from it. */
export function entryOf(line: string): Record<string, unknown> | null {
  const whole = parseEntry(line);
  if (whole !== null) return whole;
  for (const m of line.matchAll(ENTRY_START)) {
    const after = m.index === 0 ? null : parseEntry(line.slice(m.index));
    if (after !== null) return after;
  }
  return null;
}
