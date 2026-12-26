import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findPattern } from "../../../shared/chat-find.js";
import {
  clearMarks,
  markMatches,
  rangesIn,
  showMatch,
} from "./chat-find-marks.js";

const pattern = (query: string): RegExp => {
  const p = findPattern(query, "zh");
  if (p === null) throw new Error("no pattern");
  return p;
};

function dom(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("rangesIn — where the words stand in a row", () => {
  it("finds every place, over the spans a line is drawn in", () => {
    const row = dom("see <code>parser</code>.ts and <b>Par</b>ser");
    expect(rangesIn(row, pattern("parser")).map(String)).toEqual([
      "parser",
      "Parser",
    ]);
    expect(rangesIn(row, pattern("the parser"))).toEqual([]);
    expect(rangesIn(row, pattern("see parser.ts")).map(String)).toEqual([
      "see parser.ts",
    ]);
  });

  it("leaves out what nobody said: a bubble's keys and time, a code card's head", () => {
    const row = dom(
      '<p>copy it</p><div class="message-actions">copy 10:00</div>' +
        '<div class="code-card__head">copy</div>',
    );
    expect(rangesIn(row, pattern("copy"))).toHaveLength(1);
  });
});

describe("markMatches — the marks on the chat", () => {
  let registry: Map<string, Set<Range>>;
  beforeEach(() => {
    registry = new Map();
    vi.stubGlobal("CSS", { highlights: registry });
    vi.stubGlobal("Highlight", class extends Set<Range> {});
  });
  const marked = (name: string): string[] =>
    [...(registry.get(name) ?? [])].map(String);

  it("marks the messages that match, the reader's own match apart, and both bubbles of one reply", () => {
    const chat = dom(
      '<div data-abs-index="0">a parser</div>' +
        '<div data-speech-index="1">the Parser</div>' +
        '<div data-speech-index="1">parser again</div>' +
        '<div data-abs-index="2">parser, not in the answer</div>',
    );
    markMatches(chat, pattern("parser"), new Set([0, 1]), 1);
    expect(marked("chat-find")).toEqual(["parser"]);
    expect(marked("chat-find-current")).toEqual(["Parser", "parser"]);
    clearMarks(chat);
    expect(registry.size).toBe(0);
  });

  it("rings the reader's match where its words are not on screen, and only then", () => {
    const chat = dom(
      '<div data-abs-index="0">a quote, cut short</div>' +
        '<div data-abs-index="1">parser</div>',
    );
    const matches = new Set([0, 1]);
    markMatches(chat, pattern("parser"), matches, 0);
    expect(chat.querySelectorAll("[data-find-current]")).toHaveLength(1);
    expect(chat.children[0]?.hasAttribute("data-find-current")).toBe(true);
    clearMarks(chat);
    markMatches(chat, pattern("parser"), matches, 1);
    expect(chat.querySelectorAll("[data-find-current]")).toHaveLength(0);
  });
});

describe("showMatch — bringing it where it can be read", () => {
  /** A pane of 600 at the window's top, its match at `at` from there. */
  function pane(at: number, reserve = 0) {
    const scroller = dom('<div data-abs-index="7">a parser</div>');
    scroller.style.paddingBottom = `${reserve}px`;
    scroller.getBoundingClientRect = () =>
      ({ top: 0, bottom: 600, height: 600 }) as DOMRect;
    Object.defineProperties(scroller, {
      scrollHeight: { value: 9000 },
      clientHeight: { value: 600 },
      scrollTop: { value: 3000, writable: true },
    });
    const asked: ScrollToOptions[] = [];
    scroller.scrollTo = ((o: ScrollToOptions) => {
      asked.push(o);
    }) as typeof scroller.scrollTo;
    Range.prototype.getBoundingClientRect = () =>
      ({ top: at, height: 20, left: 100, right: 160 }) as DOMRect;
    return { scroller, asked };
  }
  const releasePin = vi.fn();
  const show = (
    p: ReturnType<typeof pane>,
    card: Partial<DOMRect> | null = null,
    glide = true,
  ): void =>
    showMatch({
      scroller: p.scroller,
      index: 7,
      pattern: pattern("parser"),
      card: card as DOMRect | null,
      glide,
      releasePin,
    });
  const original = Range.prototype.getBoundingClientRect;
  beforeEach(() => releasePin.mockClear());
  afterEach(() => {
    Range.prototype.getBoundingClientRect = original;
  });

  it("words that can be read stay where they are, and the chat goes on following", () => {
    const p = pane(300);
    show(p);
    expect(p.asked).toEqual([]);
    expect(releasePin).not.toHaveBeenCalled();
  });

  it("near, the chat glides to them; far, or with reduced motion, it is there at once", () => {
    const near = pane(900);
    show(near);
    expect(near.asked).toHaveLength(1);
    expect(near.asked[0]?.behavior).toBe("smooth");
    expect(releasePin).toHaveBeenCalledTimes(1);
    const far = pane(2500);
    show(far);
    expect(far.asked[0]?.behavior).toBe("auto");
    const still = pane(900);
    show(still, null, false);
    expect(still.asked[0]?.behavior).toBe("auto");
  });

  it("words under the find's card come out below it; beside it they stay", () => {
    const card = { left: 140, bottom: 380 };
    const under = pane(300);
    show(under, card);
    // From 300 down to at least the card's foot and a gap.
    expect(under.asked[0]?.top).toBeLessThanOrEqual(3000 + 300 - 392);
    const beside = pane(300);
    show(beside, { left: 300, bottom: 380 });
    expect(beside.asked).toEqual([]);
  });

  it("nor do they stay behind the approval card at the foot", () => {
    const free = pane(500);
    show(free);
    expect(free.asked).toEqual([]);
    const covered = pane(500, 200);
    show(covered);
    expect(covered.asked).toHaveLength(1);
  });
});
