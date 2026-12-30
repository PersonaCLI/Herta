import type {
  RoomEntryBy,
  RoomFormName,
  RoomPageReportWire,
} from "../../../shared/room.js";

/**
 * The interface's side of the room (ADR 0090 §3, §6; amendment 2026-12-18,
 * 4): one pure step from a state and an event to the next state and what
 * must be done. `RoomLayer.tsx` feeds it what main, the frame's door and
 * the clock say, and carries the effects out; nothing here touches the DOM,
 * the bridge or a timer, so the whole order is tested in Node.
 *
 * The order of a visit by hand:
 *   idle → asking (roomEnter in flight) → opening (frame mounted, hidden;
 *   door hello, the port, `enter`) → laid (the app's picture is on her
 *   monitor: the frame is revealed) → entering (`go` sent) → shown →
 *   leaving (`leave` sent) → fading (the frame cross-fades out) → idle.
 * A cut, from main or from the watch, goes straight back to idle. Where the
 * room failed, whoever opened it by hand is told so (`tell_failed`).
 *
 * A visit by standby (§7) is main's own: its `open` comes with nothing
 * asked here, and is taken from idle when the interface has nothing
 * against it. Any key is then the way back, and none is passed on.
 */

export type RoomPhase =
  | "idle"
  | "asking"
  | "opening"
  | "laid"
  | "entering"
  | "shown"
  | "leaving"
  | "fading";

/** The frame is in the document. */
export const ROOM_MOUNTED: ReadonlySet<RoomPhase> = new Set([
  "opening",
  "laid",
  "entering",
  "shown",
  "leaving",
  "fading",
]);

/** The frame is seen: it covers the app and takes the pointer. */
export const ROOM_REVEALED: ReadonlySet<RoomPhase> = new Set([
  "laid",
  "entering",
  "shown",
  "leaving",
  "fading",
]);

/** From the click until the move starts: the button shows the wait. */
export const ROOM_WAITING: ReadonlySet<RoomPhase> = new Set([
  "asking",
  "opening",
  "laid",
]);

/**
 * The watch's bounds (ADR 0090 §3, "If the room dies or hangs"): from the
 * frame's mount to the door's hello, from `enter` to `laid`, from `go` to
 * `entered` (the first stage may stretch to 4 s and hold after it), from
 * `leave` to `left`. A miss removes the frame with a cut.
 */
export const ROOM_WATCH_MS = {
  hello: 10_000,
  laid: 15_000,
  entered: 20_000,
  left: 6_000,
} as const;
export type RoomWatchKind = keyof typeof ROOM_WATCH_MS;

/** A ping every 2 s once the door has said hello; dead after 10 s with no
 *  pong. */
export const ROOM_PING_EVERY_MS = 2_000;
export const ROOM_PONG_DEAD_MS = 10_000;

/** The most one tick counts as time the room was watched. A covered or
 *  minimised window's timers are slowed, so the first tick after the
 *  window is seen again can carry a long gap, and the document is no
 *  longer hidden by then. Counted in full, that one tick called a healthy
 *  room dead and marked its form failed (ADR 0090 amendment 2026-12-20). */
export const ROOM_TICK_COUNTED_MAX_MS = 1_000;

/** What main sent with `open`. */
export interface RoomOpen {
  readonly by: RoomEntryBy;
  readonly form: RoomFormName;
  readonly config: unknown;
  readonly host: unknown;
  readonly picture: Uint8Array | null;
}

export interface RoomState {
  readonly phase: RoomPhase;
  readonly open: RoomOpen | null;
  /** Counts mounts: a new frame each visit. */
  readonly visit: number;
  readonly helloSeen: boolean;
  readonly helloOk: boolean;
  readonly portPassed: boolean;
  readonly enterSent: boolean;
  /** The page's first report has come (`leaveon` follows it). */
  readonly reported: boolean;
  /** The bound in force, with the visible time it has left. */
  readonly watch: {
    readonly kind: RoomWatchKind;
    readonly left: number;
  } | null;
  readonly pingN: number;
  readonly sincePing: number;
  /** Visible time since the last pong (or since the hello). */
  readonly sincePong: number;
}

export const ROOM_IDLE: RoomState = {
  phase: "idle",
  open: null,
  visit: 0,
  helloSeen: false,
  helloOk: false,
  portPassed: false,
  enterSent: false,
  reported: false,
  watch: null,
  pingN: 0,
  sincePing: 0,
  sincePong: 0,
};

/** A key the door told, as the shortcut table reads it. */
export type RoomKeyAction = "leave" | "shortcuts";

