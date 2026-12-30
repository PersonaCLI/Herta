import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CMD } from "../../preload/channels.js";
import {
  normalizeRoomSettings,
  ROOM_SETTINGS_DEFAULT,
  readRoomInterfaceFacts,
} from "../../shared/room.js";
import { parseRoomNeeds } from "./room-form.js";
import type { RoomHost } from "./room-host.js";
import {
  approvalsWaiting,
  parseAdapterReport,
  parsePageReport,
  registerRoomIpc,
} from "./room-ipc.js";

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(over: { host?: RoomHost | null; fromApp?: boolean } = {}) {
  const host = {
    adapter: vi.fn(),
    decision: vi.fn(async () => ({
      form: "rest" as const,
      passed: [{ form: "live" as const, why: "memory" as const }],
    })),
    enter: vi.fn(async () => true),
    doorHello: vi.fn(async () => true),
    report: vi.fn(),
    askLeave: vi.fn(),
    left: vi.fn(),
    dead: vi.fn(),
    approvals: vi.fn(),
    glow: vi.fn(),
    window: vi.fn(),
    tick: vi.fn(),
    reload: vi.fn(),
    facts: vi.fn(),
    interfaceFacts: vi.fn(),
    rest: vi.fn(),
    gpuGone: vi.fn(),
    away: vi.fn(),
    press: vi.fn(),
    scene: vi.fn(),
    state: vi.fn(),
    dispose: vi.fn(),
  };
  const settings = {
    get: vi.fn(async () => ROOM_SETTINGS_DEFAULT),
    set: vi.fn(async (next: unknown) => normalizeRoomSettings(next)),
  };
  const listeners = new Map<string, Listener>();
  registerRoomIpc(
    ((channel: string, listener: Listener) => {
      listeners.set(channel, listener);
    }) as never,
    {
      host: Promise.resolve(
        over.host === undefined ? (host as unknown as RoomHost) : over.host,
      ),
      fromApp: () => over.fromApp ?? true,
      settings,
    },
  );
  const call = (channel: string, ...args: unknown[]) => {
    const l = listeners.get(channel);
    if (l === undefined) throw new Error(`no handler for ${channel}`);
    return l({}, ...args);
  };
  return { host, settings, listeners, call };
}

