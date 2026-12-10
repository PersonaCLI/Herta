import { describe, expect, it } from "vitest";
import { headsInto } from "./pointer-aim.js";

// A flyout to the right of the menu: its near edge at x 300, from y 100 to 260.
const RIGHT = { left: 300, right: 500, top: 100, bottom: 260 };
// The same flyout on the menu's left: its near edge at x 100.
const LEFT = { left: -100, right: 100, top: 100, bottom: 260 };

describe("headsInto — a move on its way into the open flyout (ADR 0088 amendment 2026-12-10)", () => {
  it("a move down the menu, or up it, is not on its way: the row it reaches may open at once", () => {
    expect(headsInto({ x: 200, y: 110 }, { x: 200, y: 140 }, RIGHT)).toBe(
      false,
    );
    expect(headsInto({ x: 200, y: 140 }, { x: 200, y: 110 }, RIGHT)).toBe(
      false,
    );
    // A pixel of drift toward the flyout on a long move down still is not.
    expect(headsInto({ x: 200, y: 110 }, { x: 201, y: 140 }, RIGHT)).toBe(
      false,
    );
  });

  it("a move across a row toward the flyout's rows is on its way", () => {
    expect(headsInto({ x: 200, y: 110 }, { x: 230, y: 140 }, RIGHT)).toBe(true);
    // Upward, toward a flyout that reaches above the row.
    expect(headsInto({ x: 200, y: 250 }, { x: 230, y: 230 }, RIGHT)).toBe(true);
  });

  it("a move that would pass under or over the flyout is not, a few pixels of slack aside", () => {
    expect(headsInto({ x: 200, y: 110 }, { x: 210, y: 140 }, RIGHT)).toBe(
      false,
    );
    expect(headsInto({ x: 200, y: 110 }, { x: 250, y: 85 }, RIGHT)).toBe(false);
    // Lands 4px under the bottom corner: within the slack.
    expect(headsInto({ x: 200, y: 110 }, { x: 250, y: 187 }, RIGHT)).toBe(true);
  });

  it("a move away from the flyout, or none, is not", () => {
    expect(headsInto({ x: 200, y: 110 }, { x: 170, y: 140 }, RIGHT)).toBe(
      false,
    );
    expect(headsInto({ x: 200, y: 110 }, { x: 200, y: 110 }, RIGHT)).toBe(
      false,
    );
  });

  it("a flyout on the menu's left is aimed at by a move to the left", () => {
    expect(headsInto({ x: 200, y: 110 }, { x: 170, y: 140 }, LEFT)).toBe(true);
    expect(headsInto({ x: 200, y: 110 }, { x: 230, y: 140 }, LEFT)).toBe(false);
  });

  it("a pointer already over the flyout's span is not aiming at it", () => {
    expect(headsInto({ x: 350, y: 110 }, { x: 360, y: 140 }, RIGHT)).toBe(
      false,
    );
  });
});
