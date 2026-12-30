import { describe, expect, it } from "vitest";
import {
  ROOM_SCENE_ASK_WATCH_MS,
  ROOM_SCENE_LET_GO_MS,
  ROOM_SCENE_LETTING_WATCH_MS,
  ROOM_SCENE_MEMORY_LINE_BYTES,
  ROOM_SCENE_START,
  ROOM_SCENE_WAKE_WAIT_MS,
  type RoomSceneEvent,
  type RoomSceneFacts,
  type RoomSceneState,
  roomSceneMay,
  stepRoomScene,
} from "./room-scene.js";

const HAND: RoomSceneFacts = {
  shown: true,
  by: "hand",
  form: "live",
  still: false,
  memoryFree: true,
};
const GB = 1024 ** 3;

/** Plays events from the start; each is `[event, at, facts?]`. */
function play(
  events: readonly (readonly [RoomSceneEvent, number, RoomSceneFacts?])[],
  from: RoomSceneState = ROOM_SCENE_START,
) {
  let state = from;
  const actions: (string | null)[] = [];
  for (const [event, at, facts] of events) {
    const next = stepRoomScene(state, event, facts ?? HAND, at);
    state = next.state;
    actions.push(next.action);
  }
  return { state, actions };
}

const page = (state: string): RoomSceneEvent => ({ kind: "page", state });
const tick = (memoryBytes: number | null = null): RoomSceneEvent => ({
  kind: "tick",
  memoryBytes,
});

