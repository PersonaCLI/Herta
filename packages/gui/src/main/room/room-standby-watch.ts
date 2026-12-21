import type { RoomInterfaceFacts } from "../../shared/room.js";
import type { RoomEntry, RoomWindow } from "./room-guard.js";
import {
  type IdleTrack,
  inputSince,
  type StandbyMinutes,
  type StandbyRefusal,
  standbyRefusal,
  standbyRests,
  trackIdle,
} from "./room-standby.js";

/**
 * Standby's watch (ADR 0090 §7): every few seconds main reads the machine
 * and the session, asks the rule (`room-standby.ts`), and enters the room
 * by itself when the rule says nothing against it. It also says when a
 * room that standby opened has been shown long enough to rest.
 *
 * Nothing here is Electron's: the facts come in as functions, so the whole
 * of it is tested under Node. The interface never asks for standby, and
 * what it reports of itself (an overlay, her voice, reduced motion) can
 * only make standby wait: until it has reported, standby does not start.
 */

export interface StandbyWatchDeps {
  /** Settings, read at every sample: a change needs no restart. */
  readonly settings: () => {
    readonly enabled: boolean;
    readonly afterMinutes: StandbyMinutes;
  };
  /** Whether a form of the room is offered now. Asked last: it reads the
   *  disk. */
  readonly offered: () => Promise<boolean>;
  /** The room as the host's guard has it. */
  readonly room: () => {
    readonly open: boolean;
    /** Who entered the room that is shown now; null while none is. */
    readonly shownBy: RoomEntry | null;
    readonly approvals: number;
    readonly window: RoomWindow;
  };
  /** Seconds since any keyboard or pointer input on the machine. */
  readonly idleSeconds: () => number;
  /** The app's window is the focused one. */
  readonly focused: () => boolean;
  readonly locked: () => boolean;
  readonly onBattery: () => boolean;
  readonly assistive: () => boolean;
  /** A turn, with its run, is in flight. */
  readonly turnInFlight: () => boolean;
  /** What the interface last said of itself; null: nothing yet. */
  readonly interfaceFacts: () => RoomInterfaceFacts | null;
  /** Enter the room by standby. Resolves to whether it opens. */
  readonly enter: () => Promise<boolean>;
  /** The standby room has been shown long enough: hold its picture. */
  readonly rest: () => void;
  /** Standby's clock, in milliseconds. */
  readonly now: () => number;
}

/** What a sample came to: standby started, or the first thing against it. */
export type StandbySample =
  | "started"
  /** The room would not open (the host's guard, or its data). */
  | "refused"
  /** The interface has not said anything of itself yet. */
  | "no_interface"
  /** Standby has started once since the last input. */
  | "spent"
  | StandbyRefusal;

export interface StandbyWatch {
  sample(): Promise<StandbySample>;
}

export function createStandbyWatch(deps: StandbyWatchDeps): StandbyWatch {
  let track: IdleTrack | null = null;
  /** Standby starts once per spell of idleness: a room that closed by
   *  itself (an approval, a failure) is not opened again until somebody
   *  has touched the machine. */
  let spent = false;
  /** When the standby room was first seen shown. */
  let shownSince: number | null = null;
  let rested = false;
  let busy = false;

  function restWhenDue(shownBy: RoomEntry | null, now: number): void {
    if (shownBy !== "standby") {
      shownSince = null;
      rested = false;
      return;
    }
    // A clock that went back restarts the wait: the room rests later,
    // never early.
    if (shownSince === null || now < shownSince) {
      shownSince = now;
      return;
    }
    if (!rested && standbyRests(now - shownSince)) {
      rested = true;
      deps.rest();
    }
  }

  async function decide(): Promise<StandbySample> {
    const now = deps.now();
    const sample = {
      idleSeconds: deps.idleSeconds(),
      focused: deps.focused(),
      now,
    };
    if (track !== null && inputSince(track, sample)) spent = false;
    track = trackIdle(track, sample);
    const room = deps.room();
    restWhenDue(room.shownBy, now);
    if (room.open) return "open";
    const settings = deps.settings();
    if (!settings.enabled) return "off";
    const iface = deps.interfaceFacts();
    if (iface === null) return "no_interface";
    const turn = deps.turnInFlight();
    const facts = {
      enabled: true,
      afterMinutes: settings.afterMinutes,
      roomOffered: true,
      roomOpen: false,
      idleSeconds: track.idleSeconds,
      focusedAtLastInput: track.focusedAtLastInput,
      windowShown: room.window !== "hidden",
      windowMinimized: room.window === "minimized",
      pageHidden: iface.pageHidden,
      screenLocked: deps.locked(),
      turnInFlight: turn,
      // A run is part of its turn: the turn is in flight until it ends.
      runInFlight: turn,
      approvalWaiting: room.approvals > 0,
      overlayOpen: iface.overlayOpen,
      voicePlaying: iface.voicePlaying,
      assistiveTechnology: deps.assistive(),
      onBattery: deps.onBattery(),
      reducedMotion: iface.reducedMotion,
    };
    const why = standbyRefusal(facts);
    if (why !== null) return why;
    if (spent) return "spent";
    if (!(await deps.offered())) return "not_offered";
    // The facts were read before that wait: a room asked for meanwhile
    // makes the host refuse, and its guard holds the approval's rule.
    spent = true;
    return (await deps.enter()) ? "started" : "refused";
  }

  return {
    async sample() {
      // A sample that is still waiting for the disk or the entry is not
      // joined by a second one.
      if (busy) return "open";
      busy = true;
      try {
        return await decide();
      } finally {
        busy = false;
      }
    },
  };
}
