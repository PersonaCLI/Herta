import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { brickQueryVariant, type TerminalRecordBlock } from "@herta/core";
import type { SessionMetadata } from "./types.js";

/** One content match: the session, and a short window of its NEWEST matching
 *  message for the sidebar card's preview line. It says nothing of where that
 *  message stands: opening the hit opens the find in the chat on the same
 *  query, which reads the record itself, lands on the newest match and
 *  reaches the others (ADR 0096). */
export interface SessionSearchHit {
  readonly sessionId: string;
  readonly snippet: string;
}

/** Code points of lead-in context kept before the match in a snippet. */
const SNIPPET_BEFORE = 12;
/** Total snippet length in code points. */
const SNIPPET_LEN = 60;
/** Cap on returned hits — the sidebar shows a filtered list, not a result
 *  page, so a bounded scan is plenty and keeps the IPC payload small. */
export const DEFAULT_HIT_LIMIT = 50;

/**
 * A short window of `text` centered near the first case-insensitive match of
 * `query`, or null when it doesn't match. Whitespace runs are collapsed first
 * (block text may span lines; the card preview is single-line). Windowing is
 * code-point based so a CJK/emoji match never slices a surrogate pair.
 * Exported for unit tests.
 */
export function snippetAround(text: string, query: string): string | null {
  const flat = text.replace(/\s+/g, " ").trim();
  const idx = flat.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return null;
  const cps = [...flat];
  // Map the UTF-16 match index to a code-point index.
  let cpIdx = 0;
  let u = 0;
  for (const c of cps) {
    if (u >= idx) break;
    u += c.length;
    cpIdx += 1;
  }
  const start = Math.max(0, cpIdx - SNIPPET_BEFORE);
  const slice = cps.slice(start, start + SNIPPET_LEN).join("");
  const leading = start > 0 ? "…" : "";
  const trailing = start + SNIPPET_LEN < cps.length ? "…" : "";
  return `${leading}${slice}${trailing}`;
}

/** Chunk size for the streaming line scan. */
const SCAN_CHUNK_BYTES = 64 * 1024;

/**
 * The raw-JSONL prefilter needle for `query` (2026-07-12 streaming rework):
 * JSON.stringify escapes per-character and context-free, so whenever a
 * block's text contains `query`, the raw line contains the ESCAPED form of
 * `query` as a substring — testing the raw line for it is a necessary
 * condition for a match, with no false negatives. Lines that fail it are
 * skipped WITHOUT JSON.parse, which is where the old full-parse scan spent
 * nearly all its time. (A prefilter PASS can still be a non-match — e.g. the
 * query occurring in a key or a thought block — the parse+check after it
 * stays authoritative.) Lowercased for the case-insensitive contract.
 */
export function rawPrefilterNeedle(query: string): string {
  return JSON.stringify(query).slice(1, -1).toLowerCase();
}

/** The end of a line. No UTF-8 sequence holds this byte but the character
 *  itself, so a file splits into lines before it is decoded. */
const NEWLINE = 0x0a;

/** The snippet of the NEWEST matching message in one transcript, or null.
 *  Reads the file from its end, a chunk at a time, and stops (and closes the
 *  handle) at the first match, which is the newest. Until 2026-12-26 it read
 *  from the start, and every session showed, and opened at, the oldest place
 *  its words occurred. A block matches when it matches ANY of `queries` (the
 *  raw query and, when it differs, its brick→板砖 variant). Throws on I/O
 *  errors — the caller skips the file.
 *
 *  Async reads (2026-09-03): each 64 KB chunk is read off the event loop and
 *  scanned in well under a millisecond (measured ~105 MB/s), so a large
 *  corpus no longer holds the Electron main thread for the whole scan — a
 *  50 MB transcript set used to block it for ~0.5 s per debounced keystroke;
 *  now every IPC in between gets its turn between chunks. */
