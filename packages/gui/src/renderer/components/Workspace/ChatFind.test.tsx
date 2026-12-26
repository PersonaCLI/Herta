import type { TerminalRecord } from "@herta/app-server";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HertaBridgeProvider,
  useHertaBridge,
} from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import {
  createMockHertaBridge,
  type MockHertaBridge,
} from "../../ipc/mock-bridge.js";
import { OVERLAY_Z, popOverlay, pushOverlay } from "../../lib/overlay-stack.js";
import { runShortcut } from "../../lib/shortcut-registry.js";
import { type SessionStore, shownWindow } from "../../store/session-store.js";
import { Composer } from "./Composer.js";
import { Conversation } from "./Conversation.js";
import { FIND_GROWTH_MS, FIND_TYPING_MS } from "./useChatFind.js";
import { WorkspaceRefsProvider } from "./WorkspaceRefs.js";

type Block = TerminalRecord[number];
const user = (text: string): Block => ({ kind: "user", text });
const speech = (text: string): Block => ({
  kind: "herta",
  surface: "speech",
  text,
});

/** 1 000 messages, a turn being two of them. The parser comes up at 40, 41,
 *  700 and 998; the chat opens on the last hundred. */
const RECORD: TerminalRecord = Array.from({ length: 1000 }, (_, i) => {
  if (i === 40) return user("the parser fails");
  if (i === 41) return speech("Parser, again.");
  if (i === 700) return user("parser tests");
  if (i === 998) return user("is the parser done");
  return i % 2 === 0 ? user(`m${i}`) : speech(`r${i}`);
});

let mock: MockHertaBridge;
let store: SessionStore;

