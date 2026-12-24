import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROOM_HOST_SETTINGS,
  ROOM_PAGE_ENGINE,
  roomPageConfig,
  roomTimeOfDay,
} from "./room-config.js";

const manifest = JSON.parse(
  readFileSync(
    join(__dirname, "..", "..", "..", "room", "manifest.json"),
    "utf8",
  ),
) as { hostParams: Record<string, string>; files: { path: string }[] };

const at = new Date(2026, 11, 18, 7, 5, 9);
const config = (form: "flat" | "rest" | "live" = "rest", scene = true) =>
  roomPageConfig({ form, now: at, hostParams: manifest.hostParams, scene });

/** The page's settings in the study's long session of 2026-12-18, less the
 *  three that were the session's own (its events file, its signal script,
 *  its fixed time of day) and five that chose the ponytail of 0.2.0 and its
 *  parts, which the engine no longer has. */
const MEASURED: Record<string, string> = {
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
  leg: "swing:100000000:1",
  props: "1",
  ticks: "clock",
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
  prime: "1",
  held: "1",
  history: "1",
  overlap: "1",
  late: "1",
  warm: "1",
  stage: "rest",
  wake: "fast",
  prewarmwait: "1",
  restpack: "rtx",
  warmlist: "rtx",
};

describe("roomPageConfig", () => {
  it("gives the page the settings its measured sessions had, her stocking's pull among them", () => {
    expect(config().params).toEqual({
      ...MEASURED,
      events: "dom",
      tod: "07:05:09",
      // The scene may begin while the camera moves (a room that builds it).
      manualentry: "1",
      // The measured sessions ticked as fast as the GPU answered; in the
      // app a scene in which nothing moves waits between two ticks.
      sleeptick: "33",
      // The measured sessions had one pointer everywhere; in the app it
      // is a hand over what a press would take.
      hand: "1",
      // The measured sessions swung her leg after 90 s without a press;
      // the app's scene swings it sooner and whatever is pressed.
      swingfirst: "20000",
      swingmin: "40000",
      swingmax: "90000",
      swingpress: "hold",
      // The measured sessions had no picture-only form; in the app its
      // day runs with the clock.
      flatrate: "1",
      // The measured sessions had the patch on her shin; the manifest now
      // asks for the whole stocking, simulated on the graphics card.
      stock: "net",
    });
  });

  it("asks for the scene's warm-up only in a room that builds the scene", () => {
    expect("prewarm" in config("live", true).params).toBe(false);
    expect(config("live", false).params.prewarm).toBe("0");
    expect(config("rest", false).params.prewarm).toBe("0");
    const sly = roomPageConfig({
      form: "rest",
      now: at,
      hostParams: { prewarm: "1" },
      scene: false,
    });
    expect(sly.params.prewarm).toBe("0");
  });

  it("lets the scene begin during the move only in a room that builds it", () => {
    expect(config("live", true).params.manualentry).toBe("1");
    expect("manualentry" in config("live", false).params).toBe(false);
    expect("manualentry" in config("rest", false).params).toBe(false);
    const sly = roomPageConfig({
      form: "rest",
      now: at,
      hostParams: { manualentry: "1" },
      scene: false,
    });
    expect("manualentry" in sly.params).toBe(false);
  });

  it("takes the rest picture, warm-up list and stocking from the manifest", () => {
    expect(manifest.hostParams).toEqual({
      restpack: "rtx",
      warmlist: "rtx",
      stock: "net",
    });
    const other = roomPageConfig({
      form: "rest",
      now: at,
      hostParams: { restpack: "b", warmlist: "c", "bad key": "x", n: 3 },
      scene: false,
    });
    expect(other.params.restpack).toBe("b");
    expect(other.params.warmlist).toBe("c");
    expect(other.params["bad key"]).toBeUndefined();
    expect(other.params.n).toBeUndefined();
  });

  it("starts the room still only on main's word, never on the manifest's", () => {
    const plain = roomPageConfig({
      form: "rest",
      now: at,
      hostParams: { still: "1" },
      scene: false,
    });
    expect("still" in plain.params).toBe(false);
    const still = roomPageConfig({
      form: "flat",
      now: at,
      hostParams: {},
      still: true,
      scene: false,
    });
    expect(still.params.still).toBe("1");
  });

  it("never passes a test's switch, whatever the manifest says", () => {
    const sly = roomPageConfig({
      form: "rest",
      now: at,
      hostParams: {
        test: "1",
        sig: "x.json",
        demo: "1",
        screen: "0",
        vkrec: "1",
      },
      scene: false,
    });
    for (const name of ["test", "sig", "demo", "screen", "vkrec", "app"]) {
      expect(sly.params[name], name).toBeUndefined();
    }
  });

  it("opens the picture alone for the picture's form, the rest view for the others", () => {
    expect(config("flat").form).toBe("flat");
    expect(config("rest").form).toBe("rest");
    expect(config("live").form).toBe("rest");
  });

  it("names the room's module on the room's origin, a file the manifest lists", () => {
    const c = config();
    expect(c.testUrl).toBe("herta-room://room/live/vd_stage/room.mjs");
    expect(manifest.files.map((f) => f.path)).toContain(c.test);
    expect(c).toMatchObject({ backend: "webgpu", gpu: "low", page: "room" });
    expect(c.out).toBeNull();
    expect(c.study).toBe(false);
  });

  it("knows the data folder by a made-up name, and holds no path of this PC", () => {
    const c = config();
    expect(c.roots).toEqual({
      engine: ROOM_PAGE_ENGINE,
      h3: `${ROOM_PAGE_ENGINE}/her_3d`,
      live: `${ROOM_PAGE_ENGINE}/her_3d/tail_live`,
      s2: `${ROOM_PAGE_ENGINE}/stage2`,
    });
    expect(JSON.stringify(c)).not.toMatch(
      /Users|AppData|Program Files|\/home\//,
    );
  });
});

describe("roomTimeOfDay", () => {
  it("is the machine's own clock, two digits each", () => {
    expect(roomTimeOfDay(at)).toBe("07:05:09");
    expect(roomTimeOfDay(new Date(2026, 0, 1, 23, 59, 0))).toBe("23:59:00");
    expect(roomTimeOfDay(new Date(2026, 0, 1, 0, 0, 0))).toBe("00:00:00");
  });
});

describe("ROOM_HOST_SETTINGS", () => {
  it("records and plays nothing, and takes the pointer and the keys", () => {
    expect(ROOM_HOST_SETTINGS).toMatchObject({
      record: false,
      play: null,
      hidden: false,
      eventsDom: true,
      ticksClock: true,
    });
    expect(Object.isFrozen(ROOM_HOST_SETTINGS)).toBe(true);
  });
});
