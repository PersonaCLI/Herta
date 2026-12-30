import type { WorkspaceMemory, WorkspaceMemoryFact } from "@herta/app-server";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMockHertaBridge,
  type MockHertaBridge,
} from "../../ipc/mock-bridge.js";
import { renderWithSession } from "../../testing/renderWithSession.js";
import { FileViewerPanel } from "./FileViewerPanel.js";
import {
  FileViewerProvider,
  MEMORY_TAB_PATH,
  useFileViewerOpen,
} from "./file-viewer-context.js";

afterEach(() => {
  vi.useRealTimers();
});

const fact = (
  text: string,
  over: Partial<WorkspaceMemoryFact> = {},
): WorkspaceMemoryFact => ({
  key: `key of ${text}`,
  text,
  why: null,
  savedAt: null,
  ownSession: false,
  recalled: true,
  ...over,
});

function Opener(): JSX.Element {
  const open = useFileViewerOpen();
  return (
    <button
      type="button"
      data-testid="opener"
      onClick={() => open?.(MEMORY_TAB_PATH, { kind: "memory", label: "M" })}
    >
      open
    </button>
  );
}

/** The tab, open on what the bridge holds. */
async function mount(
  memory: WorkspaceMemory,
  over: Partial<MockHertaBridge["bridge"]> = {},
) {
  const mock = createMockHertaBridge({ workspaceMemory: memory });
  Object.assign(mock.bridge, {
    readWorkspaceFile: async () => ({ ok: false, reason: "not_found" }),
    ...over,
  });
  const h = renderWithSession(
    <FileViewerProvider>
      <Opener />
      <FileViewerPanel />
    </FileViewerProvider>,
    { mock, sessionId: "s1", lang: "en" },
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId("opener"));
  });
  return h;
}
const list = (): HTMLElement => screen.getByTestId("memory-view");
const texts = (): (string | null)[] =>
  [...list().querySelectorAll(".memory-view__text")].map((p) => p.textContent);
const remove = (i = 0): HTMLElement =>
  screen.getAllByRole("button", { name: "Delete" })[i] as HTMLElement;

