import { describe, expect, it } from "vitest";
import {
  isInterfaceReload,
  ROOM_GUARD_START,
  ROOM_MINIMIZED_CLOSE_MS,
  type RoomGuardAction,
  type RoomGuardEvent,
  type RoomGuardState,
  roomCoversApp,
  roomWindowState,
  stepRoomGuard,
} from "./room-guard.js";

/** Plays events from the start; returns the last state and every action. */
function play(
  events: readonly (RoomGuardEvent | readonly [RoomGuardEvent, number])[],
  from: RoomGuardState = ROOM_GUARD_START,
): { state: RoomGuardState; actions: (RoomGuardAction | null)[] } {
  let state = from;
  const actions: (RoomGuardAction | null)[] = [];
  for (const entry of events) {
    const [event, now] = Array.isArray(entry)
      ? (entry as readonly [RoomGuardEvent, number])
      : [entry as RoomGuardEvent, 0];
    const step = stepRoomGuard(state, event, now);
    state = step.state;
    actions.push(step.action);
  }
  return { state, actions };
}

const ENTER: RoomGuardEvent = { kind: "enter", by: "hand" };
const SHOWN: RoomGuardEvent[] = [ENTER, { kind: "entered" }];

describe("stepRoomGuard: entering and leaving", () => {
  it("opens, shows, plays the way back and closes", () => {
    const r = play([
      ENTER,
      { kind: "entered" },
      { kind: "ask_leave" },
      { kind: "left" },
    ]);
    expect(r.actions).toEqual(["open", null, "play_back", null]);
    expect(r.state).toEqual(ROOM_GUARD_START);
  });

  it("remembers who opened it", () => {
    const r = play([{ kind: "enter", by: "standby" }]);
    expect(r.state.phase).toBe("opening");
    expect(r.state.by).toBe("standby");
  });

  it("does nothing on a second enter", () => {
    const r = play([...SHOWN, { kind: "enter", by: "standby" }]);
    expect(r.actions[2]).toBeNull();
    expect(r.state.by).toBe("hand");
  });

  it("cancels a room that is asked to leave while it opens", () => {
    const r = play([ENTER, { kind: "ask_leave" }]);
    expect(r.actions).toEqual(["open", "cut"]);
    expect(r.state.phase).toBe("closed");
  });

  it("plays the way back once", () => {
    const r = play([...SHOWN, { kind: "ask_leave" }, { kind: "ask_leave" }]);
    expect(r.actions.slice(2)).toEqual(["play_back", null]);
    expect(r.state.phase).toBe("leaving");
  });
});

describe("stepRoomGuard: an approval is never hidden", () => {
  it("refuses to open over a waiting approval, by hand or by standby", () => {
    const waiting: RoomGuardEvent = { kind: "approvals", waiting: 1 };
    expect(play([waiting, ENTER]).actions).toEqual([null, "refuse"]);
    const r = play([waiting, { kind: "enter", by: "standby" }]);
    expect(r.actions[1]).toBe("refuse");
    expect(r.state.phase).toBe("closed");
  });

  it("plays the way back at once when a request arrives", () => {
    const r = play([...SHOWN, { kind: "approvals", waiting: 1 }]);
    expect(r.actions[2]).toBe("play_back");
    expect(r.state.phase).toBe("leaving");
    expect(r.state.approvals).toBe(1);
  });

  it("cancels a room that is still opening", () => {
    const r = play([ENTER, { kind: "approvals", waiting: 2 }]);
    expect(r.actions).toEqual(["open", "cut"]);
    expect(r.state.phase).toBe("closed");
    expect(r.state.approvals).toBe(2);
  });

  it("acts on a count read again after dropped events", () => {
    // No `pending` event was seen; the re-read says one is waiting.
    const r = play([...SHOWN, { kind: "approvals", waiting: 1 }]);
    expect(r.actions[2]).toBe("play_back");
  });

  it("does not play the way back twice for a second request", () => {
    const r = play([
      ...SHOWN,
      { kind: "approvals", waiting: 1 },
      { kind: "approvals", waiting: 2 },
    ]);
    expect(r.actions.slice(2)).toEqual(["play_back", null]);
  });

  it("opens again once nothing is waiting", () => {
    const r = play([
      { kind: "approvals", waiting: 1 },
      ENTER,
      { kind: "approvals", waiting: 0 },
      ENTER,
    ]);
    expect(r.actions).toEqual([null, "refuse", null, "open"]);
  });

  it("reads a count that is not a positive number as none", () => {
    for (const waiting of [Number.NaN, -1, 0]) {
      const r = play([...SHOWN, { kind: "approvals", waiting }]);
      expect(r.actions[2]).toBeNull();
      expect(r.state.approvals).toBe(0);
    }
  });
});

