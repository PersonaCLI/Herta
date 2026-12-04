import { afterEach, describe, expect, it } from "vitest";
import {
  isRailCardHidden,
  reloadRailCardsForTest,
  setRailCardHidden,
} from "./rail-cards.js";

const KEY = "herta.railCards.hidden";

afterEach(() => {
  window.localStorage.removeItem(KEY);
  reloadRailCardsForTest();
});

describe("which rail cards are hidden (owner 2026-12-04)", () => {
  it("shows every card when nothing was chosen", () => {
    reloadRailCardsForTest();
    expect(isRailCardHidden("device")).toBe(false);
    expect(isRailCardHidden("repo")).toBe(false);
  });

  it("keeps a hidden card hidden in the next window, and brings it back", () => {
    setRailCardHidden("device", true);
    reloadRailCardsForTest();
    expect(isRailCardHidden("device")).toBe(true);
    expect(isRailCardHidden("repo")).toBe(false);
    setRailCardHidden("device", false);
    reloadRailCardsForTest();
    expect(isRailCardHidden("device")).toBe(false);
  });

  it("reads storage it cannot parse as every card shown", () => {
    window.localStorage.setItem(KEY, "{not json");
    reloadRailCardsForTest();
    expect(isRailCardHidden("device")).toBe(false);
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ device: "yes", repo: 1 }),
    );
    reloadRailCardsForTest();
    expect(isRailCardHidden("device")).toBe(false);
    expect(isRailCardHidden("repo")).toBe(false);
  });
});
