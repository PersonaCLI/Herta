/**
 * When standby may start (ADR 0090 §7): the room shown by itself after the
 * machine has been left alone for some minutes.
 *
 * Main holds the facts it owns and refuses on them whatever the interface
 * asks. The rule is a pure function, as `attention.ts` is: the caller reads
 * `powerMonitor`, the window and the session, and this file says yes or no.
 */

/** The waits Settings offers, in minutes. */
export const STANDBY_MINUTES = [5, 10, 15, 30] as const;
export type StandbyMinutes = (typeof STANDBY_MINUTES)[number];
/** On by default, after ten minutes. */
export const DEFAULT_STANDBY_MINUTES: StandbyMinutes = 10;

/** After this long in standby the room holds its picture and draws once a
 *  minute for the clock. */
export const STANDBY_REST_AFTER_MS = 30 * 60_000;

export interface StandbyFacts {
  /** Settings: standby is on. */
  readonly enabled: boolean;
  readonly afterMinutes: StandbyMinutes;
  /** A form of the room is offered on this PC in this run. */
  readonly roomOffered: boolean;
  /** The room is shown or opening already. */
  readonly roomOpen: boolean;
  /** Seconds since any keyboard or pointer input on the machine. */
  readonly idleSeconds: number;
  /** The app's window was the focused one when the input stopped. */
  readonly focusedAtLastInput: boolean;
  /** The window is on screen (not closed to the tray). */
  readonly windowShown: boolean;
  readonly windowMinimized: boolean;
  /** The interface's page counts as hidden: a covered window. */
  readonly pageHidden: boolean;
  readonly screenLocked: boolean;
  readonly turnInFlight: boolean;
  readonly runInFlight: boolean;
  readonly approvalWaiting: boolean;
  /** Settings, the shortcut sheet, a menu or any other overlay is open. */
  readonly overlayOpen: boolean;
  readonly voicePlaying: boolean;
  /** A screen reader or other assistive technology is reported. */
  readonly assistiveTechnology: boolean;
  readonly onBattery: boolean;
  readonly reducedMotion: boolean;
}

export type StandbyRefusal =
  | "off"
  | "not_offered"
  | "open"
  | "reduced_motion"
  | "assistive"
  | "hidden"
  | "minimized"
  | "page_hidden"
  | "locked"
  | "approval"
  | "turn"
  | "run"
  | "overlay"
  | "voice"
  | "battery"
  | "not_focused"
  | "not_idle";

/**
 * null when standby may start now; otherwise the first reason it may not.
 * The order is fixed so a log line names one cause: what the Trailblazer
 * chose, then what the window is doing, then what the session is doing,
 * then the machine's idleness.
 */
export function standbyRefusal(f: StandbyFacts): StandbyRefusal | null {
  if (!f.enabled) return "off";
  if (!f.roomOffered) return "not_offered";
  if (f.roomOpen) return "open";
  // With reduced motion, standby never starts by itself.
  if (f.reducedMotion) return "reduced_motion";
  if (f.assistiveTechnology) return "assistive";
  if (!f.windowShown) return "hidden";
  if (f.windowMinimized) return "minimized";
  // A covered window draws nothing: nobody would see the room, and the
  // picture taken for its monitor would be an old frame.
  if (f.pageHidden) return "page_hidden";
  if (f.screenLocked) return "locked";
  if (f.approvalWaiting) return "approval";
  if (f.turnInFlight) return "turn";
  if (f.runInFlight) return "run";
  if (f.overlayOpen) return "overlay";
  if (f.voicePlaying) return "voice";
  if (f.onBattery) return "battery";
  // A film or a call in another program is not an empty chair.
  if (!f.focusedAtLastInput) return "not_focused";
  if (!(f.idleSeconds >= f.afterMinutes * 60)) return "not_idle";
  return null;
}

/** A setting read from disk: anything but an offered wait is the default. */
export function normalizeStandbyMinutes(value: unknown): StandbyMinutes {
  return STANDBY_MINUTES.includes(value as StandbyMinutes)
    ? (value as StandbyMinutes)
    : DEFAULT_STANDBY_MINUTES;
}

/**
 * Whose idleness it is. The machine's idle time says nothing about where
 * the input went, so main samples it every few seconds with the window's
 * focus and keeps the focus seen at the last sample that followed an input.
 */
export interface IdleTrack {
  /** The idle time at the last sample, in seconds. */
  readonly idleSeconds: number;
  /** When that sample was taken, in milliseconds. */
  readonly at: number;
  readonly focusedAtLastInput: boolean;
}

/** The idle counter is whole seconds and a timer fires late: an input is
 *  read only when the counter is short of the elapsed time by more than
 *  this. */
const IDLE_SLACK_SECONDS = 2;

/** Whether an input came between the last sample and this one. */
export function inputSince(
  prev: IdleTrack,
  sample: { readonly idleSeconds: number; readonly now: number },
): boolean {
  const elapsed = (sample.now - prev.at) / 1000;
  // Had nobody touched the machine, the counter would have grown by the
  // time that passed. A clock that went back counts as an input: the
  // focus is read again, which can only make standby wait.
  const untouched = prev.idleSeconds + elapsed;
  return elapsed < 0 || sample.idleSeconds < untouched - IDLE_SLACK_SECONDS;
}

export function trackIdle(
  prev: IdleTrack | null,
  sample: {
    readonly idleSeconds: number;
    readonly focused: boolean;
    readonly now: number;
  },
): IdleTrack {
  const next = { idleSeconds: sample.idleSeconds, at: sample.now };
  if (prev === null) return { ...next, focusedAtLastInput: sample.focused };
  return {
    ...next,
    focusedAtLastInput: inputSince(prev, sample)
      ? sample.focused
      : prev.focusedAtLastInput,
  };
}

/** Standby holds its picture after half an hour. */
export function standbyRests(shownForMs: number): boolean {
  return shownForMs >= STANDBY_REST_AFTER_MS;
}
