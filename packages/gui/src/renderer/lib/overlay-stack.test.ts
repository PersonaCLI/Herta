import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OVERLAY_Z,
  popOverlay,
  pushOverlay,
  topOverlay,
} from "./overlay-stack.js";

describe("overlay-stack", () => {
  it("topmost is decided by z-level (CSS mirror), not registration order", () => {
    // Settings opens FIRST; a permission gate arrives SECOND. The approval
    // panel sits visually UNDER the settings backdrop (z 40 < 60), so it must
    // not become top just because it registered later.
    pushOverlay("settings", OVERLAY_Z.settings);
    pushOverlay("approval", OVERLAY_Z.approval);
    expect(topOverlay()).toBe("settings");
    popOverlay("settings");
    expect(topOverlay()).toBe("approval");
    popOverlay("approval");
    expect(topOverlay()).toBeNull();
  });

  it("ties at the same z-level break to the most recently opened", () => {
    pushOverlay("settings", OVERLAY_Z.settings);
    pushOverlay("key-prompt", OVERLAY_Z.keyPrompt); // same 60 band, newer
    expect(topOverlay()).toBe("key-prompt");
    popOverlay("key-prompt");
    expect(topOverlay()).toBe("settings");
    popOverlay("settings");
  });

  it("a menu floats above everything", () => {
    pushOverlay("approval", OVERLAY_Z.approval);
    pushOverlay("settings", OVERLAY_Z.settings);
    pushOverlay("card-menu", OVERLAY_Z.cardMenu);
    expect(topOverlay()).toBe("card-menu");
    popOverlay("card-menu");
    popOverlay("settings");
    popOverlay("approval");
  });

  it("pop removes the newest entry for a duplicated id", () => {
    pushOverlay("card-menu", OVERLAY_Z.cardMenu);
    pushOverlay("card-menu", OVERLAY_Z.cardMenu);
    popOverlay("card-menu");
    expect(topOverlay()).toBe("card-menu");
    popOverlay("card-menu");
    expect(topOverlay()).toBeNull();
  });

  it("the room sits over the approval card and under every dialog (ADR 0090 §3)", () => {
    expect(OVERLAY_Z.room).toBe(45);
    expect(OVERLAY_Z.room).toBeGreaterThan(OVERLAY_Z.approval);
    expect(OVERLAY_Z.room).toBeLessThan(OVERLAY_Z.settings);
    expect(OVERLAY_Z.room).toBeLessThan(OVERLAY_Z.shortcuts);
    pushOverlay("approval", OVERLAY_Z.approval);
    pushOverlay("room", OVERLAY_Z.room);
    expect(topOverlay()).toBe("room");
    pushOverlay("settings", OVERLAY_Z.settings);
    expect(topOverlay()).toBe("settings");
    popOverlay("settings");
    expect(topOverlay()).toBe("room");
    popOverlay("room");
    popOverlay("approval");
  });

  it("the room's layer is drawn at its overlay level", () => {
    const css = readFileSync(
      join(__dirname, "../styles/surfaces/room.css"),
      "utf8",
    );
    const rule = /\.room-layer\s*\{[^}]*z-index:\s*(\d+)/.exec(css);
    expect(Number(rule?.[1])).toBe(OVERLAY_Z.room);
  });

  it("the viewer's sheet lies under the approval card, over Flow (ADR 0050 amendment 2026-12-25)", () => {
    const sheetOf = (sheet: string): string =>
      readFileSync(join(__dirname, "../styles/surfaces", sheet), "utf8");
    const level = (sheet: string, selector: RegExp): number => {
      const rule = new RegExp(
        `${selector.source}\\s*\\{[^}]*?z-index:\\s*(\\d+)`,
      );
      return Number(rule.exec(sheetOf(sheet))?.[1]);
    };
    const card = level("approval.css", /\.approval-panel/);
    const viewer = level("viewer.css", /\.viewer-overlay \.file-viewer/);
    expect(card).toBe(OVERLAY_Z.approval);
    expect(viewer).toBeLessThan(card);
    expect(viewer).toBeGreaterThan(OVERLAY_Z.flow);
    // A document lies behind the card there: no see-through surface.
    expect(sheetOf("approval.css")).toMatch(
      /\.approval-panel\s*\{[^}]*?background:\s*var\(--surface-card\);/,
    );
  });
});
