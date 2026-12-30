import { describe, expect, it } from "vitest";
import type { RoomDataHost } from "./room-data-host.js";
import {
  LIVE_FREE_MEMORY_OWN_BYTES,
  type RoomAdapterReport,
  type RoomForm,
} from "./room-form.js";
import { ROOM_MINIMIZED_CLOSE_MS } from "./room-guard.js";
import { createRoomHost, type RoomHostEvent } from "./room-host.js";
import {
  ROOM_SCENE_LET_GO_MS,
  ROOM_SCENE_MEMORY_LINE_BYTES,
  ROOM_SCENE_WAKE_WAIT_MS,
} from "./room-scene.js";

const GB = 1024 ** 3;
const NEEDS = {
  rest: { features: [], limits: {} },
  live: { features: ["float32-filterable"], limits: { maxBufferSize: 1000 } },
};
const STRONG: RoomAdapterReport = {
  isFallback: false,
  features: ["float32-filterable"],
  limits: { maxBufferSize: 4000 },
  vendor: "nvidia",
};
const WEAK: RoomAdapterReport = {
  isFallback: false,
  features: [],
  limits: {},
  vendor: "nvidia",
};

interface FakeData extends RoomDataHost<string> {
  die(code: number): void;
  stopped: number;
  ports: number;
}

function setup(
  over: {
    memory?: number;
    platform?: string;
    choice?: RoomForm | "off";
    dataPresent?: boolean;
    dataFails?: boolean;
    capture?: () => Promise<Uint8Array | null>;
  } = {},
) {
  const events: RoomHostEvent[] = [];
  const ports: string[] = [];
  const workers: FakeData[] = [];
  const timers: { ms: number; cb: () => void }[] = [];
  const memory = {
    bytes: (1 * GB) as number | null,
    reads: 0,
    /** The PC's own, free now. */
    free: 16 * GB,
  };
  let clock = 1_000_000;
  const host = createRoomHost<string>({
    platform: over.platform ?? "win32",
    totalMemoryBytes: over.memory ?? 32 * GB,
    freeMemoryBytes: () => memory.free,
    needs: NEEDS,
    hostParams: { restpack: "rtx", warmlist: "rtx" },
    dataPresent: async () => over.dataPresent ?? true,
    choice: () => over.choice ?? "live",
    startData: (onGone) => {
      let alive = !over.dataFails;
      const ready = over.dataFails
        ? Promise.reject(new Error("no start"))
        : Promise.resolve();
      ready.catch(() => undefined);
      const w: FakeData = {
        ready,
        stopped: 0,
        ports: 0,
        get alive() {
          return alive;
        },
        portForPage() {
          if (!alive) throw new Error("not running");
          w.ports += 1;
          return `port-${workers.indexOf(w) + 1}-${w.ports}`;
        },
        stop() {
          w.stopped += 1;
          alive = false;
        },
        die(code) {
          alive = false;
          onGone(code);
        },
      };
      workers.push(w);
      return w;
    },
    capture: over.capture ?? (async () => new Uint8Array([0xff, 0xd8, 0xff])),
    send: (e) => events.push(e),
    sendPort: (p) => ports.push(p),
    now: () => clock,
    today: () => new Date(2026, 11, 18, 21, 30, 0),
    memoryBytes: () => {
      memory.reads += 1;
      return memory.bytes;
    },
    later: (ms, cb) => timers.push({ ms, cb }),
  });
  return {
    host,
    events,
    ports,
    workers,
    timers,
    memory,
    /** What main asked of the touchable scene, in order. */
    scene: () => events.flatMap((e) => (e.type === "scene" ? [e.do] : [])),
    advance: (ms: number) => {
      clock += ms;
    },
    /** The events sent, less the touchable scene's own (`scene()`). */
    types: () => events.map((e) => e.type).filter((t) => t !== "scene"),
  };
}

async function opened(
  s: ReturnType<typeof setup>,
  by: "hand" | "standby" = "hand",
) {
  s.host.adapter(STRONG);
  expect(await s.host.enter(by)).toBe(true);
  s.host.report({ kind: "screen", what: "entered" });
  expect(s.host.state().phase).toBe("shown");
}

