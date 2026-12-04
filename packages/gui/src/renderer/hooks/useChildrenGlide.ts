import { type RefObject, useEffect } from "react";
import { DUR, EASE } from "../styles/motion.js";

/**
 * A column's children glide when one of them arrives or leaves, instead of
 * jumping the moment it mounts or unmounts. First the rail's cards (owner
 * 2026-12-04: "do not suddenly appear or disappear": a hidden device card's
 * 350 px closed in one frame), then Flow's list, where a landing issue
 * swapped the progress card for a day of posts in one frame (ADR 0089
 * slice 6, owner 2026-12-04).
 *
 * FLIP on the container's children: each child's top is kept, refreshed
 * whenever one of them changes size; when a child is added or removed, the
 * ones that stayed are put back where they were and glide to where they are
 * now. With `enter`, a child that arrives fades in and rises a little; the
 * rail leaves it out, as its cards slide in on their own. The glide is a
 * WAAPI animation of `translate`, not `transform`: a rail card slides with
 * `transform`, and the two compose instead of fighting. Reduced motion: no
 * glide, no entrance. `active` re-runs the hook when the container mounts
 * after the component that owns it (Flow's panel mounts on its first open).
 */
export function useChildrenGlide(
  containerRef: RefObject<HTMLElement>,
  reduced: boolean,
  opts: { readonly enter?: boolean; readonly active?: boolean } = {},
): void {
  const enter = opts.enter === true;
  const active = opts.active !== false;
  useEffect(() => {
    const box = containerRef.current;
    if (
      !active ||
      box === null ||
      typeof MutationObserver === "undefined" ||
      typeof ResizeObserver === "undefined"
    )
      return;
    const tops = new Map<Element, number>();
    const measure = (): void => {
      tops.clear();
      for (const el of Array.from(box.children)) {
        tops.set(el, el.getBoundingClientRect().top);
      }
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const el of Array.from(box.children)) sizes.observe(el);
    const list = new MutationObserver((records) => {
      const added = new Set<Element>();
      for (const r of records) {
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof Element) {
            sizes.observe(n);
            added.add(n);
          }
        }
        for (const n of Array.from(r.removedNodes)) {
          if (n instanceof Element) sizes.unobserve(n);
        }
      }
      if (!reduced) {
        for (const el of Array.from(box.children)) {
          const before = tops.get(el);
          if (before === undefined) {
            // A child that just arrived.
            if (enter && added.has(el)) {
              el.animate(
                [
                  { opacity: 0, translate: "0 12px" },
                  { opacity: 1, translate: "0 0" },
                ],
                { duration: DUR.slow, easing: EASE.out },
              );
            }
            continue;
          }
          const delta = before - el.getBoundingClientRect().top;
          if (Math.abs(delta) < 1) continue;
          el.animate([{ translate: `0 ${delta}px` }, { translate: "0 0" }], {
            duration: DUR.slow,
            easing: EASE.standard,
          });
        }
      }
      measure();
    });
    list.observe(box, { childList: true });
    return () => {
      list.disconnect();
      sizes.disconnect();
    };
  }, [containerRef, reduced, enter, active]);
}
