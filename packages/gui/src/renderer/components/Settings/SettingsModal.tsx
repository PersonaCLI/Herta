import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import {
  OVERLAY_Z,
  topOverlay,
  useModalOverlay,
} from "../../lib/overlay-stack.js";
import { runShortcut } from "../../lib/shortcut-registry.js";
import { DUR } from "../../styles/motion.js";
import { KeyCaps, useMacKeys } from "../common/KeyCaps.js";
import { FlowIcon } from "../Flow/FlowPanel.js";
import { IconButton } from "../ui/index.js";
import { BanzhuanSettings } from "./BanzhuanSettings.js";
import { DreamSettings } from "./DreamSettings.js";
import { FlowSettings } from "./FlowSettings.js";
import { KeysSettings } from "./KeysSettings.js";
import { LanguageSettings } from "./LanguageSettings.js";
import { ModelSettings } from "./ModelSettings.js";
import { primeSettings } from "./settings-snapshot.js";
import { UpdateSettings } from "./UpdateSettings.js";
import { VoiceSettings } from "./VoiceSettings.js";
import { WindowSettings } from "./WindowSettings.js";

const EXIT_MS = DUR.base;

export interface SettingsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const VolumeIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M11 5 6 9H3v6h3l5 4z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M18.5 6a9 9 0 0 1 0 12" />
  </svg>
);

const CloseIcon = (): JSX.Element => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 18 18 6M6 6l12 12" />
  </svg>
);

const MoonIcon = (): JSX.Element => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);

// API 密钥 (ADR 0088 §20): a key — the four providers' keys live here.
const KeyIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="8" cy="15.5" r="4" />
    <path d="M11 12.5 20 3.5" />
    <path d="m16.5 7 2.5 2.5" />
    <path d="m14.5 9 2 2" />
  </svg>
);

// 模型 (ADR 0088 §21): stacked layers — one model per role.
const ModelIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3.5 3.5 8 12 12.5 20.5 8 12 3.5Z" />
    <path d="m3.5 12.5 8.5 4.5 8.5-4.5" />
    <path d="m3.5 16.5 8.5 4.5 8.5-4.5" />
  </svg>
);

// 语言: a 文 over an A — the translate mark (owner 2026-09-16: the globe
// read as a browser icon). The 文 is its tick, bar and the two crossing
// falling strokes; the A carries its crossbar; the two sit on a diagonal.
const LanguageIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M8 2.5V5M3 5h10M11 8.5 4 15M5 8.5c1 2.6 3 4.9 6 6.4" />
    <path d="m13.5 21 4.25-9.5L22 21M15.1 17.4h5.3" />
  </svg>
);

// A simple cpu/chip mark for the 差分协处理器 (coprocessor) section.
const ChipIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
    <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
  </svg>
);

// A download-arrow glyph for the Update section (2026-07-10).
const UpdateIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
    <path d="M4.5 19.5h15" />
  </svg>
);

// A window/panel glyph for the Window section (close-to-tray etc.).
const WindowIcon = (): JSX.Element => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <path d="M3.5 9h17" />
  </svg>
);

/**
 * Grouped nav (user feedback 2026-07-06 — the flat five-item list read as a
 * random listing): 通用 (how the app behaves) → 黑塔 (her voice and downtime)
 * → 引擎 (the keys, the models, the coding backend; ADR 0088 §21). Every open lands on the first item of
 * the first group.
 *
 * `rows`: the pane's option rows scroll inside a fixed-height pane (its
 * `.settings-rows` list; see `.settings-content.has-rows` in the CSS). Said
 * here, not derived in CSS with `:has(> .settings-rows)`: that rule made
 * every send in the conversation restyle ~400 elements, Settings closed and
 * all — 10–28 ms at 4× CPU, just before the send's first frame (measured
 * 2026-09-24). A test holds this flag to what each pane renders.
 */
