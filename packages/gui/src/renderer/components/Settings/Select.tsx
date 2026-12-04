import {
  type CSSProperties,
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { usePresence } from "../../hooks/usePresence.js";
import { OVERLAY_Z, useModalOverlay } from "../../lib/overlay-stack.js";
import { afterMotion, DUR } from "../../styles/motion.js";

export interface SelectOption<V extends string> {
  readonly value: V;
  readonly label: string;
  /** Shown but not pickable (a provider with no key, ADR 0088 §21). */
  readonly disabled?: boolean;
  /** A word after the label saying why it is disabled. */
  readonly hint?: string;
  /** A hairline above this option: the first model of the next provider
   *  in Settings → 模型's one menu per role. */
  readonly startsGroup?: boolean;
  /** A small round picture before the label, here and on the trigger
   *  when it is the pick: a model's provider avatar in Settings → 模型. */
  readonly icon?: string;
}

/** An option's picture: decorative, its label beside it says the same. */
function OptionIcon(props: { readonly src: string }): JSX.Element {
  return (
    <img
      className="settings-select__icon"
      src={props.src}
      alt=""
      draggable={false}
    />
  );
}

export interface SelectProps<V extends string> {
  readonly value: V;
  readonly options: readonly SelectOption<V>[];
  readonly onChange: (value: V) => void;
  readonly ariaLabel: string;
  /** The menu goes to the body, fixed at the trigger, below it or above it
   *  wherever the window has more room — so a box that clips its overflow
   *  (the Settings card) never cuts it off. Settings → 模型's menus list up
   *  to eleven models (owner 2026-12-03); as `CardMenu` does since
   *  2026-09-17. */
  readonly floating?: boolean;
  /** A compact 28 px trigger, for a toolbar (the log view's branch). */
  readonly size?: "sm";
}

/** Gap between the trigger and a floating menu, and the least room kept
 *  between the menu and the window's edge. */
const FLOAT_GAP = 6;
const FLOAT_EDGE = 8;

/** Chevron for the trigger — inline SVG so CSS owns color/size. */
function ChevronIcon(): JSX.Element {
  return (
    <svg
      className="settings-select__chevron"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Check mark on the selected option. */
function CheckIcon(): JSX.Element {
  return (
    <svg
      className="settings-select__check"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m5 13 4 4L19 7" />
    </svg>
  );
}

/**
 * Custom dropdown for the Settings panes (user 2026-07-12: the native
 * `<select>` popup is OS chrome — it ignores the app's design language
 * entirely). A styled trigger opens a presence-animated popover menu:
 * options highlight on hover, the selected one carries a check, and the
 * menu closes on pick / Escape / outside click. Keyboard: the trigger is a
 * real button (Enter/Space toggles); ArrowUp/Down walk the options.
 */
export function Select<V extends string>(props: SelectProps<V>): JSX.Element {
  const [open, setOpen] = useState(false);
  const menu = usePresence(open, afterMotion(DUR.fast));
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // While the popover is open, own the topmost-overlay slot ABOVE the
  // settings/key-prompt backdrop (cardMenu level). Without this, a single
  // Escape reached BOTH this menu's listener AND the SettingsModal's, so it
  // closed the dropdown AND the whole modal at once; now the modal's Escape
  // handler sees `!isTop` and defers, leaving Escape to close only the
  // dropdown (adversarial review 2026-07-15). useId keeps concurrent Selects
  // distinct in the stack.
  const overlayId = useId();
  useModalOverlay(overlayId, open, OVERLAY_Z.cardMenu);

  // Outside click / Escape close. Listener only while open.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node)) return;
      if (
        rootRef.current?.contains(e.target) !== true &&
        listRef.current?.contains(e.target) !== true
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown, { capture: true });
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, { capture: true });
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // A floating menu is placed when it mounts and when the window resizes:
  // below the trigger when it fits there, else on the side with more room,
  // scrolling inside only when neither side holds it.
  const floating = props.floating === true;
  const [floatStyle, setFloatStyle] = useState<CSSProperties>({});
  const [opensUp, setOpensUp] = useState(false);
  useLayoutEffect(() => {
    if (!floating || !menu.mounted) return undefined;
    const place = (): void => {
      const trigger = rootRef.current?.querySelector<HTMLElement>(
        ".settings-select-trigger",
      );
      const list = listRef.current;
      if (trigger === null || trigger === undefined || list === null) return;
      const r = trigger.getBoundingClientRect();
      const height = list.scrollHeight;
      const below = window.innerHeight - r.bottom - FLOAT_GAP - FLOAT_EDGE;
      const above = r.top - FLOAT_GAP - FLOAT_EDGE;
      const up = height > below && above > below;
      const room = up ? above : below;
      setOpensUp(up);
      setFloatStyle({
        ...(up
          ? { bottom: window.innerHeight - r.top + FLOAT_GAP }
          : { top: r.bottom + FLOAT_GAP }),
        right: Math.max(FLOAT_EDGE, window.innerWidth - r.right),
        minWidth: r.width,
        ...(height > room
          ? { maxHeight: Math.max(120, room), overflowY: "auto" }
          : {}),
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [floating, menu.mounted]);
  // Fixed at the trigger, a floating menu would part from it if the pane
  // under it scrolled: a scroll anywhere but inside the menu closes it.
  useEffect(() => {
    if (!open || !floating) return;
    const onScroll = (e: Event): void => {
      if (e.target instanceof Node && listRef.current?.contains(e.target))
        return;
      setOpen(false);
    };
    document.addEventListener("scroll", onScroll, { capture: true });
    return () =>
      document.removeEventListener("scroll", onScroll, { capture: true });
  }, [open, floating]);

  const selected = props.options.find((o) => o.value === props.value);

  const moveFocus = (delta: number): void => {
    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(
        ".settings-select__option:not(:disabled)",
      ) ?? [],
    );
    if (buttons.length === 0) return;
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      idx === -1
        ? delta > 0
          ? 0
          : buttons.length - 1
        : Math.min(buttons.length - 1, Math.max(0, idx + delta));
    // focus-scrolls: arrow-key navigation — the option must come into view.
    buttons[next]?.focus();
  };

  const wrap = (el: JSX.Element): JSX.Element =>
    floating ? createPortal(el, document.body) : el;

  return (
    <div className="settings-select-wrap" ref={rootRef}>
      <button
        type="button"
        className={`field${props.size === "sm" ? " field--sm" : ""} settings-select-trigger${open ? " is-open" : ""}`}
        aria-label={props.ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && open) {
            e.preventDefault();
            moveFocus(1);
          }
        }}
      >
        <span
          className={`settings-select__value${
            selected?.icon !== undefined ? " has-icon" : ""
          }`}
        >
          {selected?.icon !== undefined && <OptionIcon src={selected.icon} />}
          {selected?.label}
        </span>
        <ChevronIcon />
      </button>
      {menu.mounted &&
        wrap(
          <div
            ref={listRef}
            className={`menu settings-select-menu${menu.open ? " is-open" : ""}${
              floating ? " is-floating" : ""
            }${floating && opensUp ? " opens-up" : ""}`}
            style={floating ? floatStyle : undefined}
            role="listbox"
            aria-label={props.ariaLabel}
            onKeyDown={(e) => {
              if (e.key === "Tab" && floating) {
                // At the body, the menu is past the modal's last control:
                // Tab closes it and hands focus back to its trigger.
                e.preventDefault();
                setOpen(false);
                rootRef.current
                  ?.querySelector<HTMLElement>(".settings-select-trigger")
                  ?.focus({ preventScroll: true });
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                moveFocus(1);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                moveFocus(-1);
              }
            }}
          >
            {props.options.map((o) => (
              <Fragment key={o.value}>
                {o.startsGroup === true && (
                  <div
                    className="menu-sep settings-select__sep"
                    aria-hidden="true"
                  />
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={o.value === props.value}
                  aria-disabled={o.disabled === true ? true : undefined}
                  disabled={o.disabled === true}
                  className={`menu-item settings-select__option${
                    o.value === props.value ? " is-selected" : ""
                  }`}
                  onClick={() => {
                    if (o.disabled === true) return;
                    setOpen(false);
                    if (o.value !== props.value) props.onChange(o.value);
                  }}
                >
                  <span
                    className={`settings-select__option-label${
                      o.icon !== undefined ? " has-icon" : ""
                    }`}
                  >
                    {o.icon !== undefined && <OptionIcon src={o.icon} />}
                    {o.label}
                  </span>
                  {o.hint !== undefined && (
                    <span className="settings-select__option-hint">
                      {o.hint}
                    </span>
                  )}
                  {o.value === props.value && <CheckIcon />}
                </button>
              </Fragment>
            ))}
          </div>,
        )}
    </div>
  );
}
