import type { RoomInterfaceFacts } from "../../shared/room.js";
import {
  ROOM_HOST_SETTINGS,
  type RoomHostSettings,
  type RoomPageConfig,
  roomPageConfig,
} from "./room-config.js";
import type { RoomDataHost } from "./room-data-host.js";
import {
  decideRoomForm,
  liveFitsFreeMemory,
  type RoomAdapterReport,
  type RoomForm,
  type RoomFormDecision,
  type RoomFormFacts,
} from "./room-form.js";
import {
  ROOM_GUARD_START,
  type RoomEntry,
  type RoomGuardEvent,
  type RoomGuardState,
  type RoomWindow,
  stepRoomGuard,
} from "./room-guard.js";
import {
  ROOM_SCENE_START,
  ROOM_SCENE_WAKE_WAIT_MS,
  type RoomSceneEvent,
  type RoomSceneLimits,
  type RoomSceneState,
  stepRoomScene,
} from "./room-scene.js";

/**
 * Main's host of the room (ADR 0090 §5): the one place that decides
 * whether the room opens, in which form, and when it must close.
 *
 * It holds no window and no channel. What it needs of Electron comes in as
 * functions, and what it wants done goes out as events for the interface's
 * page, so the whole of it is tested under Node:
 *
 * - the form is decided at each entry from the interface's adapter report
 *   and the PC's memory (`room-form.ts`); a form that fails is not tried
 *   again in the run;
 * - an entry is refused over a waiting approval or in a window that is not
 *   on screen, and a room that is open closes for either
 *   (`room-guard.ts`);
 * - the data worker is started for the first entry and stopped when the
 *   room has closed, so a closed room holds no process and no memory;
 * - the picture of the app that the room's monitor shows is captured once
 *   per entry, before the frame is mounted;
 * - standby is main's own entry (`room-standby-watch.ts`): the interface
 *   cannot ask for it. A room it opened rests after half an hour, and
 *   draws again before the way back plays.
 */

/** What main asks the interface's page to do. */
export type RoomHostEvent =
  /** Mount the frame and play the way in. */
  | {
      readonly type: "open";
      readonly by: RoomEntry;
      readonly form: RoomForm;
      /** The answers to the door's two questions. */
      readonly config: RoomPageConfig;
      readonly host: RoomHostSettings;
      /** The app as it looks now, JPEG. null: the capture failed. */
      readonly picture: Uint8Array | null;
    }
  /** Play the way back now. */
  | { readonly type: "play_back" }
  /** Remove the frame at once, without the move. `failed`: the room broke
   *  down, which the interface tells whoever opened it by hand. */
  | { readonly type: "cut"; readonly why: string; readonly failed?: true }
  /** The data worker died: tell the room's page, which goes a form lower. */
  | { readonly type: "data_gone"; readonly code: number }
  /** Hold the room's picture (standby's rest), or draw again. */
  | { readonly type: "still"; readonly on: boolean }
  /** Build the touchable scene behind the rest view, let it go once her
   *  hair is home (`letgo`, §6), or end it at once (`drop`, §9). */
  | { readonly type: "scene"; readonly do: "build" | "letgo" | "drop" }
  /** The Trailblazer is owed something (§8): the monitor on her desk glows
   *  until the room is left. */
  | { readonly type: "glow" };

/** A report of the room's page, as its door passes it on. */
export interface RoomPageReport {
  readonly kind?: unknown;
  readonly what?: unknown;
  readonly why?: unknown;
  /** A `state` report's state, and the form a `fallback` fell from. */
  readonly state?: unknown;
  readonly from?: unknown;
}

