import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Type and shape (ADR 0089, slice 4). `tokens.css` declares the two font
 * stacks, the seven sizes, the four leadings, and the radius and space
 * scales. A rule names a size, a leading and a family by token; a weight,
 * a radius and a spacing value are written as numbers that must be on
 * their scale (400 / 500 / 600; the `--radius-*` steps, 50% for a circle;
 * the `--space-*` steps, 0, and 1 px — the hairline: a chip's vertical
 * padding inside a line of text, a caret's nudge).
 *
 * What is off the scales is held as ratchets, as the raw colours and the
 * raw motion are: above the ceiling fails (use the scale, or raise the
 * ceiling in the same commit and say why); below it fails until the
 * ceiling is lowered.
 *
 * What is left, on purpose:
 * - sizes: an icon's glyph set by font-size (the top bar's and the
 *   lightbox's buttons, the card menu's ⋯, two legacy glyphs), a slide's
 *   own type, a Flow picture's halftone glyphs, its 18 px site mark and
 *   its serif row numerals;
 * - line heights in pixels: a row whose line box is its height — the
 *   activity and run rows' 18 px labels and links, the trace card's
 *   action, the repository card's gone tag, a slide thumbnail's number,
 *   the held message, the grid's rows that `GridView.ROW_H` virtualizes,
 *   and the connect button and its morph clone, which must land on the
 *   same pixel;
 * - families: a slide's own (Calibri first, as PowerPoint draws it) and
 *   Flow's serif (the masthead, the row numerals);
 * - weights: Flow's masthead, its site mark and a halftone glyph (700);
 * - radii: a document page's 4 px corner (PDF, Word, slides) and the stop
 *   key's square glyph;
 * - spacing: the top bar's room for the window controls (Windows, 140)
 *   and the traffic lights (macOS, 88), the trace card's steer avatar
 *   centred on a hairline (4.5 / 5.5 px), the rail dots' first-line offset
 *   and Flow's note's (5 px), the composer's bottom padding that
 *   reproduces its centring at each fixed height, a Word page's own
 *   margins, and offsets written inside calc().
 */
const CEILING = {
  size: 12,
  leading: 14,
  family: 3,
  weight: 3,
  radius: 5,
  space: 11,
} as const;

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
const stripCss = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "");

/** `--prefix-name: value;` from tokens.css. */
function declared(prefix: string): Record<string, string> {
  const css = stripCss(
    readFileSync(join(RENDERER, "styles/tokens.css"), "utf8"),
  );
  const out: Record<string, string> = {};
  for (const m of css.matchAll(
    new RegExp(`--${prefix}-([\\w-]+)\\s*:\\s*([^;]+);`, "g"),
  )) {
    const [, name, value] = m;
    if (name !== undefined && value !== undefined)
      out[name] = value.replace(/\s+/g, " ").trim();
  }
  return out;
}

const px = (values: Record<string, string>): Set<number> =>
  new Set(Object.values(values).map((v) => parseFloat(v)));
const RADII = px(declared("radius"));
const SPACE = px(declared("space"));

/** A value with everything inside parentheses taken out: what is left is
 *  the value's own words (`22px 0 34px var(--x, 8px)` → `22px 0 34px`). */
function topLevel(value: string): string {
  let depth = 0;
  let out = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    if (depth === 0) out += ch;
    if (ch === ")") depth--;
  }
  return out;
}

const DECL =
  /(?<![\w-])(font-size|font-family|font-weight|font|line-height|border(?:-[a-z]+)*-radius|padding(?:-[a-z]+)*|margin(?:-[a-z]+)*|gap|row-gap|column-gap)\s*:\s*([^;{}]+)/g;

type Kind = keyof typeof CEILING;

