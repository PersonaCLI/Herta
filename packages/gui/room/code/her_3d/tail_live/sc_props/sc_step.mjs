// JOB L7c, unit SC (own): THE PROPS' MOTION IN THE PAGE (ROOM_PROPS_PLAN.md SC steps 2 and 3). SB's sb_props.mjs, imported unchanged
// (by sc_props_gpu.mjs, from /live/sb_motion/), stepped once a page frame from page frame P0 on, in every state of the page.
//   --param prop=<name>@<frame>[,<name>@<frame>...]   SB's path sb_motion/paths/<name>.json; its sample t is at page frame <frame>
//                                                      + 60 t. Every <frame> >= 30.
//   P0 = (the smallest <frame>) - 30: module frame k is page frame P0 + k (SB's harness stepped 0.5 s of module time before a path's
//   t = 0: sample t -> module time t + 0.5). A path at page frame F gives its samples module time t + (F - P0) / 60 (for one path
//   exactly t + 0.5, SB's own numbers). Samples go to the module just before the first module frame whose end reaches them
//   (SB's run 1). Without prop=: P0 = 0 and no sample is ever given.
//   --param proppose=<name>: SA's pose (spec/pose.mjs) held on every frame; the module is not stepped.
// Per module frame a row, made as sb_motion/tools/sb_run.mjs makes it (the same keys, the same JSON), for SC3.
// SC REPAIR (SC3): every call into SB's module runs inside withNodeMath (sc_libm.mjs): Math.sin / cos / tanh as Node v22.22.2 gives
// them, put in Math's place only for those synchronous calls (no await inside) and the page's own put back at once. The module is
// unchanged; round 1 found the page's V8 and Node's give other last bits for some of these three (checks/sc3_mathlog_cmp.json).
import { withNodeMath, LIBM } from "/live/sc_props/sc_libm.mjs";   // SC REPAIR
import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const TL = VF.live;
const THINGS = ["shelf", "desk", "armillary", "lamp"];

