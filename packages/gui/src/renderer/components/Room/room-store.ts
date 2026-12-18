import { useSyncExternalStore } from "react";
import type { RoomPhase } from "./room-machine.js";

/**
 * What the rest of the interface reads of the room (ADR 0090): its phase
 * (the top bar's button), whether its frame covers the app (the app's
 * ambient loops and the device card's scene rest), and whether the
 * window's own buttons show over it. Module state, like the overlay stack:
 * the readers live in different subtrees, WindowControls outside the
 * workbench.
 */

/** After the door says the pointer left the band, the buttons stay this
 *  long (amendment 2026-12-18, 4). */
export const CAPTION_LINGER_MS = 1_500;
/** After a tap in the band, the buttons stay this long. */
export const CAPTION_TAP_MS = 4_000;

interface RoomView {
  readonly phase: RoomPhase;
  /** The frame is revealed over the app. */
  readonly covered: boolean;
  /** The window's buttons show over the room: the pointer is near the top
   *  edge, or was a moment ago. */
  readonly caption: boolean;
}

const START: RoomView = { phase: "idle", covered: false, caption: false };
let view: RoomView = START;
let captionTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<RoomView>): void {
  const merged = { ...view, ...next };
  if (
    merged.phase === view.phase &&
    merged.covered === view.covered &&
    merged.caption === view.caption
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

export function setRoomPhase(phase: RoomPhase, covered: boolean): void {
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

/** The window's buttons: hidden while the room covers the app, unless the
 *  pointer is near the top edge. */
export function useRoomCaption(): { covered: boolean; shown: boolean } {
  const covered = useSyncExternalStore(subscribe, () => view.covered);
  const shown = useSyncExternalStore(subscribe, () => view.caption);
  return { covered, shown };
}

/** Test hook. */
export function resetRoomStoreForTest(): void {
  clearCaptionTimer();
  view = START;
  for (const l of listeners) l();
}
