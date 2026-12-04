import { FLOW_TOPIC_GROUPS } from "@herta/app-server/flow-topics";
import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FlowIssueView, FlowStateView } from "../../../shared/flow.js";
import { HertaBridgeProvider } from "../../context/HertaBridgeContext.js";
import { renderWithLocale } from "../../i18n/test-util.js";
import { createMockHertaBridge } from "../../ipc/mock-bridge.js";
import { toggleTopic } from "../Settings/FlowSettings.js";
import { FlowPanel } from "./FlowPanel.js";
import { localDay } from "./flow-days.js";

/** Flow's panel (ADR 0084 §3): its states, a day's posts with her word, a
 *  post that opens in place, and the unread issue marked read. */

const today = localDay(new Date());
const ON: FlowStateView = {
  enabled: true,
  gathering: null,
  failed: null,
  unreadIssueId: null,
  refreshesLeft: 3,
};
const issue: FlowIssueView = {
  id: `${today}-1`,
  number: 7,
  localDate: today,
  lang: "en",
  posts: [
    {
      id: `${today}-1/0`,
      url: "https://nodejs.org/en/blog/release/v24",
      site: "Node.js",
      date: today,
      title: "Node.js 24 is out",
      summary: "A new major.",
      why: "Your project needs Node 22+",
      detail: "The full write-up.",
      points: ["require(esm) is stable"],
      word: "Wait a month.",
      picture: null,
    },
  ],
  evidence: { queries: ["node release"], hits: [], pages: [] },
};

function show(props: {
  state: FlowStateView;
  issues?: readonly FlowIssueView[];
  onTurnOn?: () => void;
  onMarkRead?: (id: string) => void;
  onClose?: () => void;
  onAsk?: (post: { readonly url: string }) => void;
}) {
  const mock = createMockHertaBridge();
  const flowOpenSource = vi.fn();
  Object.assign(mock.bridge, { flowOpenSource });
  const view = renderWithLocale(
    <HertaBridgeProvider bridge={mock.bridge}>
      <FlowPanel
        open
        onClose={props.onClose ?? (() => undefined)}
        state={props.state}
        issues={props.issues ?? []}
        onRefresh={() => undefined}
        onMarkRead={props.onMarkRead ?? (() => undefined)}
        onTurnOn={props.onTurnOn ?? (() => undefined)}
        {...(props.onAsk !== undefined ? { onAsk: props.onAsk } : {})}
      />
    </HertaBridgeProvider>,
  );
  return { ...view, flowOpenSource };
}

