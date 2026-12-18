import { type Ref, useEffect, useRef, useState } from "react";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useApprovalPending } from "../../hooks/useApprovalPending.js";
import { useDeviceState } from "../../hooks/useDeviceState.js";
import {
  shallowEqualObjects,
  useSessionSelector,
} from "../../hooks/useSessionSelector.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { isRepeatClick } from "../../lib/repeat-click.js";
import { runShortcut, useShortcut } from "../../lib/shortcut-registry.js";
import { RoomButton, useRoomButtonShown } from "../Room/RoomButton.js";
import { TitleText } from "../TitleText.js";
import { Tooltip } from "../Tooltip/Tooltip.js";
import { DEVICE_STATE_KEY, deviceLed } from "../UtilityRail/device-state.js";
import {
  setRailCardHidden,
  useRailCardHidden,
} from "../UtilityRail/rail-cards.js";
import { IconButton } from "../ui/index.js";
import {
  DeviceIcon,
  FlowRadioIcon,
  GlobeIcon,
  NewSessionIcon,
  PanelToggleIcon,
  RepoIcon,
  SearchIcon,
} from "./icons.js";

export interface TopBarProps {
  /** Current sidebar collapsed state — drives the toggle's aria-expanded. */
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  /** True while the session-search field is open — drives the active style. */
  readonly searchActive: boolean;
  readonly onToggleSearch: () => void;
  /** Forwarded to the search button so the parent can return focus to it
   *  when the search field closes. */
  readonly searchButtonRef?: Ref<HTMLButtonElement>;
  /** Flow's button (ADR 0084 §2), beside the browser's; absent where the
   *  bridge has no Flow. */
  readonly flow?: {
    readonly open: boolean;
    readonly unread: boolean;
    /** An issue is being gathered right now. */
    readonly gathering: boolean;
  };
}

/**
 * The persistent full-width control strip at the top of the app card. Holds
 * the panel-toggle, search, and new-session buttons, followed by the active
 * session's title (typewriter reveal via TitleText). Because it spans both
 * grid columns and lives outside the collapsing sidebar, its controls stay
 * visible when the sidebar is collapsed (no floating overlay). The bar itself
 * is a window drag region; only the buttons opt out via CSS so they stay
 * clickable.
 */
/** The hidden device card's icon (owner 2026-12-04): its ring is the
 *  device's lamp, in the colour and breath the card would show, and its tip
 *  names the state. Its own component, so the device's state is read only
 *  while the card is hidden. */
function HiddenDeviceButton(): JSX.Element {
  const t = useT();
  const state = useDeviceState();
  const name = t(DEVICE_STATE_KEY[state]);
  return (
    <Tooltip label={t("topbar.showDevice")} sub={name} align="end">
      <IconButton
        className="sidebar-header-icon rail-card-icon"
        label={t("topbar.showDeviceState", { state: name })}
        data-state={state}
        onClick={() => setRailCardHidden("device", false)}
      >
        <DeviceIcon led={deviceLed(state)} />
      </IconButton>
    </Tooltip>
  );
}

