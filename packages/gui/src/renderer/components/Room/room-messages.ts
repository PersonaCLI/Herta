import {
  ROOM_FRAME_ORIGIN,
  ROOM_MESSAGE_TAG,
  ROOM_PORT_MESSAGE,
  type RoomPageReportWire,
} from "../../../shared/room.js";
import {
  type KeyLike,
  matchWindowShortcut,
} from "../../../shared/shortcuts.js";
import type { RoomKeyAction } from "./room-machine.js";

/**
 * What crosses the frame's edge (ADR 0090 §3, amendment 2026-12-14: "The
 * port", "Keys"), read as untrusted. A message counts only when it comes
 * from the room's own frame at the room's origin, with the room's tag; the
 * port only from this window, at this window's origin.
 */

/** A message of the door, as the interface takes it. */
export type DoorMessage =
  | { readonly t: "hello"; readonly door: unknown }
  | { readonly t: "ask"; readonly id: unknown; readonly what: unknown }
  | { readonly t: "room"; readonly m: RoomPageReportWire }
  | { readonly t: "pong"; readonly n: unknown }
  | { readonly t: "key"; readonly key: KeyLike }
  | { readonly t: "edge"; readonly near: boolean; readonly tap: boolean }
  | { readonly t: "press" };

interface MessageLike {
  readonly source: unknown;
  readonly origin: string;
  readonly data: unknown;
  readonly ports?: readonly unknown[];
}

const str = (v: unknown, max: number): string =>
  typeof v === "string" ? v.slice(0, max) : "";

/** The door's message, or null for anything else. */
export function readDoorMessage(
  e: MessageLike,
  frame: unknown,
): DoorMessage | null {
  if (frame === null || frame === undefined || e.source !== frame) return null;
  if (e.origin !== ROOM_FRAME_ORIGIN) return null;
  const d = e.data as Record<string, unknown> | null;
  if (typeof d !== "object" || d === null || d.kind !== ROOM_MESSAGE_TAG)
    return null;
  switch (d.t) {
    case "hello":
      return { t: "hello", door: d.door };
    case "ask":
      return { t: "ask", id: d.id, what: d.what };
    case "room":
      return typeof d.m === "object" && d.m !== null
        ? { t: "room", m: d.m as RoomPageReportWire }
        : null;
    case "pong":
      return { t: "pong", n: d.n };
    case "key":
      return {
        t: "key",
        key: {
          key: str(d.key, 24),
          code: str(d.code, 24),
          ctrlKey: d.ctrl === true,
          altKey: d.alt === true,
          shiftKey: d.shift === true,
          metaKey: d.meta === true,
          repeat: d.repeat === true,
        },
      };
    case "edge":
      return typeof d.near === "boolean"
        ? { t: "edge", near: d.near, tap: d.tap === true }
        : null;
    case "press":
      return { t: "press" };
    default:
      return null;
  }
}

/** The data worker's port, posted to this window by the preload. */
export function readPortMessage(e: MessageLike, win: unknown): unknown | null {
  if (win === null || win === undefined || e.source !== win) return null;
  const own = (win as { location?: { origin?: unknown } }).location?.origin;
  if (typeof own !== "string" || e.origin !== own) return null;
  const d = e.data as Record<string, unknown> | null;
  if (typeof d !== "object" || d === null || d.kind !== ROOM_PORT_MESSAGE)
    return null;
  return e.ports?.[0] ?? null;
}

/**
 * What a key told by the door does. Two keys only, matched against the
 * shortcut table: the room's own (back out) and the cheat sheet's. Every
 * other key is the room's; Escape in the frame is reported by the engine's
 * page itself as `ask leave`, so it is not acted on twice.
 */
export function roomKeyAction(
  key: KeyLike,
  mac: boolean,
): RoomKeyAction | null {
  const id = matchWindowShortcut(key, mac);
  if (id === "toggleRoom") return "leave";
  if (id === "showShortcuts") return "shortcuts";
  return null;
}
