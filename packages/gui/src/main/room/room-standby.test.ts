import { describe, expect, it } from "vitest";
import {
  DEFAULT_STANDBY_MINUTES,
  normalizeStandbyMinutes,
  STANDBY_REST_AFTER_MS,
  type StandbyFacts,
  type StandbyRefusal,
  standbyRefusal,
  standbyRests,
  trackIdle,
} from "./room-standby.js";

function facts(over: Partial<StandbyFacts> = {}): StandbyFacts {
  return {
    enabled: true,
    afterMinutes: 10,
    roomOffered: true,
    roomOpen: false,
    idleSeconds: 600,
    focusedAtLastInput: true,
    windowShown: true,
    windowMinimized: false,
    pageHidden: false,
    screenLocked: false,
    turnInFlight: false,
    runInFlight: false,
    approvalWaiting: false,
    overlayOpen: false,
    voicePlaying: false,
    assistiveTechnology: false,
    onBattery: false,
    reducedMotion: false,
    ...over,
  };
}

describe("standbyRefusal", () => {
  it("lets standby start after the wait, with nothing in the way", () => {
    expect(standbyRefusal(facts())).toBeNull();
  });

  it("waits for the whole wait", () => {
    expect(standbyRefusal(facts({ idleSeconds: 599 }))).toBe("not_idle");
    expect(standbyRefusal(facts({ afterMinutes: 30, idleSeconds: 1799 }))).toBe(
      "not_idle",
    );
    expect(
      standbyRefusal(facts({ afterMinutes: 5, idleSeconds: 300 })),
    ).toBeNull();
  });

  it("does not read a NaN idle time as idle", () => {
    expect(standbyRefusal(facts({ idleSeconds: Number.NaN }))).toBe("not_idle");
  });

  const cases: [Partial<StandbyFacts>, StandbyRefusal][] = [
    [{ enabled: false }, "off"],
    [{ roomOffered: false }, "not_offered"],
    [{ roomOpen: true }, "open"],
    [{ reducedMotion: true }, "reduced_motion"],
    [{ assistiveTechnology: true }, "assistive"],
    [{ windowShown: false }, "hidden"],
    [{ windowMinimized: true }, "minimized"],
    [{ pageHidden: true }, "page_hidden"],
    [{ screenLocked: true }, "locked"],
    [{ approvalWaiting: true }, "approval"],
    [{ turnInFlight: true }, "turn"],
    [{ runInFlight: true }, "run"],
    [{ overlayOpen: true }, "overlay"],
    [{ voicePlaying: true }, "voice"],
    [{ onBattery: true }, "battery"],
    [{ focusedAtLastInput: false }, "not_focused"],
  ];
  it.each(cases)("refuses on %j", (over, why) => {
    expect(standbyRefusal(facts(over))).toBe(why);
  });

  it("names the Trailblazer's choice before anything else", () => {
    expect(
      standbyRefusal(
        facts({ enabled: false, approvalWaiting: true, idleSeconds: 0 }),
      ),
    ).toBe("off");
  });

  it("names an approval before a turn or the idle time", () => {
    expect(
      standbyRefusal(
        facts({ approvalWaiting: true, turnInFlight: true, idleSeconds: 0 }),
      ),
    ).toBe("approval");
  });
});

describe("normalizeStandbyMinutes", () => {
  it("keeps an offered wait and replaces anything else", () => {
    expect(normalizeStandbyMinutes(5)).toBe(5);
    expect(normalizeStandbyMinutes(30)).toBe(30);
    expect(normalizeStandbyMinutes(7)).toBe(DEFAULT_STANDBY_MINUTES);
    expect(normalizeStandbyMinutes("10")).toBe(DEFAULT_STANDBY_MINUTES);
    expect(normalizeStandbyMinutes(undefined)).toBe(DEFAULT_STANDBY_MINUTES);
  });
});

describe("trackIdle", () => {
  it("starts from the focus it first sees", () => {
    expect(trackIdle(null, { idleSeconds: 0, focused: true, now: 0 })).toEqual({
      idleSeconds: 0,
      at: 0,
      focusedAtLastInput: true,
    });
  });

  it("keeps the focus seen at the last input while nobody touches the machine", () => {
    let t = trackIdle(null, { idleSeconds: 1, focused: true, now: 0 });
    // The window loses focus by itself (another program came forward).
    t = trackIdle(t, { idleSeconds: 6, focused: false, now: 5_000 });
    t = trackIdle(t, { idleSeconds: 11, focused: false, now: 10_000 });
    expect(t.focusedAtLastInput).toBe(true);
    expect(t.idleSeconds).toBe(11);
  });

  it("reads the focus again when an input came between two samples", () => {
    let t = trackIdle(null, { idleSeconds: 300, focused: true, now: 0 });
    // Five seconds later the counter is back at 2: somebody typed, in
    // another program.
    t = trackIdle(t, { idleSeconds: 2, focused: false, now: 5_000 });
    expect(t.focusedAtLastInput).toBe(false);
  });

  it("sees an input even when the counter grew again past its old value", () => {
    let t = trackIdle(null, { idleSeconds: 3, focused: true, now: 0 });
    // A minute passed (the timer was late) and the counter reads 20: an
    // input came 20 s ago, with the window not focused.
    t = trackIdle(t, { idleSeconds: 20, focused: false, now: 60_000 });
    expect(t.focusedAtLastInput).toBe(false);
  });

  it("does not take a whole-second counter or a late timer for an input", () => {
    let t = trackIdle(null, { idleSeconds: 10, focused: true, now: 0 });
    t = trackIdle(t, { idleSeconds: 14, focused: false, now: 5_400 });
    expect(t.focusedAtLastInput).toBe(true);
  });

  it("reads the focus again when the clock went back", () => {
    let t = trackIdle(null, { idleSeconds: 10, focused: true, now: 10_000 });
    t = trackIdle(t, { idleSeconds: 15, focused: false, now: 4_000 });
    expect(t.focusedAtLastInput).toBe(false);
  });
});

describe("standbyRests", () => {
  it("holds the picture after half an hour", () => {
    expect(standbyRests(STANDBY_REST_AFTER_MS - 1)).toBe(false);
    expect(standbyRests(STANDBY_REST_AFTER_MS)).toBe(true);
  });
});
