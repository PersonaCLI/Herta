// VJ (unit VJ, 2026-12-16): a changed copy of VI's (vi_read/code; sha256 in vj_page/code/manifest.json "vj.changed"): vjcap (the room
// under test=0): the per-step lists cut back to a bound (decision 10). Marked VJ.
// JOB L7b2, unit VC: A COPY of vb_live/vb_step.mjs (sha256 2b03e362..., vc_window/copies.json); every change marked VC (HAND_WINDOW_PLAN.md
// ruling 25 (a)): createLiveMotion takes vcwin (the page passes true only with --param vcwin=1): the props' steps are never deferred and
// no row is made or kept (st.rows stays 0, rowsText() and takeRowsText() give ""). Without vcwin it is vb_step.mjs exactly.
// JOB L7b2, unit VB (own, after sc_props/sc_step.mjs, which stays as it is): THE PROPS' MOTION IN THE LIVE PAGE, stepped by the
// feed's orders (va_feed/va_feed.mjs orders.props.ops: ["s", t, x, y, down] and ["step"], in the order to carry them out; at most
// 8 steps a page frame) instead of once a page frame. SB's sb_props.mjs as SC's page has it (createSCProps's SB), unchanged.
// EVERY call into SB's module runs inside withNodeMath (sc_props/sc_libm.mjs, as SC's REPAIR): synchronous, no await inside.
// A row per module step, made as sb_motion/tools/sb_run.mjs and va_feed/tools/va_run.mjs make it (the same keys, the same JSON).
// Per page frame: dirty = the things whose state numbers changed over the frame's steps, clicks = the chain's clicks of those
// steps (the feed turns the lamp over at the next tick), M = the body matrices after the last step (when anything moved).
// pick(x, y): SB's own pick (pickAt over a scene built from the matrices in force), the feed's world.propsPick.
import { withNodeMath, LIBM } from "/live/sc_props/sc_libm.mjs";
import { pickParts, buildPickScene, pickAt } from "/live/sb_motion/sb_pick.mjs";   // APP (2026-12-19): SB's own pick, for hover() below
const THINGS = ["shelf", "desk", "armillary", "lamp"];