describe("the form", () => {
  it("is the touchable scene on a strong adapter with memory to spare", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    expect((await s.host.decision()).form).toBe("live");
  });

  it("is the rest view where the adapter or the memory is short", async () => {
    const weak = setup();
    weak.host.adapter(WEAK);
    expect((await weak.host.decision()).form).toBe("rest");
    const small = setup({ memory: 8 * GB });
    small.host.adapter(STRONG);
    expect((await small.host.decision()).form).toBe("rest");
  });

  it("is the picture alone with no adapter, and nothing with no data or when off", async () => {
    const none = setup();
    expect((await none.host.decision()).form).toBe("flat");
    const noData = setup({ dataPresent: false });
    noData.host.adapter(STRONG);
    expect((await noData.host.decision()).form).toBeNull();
    const off = setup({ choice: "off" });
    off.host.adapter(STRONG);
    expect((await off.host.decision()).form).toBeNull();
    expect(await off.host.enter("hand")).toBe(false);
    expect(off.events).toEqual([]);
    expect(off.workers).toEqual([]);
  });
});

describe("entering", () => {
  it("captures the app, starts the data worker, and asks the interface to open", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    expect(await s.host.enter("hand")).toBe(true);
    expect(s.workers).toHaveLength(1);
    expect(s.events).toHaveLength(1);
    const open = s.events[0];
    expect(open).toMatchObject({
      type: "open",
      by: "hand",
      form: "live",
      host: { eventsDom: true, hidden: false },
    });
    if (open?.type !== "open") throw new Error("not open");
    expect(open.picture).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(open.config.form).toBe("rest");
    expect(open.config.params.tod).toBe("21:30:00");
    expect(open.config.params.restpack).toBe("rtx");
    // By hand in the touchable form the scene is built: its warm-up runs.
    expect("prewarm" in open.config.params).toBe(false);
    expect(open.config.params.flatrate).toBe("1");
    expect(s.host.state().phase).toBe("opening");
  });

  it("asks for no warm-up in a room that builds no scene", async () => {
    const standby = setup();
    standby.host.adapter(STRONG);
    expect(await standby.host.enter("standby")).toBe(true);
    const byItself = standby.events[0];
    if (byItself?.type !== "open") throw new Error("not open");
    expect(byItself.form).toBe("live");
    expect(byItself.config.params.prewarm).toBe("0");

    const still = setup();
    still.host.adapter(STRONG);
    still.host.facts({
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: true,
      pageHidden: false,
    });
    expect(await still.host.enter("hand")).toBe(true);
    const reduced = still.events[0];
    if (reduced?.type !== "open") throw new Error("not open");
    expect(reduced.config.params.prewarm).toBe("0");
  });

  it("opens without a picture when the capture fails", async () => {
    const s = setup({
      capture: async () => {
        throw new Error("no capture");
      },
    });
    s.host.adapter(STRONG);
    expect(await s.host.enter("standby")).toBe(true);
    expect(s.events[0]).toMatchObject({
      type: "open",
      by: "standby",
      picture: null,
    });
  });

  it("is refused over a waiting approval, and in a window nobody can see", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    s.host.approvals(1);
    expect(await s.host.enter("hand")).toBe(false);
    s.host.approvals(0);
    s.host.window("minimized");
    expect(await s.host.enter("standby")).toBe(false);
    s.host.window("hidden");
    expect(await s.host.enter("hand")).toBe(false);
    expect(s.events).toEqual([]);
    expect(s.workers).toEqual([]);
    s.host.window("shown");
    expect(await s.host.enter("hand")).toBe(true);
  });

  it("is refused while the room is open", async () => {
    const s = setup();
    await opened(s);
    expect(await s.host.enter("hand")).toBe(false);
    expect(s.workers).toHaveLength(1);
  });

  it("gives up, and drops the form for this run, when the data worker does not start", async () => {
    const s = setup({ dataFails: true });
    s.host.adapter(STRONG);
    expect(await s.host.enter("hand")).toBe(false);
    expect(s.events).toEqual([]);
    expect(s.host.state().phase).toBe("closed");
    expect(s.workers[0]?.stopped).toBe(1);
    expect((await s.host.decision()).form).toBe("rest");
  });

  it("an approval that arrives while it opens cancels the entry", async () => {
    let release: (v: Uint8Array | null) => void = () => undefined;
    const s = setup({
      capture: () =>
        new Promise((ok) => {
          release = ok;
        }),
    });
    s.host.adapter(STRONG);
    const entering = s.host.enter("hand");
    await Promise.resolve();
    await Promise.resolve();
    s.host.approvals(1);
    release(null);
    expect(await entering).toBe(false);
    expect(s.types()).toEqual(["cut"]);
    expect(s.host.state().phase).toBe("closed");
    expect(s.workers[0]?.stopped).toBe(1);
  });
});

