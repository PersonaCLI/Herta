import { useSyncExternalStore } from "react";

/**
 * Which of the rail's cards the Trailblazer hid (owner 2026-12-04): the
 * device card and the repository card, each from its own ⋯ menu. A hidden
 * card is not rendered at all — the device's scene stops drawing, the
 * repository card stops asking for a probe on every window focus — and its
 * icon stands in the top bar's right until a click brings the card back.
 * The trace card is never hidden: it is the run in flight.
 *
 * Kept in this machine's localStorage, as the viewer's width is: a choice
 * about this screen, not about a session. Storage that throws or is empty
 * (a private profile, a test) leaves every card shown.
 */
export type RailCard = "device" | "repo";

type Hidden = Readonly<Record<RailCard, boolean>>;

const STORE_KEY = "herta.railCards.hidden";
const SHOWN: Hidden = { device: false, repo: false };

function read(): Hidden {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw === null) return SHOWN;
    const v = JSON.parse(raw) as Partial<Record<RailCard, unknown>>;
    return { device: v.device === true, repo: v.repo === true };
  } catch {
    return SHOWN;
  }
}

let hidden: Hidden = read();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hide a card (from its ⋯ menu) or bring it back (its top-bar icon). */
export function setRailCardHidden(card: RailCard, on: boolean): void {
  if (hidden[card] === on) return;
  hidden = { ...hidden, [card]: on };
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(hidden));
  } catch {
    // Not kept past this window; the choice still holds while it is open.
  }
  for (const l of listeners) l();
}

export function isRailCardHidden(card: RailCard): boolean {
  return hidden[card];
}

/** React binding: whether `card` is hidden. */
export function useRailCardHidden(card: RailCard): boolean {
  return useSyncExternalStore(subscribe, () => hidden[card]);
}

/** Test hook: read the storage again, as a fresh window would. */
export function reloadRailCardsForTest(): void {
  hidden = read();
  for (const l of listeners) l();
}