async function newestMatch(
  path: string,
  queries: readonly string[],
): Promise<string | null> {
  const needles = queries.map(rawPrefilterNeedle);
  const fh = await open(path, "r");
  try {
    let start = (await fh.stat()).size;
    /** The bytes read so far of the line `start` falls in: its rest. */
    let rest: Buffer[] = [];
    while (start > 0) {
      const size = Math.min(SCAN_CHUNK_BYTES, start);
      start -= size;
      const chunk = await readExactly(fh, start, size);
      const cut = start === 0 ? -1 : chunk.indexOf(NEWLINE);
      if (start > 0 && cut < 0) {
        // The middle of one long line: it is read when its start is.
        rest.unshift(chunk);
        continue;
      }
      const lines = Buffer.concat([chunk.subarray(cut + 1), ...rest])
        .toString("utf8")
        .split("\n");
      rest = cut < 0 ? [] : [chunk.subarray(0, cut)];
      for (let i = lines.length - 1; i >= 0; i--) {
        const snippet = matchLine(lines[i] ?? "", needles, queries);
        if (snippet !== null) return snippet;
      }
    }
    return null;
  } finally {
    await fh.close();
  }
}

/** `size` bytes of the file from `at`; fewer only where the file ended
 *  meanwhile (a rewind cut it while it was read). */
async function readExactly(
  fh: FileHandle,
  at: number,
  size: number,
): Promise<Buffer> {
  const buf = Buffer.alloc(size);
  let have = 0;
  while (have < size) {
    const { bytesRead } = await fh.read(buf, have, size - have, at + have);
    if (bytesRead <= 0) break;
    have += bytesRead;
  }
  return buf.subarray(0, have);
}

/**
 * What one completed search leaves behind for the next keystroke
 * (2026-09-03) — see {@link narrowSearchCandidates}.
 */
export interface SearchMemo {
  /** The query as searched (trimmed). */
  readonly query: string;
  readonly hitSessionIds: readonly string[];
  /** True when the hit cap was NOT reached, so `hitSessionIds` is the
   *  COMPLETE set of sessions matching `query` among `candidateCount`. */
  readonly exhaustive: boolean;
  /** How many sessions the listing had — the memo is only about that set. */
  readonly candidateCount: number;
  /** When it completed (ms epoch); a memo older than `maxAgeMs` is dropped. */
  readonly at: number;
}

/** A memo older than this is ignored: an open session keeps growing while
 *  the user types, and a session that did not match a minute ago may now. */
export const SEARCH_MEMO_MAX_AGE_MS = 60_000;

/**
 * The sessions worth scanning for `query`, given what the previous search
 * found (2026-09-03). Typing "parser" one letter at a time used to scan every
 * transcript on disk on each debounced keystroke; but a query that CONTAINS
 * the previous one can only match a subset of the sessions the previous one
 * matched — so when the previous scan was exhaustive (under the hit cap) over
 * the same listing, only its hits need reading. Full scan otherwise, and in
 * every case the memo cannot vouch for:
 * - the listing changed size (a session created or deleted since);
 * - the memo is stale (see SEARCH_MEMO_MAX_AGE_MS);
 * - the 板砖 alias (ADR 0015) enters or changes: "bric" → "brick" starts
 *   matching the stored 板砖 token, which no literal-"bric" session need
 *   carry, so the containment argument only holds when the MAPPED forms
 *   contain each other too.
 * `alwaysInclude` (the open session) is scanned regardless — it is the one
 * transcript that grows under the user's hands.
 */
