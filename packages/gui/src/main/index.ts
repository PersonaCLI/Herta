import { join } from "node:path";
import { isatty } from "node:tty";
import {
  setDocumentExtractor,
  workerDocumentExtractor,
} from "@herta/app-server/document-worker";
import {
  registerHostHelperPids,
  startProgramsFromPathOnly,
} from "@herta/tools";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron";
import hertaIcon from "../../resources/herta-icon.png?asset";
import { CMD, EVT } from "../preload/channels.js";
import { isAllowedExternalUrl } from "../shared/links.js";
import { normalizeRoomSettings, roomChoiceOf } from "../shared/room.js";
import {
  defaultCloseToTray,
  osLocale,
  readGlobalSettings,
  resolveInitialLocale,
  updateGlobalSettings,
  updateSettingsSection,
  type WindowStateSnapshot,
} from "./app-global-settings.js";
import { appMenuTemplate } from "./app-menu.js";
import {
  APP_INDEX_URL,
  APP_ORIGIN,
  isAppDocumentUrl,
  registerAppProtocol,
} from "./app-protocol.js";
import {
  registerAssetProtocol,
  resolveDeviceSceneRoot,
} from "./asset-protocol.js";
import { registerAttachmentProtocol } from "./attachment-protocol.js";
import {
  chromiumSandboxOff,
  PageHost,
  pageSession,
  registerPageHandlers,
} from "./browser/page-host.js";
import { ServerRegistry } from "./browser/server-registry.js";
import { buildCsp } from "./csp.js";
import createDocumentWorker from "./document-worker?nodeWorker";
import { flowDirFor } from "./flow-host.js";
import { registerFlowProtocol } from "./flow-protocol.js";
import { clearOldGraphicsPrograms } from "./graphics-programs.js";
import { hideToTray } from "./hide-to-tray.js";
import { installMode } from "./install-mode.js";
import {
  labSceneLimits,
  labStandbySpeed,
  labUnseen,
  UNSEEN_PAGE,
  UNSEEN_WINDOW,
} from "./lab-unseen.js";
import { applyLoginPath, launchLocaleEnv } from "./login-path.js";
import { installChromiumFetch } from "./net-transport.js";
import {
  QUIT_HOLD_MS,
  QuitHold,
  quitDisposals,
  quitsWhenAllWindowsClosed,
} from "./quit-policy.js";
import { moveRendererStorage } from "./renderer-origin-move.js";
import { rendererPermissionAllowed } from "./renderer-permissions.js";
import { shouldReloadAfterCrash } from "./renderer-recovery.js";
import roomDataWorkerPath from "./room/room-data-worker?modulePath";
import {
  installRoomScheme,
  type RoomManifest,
  roomDataRootFor,
} from "./room/room-install.js";
import { startRoomMain } from "./room/room-main.js";
import { roomFrameNavigationAllowed } from "./room/room-pins.js";
import { ROOM_ORIGIN } from "./room/room-protocol.js";
import {
  createRoomSettingsStore,
  type RoomSettingsStore,
} from "./room/room-settings.js";
import { registerPrivilegedSchemes } from "./schemes.js";
import {
  appWorkspaceRoot,
  createSessionService,
  type SessionService,
} from "./session-service.js";
import { type AppTray, createAppTray } from "./tray.js";
import {
  appVersion,
  createUpdateService,
  type UpdateService,
} from "./update-service.js";
import { resolveVoiceRoot } from "./voice-path.js";
import { registerVoiceProtocol } from "./voice-protocol.js";
import { applyWindowsPath } from "./win-path.js";
import { captureWindowState, restoreWindowBounds } from "./window-state.js";

// Before anything is started (review 2026-12-24): on Windows a program named
// without a folder was looked for in the working folder first, and `git` runs
// in the folder the user opened.
startProgramsFromPathOnly();

// Privileged-scheme registration MUST happen before app ready (Electron
// requirement), and in ONE call (`schemes.ts`): the interface's own scheme,
// the `herta-voice` audio scheme, the `herta-attachment` image scheme (ADR
// 0048), the `herta-asset` scene-asset scheme (ADR 0057) and Flow's picture
// scheme (ADR 0084 §8).
registerPrivilegedSchemes();

// Documents are read on a thread of their own (owner 2026-10-16): pdfjs
// decoded a page's every picture in one stretch of the main process — 3.1 s
// for a page of 40 photos — freezing the window and every IPC. Started on
// the first attach; ended at quit.
const documentReader = workerDocumentExtractor(() => createDocumentWorker());
setDocumentExtractor(documentReader.extract);

/**
 * The dev-server URL — ONLY in a non-packaged build (audit 2026-08-05, S2).
 *
 * `ELECTRON_RENDERER_URL` was read straight from the environment with no
 * packaged-app gate, while the sibling update-feed override IS gated. A
 * packaged app launched with that variable set (a doctored shortcut, any
 * local process that can shape the environment) loaded an attacker-chosen
 * origin into the main window — and the preload attaches unconditionally, so
 * `contextBridge.exposeInMainWorld("herta", …)` handed that page all 60+ IPC
 * channels. It could submitText, self-approve its own permission gate (the
 * pending requestId is delivered to the renderer), setWorkspace, and REPLACE
 * the API key. It could not read the key back — `getDeepSeekKeyStatus`
 * returns only `{set, encrypted}`.
 *
 * Resolved ONCE at module scope, and used both for the load AND by the two
 * `will-navigate` allowlists — re-reading `process.env` inside those handlers
 * would leave navigation attacker-controlled even with the load gated.
 *
 * Precondition is local code execution as the same user, which is why this
 * was not a blocker; the project rated the strictly weaker `HERTA_UPDATE_URL`
 * variant Tier 1, so the posture here matches that.
 */
const devRendererUrl = installMode().installed
  ? undefined
  : process.env.ELECTRON_RENDERER_URL;

/** The lab's unseen run (`lab-unseen.ts`): a run from the source tree
 *  that puts nothing on screen. Read once, here, behind the install
 *  mode, as the dev renderer's address above is. */
const LAB_UNSEEN = labUnseen({
  installed: installMode().installed,
  value: process.env.HERTA_LAB_UNSEEN,
});
/** Standby's clock in that run (`labStandbySpeed`): null in every other. */
const LAB_STANDBY_SPEED = labStandbySpeed({
  unseen: LAB_UNSEEN,
  value: process.env.HERTA_LAB_STANDBY_SPEED,
});
/** The touchable scene's let-go and memory line in that run
 *  (`labSceneLimits`): the app's own in every other. */
