import type { AutoReviewState } from "@herta/app-server";
import { useCallback, useEffect, useRef, useState } from "react";
import agentDevice from "../../assets/agent_device.png";
import agentDeviceNight from "../../assets/agent_device_night.png";
import frostDay from "../../assets/agent_frost.webp";
import frostNight from "../../assets/agent_frost_night.webp";
import agentShadow from "../../assets/agent_shadow.png";
import { useHertaBridge } from "../../context/HertaBridgeContext.js";
import { useDeviceState } from "../../hooks/useDeviceState.js";
import { useDisconnected } from "../../hooks/useDisconnected.js";
import {
  type ResolvedTheme,
  useResolvedTheme,
} from "../../hooks/useResolvedTheme.js";
import { useSessionScoped } from "../../hooks/useSessionScoped.js";
import {
  shallowEqualObjects,
  useSessionSelector,
} from "../../hooks/useSessionSelector.js";
import { useT } from "../../i18n/LocaleProvider.js";
import { afterLaunch } from "../../lib/launch-gate.js";
import {
  MEMORY_TAB_PATH,
  useFileViewerOpen,
  useRailParked,
} from "../FileViewer/file-viewer-context.js";
import { useRoomCovered } from "../Room/room-store.js";
import { CardMenu } from "./CardMenu.js";
import { DeviceGlow } from "./DeviceGlow.js";
import { detectDeviceScenePath } from "./device-scene/capability.js";
import { DeviceScene } from "./device-scene/DeviceScene.js";
import {
  loadDeviceScenePref,
  useDeviceScenePref,
} from "./device-scene/device-scene-prefs.js";
import { readFrost, writeFrost } from "./device-scene/frost-store.js";
import { useIdleMount } from "./device-scene/use-idle-mount.js";
import { DEVICE_STATE_KEY } from "./device-state.js";
import { setRailCardHidden } from "./rail-cards.js";
import { useDragToLift } from "./useDragToLift.js";

/** What the card shows for its device (ADR 0057 §2.13): `pending` — a
 *  scene is expected and not yet drawn, the flat art through frosted
 *  glass; `live` — the 3D scene; `flat` — the flat renders. */
type SceneState = "pending" | "live" | "flat";
/** How long a pending card waits for the scene's first frame before it
 *  shows the flat art instead. The build is ~14 s on the slowest machine
 *  measured (assets, an asynchronous shader compile, a quiet moment). */
export const SCENE_PATIENCE_MS = 30_000;

/** The glass before the scene has ever left a picture of itself (§2.13,
 *  owner 2026-09-07: "the frost should use our previous rendered images,
 *  not the device-only one"): the whole scene at the card's own framing,
 *  rendered by the art export per theme (`agent_frost*.webp`). A launch
 *  that has shown the scene keeps the scene's own last picture instead. */
const DEFAULT_FROST: Record<ResolvedTheme, string> = {
  light: frostDay,
  dark: frostNight,
};

