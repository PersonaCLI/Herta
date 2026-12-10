import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { usePresence } from "../../hooks/usePresence.js";
import type { MessageKey } from "../../i18n/keys.js";
import { type TFn, useT } from "../../i18n/LocaleProvider.js";
import type {
  ModelCheckResult,
  ModelOption,
  ProviderId,
} from "../../ipc/bridge-types.js";
import { OVERLAY_Z, useModalOverlay } from "../../lib/overlay-stack.js";
import { PROVIDER_AVATARS } from "../../lib/provider-avatar.js";
import { afterMotion, DUR } from "../../styles/motion.js";
import { Button, IconButton } from "../ui/index.js";
import { headsInto, type Point } from "./pointer-aim.js";

const PROVIDER_ORDER: readonly ProviderId[] = [
  "deepseek",
  "anthropic",
  "openai",
  "gemini",
];

const PROVIDER_NAME: Readonly<Record<ProviderId, MessageKey>> = {
  deepseek: "keys.provider.deepseek",
  anthropic: "keys.provider.anthropic",
  openai: "keys.provider.openai",
  gemini: "keys.provider.gemini",
};

/** Between the trigger and the menu, and the least room kept to the
 *  window's edge (as `Select`'s floating menu keeps). */
const GAP = 6;
const EDGE = 8;
/** Between the provider menu and its models. */
const SUB_GAP = 4;
/** The flyout's top sits this far above its provider's row, so the row
 *  and the flyout's first model line up: the menu's padding and border. */
const SUB_LIFT = 5;
/** Hover intent: a move across another provider on its way into the open
 *  flyout does not swap it. Every this often it is looked at again: still
 *  heading there, it waits on; resting, or turned away, the provider opens.
 *  A move up or down the menu swaps at once (ADR 0088 amendment 2026-12-10:
 *  the wait on every row left the flyout and its lit row behind the
 *  pointer). */
const HOVER_SWITCH_MS = 140;
/** The pointer's last few positions over the provider menu, the oldest of
 *  them where a move is read from. */
const TRAIL = 3;

export interface ModelPickerProps {
  readonly value: string;
  /** The role's models, table rows first, then the owner's typed ones. */
  readonly options: readonly ModelOption[];
  readonly keyed: ReadonlySet<ProviderId>;
  readonly ariaLabel: string;
  /** The role's name, for a refusal that names it. */
  readonly roleLabel: string;
  readonly onPick: (id: string) => void;
  /** A 其他… under each provider with a key (ADR 0088 amendment
   *  2026-12-04). Absent on a bridge that cannot check a model. */
  readonly other?: {
    readonly prefixes: Readonly<Record<ProviderId, string>>;
    readonly check: (
      provider: ProviderId,
      name: string,
    ) => Promise<ModelCheckResult>;
    readonly forget?: (id: string) => void;
  };
}

/** A failed check as the line under the field says it. */
export function checkFailureText(
  t: TFn,
  r: Extract<ModelCheckResult, { ok: false }>,
  provider: string,
  role: string,
): string {
  const id = r.id ?? "";
  switch (r.reason) {
    case "empty":
      return t("models.fail.empty");
    case "invalid":
      return t("models.fail.invalid");
    case "wrong_provider":
      return t("models.fail.wrongProvider");
    case "not_for_role":
      return t("models.fail.notForRole", { role });
    case "no_key":
      return t("models.fail.noKey", { provider });
    case "key_rejected":
      return t("models.fail.keyRejected", { provider });
    case "unknown_model":
      return t("models.fail.unknownModel", { provider, id });
    case "refused":
      return t("models.fail.refused", { id });
    case "suspended":
      return t("models.fail.suspended", { provider });
    case "unreachable":
      return t("models.fail.unreachable", { provider });
    case "no_completion":
      return t("models.fail.noCompletion", {
        id,
        role,
        banzhuan: t("models.banzhuan"),
      });
    case "failed":
      return r.status !== undefined
        ? t("models.fail.failedStatus", { status: String(r.status) })
        : t("models.fail.failed");
  }
}

