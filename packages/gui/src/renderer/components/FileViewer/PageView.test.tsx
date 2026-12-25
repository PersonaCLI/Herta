import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageState } from "../../../shared/browser-page.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import {
  createMockHertaBridge,
  type MockHertaBridge,
} from "../../ipc/mock-bridge.js";
import { OVERLAY_Z, popOverlay, pushOverlay } from "../../lib/overlay-stack.js";
import { beginPageMotion, endPageMotion } from "../../lib/page-motion.js";
import { runShortcut } from "../../lib/shortcut-registry.js";
import type { SessionStore } from "../../store/session-store.js";
import { renderWithSession } from "../../testing/renderWithSession.js";
import { FileViewerPanel } from "./FileViewerPanel.js";
import {
  FileViewerProvider,
  MAX_VIEWER_TABS,
  useFileViewerOpen,
} from "./file-viewer-context.js";

/** The browser page tab (ADR 0083 §2–§4) over a fake main. */

function Probe(): JSX.Element {
  const open = useFileViewerOpen();
  return (
    <button
      type="button"
      data-testid="open-many"
      onClick={() => {
        for (let i = 0; i < MAX_VIEWER_TABS + 2; i += 1) open?.(`src/f${i}.ts`);
      }}
    >
      open many
    </button>
  );
}

function ui(): JSX.Element {
  return (
    <FileViewerProvider>
      <Probe />
      <FileViewerPanel />
    </FileViewerProvider>
  );
}

function withPage(mock: MockHertaBridge) {
  let push: ((s: PageState) => void) | null = null;
  const page = {
    show: vi.fn(),
    hide: vi.fn(),
    freeze: vi.fn(async () => "data:image/jpeg;base64,AAAA"),
    navigate: vi.fn(),
    state: vi.fn(async (): Promise<PageState | null> => null),
  };
  Object.assign(mock.bridge, {
    readWorkspaceFile: vi.fn(async () => ({
      ok: true as const,
      content: "x\n",
      truncated: false,
      size: 2,
      relative: "src/a.ts",
    })),
    pageShow: page.show,
    pageHide: page.hide,
    pageFreeze: page.freeze,
    pageNavigate: page.navigate,
    pageState: page.state,
    pageOpenExternal: vi.fn(async () => undefined),
    onPageState: (cb: (s: PageState) => void) => {
      push = cb;
      return () => {
        push = null;
      };
    },
  });
  return {
    page,
    emit: (s: Partial<PageState>) =>
      act(() =>
        push?.({
          sessionId: "s1",
          url: "http://localhost:5173/login",
          title: "Vite + React",
          loading: false,
          canGoBack: false,
          canGoForward: false,
          ...s,
        }),
      ),
  };
}

const tabNames = (): string[] =>
  [...document.querySelectorAll(".file-viewer__tab-name")].map(
    (t) => t.textContent ?? "",
  );

afterEach(() => {
  popOverlay("settings");
});

