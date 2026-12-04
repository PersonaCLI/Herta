import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { topOverlay, useModalOverlay } from "../../lib/overlay-stack.js";
import { DUR } from "../../styles/motion.js";
import { cx } from "./cx.js";

/** The card leaves with the scrim at `base` (`.scrim.is-out`). */
const EXIT_MS = DUR.base;

/** What Tab may land on inside the card; a disabled control is skipped,
 *  since `focus()` on one does nothing and Tab would fall through. */
const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  /** The dialog's name on the overlay stack (`overlay-stack.ts`). */
  readonly id: string;
  /** Its level there, from `OVERLAY_Z`. */
  readonly z: number;
  readonly open: boolean;
  /** Escape, or a press outside the card: the surface closes the dialog by
   *  turning `open` off. A close of its own (a button, a save) is the
   *  surface's; the shell plays the exit and returns the focus either way. */
  readonly onDismiss: () => void;
  /** The card's accessible name: a label, or the id of its title. */
  readonly label?: string;
  readonly labelledBy?: string;
  /** The card's class beside `dialog`. */
  readonly className?: string;
  /** The scrim's class beside `scrim`. */
  readonly scrimClassName?: string;
  readonly testId?: string;
  /** What takes the focus on open; the card when absent. */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** Where the focus goes on close when what had it before is gone. */
  readonly restoreFallback?: () => HTMLElement | null;
  /** Asked on a press outside the card: false keeps the dialog open (the
   *  key prompt with a key typed). Absent, a press outside dismisses. */
  readonly dismissOnOutside?: () => boolean;
  readonly children: ReactNode;
}

/**
 * The one behaviour shell of the app's dialogs (ADR 0089 slice 6, owner
 * 2026-12-05): Settings, the key prompt and the cheat sheet each give it
 * their content and keep nothing of this.
 *
 * - It sits on the overlay stack, and only the dialog on top answers a key
 *   or a press — decided by which dialog was on top when the key or the
 *   press BEGAN (a capture listener on the window), because a dialog above
 *   that closes on the same press is gone from the stack before the press
 *   reaches the document.
 * - Escape dismisses. Tab and Shift+Tab stay in the card; with nothing in
 *   it to take the focus, the card keeps it.
 * - The focus goes into the card (or `initialFocus`) on open, and back to
 *   what had it before however the dialog closes — unless it has since
 *   moved somewhere else on purpose.
 * - A press outside the card dismisses (unless `dismissOnOutside` says no)
 *   and is kept from moving the focus: the scrim takes no focus, so the
 *   press would otherwise leave it on the page's body once the focus came
 *   back. The window's own buttons are not outside: they sit above every
 *   dialog by design, and minimising is not a dismiss.
 * - It leaves with the exit (`.scrim.is-out`), inert and hidden from
 *   assistive technology while it plays, then unmounts.
 */
export function Dialog(props: DialogProps): JSX.Element | null {
  const { id, open } = props;
  const [mounted, setMounted] = useState(open);
  const scrimRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** True while this opening holds the focus: the return runs once per
   *  close, never on a first mount closed. */
  const focusTaken = useRef(false);
  /** Whether this dialog was on top when the current key or press began. */
  const onTopAtStart = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  const isTop = useModalOverlay(id, open, props.z);

  // Mounted from the open; kept through the exit, then gone. A reopen
  // during the exit takes the same card back.
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const t = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [open, mounted]);

  // A leaving card is out of reach: no press lands on it, no Tab reaches it.
  useLayoutEffect(() => {
    if (scrimRef.current !== null) scrimRef.current.inert = !open;
  });

  // In on open — the first time this dialog is on top, so one that opens
  // under another takes the focus when that one closes — and back on close.
  useEffect(() => {
    if (open) {
      if (!isTop || focusTaken.current) return;
      focusTaken.current = true;
      const a = document.activeElement;
      opener.current =
        a instanceof HTMLElement && a !== document.body ? a : null;
      // No scroll: the card animates in, and what had the focus may sit in
      // a part of the window that is moving.
      (latest.current.initialFocus?.current ?? cardRef.current)?.focus({
        preventScroll: true,
      });
      return;
    }
    if (!focusTaken.current) return;
    focusTaken.current = false;
    const back = opener.current;
    opener.current = null;
    const a = document.activeElement;
    const ours =
      a === null ||
      a === document.body ||
      (scrimRef.current?.contains(a) ?? false);
    if (!ours) return;
    const target = back?.isConnected
      ? back
      : (latest.current.restoreFallback?.() ?? null);
    if (target !== null) target.focus({ preventScroll: true });
    // Nothing to go back to (the focus was on the page's body): it does not
    // stay on the card that is leaving.
    else if (a instanceof HTMLElement && a !== document.body) a.blur();
  }, [open, isTop]);

  useEffect(() => {
    if (!open) return;
    const onStart = (): void => {
      onTopAtStart.current = topOverlay() === id;
    };
    const onKey = (e: KeyboardEvent): void => {
      if (!onTopAtStart.current) return;
      if (e.key === "Escape") {
        e.preventDefault();
        latest.current.onDismiss();
        return;
      }
      if (e.key === "Tab") keepTabInside(e, cardRef.current);
    };
    const onDown = (e: MouseEvent): void => {
      if (!onTopAtStart.current) return;
      const target = e.target as Element | null;
      if (target?.closest?.(".window-controls")) return;
      const card = cardRef.current;
      if (card === null || card.contains(target)) return;
      e.preventDefault();
      if (latest.current.dismissOnOutside?.() === false) return;
      latest.current.onDismiss();
    };
    window.addEventListener("keydown", onStart, { capture: true });
    window.addEventListener("mousedown", onStart, { capture: true });
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onStart, { capture: true });
      window.removeEventListener("mousedown", onStart, { capture: true });
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, id]);

  if (!open && !mounted) return null;
  return (
    <div
      ref={scrimRef}
      className={cx("scrim", props.scrimClassName, !open && "is-out")}
      data-testid={props.testId}
      aria-hidden={open ? undefined : true}
    >
      <div
        ref={cardRef}
        className={cx("dialog", props.className)}
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        aria-labelledby={props.labelledBy}
        tabIndex={-1}
      >
        {props.children}
      </div>
    </div>
  );
}

/** Tab past the last control comes back to the first, Shift+Tab before the
 *  first goes to the last, and a focus that is outside the card is brought
 *  in. With no control in the card, the card itself keeps the focus. */
function keepTabInside(e: KeyboardEvent, card: HTMLElement | null): void {
  if (card === null) return;
  const controls = [...card.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !(el as HTMLButtonElement).disabled,
  );
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (first === undefined || last === undefined) {
    e.preventDefault();
    card.focus({ preventScroll: true });
    return;
  }
  const a = document.activeElement;
  const inside = a !== null && card.contains(a);
  if (e.shiftKey) {
    if (!inside || a === first || a === card) {
      e.preventDefault();
      // focus-scrolls: Tab navigation — the control must come into view.
      last.focus();
    }
  } else if (!inside || a === last) {
    e.preventDefault();
    // focus-scrolls: Tab navigation — the control must come into view.
    first.focus();
  }
}
