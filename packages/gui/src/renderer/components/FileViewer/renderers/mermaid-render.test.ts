import { afterEach, describe, expect, it, vi } from "vitest";
import { layOutBench, renderMermaid } from "./mermaid-render.js";

const drawn = vi.hoisted(() => ({
  inside: null as Element | null,
  fails: false,
}));

vi.mock("mermaid", () => ({
  default: {
    initialize: () => {},
    render: async (id: string, code: string, inside: Element) => {
      drawn.inside = inside;
      inside.innerHTML = `<div id="d${id}"></div>`;
      if (drawn.fails) throw new Error("Parse error");
      return { svg: `<svg id="${id}"><text>${code}</text></svg>` };
    },
  },
}));

const bench = (): Element | null =>
  document.querySelector(".file-viewer__diagram-bench");

afterEach(() => {
  drawn.fails = false;
  document.body.replaceChildren();
});

describe("where a diagram is laid out (review 2026-12-24)", () => {
  it("a rule beyond its own elements is gone before anything is painted", async () => {
    const { el, remove } = layOutBench();
    expect(bench()).toBe(el);
    expect(el.hasAttribute("inert")).toBe(true);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const style = document.createElement("style");
    style.textContent =
      "#d rect{fill:red} @keyframes devPulse{to{opacity:0}} @media all{@keyframes devPulse{to{opacity:0}}} #d p{margin:0}";
    svg.append(style);
    el.append(svg);
    // The observer's turn comes with the task's end, as a frame's never does.
    await Promise.resolve();
    expect(
      Array.from(style.sheet?.cssRules ?? [], (r) => r.cssText.slice(0, 7)),
    ).toEqual(["#d rect", "#d p {m"]);
    // What the string is made from is untouched: the figure's root holds it.
    expect(style.textContent).toContain("@keyframes devPulse");
    remove();
    expect(bench()).toBeNull();
  });

  it("the bench is taken away again, also after a diagram that fails", async () => {
    const svg = await renderMermaid("one");
    expect(svg.textContent).toBe("one");
    expect(svg.isConnected).toBe(false);
    expect(drawn.inside?.className).toBe("file-viewer__diagram-bench");
    expect(bench()).toBeNull();
    drawn.fails = true;
    await expect(renderMermaid("two")).rejects.toThrow("Parse error");
    expect(bench()).toBeNull();
    expect(document.body.childElementCount).toBe(0);
  });
});
