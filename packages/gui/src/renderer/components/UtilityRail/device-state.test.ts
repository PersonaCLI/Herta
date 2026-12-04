import { describe, expect, it } from "vitest";
import type { BanzhuanDeviceState } from "../../hooks/useDeviceState.js";
import { STATE_TARGETS } from "./device-scene/lighting.js";
import { DEVICE_STATE_KEY, deviceLed } from "./device-state.js";

const STATES = Object.keys(STATE_TARGETS) as BanzhuanDeviceState[];

describe("the device's lamp for the top-bar icon (owner 2026-12-04)", () => {
  it("is the card's own lamp: the scene table's colour and breath, for every state", () => {
    for (const s of STATES) {
      const led = deviceLed(s);
      expect(led.color).toBe(STATE_TARGETS[s].color);
      expect(led.periodS).toBeCloseTo(1 / STATE_TARGETS[s].hz, 1);
      expect(led.dim).toBeGreaterThan(0);
      expect(led.dim).toBeLessThanOrEqual(0.6);
    }
  });

  it("reads waiting for approval apart from working: amber against blue", () => {
    expect(deviceLed("waitingApproval").color).not.toBe(
      deviceLed("runningCommand").color,
    );
  });

  it("names every state", () => {
    for (const s of STATES)
      expect(DEVICE_STATE_KEY[s]).toMatch(/^device\.state\./);
  });
});
