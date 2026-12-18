/**
 * The lab's unseen run (ADR 0090 amendment 2026-12-18 (2), owner: "Add a
 * lab switch"). A check of the real app from the source tree, driven over
 * the debugging port, must put nothing on the owner's screen: no window,
 * no taskbar button, no tray icon, no focus taken, no sound.
 *
 * It is a lever for a run from the source tree only. An installed app
 * never reads the name, as it never reads the dev renderer's address or
 * the update feed's (`install-mode.ts`): there the window is the owner's,
 * and one that cannot be seen or focused would be a broken app.
 *
 * Two things follow from it, both in `index.ts` and nowhere else:
 * the window is made with `UNSEEN_WINDOW` and never shown, and the room's
 * host is told the window is on screen (`roomWindowState`), since a room
 * refuses to open in a window that is not. That rule is the guard's and
 * stays tested there; an unseen run does not exercise it. A finished
 * turn's system notification is not held back: an unseen run is for checks
 * that run no turn.
 */
export const LAB_UNSEEN_ENV = "HERTA_LAB_UNSEEN";

/** Pure, for tests: whether this run is the lab's unseen one. */
export function labUnseen(facts: {
  readonly installed: boolean;
  readonly value: string | undefined;
}): boolean {
  return !facts.installed && facts.value === "1";
}

/**
 * Standby in the lab's unseen run (ADR 0090 §7, build step 6). Standby
 * waits for the machine to be left alone, and a check cannot ask the
 * owner to stop typing for ten minutes. With this name set to a number in
 * an unseen run, standby's clock runs that many times faster, and the
 * machine counts as left alone since the app started or the room last
 * closed, with the app's window the focused one. The rule itself
 * (`room-standby.ts`) is read as it is, and everything else it waits on
 * is real: the battery, a locked screen, a turn, an approval.
 */
export const LAB_STANDBY_SPEED_ENV = "HERTA_LAB_STANDBY_SPEED";

/** Pure, for tests: the speed, or null where standby's clock is the real
 *  one. Only an unseen run reads it, so an installed app never does. */
export function labStandbySpeed(facts: {
  readonly unseen: boolean;
  readonly value: string | undefined;
}): number | null {
  if (!facts.unseen || facts.value === undefined) return null;
  const n = Number(facts.value);
  return Number.isFinite(n) && n >= 1 && n <= 600 ? n : null;
}

/**
 * The touchable scene in the lab's unseen run (ADR 0090 §6 and §9, build
 * step 7). Its let-go waits minutes without a press, and its memory line
 * sits above what this PC's scene ever takes: a check can wait for
 * neither. With these names set in an unseen run, the let-go comes after
 * that many seconds and the line sits at that many MiB. The keeper
 * (`room/room-scene.ts`) is read as it is.
 */
export const LAB_SCENE_LETGO_ENV = "HERTA_LAB_SCENE_LETGO_S";
export const LAB_SCENE_LINE_ENV = "HERTA_LAB_SCENE_LINE_MB";

/** Pure, for tests: the limits the lab names, each null where the app's
 *  own stands. Only an unseen run reads them, so an installed app never
 *  does. */
export function labSceneLimits(facts: {
  readonly unseen: boolean;
  readonly letGoSeconds: string | undefined;
  readonly lineMb: string | undefined;
}): { readonly letGoMs: number | null; readonly lineBytes: number | null } {
  const read = (value: string | undefined, min: number, max: number) => {
    if (!facts.unseen || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const seconds = read(facts.letGoSeconds, 5, 3600);
  const mb = read(facts.lineMb, 256, 65536);
  return {
    letGoMs: seconds === null ? null : seconds * 1000,
    lineBytes: mb === null ? null : mb * 1024 * 1024,
  };
}

/** What an unseen window is made with, over the app's own options. */
export const UNSEEN_WINDOW = Object.freeze({
  show: false,
  skipTaskbar: true,
  focusable: false,
} as const);

/**
 * What an unseen window's page is made with: Chromium stops drawing a
 * page it holds hidden, and the room is a drawn thing.
 */
export const UNSEEN_PAGE = Object.freeze({
  backgroundThrottling: false,
} as const);
