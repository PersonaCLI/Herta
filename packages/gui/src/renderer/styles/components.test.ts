import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Components (ADR 0089, slice 5): one look each, in `components.css`, the
 * React side in `components/ui/`. This holds the surfaces to them.
 *
 * - Every `<button>` wears a component — `<Button>`, `<IconButton>`,
 *   `<ChipButton>`, `<Toggle>`, or a plain `<button>` carrying `btn`,
 *   `icon-btn`, `chip`, `menu-item`, `toggle` or `field` (a select's
 *   trigger wears the field; the composer keeps its keys plain, as it
 *   re-renders on every keystroke) — or is one of OWN below, a
 *   button whose look is its own for a reason. A new own button is added
 *   here with its reason; a migrated one is taken off.
 * - The focus ring is drawn once, in `components.css`; a surface may move
 *   it inward (`outline-offset`) where its box clips, never redraw it.
 * - No element carries a native `title`: the app's tip says it
 *   (`hoverTipProps`, owner 2026-09-09).
 */

/** Buttons whose look is their own, by their first class, with counts. */
const OWN: Record<string, number> = {
  // Rows, tabs and list entries: a button that is a line of a list.
  "activity-line": 1,
  "activity-step__fold-head": 1,
  "card-menu-item": 4, // the card menu's full-bleed rows (owner 2026-09-21), the hide row with them
  "card-menu-path": 1,
  "commit-view__path": 2,
  "file-viewer__sheet-tab": 1,
  "file-viewer__tab-name": 1,
  "flow-tab": 1,
  "log-view__commit": 1,
  "repo-card__path": 2,
  "settings-nav-foot": 1,
  "settings-nav-item": 1,
  "sidebar-settings": 1,
  "topic-rail__tick": 1,
  // A picture that opens.
  "activity-step__thumb": 1,
  "agent-preview": 1,
  "composer-staged__open": 1,
  "file-viewer__image-btn": 1,
  "file-viewer__thumb": 1,
  "message-images__open": 1,
  // The morph's two ends (connect / reconnect, locked in their specs).
  "composer-send": 1,
  "connect-station": 1,
  // Windows' caption buttons, drawn as Windows draws them.
  "window-controls__btn": 4,
  // Pieces the owner or a user tuned.
  "session-item__confirm-del": 1, // its calm exit (user 2026-07-13)
  "piece-mask__quote": 1, // the piece pill (owner's tuner 2026-10-13)
  "piece-mask__clear": 1,
  "flow-topic-chip": 1, // a picked topic's check slides in
  "composer-staged__remove": 1, // white over a thumbnail
  "lightbox-zoom__btn": 2, // glyphs in the zoom pill over a picture
  // Words inside a line of text.
  "activity-step__detail-toggle": 1,
  "message-chip": 1,
  "message-quote__label": 2,
  "repo-card__all": 1,
  "run-row__record": 1,
  "settings-help-btn": 1,
  "settings-note-action": 2,
};

const COMPONENT = /(?:^|\s)(btn|icon-btn|chip|menu-item|toggle|field)(?:\s|$)/;

const RENDERER = ((): string => {
  for (const base of [".", "packages/gui"]) {
    const p = resolve(process.cwd(), base, "src/renderer");
    if (existsSync(p)) return p;
  }
  throw new Error("src/renderer not found from cwd");
})();

function files(dir: string, keep: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, keep));
    else if (keep(p)) out.push(p);
  }
  return out;
}
const rel = (p: string): string => relative(RENDERER, p).replaceAll("\\", "/");

const code = files(RENDERER, (p) => {
  const r = rel(p);
  return (
    r.endsWith(".tsx") &&
    !/\.test\.tsx$/.test(r) &&
    !r.startsWith("components/ui/")
  );
});

/** Comments out of the way, so a `<button>` named in prose is not one. */
const stripComments = (text: string): string =>
  text
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

/** The opening tag of each `<tag …>`: up to the first `>` outside braces
 *  and quotes. */
function openingTags(text: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b`, "g");
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote: string | null = null;
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote !== null) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push(text.slice(m.index, i + 1));
  }
  return out;
}

/** The class words a tag names, literal or inside a template. */
function classWords(tag: string): string {
  const m = /className=(\{`([^`]*)`\}|"([^"]*)"|\{([^}]*)\})/s.exec(tag);
  if (m === null) return "";
  const raw = m[2] ?? m[3] ?? m[4] ?? "";
  return raw.replace(/\$\{[^}]*\}/g, " ").replace(/["'`]/g, " ");
}

describe("the surfaces wear the components", () => {
  it("every <button> wears a component, or is one of OWN", () => {
    const own: Record<string, number> = {};
    const stray: string[] = [];
    for (const p of code) {
      const text = stripComments(readFileSync(p, "utf8"));
      for (const tag of openingTags(text, "button")) {
        const words = classWords(tag);
        if (COMPONENT.test(` ${words} `)) continue;
        const first = words.trim().split(/\s+/)[0] ?? "";
        if (first in OWN) own[first] = (own[first] ?? 0) + 1;
        else stray.push(`${rel(p)}: ${tag.slice(0, 120).replace(/\s+/g, " ")}`);
      }
    }
    expect(
      stray,
      "a <button> with no component: use <Button>/<IconButton>/<ChipButton>, or add it to OWN with its reason",
    ).toEqual([]);
    expect(own, "OWN's counts are what the code holds").toEqual(OWN);
  });

  it("the focus ring is drawn once: a surface only moves it inward", () => {
    const drawn: string[] = [];
    for (const p of files(
      RENDERER,
      (f) => f.endsWith(".css") && !/(tokens|components)\.css$/.test(f),
    )) {
      const css = readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of css.matchAll(/([^{}]*:focus[^{}]*)\{([^}]*)\}/g)) {
        const body = m[2] ?? "";
        const ring = /(?<![\w-])outline\s*:(?!\s*none)[^;]+/.exec(body);
        if (ring !== null)
          drawn.push(`${(m[1] ?? "").trim()} { ${ring[0].trim()} }`);
      }
    }
    // The avatar picker's radios are hidden: the ring goes on the label,
    // in the same royal 2 px.
    expect(drawn).toEqual([
      ".avatar-picker__option:has(input:focus-visible) { outline: 2px solid var(--focus) }",
    ]);
  });

  it("no element carries a native title: the app's tip says it", () => {
    const titled: string[] = [];
    for (const p of code) {
      const text = stripComments(readFileSync(p, "utf8"));
      // An iframe's title is its accessible name, not a tip.
      for (const m of text.matchAll(/<([a-z][a-z0-9]*)\b[^>]*?\stitle=/g))
        if (m[1] !== "iframe") titled.push(`${rel(p)}: <${m[1]}>`);
    }
    expect(titled).toEqual([]);
  });
});
