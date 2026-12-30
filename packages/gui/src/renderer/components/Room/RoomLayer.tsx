import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ROOM_FRAME_ORIGIN,
  ROOM_FRAME_URL,
  ROOM_MESSAGE_TAG,
} from "../../../shared/room.js";
import { isInertKey } from "../../../shared/shortcuts.js";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useApprovalPending } from "../../hooks/useApprovalPending.js";
import { useReducedMotion } from "../../hooks/useReducedMotion.js";
import { useT } from "../../i18n/LocaleProvider.js";
import {
  OVERLAY_Z,
  overlayOpenAbove,
  subscribeOverlayStack,
  topOverlay,
  useModalOverlay,
} from "../../lib/overlay-stack.js";
import {
  runShortcut,
  takeEveryKey,
  useShortcut,
} from "../../lib/shortcut-registry.js";
import { afterMotion, DUR } from "../../styles/motion.js";
import { useVoicePlaying } from "../../voice/useVoicePlaying.js";
import { cx } from "../ui/cx.js";
import { RoomNote } from "./RoomNote.js";
import {
  ROOM_IDLE,
  ROOM_MOUNTED,
  ROOM_REVEALED,
  type RoomEffect,
  type RoomEvent,
  type RoomState,
  stepRoom,
} from "./room-machine.js";
import {
  readDoorMessage,
  readPortMessage,
  roomKeyAction,
} from "./room-messages.js";
import {
  refreshRoomDecision,
  roomOffered,
  setRoomSettings,
  useRoomOffer,
} from "./room-offer.js";
import { roomEdge, setRoomNote, setRoomPhase } from "./room-store.js";

/**
 * The room's layer (ADR 0090 §3, §6; amendment 2026-12-18, 4): the frame on
 * the room's scheme over the whole window, and the interface's side of its
 * handshake with main and the frame's door. The order itself is the pure
 * `stepRoom`; this component carries out what it says.
 *
 * Mounted inside the workbench, before the dialogs: Settings and the cheat
 * sheet open over the room. While its frame is revealed the room is an
 * overlay at level 45, the app under it is inert, and a strip along the top
 * edge moves the window (the window's own buttons come after it, in
 * `App.tsx`).
 */

/** How the interface reaches the framed page: tests give their own. */
export interface RoomFrameTransport {
  post(message: Record<string, unknown>, transfer?: unknown[]): void;
}

export type RoomTransportFor = (
  frame: () => HTMLIFrameElement | null,
) => RoomFrameTransport;

const frameTransport: RoomTransportFor = (frame) => ({
  post(message, transfer) {
    // To the room's origin alone: a frame navigated anywhere else gets
    // nothing (main refuses such a navigation too).
    frame()?.contentWindow?.postMessage(
      message,
      ROOM_FRAME_ORIGIN,
      (transfer ?? []) as Transferable[],
    );
  },
});

/** The clock of the watch and the pings. */
const TICK_MS = 250;

/** What stays reachable while the room covers the app: the room itself
 *  and every dialog (Settings, the cheat sheet, the key prompt). */
const KEEP = ".room-layer, .room-drag, .scrim";

/** An overlay other than the room itself is open. */
const otherOverlayOpen = (): boolean => overlayOpenAbove(-1, ["room"]);

/** Whether the page counts as hidden, kept current. */
function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const read = (): void => setHidden(document.hidden);
    document.addEventListener("visibilitychange", read);
    read();
    return () => document.removeEventListener("visibilitychange", read);
  }, []);
  return hidden;
}

