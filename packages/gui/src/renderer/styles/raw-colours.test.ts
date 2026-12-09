import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Raw colours outside the token file (ADR 0089, slice 2). A rule names a
 * role from `tokens.css` — `var(--danger)`, `var(--wash-2)`,
 * `color-mix(in srgb, var(--shade) 8%, transparent)` — never a hex, rgb()
 * or hsl() of its own; a colour that has no role yet gets one there first.
 *
 * A ratchet: a count ABOVE its ceiling fails (a raw colour came back — give
 * it a role, or raise the ceiling in the same commit and say why); a count
 * BELOW its ceiling fails too, asking to lower it, so the win is locked in.
 *
 * What is left, on purpose:
 * - the stylesheet: the flat device card's lamp, its glows and spill
 *   (`.agent-ring`, `.agent-spill`, `devError` / `devSuccess`), a drawing of
 *   the lamp like the 3D scene that draws it where a GPU can, kept as drawn
 *   with the device's picture (ADR 0089 amendment 2026-12-09); and Flow's
 *   placeholder pictures, tinted per post by `hsl(var(--hue))`;
 * - the code: the same lamp's ring (`DeviceRing.tsx`), colours a canvas or
 *   WebGL pass needs as numbers (the opening, the composer's tide, the
 *   reconnect morph's fallback), SVG masks and a paint hack.
 *
 * Not counted: `tokens.css` itself; alpha masks (`mask-image`, whose colour
 * is only its alpha); a document's own colours (`FileViewer/renderers`) and
 * the device's 3D scene (`device-scene`), which are content, not interface.
 */
const CSS_CEILING = 50;
const CODE_CEILING = 31;

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const FN = /\b(?:rgba?|hsla?)\(/g;
const QUOTED_HEX =
  /["'`]#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})["'`]/g;
const QUOTED_FN = /["'`](?:rgba?|hsla?)\(/g;
const TEMPLATE_FN = /`[^`]*\b(?:rgba?|hsla?)\(/g;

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
const count = (text: string, re: RegExp): number =>
  [...text.matchAll(re)].length;

function cssCount(path: string): number {
  const text = readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(?:-webkit-)?mask-image\s*:[^;]*;/g, "");
  return count(text, HEX) + count(text, FN);
}

function codeCount(path: string): number {
  const text = readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  return (
    count(text, QUOTED_HEX) + count(text, QUOTED_FN) + count(text, TEMPLATE_FN)
  );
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
      ? `${what}: ${got.total} raw colours, above the ceiling ${ceiling}. Name a role from tokens.css instead.`
      : `${what}: ${got.total} raw colours, below the ceiling ${ceiling}. Lower the ceiling to ${got.total}.`;
  expect(got.total, `${hint}\n${got.byFile}`).toBe(ceiling);
}

describe("raw colours outside tokens.css", () => {
  it("the stylesheets", () => {
    const css = files(
      RENDERER,
      (p) => p.endsWith(".css") && !p.endsWith("tokens.css"),
    );
    ratchet("CSS", tally(css, cssCount), CSS_CEILING);
  });

  it("the renderer's code", () => {
    const code = files(RENDERER, (p) => {
      const r = rel(p);
      return (
        /\.(ts|tsx)$/.test(r) &&
        !/\.test\.(ts|tsx)$/.test(r) &&
        !r.startsWith("components/FileViewer/renderers/") &&
        !r.includes("/device-scene/")
      );
    });
    ratchet("Code", tally(code, codeCount), CODE_CEILING);
  });

  /**
   * A `var(--name)` with no fallback whose name nothing declares makes its
   * whole declaration invalid, silently: the help button's hover border and
   * the voice download's track named `--ink-a40` and `--panel-line`, which
   * never existed, and drew nothing (found in slice 2).
   */
  it("every var() the stylesheets name without a fallback is declared", () => {
    const css = files(RENDERER, (p) => p.endsWith(".css"))
      .map((p) => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))
      .join("\n");
    // Names the code sets on an element's style, e.g. `"--bz-led"`.
    const code = files(
      RENDERER,
      (p) => /\.(ts|tsx)$/.test(p) && !/\.test\.(ts|tsx)$/.test(p),
    )
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    const declared = new Set([
      ...[...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]),
      ...[...code.matchAll(/["'`](--[\w-]+)["'`]/g)].map((m) => m[1]),
    ]);
    const undeclared = [
      ...new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1])),
    ].filter((name) => !declared.has(name));
    expect(undeclared).toEqual([]);
  });
});
