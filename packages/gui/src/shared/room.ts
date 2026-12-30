/**
 * The room's words between main and the interface (ADR 0090). Dependency
 * free: the preload, main and the renderer all read it.
 *
 * The interface's page frames the room and stands between it and main: the
 * framed page has no preload and no channel to main of its own, except the
 * one port to the data worker, which passes through the interface once.
 */

/** The three forms, lowest first: the picture alone, the rest view, the
 *  touchable scene. */
export type RoomFormName = "flat" | "rest" | "live";

/** Who asked for the room: the Trailblazer, or standby. */
export type RoomEntryBy = "hand" | "standby";

/** What the interface reports of the adapter WebGPU gave it. */
export interface RoomAdapterWire {
  readonly isFallback: boolean;
  readonly features: readonly string[];
  readonly limits: Readonly<Record<string, number>>;
  /** WebGPU's name for the adapter's maker, "" for none. */
  readonly vendor: string;
}

/** The form offered now, and why each higher one was passed over. */
export interface RoomDecisionView {
  /** null: the room is not offered on this PC in this run. */
  readonly form: RoomFormName | null;
  readonly passed: readonly {
    readonly form: RoomFormName;
    readonly why: string;
  }[];
}

/** What main asks the interface to do with the room's frame. */
export type RoomEventWire =
  | {
      readonly type: "open";
      readonly by: RoomEntryBy;
      readonly form: RoomFormName;
      /** The answers to the two questions the framed page's door asks. */
      readonly config: unknown;
      readonly host: unknown;
      /** The app as it looked when the room was asked for, JPEG. */
      readonly picture: Uint8Array | null;
    }
  | { readonly type: "play_back" }
  /** `failed`: the room broke down, which the interface tells whoever
   *  opened it by hand. */
  | { readonly type: "cut"; readonly why: string; readonly failed?: true }
  | { readonly type: "data_gone"; readonly code: number }
  /** Standby's rest (§7): the room holds its picture and steps the clock
   *  once a minute, or draws again before the way back. */
  | { readonly type: "still"; readonly on: boolean }
  /** Build the touchable scene behind the rest view, let it go once her
   *  hair is home (`letgo`, §6), or end it at once (`drop`, the memory line
   *  of §9): main's decision. */
  | { readonly type: "scene"; readonly do: "build" | "letgo" | "drop" }
  /** The Trailblazer is owed something (§8): the monitor on her desk glows
   *  until the room is left. */
  | { readonly type: "glow" };

/** A report of the framed page, as its door passed it to the interface. */
export interface RoomPageReportWire {
  readonly kind?: unknown;
  readonly what?: unknown;
  readonly why?: unknown;
  /** A `state` report's state, and the form a `fallback` fell from. */
  readonly state?: unknown;
  readonly from?: unknown;
}

/**
 * What the interface knows and main does not (ADR 0090 §7): standby waits
 * on each, and reduced motion also decides how a room entered by hand is
 * shown (§9). A hidden page refuses every entry (amendment 2026-12-20).
 * Main holds its own facts whatever the interface says here.
 */
export interface RoomInterfaceFacts {
  /** Settings, the shortcut sheet, a menu or any other overlay is open. */
  readonly overlayOpen: boolean;
  /** Her voice is playing. */
  readonly voicePlaying: boolean;
  readonly reducedMotion: boolean;
  /**
   * The page counts as hidden (`document.hidden`): its window is covered,
   * minimised or on another desktop, and it draws nothing. The picture main
   * takes of it for the monitor would be the last frame it drew.
   */
  readonly pageHidden: boolean;
}

/** The interface's facts read from the wire; null for anything else. */
export function readRoomInterfaceFacts(v: unknown): RoomInterfaceFacts | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const r = v as Partial<Record<keyof RoomInterfaceFacts, unknown>>;
  if (
    typeof r.overlayOpen !== "boolean" ||
    typeof r.voicePlaying !== "boolean" ||
    typeof r.reducedMotion !== "boolean" ||
    typeof r.pageHidden !== "boolean"
  )
    return null;
  return {
    overlayOpen: r.overlayOpen,
    voicePlaying: r.voicePlaying,
    reducedMotion: r.reducedMotion,
    pageHidden: r.pageHidden,
  };
}

/**
 * The message the preload posts to the interface's own window with the data
 * worker's port (ADR 0090 §3, "The port"). The page takes it only when the
 * message's source is its own window and its origin its own.
 */
export const ROOM_PORT_MESSAGE = "herta-room-port";

/**
 * The room's frame as the interface mounts it. The same address as main's
 * `room-origin.ts` (a test keeps the two equal): the renderer imports
 * nothing of main.
 */
export const ROOM_FRAME_ORIGIN = "herta-room://room";
export const ROOM_FRAME_URL = `${ROOM_FRAME_ORIGIN}/app/room.html`;
/** The tag on every message between the interface and the room's door. */
export const ROOM_MESSAGE_TAG = "herta-room";

/** Standby's choices of minutes (ADR 0090 §7). */
export const ROOM_STANDBY_MINUTES = [5, 10, 15, 30] as const;
export type RoomStandbyMinutes = (typeof ROOM_STANDBY_MINUTES)[number];

/**
 * The room's one field in the global settings (ADR 0090 §11). Read only
 * through `normalizeRoomSettings`, as Flow's is: a bad value falls back
 * field by field and never resets the rest of the file.
 */
export interface RoomSettings {
  /** The room is offered at all. */
  readonly on: boolean;
  /** The highest form the Trailblazer allows; the PC may draw a lower one. */
  readonly form: RoomFormName;
  /** Standby (§7): the room shown by itself after the machine was left
   *  alone for `standbyMinutes`. */
  readonly standby: boolean;
  readonly standbyMinutes: RoomStandbyMinutes;
  /** The Trailblazer has once come back by the monitor: its screen no
   *  longer breathes (§6). */
  readonly knowsWayBack: boolean;
}

export const ROOM_SETTINGS_DEFAULT: RoomSettings = {
  on: true,
  form: "live",
  standby: true,
  standbyMinutes: 10,
  knowsWayBack: false,
};

export function normalizeRoomSettings(v: unknown): RoomSettings {
  const d = ROOM_SETTINGS_DEFAULT;
  if (typeof v !== "object" || v === null || Array.isArray(v)) return d;
  const r = v as Partial<Record<keyof RoomSettings, unknown>>;
  const bool = (x: unknown, fallback: boolean): boolean =>
    typeof x === "boolean" ? x : fallback;
  return {
    on: bool(r.on, d.on),
    form:
      r.form === "live" || r.form === "rest" || r.form === "flat"
        ? r.form
        : d.form,
    standby: bool(r.standby, d.standby),
    standbyMinutes: ROOM_STANDBY_MINUTES.includes(
      r.standbyMinutes as RoomStandbyMinutes,
    )
      ? (r.standbyMinutes as RoomStandbyMinutes)
      : d.standbyMinutes,
    knowsWayBack: bool(r.knowsWayBack, d.knowsWayBack),
  };
}

/** What main's form rule reads of the settings: "off", or the highest form
 *  allowed. */
export function roomChoiceOf(s: RoomSettings): RoomFormName | "off" {
  return s.on ? s.form : "off";
}
