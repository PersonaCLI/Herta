import { describe, expect, it, vi } from "vitest";
import { installDoor } from "../../../room/door/door.mjs";

/**
 * The door (`room/door/door.mjs`) runs in the room's page, inside the frame.
 * Here it is put on a stand-in window, to pin what it sends, to whom, and
 * what it takes.
 */

const APP = "herta-app://app";
const ROOM = "herta-room://room";

interface Posted {
  m: Record<string, unknown>;
  origin: string;
  transfer?: unknown[];
}

interface Doors {
  viBridge: {
    config(): Promise<unknown>;
    write(rel: string, data: unknown): Promise<unknown>;
    log(m: string): Promise<unknown>;
    report(r: unknown): Promise<unknown>;
    wantPort(): Promise<unknown>;
  };
  vcHost: { settings(): Promise<unknown>; onStats(cb: unknown): void };
  vjRoom: {
    send(m: unknown): Promise<unknown>;
    onMessage(cb: (m: unknown) => void): void;
    testRead(rel: string): Promise<unknown>;
    capture(name: string): Promise<unknown>;
  };
}

function fakeWindow(
  opts: {
    framed?: boolean;
    ancestors?: string[];
    size?: [number, number];
  } = {},
) {
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const toParent: Posted[] = [];
  const toSelf: Posted[] = [];
  const parent = {
    postMessage(m: Record<string, unknown>, origin: string) {
      toParent.push({ m, origin });
    },
  };
  const win: Record<string, unknown> = {
    location: { origin: ROOM, ancestorOrigins: opts.ancestors ?? [APP] },
    innerWidth: opts.size?.[0] ?? 1280,
    innerHeight: opts.size?.[1] ?? 720,
    addEventListener(type: string, l: (e: unknown) => void) {
      listeners[type] ??= [];
      listeners[type].push(l);
    },
    removeEventListener(type: string, l: (e: unknown) => void) {
      listeners[type] = (listeners[type] ?? []).filter((x) => x !== l);
    },
    postMessage(
      m: Record<string, unknown>,
      origin: string,
      transfer?: unknown[],
    ) {
      toSelf.push({ m, origin, transfer });
    },
  };
  win.parent = opts.framed === false ? win : parent;
  const fire = (type: string, e: unknown): void => {
    for (const l of [...(listeners[type] ?? [])]) l(e);
  };
  /** A message as the interface's page sends it. */
  const fromApp = (data: unknown, ports: unknown[] = []): void =>
    fire("message", { source: parent, origin: APP, data, ports });
  return { win, parent, toParent, toSelf, fire, fromApp };
}

function open(
  opts: {
    framed?: boolean;
    ancestors?: string[];
    size?: [number, number];
  } = {},
) {
  const f = fakeWindow(opts);
  const made = installDoor(f.win);
  return { ...f, made, doors: f.win as unknown as Doors };
}