/** Each off-scale value in one stylesheet, by kind. */
function offScale(path: string): Record<Kind, string[]> {
  const found: Record<Kind, string[]> = {
    size: [],
    leading: [],
    family: [],
    weight: [],
    radius: [],
    space: [],
  };
  const text = stripCss(readFileSync(path, "utf8"));
  for (const m of text.matchAll(DECL)) {
    const prop = m[1] ?? "";
    const value = (m[2] ?? "").replace(/\s+/g, " ").trim();
    const words = topLevel(value).trim();
    const note = (kind: Kind) => found[kind].push(`${prop}: ${value}`);
    if (prop === "font-size") {
      if (/^-?\d*\.?\d+(px|rem)$/.test(words)) note("size");
    } else if (prop === "font") {
      if (value === "inherit") continue;
      if (/(?:^|\s)\d*\.?\d+px/.test(words)) note("size");
      if (!value.includes("var(--font-")) note("family");
      const w = /^(\d{3})\s/.exec(words)?.[1];
      if (w !== undefined && !["400", "500", "600"].includes(w)) note("weight");
    } else if (prop === "font-family") {
      if (!["var(--font-ui)", "var(--font-mono)", "inherit"].includes(value))
        note("family");
    } else if (prop === "font-weight") {
      if (!["400", "500", "600", "normal", "inherit"].includes(value))
        note("weight");
    } else if (prop === "line-height") {
      if (value.startsWith("var(")) continue;
      if (!["0", "1", "normal", "inherit"].includes(words)) note("leading");
    } else if (prop.endsWith("radius")) {
      for (const w of words.split(/[\s/]+/).filter(Boolean)) {
        if (w === "0" || w === "50%" || w === "inherit") continue;
        if (!(w.endsWith("px") && RADII.has(parseFloat(w)))) note("radius");
      }
    } else {
      for (const w of words.split(/\s+/).filter((x) => x.endsWith("px"))) {
        const n = Math.abs(parseFloat(w));
        if (n !== 0 && n !== 1 && !SPACE.has(n)) note("space");
      }
    }
  }
  return found;
}

const sheets = files(
  RENDERER,
  (p) => p.endsWith(".css") && !p.endsWith("tokens.css"),
);

function ratchet(kind: Kind): void {
  const rows: string[] = [];
  let total = 0;
  for (const p of sheets) {
    const got = offScale(p)[kind];
    total += got.length;
    for (const g of got) rows.push(`${rel(p)}\t${g}`);
  }
  const ceiling = CEILING[kind];
  const hint =
    total > ceiling
      ? `${kind}: ${total} values off the scale, above the ceiling ${ceiling}. Use a token or a step from tokens.css.`
      : `${kind}: ${total} values off the scale, below the ceiling ${ceiling}. Lower the ceiling to ${total}.`;
  expect(total, `${hint}\n${rows.join("\n")}`).toBe(ceiling);
}

describe("type and shape tokens", () => {
  it("seven sizes, largest to smallest, each its own", () => {
    expect(declared("type")).toEqual({
      display: "26px",
      title: "20px",
      heading: "17px",
      reading: "15px",
      ui: "13px",
      caption: "12px",
      micro: "11px",
    });
  });

  it("four leadings, reading at 1.65 for Chinese", () => {
    expect(declared("leading")).toEqual({
      tight: "1.35",
      ui: "1.5",
      reading: "1.65",
      code: "1.55",
    });
  });

  it("two font stacks: the system's interface fonts, and monospace", () => {
    const fonts = declared("font");
    expect(Object.keys(fonts).sort()).toEqual(["mono", "ui"]);
    expect(fonts.ui).toMatch(/^"Segoe UI Variable Text", "Segoe UI",/);
    expect(fonts.ui).toContain('"Microsoft YaHei UI"');
    expect(fonts.ui).not.toContain("Inter");
    expect(fonts.mono).toMatch(
      /^ui-monospace, "SF Mono", Menlo, "Cascadia Mono",/,
    );
  });

  it("the radius and space scales rise, each step its own", () => {
    for (const scale of [declared("radius"), declared("space")]) {
      const steps = Object.values(scale).map((v) => parseFloat(v));
      expect([...steps].sort((a, b) => a - b)).toEqual(steps);
      expect(new Set(steps).size).toBe(steps.length);
    }
    expect([...RADII]).toEqual([6, 10, 14, 20, 28, 999]);
    expect([...SPACE]).toEqual([
      2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32, 40, 48, 64,
    ]);
  });
});

describe("type and shape off the scales, in the stylesheets", () => {
  it("type sizes not named by a token", () => ratchet("size"));
  it("line heights not named by a token", () => ratchet("leading"));
  it("font stacks not named by a token", () => ratchet("family"));
  it("weights off 400 / 500 / 600", () => ratchet("weight"));
  it("radii off the scale", () => ratchet("radius"));
  it("padding, margin and gap off the scale", () => ratchet("space"));
});
