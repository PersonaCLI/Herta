// Bringing a block of the record on screen: a topic's anchor (the rail), a
// match of the find (ADR 0096). Out of useTopicJump on 2026-12-26, when the
// find came to need the same road.

import { useCallback, useRef } from "react";
import { type SessionStore, shownWindow } from "../../store/session-store.js";
import type { ConversationScroll } from "./useConversationScroll.js";

/** The rows of a message: the Trailblazer's one, or each bubble of Herta's
 *  stack. Two names, because the user rows are read in order by theirs (the
 *  topic rail, the window's trim). */
export const messageRows = (index: number): string =>
  `[data-abs-index="${index}"], [data-speech-index="${index}"]`;

/**
 * Hand `land` the first row of the message at `index`, once it is on screen.
 * `swapped`: the chat now shows another window than it did, so there is
 * nothing to glide across.
 */
export type ReachBlock = (
  index: number,
  land: (row: HTMLElement, swapped: boolean) => void,
) => void;

/**
 * The block may lie outside the window the chat holds. The store asks main
 * for it in one call (`jumpTo`), and main answers the blocks between when
 * that is within a window's weight, or a window around it when it is not
 * (owner 2026-11-12). Paged, a chat-heavy session took dozens of round trips
 * (review 2026-11-05); in one slice however far, the first topic of a
 * 6 400-turn session was a 38 MB message (review 2026-11-10, second pass).
 * Nothing happens when the block does not arrive.
 *
 * One target at a time, whoever asked: a later one replaces it.
 */
export function useReachBlock(opts: {
  readonly scroll: ConversationScroll;
  readonly sessionStore: SessionStore;
}): ReachBlock {
  const { scroll, sessionStore } = opts;
  // The engine's intents and its scroll anchor are stable (useCallback with
  // fixed deps / a ref), so `reach` is.
  const { releasePin, scrollRef, scheduleJumpPoll, cancelJumpPoll } = scroll;
  const latest = useRef(0);
  return useCallback(
    (index, land) => {
      latest.current += 1;
      const mine = latest.current;
      cancelJumpPoll();
      // Session-bound (audit 2026-07-24, M4). What follows are async
      // continuations that re-read LIVE state, so after a session switch
      // mid-jump they acted on the NEW session: B's history was paged and B
      // was scrolled to an arbitrary older message, fighting the entrance
      // that had just pinned it.
      const sessionId = sessionStore.getSnapshot().sessionId;
      const stale = (): boolean =>
        mine !== latest.current ||
        sessionStore.getSnapshot().sessionId !== sessionId;
      void (async () => {
        const shown = shownWindow(sessionStore.getSnapshot());
        let swapped = false;
        if (index < shown.start || index >= shown.start + shown.record.length) {
          // Before the rows move: the follow must not carry the reader to
          // the end of what arrives.
          releasePin();
          const how = await sessionStore.jumpTo(index);
          if (how === null || stale()) return;
          swapped = how === "replaced";
        }
        // Once the row exists: at once when it is already in the DOM (the
        // common case), else poll briefly for React's commit. A TIMER,
        // deliberately not rAF: rAF never fires in a hidden window (found
        // live in the website demo pane, where a rAF-gated jump parked
        // forever), while timers run everywhere. The engine keeps the
        // handle, so the session entrance can cancel a pending tick.
        const look = (attempt: number): void => {
          if (stale()) return;
          const row = scrollRef.current?.querySelector<HTMLElement>(
            messageRows(index),
          );
          if (row !== null && row !== undefined) land(row, swapped);
          else if (attempt < 10) scheduleJumpPoll(() => look(attempt + 1), 50);
        };
        look(0);
      })();
    },
    [sessionStore, releasePin, scrollRef, scheduleJumpPoll, cancelJumpPoll],
  );
}