const LAB_SCENE_LIMITS = labSceneLimits({
  unseen: LAB_UNSEEN,
  letGoSeconds: process.env.HERTA_LAB_SCENE_LETGO_S,
  lineMb: process.env.HERTA_LAB_SCENE_LINE_MB,
});

/** The room's folder in the archive (ADR 0090 §4): its manifest, the
 *  engine's code, the app's own page and door. */
const ROOM_DIR = join(__dirname, "../../room");
/** The room's data, beside the archive. Read once, here, for the same
 *  reason as the dev renderer's address above: an installed app never
 *  reads the name a source-tree run may give. */
const ROOM_DATA_ROOT = roomDataRootFor({
  installed: installMode().installed,
  resourcesPath: installMode().resourcesPath,
  named: process.env.HERTA_ROOM_DATA,
});
/** The room's manifest once its scheme is installed; null before that
 *  and in a build that carries no room. */
let roomManifest: Promise<RoomManifest | null> = Promise.resolve(null);

/** True when `url` belongs to the dev server — ORIGIN comparison, not a
 *  prefix test (audit BL21): `startsWith` would accept
 *  `http://localhost:5173.evil.com`. Dead code in a correctly packaged build,
 *  where `devRendererUrl` is undefined. */
function isDevRendererUrl(url: string): boolean {
  if (devRendererUrl === undefined) return false;
  try {
    return new URL(url).origin === new URL(devRendererUrl).origin;
  } catch {
    return false;
  }
}

// Global navigation posture (audit T3.7): the same guards are attached to
// the main window at creation, but per-window wiring means any FUTURE
// webContents — a second window, a webview, anything a later feature adds —
// would start life unguarded and someone would have to remember. This
// covers every webContents the app ever creates: child windows denied,
// navigation pinned to the app's own URL. A surface that genuinely needs
// more must opt in explicitly where it is created.
app.on("web-contents-created", (_event, contents) => {
  // The browser page (ADR 0083 §8) is the one surface that opts out here:
  // it may go to any http(s) address, and guards itself where it is made.
  if (contents.session === pageSession()) return;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event, url) => {
    // Same gated constant + origin compare as the main window's handler:
    // re-reading process.env here would leave navigation attacker-controlled
    // even with the LOAD gated (audit S2), and `startsWith` would accept
    // `http://localhost:5173.evil.com` (audit BL21).
    const allowed = isDevRendererUrl(url) || isAppDocumentUrl(url);
    if (!allowed) event.preventDefault();
  });
  // A frame inside the window (ADR 0090, "the frame's pins"): the interface
  // frames the room's entry page, the room's page frames its touchable
  // scene, and no frame goes anywhere else. The window's own page is the
  // handler's above.
  contents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame) return;
    let depth = 0;
    for (let f = event.frame; f?.parent != null; f = f.parent) depth += 1;
    const allowed = roomFrameNavigationAllowed({
      url: event.url,
      depth,
      parentUrl: event.frame?.parent?.url ?? null,
    });
    if (!allowed) event.preventDefault();
  });
});

/** The single main window + its session service (single-window app). */
let mainWindow: BrowserWindow | null = null;
let mainService: SessionService | null = null;
/** Main's PATH recovery, started at launch and not awaited by the window
 *  (see its call site); the session service waits on it. */
let pathReady: Promise<unknown> = Promise.resolve();
/** Held module-level: a GC'd Tray silently vanishes from the OS tray. */
let tray: AppTray | null = null;
/** Auto-update service (2026-07-10): check on launch + every 4h, background
 *  differential download, install-on-quit; Settings drives manual checks +
 *  restart-now. Held module-level (one per app, not per window). */
let updateService: UpdateService | null = null;
/** Close-to-tray override (user 2026-07-04): the window close button HIDES
 *  the app to the tray; only an explicit exit (tray menu, OS/app quit) may
 *  actually close the window. This flag flips when a real quit begins. */
let quitRequested = false;
/** Settings → Window: whether the close button hides to the tray (default —
 *  the original behavior) or actually quits. Seeded from the persisted
 *  global settings at ready; live-updated via the session service's
 *  onCloseToTrayChanged hook, so a toggle applies to the very next close. */
let closeToTray = defaultCloseToTray(process.platform);

/** Restore + focus the main window (recreating it if it was destroyed). */
function showMainWindow(): void {
  const win = mainWindow;
  if (win === null || win.isDestroyed()) {
    createWindow();
    return;
  }
  // The lab's unseen run has a window and never shows it.
  if (LAB_UNSEEN) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Real exit, via the same flush path as a pre-tray window close: closing
 *  the window sets `pendingDispose` (session flush), `window-all-closed`
 *  quits, and `before-quit` holds until the flush settles. Direct quits
 *  (the updater's quitAndInstall, Cmd+Q, OS logout) skip the window-close
 *  step, so `before-quit` now starts the dispose eagerly for those shapes
 *  (audit 2026-07-10, finding 7) — the close-first route here remains
 *  preferred for its orderly renderer teardown, not for the hold. */
function requestExit(): void {
  quitRequested = true;
  const win = mainWindow;
  if (win !== null && !win.isDestroyed()) win.close();
  else app.quit();
}

// Linux input methods under Wayland (platform review 2026-09-23). Electron runs
// as a native Wayland client on GNOME/KDE Wayland sessions, and Chromium there
// hands keystrokes to fcitx5 / ibus ONLY with `--enable-wayland-ime` — without
// it, Pinyin never reaches the composer and a Chinese user cannot type at all.
// Text-input v3 is the protocol GNOME's Mutter speaks (KWin speaks it too);
// Chromium's default is v1. Both switches are ignored under X11. Must run
// before `ready`. UNTESTED on a real desktop: verify on Ubuntu GNOME Wayland
// with ibus-libpinyin and on KDE Plasma with fcitx5 before trusting it.
if (process.platform === "linux") {
  app.commandLine.appendSwitch("enable-wayland-ime");
  app.commandLine.appendSwitch("wayland-text-input-version", "3");
}

// Windows shows a notification only for an app whose process id matches a
// Start-menu shortcut's (ADR 0072 §1). The installer's shortcut carries the
// builder's `appId` (electron-builder.yml), so an installed app says the
// same; a dev run keeps Electron's own id, which Windows already knows.
if (process.platform === "win32" && installMode().installed) {
  app.setAppUserModelId("com.personacli.herta");
}

// Single-instance lock: two processes would write the same workspace .herta
// transcripts, the same userData key store, and the same app settings —
// silent last-writer-wins corruption. The second launch exits; the first
// gets `second-instance` and surfaces its window instead (which may be
// hidden to the tray — showMainWindow covers hidden, minimized, and gone).
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  app.quit();
} else {
  // Before Chromium opens them, a moment from now: an older version's
  // graphics programs made her room slow to open at every start.
  clearOldGraphicsPrograms(app.getPath("userData"), process.versions.electron);
  app.on("second-instance", () => {
    showMainWindow();
  });
}

/** Native window background per theme (night mode 2026-07-13): the beat a
 *  cold launch / resize shows before the renderer paints. Light matches the
 *  splash near-white; dark matches the dark shell. "system" follows the OS
 *  via nativeTheme. */
function windowBackgroundFor(theme: "light" | "dark" | "system"): string {
  const dark =
    theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);
  // tokens.css: night-1 (the night shell) and slate-100 (ADR 0089).
  return dark ? "#0b0c12" : "#edeef7";
}

