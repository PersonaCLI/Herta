import { describe, expect, it, vi } from "vitest";
import {
  normalizeRoomSettings,
  ROOM_SETTINGS_DEFAULT,
  roomChoiceOf,
} from "../../shared/room.js";
import { createRoomSettingsStore } from "./room-settings.js";

describe("the room's settings (ADR 0090 §11)", () => {
  it("default to on, the touchable scene, standby after ten minutes", () => {
    expect(ROOM_SETTINGS_DEFAULT).toEqual({
      on: true,
      form: "live",
      standby: true,
      standbyMinutes: 10,
      knowsWayBack: false,
    });
    for (const bad of [undefined, null, 3, "on", [], [true]]) {
      expect(normalizeRoomSettings(bad)).toEqual(ROOM_SETTINGS_DEFAULT);
    }
  });

  it("fall back field by field: a bad value never resets the others", () => {
    expect(
      normalizeRoomSettings({
        on: "no",
        form: "flat",
        standby: false,
        standbyMinutes: 7,
        knowsWayBack: true,
        extra: 1,
      }),
    ).toEqual({
      on: true,
      form: "flat",
      standby: false,
      standbyMinutes: 10,
      knowsWayBack: true,
    });
    expect(
      normalizeRoomSettings({ form: "touch", standbyMinutes: 30 }),
    ).toEqual({ ...ROOM_SETTINGS_DEFAULT, standbyMinutes: 30 });
    for (const m of [5, 10, 15, 30]) {
      expect(normalizeRoomSettings({ standbyMinutes: m }).standbyMinutes).toBe(
        m,
      );
    }
  });

  it("give the form rule off, or the highest form allowed", () => {
    expect(roomChoiceOf(ROOM_SETTINGS_DEFAULT)).toBe("live");
    expect(roomChoiceOf({ ...ROOM_SETTINGS_DEFAULT, form: "rest" })).toBe(
      "rest",
    );
    expect(
      roomChoiceOf({ ...ROOM_SETTINGS_DEFAULT, on: false, form: "rest" }),
    ).toBe("off");
  });
});

describe("createRoomSettingsStore", () => {
  it("reads once, keeps what it wrote, and is the defaults before the read", async () => {
    let stored: unknown = { on: false, form: "rest" };
    const write = vi.fn(async (next: unknown) => {
      stored = next;
    });
    const store = createRoomSettingsStore({
      read: async () => stored,
      write,
    });
    expect(store.current()).toEqual(ROOM_SETTINGS_DEFAULT);
    expect(await store.get()).toEqual({
      ...ROOM_SETTINGS_DEFAULT,
      on: false,
      form: "rest",
    });
    expect(roomChoiceOf(store.current())).toBe("off");
    const saved = await store.set({ ...store.current(), on: true, x: 1 });
    expect(saved).toEqual({ ...ROOM_SETTINGS_DEFAULT, form: "rest" });
    expect(stored).toEqual(saved);
    expect(roomChoiceOf(store.current())).toBe("rest");
  });

  it("keeps the old settings when the write fails, and survives a failed read", async () => {
    const store = createRoomSettingsStore({
      read: async () => {
        throw new Error("unreadable");
      },
      write: async () => {
        throw new Error("disk full");
      },
    });
    expect(await store.get()).toEqual(ROOM_SETTINGS_DEFAULT);
    await expect(store.set({ on: false })).rejects.toThrow("disk full");
    expect(store.current()).toEqual(ROOM_SETTINGS_DEFAULT);
  });
});
