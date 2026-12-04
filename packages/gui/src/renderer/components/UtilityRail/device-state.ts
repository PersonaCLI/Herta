import type { BanzhuanDeviceState } from "../../hooks/useDeviceState.js";
import type { MessageKey } from "../../i18n/keys.js";
import { STATE_TARGETS } from "./device-scene/lighting.js";

/** A state's name for a reader: the device card's label, and the top-bar
 *  icon that stands for the card while it is hidden. The fine working
 *  states share the delegated blue lamp; the split is in the name. */
export const DEVICE_STATE_KEY: Record<BanzhuanDeviceState, MessageKey> = {
  idle: "device.state.idle",
  delegated: "device.state.working",
  reading: "device.state.reading",
  writing: "device.state.writing",
  runningCommand: "device.state.runningCommand",
  waitingApproval: "device.state.awaitingApproval",
  verifying: "device.state.verifying",
  succeeded: "device.state.done",
  failed: "device.state.error",
};

/** The device's lamp as the top-bar icon draws it while the card is hidden
 *  (owner 2026-12-04: "sync the device LED ring status to the device
 *  icon"). The card's own lamp, from the scene's one table
 *  (`STATE_TARGETS`): its colour and its breath. The breath's depth is
 *  scaled ×4, up to 0.6: on a lamp about 4 px across, the card's 2.5–13 % would
 *  not read. */
export interface DeviceLed {
  readonly color: string;
  /** One breath, seconds. */
  readonly periodS: number;
  /** How far the lamp dims at the bottom of a breath, 0–1. */
  readonly dim: number;
}

export function deviceLed(state: BanzhuanDeviceState): DeviceLed {
  const t = STATE_TARGETS[state];
  return {
    color: t.color,
    periodS: Math.round((1 / t.hz) * 100) / 100,
    dim: Math.min(0.6, Math.round(t.depth * 4 * 100) / 100),
  };
}