describe("stepRoomGuard: nobody looking", () => {
  it("closes at once, without the move, when the window goes to the tray", () => {
    const r = play([...SHOWN, { kind: "window", window: "hidden" }]);
    expect(r.actions[2]).toBe("cut");
    expect(r.state.phase).toBe("closed");
    expect(r.state.window).toBe("hidden");
  });

  it("refuses to open in a window that is not on screen", () => {
    expect(play([{ kind: "window", window: "hidden" }, ENTER]).actions[1]).toBe(
      "refuse",
    );
    expect(
      play([{ kind: "window", window: "minimized" }, ENTER]).actions[1],
    ).toBe("refuse");
  });

  it("keeps a minimised room five minutes, then closes it", () => {
    const r = play([
      ...SHOWN,
      [{ kind: "window", window: "minimized" }, 1_000],
      [{ kind: "tick" }, 1_000 + ROOM_MINIMIZED_CLOSE_MS - 1],
      [{ kind: "tick" }, 1_000 + ROOM_MINIMIZED_CLOSE_MS],
    ]);
    expect(r.actions.slice(2)).toEqual([null, null, "cut"]);
    expect(r.state.phase).toBe("closed");
    expect(r.state.minimizedAt).toBeNull();
  });

  it("keeps the room when the window comes back in time", () => {
    const r = play([
      ...SHOWN,
      [{ kind: "window", window: "minimized" }, 0],
      [{ kind: "window", window: "shown" }, 60_000],
      [{ kind: "tick" }, ROOM_MINIMIZED_CLOSE_MS + 1],
    ]);
    expect(r.actions.slice(2)).toEqual([null, null, null]);
    expect(r.state.phase).toBe("shown");
  });

  it("counts from the first minimise, not from a repeated event", () => {
    const r = play([
      ...SHOWN,
      [{ kind: "window", window: "minimized" }, 0],
      [{ kind: "window", window: "minimized" }, 200_000],
      [{ kind: "tick" }, ROOM_MINIMIZED_CLOSE_MS],
    ]);
    expect(r.actions[4]).toBe("cut");
  });

  it("keeps the room longer, never shorter, when the clock goes back", () => {
    const r = play([
      ...SHOWN,
      [{ kind: "window", window: "minimized" }, 500_000],
      [{ kind: "tick" }, 100_000],
      [{ kind: "tick" }, 100_000 + ROOM_MINIMIZED_CLOSE_MS - 1],
      [{ kind: "tick" }, 100_000 + ROOM_MINIMIZED_CLOSE_MS],
    ]);
    expect(r.actions.slice(3)).toEqual([null, null, "cut"]);
  });

  it("does nothing on a tick while the room is closed or on screen", () => {
    expect(play([[{ kind: "tick" }, 9e9]]).actions).toEqual([null]);
    expect(play([...SHOWN, [{ kind: "tick" }, 9e9]]).actions[2]).toBeNull();
  });
});

describe("stepRoomGuard: the interface reloads or the room dies", () => {
  it.each(["reload", "dead"] as const)("cuts an open room on %s", (kind) => {
    const r = play([...SHOWN, { kind }]);
    expect(r.actions[2]).toBe("cut");
    expect(r.state.phase).toBe("closed");
    expect(play([{ kind }]).actions).toEqual([null]);
  });
});

describe("roomCoversApp", () => {
  it("is true from opening until the room has left", () => {
    expect(roomCoversApp(ROOM_GUARD_START)).toBe(false);
    expect(roomCoversApp(play([ENTER]).state)).toBe(true);
    expect(roomCoversApp(play(SHOWN).state)).toBe(true);
    expect(roomCoversApp(play([...SHOWN, { kind: "ask_leave" }]).state)).toBe(
      true,
    );
    expect(
      roomCoversApp(
        play([...SHOWN, { kind: "ask_leave" }, { kind: "left" }]).state,
      ),
    ).toBe(false);
  });
});

describe("the interface loading again", () => {
  it("is a navigation of the window's own page to another document", () => {
    expect(
      isInterfaceReload({ isMainFrame: true, isSameDocument: false }),
    ).toBe(true);
  });

  it("is not the room's frame loading, nor the scene's frame inside it", () => {
    expect(
      isInterfaceReload({ isMainFrame: false, isSameDocument: false }),
    ).toBe(false);
  });

  it("is not a step inside the same document", () => {
    expect(isInterfaceReload({ isMainFrame: true, isSameDocument: true })).toBe(
      false,
    );
    expect(
      isInterfaceReload({ isMainFrame: false, isSameDocument: true }),
    ).toBe(false);
  });
});

describe("the window as the guard reads it", () => {
  const live = { destroyed: false, unseen: false };

  it("reads a shown, a minimised and a hidden window", () => {
    expect(roomWindowState({ ...live, visible: true, minimized: false })).toBe(
      "shown",
    );
    expect(roomWindowState({ ...live, visible: true, minimized: true })).toBe(
      "minimized",
    );
    expect(roomWindowState({ ...live, visible: false, minimized: false })).toBe(
      "hidden",
    );
  });

  it("reads a minimised window as minimised though it is reported as not visible", () => {
    // Windows: a minimised window is not visible. Read as hidden, its room
    // was cut at once and §9's five minutes never applied.
    expect(roomWindowState({ ...live, visible: false, minimized: true })).toBe(
      "minimized",
    );
  });

  it("counts an unseen run's window as on screen while it lives", () => {
    const unseen = { visible: false, minimized: false, unseen: true };
    expect(roomWindowState({ ...unseen, destroyed: false })).toBe("shown");
    expect(roomWindowState({ ...unseen, destroyed: true })).toBe("hidden");
  });

  it("reads a destroyed window as hidden whatever else is said", () => {
    expect(
      roomWindowState({
        destroyed: true,
        visible: true,
        minimized: false,
        unseen: false,
      }),
    ).toBe("hidden");
  });
});

describe("nobody looking", () => {
  it("cuts an open room when the screen locks or the machine sleeps", () => {
    const shown = stepRoomGuard(
      { ...ROOM_GUARD_START, phase: "shown", by: "standby" },
      { kind: "away" },
      0,
    );
    expect(shown.action).toBe("cut");
    expect(shown.state.phase).toBe("closed");
    const closed = stepRoomGuard(ROOM_GUARD_START, { kind: "away" }, 0);
    expect(closed.action).toBeNull();
    expect(closed.state).toEqual(ROOM_GUARD_START);
  });
});