export function createLiveMotion({ SB, spec, sha256, vcwin = false, vjcap = 0 }) {   // VJ: vjcap (VJ-EDIT-3)   // VC: vcwin
  const VCWIN = !!vcwin;   // VC
  const P = withNodeMath(() => SB.createProps(spec));
  const st = { paths: [], proppose: null, rows: 0, clicks: [], stepMs: [], mayClick: true, steps: 0, samples: 0, picks: 0, pickMs: [] };
  const VJCAP = vjcap | 0;   // VJ: decision 10: with vjcap (the room under test=0) each per-step list is cut back to vjcap when it reaches twice that
  const vjTrim = () => { if (!VJCAP) return; for (const a of [st.stepMs, st.clicks, st.pickMs, st.catchUps, st.paths]) if (Array.isArray(a) && a.length > 2 * VJCAP) a.splice(0, a.length - VJCAP); };   // VJ
  const bits = (arr) => { const b = new Float64Array(arr.length); for (let i = 0; i < arr.length; i++) b[i] = arr[i]; return new Uint8Array(b.buffer); };
  const eqBits = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  let prevNums = {}; withNodeMath(() => { for (const t of THINGS) prevNums[t] = bits(P.stateNumbers(t)); });
  const rows = [];
  let pf = 0, restNow = withNodeMath(() => P.rest());
  // VB r2 (VB5, "nothing is stepped while it sleeps"): ops(list, p, defer). With defer (the page asleep: every thing at rest, none
  // held) a list of "step" ops only is NOT carried out: its steps are owed (st.owed). The next list carried out (defer false, or
  // any sample in it, or flush() at the run's end) first makes the owed steps, in order, then its own ops: the module gets the
  // same calls in the same order as without defer (the samples it holds are the same at every step: a list with a sample is
  // never deferred), so its rows are the same bytes. A thing at rest is not integrated by SB's stepFrame (sleep[t].rest:
  // continue) and none is held, so the state numbers of every thing are the same bits before and after the owed steps: checked
  // at each catch-up (throws if not). Without defer (every other caller) nothing changes.
  st.owed = 0; st.deferredFrames = 0; st.deferredSteps = 0; st.catchUps = [];
  let hvVer = 0;   // APP (2026-12-19): counts the ops() calls in which a thing's state numbers changed: hover()'s scene is as old as this
  async function ops(list, p, defer = false) {
    if (VCWIN) defer = false;   // VC: with vcwin the props' steps are never deferred (made as they come; nothing is ever owed)
    if (defer && list.length && list.every((op) => op[0] === "step")) { st.owed += list.length; st.deferredFrames++; st.deferredSteps += list.length; return { dirty: new Set(), clicks: [], M: null, steps: 0, rest: restNow, deferred: list.length }; }   // VB r2
    if (st.owed) {   // VB r2: the owed steps first, then this frame's ops
      const n = st.owed; st.owed = 0;
      const before = {}; withNodeMath(() => { for (const t of THINGS) before[t] = bits(P.stateNumbers(t)); });
      const c0 = performance.now();
      const r0 = await ops(Array.from({ length: n }, () => ["step"]), p, false);
      const ms = performance.now() - c0;
      let same = true; withNodeMath(() => { for (const t of THINGS) if (!eqBits(bits(P.stateNumbers(t)), before[t])) same = false; });
      st.catchUps.push({ p, steps: n, ms, stateBitsSame: same, dirty: r0.dirty.size, clicks: r0.clicks.length });
      if (!same || r0.dirty.size || r0.clicks.length) throw new Error(`VB r2: ${n} owed props steps at ${p} changed the state (a thing was not at rest)`);
      const r1 = await ops(list, p, false);
      return Object.assign(r1, { caughtUp: n });
    }
    if (!list.length) return { dirty: new Set(), clicks: [], M: null, steps: 0, rest: restNow };
    const pend = [];
    const W = withNodeMath(() => {
      const made = [];
      for (const op of list) {
        if (op[0] === "s") { P.addSample({ t: op[1], x: op[2], y: op[3], down: op[4] }); st.samples++; continue; }
        const f = pf++;
        const fEnd = (4 * f + 4) / 240;
        const t0 = performance.now();
        const d = P.step();
        const ms = performance.now() - t0;
        const rest = P.rest();
        const J = P.joints(), E = P.energies();
        const beadsArr = [];
        for (const b of P.beads()) beadsArr.push(b[0], b[1], b[2]);
        for (const r of P.drop()) beadsArr.push(r[0], r[1], r[2], r[3]);
        const ci = rest.lamp ? null : P.chainInfo();
        const chainP = P.chainInfo().p;
        const held = P.held() ? `${P.held().part}` : null;
        const linksMM = ci ? [Math.min(...ci.links), Math.max(...ci.links)] : null;
        made.push({ f, fEnd, d, ms, rest, J, E, beads: bits(beadsArr), ci, chainP, held, linksMM });
      }
      const nums = {}, dirty = new Set();
      for (const t of THINGS) { nums[t] = bits(P.stateNumbers(t)); if (!eqBits(nums[t], prevNums[t])) dirty.add(t); }
      prevNums = nums;
      const M = dirty.size ? P.bodyMatrices() : null;
      return { made, dirty, M, rest: P.rest() };
    });
    const clicks = [];
    for (const m of W.made) {
      if (!VCWIN) {   // VC: with vcwin no row is made or kept (the module's calls above are the same)
      const row = { f: m.f, t: m.fEnd, j: m.J, beads: await sha256(m.beads), E: m.E, held: m.held, took: m.d.took, released: m.d.released, gap: m.d.gap,
        asked: m.d.askedMax, clicks: m.d.clicks, rearms: m.d.rearms, rest: m.rest, p: m.chainP, links: m.linksMM, clear: m.ci ? m.ci.clearance : null, failsafe: m.d.failsafe };
      rows.push(JSON.stringify(row));
      st.rows++; }   // VC
      st.steps++; st.stepMs.push(m.ms); vjTrim();   // VC: was on the line above (st.rows++ moved into the row's branch)   // VJ: vjTrim
      for (const c of m.d.clicks) clicks.push(c);
      if (m.d.clicks.length) st.clicks.push({ p, f: m.f, n: m.d.clicks.length });
      pend.push(m.f);
    }
    restNow = W.rest;
    if (W.dirty.size) hvVer++;   // APP (2026-12-19): hover()'s scene is stale
    return { dirty: W.dirty, clicks, M: W.M, steps: W.made.length, rest: W.rest };
  }
  function pick(x, y) {
    const t0 = performance.now();
    const r = withNodeMath(() => P.pick(x, y));
    st.picks++; st.pickMs.push(performance.now() - t0); vjTrim();   // VJ: vjTrim
    return r;
  }
  // APP (2026-12-19, ADR 0090 question 39): what a press at (x, y) would find, for the pointer's shape (vbLive.hover): SB's own pick
  // (sb_pick.mjs's parts, scene and pickAt over the props' matrices of the moment and SB's camera), with no row in the log and no count.
  // SB's pick builds its scene anew at every call (2.5 ms measured in the app, where the question comes up to 30 times a second while
  // the pointer moves). Here the scene is kept until a thing's state numbers have changed in ops() (hvVer): over props at rest a
  // question is one look into a cell. It changes nothing of the props.
  let HV = null;
  function hover(x, y) {
    return withNodeMath(() => {
      if (HV === null) HV = { parts: pickParts(spec), ver: -1, scene: null };
      if (HV.ver !== hvVer) { HV.scene = buildPickScene(HV.parts, P.bodyMatrices(), P.cam); HV.ver = hvVer; }
      return pickAt(HV.scene, x, y);
    });
  }
  st.libm = LIBM;
  async function flush(p) { if (st.owed) await ops([], p, false); }   // VB r2: the owed steps made (the run's end), for the rows
  return { st, P0: 0, startMats: withNodeMath(() => P.bodyMatrices()), ops, pick, hover, flush, get rest() { return restNow; },
    get allRest() { return !!(restNow.shelf && restNow.desk && restNow.armillary && restNow.lamp) && !withNodeMath(() => P.held()); },
    rowsText: () => (rows.length ? rows.join("\n") + "\n" : ""), stepping: false, live: true,
    takeRowsText: () => { const s = rows.length ? rows.join("\n") + "\n" : ""; rows.length = 0; return s; } };   // VB7: the rows so far, then none kept
}
