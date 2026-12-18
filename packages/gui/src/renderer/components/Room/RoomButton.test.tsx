import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROOM_SETTINGS_DEFAULT } from "../../../shared/room.js";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import {
  createMockHertaBridge,
  type MockHertaBridge,
} from "../../ipc/mock-bridge.js";
import { useShortcut } from "../../lib/shortcut-registry.js";
import { type RoomBridgeOpts, withRoom } from "../../test-utils/room-bridge.js";
import { TopBar } from "../TopBar/TopBar.js";
import { resetRoomStoreForTest, setRoomPhase } from "./room-store.js";

let pressed = 0;
function RoomKey(): null {
  useShortcut("toggleRoom", () => {
    pressed += 1;
    return true;
  });
  return null;
}

function setup(opts: RoomBridgeOpts | null = {}) {
  pressed = 0;
  const mock = createMockHertaBridge();
  const room = opts === null ? null : withRoom(mock.bridge, opts);
  const utils = renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <TopBar
        collapsed={false}
        onToggleCollapse={() => {}}
        searchActive={false}
        onToggleSearch={() => {}}
      />
      <RoomKey />
    </HertaBridgeProvider>,
  );
  return { mock, room, ...utils };
}

const button = (): HTMLElement | null =>
  screen.queryByRole("button", { name: "Off-screen" });

function emitPending(mock: MockHertaBridge): void {
  act(() => {
    mock.emitOverlay({
      kind: "pending",
      overlay: {
        kind: "pending-permission",
        requestId: "r1",
        risk: "workspace_write",
        tool: "write_new_file",
        summary: "x",
      },
    });
  });
}

afterEach(() => {
  resetRoomStoreForTest();
  vi.restoreAllMocks();
});

describe("the room's button in the top bar (ADR 0090 §6)", () => {
  it("is absent without the room on the bridge", async () => {
    setup(null);
    await act(async () => {});
    expect(button()).toBeNull();
  });

  it("is absent when main offers no form, or when the room is turned off", async () => {
    const none = setup({ decision: { form: null, passed: [] } });
    await waitFor(() => expect(none.room?.calls.decision).toBe(1));
    await act(async () => {});
    expect(button()).toBeNull();
    none.unmount();
    const off = setup({ settings: { ...ROOM_SETTINGS_DEFAULT, on: false } });
    await waitFor(() => expect(off.room?.calls.decision).toBe(1));
    await act(async () => {});
    expect(button()).toBeNull();
  });

  it("comes last in the bar, a monitor icon with its tip and keys, and runs the room's key", async () => {
    const { container } = setup();
    await waitFor(() => expect(button()).not.toBeNull());
    const b = button() as HTMLElement;
    expect(
      container.querySelector(".topbar")?.lastElementChild,
    ).toContainElement(b);
    expect(b.querySelector('[data-icon="room"]')).not.toBeNull();
    expect(b).not.toHaveAttribute("title");
    expect(b).toHaveAttribute("aria-busy", "false");
    fireEvent.click(b);
    expect(pressed).toBe(1);
  });

  it("shows that the room is opening from the click until the move starts", async () => {
    setup();
    await waitFor(() => expect(button()).not.toBeNull());
    for (const phase of ["asking", "opening", "laid"] as const) {
      act(() => setRoomPhase(phase, phase === "laid"));
      expect(button()).toHaveClass("is-opening");
      expect(button()).toHaveAttribute("aria-busy", "true");
      // With motion allowed the icon pulses; it is not a pressed button.
      expect(button()).not.toHaveClass("is-on");
    }
    for (const phase of ["entering", "shown", "idle"] as const) {
      act(() => setRoomPhase(phase, phase !== "idle"));
      expect(button()).not.toHaveClass("is-opening");
      expect(button()).toHaveAttribute("aria-busy", "false");
    }
  });

  it("stays pressed instead of pulsing under reduced motion", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (q: string) =>
        ({
          matches: q.includes("prefers-reduced-motion"),
          media: q,
          addEventListener() {},
          removeEventListener() {},
        }) as unknown as MediaQueryList,
    );
    setup();
    await waitFor(() => expect(button()).not.toBeNull());
    act(() => setRoomPhase("opening", false));
    expect(button()).toHaveClass("is-opening");
    expect(button()).toHaveClass("is-on");
  });

  it("is disabled while an approval waits", async () => {
    const s = setup();
    await waitFor(() => expect(button()).not.toBeNull());
    emitPending(s.mock);
    expect(button()).toBeDisabled();
    expect(
      screen.getAllByText("Resolve the pending approval first").length,
    ).toBeGreaterThan(0);
  });
});