export type RoomEvent =
  /** The Trailblazer asks for the room (the button or its key). */
  | { readonly type: "ask" }
  | { readonly type: "enter_answer"; readonly ok: boolean }
  /** Main: mount the frame. `clear`: the interface has nothing against a
   *  room nobody asked for here (no overlay, no approval, the room
   *  offered); read only for an entry by standby. */
  | {
      readonly type: "open";
      readonly open: RoomOpen;
      readonly clear?: boolean;
    }
  /** The door's hello, from the frame. */
  | { readonly type: "hello" }
  | { readonly type: "hello_answer"; readonly ok: boolean }
  /** The data worker's port, from main through this window. */
  | { readonly type: "port"; readonly port: unknown }
  | { readonly type: "door_ask"; readonly id: unknown; readonly what: unknown }
  | { readonly type: "pong"; readonly n: unknown }
  /** A report of the engine's page. */
  | { readonly type: "report"; readonly m: RoomPageReportWire }
  /** A frame after `laid`: the move may start. */
  | { readonly type: "go_due" }
  | { readonly type: "fade_done" }
  /** The app's own way back: its key, Escape in the app's document. */
  | { readonly type: "leave_asked" }
  | { readonly type: "key"; readonly action: RoomKeyAction }
  | { readonly type: "play_back" }
  /** `failed`: the room broke down, by main's word. */
  | { readonly type: "cut"; readonly failed?: boolean }
  | { readonly type: "data_gone"; readonly code: number }
  /** Main: hold the room's picture (standby's rest), or draw again. */
  | { readonly type: "still"; readonly on: boolean }
  /** Main: build the touchable scene, let it go once her hair is home
   *  (`letgo`, §6), or end it at once (`drop`, §9). */
  | { readonly type: "scene"; readonly do: "build" | "letgo" | "drop" }
  /** Main: the Trailblazer is owed something (§8); the monitor glows. */
  | { readonly type: "glow" }
  /** Settings turned the room off. */
  | { readonly type: "off" }
  /** The clock: `ms` since the last tick, and whether the document was
   *  hidden (a miss is not counted then). */
  | { readonly type: "tick"; readonly ms: number; readonly hidden: boolean };

export type RoomEffect =
  | { readonly do: "enter" }
  | { readonly do: "door_hello" }
  | { readonly do: "pass_port"; readonly port: unknown }
  | { readonly do: "answer"; readonly id: unknown; readonly v: unknown }
  /** A message for the engine's page. */
  | { readonly do: "send"; readonly m: Readonly<Record<string, unknown>> }
  | { readonly do: "ping"; readonly n: number }
  | { readonly do: "report"; readonly m: RoomPageReportWire }
  /** The picture is laid: show the frame, give it the focus. */
  | { readonly do: "reveal" }
  /** Dispatch `go_due` on the next frame. */
  | { readonly do: "go_next_frame" }
  /** Start the cross-fade; dispatch `fade_done` when it has played. */
  | { readonly do: "fade" }
  /** The monitor may breathe, unless the way back is known. */
  | { readonly do: "breathe" }
  | { readonly do: "remember_way_back" }
  | { readonly do: "show_shortcuts" }
  | { readonly do: "ask_leave" }
  /** The frame is gone: give the focus back (not over a waiting approval). */
  | { readonly do: "restore_focus" }
  | { readonly do: "left" }
  | { readonly do: "dead" }
  /** A room opened by hand failed: say so in the app. `shown`: it had been
   *  entered, and is gone from the screen. */
  | { readonly do: "tell_failed"; readonly shown: boolean };

export interface RoomStep {
  readonly state: RoomState;
  readonly effects: readonly RoomEffect[];
}

const same = (state: RoomState): RoomStep => ({ state, effects: [] });

/** Back to idle; the visit count stays so the next frame is a new one. */
function idle(state: RoomState): RoomState {
  return { ...ROOM_IDLE, visit: state.visit };
}

/** Remove the frame at once and tell main how it ended. */
function cut(state: RoomState, how: "left" | "dead"): RoomStep {
  const mounted = ROOM_MOUNTED.has(state.phase);
  return {
    state: idle(state),
    effects: [
      ...(mounted ? [{ do: "restore_focus" } as const] : []),
      { do: how },
    ],
  };
}

/** A cut because the room failed. Standby's room was asked for by nobody,
 *  and nobody is told: Settings says what this PC draws from then on. */
