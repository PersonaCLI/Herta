import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Contrast (ADR 0089, slice 7). Two guards.
 *
 * 1. Every pair of a text role and the surfaces it may stand on, by day and
 *    at night, resolved from `tokens.css` and held to WCAG AA: 4.5:1 for a
 *    word, 3:1 for the focus ring and for an icon. A word in text 1–4 stands
 *    on the shell, solid, raised and card surfaces; on a sunken well, the
 *    Trailblazer's bubble (and the backdrop or a selected row, which are
 *    not tokens) it takes text 3 or stronger.
 * 2. The faint greys (text 5 and 6, `--muted-faint`) never colour a word:
 *    a `color` naming one is an icon, a chevron, a separator or a disabled
 *    control, and is listed below by its selector. A word faded with
 *    `color-mix(… N%, transparent)` is refused outright.
 *
 * What the tokens cannot say was measured on the real renderer when the
 * slice was built (every screen, both themes, text over its actual pixels):
 * the backdrop, the selected row, a picture under Flow's caption.
 */

const STYLES = ((): string => {
  for (const base of [".", "packages/gui"]) {
    const p = resolve(process.cwd(), base, "src/renderer/styles");
    if (existsSync(p)) return p;
  }
  throw new Error("src/renderer/styles not found from cwd");
})();
const read = (name: string): string =>
  readFileSync(resolve(STYLES, name), "utf8");

type Rgb = readonly [number, number, number];
type Theme = "day" | "night";

function block(css: string, head: string): Map<string, string> {
  const start = css.indexOf(`${head} {`);
  if (start < 0) throw new Error(`no ${head} block`);
  const end = css.indexOf("\n}", start);
  const body = css
    .slice(start + head.length + 2, end)
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<string, string>();
  for (const decl of body.split(";")) {
    const m = decl.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/);
    // A value the formatter broke over lines reads as one: `color-mix(\n in
    // oklab, …\n)` is `color-mix(in oklab, …)`.
    if (m?.[1] && m[2])
      out.set(
        m[1],
        m[2].replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")"),
      );
  }
  return out;
}

const TOKENS = read("tokens.css");
const DAY = block(TOKENS, ":root");
const NIGHT = block(TOKENS, ':root[data-theme="dark"]');

const toLinear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number): number => {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, v * 255));
};

