// Find in the open session (ADR 0096): what is searched, which match the
// reader is at, and how the chat gets there. The view is ChatFind.tsx.
//
// Main searches: it holds the whole record, the chat a window of it. The
// answer is every matching message's index, so the arrows reach a match months
// back, which the chat then brings in as a topic's jump does.

import type { TerminalRecord } from "@herta/app-server";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type FindAnswer,
  findPattern,
  keptMatch,
} from "../../../shared/chat-find.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { usePresence } from "../../hooks/usePresence.js";
import { useSessionSelector } from "../../hooks/useSessionSelector.js";
import { OVERLAY_Z, overlayOpenAbove } from "../../lib/overlay-stack.js";
import { useShortcut } from "../../lib/shortcut-registry.js";
import { afterMotion, DUR } from "../../styles/motion.js";
import { clearMarks, markMatches, showMatch } from "./chat-find-marks.js";
import type { ConversationScroll } from "./useConversationScroll.js";
import type { ReachBlock } from "./useReachBlock.js";

/** Typing settles for this long before the record is searched. */
export const FIND_TYPING_MS = 120;
/** What is said while the find is open is searched too, after this long. */
export const FIND_GROWTH_MS = 300;

/** An answered search, and where in it the reader is. */
export interface Found {
  readonly query: string;
  readonly pattern: RegExp;
  readonly answer: FindAnswer;
  readonly matches: ReadonlySet<number>;
  /** The match the reader is at: its message's index in the record. */
  readonly current: number | null;
}

export interface ChatFindOpts {
  readonly sessionId: string;
  readonly lang: "zh" | "en";
  /** The window on screen: its rows carry the marks. */
  readonly record: TerminalRecord;
  readonly recordStart: number;
  /** The trailing window, which grows at the live end. */
  readonly live: TerminalRecord;
  readonly scrollRef: ConversationScroll["scrollRef"];
  readonly releasePin: ConversationScroll["releasePin"];
  readonly reach: ReachBlock;
  readonly reduced: boolean;
  readonly composerRef: RefObject<HTMLElement>;
}

/** Whether one query is the other typed on, or taken back a little. */
function sameSearch(before: string, words: string): boolean {
  const a = before.trim().toLowerCase();
  const b = words.trim().toLowerCase();
  return a !== "" && b !== "" && (b.includes(a) || a.includes(b));
}

