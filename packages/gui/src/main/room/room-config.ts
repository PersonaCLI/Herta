import type { RoomForm } from "./room-form.js";
import { ROOM_ORIGIN } from "./room-origin.js";

/**
 * What the room's page is told when it starts (ADR 0090): the settings the
 * engine's host script asks its door for. They are the settings the study's
 * own host gave the page in every measured session, less everything that
 * was a test's: no test switch, no signal script, no recorder.
 *
 * Pure, and with no path of this PC in it: the page knows the data folder
 * by a made-up name, which the data worker maps (`room-data.ts`).
 */

/** The name the page knows the data folder by. Never a real folder. */
export const ROOM_PAGE_ENGINE = "X:/room";

export interface RoomPageConfig {
  readonly backend: "webgpu";
  /**
   * The engine asks for an adapter by this word; Chromium gives the room
   * the adapter of the app's GPU process whatever it asks (ADR 0090 §9, as
   * amended). `low` is the request that wakes nothing where one is honoured.
   */
  readonly gpu: "low";
  readonly testUrl: string;
  readonly test: string;
  readonly roots: {
    readonly engine: string;
    readonly h3: string;
    readonly live: string;
    readonly s2: string;
  };
  readonly params: Readonly<Record<string, string>>;
  readonly out: null;
  readonly label: string;
  readonly show: true;
  /** The form the page opens first: the picture alone, or the rest view. */
  readonly form: "flat" | "rest";
  readonly page: "room";
  readonly study: false;
}

/** The study's recorder and player, all off, and the keys and pointer on. */
export const ROOM_HOST_SETTINGS = Object.freeze({
  record: false,
  play: null,
  playCut: null,
  playAgain: null,
  countsEvery: 30,
  hidden: false,
  eventsDom: true,
  ticksClock: true,
});
export type RoomHostSettings = typeof ROOM_HOST_SETTINGS;

/** The scene's own settings, as every measured session of the page had them. */
const ENGINE_PARAMS: Readonly<Record<string, string>> = {
  M: "1",
  indexed: "1",
  strandsmod: "wa_weights/strands_ordered.mjs",
  rib: "1",
  fac: "lf_page/prep/fac.npy",
  shade: "lf_page/prep/shade_lf.json",
  light: "lf_page/prep/light_lf.json",
  mode: "live",
  level: "A",
  lamp: "auto",
  todrate: "0",
  // The picture-only form has no scene, and its day runs with the clock.
  // Its rate was `todrate`'s, which the scene needs at 0: its light and its
  // hands stood at the entry time while the pendulum moved.
  flatrate: "1",
  leg: "swing:100000000:1",
  // Her leg swings by itself: first 20 s after the scene appears, then
  // after a wait of 40 to 90 s each time. A press does not start the wait
  // again; it only holds a swing back while the pointer is down (the
  // owner, 2026-12-18: at 90 s without a press, then four to ten minutes,
  // the swing was never seen).
  swingfirst: "20000",
  swingmin: "40000",
  swingmax: "90000",
  swingpress: "hold",
  props: "1",
  // Her stocking can be pulled (the owner, 2026-12-18; question 11 held it
  // back until then). The engine makes it ready unless it is told
  // `stocking: "0"`, so nothing is sent for it.
  // While nothing in the scene moves and nothing is pressed, its loop waits
  // this many milliseconds between two ticks, or until an event comes.
  // Without it the loop ran as fast as the GPU answered: about 350 ticks a
  // second in a shown window, most of one core, with nothing to draw (the
  // owner's look, 2026-12-18).
  sleeptick: "33",
  // The pointer is an open hand over what a press would take, and a closed
  // one while a thing is held (the owner, 2026-12-19: nothing showed what
  // could be taken). The room's page decides it by the scene's own pick;
  // nothing of it reaches main.
  hand: "1",
  // She breathes (the owner, 2026-12-30), in the rest view and in the
  // touchable scene, by one clock, so nothing jumps where one gives way to
  // the other. The still mode does not, nor does the picture-only form.
  breath: "1",
  ticks: "clock",
  events: "dom",
  vcwin: "1",
  vbread: "0",
  png: "0",
  vid: "0",
  pbpng: "0",
  vbchunk: "10",
  last: "1000000000",
  weighted: "1",
  accu: "rg32float",
  stream: "1",
  held: "1",
  history: "1",
  overlap: "1",
  late: "1",
  stage: "rest",
  wake: "fast",
  prewarmwait: "1",
};

/** A name the page must never be given by the app: each is a test's. */
const TEST_ONLY = [
  "test",
  "sig",
  "demo",
  "app",
  "screen",
  "timehold",
  "restticks",
  "glass",
  "coat",
  "lutfull",
  "glassgl",
  "vkreq",
  "vkrec",
  "playclock",
];

/** The machine's time of day, `HH:MM:SS`: the room's light is the clock's. */
export function roomTimeOfDay(now: Date): string {
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
}

export interface RoomPageConfigOptions {
  /** The form main decided on (`room-form.ts`). */
  readonly form: RoomForm;
  readonly now: Date;
  /**
   * The manifest's `hostParams`: which saved rest picture and which
   * warm-up list.
   */
  readonly hostParams: Readonly<Record<string, unknown>>;
  /**
   * Reduced motion (§9): the room starts in its still mode. It shows its
   * picture, steps the clock once a minute, answers no touch, and both
   * ways are a cut.
   */
  readonly still?: boolean;
  /**
   * The touchable scene is built in this room: entered by hand in the
   * touchable form, and not still. Only then does the page compile the
   * scene's shaders ahead while the rest view shows. A room that builds
   * no scene (standby's, a still one, a lower form's) is told not to: the
   * engine's `wake: "fast"` asked for it in every room.
   *
   * Only then, too, may the page begin the scene while the camera still
   * moves (`manualentry`): it reads the scene's largest files during the
   * move and builds as soon as the rest view stands. Main's own `build`,
   * said when the move has ended, then finds the scene under way.
   */
  readonly scene: boolean;
}

export function roomPageConfig(opts: RoomPageConfigOptions): RoomPageConfig {
  const params: Record<string, string> = { ...ENGINE_PARAMS };
  for (const [key, value] of Object.entries(opts.hostParams)) {
    if (typeof value === "string" && /^[a-z0-9_]+$/i.test(key)) {
      params[key] = value;
    }
  }
  params.tod = roomTimeOfDay(opts.now);
  for (const name of TEST_ONLY) delete params[name];
  // Main's alone to say: the manifest cannot start a room still.
  if (opts.still === true) params.still = "1";
  else delete params.still;
  // Main's alone to say, as `still` is.
  if (opts.scene) {
    delete params.prewarm;
    params.manualentry = "1";
  } else {
    params.prewarm = "0";
    delete params.manualentry;
  }
  return {
    backend: "webgpu",
    gpu: "low",
    testUrl: `${ROOM_ORIGIN}/live/vd_stage/room.mjs`,
    test: "her_3d/tail_live/vd_stage/room.mjs",
    roots: {
      engine: ROOM_PAGE_ENGINE,
      h3: `${ROOM_PAGE_ENGINE}/her_3d`,
      live: `${ROOM_PAGE_ENGINE}/her_3d/tail_live`,
      s2: `${ROOM_PAGE_ENGINE}/stage2`,
    },
    params,
    out: null,
    label: "Herta",
    show: true,
    form: opts.form === "flat" ? "flat" : "rest",
    page: "room",
    study: false,
  };
}
