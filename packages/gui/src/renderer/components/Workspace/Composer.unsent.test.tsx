import type { AgentEvent } from "@herta/app-server";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  HertaBridgeProvider,
  useHertaBridge,
} from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import type { ComposerQuote } from "../../lib/quote-format.js";
import type { SessionStore } from "../../store/session-store.js";
import { Composer } from "./Composer.js";
import { WorkspaceRefsProvider } from "./WorkspaceRefs.js";

afterEach(() => cleanup());

function StoreProbe(props: { onStore: (s: SessionStore) => void }) {
  props.onStore(useHertaBridge().sessionStore);
  return null;
}

function renderComposer() {
  const mock = createMockHertaBridge();
  let store: SessionStore | null = null;
  renderWithLocale(
    <WorkspaceRefsProvider>
      <HertaBridgeProvider bridge={mock.bridge}>
        <StoreProbe
          onStore={(s) => {
            store = s;
          }}
        />
        <Composer />
      </HertaBridgeProvider>
    </WorkspaceRefsProvider>,
  );
  const open = (sessionId: string): void =>
    act(() =>
      mock.emitReset({
        sessionId,
        workspaceRoot: "/r",
        record: [],
        overlay: null,
        backendWorkspace: "/r",
        backendWorkspaceIsDefault: true,
      }),
    );
  const input = (): HTMLTextAreaElement =>
    screen.getByRole("textbox") as HTMLTextAreaElement;
  const type = (value: string): void => {
    fireEvent.change(input(), { target: { value } });
  };
  return {
    mock,
    open,
    input,
    type,
    store: (): SessionStore => {
      if (store === null) throw new Error("store probe never rendered");
      return store;
    },
  };
}

const QUOTE: ComposerQuote = {
  id: "q1",
  path: "src/calc.js",
  from: 9,
  to: 14,
  text: "export function div(a, b) {\n  return a / b;\n}",
  fence: "js",
};

const PICKED = {
  element: 'button "Sign in"',
  route: "localhost:5173/login",
  html: '<button class="cta">Sign in</button>',
};
const LINE =
  'localhost:5173/login · button "Sign in" · <button class="cta">Sign in</button>';

describe("Composer — a session keeps its unsent message (ADR 0063 amendment 2026-12-28)", () => {
  it("the words stay with the session they were typed in, there and back", () => {
    const { open, type, input } = renderComposer();
    open("a");
    type("half a thought for A");
    open("b");
    expect(input().value).toBe("");
    type("something for B");
    open("a");
    expect(input().value).toBe("half a thought for A");
    open("b");
    expect(input().value).toBe("something for B");
  });

  it("the quotes and the chips come back with them, and still go as what they stand for", () => {
    const { mock, open, type, input, store } = renderComposer();
    open("a");
    type("why");
    act(() => store().addComposerQuote(QUOTE));
    act(() => store().addComposerPick(PICKED));
    const typed = input().value;
    expect(typed).toContain("@按钮「Sign in」");
    open("b");
    expect(screen.queryByText("src/calc.js:9–14")).toBeNull();
    expect(document.querySelector(".composer-chip")).toBeNull();
    open("a");
    expect(input().value).toBe(typed);
    expect(screen.getByText("src/calc.js:9–14")).toBeInTheDocument();
    expect(document.querySelector(".composer-chip")?.textContent).toBe(
      "@按钮「Sign in」",
    );
    fireEvent.submit(input().closest("form") as HTMLFormElement);
    const sent = mock.calls.submitText[0] ?? "";
    expect(sent).toContain("src/calc.js:9–14");
    expect(sent).toContain(LINE);
  });

  it("what was sent is not kept: the session comes back with an empty composer", () => {
    const { open, type, input } = renderComposer();
    open("a");
    type("sent after all");
    fireEvent.submit(input().closest("form") as HTMLFormElement);
    open("b");
    open("a");
    expect(input().value).toBe("");
  });

  it("a deleted session's words go with it, open or not", () => {
    const { mock, open, type, input } = renderComposer();
    open("a");
    type("for A");
    open("b");
    type("for B");
    act(() => mock.emitSessionDeleted({ sessionId: "a" }));
    expect(input().value).toBe("for B");
    act(() => mock.emitSessionDeleted({ sessionId: "b" }));
    open("a");
    expect(input().value).toBe("");
    open("b");
    expect(input().value).toBe("");
  });

  it("a session closed with none opened in its place keeps its words too", () => {
    const { mock, open, type, input } = renderComposer();
    open("a");
    type("for A");
    act(() => mock.emitReset({ noSession: true }));
    open("a");
    expect(input().value).toBe("for A");
  });

  it("a message held for 板砖's run comes back in front of what was typed since, as after Stop", () => {
    const { mock, open, type, input } = renderComposer();
    delete (mock.bridge as { talkText?: unknown }).talkText;
    open("a");
    const started: AgentEvent = {
      type: "turn.started",
      layer: "backend",
      userText: "task",
    };
    act(() => {
      mock.emitTurn({ kind: "started", turnId: "t1" });
      mock.emitAgent({ kind: "agent", event: started });
    });
    type("rename the test too");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(screen.getByTestId("composer-held")).toBeInTheDocument();
    type("typed since");
    // Main closes A before it opens B: the turn's end arrives first, as an
    // abort nobody pressed Stop for.
    act(() =>
      mock.emitTurn({
        kind: "failed",
        turnId: "t1",
        error: { code: "AbortError", message: "aborted" },
      }),
    );
    expect(mock.calls.submitText).toHaveLength(0);
    open("b");
    expect(input().value).toBe("");
    expect(screen.queryByTestId("composer-held")).toBeNull();
    // Nothing went to either session: the run it waited for is over.
    expect(mock.calls.submitText).toHaveLength(0);
    open("a");
    expect(input().value).toBe("rename the test too\n\ntyped since");
    expect(screen.queryByTestId("composer-held")).toBeNull();
  });

  it("a message waiting for a key comes back as well", () => {
    const { open, input, store } = renderComposer();
    open("a");
    act(() => store().requestKeyPrompt("no key yet"));
    open("b");
    open("a");
    expect(input().value).toBe("no key yet");
  });

  it("the open session reset under the window keeps what is being typed", () => {
    const { open, type, input, store } = renderComposer();
    open("a");
    type("still typing");
    act(() => store().addComposerQuote(QUOTE));
    open("a");
    expect(input().value).toBe("still typing");
    expect(store().getSnapshot().composerQuotes).toEqual([QUOTE]);
  });
});