function applyWindowBackground(
  win: BrowserWindow,
  theme: "light" | "dark" | "system",
): void {
  win.setBackgroundColor(windowBackgroundFor(theme));
}

/** Window-geometry persistence (2026-07-13): the last captured state — seeded
 *  from GlobalSettings before the window is created, refreshed by the
 *  geometry listeners below, written back debounced (and immediately on
 *  close, with before-quit holding exit until the write settles). A user who
 *  works maximized/fullscreen relaunches straight into that. */
let lastWindowState: WindowStateSnapshot | null = null;
/** The persisted theme, read at boot — the window constructs already tinted
 *  (previously a fire-and-forget read re-tinted a beat after creation). */
let lastTheme: "light" | "dark" | "system" = "system";
let windowStateTimer: NodeJS.Timeout | null = null;
/** In-flight settings write for the window state — before-quit awaits it so
 *  a maximize-then-quit can't lose the final capture. */
let pendingStateWrite: Promise<void> | null = null;

function persistWindowState(): void {
  const snap = lastWindowState;
  if (snap === null) return;
  // Serialized RMW (audit 2026-07-13 T1.4): this is the high-frequency
  // producer — unqueued, a mid-drag flush raced the Settings hooks and one
  // write clobbered the other's field.
  pendingStateWrite = updateGlobalSettings(app.getPath("userData"), (s) => ({
    ...s,
    windowState: snap,
  })).catch(() => undefined);
}

function scheduleWindowStatePersist(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  lastWindowState = captureWindowState(win);
  if (windowStateTimer !== null) clearTimeout(windowStateTimer);
  windowStateTimer = setTimeout(() => {
    windowStateTimer = null;
    persistWindowState();
  }, 750);
}