export interface RoomHostDeps<Port> {
  readonly platform: string;
  readonly totalMemoryBytes: number;
  /** The PC's memory that is free now, in bytes (`os.freemem`). */
  readonly freeMemoryBytes: () => number;
  /** What each GPU form needs of an adapter (`vk_ready/limits.json`). */
  readonly needs: RoomFormFacts["needs"];
  /** The manifest's `hostParams`. */
  readonly hostParams: Readonly<Record<string, unknown>>;
  /** Whether the room's data lies beside the archive. */
  readonly dataPresent: () => Promise<boolean>;
  /** Settings: the highest form allowed, or "off". */
  readonly choice: () => RoomForm | "off";
  readonly startData: (onGone: (code: number) => void) => RoomDataHost<Port>;
  /** The app's page as it looks now, JPEG (ADR 0068 §26). */
  readonly capture: () => Promise<Uint8Array | null>;
  readonly send: (event: RoomHostEvent) => void;
  /** Hand the interface's page a port to the data worker, for the frame. */
  readonly sendPort: (port: Port) => void;
  readonly now: () => number;
  readonly today: () => Date;
  /**
   * The working sets of every process of the app, summed, in bytes: what
   * the memory line (§9) is read against. null where it cannot be read.
   */
  readonly memoryBytes: () => number | null;
  /** Call back once, later. */
  readonly later: (ms: number, cb: () => void) => void;
  /** The touchable scene's minutes and line; the app's own when left out. */
  readonly sceneLimits?: RoomSceneLimits;
}

export interface RoomHost {
  /** The interface's page reports its adapter, or null for none. */
  adapter(report: RoomAdapterReport | null): void;
  /** The form offered now, and why higher ones were passed over. */
  decision(): Promise<RoomFormDecision>;
  /** Ask for the room. Resolves to whether it opens. */
  enter(by: RoomEntry): Promise<boolean>;
  /** The frame's door said hello: give it the data worker's port. */
  doorHello(): Promise<boolean>;
  /** A report of the room's page. */
  report(m: RoomPageReport): void;
  /** The app's own way back, and the keys the room passed on. */
  askLeave(): void;
  /** The frame is gone: the way back played, or the interface cut it. */
  left(): void;
  /** The room stopped answering, or never loaded (the interface's watch). */
  dead(): void;
  approvals(waiting: number): void;
  /** A run ended or failed, or she spoke at a checkpoint, with the room
   *  over the app (§8): the monitor glows, now or once the way in has
   *  played. */
  glow(): void;
  window(state: RoomWindow): void;
  tick(): void;
  /** The interface reloaded. */
  reload(): void;
  /** What the interface says of itself; null for a report that is none. */
  facts(facts: RoomInterfaceFacts | null): void;
  interfaceFacts(): RoomInterfaceFacts | null;
  /** Standby's rest: a shown room holds its picture from now on. */
  rest(): void;
  /** The GPU process died: the form the page draws is not tried again in
   *  this run. The page goes a form lower by itself. */
  gpuGone(): void;
  /** The screen locked or the machine went to sleep: the room closes at
   *  once, as for a window closed to the tray. */
  away(): void;
  /** The door: the room was pressed (§6, the touchable scene's clock). */
  press(): void;
  state(): RoomGuardState;
  /** The touchable scene, as main follows it. */
  scene(): RoomSceneState;
  /** Stop everything; the app is quitting. */
  dispose(): void;
}

