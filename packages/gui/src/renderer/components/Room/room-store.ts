import { useSyncExternalStore } from "react";
import type { RoomPhase } from "./room-machine.js";

/**
 * What the rest of the interface reads of the room (ADR 0090): its phase
 * (the top bar's button), whether its frame covers the app (the app's
 * ambient loops and the device card's scene rest), whether the window's own
 * buttons show over it, and what is said of a room that failed. Module
 * state, like the overlay stack: the readers live in different subtrees,
 * WindowControls outside the workbench.
 */

/** After the door says the pointer left the band, the buttons stay this
 *  long (amendment 2026-12-18, 4). */
export const CAPTION_LINGER_MS = 1_500;
/** After a tap in the band, the buttons stay this long. */
export const CAPTION_TAP_MS = 4_000;
/** How long the app says that the room failed. */
export const ROOM_NOTE_MS = 8_000;
/** For this long after the room has gone, what appears in the app counts as
 *  having come from under it (`roomCoveredLately`). */
export const ROOM_JUST_LEFT_MS = 1_000;

/** A room opened by hand that failed (ADR 0090 §2). */
export interface RoomNote {
  /** It had been entered, and is gone from the screen. */
  readonly shown: boolean;
  /** A form is still offered: asking again opens a lower one. */
  readonly again: boolean;
}

interface RoomView {
  readonly phase: RoomPhase;
  /** The frame is revealed over the app. */
  readonly covered: boolean;
  /** The window's buttons show over the room: the pointer is near the top
   *  edge, or was a moment ago. */
  readonly caption: boolean;
  readonly note: RoomNote | null;
}

const START: RoomView = {
  phase: "idle",
  covered: false,
  caption: false,
  note: null,
};
let view: RoomView = START;
let captionTimer: ReturnType<typeof setTimeout> | null = null;
let noteTimer: ReturnType<typeof setTimeout> | null = null;
/** When the room last stopped covering the app. */
let uncoveredAt: number | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<RoomView>): void {
  const merged = { ...view, ...next };
  if (
    merged.phase === view.phase &&
    merged.covered === view.covered &&
    merged.caption === view.caption &&
    merged.note === view.note
  )
    return;
  view = merged;
  for (const l of listeners) l();
}

function clearCaptionTimer(): void {
  if (captionTimer !== null) clearTimeout(captionTimer);
  captionTimer = null;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Say that the room failed, for a while; null takes the words back. */
export function setRoomNote(note: RoomNote | null): void {
  if (noteTimer !== null) clearTimeout(noteTimer);
  noteTimer =
    note === null
      ? null
      : setTimeout(() => {
          noteTimer = null;
          set({ note: null });
        }, ROOM_NOTE_MS);
  set({ note });
}

export function setRoomPhase(phase: RoomPhase, covered: boolean): void {
  // Asked for again: the words about the last time go.
  if (phase !== "idle") setRoomNote(null);
  if (view.covered && !covered) uncoveredAt = performance.now();
  if (!covered) {
    clearCaptionTimer();
    set({ phase, covered, caption: false });
    return;
  }
  set({ phase, covered });
}

/** The door says the pointer is near the top edge, or no longer. */
export function roomEdge(near: boolean, tap: boolean): void {
  if (!view.covered) return;
  clearCaptionTimer();
  if (near) {
    set({ caption: true });
    if (tap)
      captionTimer = setTimeout(() => {
        captionTimer = null;
        set({ caption: false });
      }, CAPTION_TAP_MS);
    return;
  }
  captionTimer = setTimeout(() => {
    captionTimer = null;
    set({ caption: false });
  }, CAPTION_LINGER_MS);
}

export function useRoomPhase(): RoomPhase {
  return useSyncExternalStore(subscribe, () => view.phase);
}

/** The room's frame covers the app. */
export function useRoomCovered(): boolean {
  return useSyncExternalStore(subscribe, () => view.covered);
}

/** The room covers the app, or did a moment ago. An approval that finds the
 *  room still moving in cuts it, and main sends the cut before the request:
 *  the card is drawn when the room is already gone. */
export function roomCoveredLately(): boolean {
  return (
    view.covered ||
    (uncoveredAt !== null &&
      performance.now() - uncoveredAt < ROOM_JUST_LEFT_MS)
  );
}

/** The window's buttons: hidden while the room covers the app, unless the
 *  pointer is near the top edge. */
export function useRoomCaption(): { covered: boolean; shown: boolean } {
  const covered = useSyncExternalStore(subscribe, () => view.covered);
  const shown = useSyncExternalStore(subscribe, () => view.caption);
  return { covered, shown };
}

export function useRoomNote(): RoomNote | null {
  return useSyncExternalStore(subscribe, () => view.note);
}

/** Test hook. */
export function resetRoomStoreForTest(): void {
  clearCaptionTimer();
  setRoomNote(null);
  uncoveredAt = null;
  view = START;
  for (const l of listeners) l();
}
