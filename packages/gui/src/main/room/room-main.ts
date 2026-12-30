import { freemem, totalmem } from "node:os";
import {
  app,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type ipcMain,
  MessageChannelMain,
  type MessagePortMain,
  powerMonitor,
  utilityProcess,
} from "electron";
import { EVT } from "../../preload/channels.js";
import type { AttentionRoom } from "../attention-electron.js";
import { ROOM_PAGE_ENGINE } from "./room-config.js";
import { startRoomDataHost } from "./room-data-host.js";
import type { RoomForm } from "./room-form.js";
import {
  isInterfaceReload,
  type RoomWindow,
  roomCoversApp,
  roomWindowState,
} from "./room-guard.js";
import { createRoomHost, type RoomHost } from "./room-host.js";
import {
  loadRoomNeeds,
  type RoomManifest,
  roomDataPresent,
} from "./room-install.js";
import { approvalsWaiting, registerRoomIpc } from "./room-ipc.js";
import {
  ROOM_SCENE_LIMITS,
  type RoomSceneLimits,
  type RoomScenePhase,
} from "./room-scene.js";
import type { RoomSettingsStore } from "./room-settings.js";
import type { StandbyMinutes } from "./room-standby.js";
import {
  createStandbyWatch,
  type StandbySample,
  type StandbyWatch,
} from "./room-standby-watch.js";

/**
 * The room's host joined to Electron (ADR 0090 §5). Everything that
 * decides is in `room-host.ts` and its rules, tested without Electron;
 * this module only hands them the window: its picture, its events, a
 * process for the data worker, and the channels to the interface.
 *
 * A room is mounted when the interface asks for one by hand
 * (`room:enter`), or when standby's watch enters by itself: every few
 * seconds it reads the machine (`powerMonitor`), the window and the
 * session and asks the rule (`room-standby-watch.ts`).
 */

/** JPEG quality of the app's picture for the monitor (ADR 0068 §26). */
const PICTURE_QUALITY = 80;
/** How often an open room looks at its minimised window's clock, and
 *  standby's watch at the machine. */
const TICK_MS = 5_000;

export interface RoomMainOptions {
  readonly win: BrowserWindow;
  /** The room's folder in the archive: the manifest, the code, the door. */
  readonly roomDir: string;
  /** The room's data, beside the archive. */
  readonly dataRoot: string;
  /** The data worker's bundled module (`room-data-worker?modulePath`). */
  readonly workerPath: string;
  /** The manifest once read; null when this build carries no room. */
  readonly manifest: Promise<RoomManifest | null>;
  readonly ipc: Pick<typeof ipcMain, "handle" | "removeHandler">;
  /** Settings: the highest form allowed, or "off". Read at every
   *  decision, so a change needs no restart. */
  readonly choice: () => RoomForm | "off";
  /** Settings → 离屏, for the interface's two settings channels. */
  readonly settings: Pick<RoomSettingsStore, "get" | "set">;
  /**
   * The lab's unseen run (`lab-unseen.ts`): the window is never shown,
   * and the host is told it is on screen. False in every other run.
   */
  readonly unseen: boolean;
  /** Settings: standby on (with the room), and its wait. Read at every
   *  sample. */
  readonly standby: () => {
    readonly enabled: boolean;
    readonly afterMinutes: StandbyMinutes;
  };
  /** A turn, with its run, is in flight in the active session. */
  readonly turnInFlight: () => boolean;
  /** The lab's unseen run: standby's clock runs this many times faster
   *  (`labStandbySpeed`). null in every other run. */
  readonly labStandbySpeed: number | null;
  /** The lab's unseen run: the touchable scene's let-go and memory line
   *  (`labSceneLimits`), each null where the app's own stands. */
  readonly labSceneLimits: {
    readonly letGoMs: number | null;
    readonly lineBytes: number | null;
  };
}

/**
 * What the memory line (§9) is read against: the working sets of every
 * process of the app, summed. The room's page has a process of its own,
 * but the GPU process draws the app and the room alike and the data worker
 * is one more, so the room's share is not one number; the line is set for
 * the whole app.
 */
function appWorkingSetBytes(): number | null {
  try {
    let kb = 0;
    for (const p of app.getAppMetrics()) kb += p.memory.workingSetSize;
    return kb > 0 ? kb * 1024 : null;
  } catch {
    return null;
  }
}