describe("the door", () => {
  it("gets a port to the data worker, one per hello", async () => {
    const s = setup();
    await opened(s);
    expect(await s.host.doorHello()).toBe(true);
    expect(await s.host.doorHello()).toBe(true);
    expect(s.ports).toEqual(["port-1-1", "port-1-2"]);
  });

  it("gets none when no room is open", async () => {
    const s = setup();
    expect(await s.host.doorHello()).toBe(false);
    await opened(s);
    s.host.dead();
    expect(await s.host.doorHello()).toBe(false);
    expect(s.ports).toEqual([]);
  });
});

describe("leaving", () => {
  it("plays the way back when the room's page asks, and closes when it has left", async () => {
    const s = setup();
    await opened(s);
    s.host.report({ kind: "screen", what: "ask leave" });
    expect(s.types()).toEqual(["open", "play_back"]);
    expect(s.host.state().phase).toBe("leaving");
    expect(s.workers[0]?.stopped).toBe(0);
    s.host.report({ kind: "screen", what: "left" });
    expect(s.host.state().phase).toBe("closed");
    expect(s.workers[0]?.stopped).toBe(1);
  });

  it("an approval plays the way back at once", async () => {
    const s = setup();
    await opened(s, "standby");
    s.host.approvals(2);
    expect(s.types()).toEqual(["open", "play_back"]);
  });

  it("a window closed to the tray cuts the room and stops its data worker", async () => {
    const s = setup();
    await opened(s);
    s.host.window("hidden");
    expect(s.events.at(-1)).toEqual({
      type: "cut",
      why: "the window is not on screen",
    });
    expect(s.workers[0]?.stopped).toBe(1);
  });

  it("a minimised window keeps the room five minutes, then cuts it", async () => {
    const s = setup();
    await opened(s);
    s.host.window("minimized");
    s.advance(ROOM_MINIMIZED_CLOSE_MS - 1000);
    s.host.tick();
    expect(s.host.state().phase).toBe("shown");
    s.advance(2000);
    s.host.tick();
    expect(s.events.at(-1)?.type).toBe("cut");
    expect(s.host.state().phase).toBe("closed");
  });

  it("a reload of the interface cuts it", async () => {
    const s = setup();
    await opened(s);
    s.host.reload();
    expect(s.events.at(-1)).toEqual({
      type: "cut",
      why: "the interface reloaded",
    });
  });

  it("can be entered again after it closed, with a data worker of its own", async () => {
    const s = setup();
    await opened(s);
    s.host.askLeave();
    s.host.left();
    expect(await s.host.enter("hand")).toBe(true);
    expect(s.workers).toHaveLength(2);
    expect(await s.host.doorHello()).toBe(true);
    expect(s.ports).toEqual(["port-2-1"]);
  });
});

describe("what the Trailblazer is owed (§8)", () => {
  const glows = (s: ReturnType<typeof setup>) =>
    s.types().filter((t) => t === "glow").length;

  it("glows once in a room that is shown, and not again in the same visit", async () => {
    const s = setup();
    await opened(s);
    s.host.glow();
    s.host.glow();
    expect(s.events.at(-1)).toEqual({ type: "glow" });
    expect(glows(s)).toBe(1);
  });

  it("waits for the way in to have played", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    expect(await s.host.enter("hand")).toBe(true);
    s.host.glow();
    expect(glows(s)).toBe(0);
    s.host.report({ kind: "screen", what: "entered" });
    expect(glows(s)).toBe(1);
    // The page says so once; said again it changes nothing.
    s.host.report({ kind: "screen", what: "entered" });
    expect(glows(s)).toBe(1);
  });

  it("is nothing for a closed room or one on its way out, and is forgotten with the visit", async () => {
    const s = setup();
    s.host.glow();
    await opened(s);
    expect(glows(s)).toBe(0);
    s.host.glow();
    s.host.askLeave();
    s.host.glow();
    expect(glows(s)).toBe(1);
    s.host.left();
    await opened(s);
    expect(glows(s)).toBe(1);
  });
});

