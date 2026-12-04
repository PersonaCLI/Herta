import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD_SLIDE_MS } from "./card-motion.js";
import { reloadRailCardsForTest, setRailCardHidden } from "./rail-cards.js";
import { UtilityRail } from "./UtilityRail.js";

// The cards themselves are tested on their own; here only what the rail
// hands them and when it unmounts the device card.
vi.mock("./DeviceCard.js", () => ({
  DeviceCard: (p: { hiding?: boolean; returning?: boolean }) => (
    <section
      data-testid="device-card"
      data-hiding={String(p.hiding === true)}
      data-returning={String(p.returning === true)}
    />
  ),
}));
vi.mock("./RepoCard.js", () => ({
  RepoCard: (p: { hidden?: boolean }) => (
    <section data-testid="repo-card" data-hidden={String(p.hidden === true)} />
  ),
}));
vi.mock("./TraceCard.js", () => ({
  TraceCard: () => <section data-testid="trace-card" />,
}));

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.removeItem("herta.railCards.hidden");
  reloadRailCardsForTest();
});

describe("the rail through a hide and a return (owner 2026-12-04)", () => {
  it("renders the three cards, none hiding, by default", () => {
    const { getByTestId } = render(<UtilityRail />);
    expect(getByTestId("device-card").dataset.hiding).toBe("false");
    expect(getByTestId("device-card").dataset.returning).toBe("false");
    expect(getByTestId("repo-card").dataset.hidden).toBe("false");
    expect(getByTestId("trace-card")).not.toBeNull();
  });

  it("slides the device card out, unmounts it only after the slide, and slides it back in on return", () => {
    vi.useFakeTimers();
    const { queryByTestId } = render(<UtilityRail />);
    act(() => setRailCardHidden("device", true));
    // Still there, sliding out: its content stays on screen for the slide.
    expect(queryByTestId("device-card")?.dataset.hiding).toBe("true");
    act(() => {
      vi.advanceTimersByTime(CARD_SLIDE_MS);
    });
    // Gone after it — its scene stops drawing with it.
    expect(queryByTestId("device-card")).toBeNull();
    expect(queryByTestId("trace-card")).not.toBeNull();
    act(() => setRailCardHidden("device", false));
    const back = queryByTestId("device-card");
    expect(back?.dataset.hiding).toBe("false");
    expect(back?.dataset.returning).toBe("true");
  });

  it("hands the repository card its hidden state (it slides out and unmounts itself)", () => {
    const { getByTestId } = render(<UtilityRail />);
    act(() => setRailCardHidden("repo", true));
    expect(getByTestId("repo-card").dataset.hidden).toBe("true");
  });

  it("a card hidden in an earlier window is not mounted, and does not slide in on the first render", () => {
    setRailCardHidden("device", true);
    const { queryByTestId } = render(<UtilityRail />);
    expect(queryByTestId("device-card")).toBeNull();
  });
});
