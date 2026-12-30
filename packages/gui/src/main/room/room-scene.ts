import type { RoomForm } from "./room-form.js";
import type { RoomEntry } from "./room-guard.js";

/**
 * The touchable scene's keeper (ADR 0090 §6 and §9, build step 7): when the
 * scene is built behind the rest view, when it is let go, and when it is no
 * longer offered in this run. Pure: `room-host.ts` feeds it what the page
 * reports, what the door says of the pointer, the clock and the app's
 * memory, and carries its one action out.
 *
 * - **Entered by hand** in the touchable form, the scene is built at once.
 *   The page begins it by itself while the camera still moves
 *   (`manualentry`, `room-config.ts`); a page that has not is asked when
 *   the move has ended.
 *   Entered by standby the room is only looked at, and a still room (reduced
 *   motion, standby's rest) answers no touch: neither builds.
 * - **Some minutes without a press**, the scene is let go and the rest view
 *   shows again. The page lets her hair come home first, which takes
 *   seconds; a press meanwhile keeps the scene, and the page says `touch`
 *   again. In the rest view, the next press builds it again after a short
 *   wait: a press on the monitor is the way back, and the door cannot tell
 *   the two apart. Where too little memory is free by then, the rest view
 *   stays, and a later press asks again.
 * - **Past the memory line** the scene ends at once and is not offered
 *   again until the app restarts.
 */

/**
 * Minutes without a press before the scene is let go: tuned with the owner
 * in a shown window (§6). Five, because the press that wakes a scene let
 * go is answered only after its build. Her leg's swing does not count as
 * a press: it plays whether the scene is pressed or not.
 */
export const ROOM_SCENE_LET_GO_MS = 5 * 60_000;

/** A press in the rest view builds after this wait, unless the room is left. */
export const ROOM_SCENE_WAKE_WAIT_MS = 600;

/**
 * The memory line: the working sets of every process of the app, summed,
 * while the scene is loaded. Past it the scene is let go for the run.
 *
 * Measured beside the running app on a discrete GPU (RTX, 2026-12-18): 2.7
 * to 3.1 GiB with the scene loaded, since that card's own memory is not in
 * a working set. An integrated GPU draws from the PC's memory: the study's
 * page alone peaked at 6.1 GiB there, and the app holds about 0.7 GiB
 * beside the room, so about 6.8 GiB is expected. The line sits above that.
 * Measured in the app on a Radeon 780M (2026-12-30): 4.8 GiB at its peak.
 */
export const ROOM_SCENE_MEMORY_LINE_BYTES = 7.5 * 1024 ** 3;

/** A build asked for and never answered is forgotten after this. */
export const ROOM_SCENE_ASK_WATCH_MS = 20_000;

/** A let-go asked for and never answered is forgotten after this. */
export const ROOM_SCENE_LETTING_WATCH_MS = 30_000;

export interface RoomSceneLimits {
  readonly letGoMs: number;
  readonly lineBytes: number;
}

export const ROOM_SCENE_LIMITS: RoomSceneLimits = {
  letGoMs: ROOM_SCENE_LET_GO_MS,
  lineBytes: ROOM_SCENE_MEMORY_LINE_BYTES,
};

/**
 * - `none`: the rest view, the picture, or no room.
 * - `asked`: main asked for a build; the page has not answered.
 * - `building`: the page builds the scene behind the rest view.
 * - `touch`: the scene is shown and answers the pointer.
 * - `letting`: main asked for the let-go, or the page said it lets go.
 */
export type RoomScenePhase =
  | "none"
  | "asked"
  | "building"
  | "touch"
  | "letting";

export interface RoomSceneState {
  readonly phase: RoomScenePhase;
  /** When this phase began. */
  readonly since: number;
  /** The last press, or the moment the scene was handed over. */
  readonly pressedAt: number;
  /** A build a press asked for is due at this time; null when none waits. */
  readonly wakeAt: number | null;
}

export const ROOM_SCENE_START: RoomSceneState = {
  phase: "none",
  since: 0,
  pressedAt: 0,
  wakeAt: null,
};

export interface RoomSceneFacts {
  /** The room is shown: the move has ended and no way back has begun. */
  readonly shown: boolean;
  readonly by: RoomEntry | null;
  /** The form the room is in; `live` while the touchable scene is offered. */
  readonly form: RoomForm | null;
  /** The room is still: reduced motion, or standby's rest. */
  readonly still: boolean;
  /** Enough memory is free for the scene (`liveFitsFreeMemory`). Read for a
   *  press alone: an entry was decided with it a moment before, and by its
   *  end the page is building already. */
  readonly memoryFree: boolean;
}

