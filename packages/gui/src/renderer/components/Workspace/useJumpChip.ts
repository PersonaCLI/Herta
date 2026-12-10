// The 回到底部 (jump-to-latest) chip's lifecycle: when appended blocks light
// it, and its enter/exit presence. Extracted from Conversation.tsx on
// 2026-09-03 (owner's request: the file hosted five state machines). The
// chip's STATE (`pinnedState`, `newBelow`) and its click (`jumpToLatest`)
// live in the scroll engine; this hook is the record-growth trigger and the
// presence controller, kept here so they sit at the same point of the effect
// order they always had. The reveal's per-frame growth lights the chip
// through useSupervisorHold's `onRevealGrow` (same engine intent).

import type { TerminalRecord } from "@herta/app-server";
import { useEffect, useRef } from "react";
import { usePresence } from "../../hooks/usePresence.js";
import { afterMotion, DUR } from "../../styles/motion.js";
import type { ConversationScroll } from "./useConversationScroll.js";

export function useJumpChip(opts: {
  readonly scroll: ConversationScroll;
  readonly record: TerminalRecord;
  readonly recordStart: number;
  readonly sessionId: string | null;
  /** The chat shows a window of history (a far jump): the chip is the way
   *  back to the latest, so it stays up wherever the reader scrolls. */
  readonly away: boolean;
}): { mounted: boolean; open: boolean } {
  const { scroll, record, recordStart, sessionId, away } = opts;

  // Appended blocks light the chip the same way (record identity changes per
  // block, not per delta). Windowing (2026-07-12): compare ABSOLUTE end
  // indices so a "load earlier" PREPEND — which also changes record identity
  // while the reader is scrolled up — never lights the chip; only genuine
  // growth at the bottom does. A session switch re-baselines silently.
  const lastEndRef = useRef<{ sid: string | null; end: number }>({
    sid: null,
    end: 0,
  });
  // The engine's intents are stable callbacks (useCallback with fixed deps),
  // so listing the one this effect calls satisfies the exhaustive-deps rule
  // without ever re-running it.
  const { noteNewBelow } = scroll;
  useEffect(() => {
    const end = recordStart + record.length;
    const prev = lastEndRef.current;
    lastEndRef.current = { sid: sessionId, end };
    if (prev.sid !== sessionId) return; // new session — baseline only
    if (end > prev.end) noteNewBelow();
  }, [record, recordStart, sessionId, noteNewBelow]);

  // Presence-managed chip: the entrance transition arms one frame after
  // mount, and hiding (click, manual scroll-back, re-pin) plays the reverse
  // slide-fade before the unmount (user 2026-07-11 — it used to vanish with
  // no motion). Unmounts once the CSS's exit has finished: it enters at
  // base and leaves at fast (ADR 0089 amendment 2026-12-10).
  return usePresence(
    away || (!scroll.pinnedState && scroll.newBelow),
    afterMotion(DUR.fast),
  );
}