describe("FlowPanel", () => {
  it("off: says what Flow does and turns it on", () => {
    const onTurnOn = vi.fn();
    const { getByText } = show({ state: { ...ON, enabled: false }, onTurnOn });
    fireEvent.click(getByText("Turn on Flow"));
    expect(onTurnOn).toHaveBeenCalledTimes(1);
  });

  it("gathering: one line of progress — the stage, i of n, the bar; placeholders only with nothing to read (ADR 0089 slice 6)", () => {
    const { getByText, getByRole, container } = show({
      state: { ...ON, gathering: { stage: "search", i: 3, n: 8 } },
    });
    expect(getByText("Searching 3/8")).toBeTruthy();
    // Search is the second of five stages, three of eight done: 1.375 / 5.
    expect(getByRole("progressbar").getAttribute("aria-valuenow")).toBe("28");
    // No tracker under the bar: the line says the stage once.
    expect(container.querySelector(".flow-gather-steps")).toBeNull();
    expect(container.querySelector(".flow-skeleton")).not.toBeNull();

    // An earlier issue to read — yesterday's — and none today: still no
    // placeholders over it.
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const earlier = { ...issue, localDate: localDay(yesterday) };
    const again = show({
      state: { ...ON, gathering: { stage: "word", i: 1, n: 5 } },
      issues: [earlier],
    });
    expect(again.container.querySelector(".flow-skeleton")).toBeNull();
    expect(again.container.querySelector(".flow-gather")).not.toBeNull();
  });

  it("a day's posts: the masthead's number, the tab, the post and her word", () => {
    const { getByText, getByRole, container } = show({
      state: ON,
      issues: [issue],
    });
    expect(getByText("No. 7")).toBeTruthy();
    expect(getByRole("button", { name: "Today" })).toBeTruthy();
    expect(getByText("Node.js 24 is out")).toBeTruthy();
    // Her word, whole for a reader, while it types for the eye.
    expect(container.querySelector(".flow-sr")?.textContent).toBe(
      "Wait a month.",
    );
  });

  it("a day leads with its first post; the rest are numbered rows (round 2)", () => {
    const second = {
      ...(issue.posts[0] as FlowIssueView["posts"][number]),
      id: `${today}-1/1`,
      url: "https://vite.dev/blog/vite-plus",
      title: "Vite+ 1.0",
      word: null,
    };
    const { container } = show({
      state: ON,
      issues: [{ ...issue, posts: [...issue.posts, second] }],
    });
    expect(
      container.querySelector(".flow-lead .flow-post-title")?.textContent,
    ).toBe("Node.js 24 is out");
    expect(container.querySelector(".flow-row-num")?.textContent).toBe("02");
    expect(
      container.querySelector(".flow-row .flow-post-title")?.textContent,
    ).toBe("Vite+ 1.0");
    // Her mark is the avatar image, beside her word only.
    expect(container.querySelectorAll("img.flow-word-av")).toHaveLength(1);
  });

  it("a post opens in place; Escape goes back, then closes", () => {
    const onClose = vi.fn();
    const { getByText, queryByTestId, flowOpenSource } = show({
      state: ON,
      issues: [issue],
      onClose,
    });
    fireEvent.click(getByText("Node.js 24 is out"));
    expect(queryByTestId("flow-open")).toBeTruthy();
    expect(getByText("The full write-up.")).toBeTruthy();
    fireEvent.click(getByText("View the source"));
    expect(flowOpenSource).toHaveBeenCalledWith(
      "https://nodejs.org/en/blog/release/v24",
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(queryByTestId("flow-open")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("an opened post takes the keyboard, its end has its own Back, and going back hands the keyboard to the panel (ADR 0089 slice 6)", async () => {
    const { getByText, getAllByRole, queryByTestId, getByTestId, container } =
      show({ state: ON, issues: [issue] });
    fireEvent.click(getByText("Node.js 24 is out"));
    const post = getByTestId("flow-open");
    expect(document.activeElement).toBe(post);
    // One Back over the article, one at its end.
    const backs = getAllByRole("button", { name: "Back" });
    expect(backs).toHaveLength(2);
    expect(backs[1]?.closest(".flow-open-acts")).not.toBeNull();
    fireEvent.click(backs[1] as HTMLElement);
    await waitFor(() => expect(queryByTestId("flow-open")).toBeNull());
    expect(document.activeElement).toBe(container.querySelector(".flow-panel"));
  });

  it("the way back shrinks toward the card where it is now, not where it was when the post opened (a resize in between, owner 2026-12-04)", () => {
    const { getByText, getByTestId, container } = show({
      state: ON,
      issues: [issue],
    });
    const source = container.querySelector(".flow-post") as HTMLElement;
    const rectAt = (left: number, top: number, width: number, height: number) =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    let where = rectAt(500, 200, 560, 400);
    Object.defineProperty(source, "getBoundingClientRect", {
      configurable: true,
      value: () => where,
    });
    fireEvent.click(getByText("Node.js 24 is out"));
    const card = getByTestId("flow-open").querySelector(
      ".flow-open-card",
    ) as HTMLElement;
    Object.defineProperty(card, "getBoundingClientRect", {
      configurable: true,
      value: () => rectAt(300, 60, 680, 900),
    });
    // The window shrinks while the post is read: the card moved left and up.
    where = rectAt(200, 150, 560, 400);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(card.style.transform).toBe(
      `translate(${200 - 300}px, ${150 - 60}px) scale(${560 / 680})`,
    );
  });

  it("Ask Herta hands the opened post over (§9)", () => {
    const onAsk = vi.fn();
    const { getByText } = show({ state: ON, issues: [issue], onAsk });
    fireEvent.click(getByText("Node.js 24 is out"));
    fireEvent.click(getByText("Ask Herta"));
    expect(onAsk).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://nodejs.org/en/blog/release/v24",
      }),
    );
  });

  it("the unread issue is marked read when the panel shows it", async () => {
    const onMarkRead = vi.fn();
    show({
      state: { ...ON, unreadIssueId: issue.id },
      issues: [issue],
      onMarkRead,
    });
    await waitFor(() => expect(onMarkRead).toHaveBeenCalledWith(issue.id));
  });
});

describe("Settings → Flow's topics (amendment: topics are picked)", () => {
  it("a keyword toggles in the list's own order, at most twelve", () => {
    expect(toggleTopic(["space"], "ai")).toEqual(["ai", "space"]);
    expect(toggleTopic(["ai", "space"], "ai")).toEqual(["space"]);
    const all = FLOW_TOPIC_GROUPS.flatMap((g) => g.topics.map((t) => t.id));
    const twelve = all.slice(0, 12);
    expect(toggleTopic(twelve, all[12] as string)).toBe(twelve);
  });
});

describe("FlowPanel — the 0.1.10 review", () => {
  it("an article draws its Markdown and no attribute a page could style", () => {
    const shaped: FlowIssueView = {
      ...issue,
      posts: [
        {
          ...issue.posts[0]!,
          detail:
            '### Part\n\n<div class="flow-word" style="position:fixed;inset:0">fake note</div>\n\n<img src="data:image/png;base64,AAAA">**bold**',
        },
      ],
    };
    const { getByText, container } = show({ state: ON, issues: [shaped] });
    fireEvent.click(getByText("Node.js 24 is out"));
    const article = container.querySelector(".flow-article");
    expect(article?.querySelector("h3")?.textContent).toBe("Part");
    expect(article?.querySelector("strong")?.textContent).toBe("bold");
    expect(article?.textContent).toContain("fake note");
    expect(article?.querySelector("div, img, [style], [class]")).toBeNull();
  });

  it("opening takes the keyboard from the composer; closing gives it back", () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();
    const mock = createMockHertaBridge();
    const panel = (open: boolean) => (
      <HertaBridgeProvider bridge={mock.bridge}>
        <FlowPanel
          open={open}
          onClose={() => undefined}
          state={ON}
          issues={[issue]}
          onRefresh={() => undefined}
          onMarkRead={() => undefined}
          onTurnOn={() => undefined}
        />
      </HertaBridgeProvider>
    );
    const view = renderWithLocale(panel(true));
    const section = view.getByTestId("flow-panel");
    expect(document.activeElement).toBe(section);
    // Tab from the panel stays in it.
    fireEvent.keyDown(window, { key: "Tab" });
    expect(section.contains(document.activeElement)).toBe(true);
    view.rerender(panel(false));
    expect(document.activeElement).toBe(composer);
    composer.remove();
  });
});