/** Let the timers up to `ms` run, and what they started settle. */
async function pass(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function open(): void {
  mock = createMockHertaBridge({ fullRecord: [...RECORD] });
  const Probe = (): null => {
    store = useHertaBridge().sessionStore;
    return null;
  };
  renderWithLocale(
    <WorkspaceRefsProvider>
      <HertaBridgeProvider bridge={mock.bridge}>
        <Probe />
        <Conversation />
        <Composer />
      </HertaBridgeProvider>
    </WorkspaceRefsProvider>,
  );
  act(() => {
    mock.emitReset({
      sessionId: "s",
      workspaceRoot: "/r",
      record: RECORD.slice(900),
      recordStart: 900,
      overlay: null,
      backendWorkspace: "/r",
      backendWorkspaceIsDefault: true,
    });
  });
}

const field = (): HTMLInputElement =>
  screen.getByRole("combobox", { name: "Find in this session" });
const count = (): string =>
  document.querySelector(".chat-find__count")?.textContent ?? "";
const options = (): string[] =>
  screen.queryAllByRole("option").map((o) => o.textContent ?? "");
const composer = (): HTMLElement =>
  document.querySelector(".composer-input") as HTMLElement;
/** The message whose words are drawn as the reader's match. */
const current = (): string =>
  [
    ...((
      CSS as unknown as { highlights: Map<string, Set<Range>> }
    ).highlights.get("chat-find-current") ?? []),
  ]
    .map((r) => r.startContainer.parentElement?.textContent ?? "")
    .join("|");

/** Ctrl+F, then the words, as they are typed. */
async function find(words: string): Promise<void> {
  act(() => {
    runShortcut("findInChat");
  });
  fireEvent.change(field(), { target: { value: words } });
  await pass(FIND_TYPING_MS);
}

// jsdom lays nothing out: where a match lands is `chat-find-marks.test.ts`'s.
const laidOut = Range.prototype.getBoundingClientRect;

beforeEach(() => {
  vi.useFakeTimers();
  Range.prototype.getBoundingClientRect = () => ({ height: 0 }) as DOMRect;
  vi.stubGlobal("CSS", { highlights: new Map() });
  vi.stubGlobal("Highlight", class extends Set<Range> {});
});
afterEach(() => {
  cleanup();
  Range.prototype.getBoundingClientRect = laidOut;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ChatFind — Ctrl+F in the open chat (ADR 0096)", () => {
  it("opens on Ctrl+F with the field ready, and shows every match, newest first", async () => {
    open();
    expect(document.querySelector(".chat-find")).toBeNull();
    await find("parser");
    expect(field()).toHaveFocus();
    expect(mock.calls.findInSession).toEqual([["s", "parser"]]);
    expect(count()).toBe("1 / 4");
    expect(options()).toEqual([
      "Trailblazeris the parser done",
      "Trailblazerparser tests",
      "HertaParser, again.",
      "Trailblazerthe parser fails",
    ]);
    expect(current()).toBe("is the parser done");
  });

  it("next is the older one, down the list; a match outside the window is brought in; past the end it goes round", async () => {
    open();
    await find("parser");
    expect(shownWindow(store.getSnapshot()).start).toBe(900);
    fireEvent.keyDown(field(), { key: "Enter" });
    await pass(600);
    expect(count()).toBe("2 / 4");
    expect(shownWindow(store.getSnapshot()).start).toBeLessThanOrEqual(700);
    expect(current()).toBe("parser tests");
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    await pass(600);
    expect(count()).toBe("4 / 4");
    expect(current()).toBe("the parser fails");
    fireEvent.click(screen.getByRole("button", { name: "Next match (older)" }));
    expect(count()).toBe("1 / 4");
    fireEvent.keyDown(field(), { key: "Enter", shiftKey: true });
    expect(count()).toBe("4 / 4");
    // A row of the list is a match to go to, too.
    fireEvent.click(screen.getAllByRole("option")[2] as HTMLElement);
    await pass(600);
    expect(count()).toBe("3 / 4");
    expect(current()).toBe("Parser, again.");
  });

  it("typing on keeps the reader's match while it still matches", async () => {
    open();
    await find("parse");
    fireEvent.keyDown(field(), { key: "Enter" });
    fireEvent.change(field(), { target: { value: "parser t" } });
    await pass(FIND_TYPING_MS);
    expect(count()).toBe("1 / 1");
    fireEvent.change(field(), { target: { value: "parser" } });
    await pass(FIND_TYPING_MS);
    expect(count()).toBe("2 / 4");
    // Other words are another search: the newest.
    fireEvent.change(field(), { target: { value: "r9" } });
    await pass(FIND_TYPING_MS);
    expect(count()).toMatch(/^1 \//);
  });

  it("letters still being composed are not searched", async () => {
    open();
    act(() => {
      runShortcut("findInChat");
    });
    fireEvent.compositionStart(field());
    fireEvent.change(field(), { target: { value: "jie xi" } });
    fireEvent.keyDown(field(), { key: "Enter", keyCode: 229 });
    await pass(FIND_TYPING_MS * 4);
    expect(mock.calls.findInSession).toEqual([]);
    fireEvent.change(field(), { target: { value: "parser" } });
    fireEvent.compositionEnd(field());
    await pass(FIND_TYPING_MS);
    expect(mock.calls.findInSession).toEqual([["s", "parser"]]);
  });

  it("Escape closes it, takes the marks off and gives the focus back; it stops nothing", async () => {
    open();
    act(() => composer().focus());
    await find("parser");
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(composer()).toHaveFocus();
    expect(mock.calls.interrupt).toEqual([]);
    expect(current()).toBe("");
    await pass(1000);
    expect(document.querySelector(".chat-find")).toBeNull();
    // Opened again it has the words, and the place in them.
    act(() => {
      runShortcut("findInChat");
    });
    await pass();
    expect(field().value).toBe("parser");
    expect(count()).toBe("1 / 4");
  });

  it("a search result opened: the find is on its words at the newest match, and the focus is not taken", async () => {
    open();
    act(() => composer().focus());
    act(() => store.requestFind("s", "the parser fails"));
    await pass(600);
    expect(field().value).toBe("the parser fails");
    expect(count()).toBe("1 / 1");
    expect(current()).toBe("the parser fails");
    expect(composer()).toHaveFocus();
    // Nor does the list cover the chat.
    expect(options()).toEqual([]);
    expect(store.getSnapshot().pendingFind).toBeNull();
  });

  it("what is said meanwhile is counted, and the reader stays where they are", async () => {
    open();
    await find("parser");
    fireEvent.keyDown(field(), { key: "Enter" });
    await pass(600);
    expect(count()).toBe("2 / 4");
    const block = speech("The parser is done.");
    mock.setFullRecord([...RECORD, block]);
    act(() => mock.emitRecord({ kind: "block", blockId: "b", block }));
    await pass(FIND_GROWTH_MS);
    expect(count()).toBe("3 / 5");
    expect(current()).toBe("parser tests");
  });

  it("says when nothing matches, and when the search did not finish", async () => {
    open();
    await find("nowhere");
    expect(count()).toBe("No matches");
    expect(options()).toEqual([]);
    const bridge = mock.bridge as { findInSession: unknown };
    bridge.findInSession = () => Promise.reject(new Error("gone"));
    await find("parser");
    expect(count()).toBe("Search failed");
  });

  it("is not there while Flow covers the chat", () => {
    open();
    act(() => pushOverlay("flow", OVERLAY_Z.flow));
    expect(runShortcut("findInChat")).toBe(false);
    act(() => popOverlay("flow"));
    act(() => {
      expect(runShortcut("findInChat")).toBe(true);
    });
  });
});
