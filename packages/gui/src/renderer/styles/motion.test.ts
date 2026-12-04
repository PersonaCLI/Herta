import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DUR, EASE, LOOP } from "./motion";

/**
 * Motion (ADR 0089, slice 3). `tokens.css` declares the durations, easings
 * and loops; `motion.ts` holds the same numbers for code, so a timer that
 * waits on a transition reads the duration the rule runs for.
 *
 * The raw values left outside the token file are held as ratchets, as the
 * raw colours are (`raw-colours.test.ts`): above the ceiling fails (name a
 * token, or raise the ceiling in the same commit and say why); below it
 * fails until the ceiling is lowered.
 *
 * What is left, on purpose:
 * - the device card (`.agent-ring`, `.agent-spill`, the device's frost and
 *   scene, the device art in Settings): a state is told by its speed, and
 *   it waits on the device picture's decision with its colours;
 * - the morph's own steps, locked in their specs (connect and reconnect,
 *   2026-06-17; the message rise, 2026-05-30): the reconnect footer, the
 *   clones, the composer's 0.44 s curve, the rail's fade inside the
 *   disconnect; and the opening's curtain, which the player times;
 * - lengths the owner or a user tuned, each with its reason beside it: the
 *   galaxy row's late-weighted entrance, the approval diff's slow linear
 *   close, the piece mask's 280 ms fade, the session-switch entrance and
 *   its attach twin (350 ms, easeOutQuint), the rail cards' 640 ms slide
 *   (the device card's hide and return ride it, owner 2026-12-04);
 * - staggers and small offsets (`calc(var(--i) * 70ms)`, a 30 ms lag), the
 *   tooltip's hover intent, Flow's slow picture drift, and the
 *   reduced-motion fallbacks.
 * In code: the morphs' own curves (the reconnect's shrink and its keyframe
 * easings, the rise's easeOutCubic) and the session-switch entrance's.
 *
 * Counted in the stylesheets: every non-zero time (`200ms`, `.15s`) and
 * every easing that is not a token, a loop's `linear` / `ease-in-out` or a
 * `steps()` (`ease`, `ease-in`, `ease-out`, `cubic-bezier(...)`). In code:
 * a curve written as a string. Not counted: `tokens.css`, `motion.ts`, tests,
 * a document's own renderers and the device's 3D scene.
 */
const CSS_CEILING = 129;
const CODE_CEILING = 7;

const TIME = /(?<![\w.#-])(?:\d+\.?\d*|\.\d+)m?s\b/g;
const EASING = /(?<![\w-])(?:ease(?:-in|-out)?(?![\w-])|cubic-bezier\()/g;
const CODE_EASING =
  /["'`](?:ease(?:-in|-out|-in-out)?|linear)["'`]|cubic-bezier\(/g;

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
const stripCode = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

/** A time that is not zero: `0s`, `0ms` and `0.0s` say "no time". */
function times(text: string): number {
  return [...text.matchAll(TIME)].filter((m) => parseFloat(m[0]) !== 0).length;
}

function cssCount(path: string): number {
  const text = stripCss(readFileSync(path, "utf8"));
  return times(text) + [...text.matchAll(EASING)].length;
}

function codeCount(path: string): number {
  return [...stripCode(readFileSync(path, "utf8")).matchAll(CODE_EASING)]
    .length;
}

function tally(
  paths: string[],
  measure: (path: string) => number,
): { total: number; byFile: string } {
  const rows = paths
    .map((p) => [rel(p), measure(p)] as const)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  return {
    total: rows.reduce((sum, [, n]) => sum + n, 0),
    byFile: rows.map(([f, n]) => `${n}\t${f}`).join("\n"),
  };
}

function ratchet(
  what: string,
  got: { total: number; byFile: string },
  ceiling: number,
): void {
  const hint =
    got.total > ceiling
      ? `${what}: ${got.total} raw motion values, above the ceiling ${ceiling}. Name a token from tokens.css (or motion.ts) instead.`
      : `${what}: ${got.total} raw motion values, below the ceiling ${ceiling}. Lower the ceiling to ${got.total}.`;
  expect(got.total, `${hint}\n${got.byFile}`).toBe(ceiling);
}

/** `--prefix-name: value;` from the day block of tokens.css. */
function declared(prefix: string): Record<string, string> {
  const css = stripCss(
    readFileSync(join(RENDERER, "styles/tokens.css"), "utf8"),
  );
  const out: Record<string, string> = {};
  for (const m of css.matchAll(
    new RegExp(`--${prefix}-([\\w-]+)\\s*:\\s*([^;]+);`, "g"),
  )) {
    const [, name, value] = m;
    if (name !== undefined && value !== undefined) out[name] = value.trim();
  }
  return out;
}

const toMs = (value: string): number =>
  value.endsWith("ms") ? parseFloat(value) : parseFloat(value) * 1000;

describe("motion tokens", () => {
  it("motion.ts holds the durations tokens.css declares", () => {
    const css = Object.fromEntries(
      Object.entries(declared("dur")).map(([k, v]) => [k, toMs(v)]),
    );
    expect(css).toEqual({ ...DUR });
  });

  it("motion.ts holds the easings tokens.css declares", () => {
    expect(declared("ease")).toEqual({ ...EASE });
  });

  it("motion.ts holds the loops tokens.css declares", () => {
    const css = Object.fromEntries(
      Object.entries(declared("loop")).map(([k, v]) => [k, toMs(v)]),
    );
    expect(css).toEqual({ ...LOOP });
  });

  it("the five steps rise, each its own length", () => {
    const steps = [DUR.instant, DUR.fast, DUR.base, DUR.slow, DUR.slower];
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(new Set(steps).size).toBe(steps.length);
  });
});

describe("raw motion outside tokens.css", () => {
  it("the stylesheets", () => {
    const css = files(
      RENDERER,
      (p) => p.endsWith(".css") && !p.endsWith("tokens.css"),
    );
    ratchet("CSS", tally(css, cssCount), CSS_CEILING);
  });

  it("the renderer's code: curves written as strings", () => {
    const code = files(RENDERER, (p) => {
      const r = rel(p);
      return (
        /\.(ts|tsx)$/.test(r) &&
        !/\.test\.(ts|tsx)$/.test(r) &&
        r !== "styles/motion.ts" &&
        !r.startsWith("components/FileViewer/renderers/") &&
        !r.includes("/device-scene/")
      );
    });
    ratchet("Code", tally(code, codeCount), CODE_CEILING);
  });
});