export function RoomLayer(props: {
  readonly transport?: RoomTransportFor;
}): JSX.Element | null {
  const t = useT();
  const { bridge } = useHertaBridge();
  const offer = useRoomOffer();
  const approvalPending = useApprovalPending();
  const reduced = useReducedMotion();
  const voicePlaying = useVoicePlaying();
  const pageHidden = usePageHidden();
  const overlayOpen = useSyncExternalStore(
    subscribeOverlayStack,
    otherOverlayOpen,
  );
  const mac = bridge.platform === "darwin";
  const howId = useId();

  const [state, setState] = useState<RoomState>(ROOM_IDLE);
  const stateRef = useRef<RoomState>(ROOM_IDLE);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  /** What had the focus when the frame was revealed. */
  const opener = useRef<HTMLElement | null>(null);
  const restorePending = useRef(false);

  const latest = useRef({ bridge, offer, approvalPending, reduced });
  latest.current = { bridge, offer, approvalPending, reduced };
  const transportFor = props.transport ?? frameTransport;
  const transport = useRef<RoomFrameTransport | null>(null);
  if (transport.current === null)
    transport.current = transportFor(() => frameRef.current);

  const dispatchRef = useRef<(e: RoomEvent) => void>(() => undefined);

  const run = useCallback((fx: RoomEffect): void => {
    const { bridge: b, offer: o, reduced: r } = latest.current;
    const post = (m: Record<string, unknown>, transfer?: unknown[]): void =>
      transport.current?.post({ kind: ROOM_MESSAGE_TAG, ...m }, transfer);
    const dispatch = (e: RoomEvent): void => dispatchRef.current(e);
    switch (fx.do) {
      case "enter":
        void (b.roomEnter?.("hand") ?? Promise.resolve(false)).then(
          (ok) => dispatch({ type: "enter_answer", ok: ok === true }),
          () => dispatch({ type: "enter_answer", ok: false }),
        );
        return;
      case "door_hello":
        void (b.roomDoorHello?.() ?? Promise.resolve(false)).then(
          (ok) => dispatch({ type: "hello_answer", ok: ok === true }),
          () => dispatch({ type: "hello_answer", ok: false }),
        );
        return;
      case "pass_port":
        post({ t: "port" }, [fx.port]);
        return;
      case "answer":
        post({ t: "answer", id: fx.id, v: fx.v });
        return;
      case "send":
        post({ t: "msg", m: fx.m });
        return;
      case "ping":
        post({ t: "ping", n: fx.n });
        return;
      case "report":
        b.roomReport?.(fx.m);
        return;
      case "reveal": {
        const a = document.activeElement;
        opener.current =
          a instanceof HTMLElement && a !== document.body ? a : null;
        return;
      }
      case "go_next_frame": {
        // A frame, so the revealed picture is drawn before the move; the
        // timer too, for a window that draws no frame.
        const go = (): void => dispatch({ type: "go_due" });
        requestAnimationFrame(go);
        setTimeout(go, DUR.base);
        return;
      }
      case "fade":
        if (r) dispatch({ type: "fade_done" });
        else
          setTimeout(
            () => dispatch({ type: "fade_done" }),
            afterMotion(DUR.base),
          );
        return;
      case "breathe":
        if (o.settings?.knowsWayBack !== true)
          post({ t: "msg", m: { kind: "breathe", on: true } });
        return;
      case "remember_way_back":
        if (o.settings !== null && !o.settings.knowsWayBack)
          void setRoomSettings(b, { ...o.settings, knowsWayBack: true });
        return;
      case "show_shortcuts":
        runShortcut("showShortcuts");
        return;
      case "ask_leave":
        b.roomAskLeave?.();
        return;
      case "restore_focus":
        restorePending.current = true;
        return;
      // A visit has ended. A form that failed in it is not offered again in
      // this run: main's decision is read again, for the button, Settings
      // and the next entry.
      case "left":
        b.roomLeft?.();
        void refreshRoomDecision(b);
        return;
      case "dead":
        b.roomDead?.();
        void refreshRoomDecision(b);
        return;
      case "tell_failed":
        void refreshRoomDecision(b).then((now) => {
          // An approval refused the entry: its card is on screen. Or the
          // room was asked for again, or turned off, in the meantime.
          if (latest.current.approvalPending) return;
          if (stateRef.current.phase !== "idle") return;
          if (now.settings?.on !== true) return;
          setRoomNote({ shown: fx.shown, again: roomOffered(now) });
        });
        return;
    }
  }, []);

  const dispatch = useCallback(
    (e: RoomEvent): void => {
      const step = stepRoom(stateRef.current, e);
      stateRef.current = step.state;
      setState(step.state);
      for (const fx of step.effects) run(fx);
    },
    [run],
  );
  dispatchRef.current = dispatch;

  const mounted = ROOM_MOUNTED.has(state.phase);
  const revealed = ROOM_REVEALED.has(state.phase);
  const isTop = useModalOverlay("room", revealed, OVERLAY_Z.room);

  // What main cannot see of the interface (§7): standby waits on each,
  // reduced motion starts a room still, and a hidden page gets no room.
  // Said again whenever one changes; until the first word main starts no
  // standby.
  useEffect(() => {
    bridge.roomFacts?.({
      overlayOpen,
      voicePlaying,
      reducedMotion: reduced,
      pageHidden,
    });
  }, [bridge, overlayOpen, voicePlaying, reduced, pageHidden]);

  // What main asks.
  useEffect(
    () =>
      bridge.onRoom?.((e) => {
        if (e.type === "open") {
          const l = latest.current;
          dispatch({
            type: "open",
            open: {
              by: e.by,
              form: e.form,
              config: e.config,
              host: e.host,
              picture: e.picture,
            },
            // Standby's entry is main's own. The interface's facts may be
            // a moment newer than what main last heard.
            clear:
              roomOffered(l.offer) && !l.approvalPending && !otherOverlayOpen(),
          });
        } else if (e.type === "still")
          dispatch({ type: "still", on: e.on === true });
        else if (e.type === "scene")
          dispatch({
            type: "scene",
            do: e.do === "letgo" || e.do === "drop" ? e.do : "build",
          });
        else if (e.type === "play_back") dispatch({ type: "play_back" });
        else if (e.type === "glow") dispatch({ type: "glow" });
        else if (e.type === "cut")
          dispatch({ type: "cut", failed: e.failed === true });
        else if (e.type === "data_gone")
          dispatch({ type: "data_gone", code: e.code });
      }),
    [bridge, dispatch],
  );

  // What the frame's door says, and the port main posts to this window.
  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      const port = readPortMessage(e, window);
      if (port !== null) {
        dispatch({ type: "port", port });
        return;
      }
      const m = readDoorMessage(e, frameRef.current?.contentWindow ?? null);
      if (m === null) return;
      switch (m.t) {
        case "hello":
          dispatch({ type: "hello" });
          return;
        case "ask":
          dispatch({ type: "door_ask", id: m.id, what: m.what });
          return;
        case "room":
          dispatch({ type: "report", m: m.m });
          return;
        case "pong":
          dispatch({ type: "pong", n: m.n });
          return;
        case "key": {
          const action = roomKeyAction(m.key, mac);
          if (action !== null) dispatch({ type: "key", action });
          return;
        }
        case "edge":
          roomEdge(m.near, m.tap);
          return;
        case "press":
          bridge.roomPress?.();
          return;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [bridge, dispatch, mac]);

  // The watch's clock, while the frame is in the document.
  useEffect(() => {
    if (!mounted) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const ms = now - last;
      last = now;
      dispatch({ type: "tick", ms, hidden: document.hidden });
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [mounted, dispatch]);

  // Settings turned the room off: a room that is open closes with a cut.
  useEffect(() => {
    if (offer.settings?.on === false && stateRef.current.phase !== "idle")
      dispatch({ type: "off" });
  }, [offer.settings?.on, dispatch]);

  // The room's key: in from idle, back out from anywhere else.
  useShortcut(
    "toggleRoom",
    () => {
      if (stateRef.current.phase === "idle") {
        const l = latest.current;
        if (!roomOffered(l.offer) || l.approvalPending) return true;
        dispatch({ type: "ask" });
        return true;
      }
      dispatch({ type: "leave_asked" });
      return true;
    },
    offer.available,
  );

  // Escape while the room is on top and the focus is in the app's document
  // (the frame's own Escape is the engine page's report). By standby, any
  // key.
  useEffect(() => {
    if (!revealed) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || isInertKey(e)) return;
      if (topOverlay() !== "room") return;
      // Entered by standby, any key is the way back and goes no further.
      if (stateRef.current.open?.by === "standby") {
        e.preventDefault();
        e.stopPropagation();
        dispatch({ type: "leave_asked" });
        return;
      }
      if (e.key !== "Escape") return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      dispatch({ type: "leave_asked" });
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [revealed, dispatch]);

  // Entered by standby, every key is the room's while it is revealed: the
  // window's shortcut listener runs before the one above, and a shortcut
  // it ran would have used the key (§6: the key is not passed on).
  const byStandby = state.open?.by === "standby";
  useLayoutEffect(() => {
    if (!revealed || !byStandby) return;
    takeEveryKey(true);
    return () => takeEveryKey(false);
  }, [revealed, byStandby]);

  // The rest of the interface reads the phase; the covered app rests.
  useLayoutEffect(() => {
    setRoomPhase(state.phase, revealed);
  }, [state.phase, revealed]);
  useEffect(() => () => setRoomPhase("idle", false), []);

  // The app under the room is inert while the frame is revealed: every
  // child of the app's root but the room and the dialogs, which open over
  // it. A child that appears meanwhile is made inert too.
  useLayoutEffect(() => {
    if (!revealed) return;
    const root = layerRef.current?.parentElement;
    if (root === null || root === undefined) return;
    const made: HTMLElement[] = [];
    const cover = (el: Element): void => {
      if (!(el instanceof HTMLElement) || el.matches(KEEP) || el.inert) return;
      el.inert = true;
      made.push(el);
    };
    for (const el of Array.from(root.children)) cover(el);
    const watcher = new MutationObserver((records) => {
      for (const r of records)
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof Element) cover(n);
        }
    });
    watcher.observe(root, { childList: true });
    return () => {
      watcher.disconnect();
      for (const el of made) el.inert = false;
    };
  }, [revealed]);

  // The frame takes the focus when it is revealed, and again whenever the
  // room is the top overlay once more (Settings closed over it).
  useEffect(() => {
    if (revealed && isTop) frameRef.current?.focus({ preventScroll: true });
  }, [revealed, isTop]);

  // The frame is gone: the focus goes back to where it was, unless an
  // approval closed the room: the approval card takes it itself.
  useEffect(() => {
    if (mounted || !restorePending.current) return;
    restorePending.current = false;
    const back = opener.current;
    opener.current = null;
    if (latest.current.approvalPending) return;
    const a = document.activeElement;
    if (a !== null && a !== document.body) return;
    if (back?.isConnected === true) back.focus({ preventScroll: true });
  }, [mounted]);

  const note = offer.available ? <RoomNote /> : null;
  if (!mounted) return note;
  const fading = state.phase === "fading";
  return (
    <>
      {note}
      <div
        ref={layerRef}
        className={cx(
          "room-layer",
          revealed && "is-revealed",
          fading && "is-fading",
        )}
        role="dialog"
        aria-modal={revealed}
        aria-label={t("room.name")}
        aria-describedby={howId}
        aria-hidden={!revealed}
        data-testid="room-layer"
        data-phase={state.phase}
      >
        <p id={howId} className="room-how">
          {t("room.howToLeave")}
        </p>
        {/* The browser shows a frame's title as the system's own tip to a
            pointer that rests on it, and it rests there after every click
            on the room's button (owner 2026-12-22). The label names the
            frame for a screen reader just as well. */}
        {/* biome-ignore lint/a11y/useIframeTitle: aria-label names it; a title shows a tip */}
        <iframe
          key={state.visit}
          ref={frameRef}
          className="room-frame"
          src={ROOM_FRAME_URL}
          aria-label={t("room.name")}
          tabIndex={revealed ? 0 : -1}
        />
      </div>
      {revealed && isTop && (
        <div className="room-drag" aria-hidden="true" data-testid="room-drag" />
      )}
    </>
  );
}
