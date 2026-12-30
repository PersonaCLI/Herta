/**
 * What the room may never do, on main's side (ADR 0090 §8 and §9): hide an
 * approval, or keep its process with nobody looking.
 *
 * Main acts on these facts by itself. It does not wait for the interface to
 * ask: the approval overlay's `pending` event, the window's own events and a
 * timer feed this reducer, and its action is carried out whatever the
 * interface is doing. Pure, so the rule is tested under plain Node.
 */

export type RoomPhase = "closed" | "opening" | "shown" | "leaving";
/** Entered by hand, or by standby. */
export type RoomEntry = "hand" | "standby";
/** On screen, minimised, or closed to the tray. */
export type RoomWindow = "shown" | "minimized" | "hidden";

/**
 * Whether a navigation that starts in the window is the interface's own
 * page loading again, which takes the room's frame with it. The room's
 * frame loading, and the scene's frame inside it, start navigations in the
 * same window: `did-start-loading` cannot tell those from a reload, and
 * read as one it cut every entry the moment its frame was mounted
 * (found by the first run in the app, 2026-12-18).
 */
export function isInterfaceReload(nav: {
  readonly isMainFrame: boolean;
  readonly isSameDocument: boolean;
}): boolean {
  return nav.isMainFrame && !nav.isSameDocument;
}

/**
 * The window as the guard reads it, from the window's own facts. In the
 * lab's unseen run (`lab-unseen.ts`, a run from the source tree only) a
 * living window counts as on screen: it is never shown, and a room does
 * not open in a window that is not.
 *
 * "Minimised" is asked before "visible". On Windows a minimised window is
 * reported as not visible, so asked the other way round it read as closed
 * to the tray and its room was cut at once, where §9 keeps it five minutes
 * (ADR 0090 amendment 2026-12-20, question 45). A window minimised and
 * then closed to the tray reads as minimised too: its room goes with the
 * five minutes, counted from the minimising.
 */
export function roomWindowState(facts: {
  readonly destroyed: boolean;
  readonly visible: boolean;
  readonly minimized: boolean;
  readonly unseen: boolean;
}): RoomWindow {
  if (facts.destroyed) return "hidden";
  if (facts.unseen) return "shown";
  if (facts.minimized) return "minimized";
  return facts.visible ? "shown" : "hidden";
}

export interface RoomGuardState {
  readonly phase: RoomPhase;
  readonly by: RoomEntry | null;
  /** Approval requests waiting, as the overlay last said. */
  readonly approvals: number;
  readonly window: RoomWindow;
  /** When the window was minimised with the room open. */
  readonly minimizedAt: number | null;
}

export const ROOM_GUARD_START: RoomGuardState = {
  phase: "closed",
  by: null,
  approvals: 0,
  window: "shown",
  minimizedAt: null,
};

export type RoomGuardEvent =
  /** The interface, or standby, asks for the room. */
  | { readonly kind: "enter"; readonly by: RoomEntry }
  /** The room's page reported that the way in has played. */
  | { readonly kind: "entered" }
  /** The monitor's click, a key the room passed on, or the app's own way
   *  back. */
  | { readonly kind: "ask_leave" }
  /** The way back has played and the frame is gone. */
  | { readonly kind: "left" }
  /** The overlay's count of waiting requests: from its `pending` event, or
   *  read again after events were dropped. */
  | { readonly kind: "approvals"; readonly waiting: number }
  | { readonly kind: "window"; readonly window: RoomWindow }
  /** A timer, every few seconds while the room is open. */
  | { readonly kind: "tick" }
  /** The interface reloaded. */
  | { readonly kind: "reload" }
  /** The screen locked or the machine went to sleep: nobody is looking. */
  | { readonly kind: "away" }
  /** The room stopped answering, or its frame never loaded. */
  | { readonly kind: "dead" };

export type RoomGuardAction =
  /** Mount the frame and play the way in. */
  | "open"
  /** The entry is refused; nothing changes. */
  | "refuse"
  /** Play the way back now. */
  | "play_back"
  /** Remove the frame at once, without the move. */
  | "cut";

export interface RoomGuardStep {
  readonly state: RoomGuardState;
  readonly action: RoomGuardAction | null;
}

/** A minimised window keeps the room this long, then closes it: otherwise
 *  its process and its memory would stay with nobody looking. */
export const ROOM_MINIMIZED_CLOSE_MS = 5 * 60_000;

function closed(state: RoomGuardState): RoomGuardState {
  return { ...state, phase: "closed", by: null, minimizedAt: null };
}

export function stepRoomGuard(
  state: RoomGuardState,
  event: RoomGuardEvent,
  now: number,
): RoomGuardStep {
  const open = state.phase !== "closed";
  switch (event.kind) {
    case "enter": {
      if (open) return { state, action: null };
      // The room never opens over a waiting approval, by hand or by itself,
      // and never in a window nobody can see.
      if (state.approvals > 0 || state.window !== "shown") {
        return { state, action: "refuse" };
      }
      return {
        state: { ...state, phase: "opening", by: event.by },
        action: "open",
      };
    }
    case "entered":
      return state.phase === "opening"
        ? { state: { ...state, phase: "shown" }, action: null }
        : { state, action: null };
    case "ask_leave":
      if (state.phase === "shown") {
        return { state: { ...state, phase: "leaving" }, action: "play_back" };
      }
      // Leaving a room that is still opening cancels it.
      if (state.phase === "opening") {
        return { state: closed(state), action: "cut" };
      }
      return { state, action: null };
    case "left":
      return { state: open ? closed(state) : state, action: null };
    case "approvals": {
      const waiting =
        Number.isFinite(event.waiting) && event.waiting > 0
          ? Math.floor(event.waiting)
          : 0;
      const next = { ...state, approvals: waiting };
      if (waiting === 0) return { state: next, action: null };
      // A request is waiting: the way back plays at once, and a room that
      // is still opening is cancelled.
      if (state.phase === "shown") {
        return { state: { ...next, phase: "leaving" }, action: "play_back" };
      }
      if (state.phase === "opening") {
        return { state: closed(next), action: "cut" };
      }
      return { state: next, action: null };
    }
    case "window": {
      const next = { ...state, window: event.window };
      if (event.window === "hidden") {
        // Closed to the tray: the room closes at once, without the move.
        return open
          ? { state: closed(next), action: "cut" }
          : { state: next, action: null };
      }
      if (event.window === "minimized") {
        return {
          state: open
            ? { ...next, minimizedAt: state.minimizedAt ?? now }
            : next,
          action: null,
        };
      }
      return { state: { ...next, minimizedAt: null }, action: null };
    }
    case "tick": {
      if (!open || state.window !== "minimized" || state.minimizedAt === null) {
        return { state, action: null };
      }
      const waited = now - state.minimizedAt;
      // A clock that went back restarts the wait: the room is kept longer,
      // never closed early.
      if (waited < 0) {
        return { state: { ...state, minimizedAt: now }, action: null };
      }
      return waited >= ROOM_MINIMIZED_CLOSE_MS
        ? { state: closed(state), action: "cut" }
        : { state, action: null };
    }
    case "reload":
    case "away":
    case "dead":
      return open
        ? { state: closed(state), action: "cut" }
        : { state, action: null };
  }
}

/**
 * While the room is open the window counts as not attended (ADR 0090 §8):
 * a run that ends sends ADR 0072's notice as it would for a hidden window
 * (`noticeAttended`, attention.ts).
 */
export function roomCoversApp(state: RoomGuardState): boolean {
  return state.phase !== "closed";
}
