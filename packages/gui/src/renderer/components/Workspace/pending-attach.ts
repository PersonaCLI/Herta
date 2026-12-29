import type { TerminalRecord } from "@herta/app-server";
import { useMemo, useSyncExternalStore } from "react";
import type { AttachProgressEvent } from "../../ipc/bridge-types.js";
import {
  ATTACH_PROGRESS_DEFAULTS,
  type AttachProgress,
  type AttachProgressFrame,
  createAttachProgress,
} from "./attach-progress.js";
import type { SystemBlock } from "./group-record.js";

/**
 * An attach in flight, as rows (2026-10-01, owner's pick "Hairline").
 *
 * Attaching waits while main reads — for a PDF, its pages and then its
 * pictures' transcripts, seconds and sometimes tens of them — and the record
 * gains the attachment blocks only at the end. Meanwhile the conversation
 * shows PLACEHOLDER rows: attachment-shaped blocks appended after the record's
 * last block, i.e. exactly where the real blocks will land. Grouping keys an
 * activity group by its first block's absolute index, so the placeholder
 * group IS the real group's slot: when the real blocks arrive the group keeps
 * its key, its entrance has already played, and each row turns into its final
 * text in place while its hairline fades and folds away.
 *
 * Placeholders never reach the store, the record, the bridge or the disk —
 * they exist only between grouping and rendering (D7: same record, different
 * overlay). Their progress travels outside React's row memos: the hairline
 * and the count subscribe here, frame by frame, and nothing above them
 * re-renders.
 *
 * One a session at the most, since a session takes no second drop while it
 * reads. Two sessions may each have one: a read goes on when another session
 * is opened (ADR 0033 amendment 2026-12-29), and its row is there again when
 * its own is.
 */

interface Pending {
  readonly id: number;
  readonly sessionId: string;
  /** The record's absolute length when the attach began — where the real
   *  blocks will land. */
  readonly baseAbs: number;
  readonly blocks: readonly SystemBlock[];
  /** What its first placeholder counts as among all of them. */
  readonly firstRow: number;
  readonly models: readonly AttachProgress[];
  /** The row is on screen (the read outlasted `showAfterMs`). A change
   *  REPLACES the object — it is the hook's snapshot. */
  readonly shown: boolean;
}

/** How long a finished hairline stays marked for its fade (ms). */
const HANDOFF_MS = 700;
/** How long an answered attach waits for its record blocks before its
 *  placeholders go anyway (ms) — they arrive on a different channel. */
const AWAIT_RECORD_MS = 1500;

let nextId = 1;
let nextRow = 0;
/** By session. */
const pending = new Map<string, Pending>();
/** Each placeholder's last frame, by the row it counts as. */
const frames = new Map<number, AttachProgressFrame>();
const rowOf = new WeakMap<SystemBlock, number>();
const finishing = new WeakSet<object>();
/** Attaches whose real blocks have taken the placeholders' place. */
const handedOff = new Set<number>();
const structural = new Set<() => void>();
const perFrame = new Set<() => void>();
let raf: number | null = null;
/** By attach: until its row shows, and until its placeholders go. */
const showTimers = new Map<number, ReturnType<typeof setTimeout>>();
const clearTimers = new Map<number, ReturnType<typeof setTimeout>>();

const now = (): number => performance.now();
const requestFrame = (cb: () => void): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(cb)
    : (setTimeout(cb, 16) as unknown as number);
const cancelFrame = (id: number): void => {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
  else clearTimeout(id);
};

function notify(set: Set<() => void>): void {
  for (const l of [...set]) l();
}

function sameFrame(
  a: AttachProgressFrame | undefined,
  b: AttachProgressFrame,
): boolean {
  return (
    a !== undefined &&
    a.stage === b.stage &&
    a.done === b.done &&
    a.total === b.total &&
    Math.abs(a.fraction - b.fraction) < 0.0005
  );
}

function tick(): void {
  raf = null;
  if (pending.size === 0) return;
  const t = now();
  let changed = false;
  for (const p of pending.values()) {
    for (const [i, model] of p.models.entries()) {
      const f = model.frame(t);
      if (sameFrame(frames.get(p.firstRow + i), f)) continue;
      frames.set(p.firstRow + i, f);
      changed = true;
    }
  }
  if (changed) notify(perFrame);
  raf = requestFrame(tick);
}

function pendingById(id: number): Pending | undefined {
  for (const p of pending.values()) if (p.id === id) return p;
  return undefined;
}

function clear(id: number): void {
  const p = pendingById(id);
  if (p === undefined) return;
  handedOff.delete(id);
  pending.delete(p.sessionId);
  for (const i of p.models.keys()) frames.delete(p.firstRow + i);
  if (pending.size === 0 && raf !== null) {
    cancelFrame(raf);
    raf = null;
  }
  for (const timers of [showTimers, clearTimers]) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }
  notify(structural);
  notify(perFrame);
}

/** The composer began an attach. Returns its id for `endPendingAttach`. The
 *  session's last one may still wait for its record blocks: it gives way. */
