import { type RefObject, useEffect } from "react";
import { DUR, EASE } from "../../styles/motion.js";

/**
 * The rail's cards glide when one of them arrives or leaves (owner
 * 2026-12-04: "do not suddenly appear or disappear"). A card slides in and
 * out on its own; this moves the cards around it, which otherwise jumped the
 * moment a card mounted or unmounted — a hidden device card's 350 px closing
 * in one frame.
 *
 * FLIP on the rail's children: each child's top is kept, refreshed whenever
 * one of them changes size; when a child is added or removed, the ones that
 * stayed are put back where they were and glide to where they are now. The
 * glide is a WAAPI animation of `translate`, not `transform`: a rail card
 * slides with `transform`, and the two compose instead of fighting.
 * Reduced motion: no glide.
 */
export function useRailGlide(
  railRef: RefObject<HTMLElement>,
  reduced: boolean,
): void {
  useEffect(() => {
    const rail = railRef.current;
    if (
      rail === null ||
      typeof MutationObserver === "undefined" ||
      typeof ResizeObserver === "undefined"
    )
      return;
    const tops = new Map<Element, number>();
    const measure = (): void => {
      tops.clear();
      for (const el of Array.from(rail.children)) {
        tops.set(el, el.getBoundingClientRect().top);
      }
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const el of Array.from(rail.children)) sizes.observe(el);
    const list = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof Element) sizes.observe(n);
        }
        for (const n of Array.from(r.removedNodes)) {
          if (n instanceof Element) sizes.unobserve(n);
        }
      }
      if (!reduced) {
        for (const el of Array.from(rail.children)) {
          const before = tops.get(el);
          if (before === undefined) continue; // the card that just arrived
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
    list.observe(rail, { childList: true });
    return () => {
      list.disconnect();
      sizes.disconnect();
    };
  }, [railRef, reduced]);
}
