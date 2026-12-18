import { afterEach, describe, expect, it } from "vitest";
import { OVERLAY_Z, popOverlay, pushOverlay } from "./overlay-stack.js";
import { keyboardOwned, takeEveryKey } from "./shortcut-registry.js";

/** Which window keys answer under which overlay (ADR 0082, ADR 0090 §6). */
describe("keyboardOwned", () => {
  const open: string[] = [];
  const push = (id: string, z: number): void => {
    pushOverlay(id, z);
    open.push(id);
  };
  afterEach(() => {
    for (const id of open.splice(0)) popOverlay(id);
    takeEveryKey(false);
  });

  it("runs no window key at all while one overlay takes every key, the sheet's and the room's included", () => {
    push("room", OVERLAY_Z.room);
    takeEveryKey(true);
    for (const id of ["showShortcuts", "toggleRoom", "newSession"] as const)
      expect(keyboardOwned(id)).toBe(true);
    takeEveryKey(false);
    expect(keyboardOwned("showShortcuts")).toBe(false);
    expect(keyboardOwned("toggleRoom")).toBe(false);
  });

  it("leaves every key to its command with nothing open, or a waiting approval alone", () => {
    expect(keyboardOwned("toggleRoom")).toBe(false);
    expect(keyboardOwned("newSession")).toBe(false);
    push("approval", OVERLAY_Z.approval);
    expect(keyboardOwned("toggleRoom")).toBe(false);
    expect(keyboardOwned("newSession")).toBe(false);
  });

  it("lets the room's key answer while the room is the top overlay, and no other window key but the sheet's", () => {
    push("room", OVERLAY_Z.room);
    expect(keyboardOwned("toggleRoom")).toBe(false);
    expect(keyboardOwned("showShortcuts")).toBe(false);
    expect(keyboardOwned("newSession")).toBe(true);
    expect(keyboardOwned("openFlow")).toBe(true);
    expect(keyboardOwned("toggleSidebar")).toBe(true);
  });

  it("keeps the room's key waiting under anything above the room", () => {
    push("room", OVERLAY_Z.room);
    push("settings", OVERLAY_Z.settings);
    expect(keyboardOwned("toggleRoom")).toBe(true);
    expect(keyboardOwned("showShortcuts")).toBe(false);
    popOverlay("settings");
    open.pop();
    push("shortcuts", OVERLAY_Z.shortcuts);
    expect(keyboardOwned("toggleRoom")).toBe(true);
  });

  it("keeps the room's key waiting under a dialog with no room", () => {
    push("settings", OVERLAY_Z.settings);
    expect(keyboardOwned("toggleRoom")).toBe(true);
  });
});
