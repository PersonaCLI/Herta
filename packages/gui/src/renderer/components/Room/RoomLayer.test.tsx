import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ROOM_FRAME_URL,
  ROOM_PORT_MESSAGE,
  ROOM_SETTINGS_DEFAULT,
} from "../../../shared/room.js";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import {
  popOverlay,
  pushOverlay,
  topOverlay,
} from "../../lib/overlay-stack.js";
import {
  runShortcut,
  useShortcut,
  useShortcutDispatcher,
} from "../../lib/shortcut-registry.js";
import { type RoomBridgeOpts, withRoom } from "../../test-utils/room-bridge.js";
import { RoomLayer, type RoomTransportFor } from "./RoomLayer.js";
import { setRoomSettings } from "./room-offer.js";
import { ROOM_NOTE_MS, resetRoomStoreForTest } from "./room-store.js";

const ROOM = "herta-room://room";
const PICTURE = new Uint8Array([9, 9]);

let sheetOpened = 0;
function SheetKey(): null {
  useShortcut("showShortcuts", () => {
    sheetOpened += 1;
    return true;
  });
  return null;
}

/** The workbench's one key listener, mounted before the room as it is in
 *  the app, so it sees a key first. */
function WindowKeys(): null {
  useShortcutDispatcher(false);
  return null;
}

function setup(opts: RoomBridgeOpts = {}) {
  sheetOpened = 0;
  const mock = createMockHertaBridge();
  const room = withRoom(mock.bridge, opts);
  const sent: { m: Record<string, unknown>; transfer?: unknown[] }[] = [];
  const transport: RoomTransportFor = () => ({
    post: (m, transfer) => {
      sent.push(transfer === undefined ? { m } : { m, transfer });
    },
  });
  const utils = renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <div className="app">
        <button type="button" className="btn" data-testid="before">
          before
        </button>
        <div data-testid="under">under</div>
        <div className="scrim" data-testid="dialog" />
        <WindowKeys />
        <RoomLayer transport={transport} />
        <SheetKey />
      </div>
    </HertaBridgeProvider>,
  );
  const msgs = () => sent.map((s) => s.m);
  return { mock, room, sent, msgs, ...utils };
}

const frame = (): HTMLIFrameElement | null =>
  document.querySelector<HTMLIFrameElement>("iframe.room-frame");

function post(
  data: unknown,
  source: unknown,
  origin: string,
  ports: unknown[] = [],
): void {
  const e = new Event("message");
  Object.defineProperties(e, {
    source: { value: source },
    origin: { value: origin },
    data: { value: data },
    ports: { value: ports },
  });
  act(() => {
    window.dispatchEvent(e);
  });
}

/** A message of the door, from the room's frame at the room's origin. */
const fromDoor = (
  data: Record<string, unknown>,
  over: { source?: unknown; origin?: string } = {},
): void =>
  post(
    { kind: "herta-room", ...data },
    over.source ?? frame()?.contentWindow,
    over.origin ?? ROOM,
  );
const fromPage = (m: Record<string, unknown>): void =>
  fromDoor({ t: "room", m });

async function ready(room: ReturnType<typeof withRoom>): Promise<void> {
  await waitFor(() => expect(room.calls.decision).toBeGreaterThan(0));
  await act(async () => {});
}

/** Click to the frame mounted, hello answered and the port passed. */
async function toEnter(s: ReturnType<typeof setup>): Promise<void> {
  await ready(s.room);
  act(() => {
    runShortcut("toggleRoom");
  });
  await waitFor(() => expect(s.room.calls.enter).toEqual(["hand"]));
  act(() => {
    s.room.emit({
      type: "open",
      by: "hand",
      form: "live",
      config: { c: 1 },
      host: { h: 1 },
      picture: PICTURE,
    });
  });
  expect(frame()).not.toBeNull();
  fromDoor({ t: "hello", door: 2 });
  await waitFor(() => expect(s.room.calls.doorHello).toBe(1));
  await act(async () => {});
  post({ kind: ROOM_PORT_MESSAGE }, window, window.location.origin, ["PORT"]);
  await waitFor(() =>
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "enter", picture: PICTURE },
    }),
  );
}

async function toShown(s: ReturnType<typeof setup>): Promise<void> {
  await toEnter(s);
  fromPage({ kind: "screen", what: "laid" });
  await waitFor(() =>
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "go" },
    }),
  );
  fromPage({ kind: "screen", what: "entered", frames: 300 });
}