describe("the browser page tab (ADR 0083)", () => {
  it("Ctrl/⌘+Shift+B opens it pinned first; the address typed goes to main to read", async () => {
    const mock = createMockHertaBridge();
    const { page } = withPage(mock);
    const h = renderWithSession(ui(), { mock });
    h.openSession("s1");
    fireEvent.click(screen.getByTestId("open-many"));
    act(() => {
      expect(runShortcut("openBrowser")).toBe(true);
    });
    await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
    expect(tabNames()[0]).toBe("Browser");
    const url = screen.getByLabelText("Address") as HTMLInputElement;
    fireEvent.change(url, { target: { value: "localhost:5173/login" } });
    fireEvent.submit(url.closest("form") as HTMLFormElement);
    expect(page.navigate).toHaveBeenCalledWith("s1", {
      url: "localhost:5173/login",
    });
    // Escape in the field puts the address back — here the one on its way;
    // it is the field's.
    fireEvent.change(url, { target: { value: "typo" } });
    fireEvent.keyDown(url, { key: "Escape" });
    expect(url.value).toBe("localhost:5173/login");
    expect(screen.getByTestId("page-view")).toBeTruthy();
  });

  it("the address sent with Enter stays in the bar until the page gets there (owner 2026-10-28)", async () => {
    const mock = createMockHertaBridge();
    const { page, emit } = withPage(mock);
    const h = renderWithSession(ui(), { mock });
    h.openSession("s1");
    act(() => {
      runShortcut("openBrowser");
    });
    await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
    const url = screen.getByLabelText("Address") as HTMLInputElement;
    const enter = (text: string) => {
      fireEvent.change(url, { target: { value: text } });
      fireEvent.submit(url.closest("form") as HTMLFormElement);
    };
    // A new tab: the bar was emptied on Enter, until the server answered.
    enter("www.google.com");
    expect(url.value).toBe("www.google.com");
    emit({ url: "", loading: true });
    expect(url.value).toBe("www.google.com");
    emit({ url: "https://www.google.com/", loading: true });
    expect(url.value).toBe("https://www.google.com/");
    emit({ url: "https://www.google.com/", loading: false });
    // A load that fails where it began gives the page's own address back.
    enter("unreachable.example");
    emit({ url: "https://www.google.com/", loading: true });
    expect(url.value).toBe("unreachable.example");
    emit({ url: "https://www.google.com/", loading: false });
    expect(url.value).toBe("https://www.google.com/");
    // An address main would not load stays to be put right, and goes nowhere.
    page.navigate.mockClear();
    enter("not an address");
    expect(page.navigate).not.toHaveBeenCalled();
    expect(url.value).toBe("not an address");
  });

  it("closing the page tab ends the page, so it opens next on the server list (owner 2026-10-23)", () => {
    const mock = createMockHertaBridge();
    withPage(mock);
    const close = vi.fn();
    Object.assign(mock.bridge, { pageClose: close });
    const h = renderWithSession(ui(), { mock });
    h.openSession("s1");
    act(() => {
      runShortcut("openBrowser");
    });
    fireEvent.click(screen.getByRole("button", { name: "Close file Browser" }));
    expect(close).toHaveBeenCalledWith("s1");
  });

  it("the picker: on while live, and a pick goes to the composer (ADR 0083 §4)", async () => {
    const mock = createMockHertaBridge();
    const { emit } = withPage(mock);
    const pick = vi.fn();
    let picked:
      | ((e: {
          sessionId: string;
          pick: { element: string; route: string; html: string } | null;
        }) => void)
      | null = null;
    Object.assign(mock.bridge, {
      pagePick: pick,
      onPagePicked: (cb: NonNullable<typeof picked>) => {
        picked = cb;
        return () => {
          picked = null;
        };
      },
    });
    let store: SessionStore | null = null;
    function StoreProbe(): null {
      store = useHertaBridge().sessionStore;
      return null;
    }
    const h = renderWithSession(
      <>
        <StoreProbe />
        {ui()}
      </>,
      { mock },
    );
    h.openSession("s1");
    act(() => {
      runShortcut("openBrowser");
    });
    await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
    const button = screen.getByLabelText("Pick an element on the page");
    expect(button).toBeDisabled();
    emit({});
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(pick).toHaveBeenLastCalledWith("s1", true);
    expect(
      screen.getByLabelText("Stop picking (Esc)").getAttribute("aria-pressed"),
    ).toBe("true");
    const element = {
      element: 'button "Sign in"',
      route: "localhost:5173/login",
      html: "<button>Sign in</button>",
    };
    act(() => picked?.({ sessionId: "s1", pick: element }));
    expect((store as SessionStore | null)?.getSnapshot().composerPicks).toEqual(
      [element],
    );
    expect(
      screen
        .getByLabelText("Pick an element on the page")
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("is never evicted by the tab cap", () => {
    const mock = createMockHertaBridge();
    withPage(mock);
    const h = renderWithSession(ui(), { mock });
    h.openSession("s1");
    act(() => {
      runShortcut("openBrowser");
    });
    fireEvent.click(screen.getByTestId("open-many"));
    const names = tabNames();
    expect(names).toHaveLength(MAX_VIEWER_TABS);
    expect(names[0]).toBe("Browser");
  });

  it("the header follows main: the address, and back / forward as the history allows", async () => {
    const mock = createMockHertaBridge();
    const { emit } = withPage(mock);
    const h = renderWithSession(ui(), { mock });
    h.openSession("s1");
    act(() => {
      runShortcut("openBrowser");
    });
    await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
    emit({ canGoBack: true });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
      "http://localhost:5173/login",
    );
    expect(screen.getByLabelText("Back")).not.toBeDisabled();
    expect(screen.getByLabelText("Forward")).toBeDisabled();
    // Another session's page says nothing here.
    emit({ sessionId: "s2", url: "http://localhost:3000/" });
    expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
      "http://localhost:5173/login",
    );
  });

  it("without a page on the bridge there is no page tab to open", () => {
    const h = renderWithSession(ui());
    h.openSession("s1");
    let ran = true;
    act(() => {
      ran = runShortcut("openBrowser");
    });
    expect(ran).toBe(false);
    expect(screen.queryByTestId("page-view")).toBeNull();
  });

  it("laid over the tab once it holds still; an overlay or the divider's press freezes it at once, and it comes back after", async () => {
    // The frames are stepped here, not left to jsdom's 16 ms timer: the box
    // must hold still for several of them, and in a loaded suite they came
    // too late for the wait to see the page laid on (2026-11-03).
    const frames = new Map<number, FrameRequestCallback>();
    let lastFrame = 0;
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        lastFrame += 1;
        frames.set(lastFrame, cb);
        return lastFrame;
      });
    const caf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        frames.delete(id);
      });
    /** Run frames until `done` holds; fails if it never does. */
    const framesUntil = (done: () => boolean): void => {
      for (let n = 0; n < 60 && !done(); n += 1) {
        const due = [...frames.values()];
        frames.clear();
        act(() => {
          for (const cb of due) cb(performance.now());
        });
      }
      expect(done()).toBe(true);
    };
    try {
      const mock = createMockHertaBridge();
      const { page, emit } = withPage(mock);
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
      const body = document.querySelector(".page-view__body") as HTMLElement;
      body.getBoundingClientRect = () =>
        ({ left: 900, top: 140, width: 600, height: 700 }) as DOMRect;
      emit({});
      framesUntil(() => page.show.mock.calls.length > 0);
      expect(page.show).toHaveBeenCalledWith("s1", {
        x: 900,
        y: 140,
        width: 600,
        height: 700,
      });
      // Settings opens over the viewer: frozen in the same turn, no frame wait.
      act(() => pushOverlay("settings", OVERLAY_Z.settings));
      expect(page.freeze).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(
          (document.querySelector(".page-view__still") as HTMLImageElement)
            ?.src,
        ).toContain("data:image/jpeg"),
      );
      const shows = page.show.mock.calls.length;
      act(() => popOverlay("settings"));
      framesUntil(() => page.show.mock.calls.length > shows);
      // The divider's press does the same.
      act(() => beginPageMotion());
      expect(page.freeze).toHaveBeenCalledTimes(2);
      act(() => endPageMotion());
    } finally {
      raf.mockRestore();
      caf.mockRestore();
    }
  });

  it("gives way to the approval card where the two meet, and only there (ADR 0050 amendment 2026-12-25)", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let lastFrame = 0;
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        lastFrame += 1;
        frames.set(lastFrame, cb);
        return lastFrame;
      });
    const caf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        frames.delete(id);
      });
    const step = (count: number): void => {
      for (let n = 0; n < count; n += 1) {
        const due = [...frames.values()];
        frames.clear();
        act(() => {
          for (const cb of due) cb(performance.now());
        });
      }
    };
    const card = document.createElement("div");
    card.className = "approval-panel";
    const lay = (left: number, right: number): void => {
      card.getBoundingClientRect = () =>
        ({ left, right, top: 660, bottom: 840 }) as DOMRect;
    };
    try {
      const mock = createMockHertaBridge();
      const { page, emit } = withPage(mock);
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
      const body = document.querySelector(".page-view__body") as HTMLElement;
      body.getBoundingClientRect = () =>
        ({ left: 460, top: 140, width: 320, height: 700 }) as DOMRect;
      emit({});
      step(12);
      expect(page.show).toHaveBeenCalledTimes(1);
      // A card beside the page: the page stays.
      lay(100, 460);
      document.body.append(card);
      act(() => pushOverlay("approval", OVERLAY_Z.approval));
      step(12);
      expect(page.freeze).not.toHaveBeenCalled();
      act(() => popOverlay("approval"));
      // A card over it: gone in the same turn, and not back while it is up.
      lay(228, 742);
      act(() => pushOverlay("approval", OVERLAY_Z.approval));
      expect(page.freeze).toHaveBeenCalledTimes(1);
      await act(async () => {});
      step(20);
      expect(page.show).toHaveBeenCalledTimes(1);
      card.remove();
      act(() => popOverlay("approval"));
      step(20);
      expect(page.show).toHaveBeenCalledTimes(2);
    } finally {
      card.remove();
      popOverlay("approval");
      raf.mockRestore();
      caf.mockRestore();
    }
  });

  it("once laid on and still, the watch rests; a resize, or a move nothing announced, wakes it (review 2026-11-10)", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let lastFrame = 0;
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        lastFrame += 1;
        frames.set(lastFrame, cb);
        return lastFrame;
      });
    const caf = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        frames.delete(id);
      });
    /** Run frames until `done` holds, at most `max`; returns how many ran. */
    const framesUntil = (done: () => boolean, max = 60): number => {
      let n = 0;
      for (; n < max && !done(); n += 1) {
        const due = [...frames.values()];
        frames.clear();
        act(() => {
          for (const cb of due) cb(performance.now());
        });
      }
      expect(done()).toBe(true);
      return n;
    };
    try {
      const mock = createMockHertaBridge();
      const { page, emit } = withPage(mock);
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      await waitFor(() => expect(screen.getByTestId("page-view")).toBeTruthy());
      const body = document.querySelector(".page-view__body") as HTMLElement;
      let box = { left: 900, top: 140, width: 600, height: 700 };
      body.getBoundingClientRect = () => box as DOMRect;
      emit({});
      framesUntil(() => page.show.mock.calls.length > 0);
      // Laid on and holding still: it stops asking for frames.
      const ran = framesUntil(() => frames.size === 0);
      expect(ran).toBeLessThanOrEqual(31);
      // The window resized: it wakes, and the moved box freezes the page.
      box = { ...box, left: 700 };
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(frames.size).toBe(1);
      framesUntil(() => page.freeze.mock.calls.length === 1);
      // The freeze answers with its still frame, then wakes the watch.
      await waitFor(() => expect(frames.size).toBe(1));
      // Laid on again at the new place, then resting again.
      framesUntil(() => page.show.mock.calls.length > 1);
      expect(page.show).toHaveBeenLastCalledWith("s1", {
        x: 700,
        y: 140,
        width: 600,
        height: 700,
      });
      framesUntil(() => frames.size === 0);
      // A move nothing announces: the resting read a second finds it.
      box = { ...box, left: 650 };
      await waitFor(() => expect(frames.size).toBe(1), { timeout: 2000 });
      framesUntil(() => page.freeze.mock.calls.length === 2);
    } finally {
      raf.mockRestore();
      caf.mockRestore();
    }
  });

  describe("the new-tab page: the launcher's servers (ADR 0083 §4; pick B)", () => {
    it("lists a card per server; an ask-class Run confirms in its card first", async () => {
      const mock = createMockHertaBridge();
      withPage(mock);
      let state: "idle" | "ready" = "idle";
      const shown = "web\0npm\0run\0dev\0/ws";
      const start = vi.fn(
        async (_s: string, _n: string, confirmed?: string) => {
          if (confirmed !== shown)
            return {
              ok: false as const,
              reason: "confirm" as const,
              command: "npm run dev",
              code: "command_ask_unknown",
              shown,
            };
          state = "ready";
          return {
            ok: true as const,
            already: false,
            url: "http://localhost:5173/",
          };
        },
      );
      Object.assign(mock.bridge, {
        serversList: vi.fn(async () => ({
          ok: true as const,
          entries: [
            {
              name: "web",
              command: "npm run dev",
              port: 5173,
              url: "http://localhost:5173/",
              state,
            },
          ],
        })),
        serversStart: start,
        serversStop: vi.fn(async () => ({ ok: true })),
        onServersChanged: () => () => undefined,
      });
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      expect(await screen.findByText("web")).toBeTruthy();
      expect(screen.getByText("npm run dev")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      expect(await screen.findByRole("button", { name: "Run" })).toBeTruthy();
      expect(start).toHaveBeenLastCalledWith("s1", "web", undefined);
      // The card answers with what it showed (review 2026-10-30, U2).
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
      await waitFor(() =>
        expect(start).toHaveBeenLastCalledWith("s1", "web", shown),
      );
      expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
    });

    it("a port another session's server has names that session's server and its folder (review 2026-12-24)", async () => {
      const mock = createMockHertaBridge();
      withPage(mock);
      Object.assign(mock.bridge, {
        serversList: vi.fn(async () => ({
          ok: true as const,
          entries: [
            {
              name: "web",
              command: "npm run dev",
              port: 5173,
              url: "http://localhost:5173/",
              state: "idle" as const,
            },
          ],
        })),
        serversStart: vi.fn(async () => ({
          ok: false as const,
          reason: "failed" as const,
          code: "port_held",
          message: "port 5173 is held",
          holder: { name: "site", port: 5173, folder: "shop", own: false },
        })),
        onServersChanged: () => () => undefined,
      });
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      fireEvent.click(await screen.findByRole("button", { name: "Start" }));
      expect(
        await screen.findByText(
          "Port 5173 is in use by another session's dev server site (folder shop). Stop it in that session first, or use another port.",
        ),
      ).toBeTruthy();
    });

    it("a running server's log opens in a viewer tab", async () => {
      const mock = createMockHertaBridge();
      withPage(mock);
      Object.assign(mock.bridge, {
        serversList: vi.fn(async () => ({
          ok: true as const,
          entries: [
            {
              name: "web",
              command: "npm run dev",
              port: 5173,
              url: "http://localhost:5173/",
              state: "ready" as const,
              logPath: ".herta/logs/servers/web-1.log",
            },
          ],
        })),
        onServersChanged: () => () => undefined,
      });
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      fireEvent.click(await screen.findByRole("button", { name: "Log" }));
      await waitFor(() => expect(tabNames()).toContain("web · Log"));
    });

    it("without a launch file it shows nothing (owner 2026-10-24)", async () => {
      const mock = createMockHertaBridge();
      withPage(mock);
      Object.assign(mock.bridge, {
        serversList: vi.fn(async () => ({
          ok: false as const,
          reason: "no_launch_file" as const,
        })),
        onServersChanged: () => () => undefined,
      });
      const h = renderWithSession(ui(), { mock });
      h.openSession("s1");
      act(() => {
        runShortcut("openBrowser");
      });
      await waitFor(() => expect(mock.bridge.serversList).toHaveBeenCalled());
      expect(document.querySelector(".page-servers")).toBeNull();
      expect(document.querySelector(".page-view__empty")).toBeNull();
    });
  });
});
