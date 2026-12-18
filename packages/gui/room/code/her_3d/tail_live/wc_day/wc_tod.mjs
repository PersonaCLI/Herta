// JOB L4a, unit WC (own): ONE TIME PARAMETER FOR THE DAY (TIME_OF_DAY_PLAN.md WC step 2). The table, its interpolation, the lamp's
// default and weights15 are WA's (wa_weights/wa_tod.mjs, imported where it is, unchanged); tod.json is WA's (ruling 1: the plan's
// table, nothing else decides a weight). This module only decides, per frame f of a run, the time of day and the lamp:
//   --param tod=HH:MM[:SS]       the time of day at frame 0
//   --param todrate=<x>          minutes of the day per second of the page (default 0: the time stands still). A frame is 1/60 s,
//                                so the day advances x seconds a frame: daySec(f) = tod + f * x (exact for integer x; todrate=60
//                                is one minute a frame, todrate=1/60 is real time)
//   --param lamp=on|off|auto     auto (the default) = the table's lamp default at the frame's time (on 16:00 to 23:30)
//   --param lampsw=<f>:<on|off>[,...]   the lamp switched at frame f; a switch overrides the default (and lamp=) from that frame on,
//                                until the next switch
//   The lamp's weight follows its target: when the target changes at frame f (by the default's time or by a switch), frame f + k
//   (k = 0 .. 11) has lam = from + (k + 1) / 12 (to - from), from = lam at frame f - 1; from f + 11 on lam = to exactly (WA's ramp;
//   a change during a ramp starts a new ramp from where lam is). Frame 0 takes its target with no ramp.
//   weights(f) = weights15(rowAt(tod, daySec(f) / 60), lam(f))   (WA's arithmetic, float64; the page writes float32 uniforms)
//   The clock (wc_clock_gpu.mjs) shows daySec(f): the hands step once a minute of the day; the pendulum swings on the page's own
//   time (frame / 60 s), so that a fast day does not alias it.
import { rowAt, lampDefault, weights15, toMin, WA_TOD_VERSION } from "/live/wa_weights/wa_tod.mjs";

export const WC_TOD_VERSION = "l4a-wc-tod-1";

export function parseTod(s) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s));
  if (!m) throw new Error("WC: --param tod=HH:MM[:SS]");
  const h = Number(m[1]), mi = Number(m[2]), se = Number(m[3] || 0);
  if (h > 23 || mi > 59 || se > 59) throw new Error("WC: tod out of range");
  return h * 3600 + mi * 60 + se;
}

const parseRate = (s) => {
  if (s === undefined || s === null || s === "") return 0;
  const t = String(s);
  if (t.includes("/")) { const [a, b] = t.split("/").map(Number); return a / b; }
  return Number(t);
};

// the run's day: { t0, rate, daySec(f), lamAt(f), at(f) (the fifteen numbers), dynamic, desc }
export function wcDay(prm, tod) {
  const t0 = parseTod(prm.tod);
  const rate = parseRate(prm.todrate);
  if (!(rate >= 0) || !Number.isFinite(rate)) throw new Error("WC: todrate >= 0");
  const lampMode = prm.lamp === undefined ? "auto" : String(prm.lamp);
  if (!["on", "off", "auto"].includes(lampMode)) throw new Error("WC: lamp=on|off|auto");
  if (prm.gw || prm.preset || prm.gwramp) throw new Error("WC: tod with gw / preset / gwramp");
  const sw = [];
  for (const s of String(prm.lampsw || "").split(",").filter(Boolean)) {
    const [f, o] = s.split(":");
    const to = o === "on" ? 1 : o === "off" ? 0 : NaN;
    if (!(to === 0 || to === 1) || !(Number(f) >= 0)) throw new Error("WC: lampsw=<f>:<on|off>");
    sw.push({ f: Number(f), to });
  }
  sw.sort((a, b) => a.f - b.f);
  const N = tod.rules.lamp_ramp_frames;
  const daySec = (f) => (rate === 0 ? t0 : t0 + f * rate);
  const target = (f) => {
    let t = null;
    for (const e of sw) { if (f >= e.f) t = e.to; else break; }
    if (t !== null) return t;
    if (lampMode === "on") return 1;
    if (lampMode === "off") return 0;
    return lampDefault(tod, daySec(f) / 60) ? 1 : 0;
  };
  // lam per frame, computed in order (memo)
  const lams = [];
  let ramp = null;   // { f0, from, to }
  const lamAt = (f) => {
    while (lams.length <= f) {
      const g = lams.length;
      const tg = target(g);
      if (g === 0) { lams.push(tg); ramp = null; continue; }
      const prevT = target(g - 1);
      if (tg !== prevT) ramp = { f0: g, from: lams[g - 1], to: tg };
      if (ramp) {
        const s = Math.min(1, (g - ramp.f0 + 1) / N);
        lams.push(s === 1 ? ramp.to : ramp.from + s * (ramp.to - ramp.from));
        if (s === 1) ramp = null;
      } else lams.push(tg);
    }
    return lams[f];
  };
  const memo = new Map();
  const at = (f) => {
    if (memo.has(f)) return memo.get(f);
    const w = weights15(rowAt(tod, daySec(f) / 60), lamAt(f));
    memo.set(f, w);
    return w;
  };
  const dynamic = rate > 0 || sw.length > 0;
  return {
    t0, rate, daySec, lamAt, at, dynamic, lampMode, switches: sw,
    desc: { version: WC_TOD_VERSION, waTodVersion: WA_TOD_VERSION, tod: String(prm.tod), t0Sec: t0, todrate: rate, lamp: lampMode, lampsw: sw, rampFrames: N, dynamic },
  };
}

export const hhmmss = (sec) => { const s = ((Math.floor(sec) % 86400) + 86400) % 86400; return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, "0")).join(":"); };
export { toMin };
