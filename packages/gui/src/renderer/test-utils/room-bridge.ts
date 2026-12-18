import {
  ROOM_SETTINGS_DEFAULT,
  type RoomDecisionView,
  type RoomEntryBy,
  type RoomEventWire,
  type RoomSettings,
} from "../../shared/room.js";
import type { HertaBridge } from "../ipc/bridge-types.js";

/**
 * Gives a test's mock bridge the room's members (ADR 0090), recording each
 * call. The mock bridge itself has no room, as the website's demo has none.
 */
export interface RoomBridgeCalls {
  readonly adapter: unknown[];
  decision: number;
  readonly enter: RoomEntryBy[];
  doorHello: number;
  readonly reports: unknown[];
  askLeave: number;
  left: number;
  dead: number;
  /** What the interface said of itself, each time. */
  readonly facts: unknown[];
  /** How often the interface passed a press of the room on. */
  press: number;
  readonly setSettings: RoomSettings[];
}

export interface RoomBridgeOpts {
  decision?: RoomDecisionView;
  settings?: RoomSettings;
  /** roomEnter's answer. */
  enter?: boolean;
  doorHello?: boolean;
  failSetSettings?: boolean;
}

export function withRoom(
  bridge: HertaBridge,
  opts: RoomBridgeOpts = {},
): {
  readonly calls: RoomBridgeCalls;
  readonly emit: (e: RoomEventWire) => void;
  readonly state: { decision: RoomDecisionView; settings: RoomSettings };
} {
  const calls: RoomBridgeCalls = {
    adapter: [],
    decision: 0,
    enter: [],
    doorHello: 0,
    reports: [],
    askLeave: 0,
    left: 0,
    dead: 0,
    facts: [],
    press: 0,
    setSettings: [],
  };
  const state = {
    decision: opts.decision ?? { form: "live", passed: [] },
    settings: opts.settings ?? ROOM_SETTINGS_DEFAULT,
  };
  const listeners = new Set<(e: RoomEventWire) => void>();
  Object.assign(bridge, {
    roomAdapter: (r: unknown) => {
      calls.adapter.push(r);
    },
    roomDecision: async () => {
      calls.decision += 1;
      return state.settings.on ? state.decision : { form: null, passed: [] };
    },
    roomEnter: async (by: RoomEntryBy) => {
      calls.enter.push(by);
      return opts.enter ?? true;
    },
    roomDoorHello: async () => {
      calls.doorHello += 1;
      return opts.doorHello ?? true;
    },
    roomReport: (m: unknown) => {
      calls.reports.push(m);
    },
    roomAskLeave: () => {
      calls.askLeave += 1;
    },
    roomLeft: () => {
      calls.left += 1;
    },
    roomDead: () => {
      calls.dead += 1;
    },
    roomFacts: (facts: unknown) => {
      calls.facts.push(facts);
    },
    roomPress: () => {
      calls.press += 1;
    },
    onRoom: (cb: (e: RoomEventWire) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    roomSettings: async () => state.settings,
    roomSetSettings: async (next: RoomSettings) => {
      calls.setSettings.push(next);
      if (opts.failSetSettings === true) throw new Error("write failed");
      state.settings = next;
      return next;
    },
  } satisfies Partial<HertaBridge>);
  return {
    calls,
    emit: (e) => {
      for (const l of [...listeners]) l(e);
    },
    state,
  };
}
