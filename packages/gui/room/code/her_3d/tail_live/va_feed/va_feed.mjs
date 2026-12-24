// JOB L7b2, unit VA, step 5 (own code): THE FEED. From a person's pointer and keys (events) and the times of the drawn frames
// (ticks), everything the page does with them, frame by frame. It imports only its own folder (va_day.mjs, va_pick.mjs); no
// clock, no random source, no dependency, no Node-only call: the same files load in a page, in a page's worker and in Node, and
// the page is held to Node's bytes (unit VB).
//
// UNITS. Times: the caller's ms (events' `ms` and ticks' `ms`, one clock: the page's performance.now() or a file's numbers)
// become whole UNITS of 1/60,000,000 s by Math.round(ms * 60000) (va_day.mjs: a sixtieth of a second is 1,000,000 units, a hair
// step of 1/120 s 500,000). Every comparison of times in this file is between whole numbers, so it is exact. Positions: frame
// pixels of A1 (2048 x 1152, origin top left, centres at i + 0.5). The hair's times are SECONDS OF THE HAIR (its frames are
// 1/60 s of its own time, one per drawn frame, HAND_WINDOW_PLAN.md decision 1); the props' are SECONDS OF THEIR MODULE
// (sb_motion/sb_props.mjs: frame k covers [k/60, (k+1)/60)).
//
//   const feed = createFeed({ tod, wa, dayStartMs, legRows, fabricMode, propsMaxSteps })
//     tod: wa_weights/tod.json parsed; wa: { rowAt, lampDefault, weights15, toMin } of wa_weights/wa_tod.mjs; dayStartMs: the
//     time of the day at the first tick, ms after midnight (the page reads the machine's time ONCE, outside the feed);
//     legRows: the swing's length in rows (IN + one CYCLE + OUT); fabricMode: "step" (one fabric step a drawn frame: the files)
//     or "live" (the fabric's worker steps by itself on the clock and is sent the newest sample); propsMaxSteps: 8 (decision 2)
//   feed.event({ ms, type, x, y, key })   type: down | move | up | cancel | leave | key. In ms order (equal allowed).
//   feed.tick(ms, world) -> orders        one call a drawn frame, ms strictly increasing. world, what the page knows at the
//     frame's start: { propsPick(x, y) (the props' pick, a query; asked only at a pointer-down), grips (the seen grip points'
//     pixels at the leg's pose, [{node, x, y, z}], or null before the pull's data are made), fabricAwake (bool, the fabric's
//     state after the last orders), propsClicks (the chain's clicks the props' steps of the last orders made) }.
//
// WHAT A TICK DOES, in this order:
//   1. the chain's clicks of the last frame turn the lamp over (one turn a click);
//   2. every event with time <= the tick's, in order: a pointer-down takes ONE thing (va_pick.mjs, decision 4) and keeps it
//      until up, cancel or leave (a leave is the pointer leaving the picture: it lets go like an up); a second down while down
//      does nothing; the keys (L the lamp, ] and [ the next and previous time of the table, 0 the machine's time, S one swing of
//      the leg if it is still and the fabric asleep, D the line of numbers, H the keys' list);
//   3. THE HAIR (decision 3): the events of this tick's window (the last tick's time, this tick's time] are spread over the
//      hair's NEXT frame of time, in order and in proportion:
//      HQ = n x 1,000,000 + round((q - Qprev) x 1,000,000 / (Q - Qprev)) units, where tick n steps the hair's frame n (frame n
//      covers hair time [(n - 1), n] sixtieths, so the window lies one frame AFTER the frame stepped now: at sixty frames a
//      second this is the pointer one frame late, and the frame stepped always has the sample after its end, as the pointer's
//      interpolation needs). Tick 0 steps nothing (the hair's frame 0); its events are placed at 1,000,000. The hair is given
//      the samples of the strokes it holds (and the up that ends one), as { t, x, y, down } with t = (HQ - O) / 60,000,000
//      hair seconds from O = the hair step at or before its first sample (orders.hair.k0 = O / 500,000 once: the pointer's
//      source starts there, pa_finger/pa_core.mjs pointerSource(pointer, k0)). One correctly rounded division of whole
//      numbers: a path whose times are whole microseconds gets back its own numbers bit for bit.
//   4. THE PROPS (decision 2) are given every sample of every stroke (the props' own pick at the down decides what they hold;
//      a down that takes nothing changes no byte of theirs) and catch up with the clock: frame k is stepped when the tick's
//      time (less the slip) is at or past the frame's end (k + 1) x 1,000,000 units after the first tick, never before, at most
//      8 frames a tick; beyond that their time SLIPS (the slip grows by what was left; the samples of the slipped stretch are
//      given at the frontier, the newest last, so the next frame starts from where the pointer is). A sample's module time is
//      tm = fl(fl((p - P0) / 60,000,000) + fl(P0 / 60,000,000)), p = its time in the props' own units (q - Q0 - slip), P0 the
//      first sample's: the module time of the first touch plus the time since it (so a path that starts at 0.5 s gets SB's own
//      t + 0.5 bits). A sample is given just before the first frame whose end it does not pass, compared AS THE MODULE COMPARES
//      IT (tm <= (4k + 4) / 240 in float64): the same samples before the same frames as sb_motion/tools/sb_run.mjs's run 1.
//      orders.props.ops: ["s", t, x, y, down] and ["step"] in the order to carry them out.
//   5. THE FABRIC (decision 4, LEGWEAR_PLAN.md rulings 63, 73): a down that takes the stocking orders { type: "down", sample,
//      live }; then, stepped, one { type: "step", sample } a tick while the fabric is awake (the newest sample: runTrack's rule,
//      one sample a frame), or, live, one { type: "sample", sample } a tick in which the stroke's newest sample changed. The
//      first time the pointer is inside the stocking's box (a hover or a down), orders.prepare = "pull" (decision 7: the
//      worker, the drawing module and the pose's data are made then, never at the pointer-down).
//   6. THE DAY, THE CLOCK AND THE LEG follow the clock (decision 2; va_day.mjs): the whole second of the day, the lamp's
//      weight, the fifteen weights when they change, the clock's second (the hands) and the page's seconds (the pendulum), the
//      leg's swing row.
import { createDay, createLeg, U_PER_S, U_FRAME } from "./va_day.mjs";
import { pickThing, inBox, STOCKING_BOX } from "./va_pick.mjs";