afterEach(() => {
  resetRoomStoreForTest();
});

describe("RoomLayer: the way in (ADR 0090; amendment 2026-12-18, 4)", () => {
  it("reports the adapter before it asks for the decision", async () => {
    const s = setup();
    await ready(s.room);
    // jsdom has no WebGPU: no adapter.
    expect(s.room.calls.adapter).toEqual([null]);
  });

  it("mounts the frame on main's open, unseen, on the room's scheme, with no allow and no sandbox", async () => {
    const s = setup();
    await toEnter(s);
    const f = frame();
    expect(f?.getAttribute("src")).toBe(ROOM_FRAME_URL);
    expect(f?.hasAttribute("allow")).toBe(false);
    expect(f?.hasAttribute("sandbox")).toBe(false);
    const layer = screen.getByTestId("room-layer");
    expect(layer).not.toHaveClass("is-revealed");
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("under").inert).toBeFalsy();
    expect(topOverlay()).toBeNull();
    // The port went to the frame with the door's tag, as a transfer.
    expect(s.sent).toContainEqual({
      m: { kind: "herta-room", t: "port" },
      transfer: ["PORT"],
    });
  });

  it("names the frame without a title, which the browser would show as a tip over the room", async () => {
    const s = setup();
    await toEnter(s);
    expect(frame()?.hasAttribute("title")).toBe(false);
    expect(frame()?.getAttribute("aria-label")).toBe("Off-screen");
  });

  it("answers the door's questions from main's open", async () => {
    const s = setup();
    await toEnter(s);
    fromDoor({ t: "ask", id: 1, what: "config" });
    fromDoor({ t: "ask", id: 2, what: "host" });
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "answer",
      id: 1,
      v: { c: 1 },
    });
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "answer",
      id: 2,
      v: { h: 1 },
    });
  });

  it("ignores a message from another origin or another source", async () => {
    const s = setup();
    await ready(s.room);
    act(() => {
      runShortcut("toggleRoom");
    });
    await waitFor(() => expect(s.room.calls.enter).toHaveLength(1));
    act(() => {
      s.room.emit({
        type: "open",
        by: "hand",
        form: "rest",
        config: {},
        host: {},
        picture: null,
      });
    });
    fromDoor({ t: "hello", door: 2 }, { origin: "https://example.com" });
    fromDoor({ t: "hello", door: 2 }, { source: window });
    await act(async () => {});
    expect(s.room.calls.doorHello).toBe(0);
    // The port from another source is not taken either.
    fromDoor({ t: "hello", door: 2 });
    await waitFor(() => expect(s.room.calls.doorHello).toBe(1));
    post(
      { kind: ROOM_PORT_MESSAGE },
      frame()?.contentWindow,
      window.location.origin,
      ["X"],
    );
    post({ kind: ROOM_PORT_MESSAGE }, window, ROOM, ["Y"]);
    expect(s.sent.filter((x) => x.m.t === "port")).toEqual([]);
  });

  it("reveals the frame on laid: on top, focused, the app under it inert, the dialogs not", async () => {
    const s = setup();
    screen.getByTestId("before").focus();
    await toEnter(s);
    fromPage({ kind: "state", state: "rest" });
    expect(s.room.calls.reports).toEqual([{ kind: "state", state: "rest" }]);
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "leaveon", on: "escape" },
    });
    fromPage({ kind: "screen", what: "laid" });
    const layer = screen.getByTestId("room-layer");
    expect(layer).toHaveClass("is-revealed");
    expect(layer).toHaveAttribute("aria-label", "Off-screen");
    expect(
      screen.getByText(/Click the monitor or press Esc/),
    ).toBeInTheDocument();
    await waitFor(() => expect(topOverlay()).toBe("room"));
    await waitFor(() => expect(document.activeElement).toBe(frame()));
    expect(screen.getByTestId("under").inert).toBe(true);
    expect(screen.getByTestId("before").inert).toBe(true);
    expect(screen.getByTestId("dialog").inert).toBeFalsy();
    expect(layer.inert).toBeFalsy();
    expect(screen.getByTestId("room-drag")).toBeInTheDocument();
    await waitFor(() =>
      expect(s.msgs()).toContainEqual({
        kind: "herta-room",
        t: "msg",
        m: { kind: "go" },
      }),
    );
    fromPage({ kind: "screen", what: "entered" });
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "breathe", on: true },
    });
    expect(screen.getByTestId("room-layer").dataset.phase).toBe("shown");
  });

  it("does not breathe once the Trailblazer knows the way back", async () => {
    const s = setup({
      settings: { ...ROOM_SETTINGS_DEFAULT, knowsWayBack: true },
    });
    await toShown(s);
    expect(
      s.msgs().filter((m) => (m.m as { kind?: string })?.kind === "breathe"),
    ).toEqual([]);
  });

  it("goes back to idle when main refuses", async () => {
    const s = setup({ enter: false });
    await ready(s.room);
    act(() => {
      runShortcut("toggleRoom");
    });
    await waitFor(() => expect(s.room.calls.enter).toEqual(["hand"]));
    await act(async () => {});
    expect(frame()).toBeNull();
    // Asked again: it asks main again.
    act(() => {
      runShortcut("toggleRoom");
    });
    await waitFor(() => expect(s.room.calls.enter).toHaveLength(2));
  });
});