export function TopBar(props: TopBarProps): JSX.Element {
  const t = useT();
  const { bridge } = useHertaBridge();
  const gatePending = useApprovalPending();
  // Double-click guard: createSession has no server-side idempotency, so two
  // rapid clicks created two sessions (racing opening voices + an orphaned
  // empty card). Latched until the create IPC settles.
  const creating = useRef(false);
  // Mid-turn guard (2026-07-12): creating a session closes — and INTERRUPTS
  // — the active one, same destructiveness as a sidebar switch, so the same
  // two-step applies: the first click mid-turn ARMS (the tooltip carries the
  // warning, the icon tints), a second click within the window proceeds.
  // Auto-disarms on the timer or when the turn ends.
  const NEW_ARM_RESET_MS = 4000;
  /** A key press this soon after the arm is not its confirm. */
  const NEW_CONFIRM_MIN_MS = 400;
  const newArmedAt = useRef(0);
  const turnInFlight = useSessionSelector((s) => s.status !== "idle");
  const [newArmed, setNewArmed] = useState(false);
  const newArmTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (newArmTimer.current !== null)
        window.clearTimeout(newArmTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (turnInFlight) return;
    if (newArmTimer.current !== null) {
      window.clearTimeout(newArmTimer.current);
      newArmTimer.current = null;
    }
    setNewArmed(false);
  }, [turnInFlight]);
  const armNew = (): void => {
    newArmedAt.current = Date.now();
    setNewArmed(true);
    if (newArmTimer.current !== null) window.clearTimeout(newArmTimer.current);
    newArmTimer.current = window.setTimeout(() => {
      newArmTimer.current = null;
      setNewArmed(false);
    }, NEW_ARM_RESET_MS);
  };
  /** The button's press, and Ctrl/⌘+N's (ADR 0082): the same guards. */
  const newSession = (): void => {
    if (creating.current || gatePending) return;
    if (turnInFlight && !newArmed) {
      armNew();
      return;
    }
    if (newArmTimer.current !== null) {
      window.clearTimeout(newArmTimer.current);
      newArmTimer.current = null;
    }
    setNewArmed(false);
    creating.current = true;
    // A failed create answers null (main points the window at whatever the
    // host has open); a rejected invoke is caught so it never surfaces as
    // an unhandled rejection.
    void bridge
      .createSession({})
      .catch(() => null)
      .finally(() => {
        creating.current = false;
      });
  };
  useShortcut("newSession", () => {
    // A second Ctrl+N hard on the first — a bounce, a "did it take?" press —
    // is not the arm's confirm: it interrupted the reply the arm protects.
    // The button refuses its double-click the same way (UX review
    // 2026-09-22, item 3; release review 2026-10-22).
    if (newArmed && Date.now() - newArmedAt.current < NEW_CONFIRM_MIN_MS)
      return true;
    newSession();
    return true;
  });
  // A tray "New Chat" was refused mid-turn (2026-07-13): main fronted the
  // window and signalled the refusal — arm the icon the way a first direct
  // click would, so the refusal explains itself here too.
  const navNewSeq = useSessionSelector((s) =>
    s.navBlock !== null && s.navBlock.target === null ? s.navBlock.seq : 0,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: seq is the trigger; the guards are read fresh
  useEffect(() => {
    if (navNewSeq === 0) return;
    if (gatePending || !turnInFlight) return;
    armNew();
  }, [navNewSeq]);
  // Deliberately NOT deriveTitle(record): the title must not echo the user's
  // first message. It shows the placeholder until the generated title lands,
  // then types it in. Selector-based so the bar doesn't re-render per delta.
  const { title, titleAnimate, sessionId } = useSessionSelector(
    (s) => ({
      title: s.title,
      titleAnimate: s.titleAnimate,
      sessionId: s.sessionId,
    }),
    shallowEqualObjects,
  );
  // A rail card the Trailblazer hid stands here as an icon, and only then:
  // a click brings the card back and the icon leaves (owner 2026-12-04).
  // The repository's only while the workspace is one — there is a card to
  // bring back.
  const isRepo = useSessionSelector((s) => s.repo !== null);
  const deviceHidden = useRailCardHidden("device") && sessionId !== null;
  const repoHidden = useRailCardHidden("repo") && sessionId !== null && isRepo;
  // The room's button (ADR 0090 §6): last, after Flow's, where offered.
  const roomShown = useRoomButtonShown();
  return (
    <div className="topbar" data-testid="topbar">
      <Tooltip
        label={t("topbar.toggleSidebar")}
        keys="toggleSidebar"
        align="start"
      >
        <IconButton
          className="sidebar-header-icon"
          label={t("topbar.toggleSidebar")}
          aria-expanded={!props.collapsed}
          onClick={props.onToggleCollapse}
        >
          <PanelToggleIcon />
        </IconButton>
      </Tooltip>
      <Tooltip label={t("topbar.search")} keys="searchSessions" align="start">
        <IconButton
          ref={props.searchButtonRef}
          on={props.searchActive}
          className={`sidebar-header-icon${props.searchActive ? " is-active" : ""}`}
          label={t("topbar.search")}
          onClick={props.onToggleSearch}
        >
          <SearchIcon />
        </IconButton>
      </Tooltip>
      <Tooltip
        label={
          gatePending
            ? t("topbar.resolveApprovalFirst")
            : newArmed
              ? t("session.switchInterrupts")
              : t("topbar.newSession")
        }
        keys="newSession"
        align="start"
      >
        <IconButton
          className={`sidebar-header-icon${newArmed ? " is-armed" : ""}`}
          label={t("topbar.newSession")}
          disabled={gatePending}
          onClick={(e) => {
            // The second click of a double-click is never the arm's confirm:
            // it interrupted the reply the arm exists to protect (UX review
            // 2026-09-22, item 3). A fresh click after the tint confirms.
            if (isRepeatClick(e)) return;
            newSession();
          }}
        >
          <NewSessionIcon />
        </IconButton>
      </Tooltip>
      {/* The active session's title. Rendered ONLY when there is a session —
          on the connect screen (no session) the bar shows just the controls and
          must never show an "Untitled" placeholder, which used to leak in when
          the sidebar was collapsed (user 2026-06-20). With a session it fades out
          while the sidebar is open (the title is already visible there as the
          highlighted card) and fades back in when the sidebar collapses (user
          2026-06-14). Pure visual fade (opacity); the h1 stays a navigable
          heading for screen readers. */}
      {sessionId !== null && (
        <h1 className={`topbar-title${props.collapsed ? "" : " is-tucked"}`}>
          <TitleText
            text={title ?? t("session.untitled")}
            placeholder={t("session.untitled")}
            animate={titleAnimate && title !== null}
          />
        </h1>
      )}
      {/* The browser's page tab (ADR 0083 §2; owner's pick B: on the right).
          Windows and Linux end the bar before OUR caption buttons, so it sits
          just left of them; macOS has its lights on the left and no buttons
          here, so the bar runs to the window's edge (`.app.is-mac .topbar`).
          A session's page: shown only with one open, on the desktop. */}
      {(props.flow !== undefined ||
        roomShown ||
        deviceHidden ||
        repoHidden ||
        (sessionId !== null && bridge.pageShow !== undefined)) && (
        <span className="topbar-spacer" />
      )}
      {deviceHidden && <HiddenDeviceButton />}
      {repoHidden && (
        <Tooltip label={t("topbar.showRepo")} align="end">
          <IconButton
            className="sidebar-header-icon rail-card-icon"
            label={t("topbar.showRepo")}
            onClick={() => setRailCardHidden("repo", false)}
          >
            <RepoIcon />
          </IconButton>
        </Tooltip>
      )}
      {sessionId !== null && bridge.pageShow !== undefined && (
        <Tooltip
          label={t("shortcut.openBrowser")}
          keys="openBrowser"
          align="end"
        >
          <IconButton
            className="sidebar-header-icon"
            label={t("shortcut.openBrowser")}
            onClick={() => runShortcut("openBrowser")}
          >
            <GlobeIcon />
          </IconButton>
        </Tooltip>
      )}
      {props.flow !== undefined && (
        <Tooltip label={t("shortcut.openFlow")} keys="openFlow" align="end">
          <IconButton
            on={props.flow.open}
            className={`sidebar-header-icon flow-button${props.flow.open ? " is-active" : ""}`}
            label={t("shortcut.openFlow")}
            aria-pressed={props.flow.open}
            onClick={() => runShortcut("openFlow")}
          >
            <FlowRadioIcon
              state={
                props.flow.open
                  ? "rest"
                  : props.flow.gathering
                    ? "gathering"
                    : props.flow.unread
                      ? "ready"
                      : "rest"
              }
            />
            {props.flow.unread && !props.flow.open && (
              <i className="flow-button-dot" aria-hidden="true" />
            )}
          </IconButton>
        </Tooltip>
      )}
      <RoomButton />
    </div>
  );
}
