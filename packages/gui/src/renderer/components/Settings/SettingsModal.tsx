import { Fragment, useEffect, useLayoutEffect, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useUpdateReady } from "../../hooks/useUpdateReady.js";
import type { MessageKey } from "../../i18n/keys.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { OVERLAY_Z } from "../../lib/overlay-stack.js";
import { runShortcut } from "../../lib/shortcut-registry.js";
import { KeyCaps, useMacKeys } from "../common/KeyCaps.js";
import { FlowIcon } from "../Flow/FlowPanel.js";
import { ROOM_ICON_PATHS } from "../TopBar/icons.js";
import { Dialog, IconButton } from "../ui/index.js";
import { BackupSettings } from "./BackupSettings.js";
import { BanzhuanSettings } from "./BanzhuanSettings.js";
import { DreamSettings } from "./DreamSettings.js";
import { FlowSettings } from "./FlowSettings.js";
import { KeysSettings } from "./KeysSettings.js";
import { LanguageSettings } from "./LanguageSettings.js";
import { ModelSettings } from "./ModelSettings.js";
import { RoomSettingsPane } from "./RoomSettingsPane.js";
import { primeSettings } from "./settings-snapshot.js";
import { UpdateSettings } from "./UpdateSettings.js";
import { VoiceSettings } from "./VoiceSettings.js";
import { WindowSettings } from "./WindowSettings.js";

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

// 离屏 (ADR 0090 §11): the top bar's own drawing, a small monitor on its
// stand with the arrow that leaves it (`ROOM_ICON_PATHS`).
const RoomNavIcon = (): JSX.Element => (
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
    {ROOM_ICON_PATHS.map((d) => (
      <path key={d} d={d} />
    ))}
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

// 备份 (ADR 0097): a box with its lid, the sign of an archive.
const BackupIcon = (): JSX.Element => (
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
    <rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5" />
    <path d="M5 9v8.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" />
    <path d="M10 13h4" />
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
 * Every pane is one height and scrolls as a whole when it is taller (ADR
 * 0089 slice 6, owner 2026-12-04): there is no per-pane layout flag. The
 * `rows` flag and its `.has-rows` class, which let a pane's option rows
 * scroll in a box of their own, are gone.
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
      },
      {
        key: "window",
        labelKey: "nav.window" satisfies MessageKey,
        Icon: WindowIcon,
        Pane: WindowSettings,
      },
      {
        key: "update",
        labelKey: "nav.update" satisfies MessageKey,
        Icon: UpdateIcon,
        Pane: UpdateSettings,
      },
      {
        key: "backup",
        labelKey: "nav.backup" satisfies MessageKey,
        Icon: BackupIcon,
        Pane: BackupSettings,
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
      },
      {
        key: "dream",
        labelKey: "nav.dream" satisfies MessageKey,
        Icon: MoonIcon,
        Pane: DreamSettings,
      },
      {
        key: "flow",
        labelKey: "nav.flow" satisfies MessageKey,
        Icon: FlowIcon,
        Pane: FlowSettings,
      },
      {
        key: "room",
        labelKey: "nav.room" satisfies MessageKey,
        Icon: RoomNavIcon,
        Pane: RoomSettingsPane,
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
      },
      {
        key: "models",
        labelKey: "nav.models" satisfies MessageKey,
        Icon: ModelIcon,
        Pane: ModelSettings,
      },
      {
        key: "banzhuan",
        labelKey: "nav.coprocessor" satisfies MessageKey,
        Icon: ChipIcon,
        Pane: BanzhuanSettings,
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
 * button. Closes on Escape, an outside click, and the X; the shell
 * (`Dialog`) moves the focus into the card on open and back to the trigger
 * on close — the sidebar's Settings button when the trigger is gone. The
 * nav is GROUPED —
 * 通用 (Language, Window, Update, Backup), 黑塔 (Voice, Dream, Flow, 离屏),
 * 引擎 (API keys, Models, Coprocessor)
 * (SPEC 2026-06-23 settings-modal; regrouped per user feedback 2026-07-06).
 */
/** Where the focus goes back when what opened Settings is gone. */
function settingsButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".sidebar-settings");
}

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
  const [section, setSection] = useState<Section>("voice");
  const active = SECTIONS.find((s) => s.key === section) ?? SECTIONS[0];

  // Every open starts on the first section — never remember the last-viewed
  // one (the component stays mounted while closed, so `section` would otherwise
  // persist). useLayoutEffect resets it before paint, so even reopening during
  // the close animation (still mounted) shows the first section with no flash.
  useLayoutEffect(() => {
    if (open) setSection(SECTIONS[0].key);
  }, [open]);

  const mac = useMacKeys();
  const updateReady = useUpdateReady();

  // Stacking, Escape, the focus in and back, Tab, a press outside and the
  // exit are the shell's (`Dialog`, ADR 0089 slice 6). Only the dialog on
  // top answers Escape, so closing Settings never also feeds the key to the
  // approval panel (which treats Escape as DENY) behind the backdrop.
  return (
    <Dialog
      id="settings"
      z={OVERLAY_Z.settings}
      open={open}
      onDismiss={onClose}
      label={t("settings.dialogAria")}
      className="settings-card"
      scrimClassName="settings-backdrop"
      restoreFallback={settingsButton}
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
                  {s.key === "update" && updateReady && (
                    <i
                      className="update-dot"
                      role="img"
                      aria-label={t("update.waitingAria")}
                    />
                  )}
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
      <div className="settings-content">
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
    </Dialog>
  );
}