describe("the touchable scene's keeper (ADR 0090 §6, §9)", () => {
  it("builds at once when the room is entered by hand in the touchable form", () => {
    const r = play([[{ kind: "entered" }, 1000]]);
    expect(r.actions).toEqual(["build"]);
    expect(r.state.phase).toBe("asked");
  });

  it.each([
    ["by standby", { ...HAND, by: "standby" as const }],
    ["in the rest view", { ...HAND, form: "rest" as const }],
    ["in the picture-only form", { ...HAND, form: "flat" as const }],
    ["still", { ...HAND, still: true }],
    ["not shown", { ...HAND, shown: false }],
  ])("builds nothing when the room is entered %s", (_, facts) => {
    expect(roomSceneMay(facts)).toBe(false);
    const r = play([
      [{ kind: "entered" }, 1000, facts],
      [{ kind: "press" }, 2000, facts],
      [{ kind: "due" }, 3000, facts],
      [tick(), 9000, facts],
    ]);
    expect(r.actions).toEqual([null, null, null, null]);
    expect(r.state.phase).toBe("none");
  });

  it("follows the page: building, then touch", () => {
    const r = play([
      [{ kind: "entered" }, 1000],
      [page("building"), 1100],
      [page("touch"), 7000],
    ]);
    expect(r.state).toMatchObject({ phase: "touch", pressedAt: 7000 });
  });

  it("keeps a build that was asked for when the rest view speaks first", () => {
    const r = play([
      [{ kind: "entered" }, 1000],
      [page("rest"), 1050],
    ]);
    expect(r.state.phase).toBe("asked");
  });

  it("lets the scene go after the minutes without a press, counted from the hand-over", () => {
    const at = 7000 + ROOM_SCENE_LET_GO_MS;
    const r = play([
      [{ kind: "entered" }, 1000],
      [page("building"), 1100],
      [page("touch"), 7000],
      [tick(), at - 1],
      [tick(), at],
    ]);
    expect(r.actions.slice(3)).toEqual([null, "letgo"]);
    expect(r.state.phase).toBe("letting");
  });

  it("a press starts the minutes again", () => {
    const r = play([
      [{ kind: "entered" }, 1000],
      [page("touch"), 7000],
      [{ kind: "press" }, 100_000],
      [tick(), 7000 + ROOM_SCENE_LET_GO_MS],
      [tick(), 100_000 + ROOM_SCENE_LET_GO_MS],
    ]);
    expect(r.actions.slice(2)).toEqual([null, null, "letgo"]);
  });

  it("is the rest view again once the page has let go, and a press builds after the wait", () => {
    const r = play([
      [{ kind: "entered" }, 1000],
      [page("touch"), 7000],
      [tick(), 7000 + ROOM_SCENE_LET_GO_MS],
      [page("letgo"), 200_000],
      [page("rest"), 200_400],
      [{ kind: "press" }, 300_000],
      [{ kind: "press" }, 300_100],
      [{ kind: "due" }, 300_000 + ROOM_SCENE_WAKE_WAIT_MS],
    ]);
    expect(r.actions.slice(3)).toEqual([null, null, "wait", null, "build"]);
    expect(r.state).toMatchObject({ phase: "asked", wakeAt: null });
  });

  it("builds on the tick when the call back never came", () => {
    const r = play([
      [{ kind: "press" }, 1000],
      [tick(), 1000 + ROOM_SCENE_WAKE_WAIT_MS],
    ]);
    expect(r.actions).toEqual(["wait", "build"]);
  });

  it("a press builds nothing while too little memory is free, and a later one asks again", () => {
    const short = { ...HAND, memoryFree: false };
    const r = play([
      [{ kind: "press" }, 1000, short],
      [{ kind: "due" }, 1600, short],
      [{ kind: "press" }, 5000, short],
      [tick(), 9000, short],
      [{ kind: "press" }, 20_000],
      [{ kind: "due" }, 20_600],
    ]);
    expect(r.actions).toEqual(["wait", null, "wait", null, "wait", "build"]);
  });

  it("does not read the free memory at the move's end: the scene is being built from it", () => {
    const short = { ...HAND, memoryFree: false };
    expect(play([[{ kind: "entered" }, 1000, short]]).actions).toEqual([
      "build",
    ]);
  });

  it("does not build when the press was the way back: the room is no longer shown at the due time", () => {
    const leaving = { ...HAND, shown: false };
    const r = play([
      [{ kind: "press" }, 1000],
      [{ kind: "due" }, 1600, leaving],
      [{ kind: "due" }, 1700],
    ]);
    expect(r.actions).toEqual(["wait", null, null]);
    expect(r.state).toMatchObject({ phase: "none", wakeAt: null });
  });

  it("lets the scene go for the run past the memory line, building or shown", () => {
    const over = ROOM_SCENE_MEMORY_LINE_BYTES + 1;
    const building = play([
      [{ kind: "entered" }, 1000],
      [page("building"), 1100],
      [tick(ROOM_SCENE_MEMORY_LINE_BYTES), 2000],
      [tick(over), 3000],
    ]);
    expect(building.actions.slice(2)).toEqual([null, "over_line"]);
    const shown = play([
      [{ kind: "entered" }, 1000],
      [page("touch"), 7000],
      [tick(over), 8000],
    ]);
    expect(shown.actions[2]).toBe("over_line");
    expect(shown.state.phase).toBe("letting");
  });

  it("reads no memory line while no scene is loaded", () => {
    const r = play([[tick(64 * GB), 1000]]);
    expect(r.actions).toEqual([null]);
  });

  it("takes its line and its minutes from the limits it is given", () => {
    let state = play([
      [{ kind: "entered" }, 1000],
      [page("touch"), 2000],
    ]).state;
    const limits = { letGoMs: 5000, lineBytes: 2 * GB };
    expect(stepRoomScene(state, tick(3 * GB), HAND, 2500, limits).action).toBe(
      "over_line",
    );
    state = stepRoomScene(state, tick(GB), HAND, 6999, limits).state;
    expect(stepRoomScene(state, tick(GB), HAND, 7000, limits).action).toBe(
      "letgo",
    );
  });

  it("forgets a build the page never answered, and one it refused", () => {
    const silent = play([
      [{ kind: "entered" }, 1000],
      [tick(), 1000 + ROOM_SCENE_ASK_WATCH_MS - 1],
      [tick(), 1000 + ROOM_SCENE_ASK_WATCH_MS],
    ]);
    expect(silent.state.phase).toBe("none");
    const refused = play([
      [{ kind: "entered" }, 1000],
      [page("refused"), 1200],
    ]);
    expect(refused.state.phase).toBe("none");
  });

  it("forgets a let-go the page never answered", () => {
    const r = play([
      [{ kind: "entered" }, 1000],
      [page("touch"), 2000],
      [tick(), 2000 + ROOM_SCENE_LET_GO_MS],
      [tick(), 2000 + ROOM_SCENE_LET_GO_MS + ROOM_SCENE_LETTING_WATCH_MS],
    ]);
    expect(r.state.phase).toBe("none");
  });

  it.each([
    "still",
    "flat",
    "fallback",
    "failed",
  ])("has no scene once the page says %s, and drops a press that waited", (word) => {
    const r = play([
      [{ kind: "press" }, 1000],
      [page(word), 1100],
      [{ kind: "due" }, 1600],
    ]);
    expect(r.actions).toEqual(["wait", null, null]);
    expect(r.state).toMatchObject({ phase: "none", wakeAt: null });
  });

  it("asks for nothing at the move's end when the page began the build during the move", () => {
    const moving = { ...HAND, shown: false };
    const r = play([
      [page("rest"), 500, moving],
      [page("building"), 900, moving],
      [tick(), 2000, moving],
      [{ kind: "entered" }, 3500],
      [page("touch"), 4000],
    ]);
    expect(r.actions).toEqual([null, null, null, null, null]);
    expect(r.state).toMatchObject({ phase: "touch", pressedAt: 4000 });
  });

  it("asks for no second build while one is asked, built or shown", () => {
    for (const word of ["building", "touch"]) {
      const r = play([
        [{ kind: "entered" }, 1000],
        [page(word), 1100],
        [{ kind: "entered" }, 1200],
        [{ kind: "press" }, 1300],
        [{ kind: "due" }, 2000],
      ]);
      expect(r.actions).toEqual(["build", null, null, null, null]);
    }
  });
});