const GROUPS = [
  {
    labelKey: "nav.group.general" satisfies MessageKey,
    items: [
      {
        key: "language",
        labelKey: "nav.language" satisfies MessageKey,
        Icon: LanguageIcon,
        Pane: LanguageSettings,
        rows: false,
      },
      {
        key: "window",
        labelKey: "nav.window" satisfies MessageKey,
        Icon: WindowIcon,
        Pane: WindowSettings,
        rows: false,
      },
      {
        key: "update",
        labelKey: "nav.update" satisfies MessageKey,
        Icon: UpdateIcon,
        Pane: UpdateSettings,
        rows: false,
      },
    ],
  },
  {
    labelKey: "nav.group.herta" satisfies MessageKey,
    items: [
      {
        key: "voice",
        labelKey: "nav.voice" satisfies MessageKey,
        Icon: VolumeIcon,
        Pane: VoiceSettings,
        rows: true,
      },
      {
        key: "dream",
        labelKey: "nav.dream" satisfies MessageKey,
        Icon: MoonIcon,
        Pane: DreamSettings,
        rows: false,
      },
      {
        key: "flow",
        labelKey: "nav.flow" satisfies MessageKey,
        Icon: FlowIcon,
        Pane: FlowSettings,
        rows: true,
      },
    ],
  },
  {
    labelKey: "nav.group.engine" satisfies MessageKey,
    items: [
      {
        key: "keys",
        labelKey: "nav.keys" satisfies MessageKey,
        Icon: KeyIcon,
        Pane: KeysSettings,
        rows: true,
      },
      {
        key: "models",
        labelKey: "nav.models" satisfies MessageKey,
        Icon: ModelIcon,
        Pane: ModelSettings,
        rows: false,
      },
      {
        key: "banzhuan",
        labelKey: "nav.coprocessor" satisfies MessageKey,
        Icon: ChipIcon,
        Pane: BanzhuanSettings,
        rows: true,
      },
    ],
  },
] as const;
// Explicit spread, not GROUPS.flatMap: flatMap widens the `as const` tuples
// to a plain array, losing both the literal `key` union and the guaranteed
// non-empty [0] that the section fallback below relies on.
const SECTIONS = [
  ...GROUPS[0].items,
  ...GROUPS[1].items,
  ...GROUPS[2].items,
] as const;
type Section = (typeof SECTIONS)[number]["key"];

/**
 * The Settings modal: a frosted full-window backdrop + a centered card with a
 * left section nav and a right content pane. Opened by the sidebar-foot Settings
 * button. Closes on Escape, an outside click, and the X. Focus moves into the
 * card on open and returns to the trigger on close. The nav is GROUPED —
 * 通用 (Language, Window, Update), 黑塔 (Voice, Dream, Flow), 引擎 (API keys,
 * Models, Coprocessor)
 * (SPEC 2026-06-23 settings-modal; regrouped per user feedback 2026-07-06).
 */
