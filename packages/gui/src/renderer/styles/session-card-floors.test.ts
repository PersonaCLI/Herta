import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The session card's title row and action slot are floored at the trash's
 * size, so no swap in the slot (trash ↔ 确认删除 ↔ a badge) moves the card.
 * The trash is the small icon button. The floors were written for the old
 * 19px trash and the 22px pill, and the 0.2 look made the trash 24 × 24:
 * the card lost 2px as the pill came, and the title snapped 5px at the end
 * of its exit (seen 2026-12-10). These hold the floors to the button.
 */

const STYLES = ((): string => {
  for (const base of [".", "packages/gui"]) {
    const p = resolve(process.cwd(), base, "src/renderer/styles");
    if (existsSync(p)) return p;
  }
  throw new Error("src/renderer/styles not found from cwd");
})();

const sheet = (name: string): string =>
  readFileSync(resolve(STYLES, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** A rule's declaration, by its exact selector. */
function declared(css: string, selector: string, prop: string): string {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, `${selector} is in the sheet`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  const value = body
    .split(";")
    .map((d) => d.split(":"))
    .find(([name]) => name?.trim() === prop)?.[1]
    ?.trim();
  expect(value, `${selector} declares ${prop}`).toBeDefined();
  return value as string;
}

describe("the session card's floors are the trash's size (owner 2026-12-10)", () => {
  const components = sheet("components.css");
  const sidebar = sheet("surfaces/sidebar.css");

  it("the title row is as tall as the small icon button", () => {
    expect(declared(sidebar, ".session-item__title-row", "min-height")).toBe(
      declared(components, ".icon-btn--sm", "height"),
    );
  });

  it("the action slot is as wide as the small icon button", () => {
    expect(declared(sidebar, ".session-item__action-slot", "min-width")).toBe(
      declared(components, ".icon-btn--sm", "width"),
    );
  });
});