export const FEED_VERSION = "va-feed-1";
export const U_STEP = 500000;
export const toU = (ms) => Math.round(ms * 60000);
const TYPES = ["down", "move", "up", "cancel", "leave", "key"];
const KEYS = ["L", "]", "[", "0", "S", "D", "H"];

export function createFeed(o) {
  const fabricMode = o.fabricMode || "step";
  if (fabricMode !== "step" && fabricMode !== "live") throw new Error("va_feed: fabricMode step | live");
  const MAXS = o.propsMaxSteps === undefined ? 8 : o.propsMaxSteps;
  let dayU0 = typeof o.dayStartMs === "function" ? null : toU(o.dayStartMs);   // VU (2026-12-20): a function is asked at the first tick: the day's time AT that tick (a scene built minutes after its page's tod=)
  const queue = [];
  let qIn = -Infinity;
  let n = 0, Q0 = null, Qp = null, day = null;
  const leg = createLeg(o.legRows);
  let down = false, holder = null, pos = null;
  let hairO = null, hairLastT = -Infinity;
  let pf = 0, slip = 0, P0 = null, base = 0, lastTm = -Infinity;
  const pending = [];
  let fabricDownTick = -1, fabricNewest = null, fabricSentKey = null, prepared = false;
  let debug = false, help = false;
  const stats = { events: 0, downs: 0, downsIgnored: 0, keys: 0, keysIgnored: 0, hairSamples: 0, propsSamples: 0, propsSteps: 0, slips: 0, fabricDowns: 0 };

  function event(ev) {
    if (!ev || !TYPES.includes(ev.type)) throw new Error("va_feed: event type " + (ev && ev.type));
    const q = toU(ev.ms);
    if (!Number.isFinite(q)) throw new Error("va_feed: event ms");
    if (q < qIn) throw new Error("va_feed: events out of order");
    qIn = q;
    const e = { q, type: ev.type };
    if (ev.type === "key") { e.key = String(ev.key); }
    else if (ev.x !== undefined && ev.x !== null) { e.x = +ev.x; e.y = +ev.y; }
    if ((ev.type === "down" || ev.type === "move") && e.x === undefined) throw new Error("va_feed: a " + ev.type + " needs x, y");
    queue.push(e);
    stats.events++;
  }

  function tick(ms, world = {}) {
    const Q = toU(ms);
    if (n > 0 && !(Q > Qp)) throw new Error("va_feed: ticks must increase");
    if (n === 0) { Q0 = Q; if (dayU0 === null) dayU0 = toU(o.dayStartMs()); day = createDay({ tod: o.tod, wa: o.wa, dayU0, Q0 }); }   // VU: dayU0
    const out = { n, ms, q: Q, hair: { frame: n, s: [] }, props: { ops: [] }, fabric: [], took: [], released: [], keys: [], ignored: [] };
    // 1. the chain's clicks of the last frame
    const clicks = world.propsClicks | 0;
    for (let i = 0; i < clicks; i++) out.keys.push({ key: "click", lamp: day.switchLamp(Qp === null ? Q : Qp) });
    // 2. the events of the window
    let k = 0;
    while (k < queue.length && queue[k].q <= Q) k++;
    const win = queue.splice(0, k);
    out.events = win.length;
    const stockingNow = () => !!world.fabricAwake || fabricDownTick === n;
    const hq = (q) => (n === 0 ? U_FRAME : n * U_FRAME + Math.round(((q - Qp) * U_FRAME) / (Q - Qp)));
    const hairSample = (q, x, y, d) => {
      const H = hq(q);
      if (hairO === null) { hairO = Math.floor(H / U_STEP) * U_STEP; out.hair.k0 = hairO / U_STEP; }
      const t = (H - hairO) / U_PER_S;
      if (!(t >= hairLastT)) throw new Error("va_feed: hair time going back");
      hairLastT = t;
      out.hair.s.push([t, x, y, d]);
      out.hair.lastU = q;
      stats.hairSamples++;
    };
    const propsSample = (q, x, y, d) => {
      const p = { q, x, y, down: d };
      pending.push(p);
      stats.propsSamples++;
    };
    const notePos = (x, y) => {
      pos = [x, y];
      if (!prepared && inBox(STOCKING_BOX, x, y)) { prepared = true; out.prepare = "pull"; }
    };
    for (const e of win) {
      if (e.type === "key") {
        stats.keys++;
        const kk = e.key;
        if (!KEYS.includes(kk)) { out.keys.push({ key: kk, ignored: "not a key of the window" }); stats.keysIgnored++; continue; }
        if (kk === "L") out.keys.push({ key: kk, lamp: day.switchLamp(e.q) });
        else if (kk === "]" || kk === "[" || kk === "0") { const j = day.jump(e.q, kk); out.keys.push({ key: kk, glideFromU: j.from, glideToU: j.to }); }
        else if (kk === "S") {
          const still = leg.rowAt(e.q) === null;
          if (still && !stockingNow() && holder !== "stocking") { leg.start(e.q); out.keys.push({ key: kk, swing: true }); }
          else { out.keys.push({ key: kk, ignored: still ? "the fabric is awake" : "the leg is swinging" }); stats.keysIgnored++; }
        } else if (kk === "D") { debug = !debug; out.keys.push({ key: kk, debug }); }
        else { help = !help; out.keys.push({ key: kk, help }); }
        continue;
      }
      if (e.type === "down") {
        stats.downs++;
        if (down) { out.ignored.push({ type: "down", why: "already down" }); stats.downsIgnored++; notePos(e.x, e.y); continue; }
        notePos(e.x, e.y);
        const legStill = leg.rowAt(e.q) === null;
        const fabricAwake = stockingNow();
        const prop = world.propsPick ? world.propsPick(e.x, e.y) : null;
        const pk = pickThing(e.x, e.y, { prop, grips: world.grips || null, hairOver: world.hairOver || null, fabricAwake, legStill });
        holder = pk.thing; down = true;
        const took = { thing: pk.thing, at: [e.x, e.y], legStill, fabricAwake, gripsMade: !!world.grips };
        if (pk.prop) took.prop = pk.prop;
        if (pk.grip) took.grip = pk.grip;
        out.took.push(took);
        propsSample(e.q, e.x, e.y, true);
        if (holder === "hair") hairSample(e.q, e.x, e.y, true);
        if (holder === "stocking") {
          const s = { x: e.x, y: e.y, down: true };
          out.fabric.push({ type: "down", sample: s, live: fabricMode === "live" });
          fabricDownTick = n; fabricNewest = s; fabricSentKey = s.x + "," + s.y + ",1"; stats.fabricDowns++;
        }
        continue;
      }
      if (e.type === "move") {
        notePos(e.x, e.y);
        if (!down) continue;
        propsSample(e.q, e.x, e.y, true);
        if (holder === "hair") hairSample(e.q, e.x, e.y, true);
        if (holder === "stocking") fabricNewest = { x: e.x, y: e.y, down: true };
        continue;
      }
      // up, cancel, leave: the stroke ends where the pointer last was (or at the event's own place, if it has one)
      if (e.x !== undefined) notePos(e.x, e.y);
      if (!down) continue;
      const [x, y] = pos;
      propsSample(e.q, x, y, false);
      if (holder === "hair") hairSample(e.q, x, y, false);
      if (holder === "stocking") fabricNewest = { x, y, down: false };
      out.released.push({ thing: holder, by: e.type, at: [x, y] });
      holder = null; down = false;
    }
    // 4. the props
    const tmOf = (p) => {
      const pu = p.q - Q0 - slip;
      if (P0 === null) { P0 = pu; base = P0 / U_PER_S; }
      return (pu - P0) / U_PER_S + base;
    };
    const give = (p, tm) => {
      if (tm < lastTm) tm = lastTm;
      lastTm = tm;
      out.props.ops.push(["s", tm, p.x, p.y, p.down]);
    };
    const target = Q - Q0 - slip;
    let steps = 0;
    while ((pf + 1) * U_FRAME <= target && steps < MAXS) {
      const endF = (4 * pf + 4) / 240;
      while (pending.length) { const tm = tmOf(pending[0]); if (tm <= endF) { give(pending.shift(), tm); } else break; }
      out.props.ops.push(["step"]);
      pf++; steps++; stats.propsSteps++;
    }
    if ((pf + 1) * U_FRAME <= target) {
      const add = target - pf * U_FRAME;
      slip += add; stats.slips++;
      out.props.slipped = add;
      while (pending.length && pending[0].q <= Q) { const p = pending.shift(); give(p, tmOf(p)); }
    }
    out.props.steps = steps;
    out.props.frame = pf;
    out.props.slipU = slip;
    out.props.behindU = Q - Q0 - slip - pf * U_FRAME;
    // 5. the fabric
    if (fabricMode === "step") {
      if (world.fabricAwake && fabricDownTick !== n) out.fabric.push({ type: "step", sample: fabricNewest });
    } else if (fabricNewest && fabricDownTick !== n) {
      const key = fabricNewest.x + "," + fabricNewest.y + "," + (fabricNewest.down ? 1 : 0);
      if (key !== fabricSentKey && (world.fabricAwake || fabricDownTick === n - 1)) { out.fabric.push({ type: "sample", sample: fabricNewest }); fabricSentKey = key; }
    }
    // 6. the day, the clock, the leg
    const d = day.at(Q);
    out.day = { sec: d.sec, lam: d.lam, target: d.target, switched: d.switched, ramping: d.ramping, gliding: d.gliding, wSerial: d.wSerial };
    if (d.wChanged) out.day.w = d.w;
    out.clock = { daySec: d.sec, pageS: (Q - Q0) / U_PER_S };
    out.leg = leg.rowAt(Q);
    out.holder = holder;
    out.down = down;
    out.pointer = pos;
    out.flags = { debug, help };
    Qp = Q;
    n++;
    return out;
  }

  return {
    version: FEED_VERSION, event, tick,
    get stats() { return { ...stats, ticks: n, propsFrame: pf, slipU: slip, pendingEvents: queue.length, pendingProps: pending.length }; },
    get holder() { return holder; },
  };
}