export function DeviceCard(
  props: {
    /** Hidden from its ⋯ menu (owner 2026-12-04): sliding out before it
     *  unmounts — the rail's card slide. */
    readonly hiding?: boolean;
    /** Mounted again after being hidden: it slides in, where a first mount
     *  (the rail arriving) does not. */
    readonly returning?: boolean;
  } = {},
): JSX.Element {
  const t = useT();
  const state = useDeviceState();
  // Select only the three snapshot fields this card reads, shallow-compared, so
  // streaming deltas (which don't touch these) don't re-render the device card.
  const snap = useSessionSelector(
    (s) => ({
      sessionId: s.sessionId,
      backendWorkspace: s.backendWorkspace,
      backendWorkspaceIsDefault: s.backendWorkspaceIsDefault,
    }),
    shallowEqualObjects,
  );
  const { bridge } = useHertaBridge();
  // While disconnected the rail is off-screen but mounted — same gate the
  // aura uses to keep its shader loop from rendering over the connect screen.
  // The docked file viewer parks the rail the same way (ADR 0050 §4), so
  // the glow loop stops for as long as the panel stays open.
  const disconnected = useDisconnected();
  const railParked = useRailParked();
  const paused = disconnected || railParked;
  // Easter egg: a successful upward lift may play a voice clip. The active
  // session owns the 50% roll + per-session hourly throttle (fire-and-forget).
  const { onMouseDown, transform, shadowStyle, liftPx } = useDragToLift({
    onSuccessfulLift: () => void bridge.maybePlayEasterEgg(),
  });
  // The 3D device (ADR 0057). Always wanted on the desktop where the GPU
  // allows it (§2.7 amended 2026-10-01: no setting); a bridge without the
  // surface (fakes, the website demo) keeps the card on its flat
  // renders. The scene mounts only while wanted; the flat stack stays in
  // the DOM underneath throughout and is what the card shows on any
  // fallback.
  //
  // What the card shows meanwhile (§2.13, owner 2026-09-07: "the card
  // slides out in 2D and then changes to 3D"): while a scene is EXPECTED —
  // the surface exists and the setting is on or not yet known — the flat
  // art shows through frosted glass (`data-scene="pending"`, an 8 px
  // blur, the lamp still breathing) and on the scene's first frame the
  // glass clears into the 3D (a 700 ms focus cross-fade, surfaces/rail.css);
  // the flat art itself appears only when the scene will not come
  // (setting off, no GPU path, a failure) or has not come within
  // SCENE_PATIENCE_MS.
  const theme = useResolvedTheme();
  const scenePref = useDeviceScenePref();
  // Whether the pref read has answered: a read that settled on `null`
  // failed, and a scene it cannot want is not one to wait for.
  const [prefSettled, setPrefSettled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void loadDeviceScenePref(bridge).then(() => {
      if (!cancelled) setPrefSettled(true);
    });
    return () => {
      cancelled = true;
    };
  }, [bridge]);
  // The desktop draws the scene; fakes and the website demo omit the
  // surface and keep the flat art. No setting since 2026-10-01 (ADR 0057
  // §2.7 amended): the GPU path below decides the rest.
  const sceneSupported = bridge.getDeviceScene !== undefined;
  // The GPU path, asked at mount (2026-09-10) rather than when the scene
  // mounts: a machine with no path — a remote desktop, a VM, a software
  // rasterizer — used to show the frosted picture for the idle gate's
  // seconds and then cut hard to the flat art, on every launch. Knowing
  // early, the card is flat from the first answer with no glass in
  // between. Asked with an adapter alone (M-opening-3): the full probe's
  // device held the GPU process ~0.25 s in the middle of the opening; the
  // scene's own build, after the opening, makes that probe.
  const [gpuPath, setGpuPath] = useState<"unknown" | "some" | "none">(
    "unknown",
  );
  useEffect(() => {
    if (!sceneSupported) return;
    let cancelled = false;
    // After the opening is playing, as the glow's setup waits: where no
    // WebGPU adapter answers (Linux, a software surface) the probe falls
    // through to a WebGL2 context, a GPU-process round trip the opening's
    // first frame would otherwise share (review 2026-09-30).
    const cancelGate = afterLaunch("opening", () => {
      detectDeviceScenePath().then(
        (some) => {
          if (!cancelled) setGpuPath(some ? "some" : "none");
        },
        () => {
          if (!cancelled) setGpuPath("none");
        },
      );
    });
    return () => {
      cancelGate();
      cancelled = true;
    };
  }, [sceneSupported]);
  const sceneExpected =
    sceneSupported &&
    scenePref !== false &&
    !(prefSettled && scenePref === null) &&
    gpuPath !== "none";
  const wantScene = scenePref === true && gpuPath !== "none";
  // The scene is heavy to start (three.js chunk, assets, transcoder
  // workers, a synchronous first frame): it mounts after the boot has
  // settled and in an idle slot, never in the boot's way (§2.9).
  const mountScene = useIdleMount(wantScene);
  const [sceneState, setSceneState] = useState<SceneState>(() =>
    sceneExpected ? "pending" : "flat",
  );
  // Each wait for a scene gets its own patience: the first build's, and
  // each rebuild's after a lost context.
  const [waits, setWaits] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `waits` restarts the patience
  useEffect(() => {
    if (!sceneExpected) {
      setSceneState("flat");
      return;
    }
    setSceneState((s) => (s === "live" ? s : "pending"));
    const patience = setTimeout(() => {
      setSceneState((s) => (s === "pending" ? "flat" : s));
    }, SCENE_PATIENCE_MS);
    return () => clearTimeout(patience);
  }, [sceneExpected, waits]);
  const onSceneLive = useCallback((live: boolean) => {
    setSceneState(live ? "live" : "flat");
  }, []);
  // A lost scene being rebuilt: back behind the glass, not the flat art.
  const onScenePending = useCallback(() => {
    setSceneState("pending");
    setWaits((n) => n + 1);
  }, []);
  // One GPU scene draws at a time (ADR 0090 §3): while the room covers the
  // app the card's scene is unmounted, and on return it is built again
  // behind the glass, as a lost scene is.
  const roomCovered = useRoomCovered();
  const wasCovered = useRef(roomCovered);
  useEffect(() => {
    const was = wasCovered.current;
    wasCovered.current = roomCovered;
    if (was && !roomCovered && mountScene) onScenePending();
  }, [roomCovered, mountScene, onScenePending]);
  // The frosted-glass picture is the scene's OWN last rendering, kept per
  // theme across launches (frost-store.ts), and the bundled rendering of
  // the scene until one exists — never the flat art, which is the device
  // alone (§2.14) and would clear into a room.
  const [frost, setFrost] = useState<string>(
    () => readFrost(theme) ?? DEFAULT_FROST[theme],
  );
  useEffect(() => {
    setFrost(readFrost(theme) ?? DEFAULT_FROST[theme]);
  }, [theme]);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const onSnapshot = useCallback((dataUrl: string) => {
    writeFrost(themeRef.current, dataUrl);
    setFrost(dataUrl);
  }, []);
  // Mounted while a scene is expected, flat included: a card that falls
  // back fades the glass out over the flat art (the CSS), where it used to
  // cut from one to the other (release review 2026-10-13).
  const frostShown = sceneExpected || sceneState !== "flat";
  // A workspace error belongs to the session it happened in — don't resurface
  // a stale one in the next session's menu. (This hand-written reset is what
  // `useSessionScoped` generalizes; migrated 2026-07-24.)
  const [wsError, setWsError] = useSessionScoped<string | null>(null);
  // In-flight guard: rapid re-clicks queued a second OS folder dialog.
  const picking = useRef(false);
  const handleSet = async () => {
    if (snap.sessionId === null) return; // no session → nothing to set; don't open the dialog
    if (picking.current) return;
    picking.current = true;
    try {
      const picked = await bridge.pickWorkspace();
      if (picked !== null) {
        const res = await bridge.setWorkspace(snap.sessionId, picked);
        if (!res.ok) setWsError(res.message ?? t("card.workspaceSetError"));
        else setWsError(null);
      }
    } finally {
      picking.current = false;
    }
  };
  // Automatic review (ADR 0075, which replaced workspace trust). The DATA
  // lives here — CardMenu is presentational (its own tests render it with no
  // bridge provider) — refreshed on every menu OPEN, and the row is omitted
  // when the bridge has no surface for it (fakes / the website demo).
  const reviewSupported = bridge.getAutoReview !== undefined;
  const [review, setReview] = useSessionScoped<AutoReviewState | null>(null);
  const refreshReview = (): void => {
    if (!reviewSupported) return;
    void bridge.getAutoReview?.().then(
      (s) => setReview(s),
      () => {
        /* keep the last state — best-effort chrome */
      },
    );
  };
  const handleSetAutoReview = (on: boolean): void => {
    void bridge.setAutoReview?.(on).then(
      (s) => setReview(s),
      () => {
        /* unchanged — nothing was written */
      },
    );
  };
  // The menu's path opens the folder in the OS file manager (owner
  // 2026-10-08) — through the viewer's own jailed open, where `.` is the
  // workspace itself. Without that surface (the demo) the path stays text.
  const openSupported = bridge.openWorkspaceFile !== undefined;
  const handleOpenFolder = (): void => {
    if (snap.sessionId === null) return;
    const fail = (): void => setWsError(t("card.openFolderError"));
    void bridge.openWorkspaceFile?.(snap.sessionId, ".").then((ok) => {
      if (!ok) fail();
    }, fail);
  };
  // What 板砖 keeps of the folder (ADR 0077 amendment 2026-12-30): the menu
  // has its count, a viewer tab has the list. No row without the bridge's
  // surface or a viewer (the demo).
  const openFile = useFileViewerOpen();
  const memorySupported =
    bridge.readWorkspaceMemory !== undefined && openFile !== null;
  const [memoryCount, setMemoryCount] = useSessionScoped<number | undefined>(
    undefined,
  );
  const refreshMemory = (): void => {
    if (!memorySupported || snap.sessionId === null) return;
    void bridge.readWorkspaceMemory?.(snap.sessionId).then(
      (memory) => setMemoryCount(memory?.facts.length),
      () => setMemoryCount(undefined),
    );
  };
  const refreshMenu = (): void => {
    refreshReview();
    refreshMemory();
  };
  const handleReset = async () => {
    if (snap.sessionId === null) return;
    // Surface the refusal like its sibling above (audit 2026-07-24, M6):
    // main returns { ok:false, message:"a turn is in progress" } for exactly
    // this case, and discarding it meant 恢复默认 silently no-opped mid-turn —
    // the menu closed, nothing changed, and the user believed they had
    // reverted while 板砖 kept writing to the custom folder.
    const res = await bridge.resetWorkspace(snap.sessionId);
    if (!res.ok) setWsError(res.message ?? t("card.workspaceSetError"));
    else setWsError(null);
  };
  return (
    <section
      className={`device-card${frostShown ? " has-frost" : ""}${
        props.hiding === true ? " is-hiding" : ""
      }${props.returning === true ? " is-returning" : ""}`}
      data-state={state}
      data-scene={sceneState === "flat" ? undefined : sceneState}
      aria-label={t("device.ariaLabel", { state: t(DEVICE_STATE_KEY[state]) })}
    >
      {mountScene && !roomCovered && (
        <DeviceScene
          state={state}
          theme={theme}
          paused={paused}
          liftPx={liftPx}
          onLive={onSceneLive}
          onPending={onScenePending}
          onSnapshot={onSnapshot}
        />
      )}
      {frostShown && (
        <img
          className="device-frost"
          src={frost}
          alt=""
          aria-hidden="true"
          // A stored picture that will not decode (a truncated localStorage
          // value) would leave the glass empty over a hidden flat stack;
          // fall back to the bundled rendering.
          onError={() => setFrost(DEFAULT_FROST[themeRef.current])}
        />
      )}
      <CardMenu
        // One menu per session: a switch by keyboard or from the tray left
        // an open menu showing the new session with no review row — the
        // scoped data reset, and the refetch fires only
        // on the open edge (UX review 2026-09-22, item 11). The key closes
        // it with the session it described.
        key={snap.sessionId ?? "no-session"}
        cardKind="device"
        activeWorkspace={snap.backendWorkspace ?? undefined}
        isDefault={snap.backendWorkspaceIsDefault}
        onSetWorkspace={() => void handleSet()}
        onResetWorkspace={handleReset}
        onOpenWorkspace={
          openSupported && snap.sessionId !== null
            ? handleOpenFolder
            : undefined
        }
        errorText={wsError ?? undefined}
        review={reviewSupported && review !== null ? review : undefined}
        onSetAutoReview={handleSetAutoReview}
        onOpenMemory={
          memorySupported && snap.sessionId !== null
            ? () =>
                openFile?.(MEMORY_TAB_PATH, {
                  kind: "memory",
                  label: t("card.memory"),
                })
            : undefined
        }
        memoryCount={memoryCount}
        onOpen={refreshMenu}
        onHide={() => setRailCardHidden("device", true)}
      />
      <button
        type="button"
        className={`agent-preview${transform !== null ? " is-lifting" : ""}`}
        onMouseDown={onMouseDown}
        tabIndex={-1}
        aria-label={t("device.dragHint")}
      >
        {/* Shadow stays grounded — it does NOT lift. It only shrinks +
            fades (shadowStyle) as the device rises, anchored to the
            ground via transform-origin in CSS. */}
        <img
          className="agent-layer agent-shadow"
          src={agentShadow}
          alt=""
          style={shadowStyle}
        />
        {/* Lift group: the device body + its spill + ring rise together
            as one unit so the glow stays attached to the device. The
            spill/ring keep their own translate(-50%,…) centering and
            breathing animations; this parent transform composes on top. */}
        <div
          className="agent-lift-group"
          style={transform !== null ? { transform } : undefined}
        >
          {/* Day + night renders stacked; CSS shows one per data-theme (both
              stay loaded so a theme flip swaps without a decode flash). Both
              are the 3D device rendered at this framing with its ring UNLIT
              (ADR 0057 §2.14) — the DeviceGlow layer is the lamp. */}
          <img
            className="agent-layer agent-device-img agent-device-img--day"
            src={agentDevice}
            alt={t("device.aria")}
          />
          <img
            className="agent-layer agent-device-img agent-device-img--night"
            src={agentDeviceNight}
            alt=""
            aria-hidden="true"
          />
          {/* The glow loop also parks while the 3D scene owns the card: its
              canvas is hidden then, and the ring's light comes from the
              scene's own bake. */}
          <DeviceGlow state={state} paused={paused || sceneState === "live"} />
        </div>
      </button>
    </section>
  );
}