export function narrowSearchCandidates(
  memo: SearchMemo | null,
  query: string,
  sessions: readonly SessionMetadata[],
  opts: { readonly alwaysInclude?: string; readonly now?: number } = {},
): readonly SessionMetadata[] {
  if (memo === null || !memo.exhaustive) return sessions;
  const now = opts.now ?? Date.now();
  if (now - memo.at > SEARCH_MEMO_MAX_AGE_MS) return sessions;
  if (memo.candidateCount !== sessions.length) return sessions;
  const q = query.trim().toLowerCase();
  const prev = memo.query.toLowerCase();
  if (prev === "" || !q.includes(prev)) return sessions;
  if (
    !brickQueryVariant(q)
      .toLowerCase()
      .includes(brickQueryVariant(prev).toLowerCase())
  ) {
    return sessions;
  }
  const keep = new Set(memo.hitSessionIds);
  if (opts.alwaysInclude !== undefined) keep.add(opts.alwaysInclude);
  return sessions.filter((s) => keep.has(s.sessionId));
}

/** Prefilter → parse → dialogue check for one raw JSONL line. The snippet
 *  windows around whichever query variant actually matched the block text. */
function matchLine(
  line: string,
  needles: readonly string[],
  queries: readonly string[],
): string | null {
  if (line === "") return null;
  const lower = line.toLowerCase();
  if (!needles.some((needle) => lower.includes(needle))) return null;
  let parsed: TerminalRecordBlock;
  try {
    parsed = JSON.parse(line) as TerminalRecordBlock;
  } catch {
    return null; // corrupt line — skip it, keep scanning the rest
  }
  const text =
    parsed.kind === "user"
      ? parsed.text
      : parsed.kind === "herta" && parsed.surface === "speech"
        ? parsed.text
        : null;
  if (typeof text !== "string") return null;
  for (const query of queries) {
    const snippet = snippetAround(text, query);
    if (snippet !== null) return snippet;
  }
  return null;
}

/**
 * Content search over persisted session transcripts: case-insensitive
 * substring match against the DIALOGUE — user blocks and Herta speech blocks
 * — of each listed session; the newest match stands for it. A query containing
 * the EN display alias ("brick"/"@brick") also matches the stored wire token
 * (see brickQueryVariant). Thought blocks,
 * system/backend blocks, and meta lines are deliberately excluded: the
 * sidebar search recalls conversations by what was SAID, and a hit on text
 * the card can't show would read as a false positive.
 *
 * Streaming (2026-07-12): each file is scanned line-by-line in 64KB chunks
 * from its end, with a raw-line prefilter (see rawPrefilterNeedle) —
 * non-matching lines are never JSON.parsed, and the scan stops at the first
 * hit. This replaced
 * readSessionFile, which parsed EVERY line of EVERY transcript per query.
 * Corruption tolerance improved with it: a bad line skips that line, not
 * the whole file.
 *
 * Best-effort per file: an unreadable transcript is skipped, never thrown
 * (mirrors listSessions' tolerance). Sessions are scanned in the
 * caller-given order (newest-first from listSessions), capped at `limit`
 * hits.
 */
export async function searchSessionTranscripts(opts: {
  readonly transcriptDir: string;
  readonly sessions: readonly SessionMetadata[];
  readonly query: string;
  readonly limit?: number;
}): Promise<SessionSearchHit[]> {
  const query = opts.query.trim();
  if (query === "") return [];
  // An EN user searches the alias they see ("brick"/"@brick"); the record
  // holds the wire token. When the mapped variant differs, a block matches
  // EITHER form (see brickQueryVariant).
  const mapped = brickQueryVariant(query);
  const queries = mapped === query ? [query] : [query, mapped];
  const limit = opts.limit ?? DEFAULT_HIT_LIMIT;
  const hits: SessionSearchHit[] = [];
  for (const meta of opts.sessions) {
    if (hits.length >= limit) break;
    try {
      const snippet = await newestMatch(
        join(opts.transcriptDir, `${meta.sessionId}.jsonl`),
        queries,
      );
      if (snippet !== null) hits.push({ sessionId: meta.sessionId, snippet });
    } catch {
      // Unreadable transcript — skip it, like the material scan does.
    }
  }
  return hits;
}