function createWindow(): BrowserWindow {
  // Reopen with the geometry the user left (2026-07-13): saved normal
  // bounds — position dropped if no longer on any display — with
  // maximized/fullscreen replayed after creation.
  // The PRIMARY display goes first: with no saved state the window opens
  // there, and restoreWindowBounds fits both the size and the minimum to
  // whichever work area it picks. getAllDisplays() is unordered, so passing
  // it alone left the fallback display arbitrary.
  const primaryArea = screen.getPrimaryDisplay().workArea;
  const bounds = restoreWindowBounds(lastWindowState ?? undefined, [
    primaryArea,
    ...screen
      .getAllDisplays()
      .map((d) => d.workArea)
      .filter((a) => a !== primaryArea),
  ]);
  const win = new BrowserWindow({
    // Carries width/height/x/y AND minWidth/minHeight — one object, so the
    // size and the floor cannot drift apart (they were separate literals
    // here, which is how the floor came to exceed small displays).
    ...bounds,
    // The lab's unseen run: not shown, not listed, not focusable.
    ...(LAB_UNSEEN ? UNSEEN_WINDOW : {}),
    // Start at the SPLASH surface for the stored theme, not the body's cyan:
    // on a cold first launch the window paints `backgroundColor` for a beat —
    // while the renderer process spins up and the bundle loads — before React
    // mounts the opening splash. Themed at construction since 2026-07-13
    // (the theme is read before createWindow), so a dark launch no longer
    // flashes the light base either.
    backgroundColor: windowBackgroundFor(lastTheme),
    // Frameless with CUSTOM caption buttons (SPEC v0.3 §5.1.1, revised
    // 2026-07-06): the window is chromeless and the renderer draws its own
    // min/max/close (WindowControls.tsx) wired through the window:* IPC
    // below. The former titleBarOverlay was dropped because its
    // Chromium-drawn buttons show hover tooltips that cannot be disabled —
    // and on Windows they DOUBLE (a classic Win32 tip layered on
    // Chromium's; user report 2026-07-06). Known trade-off: no Windows 11
    // Snap Layouts flyout on the maximize button. The renderer's
    // transparent .titlebar-drag strip provides the draggable region; on
    // macOS "hidden" still yields the native inset traffic lights and the
    // renderer skips its custom buttons.
    titleBarStyle: "hidden",
    // macOS only: the lights on the top bar's middle line. Left at the OS
    // inset they sat at y 8–24, centred 10px above the bar's icons, which
    // are centred in its 52px (`--topbar-h`; owner 2026-10-24). Electron
    // lays the buttons one point up and left of the point given (measured:
    // {8, 18} put the close button at 7,17), so this puts it at 8,18 —
    // centred at 26, and at the OS's own x, so the 86px the bar keeps for
    // the lights (`.app.is-mac .topbar`) still holds.
    trafficLightPosition: { x: 9, y: 19 },
    // Window/taskbar icon (user 2026-07-06): the rounded Herta icon, bundled
    // from resources/ (reference_UX_design/ never ships). The future
    // installer icon comes from the same file via the packager config.
    icon: hertaIcon,
    webPreferences: {
      // `.cjs`, explicitly (audit T3.6): a SANDBOXED renderer only loads
      // CJS preload scripts — the type:module default (index.mjs) silently
      // fails to attach and window.herta comes up undefined. The preload
      // build pins `format: "cjs"` (electron.vite.config.ts); a wrong
      // extension here fails the same silent way.
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // Renderer M1 closed (audit T3.6): the preload uses only
      // sandbox-provided APIs (contextBridge, ipcRenderer,
      // process.platform), and electron-vite bundles it self-contained —
      // nothing needed the unsandboxed renderer. Verified live: boot,
      // bridge IPC (list/create/delete/theme), the herta-voice:// protocol,
      // and WebGL all behave identically sandboxed.
      sandbox: true,
      // The opening voice autoplays at session start (before any user gesture);
      // without this, Chromium's default policy blocks autoplay-with-audio.
      autoplayPolicy: "no-user-gesture-required",
      // An unseen page still draws (the room is a drawn thing).
      ...(LAB_UNSEEN ? UNSEEN_PAGE : {}),
    },
  });

  // Replay the saved display mode. Fullscreen wins over maximized (they can
  // both be true — a maximized window taken fullscreen).
  if (LAB_UNSEEN) {
    // An unseen window stays as it was made (`maximize()` would show
    // it), and is not heard either: the opening voice plays unasked.
    win.webContents.setAudioMuted(true);
  } else if (lastWindowState?.fullScreen === true) {
    win.setFullScreen(true);
  } else if (lastWindowState?.maximized === true) {
    win.maximize();
  }
  // Track geometry/mode changes for the next launch (debounced persist; the
  // close handler below flushes immediately).
  win.on("resize", () => scheduleWindowStatePersist(win));
  win.on("move", () => scheduleWindowStatePersist(win));
  win.on("maximize", () => scheduleWindowStatePersist(win));
  win.on("unmaximize", () => scheduleWindowStatePersist(win));
  win.on("enter-full-screen", () => scheduleWindowStatePersist(win));
  win.on("leave-full-screen", () => scheduleWindowStatePersist(win));

  // Navigation guards: rendered content includes model-generated text — no
  // anchor or window.open may ever navigate this window away from the app or
  // spawn an unconfigured child window (no preload, inherited privileges).
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    // Pinned to the app's OWN document (audit 2026-07-10 §6): a broad
    // scheme match would have let a crafted anchor navigate this privileged
    // window somewhere else. Since 2026-11-12 that document is on the app's
    // scheme (`app-protocol.ts`), not a file:// URL.
    // Unexploitable today (bubbles render no anchors) — defense-in-depth.
    const allowed = isDevRendererUrl(url) || isAppDocumentUrl(url);
    if (!allowed) event.preventDefault();
  });

  if (devRendererUrl !== undefined) {
    void win.loadURL(devRendererUrl);
  } else {
    // The built interface, from its own scheme (owner 2026-11-12): on a
    // file:// page the content policy's 'self' meant every file on the disk.
    void win.loadURL(APP_INDEX_URL);
  }

  // Own the SessionHost for this window's renderer. start() on
  // did-finish-load so the initial session:reset is not dropped before the
  // renderer subscribes; dispose() on close. The dispose promise is tracked so
  // `before-quit` can hold app exit until the session flushes (a window close
  // mid-stream raced `app.quit()` against the async closeActiveSession —
  // persistence inside it could be truncated).
  // To the renderer while the window is there. The pages and servers below
  // can call back after it closed (a page's own events, a server's exit as
  // the window stops it), and every getter on a destroyed window throws,
  // `webContents` included — so the window is asked first (Mac check,
  // 2026-10-24).
  const toRenderer = (channel: string, ...args: unknown[]): void => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send(channel, ...args);
  };
  // The browser pages of this window (ADR 0083): main owns them, and the
  // session service hands each session its page for 板砖's steps.
  const pages = new PageHost(
    win,
    {
      state: (state) => toRenderer(EVT.pageState, state),
      command: (id) => toRenderer(EVT.pageCommand, id),
      opened: (sessionId) => toRenderer(EVT.pageOpen, sessionId),
      picked: (sessionId, pick) =>
        toRenderer(EVT.pagePicked, { sessionId, pick }),
    },
    process.platform === "darwin",
    // Review H2 (owner 2026-11-03): where Chromium's sandbox is off, an
    // outside page opens in the system browser instead of the page.
    chromiumSandboxOff(
      process.argv,
      (name) => app.commandLine.hasSwitch(name),
      process.env,
    ),
  );
  registerPageHandlers(pages);
  // The window's dev servers (ADR 0083 §5): one launcher per session; a
  // server that answers opens the page tab when the page is not elsewhere.
  const servers = new ServerRegistry({
    ready: (sessionId, url) => pages.openOn(sessionId, url),
    changed: (sessionId) => toRenderer(EVT.serversChanged, sessionId),
  });
  // The room's host, joined to this window (ADR 0090 §5). It mounts
  // nothing: the interface asks for the room. Settings → 离屏 decides
  // whether it is offered and its highest form (on by default, as the
  // owner decided), read at every decision; with no data beside the
  // archive it is offered to nobody.
  const roomUserData = app.getPath("userData");
  const roomSettings: RoomSettingsStore = createRoomSettingsStore({
    read: async () => (await readGlobalSettings(roomUserData)).room,
    write: (next) =>
      updateSettingsSection(
        roomUserData,
        "room",
        normalizeRoomSettings,
        roomSettings.current(),
        next,
      ),
  });
  // Standby waits while a turn is in flight; until the session's service
  // exists, one counts as in flight.
  let turnInFlight: () => boolean = () => true;
  const room = startRoomMain({
    win,
    roomDir: ROOM_DIR,
    dataRoot: ROOM_DATA_ROOT,
    workerPath: roomDataWorkerPath,
    manifest: roomManifest,
    ipc: ipcMain,
    choice: () => roomChoiceOf(roomSettings.current()),
    settings: roomSettings,
    unseen: LAB_UNSEEN,
    standby: () => {
      const s = roomSettings.current();
      return { enabled: s.on && s.standby, afterMinutes: s.standbyMinutes };
    },
    turnInFlight: () => turnInFlight(),
    labStandbySpeed: LAB_STANDBY_SPEED,
    labSceneLimits: LAB_SCENE_LIMITS,
  });
  // The GPU process died: the form the room draws is not tried again in
  // this run (ADR 0090 §2).
  const onChildGone = (
    _event: unknown,
    details: { readonly type: string },
  ): void => {
    if (details.type === "GPU") room.gpuGone();
  };
  app.on("child-process-gone", onChildGone);
  const service = createSessionService(win.webContents, win, {
    pathReady,
    // An approval that waits closes the room and keeps it closed.
    onSessionSent: (channel, payload, waitingNow) =>
      room.sessionSent(channel, payload, waitingNow),
    room,
    browser: pages,
    servers,
    // Settings → Language: the tray tooltip is OS-rendered on hover, so it
    // must be re-pushed when the locale changes (user 2026-07-04 — it stayed
    // 黑塔 after switching to English until restart). The menu labels need the
    // same push on Linux, where the host draws the menu we attached.
    onLocaleChanged: () => {
      tray?.refreshTooltip();
      tray?.refreshMenu();
    },
    // Settings → Window: live-apply the close-to-tray flag.
    onCloseToTrayChanged: (enabled) => {
      closeToTray = enabled;
    },
    // Settings → Update: live-apply the automatic-update toggle (cancels or
    // restarts the update service's check cycle; manual checks unaffected).
    onAutoUpdateChanged: (enabled) => {
      updateService?.setAutoEnabled(enabled);
    },
    // Settings → Window appearance: retint the NATIVE window background —
    // the pre-paint/resize surface CSS can't cover (night mode 2026-07-13).
    onThemeChanged: (theme) => {
      // Keep native surfaces (tray menu, dialogs) on the app's theme, not
      // the OS default — set before the retint so a "system" background
      // resolves against the fresh source.
      nativeTheme.themeSource = theme;
      applyWindowBackground(win, theme);
    },
  });
  turnInFlight = () => service.turnInFlight();
  win.webContents.on("did-finish-load", () => {
    void service.start();
  });
  // A crashed renderer is reloaded, within a crash-loop bound; the reload's
  // did-finish-load re-syncs the session above (renderer-recovery.ts).
  const rendererCrashes: number[] = [];
  win.webContents.on("render-process-gone", (_event, details) => {
    console.error(
      `[herta] renderer gone: ${details.reason} (exit ${details.exitCode})`,
    );
    if (
      shouldReloadAfterCrash({
        reason: details.reason,
        quitting: quitRequested,
        history: rendererCrashes,
        now: Date.now(),
      }) &&
      !win.isDestroyed()
    ) {
      win.webContents.reload();
    }
  });
  // Close-to-tray: the caption close button hides the window (the session —
  // and any streaming turn — keeps running; the tray is the way back in).
  // A real quit (tray Exit, OS shutdown, app.quit) sets `quitRequested`
  // first, so this guard steps aside and the close proceeds into the normal
  // dispose/flush path below. Settings → Window can turn the behavior off
  // (`closeToTray` false → the close button quits like a normal app, via
  // the same window-all-closed → before-quit flush hold).
  win.on("close", (event) => {
    // Final geometry capture + immediate flush (the debounced write may
    // still be pending; a maximize-then-close must not lose the last
    // state). before-quit awaits pendingStateWrite on real quits.
    lastWindowState = captureWindowState(win);
    if (windowStateTimer !== null) {
      clearTimeout(windowStateTimer);
      windowStateTimer = null;
    }
    persistWindowState();
    if (!quitRequested && closeToTray) {
      event.preventDefault();
      // Out of macOS full screen first, or its Space stays black (hide-to-tray.ts).
      hideToTray(win, process.platform);
      // The tray is the app's face from here on. On Linux its menu is whatever
      // was last ATTACHED (the host draws it), so re-attach as the window goes
      // — the Recent list is then current for the next time it is opened.
      tray?.refreshMenu();
    }
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
      mainService = null;
    }
    pages.dispose();
    app.off("child-process-gone", onChildGone);
    room.dispose();
    // The servers stop with the window, before the app may exit.
    pendingDispose = Promise.all([service.dispose(), servers.dispose()]).then(
      () => undefined,
      () => undefined,
    );
  });

  // Maximize-state → renderer (drives the custom max/restore glyph).
  win.on("maximize", () => {
    if (!win.webContents.isDestroyed()) {
      win.webContents.send(EVT.windowMaximized, true);
    }
  });
  win.on("unmaximize", () => {
    if (!win.webContents.isDestroyed()) {
      win.webContents.send(EVT.windowMaximized, false);
    }
  });
  // Full-screen state → renderer: macOS hides the traffic lights in full
  // screen, and the top bar's room for them became an empty gap (2026-09-23).
  const sendFullScreen = (fullScreen: boolean): void => {
    if (!win.webContents.isDestroyed()) {
      win.webContents.send(EVT.windowFullScreen, fullScreen);
    }
  };
  win.on("enter-full-screen", () => sendFullScreen(true));
  win.on("leave-full-screen", () => sendFullScreen(false));

  registerWindowControlHandlers();
  registerUpdateHandlers();

  mainWindow = win;
  mainService = service;
  return win;
}