export function startPendingAttach(opts: {
  readonly sessionId: string;
  readonly names: readonly string[];
  readonly baseAbs: number;
}): number {
  const last = pending.get(opts.sessionId);
  if (last !== undefined) clear(last.id);
  const id = nextId++;
  const firstRow = nextRow;
  nextRow += opts.names.length;
  const at = new Date().toISOString();
  const blocks = opts.names.map((name, i) => {
    const block = {
      kind: "system",
      label: "系统",
      body: name,
      at,
      digest: { kind: "attachment", name, path: "", lines: 0, chars: 0 },
    } as SystemBlock;
    rowOf.set(block, firstRow + i);
    return block;
  });
  const startedAt = now();
  pending.set(opts.sessionId, {
    id,
    sessionId: opts.sessionId,
    baseAbs: opts.baseAbs,
    blocks,
    firstRow,
    models: blocks.map(() => createAttachProgress(startedAt)),
    shown: false,
  });
  showTimers.set(
    id,
    setTimeout(() => {
      showTimers.delete(id);
      const p = pendingById(id);
      if (p === undefined) return;
      pending.set(p.sessionId, { ...p, shown: true });
      notify(structural);
    }, ATTACH_PROGRESS_DEFAULTS.showAfterMs),
  );
  raf ??= requestFrame(tick);
  return id;
}

/** One file's progress from main, for its session's attach in flight. */
export function reportAttachProgress(e: AttachProgressEvent): void {
  pending
    .get(e.sessionId)
    ?.models[e.index]?.report(
      { stage: e.stage, done: e.done, total: e.total },
      now(),
    );
}

/** The attach answered. A refusal or failure takes the rows down at once; a
 *  success leaves them for the record blocks to replace — or, when no row
 *  was ever shown, simply ends (the real group arrives with its entrance). */
export function endPendingAttach(id: number, ok: boolean): void {
  const p = pendingById(id);
  if (p === undefined) return;
  for (const m of p.models)
    m.report({ stage: "done", done: 0, total: 0 }, now());
  if (!ok || !p.shown || handedOff.has(id)) {
    clear(id);
    return;
  }
  clearTimers.set(
    id,
    setTimeout(() => clear(id), AWAIT_RECORD_MS),
  );
}

/** What a placeholder block counts as, for `useAttachFrame`; undefined for a
 *  real block. */
export function pendingAttachIndex(block: SystemBlock): number | undefined {
  return rowOf.get(block);
}

/** Whether a REAL block just replaced a placeholder — its row plays the
 *  hairline's fade instead of losing it at once. */
export function isAttachHandoff(block: SystemBlock): boolean {
  return finishing.has(block);
}

function subscribeStructural(l: () => void): () => void {
  structural.add(l);
  return () => {
    structural.delete(l);
  };
}

function subscribeFrames(l: () => void): () => void {
  perFrame.add(l);
  return () => {
    perFrame.delete(l);
  };
}

/**
 * The record the conversation renders: the real one, plus the placeholder
 * blocks while an attach of THIS session is in flight and on screen. The
 * moment the record grows past where the attach began, the real blocks are
 * there: the placeholders give way in the same render, and those blocks are
 * marked to fade their hairline.
 */
export function usePendingAttachRecord(
  sessionId: string | null,
  record: TerminalRecord,
  recordStart: number,
): TerminalRecord {
  const p = useSyncExternalStore(subscribeStructural, () =>
    sessionId === null ? undefined : pending.get(sessionId),
  );
  return useMemo(() => {
    if (p === undefined || !p.shown) return record;
    const abs = recordStart + record.length;
    if (handedOff.has(p.id)) return record;
    if (abs === p.baseAbs) return [...record, ...p.blocks];
    if (abs > p.baseAbs) {
      // The real blocks landed where the placeholders stood. Mark them for
      // the fade (idempotent — a StrictMode re-run adds the same objects),
      // and end the attach outside this render once it has answered.
      for (const b of record.slice(Math.max(0, p.baseAbs - recordStart))) {
        if (b.kind === "system" && b.digest?.kind === "attachment") {
          finishing.add(b);
          setTimeout(() => finishing.delete(b), HANDOFF_MS);
        }
      }
      handedOff.add(p.id);
      const id = p.id;
      setTimeout(() => {
        if (clearTimers.has(id)) clear(id);
      }, 0);
    }
    return record;
  }, [p, record, recordStart]);
}

/** One placeholder row's progress, frame by frame. */
export function useAttachFrame(index: number): AttachProgressFrame | undefined {
  return useSyncExternalStore(subscribeFrames, () => frames.get(index));
}

/** Tests only: drop whatever is pending. */
export function resetPendingAttachForTest(): void {
  for (const p of [...pending.values()]) clear(p.id);
}

/** Tests only: what is pending, by its facts: the first, or a session's. */
export function peekPendingAttachForTest(sessionId?: string): {
  readonly sessionId: string;
  readonly names: readonly string[];
  readonly baseAbs: number;
  readonly shown: boolean;
} | null {
  const p =
    sessionId === undefined ? [...pending.values()][0] : pending.get(sessionId);
  if (p === undefined) return null;
  return {
    sessionId: p.sessionId,
    names: p.blocks.map((b) =>
      b.digest?.kind === "attachment" ? b.digest.name : "",
    ),
    baseAbs: p.baseAbs,
    shown: p.shown,
  };
}