describe("the room's door", () => {
  it("says hello to the page that frames it, at that page's origin alone", () => {
    const { toParent, made } = open();
    expect(made).toEqual({ framed: true, app: APP });
    expect(toParent).toEqual([
      { m: { kind: "herta-room", t: "hello", door: 3 }, origin: APP },
    ]);
  });

  it("sends nothing when no page of the app frames it", async () => {
    for (const opts of [
      { framed: false },
      { ancestors: [] },
      { ancestors: ["null"] },
    ]) {
      const { toParent, doors, made } = open(opts);
      expect(made.framed).toBe(false);
      void doors.vjRoom.send({ kind: "state" });
      expect(toParent).toEqual([]);
      await expect(doors.viBridge.config()).rejects.toThrow(/not framed/);
    }
  });

  it("asks the interface for its settings once, and takes the answer", async () => {
    const { toParent, fromApp, doors } = open();
    const first = doors.viBridge.config();
    const second = doors.viBridge.config();
    expect(toParent.slice(1)).toEqual([
      {
        m: { kind: "herta-room", t: "ask", id: 1, what: "config" },
        origin: APP,
      },
    ]);
    fromApp({
      kind: "herta-room",
      t: "answer",
      id: 1,
      v: { params: { stage: "rest" } },
    });
    expect(await first).toEqual({ params: { stage: "rest" } });
    expect(await second).toEqual({ params: { stage: "rest" } });
    const host = doors.vcHost.settings();
    fromApp({ kind: "herta-room", t: "answer", id: 2, v: { hidden: false } });
    expect(await host).toEqual({ hidden: false });
  });

  it("does not answer the engine's settings before the frame has a size", async () => {
    // The engine reads the window's size right after its settings, and a
    // frame has none until the page that frames it has laid it out.
    const { win, fire, fromApp, doors, toParent } = open({ size: [0, 0] });
    let got: unknown = null;
    const host = doors.vcHost.settings().then((v) => {
      got = v;
      return v;
    });
    // It asks at once; only the answer waits.
    expect(toParent.slice(1)).toEqual([
      { m: { kind: "herta-room", t: "ask", id: 1, what: "host" }, origin: APP },
    ]);
    fromApp({ kind: "herta-room", t: "answer", id: 1, v: { hidden: false } });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(got).toBeNull();
    // A resize that still leaves one side at zero is not a size.
    win.innerWidth = 1280;
    fire("resize", {});
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(got).toBeNull();
    win.innerHeight = 720;
    fire("resize", {});
    expect(await host).toEqual({ hidden: false });
  });

  it("finds the frame's size without a resize event too", async () => {
    vi.useFakeTimers();
    try {
      const { win, fromApp, doors } = open({ size: [0, 0] });
      let got: unknown = null;
      doors.vcHost.settings().then((v) => {
        got = v;
      });
      fromApp({ kind: "herta-room", t: "answer", id: 1, v: { hidden: false } });
      await vi.advanceTimersByTimeAsync(120);
      expect(got).toBeNull();
      win.innerWidth = 800;
      win.innerHeight = 600;
      await vi.advanceTimersByTimeAsync(60);
      expect(got).toEqual({ hidden: false });
      // The look stops once the size is there.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a message only from its parent, at the app's origin, with its tag", async () => {
    const { fire, parent, doors, toParent } = open();
    const got: unknown[] = [];
    doors.vjRoom.onMessage((m) => got.push(m));
    const msg = { kind: "herta-room", t: "msg", m: { kind: "go" } };
    fire("message", { source: {}, origin: APP, data: msg, ports: [] });
    fire("message", {
      source: parent,
      origin: "https://example.com",
      data: msg,
      ports: [],
    });
    fire("message", { source: parent, origin: ROOM, data: msg, ports: [] });
    fire("message", {
      source: parent,
      origin: APP,
      data: { t: "msg", m: { kind: "go" } },
      ports: [],
    });
    fire("message", { source: parent, origin: APP, data: null, ports: [] });
    expect(got).toEqual([]);
    fire("message", { source: parent, origin: APP, data: msg, ports: [] });
    expect(got).toEqual([{ kind: "go" }]);
    expect(toParent).toHaveLength(1);
  });

  it("hands the data worker's port to the engine's reader as the preload did", async () => {
    const { toSelf, fromApp, doors } = open();
    const port = { name: "data" };
    let wanted = false;
    const want = doors.viBridge.wantPort().then((answer) => {
      wanted = true;
      return answer;
    });
    await Promise.resolve();
    expect(wanted).toBe(false);
    expect(toSelf).toEqual([]);
    fromApp({ kind: "herta-room", t: "port" }, [port]);
    expect(await want).toEqual({ ok: true });
    expect(toSelf).toEqual([
      { m: { kind: "vi-port" }, origin: ROOM, transfer: [port] },
    ]);
    // A second port is not taken, and the first is given once.
    fromApp({ kind: "herta-room", t: "port" }, [{ name: "other" }]);
    expect(toSelf).toHaveLength(1);
  });

  it("gives the port at once when it came before it was wanted", async () => {
    const { toSelf, fromApp, doors } = open();
    const port = { name: "data" };
    fromApp({ kind: "herta-room", t: "port" }, [port]);
    expect(toSelf).toEqual([]);
    expect(await doors.viBridge.wantPort()).toEqual({ ok: true });
    expect(toSelf).toHaveLength(1);
    expect(toSelf[0]?.transfer).toEqual([port]);
  });

  it("gives the engine's own reader its port (the first run in the app found it did not)", async () => {
    const f = fakeWindow();
    installDoor(f.win);
    vi.stubGlobal("window", f.win);
    const channel = new MessageChannel();
    try {
      const { pageReader } = await import(
        "../../../room/code/her_3d/tail_live/vi_reader/reader.mjs"
      );
      const reading = pageReader();
      let failed: unknown = null;
      reading.catch((err: unknown) => {
        failed = err;
      });
      f.fromApp({ kind: "herta-room", t: "port" }, [channel.port1]);
      // The door's answer settles before the port's message is delivered:
      // the reader must not have given up by then.
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      expect(failed).toBeNull();
      expect(f.toSelf).toHaveLength(1);
      f.fire("message", {
        source: f.win,
        origin: ROOM,
        data: f.toSelf[0]?.m,
        ports: f.toSelf[0]?.transfer,
      });
      const reader = await reading;
      expect(reader.version).toBe("vi-reader-1");
      reader.gone("the test is over");
    } finally {
      channel.port1.close();
      channel.port2.close();
      vi.unstubAllGlobals();
    }
  });

  it("answers a ping in the message handler, and says whether the engine is up", () => {
    const { toParent, fromApp, doors } = open();
    fromApp({ kind: "herta-room", t: "ping", n: 4 });
    expect(toParent.at(-1)).toEqual({
      m: { kind: "herta-room", t: "pong", n: 4, up: false },
      origin: APP,
    });
    doors.vjRoom.onMessage(() => undefined);
    fromApp({ kind: "herta-room", t: "ping", n: 5 });
    expect(toParent.at(-1)?.m).toEqual({
      kind: "herta-room",
      t: "pong",
      n: 5,
      up: true,
    });
  });

  it("keeps the messages that come before the engine listens, in order", () => {
    const { fromApp, doors } = open();
    fromApp({ kind: "herta-room", t: "msg", m: { kind: "enter" } });
    fromApp({ kind: "herta-room", t: "msg", m: { kind: "go" } });
    const got: unknown[] = [];
    doors.vjRoom.onMessage((m) => got.push(m));
    fromApp({ kind: "herta-room", t: "msg", m: { kind: "leave" } });
    expect(got).toEqual([{ kind: "enter" }, { kind: "go" }, { kind: "leave" }]);
  });

  it("passes the engine's reports on", async () => {
    const { toParent, doors } = open();
    await doors.vjRoom.send({ kind: "state", state: "rest" });
    expect(toParent.at(-1)).toEqual({
      m: { kind: "herta-room", t: "room", m: { kind: "state", state: "rest" } },
      origin: APP,
    });
  });

  it("tells the interface every key by name and modifiers, and nothing else of it", () => {
    const { toParent, fire } = open();
    fire("keydown", {
      key: "Escape",
      code: "Escape",
      ctrlKey: false,
      altKey: false,
      shiftKey: true,
      metaKey: false,
      repeat: false,
      target: { value: "typed text" },
    });
    expect(toParent.at(-1)).toEqual({
      m: {
        kind: "herta-room",
        t: "key",
        key: "Escape",
        code: "Escape",
        ctrl: false,
        alt: false,
        shift: true,
        meta: false,
        repeat: false,
      },
      origin: APP,
    });
  });

  it("writes, records and reports nothing", async () => {
    const { toParent, doors } = open();
    expect(await doors.viBridge.write("a/b.bin", new Uint8Array(4))).toEqual({
      path: null,
      bytes: 0,
      dropped: true,
    });
    expect(await doors.viBridge.log("x")).toBe(false);
    expect(await doors.viBridge.report({ ok: true })).toBe(false);
    doors.vcHost.onStats(() => undefined);
    await expect(doors.vjRoom.testRead("x")).rejects.toThrow();
    await expect(doors.vjRoom.capture("x")).rejects.toThrow();
    expect(toParent).toHaveLength(1);
  });

  it("says when the pointer nears the top edge and leaves it, on change only", () => {
    const { toParent, fire } = open();
    const edges = () =>
      toParent.filter((p) => p.m.t === "edge").map((p) => p.m);
    fire("pointermove", { clientY: 300, pointerType: "mouse" });
    expect(edges()).toEqual([]);
    fire("pointermove", { clientY: 40, pointerType: "mouse" });
    fire("pointermove", { clientY: 20, pointerType: "mouse" });
    fire("pointermove", { clientY: 60, pointerType: "mouse" });
    expect(edges()).toEqual([{ kind: "herta-room", t: "edge", near: true }]);
    // Between the two lines nothing changes; below the second it is away.
    fire("pointermove", { clientY: 70, pointerType: "mouse" });
    fire("pointermove", { clientY: 90, pointerType: "mouse" });
    fire("pointermove", { clientY: 300, pointerType: "mouse" });
    expect(edges()).toEqual([
      { kind: "herta-room", t: "edge", near: true },
      { kind: "herta-room", t: "edge", near: false },
    ]);
    expect(toParent.every((p) => p.origin === APP)).toBe(true);
  });

  it("says nothing when the pointer leaves through the top, and away when it leaves by another side", () => {
    const { toParent, fire } = open();
    const edges = () =>
      toParent.filter((p) => p.m.t === "edge").map((p) => p.m.near);
    fire("pointermove", { clientY: 10, pointerType: "mouse" });
    fire("pointerout", { clientY: 2, relatedTarget: null });
    expect(edges()).toEqual([true]);
    // Leaving the frame's left side inside the band is still the top's way.
    fire("pointermove", { clientY: 30, pointerType: "mouse" });
    expect(edges()).toEqual([true]);
    // An element inside the frame is not leaving it.
    fire("pointerout", { clientY: 200, relatedTarget: {} });
    expect(edges()).toEqual([true]);
    fire("pointerout", { clientY: 200, relatedTarget: null });
    expect(edges()).toEqual([true, false]);
    fire("pointerout", { clientY: 400, relatedTarget: null });
    expect(edges()).toEqual([true, false]);
  });

  it("tells a press of the room, at most once a second and never where", () => {
    const { toParent, fire } = open();
    const presses = () => toParent.filter((p) => p.m.t === "press");
    fire("pointermove", { clientY: 300, buttons: 0, timeStamp: 100 });
    expect(presses()).toEqual([]);
    fire("pointerdown", { clientX: 640, clientY: 300, timeStamp: 1000 });
    fire("pointerdown", { clientX: 650, clientY: 310, timeStamp: 1400 });
    // A pointer held down and moved is a touch that goes on.
    fire("pointermove", { clientY: 320, buttons: 1, timeStamp: 1999 });
    expect(presses()).toEqual([
      { m: { kind: "herta-room", t: "press" }, origin: APP },
    ]);
    fire("pointermove", { clientY: 330, buttons: 1, timeStamp: 2000 });
    fire("pointerdown", { clientY: 300, timeStamp: 2500 });
    fire("pointerdown", { clientY: 300, timeStamp: 3000 });
    expect(presses().length).toBe(3);
    // An event with no time of its own is told, never dropped.
    fire("pointerdown", { clientY: 300 });
    fire("pointerdown", { clientY: 300 });
    expect(presses().length).toBe(5);
  });

  it("tells a touch in the band as a tap, every time", () => {
    const { toParent, fire } = open();
    const edges = () =>
      toParent.filter((p) => p.m.t === "edge").map((p) => p.m);
    fire("pointerdown", { clientY: 20, pointerType: "mouse" });
    fire("pointerdown", { clientY: 200, pointerType: "touch" });
    expect(edges()).toEqual([]);
    fire("pointerdown", { clientY: 20, pointerType: "touch" });
    fire("pointerdown", { clientY: 30, pointerType: "touch" });
    expect(edges()).toEqual([
      { kind: "herta-room", t: "edge", near: true, tap: true },
      { kind: "herta-room", t: "edge", near: true, tap: true },
    ]);
  });
});
