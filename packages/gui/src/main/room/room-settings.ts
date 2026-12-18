import {
  normalizeRoomSettings,
  ROOM_SETTINGS_DEFAULT,
  type RoomSettings,
} from "../../shared/room.js";

/**
 * The room's settings on main's side (ADR 0090 §11): read once from the
 * global settings, kept in memory, written through on change. The form rule
 * reads `current()` at every decision, so turning the room off or on, or
 * lowering its form, needs no restart. The file is reached through the two
 * functions it is given; nothing here touches the disk itself.
 */
export interface RoomSettingsStore {
  /** The settings as last read or written; the defaults before the read. */
  current(): RoomSettings;
  /** The settings once the stored ones are read. */
  get(): Promise<RoomSettings>;
  /** Normalise, store, then keep. A failed write keeps the old settings. */
  set(next: unknown): Promise<RoomSettings>;
}

export function createRoomSettingsStore(deps: {
  /** The global settings' `room` field, unread. */
  readonly read: () => Promise<unknown>;
  readonly write: (next: RoomSettings) => Promise<void>;
}): RoomSettingsStore {
  let settings: RoomSettings = ROOM_SETTINGS_DEFAULT;
  const loaded = deps
    .read()
    .then((stored) => {
      settings = normalizeRoomSettings(stored);
    })
    .catch(() => undefined);
  return {
    current: () => settings,
    async get() {
      await loaded;
      return settings;
    },
    async set(next) {
      await loaded;
      const wanted = normalizeRoomSettings(next);
      await deps.write(wanted);
      settings = wanted;
      return settings;
    },
  };
}