describe("what 板砖 keeps of the folder, in a viewer tab (ADR 0077 amendment 2026-12-30)", () => {
  it("in the session's own folder: the facts with their reasons, and that they go with the session", async () => {
    const h = await mount({
      ownFolder: true,
      facts: [
        fact("node --test", {
          why: "npm test is broken here",
          savedAt: "2026-12-29T08:00:00.000Z",
          ownSession: true,
        }),
        fact("tabs, not spaces"),
      ],
    });
    expect(h.mock.calls.readWorkspaceMemory).toEqual(["s1"]);
    expect(texts()).toEqual(["node --test", "tabs, not spaces"]);
    expect(list()).toHaveTextContent("Only this session uses it");
    expect(list()).toHaveTextContent("Why: npm test is broken here");
    expect(list()).toHaveTextContent(/Saved .+/);
    // Every fact here is this session's: nothing to tell apart.
    expect(screen.queryByText("This session")).toBeNull();
    // Not a file: no path to copy, nothing for the system to open.
    expect(screen.queryByRole("button", { name: /copy/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /open with/i })).toBeNull();
  });

  it("in a project: that every session there shares them, and which are this one's", async () => {
    await mount({
      ownFolder: false,
      facts: [fact("mine", { ownSession: true }), fact("another's")],
    });
    expect(list()).toHaveTextContent("Every session that works here shares it");
    const chips = screen.getAllByText("This session");
    expect(chips).toHaveLength(1);
    expect(chips[0]?.closest("li")).toHaveTextContent("mine");
  });

  it("the ones a run is no longer given come last, under a sentence that says so", async () => {
    const h = await mount({
      ownFolder: false,
      facts: [fact("given"), fact("not given", { recalled: false })],
    });
    const said = list().textContent ?? "";
    const older = said.indexOf("no longer given");
    expect(older).toBeGreaterThan(said.indexOf("given"));
    expect(older).toBeLessThan(said.indexOf("not given"));
    h.unmount();
    await mount({ ownFolder: false, facts: [fact("given")] });
    expect(list()).not.toHaveTextContent("no longer given");
  });

  it("the first press asks, the second one deletes; the panel takes the focus from the button", async () => {
    const h = await mount({
      ownFolder: false,
      facts: [fact("one"), fact("two")],
    });
    remove(0).focus();
    fireEvent.click(remove(0));
    expect(h.mock.calls.forgetWorkspaceFact).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    });
    expect(h.mock.calls.forgetWorkspaceFact).toEqual([["s1", "key of one"]]);
    await waitFor(() => expect(texts()).toEqual(["two"]));
    expect(document.activeElement).toBe(list().closest(".file-viewer"));
    expect(screen.queryByRole("button", { name: "Confirm delete" })).toBeNull();
  });

  it("a fact that is there again after its removal can be deleted again", async () => {
    // A run that had it saves it anew before the list is read.
    await mount(
      { ownFolder: false, facts: [] },
      {
        readWorkspaceMemory: async () => ({
          ownFolder: false,
          facts: [fact("one")],
        }),
        forgetWorkspaceFact: async () => true,
      },
    );
    fireEvent.click(remove());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    });
    await waitFor(() =>
      expect(remove()).not.toHaveAttribute("aria-disabled", "true"),
    );
  });

  it("the button keeps one width, so the fact beside it does not re-wrap (owner 2026-10-24)", async () => {
    await mount({ ownFolder: false, facts: [fact("one")] });
    const labels = () =>
      [...list().querySelectorAll(".btn__labels > span")].map((l) => [
        l.textContent,
        l.classList.contains("is-off"),
      ]);
    expect(labels()).toEqual([
      ["Delete", false],
      ["Confirm delete", true],
    ]);
    fireEvent.click(remove());
    expect(labels()).toEqual([
      ["Delete", true],
      ["Confirm delete", false],
    ]);
  });

  it("Escape, a press elsewhere and four seconds each take the first press back, and that Escape leaves the viewer open", async () => {
    const h = await mount({ ownFolder: false, facts: [fact("one")] });
    const armed = () =>
      screen.queryByRole("button", { name: "Confirm delete" }) as HTMLElement;

    fireEvent.click(remove());
    fireEvent.keyDown(armed(), { key: "Escape" });
    expect(armed()).toBeNull();
    expect(texts()).toEqual(["one"]);

    fireEvent.click(remove());
    fireEvent.blur(armed());
    expect(armed()).toBeNull();

    vi.useFakeTimers();
    fireEvent.click(remove());
    act(() => vi.advanceTimersByTime(3_900));
    expect(armed()).not.toBeNull();
    act(() => vi.advanceTimersByTime(200));
    expect(armed()).toBeNull();
    expect(h.mock.calls.forgetWorkspaceFact).toEqual([]);
  });

  it.each([
    ["refused", async () => false],
    [
      "failed",
      async () => {
        throw new Error("EACCES");
      },
    ],
  ])("a removal that was %s says so, and the fact stays with its button and the focus on it", async (_name, forgetWorkspaceFact) => {
    await mount(
      { ownFolder: false, facts: [fact("one")] },
      { forgetWorkspaceFact },
    );
    remove().focus();
    fireEvent.click(remove());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This could not be deleted.",
    );
    expect(texts()).toEqual(["one"]);
    expect(remove()).not.toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(remove());
  });

  it("is read again as the record grows: 板砖 may have saved one", async () => {
    let memory: WorkspaceMemory = { ownFolder: true, facts: [] };
    const h = await mount(memory, { readWorkspaceMemory: async () => memory });
    expect(list()).toHaveTextContent("Brick has saved nothing");
    memory = { ownFolder: true, facts: [fact("node --test")] };
    await act(async () => {
      h.mock.emitRecord({
        kind: "block",
        blockId: "b1",
        block: { kind: "user", text: "remember that" },
      });
    });
    await waitFor(() => expect(texts()).toEqual(["node --test"]));
  });

  it("a store that cannot be read is said, not shown as an empty one", async () => {
    await mount(
      { ownFolder: false, facts: [] },
      {
        readWorkspaceMemory: async () => {
          throw new Error("EACCES");
        },
      },
    );
    expect(screen.getByRole("alert")).toHaveTextContent("could not be read");
    expect(list()).not.toHaveTextContent("has saved nothing");
  });
});
