import { sanitizedDrawing } from "./dom-html.js";

/**
 * mermaid behind one lazy door (ADR 0054 §4/§5): initialized once per
 * theme at `securityLevel: "strict"` (its own sanitizer, no click
 * bindings), rendering to an SVG string that passes the viewer's sanitizer
 * too. The chunk is ~2 MB and loads on the first ```mermaid fence only.
 */
type Mermaid = typeof import("mermaid").default;

let mermaidPromise: Promise<Mermaid> | null = null;
let initializedTheme: "light" | "dark" | null = null;
let seq = 0;

function currentTheme(): "light" | "dark" {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

async function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then((m) => m.default);
  const mermaid = await mermaidPromise;
  const theme = currentTheme();
  if (initializedTheme !== theme) {
    initializedTheme = theme;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: theme === "dark" ? "dark" : "neutral",
      fontFamily:
        'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    });
  }
  return mermaid;
}

/**
 * Where mermaid lays a diagram out before the string is made. It has to be
 * the app's own document: mermaid finds its elements there by selector. So
 * for as long as that takes (0.15 s for the first diagram) the file's text
 * stands in the page. The bench lies past the window's edge and lets nothing
 * out (`contain`); what its style sheets say beyond their own elements is
 * taken out of them as they arrive, before a frame is painted with it. That
 * is `@keyframes`: a file gave an animation of the app's its own steps, and
 * the app's elements moved by them (review 2026-12-24).
 */
export function layOutBench(): { el: HTMLElement; remove: () => void } {
  const el = document.createElement("div");
  el.className = "file-viewer__diagram-bench";
  el.setAttribute("inert", "");
  const arrivals = new MutationObserver(() => {
    for (const { sheet } of el.querySelectorAll("style"))
      for (let i = (sheet?.cssRules.length ?? 0) - 1; i >= 0; i -= 1)
        if (!(sheet?.cssRules[i] instanceof CSSStyleRule)) sheet?.deleteRule(i);
  });
  arrivals.observe(el, { childList: true, subtree: true });
  document.body.append(el);
  return {
    el,
    remove: () => {
      arrivals.disconnect();
      el.remove();
    },
  };
}

/** Render one diagram. Resolves to the SVG element, detached, or rejects on
 *  a syntax error — the caller then shows the source instead. Its style sheet
 *  comes with it: the caller draws it in a root of its own. */
export async function renderMermaid(code: string): Promise<SVGElement> {
  const mermaid = await loadMermaid();
  seq += 1;
  const bench = layOutBench();
  try {
    const { svg } = await mermaid.render(
      `herta-viewer-diagram-${seq}`,
      code,
      bench.el,
    );
    const el = sanitizedDrawing(svg);
    if (el === null) throw new Error("mermaid produced no svg");
    return el;
  } finally {
    bench.remove();
  }
}
