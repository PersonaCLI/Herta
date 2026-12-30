import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { type RoomNote as Note, useRoomNote } from "./room-store.js";

/** A form is still offered: ask again. None is: Settings says why. */
export function roomNoteKey(note: Note): MessageKey {
  if (note.shown)
    return note.again ? "room.failed.stopped" : "room.failed.stoppedSee";
  return note.again ? "room.failed.open" : "room.failed.openSee";
}

/**
 * What the app says of a room opened by hand that failed (ADR 0090
 * amendment 2026-12-30): one line for a few seconds, where the tip of the
 * room's button shows. It is placed by the window's edge and not by the
 * button, which leaves the bar when no form is left. The element stays in
 * the document while it is empty, so a screen reader hears the words come.
 */
export function RoomNote(): JSX.Element {
  const t = useT();
  const note = useRoomNote();
  return (
    <div className="room-note" role="status" data-testid="room-note">
      {note !== null && (
        <span className="tip tip--text">{t(roomNoteKey(note))}</span>
      )}
    </div>
  );
}
