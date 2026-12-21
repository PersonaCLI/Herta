import { describe, expect, it } from "vitest";
import type { RoomInterfaceFacts } from "../../shared/room.js";
import type { RoomEntry, RoomWindow } from "./room-guard.js";
import { STANDBY_REST_AFTER_MS } from "./room-standby.js";
import {
  createStandbyWatch,
  type StandbyWatchDeps,
} from "./room-standby-watch.js";

interface World {
  now: number;
  idle: number;
  focused: boolean;
  enabled: boolean;
  offered: boolean;
  open: boolean;
  shownBy: RoomEntry | null;
  approvals: number;
  window: RoomWindow;
  locked: boolean;
  battery: boolean;
  assistive: boolean;
  turn: boolean;
  iface: RoomInterfaceFacts | null;
  enterAnswer: boolean;
  entered: number;
  rests: number;
  offeredAsked: number;
}

const CLEAR: RoomInterfaceFacts = {
  overlayOpen: false,
  voicePlaying: false,
  reducedMotion: false,
  pageHidden: false,
};

function world(over: Partial<World> = {}): World {
  return {
    now: 0,
    idle: 0,
    focused: true,
    enabled: true,
    offered: true,
    open: false,
    shownBy: null,
    approvals: 0,
    window: "shown",
    locked: false,
    battery: false,
    assistive: false,
    turn: false,
    iface: CLEAR,
    enterAnswer: true,
    entered: 0,
    rests: 0,
    offeredAsked: 0,
    ...over,
  };
}

function watchOf(w: World) {
  const deps: StandbyWatchDeps = {
    settings: () => ({ enabled: w.enabled, afterMinutes: 10 }),
    offered: async () => {
      w.offeredAsked += 1;
      return w.offered;
    },
    room: () => ({
      open: w.open,
      shownBy: w.shownBy,
      approvals: w.approvals,
      window: w.window,
    }),
    idleSeconds: () => w.idle,
    focused: () => w.focused,
    locked: () => w.locked,
    onBattery: () => w.battery,
    assistive: () => w.assistive,
    turnInFlight: () => w.turn,
    interfaceFacts: () => w.iface,
    enter: async () => {
      w.entered += 1;
      if (w.enterAnswer) {
        w.open = true;
        w.shownBy = "standby";
      }
      return w.enterAnswer;
    },
    rest: () => {
      w.rests += 1;
    },
    now: () => w.now,
  };
  return createStandbyWatch(deps);
}

/** Nobody touches the machine for `seconds`, sampled every five. */
async function leftAlone(
  w: World,
  watch: ReturnType<typeof watchOf>,
  seconds: number,
): Promise<string[]> {
  const seen: string[] = [];
  for (let s = 0; s < seconds; s += 5) {
    w.now += 5_000;
    w.idle += 5;
    seen.push(await watch.sample());
  }
  return seen;
}

