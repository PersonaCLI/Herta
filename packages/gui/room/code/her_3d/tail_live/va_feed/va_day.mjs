// JOB L7b2, unit VA, step 4 (own code): THE DAY, from the clock. No import, no clock, no random source, no Node-only call. The
// table, its interpolation, the lamp's default and the fifteen weights are wa_weights/wa_tod.mjs's (rowAt, lampDefault,
// weights15, toMin), HANDED IN by the caller (the page imports wa_tod.mjs where it is; so does Node), with wa_weights/tod.json
// parsed: nothing here decides a weight (TIME_OF_DAY_PLAN.md ruling 1).
//
// TIME. Every time here is a whole number of UNITS of 1/60,000,000 s (1/60 of a microsecond): a sixtieth of a second is
// 1,000,000 units, a millisecond 60,000, a microsecond 60; the clock's ms become units by Math.round(ms * 60000) (va_feed.mjs).
// So every comparison of times is exact.
//   the time of day shown   dayU(q) = (dayU0 + (q - Q0) + offset(q)) mod 86,400 s    (q: the clock in units; Q0: the first tick)
//   the WHOLE SECOND        sec = floor(dayU / 60,000,000)    (TIME_OF_DAY_PLAN.md ruling 11: the weights move in whole seconds)
//   the weights             w = weights15(rowAt(tod, sec / 60), lam)    (wc_day/wc_tod.mjs's call: minutes = seconds / 60)
//                           remade only when sec or lam changes (otherwise the very same array is returned)
//   THE LAMP                target = the switch if the owner switched (key L or a click of the chain: each turns it over),
//                           else lampDefault(tod, sec / 60) (on from 16:00 to 23:30). A switch holds until the next switch.
//                           When the target changes (detected at a tick, at the tick's time q0) the lamp's weight RAMPS:
//                           lam(q) = from + S(u) (to - from), u = (q - q0) / 0.2 s, S(u) = u^2 (3 - 2u) (a smooth step,
//                           ruling 12's easing), from = lam at q0: it starts at the old value (u = 0 gives from exactly), never
//                           turns back (S is monotone) and is `to` exactly from u >= 1 (0.2 s; at 60 a second the old ramp's
//                           12 frames). A change during a ramp starts a new ramp from where lam is.
//   A JUMP (keys ], [, 0) GLIDES over one second: offset(q) = from + round(S(v) (to - from)), v = (q - qk) / 1 s, qk the key's
//                           time; ] = the next time of the table's rows after the time shown (the glide's end if one runs),
//                           forward; [ = the row before (rows within 2 s before the time shown are passed over, so that a [
//                           right after a ] goes back a row), backward; 0 = back to the machine's time, the short way round.
//   THE LEG'S SWING ROW     row = floor((q - qS) / 1,000,000): the swing's row a sixtieth of a second, by the clock, from the
//                           key S's time qS; the leg is still when no swing runs or row >= the swing's length.
export const U_PER_S = 60000000;
export const U_PER_MS = 60000;
export const U_FRAME = 1000000;
export const DAY_U = 86400 * U_PER_S;
export const RAMP_U = 12000000;    // 0.2 s (decision 6)
export const GLIDE_U = 60000000;   // 1 s (decision 5)
export const PREV_GRACE_U = 2 * U_PER_S;

export const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const mod = (a, m) => ((a % m) + m) % m;

