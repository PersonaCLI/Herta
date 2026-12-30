import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import { FileViewerPanel } from "../FileViewer/FileViewerPanel.js";
import { FileViewerProvider } from "../FileViewer/file-viewer-context.js";
import { DeviceCard } from "./DeviceCard.js";
import { resetDeviceSceneBackendForTest } from "./device-scene/capability.js";
import { resetDeviceScenePrefForTest } from "./device-scene/device-scene-prefs.js";
import { IDLE_MOUNT_SETTLE_MS } from "./device-scene/use-idle-mount.js";

// The 3D pref and GPU probe are module-level caches (ADR 0057); every spec
// starts from "unknown" so a seeded bridge in one cannot leak into the next.
afterEach(() => {
  resetDeviceScenePrefForTest();
  resetDeviceSceneBackendForTest();
  // A spec that fails under fake timers must not leave them installed for
  // the `waitFor`-based specs after it (six timeouts from one failure).
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DeviceCard", () => {
  it("never mounts the 3D scene where there is no GPU path — the flat stack and the glow stay in charge from the first answer (ADR 0057 §6.1)", async () => {
    // jsdom has no WebGL2: silence its "not implemented" and take the
    // no-GPU path, which is the honest one here.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      (() => null) as typeof HTMLCanvasElement.prototype.getContext,
    );
    const off = createMockHertaBridge(); // no surface at all
    const first = renderWithLocale(
      <HertaBridgeProvider bridge={off.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(first.container.querySelector(".device-scene-canvas")).toBeNull();
    first.unmount();
    resetDeviceScenePrefForTest();

    vi.useFakeTimers();
    const on = createMockHertaBridge({ deviceSceneResult: true });
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={on.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    await act(async () => {
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    // The setting is on, but the card's own probe at mount (2026-09-10)
    // found no GPU path: no scene is mounted — not now, and not after the
    // idle gate's delay either — and no glass is shown while waiting.
    expect(container.querySelector(".device-scene-canvas")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(IDLE_MOUNT_SETTLE_MS);
    });
    expect(container.querySelector(".device-scene-canvas")).toBeNull();
    // Never live: the flat renders and the glow stay in charge.
    const card = container.querySelector(".device-card");
    expect(card?.getAttribute("data-scene")).toBeNull();
    expect(card?.classList.contains("has-frost")).toBe(false);
    expect(container.querySelector("img.agent-device-img")).not.toBeNull();
    expect(container.querySelector(".device-glow-canvas")).not.toBeNull();
  });

  it("renders the 4-layer composite (2 imgs + 2 divs) inside .agent-preview", () => {
    const mock = createMockHertaBridge();
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    const preview = container.querySelector(".agent-preview");
    expect(preview).not.toBeNull();
    expect(preview?.querySelector("img.agent-shadow")).not.toBeNull();
    expect(preview?.querySelector("img.agent-device-img")).not.toBeNull();
    expect(preview?.querySelector("div.agent-spill")).not.toBeNull();
    expect(preview?.querySelector("div.agent-ring")).not.toBeNull();
  });

  it("attaches state class modifier on .agent-spill and .agent-ring", () => {
    const mock = createMockHertaBridge();
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    expect(container.querySelector(".agent-spill")?.className).toMatch(
      /is-idle/,
    );
    expect(container.querySelector(".agent-ring")?.className).toMatch(
      /is-idle/,
    );
  });

  it("reflects the device state in the aria-label and data-state", () => {
    const mock = createMockHertaBridge();
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    const card = container.querySelector(".device-card");
    expect(card?.getAttribute("aria-label")).toContain("Idle");
    expect(card?.getAttribute("data-state")).toBe("idle");
    act(() => {
      mock.emitAgent({
        kind: "agent",
        event: { type: "turn.started", layer: "backend", userText: "" },
      });
    });
    expect(card?.getAttribute("aria-label")).toContain("Working");
    expect(card?.getAttribute("data-state")).toBe("delegated");
  });

  it("shows the effective backend workspace from the reset snapshot", () => {
    const mock = createMockHertaBridge();
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitReset({
        sessionId: "s-1",
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        title: null,
        backendWorkspace: "/home/u/project",
        backendWorkspaceIsDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    expect(screen.getByText("/home/u/project")).toBeInTheDocument();
  });

  it("live-updates the displayed workspace from a workspace event", () => {
    const mock = createMockHertaBridge();
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitWorkspace({
        kind: "workspace",
        workspace: "/live/ws",
        isDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    expect(screen.getByText("/live/ws")).toBeInTheDocument();
  });

  it("⋯ menu re-fetches the review state on every open (a choice made on a card mid-session appears)", async () => {
    const mock = createMockHertaBridge();
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    const toggle = screen.getByLabelText("device card info");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Turn on auto-review" }),
      ).toBeTruthy(),
    );
    expect(mock.calls.getAutoReview).toBe(1);
    fireEvent.click(toggle); // close
    fireEvent.click(toggle); // reopen → fresh fetch
    await waitFor(() => expect(mock.calls.getAutoReview).toBe(2));
  });

  it("an open ⋯ menu closes with its session — a keyboard or tray switch never shows the next session through a stale menu (UX review 2026-09-22, item 11)", async () => {
    const mock = createMockHertaBridge();
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    const reset = (sessionId: string): void =>
      act(() => {
        mock.emitReset({
          sessionId,
          workspaceRoot: "/r",
          record: [],
          overlay: null,
          title: null,
          backendWorkspace: `/ws/${sessionId}`,
          backendWorkspaceIsDefault: false,
        });
      });
    reset("s-1");
    fireEvent.click(screen.getByLabelText("device card info"));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Turn on auto-review" }),
      ).toBeTruthy(),
    );
    reset("s-2");
    expect(
      screen.getByLabelText("device card info").getAttribute("aria-expanded"),
    ).toBe("false");
    // Reopening fetches the new session's state.
    fireEvent.click(screen.getByLabelText("device card info"));
    await waitFor(() => expect(mock.calls.getAutoReview).toBe(2));
    expect(screen.getByText("/ws/s-2")).toBeInTheDocument();
  });

  it("opens the picker and sets the chosen workspace", async () => {
    const mock = createMockHertaBridge({ pickWorkspaceResult: "/picked" });
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitReset({
        sessionId: "s-1",
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        title: null,
        backendWorkspace: "/home/u/project",
        backendWorkspaceIsDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    expect(screen.getByText("/home/u/project")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Set workspace/ }));
    await waitFor(() => expect(mock.calls.setWorkspace).toHaveLength(1));
    expect(mock.calls.setWorkspace[0]).toEqual(["s-1", "/picked"]);
  });

  it("surfaces a validation error inline when setWorkspace is rejected", async () => {
    const mock = createMockHertaBridge({
      pickWorkspaceResult: "/x",
      setWorkspaceResult: { ok: false, message: "refusing a filesystem root" },
    });
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitReset({
        sessionId: "s-1",
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        title: null,
        backendWorkspace: "/home/u/project",
        backendWorkspaceIsDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    fireEvent.click(screen.getByRole("button", { name: /Set workspace/ }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/refusing/),
    );
  });

  it("shows no alert on the happy path", async () => {
    const mock = createMockHertaBridge({ pickWorkspaceResult: "/picked" });
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitReset({
        sessionId: "s-1",
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        title: null,
        backendWorkspace: "/home/u/project",
        backendWorkspaceIsDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    fireEvent.click(screen.getByRole("button", { name: /Set workspace/ }));
    await waitFor(() => expect(mock.calls.setWorkspace).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not call setWorkspace when the picker is cancelled", async () => {
    const mock = createMockHertaBridge({ pickWorkspaceResult: null });
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitReset({
        sessionId: "s-1",
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        title: null,
        backendWorkspace: "/home/u/project",
        backendWorkspaceIsDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    fireEvent.click(screen.getByRole("button", { name: /Set workspace/ }));
    await Promise.resolve();
    expect(mock.calls.setWorkspace).toHaveLength(0);
  });

  it("does not open the folder picker for Set workspace when there is no active session", async () => {
    const mock = createMockHertaBridge({ pickWorkspaceResult: "/picked" });
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    // Do NOT emit a reset — sessionId stays null
    fireEvent.click(screen.getByLabelText("device card info"));
    fireEvent.click(screen.getByRole("button", { name: /Set workspace/ }));
    await Promise.resolve();
    expect(mock.calls.pickWorkspace).toBe(0);
  });

  it("fires maybePlayEasterEgg on a successful upward lift", () => {
    // matchMedia stub (jsdom lacks it) so reduced-motion is false and the lift
    // is allowed; Math.random=0 forces a chance-pass (chance < liftProbability).
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
    const mock = createMockHertaBridge();
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    const preview = container.querySelector(".agent-preview") as HTMLElement;
    fireEvent.mouseDown(preview, { clientY: 100 });
    act(() => {
      // 20px upward, past the 8px threshold → a successful lift.
      fireEvent(window, new MouseEvent("mousemove", { clientY: 80 }));
    });
    expect(mock.calls.maybePlayEasterEgg).toBe(1);
    fireEvent.mouseUp(window);
    randomSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("a press outside the device's silhouette starts no lift; one on it does (owner 2026-09-07)", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
    const mock = createMockHertaBridge();
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    const preview = container.querySelector(".agent-preview") as HTMLElement;
    // jsdom lays nothing out: give the preview the card's real box.
    preview.getBoundingClientRect = () =>
      ({ left: 100, top: 100, width: 216, height: 270 }) as DOMRect;
    const lift = container.querySelector(".agent-lift-group") as HTMLElement;

    // The top-left corner: the wall behind the device.
    fireEvent.mouseDown(preview, { clientX: 110, clientY: 110 });
    act(() => {
      fireEvent(window, new MouseEvent("mousemove", { clientY: 80 }));
    });
    expect(lift.style.transform).toBe("");
    expect(mock.calls.maybePlayEasterEgg).toBe(0);
    fireEvent.mouseUp(window);

    // The device's centre.
    fireEvent.mouseDown(preview, { clientX: 208, clientY: 235 });
    act(() => {
      fireEvent(window, new MouseEvent("mousemove", { clientY: 215 }));
    });
    expect(lift.style.transform).toMatch(/translateY/);
    expect(mock.calls.maybePlayEasterEgg).toBe(1);
    fireEvent.mouseUp(window);
    randomSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("resets the workspace to default", () => {
    const mock = createMockHertaBridge();
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    act(() => {
      mock.emitReset({
        sessionId: "s-1",
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        title: null,
        backendWorkspace: "/home/u/project",
        backendWorkspaceIsDefault: false,
      });
    });
    fireEvent.click(screen.getByLabelText("device card info"));
    fireEvent.click(screen.getByRole("button", { name: /Reset to default/ }));
    expect(mock.calls.resetWorkspace).toEqual(["s-1"]);
  });

  it("⋯ menu shows automatic review and toggles it through the bridge (ADR 0075)", async () => {
    const mock = createMockHertaBridge({
      autoReview: { on: true, explicit: null, isDefaultWorkspace: true },
    });
    renderWithLocale(
      <HertaBridgeProvider bridge={mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    fireEvent.click(screen.getByLabelText("device card info"));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Turn off auto-review" }),
      ).toBeTruthy(),
    );
    expect(mock.calls.getAutoReview).toBe(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Turn off auto-review" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Turn on auto-review" }),
      ).toBeTruthy(),
    );
    expect(mock.calls.setAutoReview).toEqual([false]);
    fireEvent.click(
      screen.getByRole("button", { name: "Turn on auto-review" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Turn off auto-review" }),
      ).toBeTruthy(),
    );
    expect(mock.calls.setAutoReview).toEqual([false, true]);
  });

  it("⋯ menu counts what 板砖 keeps of the folder on every open, and its row opens the list beside the chat (ADR 0077 amendment 2026-12-30)", async () => {
    const mock = createMockHertaBridge({
      workspaceMemory: {
        ownFolder: false,
        facts: [
          {
            key: "k1",
            text: "node --test",
            why: null,
            savedAt: null,
            ownSession: true,
            recalled: true,
          },
        ],
      },
    });
    const card = (bridge: typeof mock.bridge) => (
      <HertaBridgeProvider bridge={bridge}>
        <FileViewerProvider>
          <DeviceCard />
          <FileViewerPanel />
        </FileViewerProvider>
      </HertaBridgeProvider>
    );
    const readWorkspaceFile = async () =>
      ({ ok: false, reason: "not_found" }) as const;
    const first = renderWithLocale(card({ ...mock.bridge, readWorkspaceFile }));
    const open = (): void =>
      act(() => {
        mock.emitReset({
          sessionId: "s-1",
          workspaceRoot: "/r",
          record: [],
          overlay: null,
          title: null,
          backendWorkspace: "/home/u/project",
          backendWorkspaceIsDefault: false,
        });
      });
    const row = () => screen.queryByRole("button", { name: /^Workspace mem/ });
    // Found anew each time: the menu is remounted with its session.
    const toggle = (): void => {
      fireEvent.click(screen.getByLabelText("device card info"));
    };
    // No session, nothing to list.
    toggle();
    expect(row()).toBeNull();
    toggle();
    open();
    toggle();
    await waitFor(() => expect(row()?.textContent).toBe("Workspace memory1"));
    toggle();
    toggle();
    await waitFor(() =>
      expect(mock.calls.readWorkspaceMemory).toEqual(["s-1", "s-1"]),
    );
    fireEvent.click(row() as HTMLElement);
    await waitFor(() =>
      expect(screen.getByTestId("memory-view")).toHaveTextContent(
        "node --test",
      ),
    );
    expect(
      screen.getByRole("tab", { name: /Workspace memory/ }),
    ).toHaveAttribute("aria-selected", "true");

    // A bridge without the pair has no such row.
    first.unmount();
    const { readWorkspaceMemory: _r, ...without } = mock.bridge;
    renderWithLocale(card({ ...without, readWorkspaceFile }));
    open();
    toggle();
    expect(screen.getByRole("button", { name: /Set workspace/ })).toBeTruthy();
    expect(row()).toBeNull();
  });

  it("⋯ menu hides the review row when the bridge lacks the surface", async () => {
    const mock = createMockHertaBridge();
    const { getAutoReview: _a, setAutoReview: _b, ...rest } = mock.bridge;
    const { container } = renderWithLocale(
      <HertaBridgeProvider bridge={rest as typeof mock.bridge}>
        <DeviceCard />
      </HertaBridgeProvider>,
    );
    fireEvent.click(screen.getByLabelText("device card info"));
    // The workspace half of the menu is there; the review row is not.
    expect(screen.getByRole("button", { name: /Set workspace/ })).toBeTruthy();
    expect(document.querySelector(".card-menu-review")).toBeNull();
  });
});