function fail(state: RoomState, how: "left" | "dead"): RoomStep {
  const gone = cut(state, how);
  if (state.open?.by === "standby") return gone;
  const shown =
    state.phase === "shown" ||
    state.phase === "leaving" ||
    state.phase === "fading";
  return {
    state: gone.state,
    effects: [...gone.effects, { do: "tell_failed", shown }],
  };
}

const watch = (kind: RoomWatchKind): RoomState["watch"] => ({
  kind,
  left: ROOM_WATCH_MS[kind],
});

/** `enter` goes once the door has its port and main said yes to it. */
function maybeEnter(state: RoomState): RoomStep {
  if (!state.helloOk || !state.portPassed || state.enterSent)
    return same(state);
  if (state.open === null) return same(state);
  return {
    state: { ...state, enterSent: true, watch: watch("laid") },
    effects: [
      { do: "send", m: { kind: "enter", picture: state.open.picture } },
    ],
  };
}

function onReport(state: RoomState, m: RoomPageReportWire): RoomStep {
  const effects: RoomEffect[] = [{ do: "report", m }];
  let next = state;
  if (!state.reported) {
    next = { ...next, reported: true };
    // By hand, Escape is a way back too; by standby any key is.
    effects.push({
      do: "send",
      m: {
        kind: "leaveon",
        on: state.open?.by === "standby" ? "anykey" : "escape",
      },
    });
  }
  if (m.kind === "screen") {
    const what = m.what;
    if (what === "laid" && state.phase === "opening") {
      next = { ...next, phase: "laid", watch: null };
      effects.push({ do: "reveal" }, { do: "go_next_frame" });
    } else if (
      what === "entered" &&
      (state.phase === "entering" || state.phase === "laid")
    ) {
      next = { ...next, phase: "shown", watch: null };
      effects.push({ do: "breathe" });
    } else if (what === "left" && state.phase === "leaving") {
      next = { ...next, phase: "fading", watch: null };
      effects.push({ do: "fade" });
    } else if (what === "ask leave") {
      // Passed on to main as a report, which answers with `play_back`.
      if ((m as { via?: unknown }).via === "pointer")
        effects.push({ do: "remember_way_back" });
    } else if (
      what === "refused" &&
      (state.phase === "opening" ||
        state.phase === "laid" ||
        state.phase === "entering" ||
        state.phase === "leaving")
    ) {
      // The page would not take `enter`, `go` or `leave`: the move it was
      // asked for will never end. Nothing waits for the watch.
      const dead = fail(next, "dead");
      return { state: dead.state, effects: [...effects, ...dead.effects] };
    }
  } else if (m.kind === "closed") {
    // The room's module returned: nothing is drawn any more.
    const gone = cut(next, "left");
    return { state: gone.state, effects: [...effects, ...gone.effects] };
  }
  // `failed` (of the page or its screen) is main's to act on: it marks the
  // form failed and answers with `cut`.
  return { state: next, effects };
}