describe("the memory that is free", () => {
  it("is read at each entry: the rest view while there is too little, the scene again later", async () => {
    const s = setup();
    s.memory.free = LIVE_FREE_MEMORY_OWN_BYTES - 1;
    await opened(s);
    expect(s.events[0]).toMatchObject({ type: "open", form: "rest" });
    expect(s.scene()).toEqual([]);
    expect((await s.host.decision()).passed).toEqual([
      { form: "live", why: "free_memory" },
    ]);
    s.host.askLeave();
    s.host.left();
    s.memory.free = LIVE_FREE_MEMORY_OWN_BYTES;
    await opened(s);
    expect(s.scene()).toEqual(["build"]);
  });

  it("is read again for the press that wakes a scene let go", async () => {
    const s = setup();
    await opened(s);
    s.host.report({ kind: "state", state: "touch" });
    s.advance(ROOM_SCENE_LET_GO_MS);
    s.host.tick();
    s.host.report({ kind: "state", state: "rest" });
    s.memory.free = LIVE_FREE_MEMORY_OWN_BYTES - 1;
    s.host.press();
    s.advance(ROOM_SCENE_WAKE_WAIT_MS);
    s.timers[0]?.cb();
    expect(s.scene()).toEqual(["build", "letgo"]);
    s.memory.free = LIVE_FREE_MEMORY_OWN_BYTES;
    s.host.press();
    s.advance(ROOM_SCENE_WAKE_WAIT_MS);
    s.timers[1]?.cb();
    expect(s.scene()).toEqual(["build", "letgo", "build"]);
  });
});

describe("failures", () => {
  it("a room that stops answering is cut, and its form is not tried again", async () => {
    const s = setup();
    await opened(s);
    s.host.dead();
    expect(s.events.at(-1)).toEqual({
      type: "cut",
      why: "the room stopped answering",
      failed: true,
    });
    expect((await s.host.decision()).form).toBe("rest");
    expect(await s.host.enter("hand")).toBe(true);
    expect(s.events.at(-1)).toMatchObject({ type: "open", form: "rest" });
  });

  it("the page's own failure does the same, one form at a time", async () => {
    const s = setup();
    await opened(s);
    s.host.report({ kind: "failed", why: "device lost" });
    expect(s.events.at(-1)).toMatchObject({ type: "cut", failed: true });
    expect((await s.host.decision()).form).toBe("rest");
    await opened(s);
    s.host.report({ kind: "screen", what: "failed" });
    expect((await s.host.decision()).form).toBe("flat");
    await opened(s);
    s.host.dead();
    expect((await s.host.decision()).form).toBeNull();
    expect(await s.host.enter("hand")).toBe(false);
  });

  it("the data worker's death is told to the room's page, and drops the form", async () => {
    const s = setup();
    await opened(s);
    s.workers[0]?.die(9);
    expect(s.events.at(-1)).toEqual({ type: "data_gone", code: 9 });
    // The room stays until its page or the interface closes it.
    expect(s.host.state().phase).toBe("shown");
    expect(await s.host.doorHello()).toBe(false);
    expect((await s.host.decision()).form).toBe("rest");
  });

  it("a data worker that dies after its room closed says nothing", async () => {
    const s = setup();
    await opened(s);
    s.host.askLeave();
    s.host.left();
    const n = s.events.length;
    s.workers[0]?.die(1);
    expect(s.events).toHaveLength(n);
    expect((await s.host.decision()).form).toBe("live");
  });

  it("other reports of the page change nothing", async () => {
    const s = setup();
    await opened(s);
    for (const m of [
      { kind: "state", state: "rest" },
      { kind: "screen", what: "laid" },
      { kind: "screen", what: "ready" },
      { kind: "pong", n: 1 },
      { kind: "closed" },
      {},
    ]) {
      s.host.report(m);
    }
    expect(s.types()).toEqual(["open"]);
    expect(s.host.state().phase).toBe("shown");
  });
});

