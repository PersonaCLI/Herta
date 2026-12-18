import { describe, expect, it } from "vitest";
import { ROOM_PORT_MESSAGE } from "../../../shared/room.js";
import {
  readDoorMessage,
  readPortMessage,
  roomKeyAction,
} from "./room-messages.js";

const ROOM = "herta-room://room";
const frame = { name: "the room's frame" };
const other = { name: "another frame" };

const msg = (
  data: unknown,
  over: Partial<{ source: unknown; origin: string }> = {},
) => ({
  source: frame,
  origin: ROOM,
  data,
  ...over,
});

describe("messages from the room's frame (ADR 0090 §3)", () => {
  it("are taken only from the room's own frame, at the room's origin, with its tag", () => {
    const hello = { kind: "herta-room", t: "hello", door: 2 };
    expect(readDoorMessage(msg(hello), frame)).toEqual({ t: "hello", door: 2 });
    expect(readDoorMessage(msg(hello, { source: other }), frame)).toBeNull();
    expect(readDoorMessage(msg(hello, { source: window }), frame)).toBeNull();
    expect(
      readDoorMessage(msg(hello, { origin: "https://example.com" }), frame),
    ).toBeNull();
    expect(
      readDoorMessage(msg(hello, { origin: "herta-app://app" }), frame),
    ).toBeNull();
    expect(readDoorMessage(msg({ ...hello, kind: "other" }), frame)).toBeNull();
    expect(readDoorMessage(msg(null), frame)).toBeNull();
    expect(readDoorMessage(msg("hello"), frame)).toBeNull();
    // No frame mounted: nothing is anybody's.
    expect(readDoorMessage(msg(hello, { source: null }), null)).toBeNull();
    expect(
      readDoorMessage(msg({ kind: "herta-room", t: "unknown" }), frame),
    ).toBeNull();
  });

  it("reads the door's questions, reports, pongs, keys and the top edge", () => {
    const tag = { kind: "herta-room" };
    expect(
      readDoorMessage(msg({ ...tag, t: "ask", id: 3, what: "config" }), frame),
    ).toEqual({ t: "ask", id: 3, what: "config" });
    expect(
      readDoorMessage(
        msg({ ...tag, t: "room", m: { kind: "screen", what: "laid" } }),
        frame,
      ),
    ).toEqual({
      t: "room",
      m: { kind: "screen", what: "laid" },
    });
    expect(
      readDoorMessage(msg({ ...tag, t: "room", m: "laid" }), frame),
    ).toBeNull();
    expect(
      readDoorMessage(msg({ ...tag, t: "pong", n: 4, up: true }), frame),
    ).toEqual({ t: "pong", n: 4 });
    expect(
      readDoorMessage(
        msg({
          ...tag,
          t: "key",
          key: "H",
          code: "KeyH",
          ctrl: true,
          alt: false,
          shift: true,
          meta: false,
          repeat: false,
        }),
        frame,
      ),
    ).toEqual({
      t: "key",
      key: {
        key: "H",
        code: "KeyH",
        ctrlKey: true,
        altKey: false,
        shiftKey: true,
        metaKey: false,
        repeat: false,
      },
    });
    expect(
      readDoorMessage(msg({ ...tag, t: "edge", near: true }), frame),
    ).toEqual({ t: "edge", near: true, tap: false });
    expect(
      readDoorMessage(msg({ ...tag, t: "edge", near: true, tap: true }), frame),
    ).toEqual({ t: "edge", near: true, tap: true });
    expect(
      readDoorMessage(msg({ ...tag, t: "edge", near: "yes" }), frame),
    ).toBeNull();
  });

  it("reads a press as a press and nothing more", () => {
    expect(
      readDoorMessage(
        msg({ kind: "herta-room", t: "press", x: 640, y: 300 }),
        frame,
      ),
    ).toEqual({ t: "press" });
  });
});

describe("the data worker's port, from main through this window", () => {
  const win = { location: { origin: "herta-app://app" } };
  const port = { name: "port" };
  const posted = (
    over: Partial<{
      source: unknown;
      origin: string;
      data: unknown;
      ports: unknown[];
    }> = {},
  ) => ({
    source: win,
    origin: "herta-app://app",
    data: { kind: ROOM_PORT_MESSAGE },
    ports: [port],
    ...over,
  });

  it("is taken only from this window, at its own origin, with the preload's tag", () => {
    expect(readPortMessage(posted(), win)).toBe(port);
    expect(readPortMessage(posted({ source: frame }), win)).toBeNull();
    expect(readPortMessage(posted({ origin: ROOM }), win)).toBeNull();
    expect(
      readPortMessage(posted({ data: { kind: "herta-room" } }), win),
    ).toBeNull();
    expect(readPortMessage(posted({ ports: [] }), win)).toBeNull();
  });
});

describe("keys the door tells", () => {
  const key = (k: string, over: Record<string, boolean> = {}) => ({
    key: k,
    code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    ...over,
  });

  it("are acted on for the room's own key and the cheat sheet's, from the shortcut table", () => {
    expect(
      roomKeyAction(key("H", { ctrlKey: true, shiftKey: true }), false),
    ).toBe("leave");
    expect(
      roomKeyAction(key("H", { metaKey: true, shiftKey: true }), true),
    ).toBe("leave");
    expect(
      roomKeyAction({ ...key("/", { ctrlKey: true }), code: "Slash" }, false),
    ).toBe("shortcuts");
  });

  it("are ignored otherwise: Escape is the page's own report, and other commands stay with the room", () => {
    expect(roomKeyAction(key("Escape"), false)).toBeNull();
    expect(roomKeyAction(key("n", { ctrlKey: true }), false)).toBeNull();
    expect(roomKeyAction(key("b", { ctrlKey: true }), false)).toBeNull();
    expect(roomKeyAction(key("a"), false)).toBeNull();
    expect(
      roomKeyAction(
        key("H", { ctrlKey: true, shiftKey: true, repeat: true }),
        false,
      ),
    ).toBeNull();
  });
});