export function stepRoom(state: RoomState, event: RoomEvent): RoomStep {
  const mounted = ROOM_MOUNTED.has(state.phase);
  switch (event.type) {
    case "ask":
      if (state.phase !== "idle") return same(state);
      return {
        state: { ...idle(state), phase: "asking" },
        effects: [{ do: "enter" }],
      };
    case "enter_answer":
      // A refusal (an approval waits, the window is not on screen, no form)
      // goes back to idle; a yes waits for `open`, which main sends first.
      // An approval that waits is no failure: the layer looks before it says
      // anything.
      if (state.phase === "asking" && !event.ok)
        return {
          state: idle(state),
          effects: [{ do: "tell_failed", shown: false }],
        };
      return same(state);
    case "open": {
      const asked = state.phase === "asking";
      const byItself =
        state.phase === "idle" &&
        event.open.by === "standby" &&
        event.clear === true;
      if (!asked && !byItself) {
        // Nothing asked for it here: main's phase is closed again.
        return { state, effects: [{ do: "left" }] };
      }
      return same({
        ...state,
        phase: "opening",
        open: event.open,
        visit: state.visit + 1,
        watch: watch("hello"),
      });
    }
    case "hello":
      if (state.phase !== "opening" || state.helloSeen) return same(state);
      return {
        state: {
          ...state,
          helloSeen: true,
          watch: null,
          sincePing: 0,
          sincePong: 0,
        },
        effects: [{ do: "door_hello" }],
      };
    case "hello_answer":
      if (state.phase !== "opening" || !state.helloSeen) return same(state);
      // No port for the door: the room cannot read its data.
      if (!event.ok) return fail(state, "left");
      return maybeEnter({ ...state, helloOk: true });
    case "port": {
      if (state.phase !== "opening" || !state.helloSeen || state.portPassed)
        return same(state);
      const passed = maybeEnter({ ...state, portPassed: true });
      return {
        state: passed.state,
        effects: [{ do: "pass_port", port: event.port }, ...passed.effects],
      };
    }
    case "door_ask": {
      if (!mounted || state.open === null) return same(state);
      if (event.what === "config")
        return {
          state,
          effects: [{ do: "answer", id: event.id, v: state.open.config }],
        };
      if (event.what === "host")
        return {
          state,
          effects: [{ do: "answer", id: event.id, v: state.open.host }],
        };
      return same(state);
    }
    case "pong":
      if (!mounted || !state.helloSeen) return same(state);
      return same({ ...state, sincePong: 0 });
    case "report":
      if (!mounted) return same(state);
      return onReport(state, event.m);
    case "go_due":
      if (state.phase !== "laid") return same(state);
      return {
        state: { ...state, phase: "entering", watch: watch("entered") },
        effects: [{ do: "send", m: { kind: "go" } }],
      };
    case "play_back":
      if (
        state.phase !== "laid" &&
        state.phase !== "entering" &&
        state.phase !== "shown"
      )
        return same(state);
      return {
        state: { ...state, phase: "leaving", watch: watch("left") },
        effects: [{ do: "send", m: { kind: "leave" } }],
      };
    case "leave_asked":
      if (
        state.phase === "idle" ||
        state.phase === "leaving" ||
        state.phase === "fading"
      )
        return same(state);
      // Main decides: `play_back` for a shown room, `cut` for one opening.
      return { state, effects: [{ do: "ask_leave" }] };
    case "key":
      if (!ROOM_REVEALED.has(state.phase)) return same(state);
      // By standby the page itself asks to leave on any key, and the key
      // does nothing else: no sheet opens as the room goes.
      if (state.open?.by === "standby") return same(state);
      if (event.action === "shortcuts")
        return { state, effects: [{ do: "show_shortcuts" }] };
      return stepRoom(state, { type: "leave_asked" });
    case "fade_done":
      if (state.phase !== "fading") return same(state);
      return cut(state, "left");
    case "cut":
      if (state.phase === "idle") return same(state);
      return event.failed === true ? fail(state, "left") : cut(state, "left");
    case "off":
      if (state.phase === "idle") return same(state);
      return cut(state, "left");
    case "data_gone":
      if (!mounted) return same(state);
      return {
        state,
        effects: [{ do: "send", m: { kind: "dw-gone", code: event.code } }],
      };
    case "still":
      if (!mounted) return same(state);
      return {
        state,
        effects: [{ do: "send", m: { kind: "still", on: event.on } }],
      };
    case "scene":
      // Main decides; the page answers with its own states, or refuses.
      if (!mounted) return same(state);
      return {
        state,
        effects: [
          {
            do: "send",
            // Going a form lower is the page's word for ending it at once.
            m:
              event.do === "drop"
                ? { kind: "form", form: "rest" }
                : { kind: event.do },
          },
        ],
      };
    case "glow":
      // Main sends it once the way in has played; a room on its way out
      // needs no light.
      if (state.phase !== "shown") return same(state);
      return {
        state,
        effects: [{ do: "send", m: { kind: "breathe", on: true } }],
      };
    case "tick": {
      if (!mounted || state.phase === "fading") return same(state);
      const ms = Number.isFinite(event.ms) && event.ms > 0 ? event.ms : 0;
      // A late tick is a clock that did not run, not a room that did not
      // answer: nobody pinged it meanwhile.
      const counted = event.hidden ? 0 : Math.min(ms, ROOM_TICK_COUNTED_MAX_MS);
      let next = state;
      if (next.watch !== null) {
        const left = next.watch.left - counted;
        if (left <= 0) return fail(state, "dead");
        next = { ...next, watch: { ...next.watch, left } };
      }
      if (!next.helloSeen) return same(next);
      const sincePong = next.sincePong + counted;
      if (sincePong > ROOM_PONG_DEAD_MS) return fail(state, "dead");
      const sincePing = next.sincePing + ms;
      if (sincePing < ROOM_PING_EVERY_MS)
        return same({ ...next, sincePong, sincePing });
      const n = next.pingN + 1;
      return {
        state: { ...next, sincePong, sincePing: 0, pingN: n },
        effects: [{ do: "ping", n }],
      };
    }
  }
}
