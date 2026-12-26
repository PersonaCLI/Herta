// The topic rail's jump: land on a topic's anchoring user block, bringing it
// into the window first when it is outside (useReachBlock). Extracted from
// Conversation.tsx on 2026-09-03 (owner's request: the file hosted five state
// machines).

import { useCallback } from "react";
import type { ConversationScroll } from "./useConversationScroll.js";
import type { ReachBlock } from "./useReachBlock.js";

export function useTopicJump(opts: {
  readonly scroll: ConversationScroll;
  readonly reach: ReachBlock;
  readonly reduced: boolean;
}): (anchorIndex: number) => void {
  const { scroll, reach, reduced } = opts;
  const { releasePin } = scroll;
  return useCallback(
    (anchorIndex: number): void => {
      // Up front, so the append-follow cannot yank the view to the bottom
      // mid-jump; the chip is the way back.
      releasePin();
      reach(anchorIndex, (row, swapped) =>
        row.scrollIntoView({
          block: "start",
          behavior: reduced || swapped ? "auto" : "smooth",
        }),
      );
    },
    [reach, reduced, releasePin],
  );
}