export type RoomSceneEvent =
  | { readonly kind: "entered" }
  /** A state the page reported (`rest`, `building`, `touch`, `letgo`, …). */
  | { readonly kind: "page"; readonly state: string }
  /** The door: the room was pressed. */
  | { readonly kind: "press" }
  /** The wait after a press is over. */
  | { readonly kind: "due" }
  /** `memoryBytes` is null where it is not read. */
  | { readonly kind: "tick"; readonly memoryBytes: number | null };

/**
 * - `build`: tell the page to build the scene.
 * - `letgo`: tell the page to let the scene go, her hair home first.
 * - `over_line`: tell the page to end the scene at once; the touchable form
 *   is not offered again.
 * - `wait`: call back with `due` after `ROOM_SCENE_WAKE_WAIT_MS`.
 */
export type RoomSceneAction = "build" | "letgo" | "over_line" | "wait";

export interface RoomSceneStep {
  readonly state: RoomSceneState;
  readonly action: RoomSceneAction | null;
}

/** Whether a scene may be built now. */
export function roomSceneMay(facts: RoomSceneFacts): boolean {
  return (
    facts.shown && facts.by === "hand" && facts.form === "live" && !facts.still
  );
}

const same = (state: RoomSceneState): RoomSceneStep => ({
  state,
  action: null,
});

function to(
  state: RoomSceneState,
  phase: RoomScenePhase,
  now: number,
): RoomSceneState {
  return state.phase === phase ? state : { ...state, phase, since: now };
}

function ask(
  state: RoomSceneState,
  facts: RoomSceneFacts,
  now: number,
): RoomSceneStep {
  const cleared = { ...state, wakeAt: null };
  if (state.phase !== "none" || !roomSceneMay(facts)) return same(cleared);
  return {
    state: { phase: "asked", since: now, pressedAt: now, wakeAt: null },
    action: "build",
  };
}

/** The build a press asked for: `ask`, with the memory for it. */
function wake(
  state: RoomSceneState,
  facts: RoomSceneFacts,
  now: number,
): RoomSceneStep {
  return facts.memoryFree
    ? ask(state, facts, now)
    : same({ ...state, wakeAt: null });
}

export function stepRoomScene(
  state: RoomSceneState,
  event: RoomSceneEvent,
  facts: RoomSceneFacts,
  now: number,
  limits: RoomSceneLimits = ROOM_SCENE_LIMITS,
): RoomSceneStep {
  switch (event.kind) {
    case "entered":
      return ask(state, facts, now);
    case "page":
      switch (event.state) {
        case "building":
          return same(to(state, "building", now));
        case "touch":
          // The idle clock starts at the hand-over, not at the press that
          // asked for the build.
          return same({ ...to(state, "touch", now), pressedAt: now });
        case "letgo":
          return same(to(state, "letting", now));
        case "rest":
          // The rest view's own word, said at its first picture and again
          // after a let-go. A build that was asked for is still coming.
          return same(state.phase === "asked" ? state : to(state, "none", now));
        case "refused":
          return same(state.phase === "asked" ? to(state, "none", now) : state);
        case "still":
        case "flat":
        case "fallback":
        case "failed":
          return same({ ...to(state, "none", now), wakeAt: null });
        default:
          return same(state);
      }
    case "press": {
      const pressed = { ...state, pressedAt: now };
      if (
        state.phase !== "none" ||
        state.wakeAt !== null ||
        !roomSceneMay(facts)
      )
        return same(pressed);
      return {
        state: { ...pressed, wakeAt: now + ROOM_SCENE_WAKE_WAIT_MS },
        action: "wait",
      };
    }
    case "due":
      if (state.wakeAt === null) return same(state);
      return wake(state, facts, now);
    case "tick": {
      if (state.wakeAt !== null && now >= state.wakeAt)
        return wake(state, facts, now);
      const loaded = state.phase === "building" || state.phase === "touch";
      if (
        loaded &&
        event.memoryBytes !== null &&
        event.memoryBytes > limits.lineBytes
      )
        return { state: to(state, "letting", now), action: "over_line" };
      if (state.phase === "touch" && now - state.pressedAt >= limits.letGoMs)
        return { state: to(state, "letting", now), action: "letgo" };
      if (
        state.phase === "asked" &&
        now - state.since >= ROOM_SCENE_ASK_WATCH_MS
      )
        return same(to(state, "none", now));
      if (
        state.phase === "letting" &&
        now - state.since >= ROOM_SCENE_LETTING_WATCH_MS
      )
        return same(to(state, "none", now));
      return same(state);
    }
  }
}