describe("standby's watch", () => {
  it("enters by itself once the machine was left alone for the chosen minutes", async () => {
    const w = world();
    const watch = watchOf(w);
    const seen = await leftAlone(w, watch, 600);
    expect(seen.slice(0, -1).every((s) => s === "not_idle")).toBe(true);
    expect(seen.at(-1)).toBe("started");
    expect(w.entered).toBe(1);
  });

  it("does not read the disk until everything else allows standby", async () => {
    const w = world();
    const watch = watchOf(w);
    await leftAlone(w, watch, 595);
    expect(w.offeredAsked).toBe(0);
    await leftAlone(w, watch, 5);
    expect(w.offeredAsked).toBe(1);
  });

  it("waits until the interface has said something of itself", async () => {
    const w = world({ iface: null });
    const watch = watchOf(w);
    const seen = await leftAlone(w, watch, 700);
    expect(new Set(seen)).toEqual(new Set(["no_interface"]));
    expect(w.entered).toBe(0);
  });

  it.each([
    ["an overlay", { iface: { ...CLEAR, overlayOpen: true } }, "overlay"],
    ["her voice", { iface: { ...CLEAR, voicePlaying: true } }, "voice"],
    [
      "a covered window",
      { iface: { ...CLEAR, pageHidden: true } },
      "page_hidden",
    ],
    [
      "reduced motion",
      { iface: { ...CLEAR, reducedMotion: true } },
      "reduced_motion",
    ],
    ["a turn", { turn: true }, "turn"],
    ["an approval", { approvals: 1 }, "approval"],
    ["a locked screen", { locked: true }, "locked"],
    ["the battery", { battery: true }, "battery"],
    ["assistive technology", { assistive: true }, "assistive"],
    ["a window in the tray", { window: "hidden" as const }, "hidden"],
    ["a minimised window", { window: "minimized" as const }, "minimized"],
    ["the setting", { enabled: false }, "off"],
  ])("waits on %s", async (_name, over, why) => {
    const w = world(over as Partial<World>);
    const watch = watchOf(w);
    const seen = await leftAlone(w, watch, 700);
    expect(seen.at(-1)).toBe(why);
    expect(w.entered).toBe(0);
  });

  it("does not start for a room that is not offered", async () => {
    const w = world({ offered: false });
    const watch = watchOf(w);
    const seen = await leftAlone(w, watch, 620);
    expect(seen.at(-1)).toBe("not_offered");
    expect(w.entered).toBe(0);
  });

  it("does not take another program's film for an empty chair", async () => {
    const w = world({ focused: false });
    const watch = watchOf(w);
    const seen = await leftAlone(w, watch, 700);
    expect(seen.at(-1)).toBe("not_focused");
  });

  it("starts once per spell of idleness: a room that closed by itself is not opened again", async () => {
    const w = world();
    const watch = watchOf(w);
    await leftAlone(w, watch, 600);
    expect(w.entered).toBe(1);
    // An approval closed the room; nobody has touched the machine.
    w.open = false;
    w.shownBy = null;
    const seen = await leftAlone(w, watch, 300);
    expect(new Set(seen)).toEqual(new Set(["spent"]));
    expect(w.entered).toBe(1);
    // Somebody types, and leaves again.
    w.idle = 0;
    w.now += 5_000;
    expect(await watch.sample()).toBe("not_idle");
    await leftAlone(w, watch, 600);
    expect(w.entered).toBe(2);
  });

  it("does not ask again every few seconds when the room would not open", async () => {
    const w = world({ enterAnswer: false });
    const watch = watchOf(w);
    const seen = await leftAlone(w, watch, 700);
    expect(seen.filter((s) => s === "refused")).toHaveLength(1);
    expect(w.entered).toBe(1);
  });

  it("rests a room that standby opened after half an hour, once", async () => {
    const w = world();
    const watch = watchOf(w);
    await leftAlone(w, watch, 600);
    await leftAlone(w, watch, STANDBY_REST_AFTER_MS / 1000);
    expect(w.rests).toBe(0);
    await leftAlone(w, watch, 10);
    expect(w.rests).toBe(1);
    await leftAlone(w, watch, 600);
    expect(w.rests).toBe(1);
  });

  it("never rests a room entered by hand", async () => {
    const w = world({ open: true, shownBy: "hand" });
    const watch = watchOf(w);
    await leftAlone(w, watch, STANDBY_REST_AFTER_MS / 1000 + 600);
    expect(w.rests).toBe(0);
  });

  it("restarts the rest's wait when the clock went back", async () => {
    const w = world();
    const watch = watchOf(w);
    await leftAlone(w, watch, 600);
    await leftAlone(w, watch, 1_200);
    w.now -= 3_600_000;
    await watch.sample();
    await leftAlone(w, watch, 1_200);
    expect(w.rests).toBe(0);
    await leftAlone(w, watch, 620);
    expect(w.rests).toBe(1);
  });
});