describe("dispose", () => {
  it("stops the data worker and sends nothing", async () => {
    const s = setup();
    await opened(s);
    s.host.dispose();
    expect(s.workers[0]?.stopped).toBe(1);
    expect(s.types()).toEqual(["open"]);
    expect(s.host.state().phase).toBe("closed");
  });
});

describe("standby's rest", () => {
  it("holds the picture of a shown room once, and draws again before the way back", async () => {
    const s = setup();
    await opened(s, "standby");
    s.host.rest();
    s.host.rest();
    expect(s.events.filter((e) => e.type === "still")).toEqual([
      { type: "still", on: true },
    ]);
    s.host.report({ kind: "screen", what: "ask leave" });
    expect(s.events.slice(-2)).toEqual([
      { type: "still", on: false },
      { type: "play_back" },
    ]);
  });

  it("draws again before an approval's way back too", async () => {
    const s = setup();
    await opened(s, "standby");
    s.host.rest();
    s.host.approvals(1);
    expect(s.types().slice(-2)).toEqual(["still", "play_back"]);
  });

  it("does nothing for a room that is not shown, and is forgotten with the visit", async () => {
    const s = setup();
    s.host.rest();
    expect(s.types()).toEqual([]);
    await opened(s, "standby");
    s.host.rest();
    s.host.left();
    await opened(s, "standby");
    s.host.report({ kind: "screen", what: "ask leave" });
    expect(s.events.at(-1)).toEqual({ type: "play_back" });
    expect(s.events.filter((e) => e.type === "still")).toHaveLength(1);
  });
});

describe("what the interface says of itself", () => {
  it("is kept for standby's watch, and a word that is none clears it", () => {
    const s = setup();
    expect(s.host.interfaceFacts()).toBeNull();
    const facts = {
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: false,
      pageHidden: false,
    };
    s.host.facts(facts);
    expect(s.host.interfaceFacts()).toEqual(facts);
    s.host.facts(null);
    expect(s.host.interfaceFacts()).toBeNull();
  });

  it("is forgotten when the interface reloads, until the new page speaks", () => {
    const s = setup();
    s.host.facts({
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: false,
      pageHidden: false,
    });
    s.host.reload();
    expect(s.host.interfaceFacts()).toBeNull();
  });

  it("opens no room while the interface's page counts as hidden, by hand or by standby", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    const seen = {
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: false,
    };
    s.host.facts({ ...seen, pageHidden: true });
    expect(await s.host.enter("hand")).toBe(false);
    expect(await s.host.enter("standby")).toBe(false);
    // Nothing was started: no data worker, no picture, no word to the page.
    expect(s.events).toEqual([]);
    expect(s.host.state().phase).toBe("closed");
    s.host.facts({ ...seen, pageHidden: false });
    expect(await s.host.enter("hand")).toBe(true);
    expect(s.events.some((e) => e.type === "open")).toBe(true);
  });

  it("starts the room still with reduced motion, and not without", async () => {
    const still = setup();
    still.host.facts({
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: true,
      pageHidden: false,
    });
    await opened(still);
    const open = still.events.find((e) => e.type === "open");
    expect(open?.type === "open" && open.config.params.still).toBe("1");

    const moving = setup();
    await opened(moving);
    const plain = moving.events.find((e) => e.type === "open");
    expect(plain?.type === "open" && "still" in plain.config.params).toBe(
      false,
    );
  });
});