export function createDay({ tod, wa, dayU0, Q0 }) {
  if (!Number.isInteger(dayU0) || !Number.isInteger(Q0)) throw new Error("va_day: dayU0 and Q0 are whole units");
  const rowsU = tod.rows.map((r) => wa.toMin(r.t) * 60 * U_PER_S).sort((a, b) => a - b);
  let off = 0, glide = null;          // glide: { q0, from, to }
  let sw = null;                      // the owner's switch: null (the rule) | 0 | 1
  let target = null, lam = null, ramp = null;   // ramp: { q0, from, to }
  let memoSec = null, memoLam = null, memoW = null, wSerial = 0;
  let lastQ = -Infinity;

  function offsetAt(q) {
    if (!glide) return off;
    const v = (q - glide.q0) / GLIDE_U;
    if (v >= 1) { off = glide.to; glide = null; return off; }
    return glide.from + Math.round(smooth(v) * (glide.to - glide.from));
  }
  const shownU = (q) => mod(dayU0 + (q - Q0) + offsetAt(q), DAY_U);
  const shownTargetU = (q) => mod(dayU0 + (q - Q0) + (glide ? glide.to : off), DAY_U);

  function jump(q, key) {
    if (q < lastQ) throw new Error("va_day: a key before the last time asked");
    const cur = offsetAt(q);
    const endOff = glide ? glide.to : off;
    const d = shownTargetU(q);
    let delta;
    if (key === "]") {
      let nx = null;
      for (const r of rowsU) if (r > d) { nx = r; break; }
      delta = nx !== null ? nx - d : rowsU[0] + DAY_U - d;
    } else if (key === "[") {
      let pv = null;
      for (const r of rowsU) if (r < d - PREV_GRACE_U) pv = r;
      delta = pv !== null ? pv - d : rowsU[rowsU.length - 1] - DAY_U - d;
      if (delta <= -DAY_U) delta += DAY_U;
    } else if (key === "0") {
      let dd = mod(-endOff, DAY_U);
      if (dd > DAY_U / 2) dd -= DAY_U;
      delta = dd;
    } else throw new Error("va_day: no jump for key " + key);
    glide = { q0: q, from: cur, to: endOff + delta };
    if (glide.to === glide.from) { off = glide.to; glide = null; }
    return { from: cur, to: endOff + delta };
  }

  function switchLamp(q) {
    // the owner's switch turns the lamp over from the target in force (before the first tick: the rule's at the switch's time)
    let t = target;
    if (sw !== null) t = sw;
    else if (t === null) t = wa.lampDefault(tod, Math.floor(shownU(q) / U_PER_S) / 60) ? 1 : 0;
    sw = 1 - t;
    return sw;
  }

  // the day at a tick: q (units, non-decreasing)
  function at(q) {
    if (q < lastQ) throw new Error("va_day: time going back");
    lastQ = q;
    const dayU = shownU(q);
    const sec = Math.floor(dayU / U_PER_S);
    const tg = sw !== null ? sw : (wa.lampDefault(tod, sec / 60) ? 1 : 0);
    if (target === null) { target = tg; lam = tg; }
    else if (tg !== target) { ramp = { q0: q, from: lam, to: tg }; target = tg; }
    if (ramp) {
      const u = (q - ramp.q0) / RAMP_U;
      if (u >= 1) { lam = ramp.to; ramp = null; }
      else lam = ramp.from + smooth(u) * (ramp.to - ramp.from);
    }
    let changed = false;
    if (sec !== memoSec || lam !== memoLam) {
      memoW = wa.weights15(wa.rowAt(tod, sec / 60), lam);
      memoSec = sec; memoLam = lam; wSerial++; changed = true;
    }
    return { dayU, sec, lam, target, switched: sw !== null, ramping: ramp !== null, gliding: glide !== null, w: memoW, wSerial, wChanged: changed };
  }

  return { at, jump, switchLamp, get switchState() { return sw; } };
}

// the leg's swing: rows = the swing's length in rows (IN + one CYCLE + OUT of xg_swing/bake/index.json's swing_rows)
export function createLeg(rows) {
  let qS = null;
  return {
    start(q) { qS = q; },
    rowAt(q) {
      if (qS === null) return null;
      const r = Math.floor((q - qS) / U_FRAME);
      if (r < 0) return null;
      if (r >= rows) { qS = null; return null; }
      return r;
    },
    get swinging() { return qS !== null; },
  };
}