describe("RoomLayer: the way back", () => {
  it("plays back on main's word, fades out, gives the focus back, and says the frame is gone", async () => {
    const s = setup();
    screen.getByTestId("before").focus();
    await toShown(s);
    // The door's keys: the room's own asks to leave, the sheet's opens it,
    // Escape (the page's own report) and others are left alone.
    fromDoor({ t: "key", key: "Escape", code: "Escape" });
    fromDoor({ t: "key", key: "n", code: "KeyN", ctrl: true });
    expect(s.room.calls.askLeave).toBe(0);
    fromDoor({ t: "key", key: "/", code: "Slash", ctrl: true });
    expect(sheetOpened).toBe(1);
    fromDoor({ t: "key", key: "H", code: "KeyH", ctrl: true, shift: true });
    expect(s.room.calls.askLeave).toBe(1);
    act(() => s.room.emit({ type: "play_back" }));
    expect(s.msgs().at(-1)).toEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "leave" },
    });
    fromPage({ kind: "screen", what: "left" });
    expect(screen.getByTestId("room-layer")).toHaveClass("is-fading");
    await waitFor(() => expect(frame()).toBeNull());
    expect(s.room.calls.left).toBe(1);
    expect(screen.getByTestId("under").inert).toBeFalsy();
    expect(topOverlay()).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("before")),
    );
  });

  it("asks to leave on Escape in the app's document while the room is on top", async () => {
    const s = setup();
    await toShown(s);
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(s.room.calls.askLeave).toBe(1);
    // The room's own key does the same.
    act(() => {
      runShortcut("toggleRoom");
    });
    expect(s.room.calls.askLeave).toBe(2);
  });

  it("remembers the way back after a return by the monitor", async () => {
    const s = setup();
    await toShown(s);
    fromPage({ kind: "screen", what: "ask leave", via: "pointer" });
    await waitFor(() =>
      expect(s.room.calls.setSettings).toEqual([
        { ...ROOM_SETTINGS_DEFAULT, knowsWayBack: true },
      ]),
    );
    expect(s.room.calls.reports).toContainEqual({
      kind: "screen",
      what: "ask leave",
      via: "pointer",
    });
  });

  it("removes the frame at once on main's cut while opening", async () => {
    const s = setup();
    await toEnter(s);
    act(() => s.room.emit({ type: "cut", why: "an approval is waiting" }));
    expect(frame()).toBeNull();
    expect(s.room.calls.left).toBe(1);
    expect(s.room.calls.dead).toBe(0);
  });

  it("passes the data worker's death to the page", async () => {
    const s = setup();
    await toShown(s);
    act(() => s.room.emit({ type: "data_gone", code: 3 }));
    expect(s.msgs().at(-1)).toEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "dw-gone", code: 3 },
    });
  });

  it("closes with a cut when Settings turns the room off", async () => {
    const s = setup();
    await toShown(s);
    await act(async () => {
      await setRoomSettings(s.mock.bridge, {
        ...ROOM_SETTINGS_DEFAULT,
        on: false,
      });
    });
    expect(frame()).toBeNull();
    expect(s.room.calls.left).toBe(1);
  });
});