export function useChatFind(opts: ChatFindOpts) {
  const { sessionId, lang, record, recordStart, live, reach, reduced } = opts;
  const { composerRef, scrollRef, releasePin } = opts;
  const { bridge, sessionStore } = useHertaBridge();
  const find = bridge.findInSession;
  const asked = useSessionSelector((s) => s.pendingFind);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState(false);
  /** The focus is inside the card: the list of matches is out. */
  const [focused, setFocused] = useState(false);
  const [landing, setLanding] = useState<{
    readonly index: number;
    readonly pattern: RegExp;
    readonly glide: boolean;
  } | null>(null);
  const presence = usePresence(open, afterMotion(DUR.fast));
  const cardRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);

  // ── the search ──────────────────────────────────────────────────────────
  /** Counts searches: an answer to an older one is dropped. */
  const seq = useRef(0);
  const asking = useRef(false);
  const typing = useRef<number | null>(null);
  /** The words last answered and the match the reader is at. Kept through a
   *  close, so Ctrl+F and Enter go on from there. */
  const place = useRef<{ query: string; current: number | null }>({
    query: "",
    current: null,
  });
  /** The last thing said, and the one the last search has seen. */
  const lastSaid = useMemo(
    () =>
      live.findLast(
        (b) =>
          b.kind === "user" || (b.kind === "herta" && b.surface === "speech"),
      ),
    [live],
  );
  const lastSaidRef = useRef(lastSaid);
  lastSaidRef.current = lastSaid;
  const searched = useRef<typeof lastSaid>(undefined);

  const stopTyping = useCallback((): void => {
    if (typing.current !== null) window.clearTimeout(typing.current);
    typing.current = null;
  }, []);
  useEffect(() => stopTyping, [stopTyping]);

  /**
   * Search the record for `words`. `newest`: the reader is taken to the
   * newest match. `typed`: too, but a match they are at stays theirs while
   * the words only grow or shrink and it still holds them. `hold`: nobody is
   * moved.
   */
  const search = useCallback(
    (words: string, mode: "newest" | "typed" | "hold"): void => {
      stopTyping();
      seq.current += 1;
      const mine = seq.current;
      searched.current = lastSaidRef.current;
      setFailed(false);
      const pattern = findPattern(words, lang);
      if (pattern === null || find === undefined) {
        asking.current = false;
        place.current = { query: "", current: null };
        setFound(null);
        return;
      }
      asking.current = true;
      find(sessionId, words).then(
        (answer) => {
          if (mine !== seq.current) return;
          asking.current = false;
          const matches = new Set(answer.indices);
          const at = place.current;
          const stays =
            mode === "typed" &&
            at.current !== null &&
            matches.has(at.current) &&
            sameSearch(at.query, words);
          const current =
            stays || mode === "hold"
              ? keptMatch(answer.indices, at.current)
              : (answer.indices[0] ?? null);
          place.current = { query: words, current };
          setFound({ query: words, pattern, answer, matches, current });
          if (mode !== "hold" && current !== null)
            setLanding({ index: current, pattern, glide: false });
        },
        () => {
          if (mine !== seq.current) return;
          asking.current = false;
          setFound(null);
          setFailed(true);
        },
      );
    },
    [find, sessionId, lang, stopTyping],
  );

  /** The field is in the middle of a composition (Pinyin). */
  const composing = useRef(false);
  // What is said meanwhile — and what a rewind takes back.
  useEffect(() => {
    if (!open || searched.current === lastSaid) return;
    const timer = window.setTimeout(() => {
      if (typing.current === null && !asking.current && !composing.current)
        search(query, "hold");
    }, FIND_GROWTH_MS);
    return () => window.clearTimeout(timer);
  }, [open, lastSaid, query, search]);

  // ── the field ───────────────────────────────────────────────────────────
  const settle = (words: string): void => {
    stopTyping();
    // Nothing to search for: the marks go at once.
    if (findPattern(words, lang) === null) search(words, "typed");
    else
      typing.current = window.setTimeout(
        () => search(words, "typed"),
        FIND_TYPING_MS,
      );
  };
  const type = (words: string): void => {
    setQuery(words);
    // Mid-composition the field holds letters nobody means.
    if (!composing.current) settle(words);
  };
  const compose = (on: boolean, words: string): void => {
    composing.current = on;
    if (!on) settle(words);
  };

  // ── the matches ─────────────────────────────────────────────────────────
  const go = (index: number): void => {
    if (found === null) return;
    place.current = { query: found.query, current: index };
    setFound({ ...found, current: index });
    setLanding({ index, pattern: found.pattern, glide: !reduced });
  };
  /** The next match — the older one, down the list — or the one before it;
   *  past either end, round to the other. */
  const step = (by: 1 | -1): void => {
    // Enter before the pause is over: what was typed is searched now.
    if (typing.current !== null) {
      search(query, "typed");
      return;
    }
    const indices = found?.answer.indices ?? [];
    const at = found?.current == null ? -1 : indices.indexOf(found.current);
    const next = indices[(at + by + indices.length) % indices.length];
    if (next !== undefined) go(next);
  };

  // After the commit that shows the answer, so the list it brought out counts
  // in where the match may stand.
  useEffect(() => {
    if (landing === null) return;
    reach(landing.index, (_row, swapped) => {
      const scroller = scrollRef.current;
      if (scroller === null) return;
      showMatch({
        scroller,
        index: landing.index,
        pattern: landing.pattern,
        card: cardRef.current?.getBoundingClientRect() ?? null,
        glide: landing.glide && !swapped,
        releasePin,
      });
    });
  }, [landing, reach, scrollRef, releasePin]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the window is the trigger — its rows are new, and the marks are ranges over the old ones
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!open || found === null || scroller === null) return;
    markMatches(scroller, found.pattern, found.matches, found.current);
    return () => clearMarks(scroller);
  }, [open, found, record, recordStart, scrollRef]);

  // ── open and close ──────────────────────────────────────────────────────
  /** Who had the focus when the find took it. */
  const before = useRef<HTMLElement | null>(null);
  const wantsFocus = useRef(false);
  const [, askFocus] = useState(0);
  useShortcut(
    "findInChat",
    () => {
      // Flow covers the chat (ADR 0084): there is nothing here to search.
      if (overlayOpenAbove(OVERLAY_Z.flow - 1, ["approval"])) return false;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        cardRef.current?.contains(active) !== true
      )
        before.current = active;
      wantsFocus.current = true;
      askFocus((n) => n + 1);
      if (!open) {
        setOpen(true);
        search(query, "hold");
      }
      return true;
    },
    find !== undefined,
  );
  useLayoutEffect(() => {
    if (!wantsFocus.current || fieldRef.current === null) return;
    wantsFocus.current = false;
    fieldRef.current.focus({ preventScroll: true });
    fieldRef.current.select();
  });

  // A search result was opened: the find on its words, at the newest match.
  // The focus stays where it is, and the chat is not covered by the list.
  useEffect(() => {
    if (asked === null || asked.sessionId !== sessionId) return;
    sessionStore.clearPendingFind();
    if (find === undefined) return;
    setOpen(true);
    setQuery(asked.query);
    search(asked.query, "newest");
  }, [asked, sessionId, sessionStore, find, search]);

  const close = (): void => {
    stopTyping();
    seq.current += 1;
    asking.current = false;
    setOpen(false);
    setFound(null);
    setFailed(false);
    // The focus goes back only where the find holds it.
    if (cardRef.current?.contains(document.activeElement) !== true) return;
    const to = before.current?.isConnected
      ? before.current
      : composerRef.current;
    to?.focus({ preventScroll: true });
    // The composer takes none while a turn runs.
    if (cardRef.current.contains(document.activeElement))
      scrollRef.current?.focus({ preventScroll: true });
  };

  return {
    mounted: presence.mounted,
    shown: presence.open,
    query,
    found,
    failed,
    focused,
    setFocused,
    cardRef,
    fieldRef,
    type,
    compose,
    step,
    go,
    close,
  };
}