export function createRoomHost<Port>(deps: RoomHostDeps<Port>): RoomHost {
  let guard: RoomGuardState = ROOM_GUARD_START;
  let adapter: RoomAdapterReport | null = null;
  const failed: RoomForm[] = [];
  /** The form this entry was decided for, or the one the page fell to. */
  let form: RoomForm | null = null;
  let iface: RoomInterfaceFacts | null = null;
  /** The shown room holds its picture (standby's rest). */
  let resting = false;
  /** This entry's page was started still (reduced motion). */
  let openedStill = false;
  /** The monitor glows in this entry, or will once the way in has played. */
  let owed = false;
  let scene: RoomSceneState = ROOM_SCENE_START;
  let data: RoomDataHost<Port> | null = null;
  /** Counts entries, so that a late answer of an earlier one changes nothing. */
  let entry = 0;

  async function decision(): Promise<RoomFormDecision> {
    const present = await deps.dataPresent();
    return decideRoomForm({
      platform: deps.platform,
      totalMemoryBytes: deps.totalMemoryBytes,
      freeMemoryBytes: deps.freeMemoryBytes(),
      adapter,
      needs: deps.needs,
      data: { flat: present, rest: present, live: present },
      choice: deps.choice(),
      failed,
    });
  }

  function stopData(): void {
    const was = data;
    data = null;
    was?.stop();
  }

  /** The form in use failed: it is not tried again in this run. */
  function formFailed(): void {
    if (form !== null && !failed.includes(form)) failed.push(form);
  }

  function step(event: RoomGuardEvent, why: string): void {
    const was = guard.phase;
    const next = stepRoomGuard(guard, event, deps.now());
    guard = next.state;
    if (next.action === "play_back") {
      // A resting room draws again first, so the way back is the move and
      // not still mode's cut.
      if (resting) deps.send({ type: "still", on: false });
      resting = false;
      deps.send({ type: "play_back" });
    } else if (next.action === "cut") {
      deps.send({
        type: "cut",
        why,
        ...(event.kind === "dead" ? { failed: true as const } : {}),
      });
    }
    if (guard.phase === "closed" && was !== "closed") {
      entry += 1;
      form = null;
      resting = false;
      owed = false;
      scene = ROOM_SCENE_START;
      stopData();
    }
  }

  /**
   * The touchable scene (§6, §9): the keeper decides, and its one action
   * is carried out here. Nothing is asked of a room that is not open.
   */
  function sceneStep(event: RoomSceneEvent): void {
    if (guard.phase === "closed") return;
    const next = stepRoomScene(
      scene,
      event,
      {
        shown: guard.phase === "shown",
        by: guard.by,
        form,
        still: openedStill || resting,
        memoryFree: liveFitsFreeMemory(adapter, deps.freeMemoryBytes()),
      },
      deps.now(),
      deps.sceneLimits,
    );
    scene = next.state;
    if (next.action === "build") deps.send({ type: "scene", do: "build" });
    else if (next.action === "letgo") deps.send({ type: "scene", do: "letgo" });
    else if (next.action === "over_line") {
      // Past the memory line: the scene ends at once and the touchable form
      // is not offered again in this run. The rest view stays. A plain
      // let-go would wait for her hair, and a press meanwhile keeps the
      // scene.
      if (!failed.includes("live")) failed.push("live");
      form = "rest";
      deps.send({ type: "scene", do: "drop" });
    } else if (next.action === "wait") {
      const mine = entry;
      deps.later(ROOM_SCENE_WAKE_WAIT_MS, () => {
        if (entry === mine) sceneStep({ kind: "due" });
      });
    }
  }

  async function enter(by: RoomEntry): Promise<boolean> {
    if (guard.phase !== "closed") return false;
    const chosen = (await decision()).form;
    if (chosen === null || guard.phase !== "closed") return false;
    // A page that counts as hidden has drawn nothing since it was last
    // seen: the picture taken of it for the monitor would be an old frame,
    // the room itself when the room was the last thing drawn (ADR 0090
    // amendment 2026-12-20, question 46).
    if (iface?.pageHidden === true) return false;
    const next = stepRoomGuard(guard, { kind: "enter", by }, deps.now());
    guard = next.state;
    if (next.action !== "open") return false;
    const mine = ++entry;
    form = chosen;
    resting = false;
    owed = false;
    scene = ROOM_SCENE_START;
    // Read once: the page is started with it, and the scene follows it.
    const still = iface?.reducedMotion === true;
    openedStill = still;
    const stillMine = (): boolean =>
      entry === mine && guard.phase === "opening";
    try {
      data = deps.startData((code) => {
        if (entry !== mine) return;
        data = null;
        formFailed();
        deps.send({ type: "data_gone", code });
      });
      const worker = data;
      const [picture] = await Promise.all([
        deps.capture().catch(() => null),
        worker.ready,
      ]);
      if (!stillMine()) return false;
      deps.send({
        type: "open",
        by,
        form: chosen,
        config: roomPageConfig({
          form: chosen,
          now: deps.today(),
          hostParams: deps.hostParams,
          still,
          // As `room-scene.ts` builds: by hand, touchable, not still.
          scene: chosen === "live" && by === "hand" && !still,
        }),
        host: ROOM_HOST_SETTINGS,
        picture,
      });
      return true;
    } catch {
      // The data worker did not start: nothing was mounted, nothing to cut.
      if (entry === mine) {
        formFailed();
        entry += 1;
        form = null;
        guard = stepRoomGuard(guard, { kind: "dead" }, deps.now()).state;
        stopData();
      }
      return false;
    }
  }

  async function doorHello(): Promise<boolean> {
    const worker = data;
    if (worker === null || guard.phase === "closed") return false;
    try {
      await worker.ready;
      if (data !== worker || !worker.alive) return false;
      deps.sendPort(worker.portForPage());
      return true;
    } catch {
      return false;
    }
  }

  function report(m: RoomPageReport): void {
    if (m.kind === "screen") {
      if (m.what === "entered") {
        const arrived = guard.phase === "opening";
        step({ kind: "entered" }, "");
        sceneStep({ kind: "entered" });
        if (arrived && owed) deps.send({ type: "glow" });
      } else if (m.what === "ask leave") step({ kind: "ask_leave" }, "");
      else if (m.what === "left") step({ kind: "left" }, "");
      else if (m.what === "failed") {
        formFailed();
        step({ kind: "dead" }, "the room's screen failed");
      }
    } else if (m.kind === "failed") {
      formFailed();
      step({ kind: "dead" }, "the room failed");
    } else if (m.kind === "state" && m.state === "fallback") {
      // The page went a form lower by itself (a lost device, a failed
      // build) and goes on drawing. The form it left is not tried again.
      // A page opened in the picture-only form says the same words on its
      // way there ("the rest form is refused"): nothing failed, and no
      // form is marked.
      if (guard.phase === "closed" || form === null || form === "flat") return;
      const from = m.from === "live" || m.from === "rest" ? m.from : null;
      if (from === null) return;
      // Without the rest view there is no touchable scene either: it is
      // drawn on the rest view's device.
      const lost: readonly RoomForm[] =
        from === "rest" ? ["rest", "live"] : ["live"];
      for (const f of lost) if (!failed.includes(f)) failed.push(f);
      form = from === "live" ? "rest" : "flat";
      sceneStep({ kind: "page", state: "fallback" });
    } else if (m.kind === "state" && typeof m.state === "string") {
      // What the page says of the touchable scene: building, touch, letgo,
      // rest again, a build refused.
      sceneStep({ kind: "page", state: m.state });
    }
  }

  return {
    adapter(reportOrNull) {
      adapter = reportOrNull;
    },
    decision,
    enter,
    doorHello,
    report,
    askLeave: () => step({ kind: "ask_leave" }, ""),
    left: () => step({ kind: "left" }, ""),
    dead() {
      formFailed();
      step({ kind: "dead" }, "the room stopped answering");
    },
    approvals: (waiting) =>
      step({ kind: "approvals", waiting }, "an approval is waiting"),
    glow() {
      if (owed || (guard.phase !== "opening" && guard.phase !== "shown"))
        return;
      owed = true;
      if (guard.phase === "shown") deps.send({ type: "glow" });
    },
    window: (state) =>
      step({ kind: "window", window: state }, "the window is not on screen"),
    tick() {
      step({ kind: "tick" }, "the window stayed minimised");
      // The memory line is read only while a scene is loaded (§9).
      const loaded = scene.phase === "building" || scene.phase === "touch";
      sceneStep({
        kind: "tick",
        memoryBytes: loaded ? deps.memoryBytes() : null,
      });
    },
    reload() {
      // The page that said them is gone: standby waits for the new one's.
      iface = null;
      step({ kind: "reload" }, "the interface reloaded");
    },
    facts(next) {
      iface = next;
    },
    interfaceFacts: () => iface,
    rest() {
      if (guard.phase !== "shown" || resting) return;
      resting = true;
      deps.send({ type: "still", on: true });
    },
    gpuGone() {
      if (guard.phase !== "closed" && form !== "flat") formFailed();
    },
    away: () => step({ kind: "away" }, "the screen is locked or asleep"),
    press: () => sceneStep({ kind: "press" }),
    state: () => guard,
    scene: () => scene,
    dispose() {
      entry += 1;
      form = null;
      resting = false;
      owed = false;
      scene = ROOM_SCENE_START;
      guard = stepRoomGuard(guard, { kind: "dead" }, deps.now()).state;
      stopData();
    },
  };
}