/** Update IPC (2026-07-10). Idempotent and re-run per createWindow for the
 *  same reason as the window controls: the session service's dispose()
 *  sweeps removeHandler over every CMD channel, so a window recreate must
 *  restore these. The handlers read the module-level service and no-op
 *  safely before it exists (the lazy electron-updater import). */
function registerUpdateHandlers(): void {
  ipcMain.removeHandler(CMD.updateCheck);
  ipcMain.removeHandler(CMD.updateRestart);
  ipcMain.removeHandler(CMD.updateStatus);
  ipcMain.removeHandler(CMD.appVersion);
  ipcMain.removeHandler(CMD.openExternal);
  ipcMain.handle(CMD.updateCheck, async () => {
    await updateService?.checkNow();
  });
  // An https link to an allowlisted host (`shared/links.ts`) opens in the
  // OS browser — the netdisk mirror when the update feed is out of reach
  // (2026-09-09). Anything else is refused here, not merely hidden in the
  // renderer: the renderer is not trusted with an "open any URL" door.
  ipcMain.handle(CMD.openExternal, async (_e, url: unknown) => {
    if (typeof url !== "string" || !isAllowedExternalUrl(url)) return;
    await shell.openExternal(url);
  });
  ipcMain.handle(CMD.updateRestart, () => {
    updateService?.restartAndInstall();
  });
  ipcMain.handle(
    CMD.updateStatus,
    () => updateService?.current() ?? { phase: "idle" },
  );
  ipcMain.handle(CMD.appVersion, () => appVersion());
}

/** Custom caption-button IPC (acts on the current window). Idempotent and
 *  re-run per createWindow: the session service's dispose() sweeps
 *  removeHandler over every CMD channel (including windowIsMaximized), so a
 *  window recreate (macOS activate after all windows closed) must be able
 *  to re-register cleanly without accumulating `on` listeners.
 *  `windowClose` calls win.close(), so the close-to-tray guard above applies
 *  exactly as it did for the native button. */
