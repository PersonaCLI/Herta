import { describe, expect, it } from "vitest";
import {
  ROOM_IDLE,
  ROOM_PING_EVERY_MS,
  ROOM_PONG_DEAD_MS,
  ROOM_TICK_COUNTED_MAX_MS,
  ROOM_WATCH_MS,
  type RoomEffect,
  type RoomEvent,
  type RoomOpen,
  type RoomState,
  stepRoom,
} from "./room-machine.js";

const OPEN: RoomOpen = {
  by: "hand",
  form: "live",
  config: { params: { stage: "rest" } },
  host: { hidden: false },
  picture: new Uint8Array([1, 2, 3]),
};

/** Run events from a state; the state and every effect, in order. */
function play(
  events: readonly RoomEvent[],
  from: RoomState = ROOM_IDLE,
): { state: RoomState; effects: RoomEffect[] } {
  let state = from;
  const effects: RoomEffect[] = [];
  for (const e of events) {
    const step = stepRoom(state, e);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

const report = (m: Record<string, unknown>): RoomEvent => ({
  type: "report",
  m,
});
const tick = (ms: number, hidden = false): RoomEvent => ({
  type: "tick",
  ms,
  hidden,
});

/** Up to a frame mounted and the door's port passed: `enter` sent. */
const TO_ENTER: RoomEvent[] = [
  { type: "ask" },
  { type: "enter_answer", ok: true },
  { type: "open", open: OPEN },
  { type: "hello" },
  { type: "hello_answer", ok: true },
  { type: "port", port: "P" },
];
const TO_SHOWN: RoomEvent[] = [
  ...TO_ENTER,
  report({ kind: "state", state: "rest" }),
  report({ kind: "screen", what: "laid" }),
  { type: "go_due" },
  report({ kind: "screen", what: "entered", frames: 300 }),
];

describe("the room's order by hand (ADR 0090; amendment 2026-12-18, 4)", () => {
  it("asks main, mounts on open, says hello, passes the port, then sends enter", () => {
    const asked = play([{ type: "ask" }]);
    expect(asked.state.phase).toBe("asking");
    expect(asked.effects).toEqual([{ do: "enter" }]);

    const opened = play(
      [
        { type: "enter_answer", ok: true },
        { type: "open", open: OPEN },
      ],
      asked.state,
    );
    expect(opened.state.phase).toBe("opening");
    expect(opened.state.visit).toBe(1);
    expect(opened.state.watch).toEqual({
      kind: "hello",
      left: ROOM_WATCH_MS.hello,
    });
    expect(opened.effects).toEqual([]);

    const hello = play([{ type: "hello" }], opened.state);
    expect(hello.effects).toEqual([{ do: "door_hello" }]);
    expect(hello.state.watch).toBeNull();
    // A second hello is not a second call.
    expect(play([{ type: "hello" }], hello.state).effects).toEqual([]);

    // The port may come before or after main's answer; enter goes once both are in.
    const portFirst = play(
      [
        { type: "port", port: "P" },
        { type: "hello_answer", ok: true },
      ],
      hello.state,
    );
    const answerFirst = play(
      [
        { type: "hello_answer", ok: true },
        { type: "port", port: "P" },
      ],
      hello.state,
    );
    for (const r of [portFirst, answerFirst]) {
      expect(r.effects).toContainEqual({ do: "pass_port", port: "P" });
      expect(r.effects.filter((e) => e.do === "send")).toEqual([
        { do: "send", m: { kind: "enter", picture: OPEN.picture } },
      ]);
      expect(r.state.watch).toEqual({ kind: "laid", left: ROOM_WATCH_MS.laid });
    }
    // The port is passed once.
    expect(
      play([{ type: "port", port: "Q" }], portFirst.state).effects,
    ).toEqual([]);
  });

  it("answers the door's two questions from main's open", () => {
    const { state } = play(TO_ENTER);
    expect(
      stepRoom(state, { type: "door_ask", id: 1, what: "config" }).effects,
    ).toEqual([{ do: "answer", id: 1, v: OPEN.config }]);
    expect(
      stepRoom(state, { type: "door_ask", id: 2, what: "host" }).effects,
    ).toEqual([{ do: "answer", id: 2, v: OPEN.host }]);
    expect(
      stepRoom(state, { type: "door_ask", id: 3, what: "secrets" }).effects,
    ).toEqual([]);
    expect(
      stepRoom(ROOM_IDLE, { type: "door_ask", id: 1, what: "config" }).effects,
    ).toEqual([]);
  });

  it("passes every report to main, and sends leaveon after the first", () => {
    const { state } = play(TO_ENTER);
    const first = stepRoom(state, report({ kind: "state", state: "rest" }));
    expect(first.effects).toEqual([
      { do: "report", m: { kind: "state", state: "rest" } },
      { do: "send", m: { kind: "leaveon", on: "escape" } },
    ]);
    const second = stepRoom(
      first.state,
      report({ kind: "state", state: "still" }),
    );
    expect(second.effects).toEqual([
      { do: "report", m: { kind: "state", state: "still" } },
    ]);
  });

  it("reveals on laid, sends go on the next frame, and breathes once entered", () => {
    const { state } = play([
      ...TO_ENTER,
      report({ kind: "state", state: "rest" }),
    ]);
    const laid = stepRoom(state, report({ kind: "screen", what: "laid" }));
    expect(laid.state.phase).toBe("laid");
    expect(laid.effects).toEqual([
      { do: "report", m: { kind: "screen", what: "laid" } },
      { do: "reveal" },
      { do: "go_next_frame" },
    ]);
    const go = stepRoom(laid.state, { type: "go_due" });
    expect(go.state.phase).toBe("entering");
    expect(go.effects).toEqual([{ do: "send", m: { kind: "go" } }]);
    expect(go.state.watch).toEqual({
      kind: "entered",
      left: ROOM_WATCH_MS.entered,
    });
    // The timer's go after the frame's is nothing.
    expect(stepRoom(go.state, { type: "go_due" }).effects).toEqual([]);
    const entered = stepRoom(
      go.state,
      report({ kind: "screen", what: "entered" }),
    );
    expect(entered.state.phase).toBe("shown");
    expect(entered.state.watch).toBeNull();
    expect(entered.effects).toContainEqual({ do: "breathe" });
  });

  it("plays back on main's word, cross-fades on left, and tells main the frame is gone", () => {
    const { state } = play(TO_SHOWN);
    const back = stepRoom(state, { type: "play_back" });
    expect(back.state.phase).toBe("leaving");
    expect(back.effects).toEqual([{ do: "send", m: { kind: "leave" } }]);
    expect(back.state.watch).toEqual({
      kind: "left",
      left: ROOM_WATCH_MS.left,
    });
    const left = stepRoom(back.state, report({ kind: "screen", what: "left" }));
    expect(left.state.phase).toBe("fading");
    expect(left.effects).toContainEqual({ do: "fade" });
    const done = stepRoom(left.state, { type: "fade_done" });
    expect(done.state).toEqual({ ...ROOM_IDLE, visit: 1 });
    expect(done.effects).toEqual([{ do: "restore_focus" }, { do: "left" }]);
  });

  it("asks main to leave by its own ways, and lets main decide", () => {
    const shown = play(TO_SHOWN).state;
    expect(stepRoom(shown, { type: "leave_asked" }).effects).toEqual([
      { do: "ask_leave" },
    ]);
    const opening = play(TO_ENTER).state;
    expect(stepRoom(opening, { type: "leave_asked" }).effects).toEqual([
      { do: "ask_leave" },
    ]);
    expect(stepRoom(ROOM_IDLE, { type: "leave_asked" }).effects).toEqual([]);
    const leaving = stepRoom(shown, { type: "play_back" }).state;
    expect(stepRoom(leaving, { type: "leave_asked" }).effects).toEqual([]);
  });

  it("remembers the way back when the Trailblazer came back by the monitor", () => {
    const shown = play(TO_SHOWN).state;
    const pointer = stepRoom(
      shown,
      report({ kind: "screen", what: "ask leave", via: "pointer" }),
    );
    expect(pointer.effects).toEqual([
      {
        do: "report",
        m: { kind: "screen", what: "ask leave", via: "pointer" },
      },
      { do: "remember_way_back" },
    ]);
    // Escape in the frame is the page's report alone: passed on, not acted on twice.
    const key = stepRoom(
      shown,
      report({ kind: "screen", what: "ask leave", via: "key" }),
    );
    expect(key.effects).toEqual([
      { do: "report", m: { kind: "screen", what: "ask leave", via: "key" } },
    ]);
    expect(key.state).toEqual(shown);
  });

  it("acts on the door's keys only while the frame is revealed", () => {
    const shown = play(TO_SHOWN).state;
    expect(stepRoom(shown, { type: "key", action: "leave" }).effects).toEqual([
      { do: "ask_leave" },
    ]);
    expect(
      stepRoom(shown, { type: "key", action: "shortcuts" }).effects,
    ).toEqual([{ do: "show_shortcuts" }]);
    const opening = play(TO_ENTER).state;
    expect(stepRoom(opening, { type: "key", action: "leave" }).effects).toEqual(
      [],
    );
  });
});

describe("the room refused, cut or failing", () => {
  it("goes back to idle when main refuses the entry", () => {
    const r = play([{ type: "ask" }, { type: "enter_answer", ok: false }]);
    expect(r.state.phase).toBe("idle");
    expect(r.effects).toEqual([
      { do: "enter" },
      { do: "tell_failed", shown: false },
    ]);
    // A second ask while one is in flight is nothing.
    expect(
      stepRoom(play([{ type: "ask" }]).state, { type: "ask" }).effects,
    ).toEqual([]);
  });

  it("removes the frame at once on main's cut, opening or shown, and says so once", () => {
    for (const events of [TO_ENTER, TO_SHOWN]) {
      const r = stepRoom(play(events).state, { type: "cut" });
      expect(r.state.phase).toBe("idle");
      expect(r.effects).toEqual([{ do: "restore_focus" }, { do: "left" }]);
    }
    // While asking there is no frame and no focus to give back.
    const asking = stepRoom(play([{ type: "ask" }]).state, { type: "cut" });
    expect(asking.effects).toEqual([{ do: "left" }]);
    // A cut for a room already gone (after the watch's dead) is nothing.
    expect(stepRoom(ROOM_IDLE, { type: "cut" }).effects).toEqual([]);
    expect(stepRoom(ROOM_IDLE, { type: "cut", failed: true }).effects).toEqual(
      [],
    );
  });

  it("says that the room failed where main's cut says so: could not open, or gone from the screen", () => {
    const told = (events: RoomEvent[]) =>
      stepRoom(play(events).state, { type: "cut", failed: true }).effects.at(
        -1,
      );
    expect(told(TO_ENTER)).toEqual({ do: "tell_failed", shown: false });
    // The move had begun and never ended: it was never entered.
    expect(told(TO_SHOWN.slice(0, -1))).toEqual({
      do: "tell_failed",
      shown: false,
    });
    expect(told(TO_SHOWN)).toEqual({ do: "tell_failed", shown: true });
    expect(told([...TO_SHOWN, { type: "play_back" }])).toEqual({
      do: "tell_failed",
      shown: true,
    });
  });

  it("closes with a cut when Settings turns the room off", () => {
    const r = stepRoom(play(TO_SHOWN).state, { type: "off" });
    expect(r.state.phase).toBe("idle");
    expect(r.effects).toEqual([{ do: "restore_focus" }, { do: "left" }]);
  });

  it("tells main the frame is gone when an open nobody asked for comes", () => {
    expect(stepRoom(ROOM_IDLE, { type: "open", open: OPEN }).effects).toEqual([
      { do: "left" },
    ]);
  });

  it("cuts when main has no port for the door", () => {
    const { state } = play([
      { type: "ask" },
      { type: "open", open: OPEN },
      { type: "hello" },
    ]);
    const r = stepRoom(state, { type: "hello_answer", ok: false });
    expect(r.state.phase).toBe("idle");
    expect(r.effects).toEqual([
      { do: "restore_focus" },
      { do: "left" },
      { do: "tell_failed", shown: false },
    ]);
  });

  it("passes the data worker's death to the page, which drops a form itself", () => {
    const r = stepRoom(play(TO_SHOWN).state, { type: "data_gone", code: 9 });
    expect(r.state.phase).toBe("shown");
    expect(r.effects).toEqual([
      { do: "send", m: { kind: "dw-gone", code: 9 } },
    ]);
    expect(stepRoom(ROOM_IDLE, { type: "data_gone", code: 9 }).effects).toEqual(
      [],
    );
  });

  it("leaves a page failure to main, which cuts; a closed room or a refused move cuts here", () => {
    const shown = play(TO_SHOWN).state;
    const failed = stepRoom(shown, report({ kind: "failed", why: "x" }));
    expect(failed.state).toEqual(shown);
    expect(failed.effects).toEqual([
      { do: "report", m: { kind: "failed", why: "x" } },
    ]);
    const closed = stepRoom(shown, report({ kind: "closed" }));
    expect(closed.state.phase).toBe("idle");
    expect(closed.effects.slice(1)).toEqual([
      { do: "restore_focus" },
      { do: "left" },
    ]);
    const entering = stepRoom(
      play(TO_SHOWN.slice(0, -1)).state,
      report({ kind: "screen", what: "refused", why: "go" }),
    );
    expect(entering.state.phase).toBe("idle");
    expect(entering.effects.slice(1)).toEqual([
      { do: "restore_focus" },
      { do: "dead" },
      { do: "tell_failed", shown: false },
    ]);
    // A refused breathe in a shown room is not a dead room.
    expect(
      stepRoom(shown, report({ kind: "screen", what: "refused" })).state.phase,
    ).toBe("shown");
  });
});

describe("the watch (ADR 0090 §3)", () => {
  /** The state just before each bound, and the bound itself. */
  const cases: [string, RoomEvent[], number][] = [
    [
      "mounted to hello",
      [{ type: "ask" }, { type: "open", open: OPEN }],
      ROOM_WATCH_MS.hello,
    ],
    ["enter to laid", TO_ENTER, ROOM_WATCH_MS.laid],
    [
      "go to entered",
      [
        ...TO_ENTER,
        report({ kind: "screen", what: "laid" }),
        { type: "go_due" },
      ],
      ROOM_WATCH_MS.entered,
    ],
    ["leave to left", [...TO_SHOWN, { type: "play_back" }], ROOM_WATCH_MS.left],
  ];

  it("holds the bounds the brief gives", () => {
    expect(ROOM_WATCH_MS).toEqual({
      hello: 10_000,
      laid: 15_000,
      entered: 20_000,
      left: 6_000,
    });
    expect(ROOM_PING_EVERY_MS).toBe(2_000);
    expect(ROOM_PONG_DEAD_MS).toBe(10_000);
  });

  for (const [name, events, bound] of cases) {
    it(`cuts and calls the room dead past ${name}, not before`, () => {
      const { state } = play(events);
      // Pongs keep the heartbeat alive, so only the bound can fire.
      let s = state;
      let effects: RoomEffect[] = [];
      for (let t = 0; t < bound - 500; t += 500) {
        const step = stepRoom(s, tick(500));
        s = stepRoom(step.state, { type: "pong", n: 1 }).state;
        effects = [...effects, ...step.effects];
      }
      expect(s.phase).toBe(state.phase);
      expect(effects.filter((e) => e.do === "dead")).toEqual([]);
      const past = stepRoom(s, tick(600));
      expect(past.state.phase).toBe("idle");
      expect(past.effects).toEqual([
        { do: "restore_focus" },
        { do: "dead" },
        { do: "tell_failed", shown: name === "leave to left" },
      ]);
    });
  }

  it("counts no miss while the document is hidden", () => {
    const { state } = play([{ type: "ask" }, { type: "open", open: OPEN }]);
    const hidden = play(
      Array.from({ length: 100 }, () => tick(1_000, true)),
      state,
    );
    expect(hidden.state.phase).toBe("opening");
    expect(hidden.state.watch).toEqual({
      kind: "hello",
      left: ROOM_WATCH_MS.hello,
    });
    const shown = play(TO_SHOWN).state;
    const quiet = play(
      Array.from({ length: 60 }, () => tick(1_000, true)),
      shown,
    );
    expect(quiet.state.phase).toBe("shown");
    expect(quiet.effects.filter((e) => e.do === "dead")).toEqual([]);
  });

  it("pings every 2 s once hello has come, and is dead after 10 s with no pong", () => {
    const before = play([{ type: "ask" }, { type: "open", open: OPEN }]).state;
    expect(stepRoom(before, tick(2_500)).effects).toEqual([]);
    const shown = play(TO_SHOWN).state;
    const r = play([tick(1_000), tick(1_000), tick(1_000), tick(1_000)], shown);
    expect(r.effects).toEqual([
      { do: "ping", n: 1 },
      { do: "ping", n: 2 },
    ]);
    const answered = play(
      [
        ...Array.from({ length: 9 }, () => tick(1_000)),
        { type: "pong", n: 4 },
        ...Array.from({ length: 9 }, () => tick(1_000)),
      ],
      shown,
    );
    expect(answered.state.phase).toBe("shown");
    const silent = play(
      Array.from({ length: 11 }, () => tick(1_000)),
      shown,
    );
    expect(silent.state.phase).toBe("idle");
    expect(silent.effects.slice(-2)).toEqual([
      { do: "dead" },
      { do: "tell_failed", shown: true },
    ]);
  });

  it("counts a late tick as one second at most: a window covered and seen again keeps its room", () => {
    expect(ROOM_TICK_COUNTED_MAX_MS).toBe(1_000);
    const shown = play(TO_SHOWN).state;
    // Covered for two minutes: the slowed timer ticks once a minute, the
    // document hidden. Seen again, the next tick carries 45 s.
    const back = play(
      [tick(60_000, true), tick(60_000, true), tick(45_000)],
      shown,
    );
    expect(back.state.phase).toBe("shown");
    expect(back.effects.filter((e) => e.do === "dead")).toEqual([]);
    expect(back.state.sincePong).toBe(1_000);
    // It pings at once, and the answer clears the count.
    expect(back.effects.at(-1)).toMatchObject({ do: "ping" });
    expect(
      stepRoom(back.state, { type: "pong", n: back.state.pingN }).state
        .sincePong,
    ).toBe(0);
    // A room that is in fact gone is still called dead: ten seconds of
    // ticks with no answer.
    const silent = play(
      Array.from({ length: 10 }, () => tick(1_000)),
      back.state,
    );
    expect(silent.state.phase).toBe("idle");
    expect(silent.effects.slice(-2)).toEqual([
      { do: "dead" },
      { do: "tell_failed", shown: true },
    ]);
  });

  it("counts a late tick as one second of a bound too", () => {
    const { state } = play([{ type: "ask" }, { type: "open", open: OPEN }]);
    const late = stepRoom(state, tick(120_000));
    expect(late.state.phase).toBe("opening");
    expect(late.state.watch).toEqual({
      kind: "hello",
      left: ROOM_WATCH_MS.hello - 1_000,
    });
  });

  it("stops watching once the frame is fading or gone", () => {
    const fading = play([
      ...TO_SHOWN,
      { type: "play_back" },
      report({ kind: "screen", what: "left" }),
    ]).state;
    expect(
      play(
        Array.from({ length: 30 }, () => tick(1_000)),
        fading,
      ).state.phase,
    ).toBe("fading");
    expect(stepRoom(ROOM_IDLE, tick(60_000)).effects).toEqual([]);
  });
});

describe("the room's order by standby (ADR 0090 §7)", () => {
  const BY_STANDBY: RoomOpen = { ...OPEN, by: "standby" };
  const STANDBY_TO_ENTER: RoomEvent[] = [
    { type: "open", open: BY_STANDBY, clear: true },
    { type: "hello" },
    { type: "hello_answer", ok: true },
    { type: "port", port: "P" },
  ];
  const STANDBY_TO_SHOWN: RoomEvent[] = [
    ...STANDBY_TO_ENTER,
    report({ kind: "state", state: "rest" }),
    report({ kind: "screen", what: "laid" }),
    { type: "go_due" },
    report({ kind: "screen", what: "entered", frames: 300 }),
  ];

  it("mounts on main's open with nothing asked here, when the interface has nothing against it", () => {
    const r = play([{ type: "open", open: BY_STANDBY, clear: true }]);
    expect(r.state.phase).toBe("opening");
    expect(r.state.visit).toBe(1);
    expect(r.state.watch).toEqual({ kind: "hello", left: ROOM_WATCH_MS.hello });
    expect(r.effects).toEqual([]);
    expect(play(STANDBY_TO_SHOWN).state.phase).toBe("shown");
  });

  it("tells main the frame is gone when the interface has something against it", () => {
    for (const clear of [false, undefined]) {
      const r = play([{ type: "open", open: BY_STANDBY, clear }]);
      expect(r.state.phase).toBe("idle");
      expect(r.effects).toEqual([{ do: "left" }]);
    }
  });

  it("tells nobody that it failed: nobody asked for it", () => {
    for (const events of [STANDBY_TO_ENTER, STANDBY_TO_SHOWN]) {
      const r = stepRoom(play(events).state, { type: "cut", failed: true });
      expect(r.state.phase).toBe("idle");
      expect(r.effects).toEqual([{ do: "restore_focus" }, { do: "left" }]);
    }
  });

  it("takes no unasked open by hand, however clear", () => {
    const r = play([{ type: "open", open: OPEN, clear: true }]);
    expect(r.state.phase).toBe("idle");
    expect(r.effects).toEqual([{ do: "left" }]);
  });

  it("takes standby's open when the Trailblazer asked at the same moment", () => {
    const r = play([
      { type: "ask" },
      { type: "open", open: BY_STANDBY },
      { type: "enter_answer", ok: false },
    ]);
    expect(r.state.phase).toBe("opening");
    expect(r.state.open?.by).toBe("standby");
  });

  it("makes any key the way back", () => {
    const { state } = play(STANDBY_TO_ENTER);
    expect(
      stepRoom(state, report({ kind: "state", state: "rest" })).effects,
    ).toEqual([
      { do: "report", m: { kind: "state", state: "rest" } },
      { do: "send", m: { kind: "leaveon", on: "anykey" } },
    ]);
  });

  it("does nothing with a key the door tells: the page asks to leave by itself, and no sheet opens", () => {
    const { state } = play(STANDBY_TO_SHOWN);
    for (const action of ["leave", "shortcuts"] as const) {
      const r = stepRoom(state, { type: "key", action });
      expect(r.effects).toEqual([]);
      expect(r.state).toBe(state);
    }
    // The page's own report reaches main, which plays the way back.
    expect(
      stepRoom(state, report({ kind: "screen", what: "ask leave", via: "key" }))
        .effects,
    ).toEqual([
      { do: "report", m: { kind: "screen", what: "ask leave", via: "key" } },
    ]);
  });
});

describe("standby's rest", () => {
  it("passes main's still on to the page while the frame is mounted", () => {
    const { state } = play(TO_SHOWN);
    for (const on of [true, false]) {
      expect(stepRoom(state, { type: "still", on }).effects).toEqual([
        { do: "send", m: { kind: "still", on } },
      ]);
    }
    expect(stepRoom(ROOM_IDLE, { type: "still", on: true }).effects).toEqual(
      [],
    );
  });
});

describe("what the Trailblazer is owed (ADR 0090 §8)", () => {
  it("lights the monitor of a shown room, and of no other", () => {
    expect(stepRoom(play(TO_SHOWN).state, { type: "glow" }).effects).toEqual([
      { do: "send", m: { kind: "breathe", on: true } },
    ]);
    const leaving = stepRoom(play(TO_SHOWN).state, { type: "play_back" });
    for (const state of [ROOM_IDLE, play(TO_ENTER).state, leaving.state])
      expect(stepRoom(state, { type: "glow" })).toEqual({ state, effects: [] });
  });
});

describe("the touchable scene (ADR 0090 §6)", () => {
  it("passes main's build and let-go on to the page while the frame is mounted", () => {
    const { state } = play(TO_SHOWN);
    for (const what of ["build", "letgo"] as const) {
      const step = stepRoom(state, { type: "scene", do: what });
      expect(step.effects).toEqual([{ do: "send", m: { kind: what } }]);
      expect(step.state).toBe(state);
    }
    expect(stepRoom(ROOM_IDLE, { type: "scene", do: "build" }).effects).toEqual(
      [],
    );
  });

  it("ends the scene at once by the page's word for a form lower", () => {
    const { state } = play(TO_SHOWN);
    expect(stepRoom(state, { type: "scene", do: "drop" }).effects).toEqual([
      { do: "send", m: { kind: "form", form: "rest" } },
    ]);
  });
});