function ChevronDown(): JSX.Element {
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

function ChevronRight(): JSX.Element {
  return (
    <svg
      className="model-menu__chevron"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function Check(): JSX.Element {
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

function Cross(): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M7 7l10 10M17 7 7 17" />
    </svg>
  );
}

function Avatar(props: { readonly provider: ProviderId }): JSX.Element {
  return (
    <img
      className="settings-select__icon"
      src={PROVIDER_AVATARS[props.provider]}
      alt=""
      draggable={false}
    />
  );
}

/** The enabled buttons of a menu, in order: what the arrow keys walk. */
function buttonsIn(el: HTMLElement | null): HTMLButtonElement[] {
  return Array.from(
    el?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
  );
}

function step(el: HTMLElement | null, delta: number): void {
  const buttons = buttonsIn(el);
  if (buttons.length === 0) return;
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    idx === -1
      ? delta > 0
        ? 0
        : buttons.length - 1
      : Math.min(buttons.length - 1, Math.max(0, idx + delta));
  // focus-scrolls: arrow-key navigation — the item must come into view.
  buttons[next]?.focus();
}

/**
 * Settings → 模型's picker for one role (owner 2026-12-04: "a multi-level
 * menu … the first level could list the provider, and the second level the
 * models for that provider"). The trigger shows the pick, its provider's
 * avatar before it. It opens the providers that have a model for the role;
 * a provider opens its models beside it — on a hover, a click or →. A
 * provider with no key is listed with 需要密钥, its models shown and not
 * pickable. Under a keyed provider's models, 其他… (ADR 0088 amendment
 * 2026-12-04) turns the flyout into a field for a model the app does not
 * list yet: the name as the provider's docs write it, the provider's prefix
 * shown before it, and 检查, which main answers with one short call; a
 * model that passes is picked. A typed model has a × to take it out again,
 * except while it is the pick.
 *
 * Both menus float at the body, fixed at their anchors, as `Select`'s
 * floating menu does; a scroll outside them closes them.
 */
export function ModelPicker(props: ModelPickerProps): JSX.Element {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<ProviderId | null>(null);
  // The provider the pointer is crossing on its way into the open flyout:
  // not lit, and opened only if the pointer rests on it.
  const [passing, setPassing] = useState<ProviderId | null>(null);
  const [form, setForm] = useState(false);
  const [name, setName] = useState("");
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const menu = usePresence(open, afterMotion(DUR.fast));
  const flyout = usePresence(open && sub !== null, afterMotion(DUR.fast));
  // The flyout keeps its provider while it closes.
  const shownRef = useRef<ProviderId | null>(null);
  if (sub !== null) shownRef.current = sub;
  const shown = sub ?? shownRef.current;

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The flyout is a menu of models, or the 其他… form.
  const subRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef(new Map<ProviderId, HTMLButtonElement>());
  const hoverTimer = useRef<number | undefined>(undefined);
  const trailRef = useRef<Point[]>([]);
  const focusSubRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(
    () => () => {
      aliveRef.current = false;
      window.clearTimeout(hoverTimer.current);
    },
    [],
  );

  const overlayId = useId();
  useModalOverlay(overlayId, open, OVERLAY_Z.cardMenu);

  const providers = PROVIDER_ORDER.filter((p) =>
    props.options.some((m) => m.provider === p),
  );
  const selected = props.options.find((m) => m.id === props.value);

  const close = (focusTrigger: boolean): void => {
    window.clearTimeout(hoverTimer.current);
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus({ preventScroll: true });
  };
  // A closed menu starts over: no flyout, no half-typed name.
  useEffect(() => {
    if (open) return;
    setSub(null);
    setPassing(null);
    trailRef.current = [];
    setForm(false);
    setName("");
    setFailure(null);
  }, [open]);

  const openSub = (p: ProviderId, focus: boolean): void => {
    window.clearTimeout(hoverTimer.current);
    setPassing(null);
    focusSubRef.current = focus;
    if (p !== sub) {
      setForm(false);
      setName("");
      setFailure(null);
    }
    setSub(p);
  };
  // The pointer crosses `p` toward the open flyout, from `from`: looked at
  // again after a while, from where it has got to since.
  const waitWhileAimed = (p: ProviderId, from: Point): void => {
    hoverTimer.current = window.setTimeout(() => {
      const trail = trailRef.current;
      const now = trail[trail.length - 1];
      const box = subRef.current?.getBoundingClientRect();
      const moved = now !== undefined && (now.x !== from.x || now.y !== from.y);
      if (moved && box !== undefined && headsInto(from, now, box)) {
        waitWhileAimed(p, now);
        return;
      }
      openSub(p, false);
    }, HOVER_SWITCH_MS);
  };
  const backToProviders = (): void => {
    const p = sub;
    setSub(null);
    setForm(false);
    if (p !== null) rowRefs.current.get(p)?.focus({ preventScroll: true });
  };

  // Outside press and Escape. Escape steps back one level.
  useEffect(() => {
    if (!open) return;
    const inside = (n: Node): boolean =>
      rootRef.current?.contains(n) === true ||
      listRef.current?.contains(n) === true ||
      subRef.current?.contains(n) === true;
    const onDown = (e: MouseEvent): void => {
      if (e.target instanceof Node && !inside(e.target)) close(false);
    };
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (sub !== null) backToProviders();
      else close(true);
    };
    const onScroll = (e: Event): void => {
      if (e.target instanceof Node && inside(e.target)) return;
      close(false);
    };
    document.addEventListener("mousedown", onDown, { capture: true });
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onScroll, { capture: true });
    return () => {
      document.removeEventListener("mousedown", onDown, { capture: true });
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  });

  // The provider menu: below the trigger when it fits, else on the side
  // with more room, right-aligned with it.
  const [listStyle, setListStyle] = useState<CSSProperties>({});
  const [opensUp, setOpensUp] = useState(false);
  useLayoutEffect(() => {
    if (!menu.mounted) return undefined;
    const place = (): void => {
      const trigger = triggerRef.current;
      const list = listRef.current;
      if (trigger === null || list === null) return;
      const r = trigger.getBoundingClientRect();
      const height = list.scrollHeight;
      const below = window.innerHeight - r.bottom - GAP - EDGE;
      const above = r.top - GAP - EDGE;
      const up = height > below && above > below;
      setOpensUp(up);
      setListStyle({
        ...(up
          ? { bottom: window.innerHeight - r.top + GAP }
          : { top: r.bottom + GAP }),
        right: Math.max(EDGE, window.innerWidth - r.right),
        minWidth: r.width,
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [menu.mounted]);

  // The flyout: beside the provider menu — on its right when the window
  // has the room, else on its left — its first row level with its
  // provider's, kept inside the window.
  const [subStyle, setSubStyle] = useState<CSSProperties>({
    visibility: "hidden",
  });
  useLayoutEffect(() => {
    if (!flyout.mounted || shown === null) return undefined;
    const place = (): void => {
      const list = listRef.current?.getBoundingClientRect();
      const row = rowRefs.current.get(shown)?.getBoundingClientRect();
      const el = subRef.current;
      if (list === undefined || row === undefined || el === null) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const right = list.right + SUB_GAP + w <= window.innerWidth - EDGE;
      const left = right
        ? list.right + SUB_GAP
        : Math.max(EDGE, list.left - SUB_GAP - w);
      const top = Math.max(
        EDGE,
        Math.min(row.top - SUB_LIFT, window.innerHeight - EDGE - h),
      );
      setSubStyle({ left, top });
    };
    place();
    if (focusSubRef.current) {
      focusSubRef.current = false;
      const first = form
        ? subRef.current?.querySelector<HTMLInputElement>("input")
        : buttonsIn(subRef.current)[0];
      first?.focus({ preventScroll: true });
    }
    // A line that comes or goes (a failure, a model taken out) moves its
    // bottom: placed again, it stays inside the window.
    const grown =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (subRef.current !== null) grown?.observe(subRef.current);
    window.addEventListener("resize", place);
    return () => {
      grown?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [flyout.mounted, shown, form]);

  const pick = (id: string): void => {
    close(true);
    if (id !== props.value) props.onPick(id);
  };

  const providerName = (p: ProviderId): string => t(PROVIDER_NAME[p]);

  const runCheck = async (): Promise<void> => {
    const other = props.other;
    if (other === undefined || sub === null || checking) return;
    if (name.trim() === "") {
      setFailure(t("models.fail.empty"));
      return;
    }
    setChecking(true);
    setFailure(null);
    const p = sub;
    try {
      const r = await other.check(p, name);
      if (!aliveRef.current) return;
      if (r.ok) {
        close(true);
        if (r.id !== props.value) props.onPick(r.id);
      } else {
        setFailure(checkFailureText(t, r, providerName(p), props.roleLabel));
      }
    } catch {
      if (aliveRef.current) setFailure(t("models.fail.failed"));
    } finally {
      if (aliveRef.current) setChecking(false);
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      step(listRef.current, 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      step(listRef.current, -1);
    } else if (e.key === "Tab") {
      e.preventDefault();
      close(true);
    }
  };
  const onSubKey = (e: KeyboardEvent<HTMLElement>): void => {
    const inField = e.target instanceof HTMLInputElement;
    if (e.key === "ArrowDown" && !inField) {
      e.preventDefault();
      step(subRef.current, 1);
    } else if (e.key === "ArrowUp" && !inField) {
      e.preventDefault();
      step(subRef.current, -1);
    } else if (e.key === "ArrowLeft" && !inField) {
      e.preventDefault();
      backToProviders();
    } else if (e.key === "Tab" && !form) {
      e.preventDefault();
      close(true);
    }
  };

  const models =
    shown === null ? [] : props.options.filter((m) => m.provider === shown);
  const keyedShown = shown !== null && props.keyed.has(shown);
  const canType = props.other !== undefined && keyedShown;
  const wrap = (el: JSX.Element): JSX.Element =>
    createPortal(el, document.body);

  return (
    <div className="settings-select-wrap" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`field settings-select-trigger${open ? " is-open" : ""}`}
        aria-label={props.ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) setOpen(true);
            else step(listRef.current, 1);
          }
        }}
      >
        <span
          className={`settings-select__value${selected !== undefined ? " has-icon" : ""}`}
        >
          {selected !== undefined && <Avatar provider={selected.provider} />}
          {selected?.label ?? props.value}
        </span>
        <ChevronDown />
      </button>
      {menu.mounted &&
        wrap(
          <div
            ref={listRef}
            className={`menu settings-select-menu is-floating model-menu${
              menu.open ? " is-open" : ""
            }${opensUp ? " opens-up" : ""}`}
            style={listStyle}
            role="menu"
            aria-label={props.ariaLabel}
            // A menu on its way out is not one to use.
            aria-hidden={open ? undefined : true}
            onKeyDown={onListKey}
            onMouseMove={(e) => {
              const trail = trailRef.current;
              trail.push({ x: e.clientX, y: e.clientY });
              if (trail.length > TRAIL) trail.shift();
            }}
          >
            {providers.map((p) => {
              const isOpen = sub === p;
              return (
                <button
                  key={p}
                  ref={(el) => {
                    if (el !== null) rowRefs.current.set(p, el);
                    else rowRefs.current.delete(p);
                  }}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  className={`menu-item model-menu__provider${
                    passing === p ? " is-passing" : ""
                  }`}
                  onMouseEnter={(e) => {
                    if (form) return;
                    window.clearTimeout(hoverTimer.current);
                    if (sub === p) return;
                    // The boundary events come before the move's own, so the
                    // trail holds only where the pointer was.
                    const from = trailRef.current[0];
                    const box = subRef.current?.getBoundingClientRect();
                    const aimed =
                      sub !== null &&
                      from !== undefined &&
                      box !== undefined &&
                      headsInto(from, { x: e.clientX, y: e.clientY }, box);
                    // In the pointer's own frame: the browser lights the
                    // row it is over at once, and a mouseenter's update
                    // otherwise lands a frame later, two rows lit meanwhile
                    // (seen 2026-12-10).
                    if (!aimed) {
                      flushSync(() => openSub(p, false));
                      return;
                    }
                    flushSync(() => setPassing(p));
                    waitWhileAimed(p, { x: e.clientX, y: e.clientY });
                  }}
                  onMouseLeave={() => {
                    window.clearTimeout(hoverTimer.current);
                    setPassing((was) => (was === p ? null : was));
                  }}
                  onClick={() => openSub(p, false)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "ArrowRight" ||
                      e.key === "Enter" ||
                      e.key === " "
                    ) {
                      e.preventDefault();
                      openSub(p, true);
                    }
                  }}
                >
                  <span className="settings-select__option-label has-icon">
                    <Avatar provider={p} />
                    {providerName(p)}
                  </span>
                  {!props.keyed.has(p) && (
                    <span className="settings-select__option-hint">
                      {t("models.needsKey")}
                    </span>
                  )}
                  {selected?.provider === p && <Check />}
                  <ChevronRight />
                </button>
              );
            })}
          </div>,
        )}
      {flyout.mounted &&
        shown !== null &&
        wrap(
          form && props.other !== undefined ? (
            <form
              ref={(el) => {
                subRef.current = el;
              }}
              className={`menu settings-select-menu is-floating model-menu model-menu__sub model-menu__form is-form${
                flyout.open ? " is-open" : ""
              }`}
              style={subStyle}
              aria-hidden={open && sub !== null ? undefined : true}
              aria-label={t("models.providerMenu", {
                provider: providerName(shown),
              })}
              onKeyDown={onSubKey}
              onSubmit={(e) => {
                e.preventDefault();
                void runCheck();
              }}
            >
              <p className="model-menu__title">
                {t("models.otherTitle", { provider: providerName(shown) })}
              </p>
              <label className="field model-menu__name">
                <span className="model-menu__prefix">
                  {props.other.prefixes[shown]}
                </span>
                <input
                  className="model-menu__input"
                  value={name}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={t("models.otherField", {
                    provider: providerName(shown),
                  })}
                  aria-invalid={failure !== null}
                  disabled={checking}
                  onChange={(e) => {
                    setName(e.target.value);
                    setFailure(null);
                  }}
                />
              </label>
              <p className="model-menu__hint">
                {t("models.otherHint", {
                  example:
                    models.find((m) => m.typed !== true)?.id ??
                    `${props.other.prefixes[shown]}…`,
                })}
              </p>
              {failure !== null && (
                <p className="model-menu__failure" role="alert">
                  {failure}
                </p>
              )}
              <div className="model-menu__actions">
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    setForm(false);
                    setFailure(null);
                  }}
                >
                  {t("models.otherBack")}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={checking || name.trim() === ""}
                >
                  {checking ? t("models.checking") : t("models.check")}
                </Button>
              </div>
            </form>
          ) : (
            <div
              ref={(el) => {
                subRef.current = el;
              }}
              className={`menu settings-select-menu is-floating model-menu model-menu__sub${
                flyout.open ? " is-open" : ""
              }`}
              style={subStyle}
              role="menu"
              aria-hidden={open && sub !== null ? undefined : true}
              aria-label={t("models.providerMenu", {
                provider: providerName(shown),
              })}
              onKeyDown={onSubKey}
            >
              {models.map((m) => {
                const on = m.id === props.value;
                const forget = props.other?.forget;
                return (
                  <div key={m.id} className="model-menu__row">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={on}
                      disabled={!keyedShown}
                      className={`menu-item settings-select__option model-menu__model${
                        on ? " is-selected" : ""
                      }`}
                      onClick={() => pick(m.id)}
                    >
                      <span className="settings-select__option-label">
                        {m.label}
                      </span>
                      {!keyedShown ? (
                        <span className="settings-select__option-hint">
                          {t("models.needsKey")}
                        </span>
                      ) : m.typed === true ? (
                        <span className="settings-select__option-hint">
                          {t("models.typed")}
                        </span>
                      ) : null}
                      {on && <Check />}
                    </button>
                    {m.typed === true && forget !== undefined && !on && (
                      <IconButton
                        size="xs"
                        className="model-menu__forget"
                        label={t("models.forget", { model: m.label })}
                        onClick={() => forget(m.id)}
                      >
                        <Cross />
                      </IconButton>
                    )}
                  </div>
                );
              })}
              {canType && (
                <>
                  <div className="menu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    role="menuitem"
                    className="menu-item model-menu__other"
                    onClick={() => {
                      focusSubRef.current = true;
                      setForm(true);
                    }}
                  >
                    {t("models.other")}
                  </button>
                </>
              )}
            </div>
          ),
        )}
    </div>
  );
}
