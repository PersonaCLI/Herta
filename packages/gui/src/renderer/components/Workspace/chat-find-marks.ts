import { messageRows } from "./useReachBlock.js";

/**
 * The find's marks on the chat (ADR 0096): where the words stand in the rows
 * on screen, painted with the CSS Custom Highlight API. It draws over text
 * without touching it, so no bubble re-renders and React's own nodes stay as
 * they are. Its two names are styled in `conversation.css`.
 */

/** Every match, and the one the reader is at. */
const EVERY = "chat-find";
const CURRENT = "chat-find-current";

/** The row of the current match where its words are nowhere on screen — the
 *  part of a quote its card does not show, a path drawn as its chip. */
const UNSEEN = "data-find-current";

/** What a row holds that nobody said: its buttons and time, its pictures, a
 *  code card's head. */
const NOT_SAID = ".message-actions, .message-images, .code-card__head";

/** Where the pattern matches in a row, as ranges over its text. */
export function rangesIn(row: Element, pattern: RegExp): Range[] {
  const doc = row.ownerDocument;
  const walker = doc.createTreeWalker(
    row,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) =>
      node instanceof Element
        ? node.matches(NOT_SAID)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  );
  // One string of the row's text, and where each text node starts in it: a
  // match may run over a chip or an inline span.
  const nodes: Array<{ readonly node: Text; readonly from: number }> = [];
  let text = "";
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    nodes.push({ node: n as Text, from: text.length });
    text += (n as Text).data;
  }
  let at = 0;
  /** The node that holds the character at `offset`; matches come in order. */
  const place = (offset: number): { node: Text; offset: number } | null => {
    while (at + 1 < nodes.length && (nodes[at + 1]?.from ?? 0) <= offset) at++;
    const held = nodes[at];
    return held === undefined
      ? null
      : { node: held.node, offset: offset - held.from };
  };
  const out: Range[] = [];
  for (const m of text.matchAll(pattern)) {
    const from = place(m.index);
    const last = place(m.index + m[0].length - 1);
    if (from === null || last === null) continue;
    const range = doc.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(last.node, last.offset + 1);
    out.push(range);
  }
  return out;
}

/** The app's Chromium has them; a test's DOM does not. */
const highlights = (): HighlightRegistry | null =>
  typeof CSS !== "undefined" &&
  "highlights" in CSS &&
  typeof Highlight !== "undefined"
    ? CSS.highlights
    : null;

function paint(name: string, ranges: readonly Range[]): void {
  const registry = highlights();
  if (registry === null) return;
  const highlight = new Highlight();
  for (const range of ranges) highlight.add(range);
  registry.set(name, highlight);
}

/** Mark the words in the rows on screen that `matches` names. */
export function markMatches(
  scroller: Element,
  pattern: RegExp,
  matches: ReadonlySet<number>,
  current: number | null,
): void {
  const every: Range[] = [];
  const now: Range[] = [];
  let unseen: HTMLElement | null = null;
  for (const row of scroller.querySelectorAll<HTMLElement>(
    "[data-abs-index], [data-speech-index]",
  )) {
    const index = Number(row.dataset.absIndex ?? row.dataset.speechIndex);
    if (!matches.has(index)) continue;
    if (index === current) unseen ??= row;
    for (const range of rangesIn(row, pattern))
      (index === current ? now : every).push(range);
  }
  paint(EVERY, every);
  paint(CURRENT, now);
  if (now.length === 0) unseen?.setAttribute(UNSEEN, "");
}

/** Take every mark off again. */
export function clearMarks(scroller: Element): void {
  const registry = highlights();
  registry?.delete(EVERY);
  registry?.delete(CURRENT);
  for (const row of scroller.querySelectorAll(`[${UNSEEN}]`))
    row.removeAttribute(UNSEEN);
}

/** Kept clear at the pane's top and foot, where its rows fade out (44 and
 *  40 px, `conversation.css`), and between a match and the find's card. */
const EDGE = 52;
const GAP = 12;

/**
 * Bring the words of the message at `index` where they can be read: below the
 * find's card where that would cover them, and clear of the pane's fading
 * edges. A match that already is stays where it is, and so does the reader —
 * the pin with them, so at the live end the chat goes on following.
 */
export function showMatch(opts: {
  readonly scroller: HTMLElement;
  readonly index: number;
  readonly pattern: RegExp;
  readonly card: DOMRect | null;
  readonly glide: boolean;
  /** The reader leaves the live end. */
  readonly releasePin: () => void;
}): void {
  const { scroller, index, pattern, card } = opts;
  const rows = [...scroller.querySelectorAll<HTMLElement>(messageRows(index))];
  const box =
    rows
      .map((row) => rangesIn(row, pattern)[0]?.getBoundingClientRect())
      .find((r) => r !== undefined && r.height > 0) ??
    rows[0]?.getBoundingClientRect();
  if (box === undefined) return;
  const pane = scroller.getBoundingClientRect();
  // The approval card's reserve is padding at the foot (ADR 0089).
  const reserve =
    Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  const foot = pane.height - reserve - EDGE;
  const top =
    card !== null && box.right > card.left - GAP
      ? Math.max(EDGE, card.bottom - pane.top + GAP)
      : EDGE;
  const at = box.top - pane.top;
  if (at >= top && at + box.height <= foot) return;
  const aim = top + Math.max(0, foot - top - box.height) * 0.3;
  const to = Math.min(
    Math.max(0, scroller.scrollTop + at - aim),
    scroller.scrollHeight - scroller.clientHeight,
  );
  const far = Math.abs(to - scroller.scrollTop);
  if (far < 1) return;
  opts.releasePin();
  scroller.scrollTo({
    top: to,
    behavior: opts.glide && far < 2 * pane.height ? "smooth" : "auto",
  });
}
