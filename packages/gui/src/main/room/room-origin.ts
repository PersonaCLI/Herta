/**
 * The room's address (ADR 0090 §5), with nothing imported: main's scheme
 * handler and the data worker's process both read it.
 */

export const ROOM_SCHEME = "herta-room";
export const ROOM_HOST = "room";
export const ROOM_ORIGIN = `${ROOM_SCHEME}://${ROOM_HOST}`;

/** The engine's four URL roots, and the manifest folder each one names. */
export const ROOM_ENGINE_ROOTS: Readonly<Record<string, string>> = {
  live: "her_3d/tail_live/",
  h3: "her_3d/",
  s2: "stage2/",
  c1: "combined1/",
};

/**
 * The app's own root: the room's page as the app frames it and its door
 * (`packages/gui/room/door`). Code only; the data worker knows no such root.
 */
export const ROOM_DOOR_PREFIX = "app/";

/** Every URL root the scheme answers. */
export const ROOM_URL_ROOTS: Readonly<Record<string, string>> = {
  ...ROOM_ENGINE_ROOTS,
  app: ROOM_DOOR_PREFIX,
};

/** The room's entry page: the one document the frame may be at. */
export const ROOM_ENTRY_PATH = "app/room.html";
export const ROOM_ENTRY_URL = `${ROOM_ORIGIN}/app/room.html`;