function toOklab([r8, g8, b8]: Rgb): Rgb {
  const r = toLinear(r8);
  const g = toLinear(g8);
  const b = toLinear(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** A role's colour in a theme: a hex, a `var()` chain, or a `color-mix` of
 *  two of them in srgb or oklab. Anything else (an alpha mix, a gradient)
 *  is not a ground a test can stand a word on, and throws. */
function colour(value: string, theme: Theme, depth = 0): Rgb {
  if (depth > 12) throw new Error(`cycle at ${value}`);
  const v = value.trim();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex?.[1]) {
    const h =
      hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return [0, 2, 4].map((i) =>
      parseInt(h.slice(i, i + 2), 16),
    ) as unknown as Rgb;
  }
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref?.[1]) return role(ref[1], theme, depth + 1);
  const mix = v.match(
    /^color-mix\(in (srgb|oklab), (var\(--[\w-]+\)|#[0-9a-f]+)(?: ([\d.]+)%)?, (var\(--[\w-]+\)|#[0-9a-f]+)(?: ([\d.]+)%)?\)$/i,
  );
  if (mix?.[2] && mix[4]) {
    if (mix[4] === "transparent") throw new Error(`alpha mix: ${v}`);
    const p1 = mix[3] !== undefined ? Number(mix[3]) / 100 : undefined;
    const p2 = mix[5] !== undefined ? Number(mix[5]) / 100 : undefined;
    const w = p1 ?? (p2 !== undefined ? 1 - p2 : 0.5);
    const a = colour(mix[2], theme, depth + 1);
    const b = colour(mix[4], theme, depth + 1);
    if (mix[1] === "srgb")
      return a.map((x, i) => x * w + (b[i] ?? 0) * (1 - w)) as unknown as Rgb;
    const A = toOklab(a);
    const B = toOklab(b);
    return fromOklab(
      A.map((x, i) => x * w + (B[i] ?? 0) * (1 - w)) as unknown as Rgb,
    );
  }
  throw new Error(`not a solid colour: ${v}`);
}

function role(name: string, theme: Theme, depth = 0): Rgb {
  const v = (theme === "night" ? NIGHT.get(name) : undefined) ?? DAY.get(name);
  if (v === undefined) throw new Error(`no role ${name}`);
  return colour(v, theme, depth);
}

const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
function ratio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const LIGHT = [
  "--surface-shell",
  "--surface-solid",
  "--surface-raised",
  "--surface-card",
];
const DARKER = ["--surface-sunken", "--surface-own"];

/** [what, on, at least] */
const PAIRS: [string[], string[], number][] = [
  [["--text-1", "--text-2", "--text-3", "--text-4"], LIGHT, 4.5],
  [["--text-1", "--text-2", "--text-3"], DARKER, 4.5],
  [["--on-action"], ["--action", "--action-hover"], 4.5],
  [["--on-tip"], ["--tip"], 4.5],
  [["--mark"], [...LIGHT, ...DARKER], 4.5],
  [
    ["--mark-2"],
    ["--surface-solid", "--surface-raised", "--surface-card"],
    4.5,
  ],
  [
    ["--success", "--warning", "--danger"],
    ["--surface-solid", "--surface-raised", "--surface-card"],
    4.5,
  ],
  [["--speaker-herta-ink"], ["--surface-raised", "--surface-card"], 4.5],
  [
    ["--terminal-ink", "--terminal-ink-2", "--terminal-ink-3"],
    ["--terminal"],
    4.5,
  ],
  [["--paper-ink"], ["--paper"], 4.5],
  [["--on-media"], ["--media-shade"], 4.5],
  [["--focus"], [...LIGHT, ...DARKER], 3],
  [["--text-5"], ["--surface-raised", "--surface-card"], 3],
];

describe("contrast of the token pairs (ADR 0089 slice 7)", () => {
  for (const theme of ["day", "night"] as const) {
    it(`every pair meets its bar ${theme === "day" ? "by day" : "at night"}`, () => {
      const short: string[] = [];
      for (const [fgs, bgs, min] of PAIRS)
        for (const fg of fgs)
          for (const bg of bgs) {
            const r = ratio(role(fg, theme), role(bg, theme));
            if (r < min) short.push(`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
          }
      expect(short).toEqual([]);
    });
  }

  it("resolves the roles it checks (a sanity row)", () => {
    expect(
      ratio(role("--text-1", "day"), role("--surface-raised", "day")),
    ).toBeGreaterThan(18);
    expect(
      ratio(role("--text-4", "day"), role("--surface-raised", "day")),
    ).toBeCloseTo(5.23, 1);
  });
});

/** The faint greys, by selector: icons, chevrons, a separator, and controls
 *  that are disabled (WCAG asks no contrast of those). */
const FAINT_ALLOWED = new Set([
  ".activity-line__chevron",
  ".activity-step__icon",
  ".activity-step__fold-chevron",
  ".settings-select__chevron",
  ".model-menu__chevron",
  ".trace-node__phase::after",
  ".card-menu-item:disabled",
  ".menu-item:disabled",
]);
const FAINT = /var\(--(?:text-5|text-6|muted-faint)\)/;
const FADED =
  /color-mix\(in (?:srgb|oklab), var\(--(?:text-\d|ink[\w-]*|muted[\w-]*|label[\w-]*)\) [\d.]+%, transparent\)/;

describe("the faint greys never colour a word (ADR 0089 slice 7)", () => {
  it("names a faint grey only on an icon, a separator or a disabled control, and fades no word", () => {
    const found: string[] = [];
    for (const file of ["reference-ux.css", "components.css"]) {
      const css = read(file).replace(/\/\*[\s\S]*?\*\//g, (c) =>
        c.replace(/[^\n]/g, " "),
      );
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = (rule[1] ?? "").replace(/\s+/g, " ").trim();
        for (const d of (rule[2] ?? "").matchAll(
          /(?<![-\w])(?:color|-webkit-text-fill-color)\s*:\s*([^;]+)/g,
        )) {
          const value = d[1] ?? "";
          if (FADED.test(value))
            found.push(`${file}: ${selector} fades a word: ${value.trim()}`);
          else if (FAINT.test(value) && !FAINT_ALLOWED.has(selector))
            found.push(`${file}: ${selector} is ${value.trim()}`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});