export function SettingsModal({
  open,
  onClose,
}: SettingsModalProps): JSX.Element | null {
  const t = useT();
  const { bridge } = useHertaBridge();
  // Prime the panes' last-known values (settings-snapshot.ts): once when the
  // app starts — this component is mounted, closed, from launch — and again
  // on every open, so each pane's FIRST frame shows the stored state instead
  // of a default it corrects a few frames later (owner 2026-09-18). A pane
  // mounts on a nav click, which no hand makes before these reads answer.
  useEffect(() => {
    primeSettings(bridge);
  }, [bridge]);
  useEffect(() => {
    if (open) primeSettings(bridge);
  }, [open, bridge]);
  const [mounted, setMounted] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [section, setSection] = useState<Section>("voice");
  const active = SECTIONS.find((s) => s.key === section) ?? SECTIONS[0];
  const cardRef = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<HTMLElement | null>(null);
  // True while THIS open has taken focus, so the restore below runs only on
  // a real open→close — never on the initial mount (which would otherwise
  // focus the sidebar Settings button on app launch), and once per close.
  const focusTaken = useRef(false);

  // Mount on open; keep mounted through the exit animation, then unmount.
  useEffect(() => {
    if (open) {
      setMounted(true);
      setLeaving(false);
      return;
    }
    if (mounted) {
      setLeaving(true);
      const t = setTimeout(() => {
        setMounted(false);
        setLeaving(false);
      }, EXIT_MS);
      return () => clearTimeout(t);
    }
  }, [open, mounted]);

  // Every open starts on the first section — never remember the last-viewed
  // one (the component stays mounted while closed, so `section` would otherwise
  // persist). useLayoutEffect resets it before paint, so even reopening during
  // the close animation (still mounted) shows the first section with no flash.
  useLayoutEffect(() => {
    if (open) setSection(SECTIONS[0].key);
  }, [open]);

  // Focus the card on open; restore focus to the trigger on close — falling
  // back to the sidebar Settings button if the prior focus was lost to <body>.
  //
  // Keyed on `mounted` as well as `open`: from the closed state the card
  // does not exist in the flush that sees `open` — the mount effect above
  // only schedules it, and `if (!mounted) return null` renders nothing — so
  // a focus keyed on `open` alone found no card, the trap never engaged, and
  // Tab walked the workspace behind the backdrop (UX review 2026-09-22,
  // item 10). The restore is gated on `focusTaken`, so it never fires on the
  // initial mount and fires once per close.
  useEffect(() => {
    if (open && mounted && !focusTaken.current) {
      focusTaken.current = true;
      prevFocus.current = document.activeElement as HTMLElement | null;
      // No scroll on either hand-over: the card animates in, and what held
      // focus before may sit in a part of the window that is sliding.
      cardRef.current?.focus({ preventScroll: true });
    } else if (!open && focusTaken.current) {
      focusTaken.current = false;
      const prev = prevFocus.current;
      if (prev && prev !== document.body && document.contains(prev)) {
        prev.focus?.({ preventScroll: true });
      } else {
        document
          .querySelector<HTMLElement>(".sidebar-settings")
          ?.focus?.({ preventScroll: true });
      }
    }
  }, [open, mounted]);

  // Overlay-stack registration: only the TOPMOST overlay owns Escape, so
  // closing Settings can never also feed the keypress to the approval panel
  // (which treats Escape as DENY) behind the backdrop.
  const isTop = useModalOverlay("settings", open, OVERLAY_Z.settings);
  const mac = useMacKeys();
  /** Whether Settings was the topmost overlay when the current press began.
   *  A ref, not the effect's own variable: the press that closes a dialog
   *  above re-runs the effect mid-press, and the answer must survive it. */
  const pressOnTop = useRef(true);

  // Escape (close) + Tab (focus trap) + outside-click close, only while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        if (!isTop) return; // a higher overlay (e.g. a card menu) owns Escape
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || cardRef.current === null) return;
      // Keep Tab within the modal (aria-modal makes the background inert for AT;
      // this stops sighted keyboard focus from escaping behind the backdrop).
      // Disabled elements are skipped: focus() on a disabled control silently
      // no-ops, which would let Tab fall through the trap.
      const f = Array.from(
        cardRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !(el as HTMLButtonElement).disabled);
      if (f.length === 0) return;
      const first = f[0];
      const last = f[f.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === cardRef.current)) {
        e.preventDefault();
        // focus-scrolls: Tab navigation — the control must come into view.
        last?.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        // focus-scrolls: Tab navigation — the control must come into view.
        first?.focus();
      }
    };
    const onDown = (e: MouseEvent): void => {
      // App chrome is not "outside the modal" (audit 2026-07-24, M1). The
      // caption buttons live at z-4000 OUTSIDE `.app`'s stacking context, so
      // they are the only thing clickable over an open modal — by design —
      // and minimizing/maximizing the window read as a dismiss-click.
      if ((e.target as Element | null)?.closest?.(".window-controls")) return;
      // A dialog above Settings (the cheat sheet its nav foot opens) owns
      // its own clicks: a press there — inside it, or on its backdrop, which
      // closes it — is not a dismiss of Settings. Decided by who was on top
      // when the press BEGAN (`onPress`, capture phase): the sheet's close
      // lands in React before the press reaches the document, so by then
      // Settings is on top again and the backdrop press read as outside it
      // (owner 2026-10-21: both closed).
      if (!pressOnTop.current) return;
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onPress = (): void => {
      pressOnTop.current = topOverlay() === "settings";
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPress, { capture: true });
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPress, { capture: true });
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, onClose, isTop]);

  if (!mounted) return null;

  return (
    <div className={`scrim settings-backdrop${leaving ? " is-out" : ""}`}>
      <div
        ref={cardRef}
        className="dialog settings-card"
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.dialogAria")}
        tabIndex={-1}
      >
        <nav className="settings-nav" aria-label={t("settings.sectionsAria")}>
          {/* The list keeps its block layout (its labels' margins collapse as
              before); the nav around it is a column, so the shortcuts row
              below rests at its foot. */}
          <div className="settings-nav-list">
            <p className="settings-nav-eyebrow">{t("settings.eyebrow")}</p>
            {GROUPS.map((g) => (
              <Fragment key={g.labelKey}>
                <p className="settings-nav-group-label">{t(g.labelKey)}</p>
                {g.items.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className={`settings-nav-item${section === s.key ? " is-active" : ""}`}
                    aria-current={section === s.key}
                    onClick={() => setSection(s.key)}
                  >
                    <s.Icon />
                    <span>{t(s.labelKey)}</span>
                  </button>
                ))}
              </Fragment>
            ))}
          </div>
          {/* Where the cheat sheet can be found (owner 2026-10-21, option A of
              the mockup): a quiet row at the nav's foot, seen from every
              section; a press opens the sheet over Settings (ADR 0082
              amendment 2026-10-21). */}
          <button
            type="button"
            className="settings-nav-foot"
            aria-keyshortcuts={mac ? "Meta+/" : "Control+/"}
            onClick={() => runShortcut("showShortcuts")}
          >
            <span>{t("settings.shortcuts")}</span>
            <KeyCaps id="showShortcuts" decorative />
          </button>
        </nav>
        <div className={`settings-content${active.rows ? " has-rows" : ""}`}>
          <IconButton
            className="settings-close"
            label={t("settings.closeAria")}
            onClick={onClose}
          >
            <CloseIcon />
          </IconButton>
          <h2 className="settings-section-title">{t(active.labelKey)}</h2>
          <active.Pane />
        </div>
      </div>
    </div>
  );
}