function registerWindowControlHandlers(): void {
  ipcMain.removeAllListeners(CMD.windowMinimize);
  ipcMain.removeAllListeners(CMD.windowToggleMaximize);
  ipcMain.removeAllListeners(CMD.windowClose);
  ipcMain.removeHandler(CMD.windowIsMaximized);
  ipcMain.removeHandler(CMD.windowIsFullScreen);
  ipcMain.on(CMD.windowMinimize, () => {
    const win = mainWindow;
    if (win !== null && !win.isDestroyed()) win.minimize();
  });
  ipcMain.on(CMD.windowToggleMaximize, () => {
    const win = mainWindow;
    if (win === null || win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on(CMD.windowClose, () => {
    const win = mainWindow;
    if (win !== null && !win.isDestroyed()) win.close();
  });
  ipcMain.handle(CMD.windowIsMaximized, () => {
    const win = mainWindow;
    return win !== null && !win.isDestroyed() && win.isMaximized();
  });
  ipcMain.handle(CMD.windowIsFullScreen, () => {
    const win = mainWindow;
    return win !== null && !win.isDestroyed() && win.isFullScreen();
  });
}

/** The application menu's Settings… (Cmd+, on macOS): bring the window
 *  forward and ask its renderer to open Settings. With no window at all (a
 *  Mac with every window closed) it only brings one back. */
function openSettingsFromMenu(): void {
  const win = mainWindow;
  if (win === null || win.isDestroyed()) {
    createWindow();
    return;
  }
  showMainWindow();
  if (!win.webContents.isDestroyed()) win.webContents.send(EVT.openSettings);
}

/** The application menu's Close (Ctrl/⌘+W, ADR 0082 §2): the renderer
 *  decides — the viewer's tab when the viewer is open, the window otherwise
 *  (through `windowClose`, the close-to-tray path). A renderer that cannot
 *  answer (gone, crashed) leaves the window to close here. */
function closeRequestedFromMenu(): void {
  const win = mainWindow;
  if (win === null || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isDestroyed() || wc.isCrashed()) {
    win.close();
    return;
  }
  wc.send(EVT.closeRequested);
}

/** The most recent window's in-flight dispose — awaited by before-quit. */
let pendingDispose: Promise<void> | null = null;

void app
  .whenReady()
  .then(async () => {
    // Read the per-user settings BEFORE creating the window (2026-07-13; was
    // fire-and-forget): the close-to-tray flag, the theme (the window now
    // constructs already tinted — no light flash on a dark launch), and the
    // saved window geometry/mode all shape the first frame. The read is a
    // few ms of local IO; a failure falls back to the defaults.
    const s = await readGlobalSettings(app.getPath("userData")).catch(
      () => ({}) as Awaited<ReturnType<typeof readGlobalSettings>>,
    );
    // A kill aimed at the app is blocked (2026-11-04): Electron's renderers,
    // GPU and utility processes are the app too, and a kill of one by pid
    // blanks the window. Listed only when a command line kills something.
    registerHostHelperPids(() => app.getAppMetrics().map((m) => m.pid));
    // Deny every renderer permission but one (audit BL22; the exception and
    // its reason in renderer-permissions.ts). Electron grants them by default,
    // and a deny by default means a future dependency cannot quietly acquire
    // the camera, the microphone, geolocation or notifications on a window
    // that also holds the app's IPC bridge. Both handlers decide alike: the
    // check handler answers `navigator.clipboard.writeText`, the request
    // handler whatever asks the user.
    // The room's frame (ADR 0090) asks on this session too and is refused
    // everything: each handler passes on every address Electron names for
    // the requester.
    session.defaultSession.setPermissionRequestHandler(
      (_wc, perm, done, details) => {
        done(rendererPermissionAllowed(perm, details.requestingUrl));
      },
    );
    session.defaultSession.setPermissionCheckHandler(
      (_wc, perm, requestingOrigin, details) =>
        rendererPermissionAllowed(
          perm,
          requestingOrigin,
          details.requestingUrl,
          details.securityOrigin,
        ),
    );

    // Content-Security-Policy (audit BL2). Injected here rather than as a <meta>
    // tag so dev and packaged can differ — Vite needs eval and its HMR socket,
    // the shipped app needs neither. `connect-src 'none'` when packaged is the
    // directive that matters: the renderer never talks to the network (the
    // DeepSeek call lives in this process), so an injected script has nowhere to
    // send a transcript.
    {
      const csp = buildCsp({
        // The strict policy wherever the BUILT interface is what loads, an
        // unpackaged run of the build included: only the dev server needs
        // the relaxed one (2026-11-12). A run of the build used to get the
        // dev policy, so nothing short of an installer exercised the strict.
        isPackaged: installMode().installed || devRendererUrl === undefined,
        indexHtmlPath: join(__dirname, "../renderer/index.html"),
        ...(devRendererUrl !== undefined ? { devOrigin: devRendererUrl } : {}),
        // The one thing the interface may frame (ADR 0090). Nothing mounts
        // the room yet: this opens the directive and no more.
        roomOrigin: ROOM_ORIGIN,
      });
      // The interface's own scheme, with the policy on every document it
      // serves (`app-protocol.ts`).
      registerAppProtocol(join(__dirname, "../renderer"), csp);
      // The room's scheme (ADR 0090 §5): its own code and nothing else,
      // under a policy of its own that names the interface as its only
      // framer. Not awaited and never throwing: a build without the room
      // starts as before, and the scheme then answers nothing.
      roomManifest = installRoomScheme({
        roomDir: ROOM_DIR,
        appOrigins: [
          APP_ORIGIN,
          ...(devRendererUrl !== undefined
            ? [new URL(devRendererUrl).origin]
            : []),
        ],
      });
      session.defaultSession.webRequest.onHeadersReceived((details, done) => {
        // Documents only. Every request on this session passes through here,
        // including the DeepSeek calls that installChromiumFetch() below routes
        // through Chromium — stamping a page policy onto an SSE response would
        // be meaningless at best, and this keeps the two features from having
        // to reason about each other. CSP is delivered on the document; its
        // sub-resources are already governed by it.
        if (details.resourceType !== "mainFrame") {
          done({});
          return;
        }
        done({
          responseHeaders: {
            ...details.responseHeaders,
            "Content-Security-Policy": [csp],
          },
        });
      });
    }

    // Provider egress through Chromium, not Node (audit S3) — installed before
    // the session service so every provider it constructs picks it up, and
    // before the first key validation, which is otherwise the first request the
    // app makes. Gets the OS proxy configuration and the OS trust store, which
    // is what a corporate laptop needs and undici does not have.
    installChromiumFetch();

    // macOS PATH recovery (audit S7): a Finder-launched .app has only
    // launchd's minimal PATH, so 板砖's shell cannot find node/npm/cargo. The
    // Linux AppImage has the same gap for `.bashrc` tools (2026-09-23). No-op
    // on Windows and when launched from a terminal; bounded so a slow rc file
    // cannot hold anything for long.
    // Windows PATH recovery (ADR 0044): the app inherits Explorer's PATH
    // snapshot, so a node/git installed after that snapshot resolves in every
    // fresh terminal but not here. Appends the registry's machine+user PATH
    // entries; never removes or reorders what was inherited. No-op off win32;
    // bounded by the reg-query timeouts.
    // Neither is awaited here (review 2026-11-10): the window waited on them,
    // up to 3 s on macOS/Linux, and nothing in it reads PATH. What does —
    // the session bootstrap, before any shell or probe starts, and the
    // Settings pane's bash check — waits for `pathReady`. Both never throw.
    pathReady = applyLoginPath({
      platform: process.platform,
      env: process.env,
      // isatty on the fd, not process.stdin: reading that property would
      // construct a stream on the app's stdin just to ask.
      launchedFromTerminal: process.platform !== "win32" && isatty(0),
    }).then(() =>
      applyWindowsPath({ platform: process.platform, env: process.env }),
    );
    // …and the encoding launchd leaves unset (ADR 0032, amended 2026-09-23):
    // without it CocoaPods refuses to run and byte-counting tools miscount
    // Chinese. Only when no locale variable is set at all. The PATH probes
    // touch PATH alone, so this need not wait for them.
    Object.assign(process.env, launchLocaleEnv(process.platform, process.env));
    closeToTray = s.closeToTray ?? defaultCloseToTray(process.platform);
    lastTheme = s.theme ?? "system";
    // Native surfaces (tray context menu, system dialogs) follow Chromium's
    // theme source, not the renderer's CSS — without this, a dark app on a
    // light-mode OS pops a white tray menu. The pref enum maps 1:1 onto
    // themeSource, and the renderer only consults prefers-color-scheme while
    // the pref is "system" (when the source is also "system"), so overriding
    // it for explicit light/dark can't feed back into theme resolution.
    nativeTheme.themeSource = lastTheme;
    lastWindowState = s.windowState ?? null;
    // Serve voice clips over herta-voice:// — from the bundled resources copy
    // when packaged, from the workspace's data/voice in dev (2026-07-06).
    registerVoiceProtocol(
      resolveVoiceRoot({
        isPackaged: installMode().installed,
        resourcesPath: installMode().resourcesPath,
        workspaceRoot: appWorkspaceRoot(),
      }),
    );
    // Serve attachment images over herta-attachment:// (ADR 0048). The root is
    // a GETTER: attachments live under the BACKEND workspace, which the user
    // can change mid-session, and a captured root would serve stale paths
    // afterwards. Falls back to the app workspace before any session exists.
    registerAttachmentProtocol(
      () => mainService?.backendWorkspace() ?? appWorkspaceRoot(),
    );
    // Serve Flow's kept pictures over herta-flow:// (ADR 0084 §8): an issue
    // id and a card's file name, nothing that names a path.
    registerFlowProtocol(flowDirFor(app.getPath("userData")));
    // Serve the 3D device card's bundled assets over herta-asset:// (ADR 0057):
    // Vite copies src/renderer/public into out/renderer, which is what the
    // package carries; an `electron-vite dev` run never populates that copy,
    // so the source directory is the fallback root.
    registerAssetProtocol(
      resolveDeviceSceneRoot([
        join(__dirname, "../renderer/device-scene"),
        join(__dirname, "../../src/renderer/public/device-scene"),
      ]),
    );
    // The packaged app's menu drops reload and the developer tools: the
    // frameless window shows no menu, but the default one's shortcuts were
    // live (app-menu.ts). Set before the window so no frame ever has them.
    // It carries Settings… and Close on every platform (ADR 0082 §2).
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        appMenuTemplate({
          platform: process.platform,
          isPackaged: installMode().installed,
          onOpenSettings: openSettingsFromMenu,
          onCloseRequested: closeRequestedFromMenu,
        }),
      ),
    );
    // What the interface kept under its old file:// origin, carried to the
    // new one before the first frame reads it (once; a few ms afterwards).
    // Its hidden window is closed only once the real one exists: before
    // that it is the last window, and closing the last window quits.
    const closeStorageMove =
      devRendererUrl === undefined
        ? await moveRendererStorage(app.getPath("userData"))
        : (): void => undefined;
    const firstWindow = createWindow();
    closeStorageMove();
    // The auto-updater and the tray wait for the renderer's first load
    // (cold-start trace, 2026-09-24): run right after createWindow they held
    // this thread ~100 ms — the electron-updater chunk's compile and require
    // chain, the tray bitmap — exactly while the page was navigating, and
    // every request the page makes waits on this thread's header callback
    // (the CSP hook above). Neither is needed before the window has
    // content; a renderer that never loads still gets them on the timer.
    runAfterFirstLoad(firstWindow, startBackgroundServices);
    app.on("activate", () => {
      // macOS dock click: recreate if gone, otherwise surface the (possibly
      // hidden-to-tray) existing window.
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  })
  .catch((err: unknown) => {
    // A throw between the settings read and the window — a protocol that
    // would not register, the PATH repair, the session service — used to be
    // an unhandled rejection that only logged: the process sat running with
    // no window, no tray and nothing to say (2026-09-10). Say it, and stop.
    const message =
      err instanceof Error ? (err.stack ?? err.message) : String(err);
    console.error("[herta] startup failed:", message);
    try {
      dialog.showErrorBox("Herta", `启动失败。\n\n${message}`);
    } catch {
      // no display — the log line above is all there is
    }
    app.exit(1);
  });

/** After the window's first page load has finished and the renderer's own
 *  opening IPC has been answered — or, if that never happens, after a
 *  fallback — run `fn` once. */
function runAfterFirstLoad(win: BrowserWindow, fn: () => void): void {
  let ran = false;
  const run = (): void => {
    if (ran) return;
    ran = true;
    clearTimeout(fallback);
    fn();
  };
  const fallback = setTimeout(run, BACKGROUND_SERVICES_FALLBACK_MS);
  win.webContents.once("did-finish-load", () => {
    setTimeout(run, BACKGROUND_SERVICES_AFTER_LOAD_MS);
  });
}
/** The renderer's first IPC burst (locale, theme, the session list) lands
 *  right after its load event; let it be answered first. */
const BACKGROUND_SERVICES_AFTER_LOAD_MS = 300;
const BACKGROUND_SERVICES_FALLBACK_MS = 5000;

/** The auto-updater and the tray (see the call site for why they wait). */
function startBackgroundServices(): void {
  // Auto-update: created after the window so state pushes have a target.
  // The electron-updater import is deferred to here (require-time) so a dev
  // run without the packaged app-update.yml never touches it unless the
  // dry-run override is set.
  {
    // Dev-only (audit 2026-07-13 T1.3): the override is a private-repo
    // dry-run lever. Honoring it in a PACKAGED build let anyone who could
    // set an env var for the launch (malicious shortcut, local process)
    // point the feed anywhere — and the override also disables the
    // update-service dev gate, so autoInstallOnAppQuit would run whatever
    // that feed served.
    const feedOverride = installMode().installed
      ? undefined
      : process.env.HERTA_UPDATE_URL;
    // Lazy import keeps electron-updater out of the dev startup path.
    void import("electron-updater")
      .then(async ({ default: pkg }) => {
        const { autoUpdater } = pkg;
        // The persisted Settings → Update toggle seeds the automatic cycle
        // (default on); later changes live-apply via onAutoUpdateChanged.
        const settings = await readGlobalSettings(app.getPath("userData"));
        updateService = createUpdateService({
          updater: autoUpdater,
          isPackaged: installMode().installed,
          autoEnabled: settings.autoUpdate ?? true,
          ...(feedOverride !== undefined && feedOverride !== ""
            ? { feedUrlOverride: feedOverride }
            : {}),
          send: (state) => {
            const win = mainWindow;
            if (win !== null && !win.isDestroyed()) {
              win.webContents.send(EVT.update, state);
            }
            // The tray is where the app is once its window is closed: its
            // menu offers the update there (ADR 0092).
            tray?.setUpdateReady(
              state.phase === "ready" ? (state.version ?? null) : null,
            );
          },
          // macOS closes the windows BEFORE before-quit on this path, so
          // the close-to-tray guard must already know a quit is under way
          // or it hides the window and the restart never happens.
          beforeQuitAndInstall: () => {
            quitRequested = true;
          },
          // electron-updater updates a Linux build only as an AppImage
          // (APPIMAGE set by its runtime); elsewhere every check resolves
          // to nothing, and the pane should say so (2026-09-23).
          unsupported:
            process.platform === "linux" && process.env.APPIMAGE === undefined,
        });
        registerUpdateHandlers();
        updateService.start();
      })
      .catch((err) => {
        // A failed import/bootstrap must not become an unhandledRejection —
        // the app just runs without auto-update (manual checks report idle).
        console.error("[herta] update service bootstrap failed:", err);
      });
  }
  // No tray icon in the lab's unseen run: it is a thing on screen too.
  tray = LAB_UNSEEN
    ? null
    : createAppTray({
        listSessions: () => mainService?.listSessions() ?? [],
        openSession: async (id) => {
          await mainService?.openSessionFromMain(id);
        },
        newChat: async () => {
          await mainService?.createSessionFromMain();
        },
        showWindow: showMainWindow,
        requestExit,
        restartToUpdate: () => updateService?.restartAndInstall(),
        getLocale: async () => {
          const s = await readGlobalSettings(app.getPath("userData"));
          return resolveInitialLocale(s, osLocale(process.platform, app));
        },
      });
}

app.on("window-all-closed", () => {
  // A macOS app stays in the Dock with no window — unless a quit closed it
  // (the tray's Exit closes the window first; see quit-policy.ts).
  if (quitsWhenAllWindowsClosed(process.platform, quitRequested)) app.quit();
});

// Hold quit until the closing session's dispose settles (bounded — a hung
// flush must not wedge exit). Without this, app.quit() raced the async
// closeActiveSession fired on window close. A quit that arrives while the
// hold is on waits with it (`QuitHold`, Mac findings 2026-10-24, item 6).
const quitHold = new QuitHold();
app.on("before-quit", (event) => {
  // An app/OS-initiated quit (Cmd+Q, logout, updater) reaches the window's
  // close handler next — flip the close-to-tray override FIRST or that
  // handler would preventDefault + hide, silently cancelling the quit.
  quitRequested = true;
  const held = quitHold.onBeforeQuit(
    startQuitFlush,
    () => app.quit(),
    QUIT_HOLD_MS,
  );
  if (held) event.preventDefault();
});

/** What a quit waits for, started now: the live session's dispose and the
 *  window's final geometry. Null when there is nothing to wait for. */
function startQuitFlush(): Promise<unknown> | null {
  // Quit paths that arrive BEFORE the window closed — the updater's
  // quitAndInstall (重启并更新), Cmd+Q, OS logout — found pendingDispose
  // still null here (it was assigned only in win.on("closed"), which has
  // not fired yet on these shapes), so the flush hold below never engaged
  // and the exit raced the session flush: clicking restart-and-update
  // mid-turn could truncate the transcript (audit 2026-07-10, finding 7).
  // Start the dispose eagerly; the closed-handler's later dispose() call
  // is an idempotent no-op, and requestExit's window-close route is
  // unaffected (its dispose is already pending by the time quit begins).
  // The LIVE session is disposed even when an older dispose is pending — on
  // macOS that one can belong to a window the Dock has since replaced
  // (quit-policy.ts, 2026-09-23).
  if (mainService !== null) {
    const service = mainService;
    pendingDispose = quitDisposals(
      pendingDispose,
      service.dispose().catch(() => undefined),
    );
  }
  // Eager window-state capture, the geometry twin of the eager dispose above
  // (audit 2026-07-13 T1.1): on these same direct-quit shapes the window's
  // close handler has not run yet, so pendingStateWrite was still null and
  // the flush hold awaited nothing — a maximize within the 750ms debounce
  // window lost the final geometry. The window is still alive at before-quit
  // time; capture and start the write now so the hold below has something to
  // await. The close handler's later capture of the same state is harmless
  // (writes are serialized).
  const w = mainWindow;
  if (w !== null && !w.isDestroyed()) {
    lastWindowState = captureWindowState(w);
    if (windowStateTimer !== null) {
      clearTimeout(windowStateTimer);
      windowStateTimer = null;
    }
    persistWindowState();
  }
  if (pendingDispose === null && pendingStateWrite === null) return null;
  // Out of sight while it waits: on macOS a direct quit leaves the window
  // up and looking idle, which is what invited the second Cmd+Q. A
  // full-screen window stays — hiding it leaves its Space black, and leaving
  // full screen first would save the wrong state (hide-to-tray.ts).
  if (w !== null && !w.isDestroyed() && !w.isFullScreen()) w.hide();
  return Promise.allSettled([
    pendingDispose ?? Promise.resolve(),
    // The window-state write fired by the close handler — a maximize-then-
    // quit must not lose the final geometry capture (2026-07-13).
    pendingStateWrite ?? Promise.resolve(),
  ]).finally(() => {
    pendingDispose = null;
    pendingStateWrite = null;
  });
}

// Remove the tray icon promptly at exit (Windows otherwise leaves a ghost
// icon in the tray until the next hover sweep).
app.on("will-quit", () => {
  tray?.destroy();
  tray = null;
  void documentReader.close();
});