describe("a form lower", () => {
  it("is where the room stays for the run once the page fell from the rest view", async () => {
    const s = setup();
    await opened(s);
    s.host.report({
      kind: "state",
      state: "fallback",
      from: "rest",
      why: "the device was lost",
    });
    // The page goes on drawing the picture: nothing is cut.
    expect(s.host.state().phase).toBe("shown");
    expect(s.types()).toEqual(["open"]);
    const d = await s.host.decision();
    expect(d.form).toBe("flat");
    expect(d.passed).toEqual([
      { form: "live", why: "failed" },
      { form: "rest", why: "failed" },
    ]);
  });

  it("keeps the rest view when the page fell from the touchable scene", async () => {
    const s = setup();
    await opened(s);
    s.host.report({ kind: "state", state: "fallback", from: "live" });
    expect((await s.host.decision()).form).toBe("rest");
  });

  it("reads no fallback from a closed room or from a word it does not know", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    s.host.report({ kind: "state", state: "fallback", from: "rest" });
    expect((await s.host.decision()).form).toBe("live");
    await opened(s);
    s.host.report({ kind: "state", state: "fallback", from: "flat" });
    s.host.report({ kind: "state", state: "rest" });
    expect((await s.host.decision()).form).toBe("live");
  });

  it("follows the GPU process's death while the room is open, not while it is closed", async () => {
    const s = setup();
    s.host.adapter(STRONG);
    s.host.gpuGone();
    expect((await s.host.decision()).form).toBe("live");
    await opened(s);
    s.host.gpuGone();
    expect(s.host.state().phase).toBe("shown");
    expect((await s.host.decision()).form).toBe("rest");
  });

  it("marks nothing when a page opened in the picture-only form says how it got there", async () => {
    const over: { choice: RoomForm } = { choice: "flat" };
    const s = setup(over);
    await opened(s);
    // The engine's page words its normal start in this form as a fallback.
    s.host.report({
      kind: "state",
      state: "fallback",
      from: "rest",
      why: "the rest form is refused (the highest form offered is the picture-only one)",
    });
    s.host.report({ kind: "state", state: "flat" });
    over.choice = "live";
    const d = await s.host.decision();
    expect(d.form).toBe("live");
    expect(d.passed).toEqual([]);
  });

  it("is not taken from the picture, which needs no GPU", async () => {
    const s = setup({ choice: "flat" });
    await opened(s);
    s.host.gpuGone();
    expect((await s.host.decision()).form).toBe("flat");
  });
});

describe("nobody looking", () => {
  it("closes the room at once when the screen locks, and stops its data worker", async () => {
    const s = setup();
    await opened(s);
    s.host.away();
    expect(s.host.state().phase).toBe("closed");
    expect(s.events.at(-1)).toEqual({
      type: "cut",
      why: "the screen is locked or asleep",
    });
    expect(s.workers[0]?.stopped).toBe(1);
    // Not a failure: the form is offered again.
    expect((await s.host.decision()).form).toBe("live");
  });

  it("does nothing to a closed room", () => {
    const s = setup();
    s.host.away();
    expect(s.types()).toEqual([]);
  });
});