/** The notices ask it too, whether it covers the app (`AttentionRoom`). */
export interface RoomMain extends AttentionRoom {
  /**
   * What the session sends the interface passes through here: the overlay's
   * events and a session's reset say whether an approval waits.
   */
  sessionSent(
    channel: string,
    payload: unknown,
    waitingNow: () => boolean,
  ): void;
  /** The app's GPU process died (ADR 0090 §2). */
  gpuGone(): void;
  dispose(): void;
}

/** The window whose handlers are registered: the newest one's. */
let owner: symbol | null = null;

export function startRoomMain(opts: RoomMainOptions): RoomMain {
  const me = Symbol("room");
  const channels: string[] = [];
  const { win } = opts;
  const wc = win.webContents;
  const alive = (): boolean => !win.isDestroyed() && !wc.isDestroyed();
  let made: RoomHost | null = null;
  let watch: StandbyWatch | null = null;
  let disposed = false;

  // Standby's clock and the machine's idleness. In the lab's unseen run
  // the clock runs fast and the machine counts as left alone since the
  // app started or the room last closed (`lab-unseen.ts`).
  const speed = opts.unseen ? opts.labStandbySpeed : null;
  const startedAt = Date.now();
  const clock = (): number =>
    speed === null ? Date.now() : startedAt + (Date.now() - startedAt) * speed;
  let labIdleSince = clock();
  let labLast: StandbySample | null = null;
  let labScene: RoomScenePhase = "none";
  const lab = opts.unseen ? opts.labSceneLimits : null;
  const sceneLimits: RoomSceneLimits = {
    letGoMs: lab?.letGoMs ?? ROOM_SCENE_LIMITS.letGoMs,
    lineBytes: lab?.lineBytes ?? ROOM_SCENE_LIMITS.lineBytes,
  };

  const host: Promise<RoomHost | null> = (async () => {
    const manifest = await opts.manifest;
    if (manifest === null) return null;
    const needs = await loadRoomNeeds(opts.roomDir);
    if (needs === null || disposed) return null;
    made = createRoomHost<MessagePortMain>({
      platform: process.platform,
      totalMemoryBytes: totalmem(),
      freeMemoryBytes: freemem,
      needs,
      hostParams: manifest.hostParams ?? {},
      dataPresent: () => roomDataPresent(opts.dataRoot),
      choice: opts.choice,
      startData: (onGone) =>
        startRoomDataHost<MessagePortMain>({
          modulePath: opts.workerPath,
          roomDir: opts.roomDir,
          dataRoot: opts.dataRoot,
          pageEngine: ROOM_PAGE_ENGINE,
          fork: (modulePath, options) =>
            utilityProcess.fork(modulePath, [], options),
          makeChannel: () => new MessageChannelMain(),
          onGone,
          env: process.env,
        }),
      capture: async () => {
        if (!alive()) return null;
        const image = await wc.capturePage();
        if (image.isEmpty()) return null;
        return new Uint8Array(image.toJPEG(PICTURE_QUALITY));
      },
      send: (event) => {
        if (alive()) wc.send(EVT.room, event);
      },
      sendPort: (port) => {
        if (alive()) wc.postMessage(EVT.roomPort, null, [port]);
        else port.close();
      },
      now: () => Date.now(),
      today: () => new Date(),
      memoryBytes: appWorkingSetBytes,
      later: (ms, cb) => {
        setTimeout(cb, ms).unref();
      },
      sceneLimits,
    });
    made.window(windowState());
    const h = made;
    watch = createStandbyWatch({
      settings: opts.standby,
      offered: async () => (await h.decision()).form !== null,
      room: () => {
        const g = h.state();
        return {
          open: g.phase !== "closed",
          shownBy: g.phase === "shown" ? g.by : null,
          approvals: g.approvals,
          window: g.window,
        };
      },
      idleSeconds: () =>
        speed === null
          ? powerMonitor.getSystemIdleTime()
          : (clock() - labIdleSince) / 1000,
      focused: () => speed !== null || (alive() && win.isFocused()),
      locked: () => powerMonitor.getSystemIdleState(1) === "locked",
      // Polled: the battery's events are not on every system.
      onBattery: () => powerMonitor.isOnBatteryPower(),
      assistive: () => app.accessibilitySupportEnabled,
      turnInFlight: opts.turnInFlight,
      interfaceFacts: () => h.interfaceFacts(),
      enter: () => h.enter("standby"),
      rest: () => h.rest(),
      now: clock,
    });
    return made;
  })().catch(() => null);

  function sampleStandby(): void {
    const h = made;
    const w = watch;
    if (h === null || w === null) return;
    if (speed !== null && h.state().phase !== "closed") labIdleSince = clock();
    void w.sample().then(
      (result) => {
        // The lab's check reads why standby waits; no other run logs it.
        if (speed !== null && result !== labLast) {
          labLast = result;
          console.log(`[room-lab] standby ${result}`);
        }
      },
      () => undefined,
    );
  }

  function windowState(): RoomWindow {
    const destroyed = win.isDestroyed();
    return roomWindowState({
      destroyed,
      visible: !destroyed && win.isVisible(),
      minimized: !destroyed && win.isMinimized(),
      unseen: opts.unseen,
    });
  }
  const onWindow = (): void => made?.window(windowState());
  win.on("minimize", onWindow);
  win.on("restore", onWindow);
  win.on("hide", onWindow);
  win.on("show", onWindow);
  // The interface's page loading again takes the frame with it. The room's
  // own frame loading is a navigation in this window too, and is not one.
  const onNavigation = (nav: {
    readonly isMainFrame: boolean;
    readonly isSameDocument: boolean;
  }): void => {
    if (isInterfaceReload(nav)) made?.reload();
  };
  wc.on("did-start-navigation", onNavigation);
  // A locked screen or a sleeping machine has nobody looking: the room
  // closes at once and gives its process and memory back (§9).
  const onAway = (): void => made?.away();
  powerMonitor.on("lock-screen", onAway);
  powerMonitor.on("suspend", onAway);
  // The lab's unseen run says what the scene's keeper holds, with the
  // memory it was read against, so a check can follow it.
  function sayScene(): void {
    if (!opts.unseen || made === null) return;
    const phase = made.scene().phase;
    if (phase === "none" && labScene === "none") return;
    labScene = phase;
    const bytes = appWorkingSetBytes();
    const mb = bytes === null ? "?" : Math.round(bytes / 1024 / 1024);
    console.log(`[room-lab] scene ${phase} ${mb} MiB`);
  }
  const timer = setInterval(() => {
    made?.tick();
    sayScene();
    sampleStandby();
  }, TICK_MS);
  timer.unref();

  // A window made while an older one is still closing takes the channels
  // over; the older one's dispose then leaves them alone.
  owner = me;
  const handle: typeof ipcMain.handle = (channel, listener) => {
    opts.ipc.removeHandler(channel);
    opts.ipc.handle(channel, listener);
    channels.push(channel);
  };
  registerRoomIpc(handle, {
    host,
    settings: opts.settings,
    // The room's frame is in this window too. It has no preload, so it
    // cannot call at all; were that ever to change, a call is still taken
    // only from the window's own page.
    fromApp: (e) => {
      const event = e as IpcMainInvokeEvent;
      return event.sender === wc && event.senderFrame === wc.mainFrame;
    },
  });

  return {
    sessionSent(channel, payload, waitingNow) {
      if (made === null) return;
      const kind =
        channel === EVT.overlay
          ? "overlay"
          : channel === EVT.reset
            ? "reset"
            : null;
      if (kind === null) return;
      const waiting = approvalsWaiting(kind, payload, waitingNow);
      if (waiting !== null) made.approvals(waiting);
    },
    covers: () => made !== null && roomCoversApp(made.state()),
    glow: () => made?.glow(),
    leave: () => made?.askLeave(),
    gpuGone: () => made?.gpuGone(),
    dispose() {
      disposed = true;
      clearInterval(timer);
      powerMonitor.off("lock-screen", onAway);
      powerMonitor.off("suspend", onAway);
      if (owner === me) {
        owner = null;
        for (const channel of channels) opts.ipc.removeHandler(channel);
      }
      if (!win.isDestroyed()) {
        win.off("minimize", onWindow);
        win.off("restore", onWindow);
        win.off("hide", onWindow);
        win.off("show", onWindow);
      }
      if (!wc.isDestroyed()) wc.off("did-start-navigation", onNavigation);
      made?.dispose();
    },
  };
}