describe("registerRoomIpc", () => {
  it("reads and writes the room's settings for the window's own page alone", async () => {
    const { call, settings } = setup();
    expect(await call(CMD.roomSettings)).toEqual(ROOM_SETTINGS_DEFAULT);
    expect(await call(CMD.roomSetSettings, { on: false, form: "x" })).toEqual({
      ...ROOM_SETTINGS_DEFAULT,
      on: false,
    });
    expect(settings.set).toHaveBeenCalledTimes(1);
    const other = setup({ fromApp: false });
    expect(await other.call(CMD.roomSettings)).toBeNull();
    expect(await other.call(CMD.roomSetSettings, { on: false })).toBeNull();
    expect(other.settings.get).not.toHaveBeenCalled();
    expect(other.settings.set).not.toHaveBeenCalled();
  });

  it("answers every one of the room's channels", () => {
    const { listeners } = setup();
    const room = Object.entries(CMD)
      .filter(([name]) => name.startsWith("room"))
      .map(([, channel]) => channel)
      .sort();
    expect(room).toHaveLength(12);
    expect([...listeners.keys()].sort()).toEqual(room);
  });

  it("passes a call of the window's own page on to the host", async () => {
    const { host, call } = setup();
    await call(CMD.roomAdapter, {
      isFallback: false,
      features: ["float32-filterable"],
      limits: { maxBufferSize: 4 },
      vendor: "nvidia",
    });
    expect(host.adapter).toHaveBeenCalledWith({
      isFallback: false,
      features: ["float32-filterable"],
      limits: { maxBufferSize: 4 },
      vendor: "nvidia",
    });
    expect(await call(CMD.roomDecision)).toEqual({
      form: "rest",
      passed: [{ form: "live", why: "memory" }],
    });
    expect(await call(CMD.roomEnter, "hand")).toBe(true);
    expect(host.enter).toHaveBeenCalledWith("hand");
    expect(await call(CMD.roomDoorHello)).toBe(true);
    await call(CMD.roomReport, { kind: "screen", what: "entered", x: 1 });
    expect(host.report).toHaveBeenCalledWith({
      kind: "screen",
      what: "entered",
      why: undefined,
    });
    await call(CMD.roomAskLeave);
    await call(CMD.roomLeft);
    await call(CMD.roomDead);
    expect(host.askLeave).toHaveBeenCalledTimes(1);
    expect(host.left).toHaveBeenCalledTimes(1);
    expect(host.dead).toHaveBeenCalledTimes(1);
    // A press carries nothing, whatever is sent with it.
    await call(CMD.roomPress, { x: 640, y: 300 });
    expect(host.press).toHaveBeenCalledTimes(1);
    expect(host.press).toHaveBeenCalledWith();
  });

  it("takes nothing from a frame inside the window", async () => {
    const { host, call } = setup({ fromApp: false });
    await call(CMD.roomAdapter, {
      isFallback: false,
      features: [],
      limits: {},
    });
    expect(await call(CMD.roomDecision)).toEqual({ form: null, passed: [] });
    expect(await call(CMD.roomEnter, "hand")).toBe(false);
    expect(await call(CMD.roomDoorHello)).toBe(false);
    await call(CMD.roomReport, { kind: "failed" });
    await call(CMD.roomAskLeave);
    await call(CMD.roomLeft);
    await call(CMD.roomDead);
    await call(CMD.roomFacts, {
      overlayOpen: false,
      voicePlaying: false,
      reducedMotion: false,
      pageHidden: false,
    });
    await call(CMD.roomPress);
    for (const fn of Object.values(host)) expect(fn).not.toHaveBeenCalled();
  });

  it("answers that there is no room when the build carries none", async () => {
    const { call } = setup({ host: null });
    await call(CMD.roomAdapter, null);
    expect(await call(CMD.roomDecision)).toEqual({ form: null, passed: [] });
    expect(await call(CMD.roomEnter, "standby")).toBe(false);
    expect(await call(CMD.roomDoorHello)).toBe(false);
  });

  it("enters only by hand: standby is main's own entry, which the interface cannot ask for", async () => {
    const { host, call } = setup();
    for (const by of ["", "auto", "standby", null, 1, { by: "hand" }]) {
      expect(await call(CMD.roomEnter, by)).toBe(false);
    }
    expect(host.enter).not.toHaveBeenCalled();
    expect(await call(CMD.roomEnter, "hand")).toBe(true);
    expect(host.enter).toHaveBeenCalledWith("hand");
  });

  it("passes on what the interface says of itself, and null for a word that is none", async () => {
    const { host, call } = setup();
    const facts = {
      overlayOpen: true,
      voicePlaying: false,
      reducedMotion: true,
      pageHidden: false,
    };
    await call(CMD.roomFacts, { ...facts, extra: 1 });
    expect(host.facts).toHaveBeenLastCalledWith(facts);
    for (const bad of [
      null,
      "x",
      [],
      {},
      { ...facts, overlayOpen: 1 },
      { overlayOpen: false, voicePlaying: false },
      { overlayOpen: false, voicePlaying: false, reducedMotion: false },
      { ...facts, pageHidden: "no" },
    ]) {
      await call(CMD.roomFacts, bad);
      expect(host.facts).toHaveBeenLastCalledWith(null);
    }
  });
});

describe("readRoomInterfaceFacts", () => {
  it("keeps the four facts and nothing else", () => {
    expect(
      readRoomInterfaceFacts({
        overlayOpen: false,
        voicePlaying: true,
        reducedMotion: false,
        pageHidden: true,
        focus: "x",
      }),
    ).toEqual({
      overlayOpen: false,
      voicePlaying: true,
      reducedMotion: false,
      pageHidden: true,
    });
  });
});

describe("parsePageReport", () => {
  it("keeps a state report's state and the form a fallback fell from", () => {
    expect(
      parsePageReport({
        kind: "state",
        state: "fallback",
        from: "rest",
        to: "flat",
        why: "lost",
        lt: { a: 1 },
      }),
    ).toEqual({
      kind: "state",
      what: undefined,
      why: "lost",
      state: "fallback",
      from: "rest",
    });
    expect(parsePageReport({ kind: "state", state: { x: 1 } }).state).toBe(
      undefined,
    );
  });
});

