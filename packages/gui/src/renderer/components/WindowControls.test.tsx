import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HertaBridgeProvider } from "../context/HertaBridgeContext.js";
import { renderWithLocale } from "../i18n/test-util.js";
import {
  createMockHertaBridge,
  type MockHertaBridgeOpts,
} from "../ipc/mock-bridge.js";
import {
  CAPTION_LINGER_MS,
  CAPTION_TAP_MS,
  resetRoomStoreForTest,
  roomEdge,
  setRoomPhase,
} from "./Room/room-store.js";
import { WindowControls } from "./WindowControls.js";

function setup(opts: MockHertaBridgeOpts = {}) {
  const mock = createMockHertaBridge(opts);
  renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <WindowControls />
    </HertaBridgeProvider>,
  );
  return mock;
}

describe("WindowControls", () => {
  it("renders min/max/close with aria-labels and NO title attributes (no hover tooltips)", () => {
    setup();
    for (const name of ["Minimize", "Maximize", "Close"]) {
      const btn = screen.getByRole("button", { name });
      expect(btn).toBeInTheDocument();
      // The whole point: nothing may pop on hover. aria-label is invisible;
      // a title attribute would resurrect the tooltip we just removed.
      expect(btn).not.toHaveAttribute("title");
    }
  });

  it("clicks route to the bridge (close goes through the close-to-tray path in main)", () => {
    const mock = setup();
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(mock.calls.windowMinimize).toBe(1);
    expect(mock.calls.windowToggleMaximize).toBe(1);
    expect(mock.calls.windowClose).toBe(1);
  });

  it("swaps the maximize glyph to Restore on the maximize event and back", () => {
    const mock = setup();
    act(() => mock.emitWindowMaximized(true));
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    act(() => mock.emitWindowMaximized(false));
    expect(
      screen.getByRole("button", { name: "Maximize" }),
    ).toBeInTheDocument();
  });

  it("seeds the glyph from windowIsMaximized on mount (renderer reload while maximized)", async () => {
    setup({ windowIsMaximizedResult: true });
    expect(
      await screen.findByRole("button", { name: "Restore" }),
    ).toBeInTheDocument();
  });

  it("renders nothing on macOS (native traffic lights remain)", () => {
    setup({ platform: "darwin" });
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("WindowControls over the room (ADR 0090 §6)", () => {
  afterEach(() => {
    resetRoomStoreForTest();
    vi.useRealTimers();
  });
  const box = (): HTMLElement => screen.getByTestId("window-controls");

  it("hide while the room's frame is revealed, and show near the top edge", () => {
    vi.useFakeTimers();
    setup();
    expect(box()).not.toHaveClass("is-hidden");
    act(() => setRoomPhase("opening", false));
    expect(box()).not.toHaveClass("is-hidden");
    act(() => setRoomPhase("shown", true));
    expect(box()).toHaveClass("is-hidden");
    act(() => roomEdge(true, false));
    expect(box()).not.toHaveClass("is-hidden");
    // Away from the band: still shown for a moment, then hidden.
    act(() => roomEdge(false, false));
    act(() => vi.advanceTimersByTime(CAPTION_LINGER_MS - 10));
    expect(box()).not.toHaveClass("is-hidden");
    act(() => vi.advanceTimersByTime(20));
    expect(box()).toHaveClass("is-hidden");
    // Back near before the moment ends: it does not hide.
    act(() => roomEdge(true, false));
    act(() => roomEdge(false, false));
    act(() => roomEdge(true, false));
    act(() => vi.advanceTimersByTime(CAPTION_LINGER_MS * 2));
    expect(box()).not.toHaveClass("is-hidden");
  });

  it("stay shown while the pointer is over them or the focus is inside", () => {
    vi.useFakeTimers();
    setup();
    act(() => setRoomPhase("shown", true));
    act(() => roomEdge(true, false));
    fireEvent.pointerEnter(box());
    act(() => roomEdge(false, false));
    act(() => vi.advanceTimersByTime(CAPTION_LINGER_MS * 2));
    expect(box()).not.toHaveClass("is-hidden");
    fireEvent.pointerLeave(box());
    expect(box()).toHaveClass("is-hidden");
    act(() => roomEdge(true, false));
    act(() => screen.getByRole("button", { name: "Minimize" }).focus());
    act(() => roomEdge(false, false));
    act(() => vi.advanceTimersByTime(CAPTION_LINGER_MS * 2));
    expect(box()).not.toHaveClass("is-hidden");
    act(() => screen.getByRole("button", { name: "Minimize" }).blur());
    expect(box()).toHaveClass("is-hidden");
  });

  it("show for a while after a tap in the band", () => {
    vi.useFakeTimers();
    setup();
    act(() => setRoomPhase("shown", true));
    act(() => roomEdge(true, true));
    expect(box()).not.toHaveClass("is-hidden");
    act(() => vi.advanceTimersByTime(CAPTION_TAP_MS - 10));
    expect(box()).not.toHaveClass("is-hidden");
    act(() => vi.advanceTimersByTime(20));
    expect(box()).toHaveClass("is-hidden");
  });

  it("show again when the room no longer covers the app, and ignore the edge then", () => {
    setup();
    act(() => setRoomPhase("shown", true));
    expect(box()).toHaveClass("is-hidden");
    act(() => setRoomPhase("idle", false));
    expect(box()).not.toHaveClass("is-hidden");
    act(() => roomEdge(true, false));
    act(() => setRoomPhase("shown", true));
    expect(box()).toHaveClass("is-hidden");
  });
});