describe("RoomLayer: a room that fails says so (amendment 2026-12-30)", () => {
  const note = (): string => screen.getByTestId("room-note").textContent ?? "";
  const failNow = async (s: ReturnType<typeof setup>): Promise<void> => {
    await act(async () => {
      s.room.emit({ type: "cut", why: "the room failed", failed: true });
    });
  };

  it("after an entry main refused, for a while, and takes it back when asked again", async () => {
    const s = setup({ enter: false });
    await ready(s.room);
    expect(note()).toBe("");
    act(() => {
      runShortcut("toggleRoom");
    });
    await waitFor(() =>
      expect(note()).toBe("Off-screen could not open. Please try again."),
    );
    expect(screen.getByTestId("room-note")).toHaveAttribute("role", "status");
    act(() => {
      runShortcut("toggleRoom");
    });
    expect(note()).toBe("");
    await waitFor(() => expect(note()).not.toBe(""));
    vi.useFakeTimers();
    try {
      // The words' own clock started with the real timers: say them again.
      act(() => {
        runShortcut("toggleRoom");
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(note()).not.toBe("");
      act(() => {
        vi.advanceTimersByTime(ROOM_NOTE_MS);
      });
      expect(note()).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("points to Settings when no form is left, though the button is gone", async () => {
    const s = setup();
    await toShown(s);
    s.room.state.decision = { form: null, passed: [] };
    await failNow(s);
    expect(frame()).toBeNull();
    await waitFor(() =>
      expect(note()).toBe(
        "Off-screen stopped working and was closed. Please see Settings → Off-screen for the reason.",
      ),
    );
  });

  it("says nothing of a refusal over a waiting approval, or of a room that closed for one", async () => {
    const s = setup();
    await toShown(s);
    const read = s.room.calls.decision;
    act(() => s.room.emit({ type: "cut", why: "an approval is waiting" }));
    // The decision is read again all the same: a visit has ended.
    await waitFor(() => expect(s.room.calls.decision).toBe(read + 1));
    await act(async () => {});
    expect(note()).toBe("");
    act(() => {
      s.mock.emitOverlay({
        kind: "pending",
        overlay: {
          kind: "pending-permission",
          requestId: "r1",
          risk: "network",
          tool: "bash",
          summary: "x",
        },
      });
    });
    await failNow(s);
    expect(note()).toBe("");
  });
});

describe("RoomLayer: what the Trailblazer is owed (ADR 0090 §8)", () => {
  it("lights her monitor on main's word, though the way back is known", async () => {
    const s = setup({
      settings: { ...ROOM_SETTINGS_DEFAULT, knowsWayBack: true },
    });
    await toShown(s);
    const lit = () =>
      s.msgs().filter((m) => (m.m as { kind?: string })?.kind === "breathe");
    expect(lit()).toEqual([]);
    act(() => s.room.emit({ type: "glow" }));
    expect(lit()).toEqual([
      { kind: "herta-room", t: "msg", m: { kind: "breathe", on: true } },
    ]);
  });
});

describe("RoomLayer: standby (ADR 0090 §7)", () => {
  const CLEAR = {
    overlayOpen: false,
    voicePlaying: false,
    reducedMotion: false,
    pageHidden: false,
  };

  /** Main's own entry: nothing is asked here. */
  async function toShownByStandby(s: ReturnType<typeof setup>): Promise<void> {
    await ready(s.room);
    act(() => {
      s.room.emit({
        type: "open",
        by: "standby",
        form: "rest",
        config: { c: 1 },
        host: { h: 1 },
        picture: PICTURE,
      });
    });
    expect(frame()).not.toBeNull();
    fromDoor({ t: "hello", door: 2 });
    await waitFor(() => expect(s.room.calls.doorHello).toBe(1));
    await act(async () => {});
    post({ kind: ROOM_PORT_MESSAGE }, window, window.location.origin, ["PORT"]);
    fromPage({ kind: "state", state: "rest" });
    fromPage({ kind: "screen", what: "laid" });
    await waitFor(() =>
      expect(s.msgs()).toContainEqual({
        kind: "herta-room",
        t: "msg",
        m: { kind: "go" },
      }),
    );
    fromPage({ kind: "screen", what: "entered", frames: 300 });
  }

  it("tells main what it knows of itself, and again when an overlay opens", async () => {
    const s = setup();
    await ready(s.room);
    expect(s.room.calls.facts).toEqual([CLEAR]);
    act(() => {
      pushOverlay("settings", 60);
    });
    expect(s.room.calls.facts.at(-1)).toEqual({ ...CLEAR, overlayOpen: true });
    act(() => {
      popOverlay("settings");
    });
    expect(s.room.calls.facts.at(-1)).toEqual(CLEAR);
  });

  it("tells main when its page counts as hidden, and when it is seen again", async () => {
    const s = setup();
    await ready(s.room);
    let hidden = true;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
    try {
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(s.room.calls.facts.at(-1)).toEqual({ ...CLEAR, pageHidden: true });
      hidden = false;
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(s.room.calls.facts.at(-1)).toEqual(CLEAR);
    } finally {
      // The prototype's own getter again.
      Reflect.deleteProperty(document, "hidden");
    }
  });

  it("does not count the room itself as an overlay that is open", async () => {
    const s = setup();
    await toShown(s);
    expect(topOverlay()).toBe("room");
    expect(s.room.calls.facts.at(-1)).toEqual(CLEAR);
  });

  it("mounts on standby's open with nothing asked, and makes any key the way back", async () => {
    const s = setup();
    await toShownByStandby(s);
    expect(s.room.calls.enter).toEqual([]);
    expect(s.room.calls.left).toBe(0);
    expect(s.msgs()).toContainEqual({
      kind: "herta-room",
      t: "msg",
      m: { kind: "leaveon", on: "anykey" },
    });
    expect(screen.getByTestId("room-layer").dataset.phase).toBe("shown");
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    const key = new KeyboardEvent("keydown", {
      key: "a",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(key);
    });
    expect(s.room.calls.askLeave).toBe(1);
    // The key is the way back and nothing else.
    expect(key.defaultPrevented).toBe(true);
    // A key the door tells opens no sheet as the room goes.
    fromDoor({ t: "key", key: "/", code: "Slash", ctrl: true });
    expect(sheetOpened).toBe(0);
  });

  it("gives a shortcut's key to the way back too: by standby the sheet's key opens no sheet", async () => {
    const s = setup();
    await toShownByStandby(s);
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    fireEvent.keyDown(window, { key: "/", code: "Slash", ctrlKey: true });
    expect(sheetOpened).toBe(0);
    expect(s.room.calls.askLeave).toBe(1);
  });

  it("leaves the sheet's key alone in a room entered by hand", async () => {
    const s = setup();
    await toShown(s);
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    fireEvent.keyDown(window, { key: "/", code: "Slash", ctrlKey: true });
    expect(sheetOpened).toBe(1);
    expect(s.room.calls.askLeave).toBe(0);
  });

  it("does not mount standby's room over an open overlay, and tells main", async () => {
    const s = setup();
    await ready(s.room);
    act(() => {
      pushOverlay("settings", 60);
    });
    act(() => {
      s.room.emit({
        type: "open",
        by: "standby",
        form: "rest",
        config: {},
        host: {},
        picture: null,
      });
    });
    expect(frame()).toBeNull();
    expect(s.room.calls.left).toBe(1);
    act(() => {
      popOverlay("settings");
    });
  });

  it("passes main's build and let-go of the touchable scene on to the page", async () => {
    const s = setup();
    await toShown(s);
    for (const [what, m] of [
      ["build", { kind: "build" }],
      ["letgo", { kind: "letgo" }],
      ["drop", { kind: "form", form: "rest" }],
    ] as const) {
      act(() => {
        s.room.emit({ type: "scene", do: what });
      });
      expect(s.msgs().at(-1)).toEqual({ kind: "herta-room", t: "msg", m });
    }
  });

  it("tells main of a press in the room, and of nothing else about it", async () => {
    const s = setup();
    await toShown(s);
    expect(s.room.calls.press).toBe(0);
    act(() => {
      fromDoor({ t: "press", x: 640, y: 300 });
      fromDoor({ t: "press" }, { origin: "https://example.com" });
    });
    expect(s.room.calls.press).toBe(1);
  });

  it("passes main's rest on to the page, and its end", async () => {
    const s = setup();
    await toShownByStandby(s);
    for (const on of [true, false]) {
      act(() => {
        s.room.emit({ type: "still", on });
      });
      expect(s.msgs().at(-1)).toEqual({
        kind: "herta-room",
        t: "msg",
        m: { kind: "still", on },
      });
    }
  });
});