describe("parseAdapterReport", () => {
  it("reads a report, and null for none", () => {
    expect(parseAdapterReport(null)).toBeNull();
    expect(parseAdapterReport("x")).toBeNull();
    expect(parseAdapterReport({ features: [], limits: {} })).toBeNull();
    expect(parseAdapterReport({ isFallback: true, limits: {} })).toBeNull();
    expect(
      parseAdapterReport({ isFallback: true, features: [], limits: null }),
    ).toBeNull();
    expect(
      parseAdapterReport({
        isFallback: true,
        features: ["a"],
        limits: { x: 2 },
      }),
    ).toEqual({
      isFallback: true,
      features: ["a"],
      limits: { x: 2 },
      vendor: "",
    });
  });

  it("reads the maker's name in small letters, cut to size, and none for anything else", () => {
    const of = (vendor: unknown) =>
      parseAdapterReport({
        isFallback: false,
        features: [],
        limits: {},
        vendor,
      })?.vendor;
    expect(of("NVIDIA")).toBe("nvidia");
    expect(of("x".repeat(300))).toBe("x".repeat(64));
    expect(of(7)).toBe("");
  });

  it("drops what is not a feature name or a number, and cuts the lists", () => {
    const many = Array.from({ length: 300 }, (_, i) => `f${i}`);
    const limits: Record<string, unknown> = {
      ok: 8,
      text: "8",
      inf: Number.POSITIVE_INFINITY,
      nan: Number.NaN,
      ["n".repeat(80)]: 1,
    };
    for (let i = 0; i < 300; i++) limits[`l${i}`] = i;
    const r = parseAdapterReport({
      isFallback: false,
      features: [1, null, "x".repeat(80), ...many],
      limits,
    });
    expect(r?.features.length).toBeLessThanOrEqual(64);
    expect(r?.features.every((f) => /^f\d+$/.test(f))).toBe(true);
    expect(Object.keys(r?.limits ?? {}).length).toBeLessThanOrEqual(96);
    expect(r?.limits.ok).toBe(8);
    expect(r?.limits.text).toBeUndefined();
    expect(r?.limits.inf).toBeUndefined();
    expect(r?.limits.nan).toBeUndefined();
  });

  it("cannot be used to reach an object's prototype", () => {
    const r = parseAdapterReport(
      JSON.parse('{"isFallback":false,"features":[],"limits":{"__proto__":5}}'),
    );
    expect(Object.keys(r?.limits ?? {})).toEqual([]);
    expect(Object.getPrototypeOf(r?.limits)).toBe(Object.prototype);
  });
});

describe("parsePageReport", () => {
  it("keeps three short words and nothing else", () => {
    expect(parsePageReport(null)).toEqual({});
    expect(parsePageReport(7)).toEqual({});
    expect(
      parsePageReport({
        kind: "screen",
        what: "left",
        why: "y".repeat(2000),
        extra: { big: true },
      }),
    ).toEqual({ kind: "screen", what: "left", why: "y".repeat(400) });
    expect(parsePageReport({ kind: 5, what: ["x"] })).toEqual({
      kind: undefined,
      what: undefined,
      why: undefined,
    });
  });
});

describe("approvalsWaiting", () => {
  const no = () => false;
  it("reads the overlay's own events", () => {
    expect(
      approvalsWaiting("overlay", { kind: "pending", overlay: {} }, no),
    ).toBe(1);
    expect(
      approvalsWaiting("overlay", { kind: "resolved", requestId: "r" }, no),
    ).toBe(0);
    expect(
      approvalsWaiting("overlay", { kind: "reviewed", notice: {} }, no),
    ).toBeNull();
    expect(approvalsWaiting("overlay", null, no)).toBeNull();
  });

  it("asks again when events were dropped", () => {
    expect(
      approvalsWaiting("overlay", { kind: "dropped", count: 3 }, () => true),
    ).toBe(1);
    expect(approvalsWaiting("overlay", { kind: "dropped", count: 3 }, no)).toBe(
      0,
    );
  });

  it("reads a session's reset: its overlay, or none", () => {
    expect(
      approvalsWaiting("reset", { sessionId: "s", overlay: { x: 1 } }, no),
    ).toBe(1);
    expect(
      approvalsWaiting("reset", { sessionId: "s", overlay: null }, no),
    ).toBe(0);
    expect(approvalsWaiting("reset", { sessionId: "s" }, no)).toBe(0);
  });
});

describe("parseRoomNeeds", () => {
  it("reads the engine's own limits file", () => {
    const json = JSON.parse(
      readFileSync(
        join(
          __dirname,
          "../../../room/code/her_3d/tail_live/vk_ready/limits.json",
        ),
        "utf8",
      ),
    );
    expect(parseRoomNeeds(json)).toEqual({
      rest: { features: [], limits: {} },
      live: {
        features: ["float32-blendable", "float32-filterable"],
        limits: {
          maxStorageBuffersPerShaderStage: 16,
          maxStorageBufferBindingSize: 237118464,
          maxComputeWorkgroupStorageSize: 23056,
        },
      },
    });
  });

  it("is null for anything that is not that list", () => {
    for (const bad of [
      null,
      {},
      { forms: null },
      { forms: { rest: { features: [], limits: {} } } },
      {
        forms: {
          rest: { features: [], limits: {} },
          live: { features: [1], limits: {} },
        },
      },
      {
        forms: {
          rest: { features: [], limits: { a: "1" } },
          live: { features: [], limits: {} },
        },
      },
    ]) {
      expect(parseRoomNeeds(bad)).toBeNull();
    }
  });
});
