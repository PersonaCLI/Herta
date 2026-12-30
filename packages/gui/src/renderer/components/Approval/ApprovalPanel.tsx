import type { PendingPermissionApproval } from "@herta/core";
import { showHidden } from "@herta/core/text-sanitize";
import { useEffect, useMemo, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useSessionSelector } from "../../hooks/useSessionSelector.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { OVERLAY_Z, useModalOverlay } from "../../lib/overlay-stack.js";
import { DUR } from "../../styles/motion.js";
import { KeyCaps } from "../common/KeyCaps.js";
import { roomCoveredLately } from "../Room/room-store.js";
import { Button } from "../ui/index.js";
import { DiffBody } from "../Workspace/DiffBody.js";
import { foldHeredocs } from "./fold-heredocs.js";
import {
  CONSEQUENCE_KEY,
  isDangerRisk,
  REASON_KEY,
  riskKey,
} from "./risk-label.js";

/** Exit-animation duration; must match .approval-panel.is-out in surfaces/approval.css. */
const EXIT_MS = DUR.base;

/** How long the card must be in view, with no typing, before its number
 *  keys answer (ADR 0082 §6, amended 2026-10-22): a key meant for something
 *  else must never approve unread. */
export const APPROVAL_ARM_MS = 800;

/** A key that is somebody typing: a character, an edit, or an IME's key.
 *  Each restarts the wait before the number keys arm. */
function isTyping(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  return (
    e.key.length === 1 ||
    e.key === "Backspace" ||
    e.key === "Delete" ||
    e.key === "Enter" ||
    e.key === "Process" ||
    e.isComposing ||
    e.keyCode === 229
  );
}

type AllowChoice = "once" | "session" | "auto_review";

/** The allow buttons the request shows, left to right — what 1, 2, 3 press. */
function allowChoices(p: PendingPermissionApproval): AllowChoice[] {
  return [
    "once",
    ...(p.cacheable === true ? (["session"] as const) : []),
    ...(p.offerAutoReview === true ? (["auto_review"] as const) : []),
  ];
}

/**
 * User-only approval surface for backend (@板砖) permission gates. Reads the
 * active session's overlay from the store; renders a bottom panel over the
 * composer when a permission is pending. Resolving calls bridge.resolveApproval
 * — the store then clears the overlay, which drives the exit animation. Per D7
 * this panel is never part of the terminal record.
 */