export async function createSCMotion({ SB, POSE, spec, prm, sha256, readJson }) {
  const paths = String(prm.prop || "").split(",").filter(Boolean).map((s) => { const [n, f] = s.split("@"); return { name: n, F: Number(f) }; });
  for (const p of paths) if (!(p.F >= 30) || !/^[a-z0-9_]+$/.test(p.name)) throw new Error("SC: --param prop=<name>@<frame >= 30>");
  if (prm.proppose && paths.length) throw new Error("SC: prop and proppose together");
  const st = { paths, proppose: prm.proppose || null, rows: 0, clicks: [], stepMs: [], mayClick: false };
  if (prm.proppose) {
    if (!spec.poses[prm.proppose]) throw new Error("SC: proppose " + prm.proppose);
    const M = withNodeMath(() => POSE.bodyMatrices(spec, POSE.poseState(spec, prm.proppose)));   // SC REPAIR: inside withNodeMath
    return { st, P0: null, startMats: M, frame: async () => null, rowsText: () => "", stepping: false };
  }
  const P = withNodeMath(() => SB.createProps(spec));   // SC REPAIR: inside withNodeMath
  const P0 = paths.length ? Math.min(...paths.map((p) => p.F)) - 30 : 0;
  const S = [];
  for (const p of paths) {
    const J = await readJson(`${TL}/sb_motion/paths/${p.name}.json`);
    const off = (p.F - P0) / 60;
    p.samples = J.samples.length; p.offset = off; p.why = J.why; p.expect_clicks = J.expect_clicks;
    for (const s of J.samples) S.push({ t: s.t + off, x: s.x, y: s.y, down: s.down });
  }
  S.sort((a, b) => a.t - b.t);   // a stable sort: one path keeps its order
  // a path that may click the lamp's switch (the page then keeps the region's groups as a run with changing weights does)
  st.mayClick = paths.some((p) => (p.expect_clicks || 0) > 0 || /^(chain|session|cost)/.test(p.name));
  let si = 0;
  const bits = (arr) => { const b = new Float64Array(arr.length); for (let i = 0; i < arr.length; i++) b[i] = arr[i]; return new Uint8Array(b.buffer); };
  const eqBits = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  let prevNums = {}; withNodeMath(() => { for (const t of THINGS) prevNums[t] = bits(P.stateNumbers(t)); });   // SC REPAIR: inside withNodeMath
  const rows = [];
  const ptr = [];
  // SC3 diagnosis only (--param scmathlog=f0-f1): Math's functions wrapped during those module frames, each call's arguments and
  // result as float64 bits (the same wrapper as tools/sc_mathlog_node.mjs in Node); nothing else changes
  const mlog = prm.scmathlog ? (() => { const [a, b] = String(prm.scmathlog).split("-").map(Number); return { f0: a, f1: b, calls: [] }; })() : null;
  const FN = ["sin", "cos", "tanh", "exp", "pow", "atan2", "hypot", "sqrt"];
  const orig = {};
  const hx = (v) => { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, v); return b.getBigUint64(0).toString(16).padStart(16, "0"); };
  function mathWrap(on, f) {
    for (const n of FN) {
      if (on) { orig[n] = Math[n]; const o = orig[n]; Math[n] = (...a) => { const r = o(...a); mlog.calls.push([f, n, a.map(hx).join(","), hx(r)]); return r; }; }
      else Math[n] = orig[n];
    }
  }
  st.mathlog = mlog;
  // page frame p: one module frame (p >= P0). Returns { dirty: Set of things whose state numbers changed, clicks, M, row }
  async function frame(p) {
    if (p < P0) return null;
    const f = p - P0;
    const fEnd = (4 * f + 4) / 240;
    const W = withNodeMath(() => {   // SC REPAIR: every module call of the frame inside withNodeMath, synchronous (no await until it ends)
    while (si < S.length && S[si].t <= fEnd) P.addSample(S[si++]);
    const logIt = mlog && f >= mlog.f0 && f <= mlog.f1;   // diagnostic (--param scmathlog=f0-f1): every Math call of these module frames
    if (logIt) mathWrap(true, f);
    const t0 = performance.now();
    const d = P.step();
    const ms = performance.now() - t0;
    if (logIt) mathWrap(false, f);
    const rest = P.rest();
    const dirty = new Set();
    const nums = {};
    for (const t of THINGS) { nums[t] = bits(P.stateNumbers(t)); if (!eqBits(nums[t], prevNums[t])) dirty.add(t); }
    prevNums = nums;
    const J = P.joints(), E = P.energies();
    const beadsArr = [];
    for (const b of P.beads()) beadsArr.push(b[0], b[1], b[2]);
    for (const r of P.drop()) beadsArr.push(r[0], r[1], r[2], r[3]);
    const ci = rest.lamp ? null : P.chainInfo();
    const chainP = P.chainInfo().p;
    const held = P.held() ? `${P.held().part}` : null;
    const M = dirty.size ? P.bodyMatrices() : null;
    return { d, ms, rest, dirty, J, E, beadsArr, ci, chainP, held, M };
    });   // SC REPAIR: Math is the page's own again from here
    const { d, ms, rest, dirty, J, E, beadsArr, ci, chainP, held, M } = W;
    const row = {
      f, t: fEnd, j: J, beads: await sha256(bits(beadsArr)), E,
      held, took: d.took, released: d.released, gap: d.gap, asked: d.askedMax,
      clicks: d.clicks, rearms: d.rearms, rest, p: chainP,
      links: ci ? [Math.min(...ci.links), Math.max(...ci.links)] : null, clear: ci ? ci.clearance : null, failsafe: d.failsafe,
    };
    rows.push(JSON.stringify(row));
    // the pointer at the frame's end (the last sample at or before it), for the clips' window and dot (never drawn into the page)
    const ls = si > 0 ? S[si - 1] : null;
    ptr.push(ls ? [p, ls.x, ls.y, ls.down ? 1 : 0] : [p, null, null, 0]);
    st.rows++; st.stepMs.push(ms);
    if (d.clicks.length) st.clicks.push({ p, f, n: d.clicks.length });
    return { dirty, clicks: d.clicks, M, ms };   // SC REPAIR: M made inside withNodeMath above
  }
  st.libm = LIBM;   // SC REPAIR: LIBM.far counts arguments the port hands to the page's own Math (none expected)
  return { st, P0, startMats: withNodeMath(() => P.bodyMatrices()), frame, rowsText: () => rows.join("\n") + "\n", ptrRows: () => ptr, stepping: true };
}