describe("the touchable scene (§6, §9)", () => {
  /** A room entered by hand whose page built the scene and shows it. */
  async function touching(s: ReturnType<typeof setup>) {
    await opened(s);
    s.host.report({ kind: "state", state: "building" });
    s.host.report({ kind: "state", state: "touch" });
    expect(s.host.scene().phase).toBe("touch");
  }

  it("is built at once when the room is entered by hand in the touchable form", async () => {
    const s = setup();
    await opened(s);
    expect(s.scene()).toEqual(["build"]);
    expect(s.host.scene().phase).toBe("asked");
  });

  it("is not built by standby, in a lower form, or with reduced motion", async () => {
    const standby = setup();
    await opened(standby, "standby");
    const rest = setup({ choice: "rest" });
    await opened(rest);
    const still = setup();
    still.host.facts({
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: true,
      pageHidden: false,
    });
    await opened(still);
    for (const s of [standby, rest, still]) {
      s.host.press();
      s.advance(ROOM_SCENE_WAKE_WAIT_MS);
      s.host.tick();
      expect(s.scene()).toEqual([]);
      expect(s.timers).toEqual([]);
    }
  });

  it("is let go after the minutes without a press, and a press starts them again", async () => {
    const s = setup();
    await touching(s);
    s.advance(ROOM_SCENE_LET_GO_MS - 1000);
    s.host.press();
    s.advance(2000);
    s.host.tick();
    expect(s.scene()).toEqual(["build"]);
    s.advance(ROOM_SCENE_LET_GO_MS);
    s.host.tick();
    expect(s.scene()).toEqual(["build", "letgo"]);
    // The rest view stays, and the touchable form is still offered.
    expect(s.host.state().phase).toBe("shown");
    expect((await s.host.decision()).form).toBe("live");
  });

  it("is built again a moment after a press in the rest view", async () => {
    const s = setup();
    await touching(s);
    s.advance(ROOM_SCENE_LET_GO_MS);
    s.host.tick();
    s.host.report({ kind: "state", state: "letgo" });
    s.host.report({ kind: "state", state: "rest" });
    s.host.press();
    expect(s.scene()).toEqual(["build", "letgo"]);
    expect(s.timers.map((t) => t.ms)).toEqual([ROOM_SCENE_WAKE_WAIT_MS]);
    s.advance(ROOM_SCENE_WAKE_WAIT_MS);
    s.timers[0]?.cb();
    expect(s.scene()).toEqual(["build", "letgo", "build"]);
  });

  it("is not built when the press was the way back", async () => {
    const s = setup();
    await touching(s);
    s.advance(ROOM_SCENE_LET_GO_MS);
    s.host.tick();
    s.host.report({ kind: "state", state: "rest" });
    s.host.press();
    s.host.report({ kind: "screen", what: "ask leave" });
    expect(s.host.state().phase).toBe("leaving");
    s.advance(ROOM_SCENE_WAKE_WAIT_MS);
    s.timers[0]?.cb();
    s.host.tick();
    expect(s.scene()).toEqual(["build", "letgo"]);
  });

  it("answers no timer of an entry that is over", async () => {
    const s = setup();
    await touching(s);
    s.advance(ROOM_SCENE_LET_GO_MS);
    s.host.tick();
    s.host.report({ kind: "state", state: "rest" });
    s.host.press();
    s.host.away();
    await opened(s);
    s.host.report({ kind: "state", state: "building" });
    s.host.report({ kind: "state", state: "touch" });
    s.host.report({ kind: "state", state: "letgo" });
    s.host.report({ kind: "state", state: "rest" });
    const before = s.scene().length;
    s.timers[0]?.cb();
    expect(s.scene().length).toBe(before);
  });

  it("is let go past the memory line and not offered again in the run", async () => {
    const s = setup();
    await touching(s);
    s.memory.bytes = ROOM_SCENE_MEMORY_LINE_BYTES;
    s.host.tick();
    expect(s.scene()).toEqual(["build"]);
    s.memory.bytes = ROOM_SCENE_MEMORY_LINE_BYTES + 1;
    s.host.tick();
    // At once: a let-go would wait for her hair, and a press would keep it.
    expect(s.scene()).toEqual(["build", "drop"]);
    // The rest view stays shown, and a press builds nothing.
    expect(s.host.state().phase).toBe("shown");
    s.host.report({ kind: "state", state: "letgo" });
    s.host.report({ kind: "state", state: "rest" });
    s.host.press();
    expect(s.timers).toEqual([]);
    const d = await s.host.decision();
    expect(d.form).toBe("rest");
    expect(d.passed.map((p) => p.form)).toEqual(["live"]);
  });

  it("reads the memory only while a scene is loaded", async () => {
    const s = setup();
    s.host.tick();
    await opened(s);
    s.host.tick();
    expect(s.memory.reads).toBe(0);
    s.host.report({ kind: "state", state: "building" });
    s.host.tick();
    s.host.report({ kind: "state", state: "touch" });
    s.host.tick();
    expect(s.memory.reads).toBe(2);
    s.host.report({ kind: "state", state: "letgo" });
    s.host.report({ kind: "state", state: "rest" });
    s.host.tick();
    expect(s.memory.reads).toBe(2);
  });

  it("goes on without a memory reading", async () => {
    const s = setup();
    await touching(s);
    s.memory.bytes = null;
    s.host.tick();
    expect(s.scene()).toEqual(["build"]);
  });

  it("is forgotten when the room closes, and built again at the next entry", async () => {
    const s = setup();
    await touching(s);
    s.host.away();
    expect(s.host.scene().phase).toBe("none");
    await opened(s);
    expect(s.scene()).toEqual(["build", "build"]);
  });

  it("is not asked for again once the page fell from it", async () => {
    const s = setup();
    await opened(s);
    s.host.report({ kind: "state", state: "building" });
    s.host.report({ kind: "state", state: "fallback", from: "live" });
    s.host.report({ kind: "state", state: "rest" });
    expect(s.host.scene().phase).toBe("none");
    s.host.press();
    expect(s.timers).toEqual([]);
    expect(s.scene()).toEqual(["build"]);
  });

  it("takes a press of a closed room for nothing", () => {
    const s = setup();
    s.host.press();
    expect(s.timers).toEqual([]);
    expect(s.types()).toEqual([]);
  });
});