export function ApprovalPanel(): JSX.Element | null {
  const t = useT();
  // Selector-based: the store replaces `overlay` only on overlay events, so
  // this re-renders on gate open/close — not on every streaming delta.
  const overlay = useSessionSelector((s) => s.overlay);
  const { bridge } = useHertaBridge();
  const pending = overlay?.kind === "pending-permission" ? overlay : null;

  const [shown, setShown] = useState<PendingPermissionApproval | null>(null);
  const [leaving, setLeaving] = useState(false);
  const timerRef = useRef<number>();
  const panelRef = useRef<HTMLDivElement>(null);

  // Sync the rendered overlay from the store, with a timed exit when it clears.
  useEffect(() => {
    if (pending !== null) {
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
      setShown(pending);
      setLeaving(false);
    } else if (shown !== null && timerRef.current === undefined) {
      setLeaving(true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        setShown(null);
        setLeaving(false);
      }, EXIT_MS);
    }
  }, [pending, shown]);

  // Clear a pending exit timer on unmount.
  useEffect(
    () => () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    },
    [],
  );

  // ── Conversation reserve (2026-07-27) ────────────────────────────────────
  // The panel is absolute at the footer's bottom and TALLER than the footer,
  // so its top reaches over the conversation. Anything streaming while a gate
  // is open — typically Herta's beat about the very operation being approved —
  // landed in that covered band, invisible, and "appeared all at once" when
  // the panel exited (owner 2026-07-27). Publish the OVERHANG (panel height −
  // footer height, offsetHeight so the entry translate never skews it) as
  // --approval-reserve on the workspace node; .conversation pads its bottom by
  // it, keeping the flow's tail above the panel. The pinned-follow rides the
  // scroller's existing ResizeObserver (padding resizes the content box), and
  // unpinned readers are untouched by construction.
  //
  // Cleared when the exit STARTS (`leaving`), not when it finishes: the
  // conversation relaxes down behind the fading panel, and a pinned scroller
  // clamps automatically. Panel growth after mount — the diff disclosure
  // opening, command text re-wrapping — re-publishes via the ResizeObserver.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null || shown === null || leaving) return;
    const workspace = panel.closest<HTMLElement>(".workspace");
    if (workspace === null) return;
    const publish = (): void => {
      const footer = panel.offsetParent as HTMLElement | null;
      const overhang = panel.offsetHeight - (footer?.offsetHeight ?? 0);
      if (overhang > 0) {
        workspace.style.setProperty("--approval-reserve", `${overhang}px`);
      } else {
        workspace.style.removeProperty("--approval-reserve");
      }
    };
    publish();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(publish)
        : null;
    ro?.observe(panel);
    return () => {
      ro?.disconnect();
      workspace.style.removeProperty("--approval-reserve");
    };
  }, [shown, leaving]);

  // Overlay-stack registration: the panel owns global keyboard semantics
  // (Escape, autofocus) only while it is the TOPMOST overlay. With Settings /
  // the key prompt open above it, Escape must not silently deny and the panel
  // must not steal focus from inside the modal (an invisible Allow button
  // catching a stray Enter). When the covering modal closes, `isTop` flips
  // back and the focus effect re-fires — the panel regains focus naturally.
  // On the stack through its 200 ms exit too: the card is still on screen,
  // and an Escape there was taken for the bare page's and stopped the run
  // (release review 2026-10-22). Its own keys stand down as it leaves.
  const isTop = useModalOverlay("approval", shown !== null, OVERLAY_Z.approval);

  // One resolution per request: the panel stays interactive until the
  // `resolved` overlay event round-trips over IPC, so an unlatched panel let
  // a second click (or Escape key-repeat) send contradictory decisions for
  // the same requestId.
  const [resolving, setResolving] = useState(false);
  // Diff disclosure (user 2026-07-24): default-collapsed so a long patch
  // never floods the panel; the well below caps its height and scrolls.
  const [diffOpen, setDiffOpen] = useState(false);
  const shownRequestId = shown?.requestId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: shownRequestId is the re-arm trigger, not an input
  useEffect(() => {
    // A FRESH request re-arms the latch (a new gate can follow a resolved one
    // while the panel is still mounted) and starts with the diff collapsed.
    setResolving(false);
    setDiffOpen(false);
  }, [shownRequestId]);

  // +/− counts for the disclosure label, from the overlay's unified diff
  // (file headers excluded). Null when the request carries no diff.
  const diffStats = useMemo(() => {
    const diff = shown?.diff;
    if (diff === undefined) return null;
    const lines = diff.split("\n");
    let add = 0;
    let del = 0;
    for (const l of lines) {
      if (l.startsWith("+++") || l.startsWith("---")) continue;
      if (l.startsWith("+")) add += 1;
      else if (l.startsWith("-")) del += 1;
    }
    return { n: lines.length, add, del };
  }, [shown?.diff]);

  // The command as the card shows it (2026-08-17): the body of a heredoc that
  // the ask's diff shows folds out of the command well — the shell line
  // stays, the content is in the diff below. Everything else is verbatim.
  const shownCommand = useMemo(() => {
    const command = shown?.command;
    if (command === undefined) return undefined;
    const bodies = shown?.diff === undefined ? [] : (shown.shownByDiff ?? []);
    return showHidden(
      foldHeredocs(command, bodies, (lines) =>
        t("approval.heredocFolded", { n: lines }),
      ),
    );
  }, [shown?.command, shown?.diff, shown?.shownByDiff, t]);
  const shownDiff = useMemo(
    () => (shown?.diff === undefined ? undefined : showHidden(shown.diff)),
    [shown?.diff],
  );
  /** Something in what is to be approved was written out. */
  const hides = useMemo(
    () =>
      [shown?.command, shown?.diff, ...(shown?.files ?? [])].some(
        (text) => text !== undefined && showHidden(text) !== text,
      ),
    [shown?.command, shown?.diff, shown?.files],
  );

  // Focus the PANEL — never a decision — when a fresh request appears (or
  // when the overlay covering this panel closes). The gate arrives on its
  // own clock, usually while the user is doing something else: typing a
  // held message (ADR 0063), searching the sidebar, confirming a pinyin
  // candidate with Space. Focus on Allow turned the next Space or Enter
  // into "allow once", unread (UX review 2026-09-22, item 1). The dialog
  // itself takes focus: Space and Enter do nothing there, the screen reader
  // reads the description, Escape denies, and one Tab reaches the buttons.
  useEffect(() => {
    if (shown !== null && !leaving && isTop)
      panelRef.current?.focus({ preventScroll: true });
  }, [shown, leaving, isTop]);

  const resolve = (
    decision: "allow" | "deny",
    persistence?: "once" | "session" | "auto_review",
  ): void => {
    if (shown === null || resolving) return;
    setResolving(true);
    bridge
      .resolveApproval(
        persistence === undefined
          ? { requestId: shown.requestId, decision }
          : { requestId: shown.requestId, decision, persistence },
      )
      .then(undefined, () => {
        // The resolve never reached the session (it was disposed or
        // switched between the overlay and the click): the latch would
        // otherwise leave all four buttons disabled with no message until
        // the next request (2026-09-10). Re-arm; the overlay's own events
        // decide whether there is still anything to answer.
        setResolving(false);
      });
  };

  // Escape denies while a live request is shown AND this panel is the top
  // overlay (see above). Tab/Shift+Tab cycle focus INSIDE the panel — a
  // focus trap (audit 2026-07-10, finding 9): without it, Shift+Tab walked
  // out of the panel into surrounding controls (pre-fix that included the
  // suppressed composer's invisible-but-enabled stop button, where Enter
  // aborted the gated turn; the CSS visibility fix removes that target, the
  // trap keeps keyboard focus from leaving the user's one live decision).
  // resolve closes over `shown`/`resolving`; re-bind on the deps that change
  // the closure's behavior.
  // The number keys (ADR 0082 §6): 1 / 2 / 3 press the allow buttons left to
  // right. They arm once the card has been in view for APPROVAL_ARM_MS with
  // no typing anywhere — their keycaps fade in as they do, so a cap is on
  // screen exactly when its key works. Release review 2026-10-22: the wait
  // ran from the card's mount alone, so a held message typed straight on
  // (the card takes the focus as it appears) reached a digit at 801 ms and
  // approved unread; and a card that waited behind Settings was armed the
  // moment Settings closed. Now every typed key restarts the wait, and so
  // does the card coming into view: from under a dialog, or the window
  // shown or focused again.
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  const live = shown !== null && !leaving && isTop;

  // A card that came while the room covered the app (ADR 0090 §8): the room
  // closes for it, so it comes into view under whatever was meant to leave
  // the room, "Esc Esc" or a digit, or in front of nobody. Its wait starts
  // only once somebody is at the card: the pointer has moved over it, or a
  // key has been pressed, which is swallowed. Its Escape does nothing until
  // its number keys have armed: a denial is final. Decided once for each
  // request, as it is first drawn.
  const [origin, setOrigin] = useState<{
    readonly id: string;
    readonly fromRoom: boolean;
  } | null>(null);
  if (shownRequestId !== undefined && origin?.id !== shownRequestId)
    setOrigin({ id: shownRequestId, fromRoom: roomCoveredLately() });
  const fromRoom = origin?.id === shownRequestId && origin?.fromRoom === true;
  /** The request somebody has been at. */
  const metRef = useRef<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resolve closes over shown/resolving intentionally
  useEffect(() => {
    armedRef.current = false;
    setArmed(false);
    if (!live || shown === null) return;
    let timer: number | undefined;
    const arm = (on: boolean): void => {
      armedRef.current = on;
      setArmed(on);
    };
    const restart = (): void => {
      window.clearTimeout(timer);
      arm(false);
      if (fromRoom && metRef.current !== shown.requestId) return;
      timer = window.setTimeout(() => arm(true), APPROVAL_ARM_MS);
    };
    restart();
    // The pointer has moved once it was seen in two places: a card that
    // comes up under a pointer at rest is told of it too.
    let seenAt: string | null = null;
    const onMove = (e: PointerEvent): void => {
      if (!fromRoom || metRef.current === shown.requestId) return;
      const at = `${e.screenX},${e.screenY}`;
      if (seenAt !== null && seenAt !== at) {
        metRef.current = shown.requestId;
        restart();
      }
      seenAt = at;
    };
    // Capture phase, so a key another surface stops still counts as typing;
    // the answer is decided here too, before the key could count as such.
    const onKey = (e: KeyboardEvent): void => {
      if (fromRoom && !armedRef.current) {
        const first = metRef.current !== shown.requestId;
        const here =
          e.target instanceof Node &&
          panelRef.current?.contains(e.target) === true;
        const swallowed =
          e.key === "Escape"
            ? first || here
            : first && !(e.ctrlKey || e.metaKey || e.altKey);
        if (swallowed) {
          e.preventDefault();
          e.stopPropagation();
          // A key still held since the room is no new press.
          if (!e.repeat) metRef.current = shown.requestId;
          restart();
          return;
        }
      }
      // Only in the panel, where the card puts the focus; never before the
      // keys arm, on a repeat, mid-IME, with a modifier, or while the answer
      // is in flight. A digit never denies.
      if (
        /^[1-9]$/u.test(e.key) &&
        armedRef.current &&
        !resolving &&
        !e.repeat &&
        !(e.isComposing || e.keyCode === 229) &&
        !(e.ctrlKey || e.metaKey || e.altKey)
      ) {
        const root = panelRef.current;
        const target = e.target;
        const choice = allowChoices(shown)[Number(e.key) - 1];
        if (
          root !== null &&
          target instanceof Node &&
          root.contains(target) &&
          choice !== undefined
        ) {
          e.preventDefault();
          resolve("allow", choice);
          return;
        }
      }
      if (isTyping(e)) restart();
    };
    const onShown = (): void => {
      if (document.visibilityState === "visible") restart();
    };
    const panel = panelRef.current;
    panel?.addEventListener("pointermove", onMove);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("focus", onShown);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      window.clearTimeout(timer);
      panel?.removeEventListener("pointermove", onMove);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("focus", onShown);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [live, shown, resolving, fromRoom]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resolve closes over shown/resolving intentionally
  useEffect(() => {
    if (shown === null || leaving || !isTop) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        // Deny only when the Escape is OURS: it originated INSIDE the panel.
        // A surface that consumes Escape locally — the sidebar search field,
        // a session card's 确认删除 — must never silently deny the gate
        // behind it (audit 2026-07-24, H2: opening search over a pending
        // gate and pressing Escape refused the operation with no
        // attribution).
        //
        // An ORIGIN test, not another registration rule: `isTop` protects
        // only against the five surfaces that opted into the overlay stack,
        // so every future Escape consumer would have to know the stack
        // exists. That opt-in model is exactly what let the bug the stack
        // was built for recur (see lib/overlay-stack.ts's header).
        //
        // Nothing focused (body) is NOT ours any more (UX review 2026-09-22,
        // item 2): that is where focus lands when another surface closes
        // under an Escape — the file viewer, a menu — so "Esc Esc" to close
        // the viewer denied the write behind it. The panel takes focus when
        // it appears, so the keyboard-only path's Escape originates inside
        // it. A key-REPEAT never denies either: holding Escape to close
        // Settings over a gate would otherwise deny the moment the panel
        // became topmost and took focus.
        if (e.repeat) return;
        if (fromRoom && !armedRef.current) return;
        const target = e.target;
        const root = panelRef.current;
        if (root === null || !(target instanceof Node)) return;
        if (!root.contains(target)) return;
        resolve("deny");
        return;
      }
      if (e.key !== "Tab") return;
      const root = panelRef.current;
      if (root === null) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>("button:not(:disabled)"),
      );
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (first === undefined || last === undefined) return;
      const active = document.activeElement;
      // At the cycle's edge — or with focus outside the panel entirely —
      // clamp back into the panel instead of letting Tab escape. Focus on
      // the panel ITSELF (where a fresh gate puts it) counts as the edge
      // both ways: Shift+Tab from the dialog would otherwise walk to the
      // element before it in the document.
      if (e.shiftKey) {
        if (active === first || active === root || !root.contains(active)) {
          e.preventDefault();
          // focus-scrolls: Tab navigation — the button must come into view.
          last.focus();
        }
      } else if (active === last || active === root || !root.contains(active)) {
        e.preventDefault();
        // focus-scrolls: Tab navigation — the button must come into view.
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, leaving, isTop, resolving, fromRoom]);

  if (shown === null) return null;

  // Each allow button's digit, before its label (ADR 0082 §6).
  const choices = allowChoices(shown);
  const digit = (choice: AllowChoice): JSX.Element => {
    const n = String(choices.indexOf(choice) + 1);
    return (
      <KeyCaps keys={[{ key: n }]} className="keycaps--digit" decorative />
    );
  };
  const digitShortcut = (choice: AllowChoice): string =>
    String(choices.indexOf(choice) + 1);

  // Localize the summary by ask-class code; unknown/absent codes fall back
  // to the raw (neutral-English) rule reason. See REASON_KEY.
  const reasonKey =
    shown.code === undefined ? undefined : REASON_KEY[shown.code];
  const summary =
    reasonKey === undefined ? showHidden(shown.summary) : t(reasonKey);
  const remembers = shown.cacheable === true ? shown.remembers : undefined;
  // A chained shell line carries every ask class it triggered (2026-08-17);
  // the top label says the highest-risk one, this line names the rest — so
  // `kill 574; curl localhost` reads "network" AND "ends processes", not
  // just the first. Unrecognized codes are skipped rather than shown raw.
  const alsoLabels =
    shown.codes === undefined
      ? []
      : shown.codes
          .filter((c) => c !== shown.code)
          .map((c) => REASON_KEY[c])
          .filter((k): k is NonNullable<typeof k> => k !== undefined)
          .map((k) => t(k));

  return (
    <div
      ref={panelRef}
      className={`approval-panel${leaving ? " is-out" : ""}${armed ? " is-armed" : ""}${fromRoom ? " is-from-room" : ""}`}
      data-testid="approval-panel"
      role="dialog"
      // The one place in the product where D4 puts the decision in the user's
      // hands, and a screen reader used to announce the whole of it as
      // "Permission request. Allow, button." — the summary, the literal
      // command, and the file list were unassociated markup that focus was
      // moved straight past. `aria-describedby` makes them the dialog's
      // description, so they are read out before the buttons; `aria-modal`
      // keeps an AT virtual cursor from roaming the background, which the Tab
      // trap below cannot do (it constrains focus, not the virtual cursor).
      aria-modal="true"
      aria-label={t("approval.title")}
      aria-describedby="approval-panel-desc"
      // Focusable by script only: a fresh gate focuses the dialog, not a
      // decision (see the focus effect above).
      tabIndex={-1}
    >
      <div className="approval-panel__head">
        <span className="approval-panel__title">{t("approval.title")}</span>
        <span
          className={`approval-panel__risk${isDangerRisk(shown.risk) ? " is-danger" : ""}`}
        >
          {t(riskKey(shown))}
        </span>
      </div>
      <div id="approval-panel-desc" className="approval-panel__desc">
        <p className="approval-panel__summary">{summary}</p>
        {shown.consequence !== undefined && (
          // Consequence note (ADR 0049 §5): what this command will do to work
          // that cannot be recovered — informational, the tier enforces.
          <p className="approval-panel__consequence">
            {t(CONSEQUENCE_KEY[shown.consequence])}
          </p>
        )}
        {alsoLabels.length > 0 && (
          <p className="approval-panel__also">
            {t("approval.alsoClasses", { list: alsoLabels.join("；") })}
          </p>
        )}
        {/* Written out where they stand (⟨U+202E⟩): a command that reads
            other than it runs must not be approved by its looks. */}
        {hides && (
          <p className="approval-panel__consequence">
            {t("approval.hiddenCharacters")}
          </p>
        )}
        {shownCommand !== undefined && (
          <pre className="approval-panel__command">{shownCommand}</pre>
        )}
        {/* Such a path reads as one of the workspace's own. */}
        {shown.leads?.map(({ path, target }) => (
          <p key={path} className="approval-panel__consequence">
            {t("approval.linkLeads", {
              path: showHidden(path),
              target: showHidden(target),
            })}
          </p>
        ))}
        {remembers !== undefined && (
          // What the task button covers besides this request (ADR 0026
          // amendment 2026-12-24): its label says for how long, this what.
          <p className="approval-panel__rule">
            {remembers.kind === "files"
              ? t("approval.remembersFiles")
              : t(
                  remembers.files === true
                    ? "approval.remembersProgramAndFiles"
                    : "approval.remembersProgram",
                  { program: showHidden(remembers.program) },
                )}
          </p>
        )}
        {shown.offerAutoReview === true && (
          // What turning automatic review on does, spelled out before the
          // button — same inspect-before-commit contract as the
          // other dim captions.
          <p className="approval-panel__rule">{t("approval.autoReviewNote")}</p>
        )}
        {shown.files !== undefined && shown.files.length > 0 && (
          <ul className="approval-panel__files">
            {shown.files.map((f) => (
              <li key={f}>{showHidden(f)}</li>
            ))}
          </ul>
        )}
      </div>
      {shown.diff !== undefined && diffStats !== null && (
        <>
          <Button
            variant="quiet"
            size="sm"
            className="diff-disclosure approval-panel__diff-toggle"
            aria-expanded={diffOpen}
            aria-controls="approval-panel-diff"
            // Without this the announced name is the visible label including
            // the ▸/▾ glyph, which says what the diff IS but never what the
            // button does (audit S13).
            aria-label={
              diffOpen
                ? t("approval.diffHideAria")
                : t("approval.diffShowAria", {
                    n: diffStats.n,
                    add: diffStats.add,
                    del: diffStats.del,
                  })
            }
            onClick={() => setDiffOpen((v) => !v)}
          >
            {diffOpen
              ? `▾ ${t("workspace.diffCollapse")}`
              : `▸ ${t("workspace.diffExpand", {
                  n: diffStats.n,
                  add: diffStats.add,
                  del: diffStats.del,
                })}`}
          </Button>
          {/* Stays mounted; the wrapper animates open/closed (grid rows
              0fr → 1fr) so the panel grows smoothly instead of jumping to
              its new height (owner 2026-08-17). `hidden` while closed
              keeps it out of the tab order and the AT tree — a
              `visibility` transition on the inner well delays the hide
              until the collapse has played. */}
          <div
            className={`approval-panel__diff-wrap${diffOpen ? " is-open" : ""}`}
            aria-hidden={!diffOpen}
          >
            <div className="approval-panel__diff-clip">
              {/* Same rendered diff as the record's folded write row
                  (2026-08-25 evening) — one diff rendering in the app, not a
                  plain <pre> here and a tinted one there. The well keeps its
                  own chrome and its own collapse animation; `onDark` only
                  swaps the tints for ones that read on it. */}
              <div
                id="approval-panel-diff"
                className="approval-panel__diff"
                tabIndex={diffOpen ? 0 : -1}
              >
                <DiffBody text={shownDiff ?? ""} onDark />
              </div>
            </div>
          </div>
        </>
      )}
      <div className="approval-panel__actions">
        <Button
          variant="primary"
          className="approval-btn approval-btn--allow"
          disabled={resolving}
          aria-keyshortcuts={digitShortcut("once")}
          onClick={() => resolve("allow", "once")}
        >
          {digit("once")}
          <span>{t("approval.allow")}</span>
        </Button>
        {shown.cacheable === true && (
          <Button
            className="approval-btn approval-btn--always"
            disabled={resolving}
            aria-keyshortcuts={digitShortcut("session")}
            onClick={() => resolve("allow", "session")}
          >
            {digit("session")}
            <span>{t("approval.alwaysAllow")}</span>
          </Button>
        )}
        {shown.offerAutoReview === true && (
          <Button
            className="approval-btn approval-btn--always"
            disabled={resolving}
            // Allows this one AND turns automatic review on for this
            // workspace; offered only where it would answer this request
            // (the `offerAutoReview` gate, same contract as `cacheable`).
            onClick={() => resolve("allow", "auto_review")}
            aria-keyshortcuts={digitShortcut("auto_review")}
          >
            {digit("auto_review")}
            <span>{t("approval.autoReviewEnable")}</span>
          </Button>
        )}
        <Button
          variant="quiet"
          className="approval-btn approval-btn--deny"
          disabled={resolving}
          aria-keyshortcuts="Escape"
          onClick={() => resolve("deny")}
        >
          <KeyCaps keys={[{ key: "Escape" }]} decorative />
          <span>{t("approval.deny")}</span>
        </Button>
      </div>
    </div>
  );
}
