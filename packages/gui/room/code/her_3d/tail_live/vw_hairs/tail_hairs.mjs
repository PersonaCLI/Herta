// VW (2026-12-22): her ponytail in the page. Own code; the shaders and what they do are in tail_wgsl.mjs.
// Each frame the page's loop gives it the pointer's samples and asks: worker() wraps the finger's worker (vx_one/hand_worker.mjs), so that one
// call, frameX, brings the finger's two steps and steps the hair to them; then upload and encode put every drawn point's displacement into the
// buffer E (room metres), and land brings the drawn points out of the still shapes. What else the page asks of the hair (near, atrest, xsha,
// over, home, going) is answered from the state kept here.
//   rest    the accepted picture: every point exactly at rest, nothing runs
//   live    stepped at 1/120 s by the page's clock (the drawing looks back by the time the last step is ahead)
//   settle  all but still and near the rest: eased onto it, then rest
//   still   all but still but not near the rest (draped over something): it stays where it is
import * as W from "./tail_wgsl.mjs";
import { createMend, readData, warmMend } from "./tail_mend.mjs";
import { cameraA1Solver, projectS } from "/live/pa_finger/pa_cam.mjs";
export const TAIL_VERSION = "vw-hairs-1";
const P = W.P, SLOT = W.SLOT, SC = 1.1160000547168307;
const TIP = [[0.105, 0.06, 0.15], [0.12, 0.07, 0.17], [0.095, 0.055, 0.14], [0.09, 0.05, 0.135], [0.095, 0.055, 0.135]];   // sun, sky, lamp, screen, ceiling
const DEF = {
  iters: 30, alpha: 1.8,
  EI: 0.0015, rootK: 20, rootL: 0.11, smooth: 0.12,   // the stiffness: at the ends that of one hair of 90 um, so a free end droops as hair does; twenty times more at the tie, where hairs are pressed together, a third of that every 11 cm; the damping of a hair's own wriggling
  pic: 10, relief: 0.2, clear: 0.002, lock: 40, lockR: 0.03, vary: 1, air: 12, pack: 0.02, tol: 1.15, mu: 0.3,
  fingerR: 0.00825 + 0.0017,
  holdR: 0.0376, holdDeep: 0.1, holdK: 0.7, holdSlack: 0.0036, holdClose: 0.5, holdCloseS: 0.35, handV: 2, pickPx: 8,   // the hand: its radius, how deep it reaches, its strength, the play, how far it closes and in what time, its top speed (units/s), the press' reach in pixels
  hz: 120, cap: 5, quick: 0.0036, far: 0.0054, settleS: 1.6, share: 0.002, few: 0.0002, calmS: 10, tipK: 1.15, muS: 0.25, open: 0.6, calmA: 6, calmFrom: 1, calmTo: 2.5, landLev: 0.002, landMarg: 0.006, landFar: 0.02,
  lie: 0.0036, lieTo: 0.0108,   // a hair that stays within this of one place is lying still: just after a touch, and from three and a half seconds on
  homeK: 24, homeRun: 0.9, homeNear: 15, homeV: 0.5, homeFew: 0.01, homeS: 7,   // the way home (goHome): how firmly the hair is carried, seconds until all of it has begun, its speed near its place (1/s) and at most, the share that may be left behind, the longest it may take
  log: 0,   // 1: a line a second about the pictures drawn, for a session in a window
};
const LIGHT = { hz: 60, iters: 12, cap: 7 };   // slow graphics: a quarter of the leading hairs, steps of 1/60 s
const SLOW = 45;   // graphics that need more than this for five steps (ms, by the clock) are slow: the RTX 5070 Laptop needs 15 to 20 once it is awake, and beside the camera's move into the room the test ended with rounds of 17 to 41; the Radeon 780M was never under 62 (35 until the test ran beside that move)
const WAKE = 600;   // ms: a card that had nothing to do is slow at first, too (the RTX: 105, 68, 59, 58, then 16 ms; awake after 50 to 300 ms of work), so it gets twice that before it is called slow
// the data and the pipelines, asked for as soon as there is a device
const WARM = new WeakMap(), SHADERS = { clear: W.S_CLEAR, init: W.S_INIT, splat: W.S_SPLAT, list: W.S_LIST, node: W.S_NODE, rhs: W.S_RHS, grad: W.S_GRAD, press: W.S_PRESS, tex: W.S_TEX, pick: W.S_PICK, seen: W.S_SEEN, hand: W.S_HAND, step: W.S_STEP, stat: W.S_STAT, follow: W.S_FOLLOW, tips: W.S_TIPS, level: W.S_LEVEL, land: W.S_LAND };
export function warm(device, region) {   // region: the picture's part with the tail, for the edge pixels' pass
  if (region) warmMend(device, 2048, 1152, region); if (WARM.has(device)) return WARM.get(device);
  const t0 = performance.now(), ms = {}, pipe = async ([name, code]) => { const module = device.createShaderModule({ code, label: "vw_" + name }); for (const g of (await module.getCompilationInfo()).messages) if (g.type === "error") throw new Error(`VW: vw_${name} line ${g.lineNum}: ${g.message}`); const a = performance.now() - t0, p = await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: "main" }, label: "vw_" + name }); ms[name] = [Math.round(a), Math.round(performance.now() - t0)]; return [name, p]; };
  const w = { ms, data: Promise.all([fetch("/live/vw_hairs/tail.json").then((r) => r.json()), readData("tail.bin")]), pipes: Promise.all(Object.entries(SHADERS).map(pipe)).then(Object.fromEntries) };
  for (const q of [w.data, w.pipes]) q.catch(() => {}); WARM.set(device, w); return w;   // a failure is thrown where it is awaited
}
// the thread given back after a few milliseconds of work: the page draws the camera's move on it (in one piece the arrays below held it for 90 ms)
const slices = (ms = 4) => { let t = performance.now(); return () => (performance.now() - t < ms ? null : (globalThis.scheduler?.yield?.() ?? new Promise((ok) => setTimeout(ok, 0))).then(() => { t = performance.now(); })); };
// all the leading hairs, or where five steps of them take too long the lighter set (t_set=full|light: that one)
// The page goes on building beside the arrays and the compilers: only ready() waits for them, and what needs them waits for it. The hair moves only after it.
export function createTail(device, o) {
  const set = o.prm.t_set, first = build(device, o, set === "light"); first.catch(() => {}); let T = null, up = null; const out = { TAIL_VERSION,
    ready: () => (up ||= (async () => {
      T = await first; await T.setUp(); if (!set) { const v = await T.speed(); if (v.ms > SLOW) { T.destroy(); T = await build(device, o, true); await T.setUp(); } Object.assign(T.data, { fiveStepsMs: v.ms, rounds: v.rounds }); }
      return { version: TAIL_VERSION, K: T.K, bytes: T.bytes, data: T.data };
    })()) };
  for (const k of ["upload", "encode", "land", "worker", "over", "home", "going"]) out[k] = (...a) => T[k](...a);
  for (const k of ["takeShapes", "takePicture", "tips"]) out[k] = async (...a) => { await out.ready(); return T[k](...a); };
  for (const k of ["S", "B", "NL", "E", "dumps"]) Object.defineProperty(out, k, { get: () => T[k] });
  return out;
}
async function build(device, { prm, N, F, E, arcBuf, prestBuf, pfibBuf, Lin, camera, frame, errors, clock, log = () => {} }, light) {
  const K = { ...DEF, ...(light ? LIGHT : {}) }; for (const k of Object.keys(DEF)) if (prm["t_" + k] !== undefined) K[k] = Number(prm["t_" + k]); const H = 1 / K.hz, each = (q) => 1 - (1 - q) ** (120 * H);   // a share named for a 1/120 s step
  const T0 = performance.now(), took = {}, lap = (n) => { took[n] = Math.round(performance.now() - T0); };
  const [J, bin] = await warm(device).data;
  lap("read");
  const part = (n, T) => { const q = J.parts[(light ? "l_" : "") + n]; return new T(bin, q[0], q[1]); };
  const NL = light ? J.light : J.leaders, ND = NL * P, org = J.org, cell = 0.009, lo = [5.32 - org[0], 2.36 - org[1], 0.44 - org[2]], dim = [96, 64, 112], NG = dim[0] * dim[1] * dim[2], NB = (dim[0] / 8) * (dim[1] / 8) * (dim[2] / 4);
  if (J.fibres !== F || NL % 64) throw new Error("VW: tail.json is of another tail");
  const cam = cameraA1Solver(camera, frame), id = (s, j) => (s >> 6) * 2048 + j * 64 + (s & 63);
  // the rest, strands interleaved; X.w: a point's share of its place's room for hair (the rest's own packing where that is tighter)
  const X3 = part("rest", Float32Array), mass = part("mass", Float32Array), Larc = part("arc", Float32Array), lock = part("lock", Uint32Array), foll = part("follow", Uint32Array);
  const R = new Float32Array(ND * 4), Xi = new Float32Array(ND * 4), ln = new Float32Array(NL), phi = new Float32Array(NG), due = slices(); let q = null;
  for (let s = 0; s < NL; s++) {
    if (!(s & 63) && (q = due())) await q;
    let l = 0; for (let j = 0; j < P; j++) { const a = (s * P + j) * 3, b = id(s, j) * 4; for (let d = 0; d < 3; d++) { const v = X3[a + d]; R[b + d] = v; Xi[b + d] = v; } if (j) l += Math.hypot(X3[a] - X3[a - 3], X3[a + 1] - X3[a - 2], X3[a + 2] - X3[a - 1]); }
    ln[s] = l / (P - 1); R[id(s, 0) * 4 + 3] = lock[s]; R[id(s, 1) * 4 + 3] = lock[s];
  }
  for (let pass = 0; pass < 2; pass++) for (let s = 0; s < NL; s++) { if (!(s & 63) && (q = due())) await q; const vol = (ln[s] * J.hairArea * mass[s]) / cell ** 3; for (let j = 0; j < P; j++) {
    const b = id(s, j) * 4, gx = (R[b] - lo[0]) / cell, gy = (R[b + 1] - lo[1]) / cell, gz = (R[b + 2] - lo[2]) / cell, cx = Math.floor(gx), cy = Math.floor(gy), cz = Math.floor(gz), fx = gx - cx, fy = gy - cy, fz = gz - cz; let m = K.pack;
    for (let k = 0; k < 8; k++) { const ox = k & 1, oy = (k >> 1) & 1, oz = k >> 2, c = cx + ox + dim[0] * (cy + oy + dim[1] * (cz + oz)); if (pass) m = Math.max(m, phi[c] * K.tol); else phi[c] += vol * (ox ? fx : 1 - fx) * (oy ? fy : 1 - fy) * (oz ? fz : 1 - fz); }
    if (pass) Xi[b + 3] = vol / m;
  } }
  // where a press can find hair at rest: the pixels in cells of 8 px, one cell wider, of the leaders in front of the still picture
  const front = new Float32Array(bin, J.parts.front[0], J.parts.front[1]);
  const MW = Math.ceil(cam.width / 8), mask = new Uint8Array(MW * Math.ceil(cam.height / 8)); { const c = [0, 0, 0], p = [0, 0, 0]; for (let i = 0; i < NL * P; i++) { if (!(i & 2047) && (q = due())) await q; for (let d = 0; d < 3; d++) p[d] = X3[3 * i + d] + org[d]; projectS(cam, p, c); const x = c[0] >> 3, y = c[1] >> 3; if (c[2] > front[x + MW * y] + 0.01) continue; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) mask[x + a + MW * (y + b)] = 1; } }
  const onHair = (x, y) => x >= 0 && y >= 0 && x < cam.width && y < cam.height && mask[(x >> 3) + MW * (y >> 3)] === 1;
  lap("arrays");
  const S0 = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC; let bytes = 0;
  const mk = (label, size, extra = 0) => { const s = Math.max(16, Math.ceil(size / 4) * 4); bytes += s; return device.createBuffer({ size: s, usage: S0 | extra, label: "vw-" + label }); };
  const put = (b, a) => { device.queue.writeBuffer(b, 0, a); return b; };
  const B = { R: put(mk("rest", ND * 16), R), X: put(mk("x", ND * 16), Xi), X0: mk("x0", ND * 16), V: mk("v", ND * 16), pre: mk("pre", ND * 16), fac: mk("fac", ND * 16), bs: mk("bs", ND * 16), len: mk("len", NL * 4), H: mk("held", NL * 16),
    G: mk("grid", NG * 16), VS: mk("vs", NG * 16), VN: mk("vn", NG * 16), F: mk("full", NG * 4), Rh: mk("rhs", NG * 8), Pr: mk("pr", NG * 4), FL: mk("fl", NB * 4), PV: mk("pv", NB * 4), LS: mk("ls", NB * 4), AR: mk("ar", 16, GPUBufferUsage.INDIRECT), D: mk("pick", 8), HS: mk("hand", 16), ST: mk("stat", 32) };
  { const f = new Float32Array(F * 2); for (let i = 0; i < F; i++) { f[2 * i] = foll[i]; f[2 * i + 1] = (P - 1) / (Larc[foll[i]] - J.stillMm); } B.fol = put(mk("follow", f.byteLength), f); }
  const tex = (size, label) => { bytes += size[0] * size[1] * size[2] * 8; return device.createTexture({ dimension: "3d", size, format: "rgba16float", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, label: "vw-" + label }); };
  const tS = device.createTexture({ dimension: "3d", size: J.sdf.dim, format: "r16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "vw-solid" }), tD = tex(dim, "dv"), tV = tex(dim, "gv"), smp = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  device.queue.writeTexture({ texture: tS }, new Uint16Array(bin, J.parts.sdf[0], J.parts.sdf[1]), { bytesPerRow: J.sdf.dim[0] * 2, rowsPerImage: J.sdf.dim[1] }, J.sdf.dim); bytes += J.parts.sdf[1] * 2;
  const tW = device.createTexture({ dimension: "3d", size: J.way.dim, format: "rgba8snorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "vw-way" });
  device.queue.writeTexture({ texture: tW }, new Int8Array(bin, J.parts.way[0], J.parts.way[1]), { bytesPerRow: J.way.dim[0] * 4, rowsPerImage: J.way.dim[1] }, J.way.dim); bytes += J.parts.way[1];
  const NS = Math.max(5, K.cap + 1), uni = device.createBuffer({ size: SLOT * NS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "vw-u" }), uw = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "vw-uw" });
  const UA = new ArrayBuffer(SLOT), UI = new Uint32Array(UA), UF = new Float32Array(UA), WA = new ArrayBuffer(80), WI = new Uint32Array(WA), WF = new Float32Array(WA);
  UI[0] = NL; UF[19] = K.muS; UF[4] = H; UF[5] = K.alpha; UF[6] = 9.81 / SC; UF.set([...lo, cell], 24); UI.set([...dim, 0], 28); UF.set([...J.sdf.lo, J.sdf.cell], 32); UF.set([...J.sdf.dim, each(K.open)], 36); UF.set([K.EI, K.rootK, K.rootL, K.smooth], 40); UF.set([1 - Math.exp(-K.pic * H), each(K.relief), K.clear, K.quick], 44); UF.set([1 - Math.exp(-K.lock * H), K.lockR, K.vary, K.air], 48);
  const eye = cam.eye.map((v, d) => v - org[d]); UF.set([...eye, K.holdR], 52); UF.set([0, 0, 1, K.holdK], 56); UF.set([...cam.pf, K.holdSlack], 60); UF.set([1, 0.01, K.holdDeep, K.far], 64);
  const slot = (k, s) => {   // one step's numbers
    UF[5] = s.alpha || K.alpha; UI[1] = s.n; UI[2] = s.hand; UI[3] = s.cap ? 1 : 0; UF[7] = s.settle || 0; UF[31] = s.lie || K.lie;
    if (s.cap) { const c = s.cap; UF.set([c[0] - org[0], c[1] - org[1], c[2] - org[2], K.mu, c[3] - org[0], c[4] - org[1], c[5] - org[2], K.fingerR, c[6] - org[0], c[7] - org[1], c[8] - org[2], K.muS, c[9] - org[0], c[10] - org[1], c[11] - org[2], 0], 8); }
    UF[19] = s.home ? 0 : K.muS; UF.set(s.home || [0, 0, 0, 0], 68);   // on its way home nothing holds a hair
    if (s.dir) UF.set(s.dir, 56); if (s.close !== undefined) UF[64] = s.close; UF[65] = s.reach || 0.01;
    device.queue.writeBuffer(uni, k * SLOT, UA);
  };
  lap("buffers");
  let made = null, g = [], gF = null;
  const res = (r) => (r instanceof GPUBuffer ? { buffer: r } : r instanceof GPUTexture ? r.createView() : r);
  const bind = (name, k, list, u = { buffer: uni, offset: k * SLOT, size: SLOT }) => device.createBindGroup({ layout: made[name].getBindGroupLayout(0), entries: [{ binding: 0, resource: u }, ...list.map((r, i) => ({ binding: i + 1, resource: res(r) }))] });
  const groups = () => { for (let k = 0; k < NS; k++) g.push({ splat: bind("splat", k, [B.X, B.V, B.G, B.FL]), list: bind("list", k, [B.FL, B.PV, B.LS, B.AR]), node: bind("node", k, [B.G, B.VS, B.F, tS, smp, B.LS]), rhs: bind("rhs", k, [B.VS, B.F, B.Rh, B.Pr, B.LS]), grad: bind("grad", k, [B.VS, B.Pr, B.VN, B.LS]), press: bind("press", k, [B.VN, B.Rh, B.Pr, B.LS]), tex: bind("tex", k, [B.VS, B.VN, tD, tV, B.F, B.LS]),
    pick: bind("pick", k, [B.X, B.D]), seen: bind("seen", k, [B.D, B.HS, tS, smp]), hand: bind("hand", k, [B.HS, tS, smp]), step: bind("step", k, [B.R, B.pre, B.fac, B.len, B.X, B.V, tS, smp, tD, tV, B.H, B.bs, B.X0, B.HS, tW]), stat: bind("stat", k, [B.X, B.V, B.R, B.ST]) });
  gF = bind("follow", 0, [B.X, B.V, B.R, B.fol, pfibBuf, arcBuf, prestBuf, E], { buffer: uw }); };
  WI[0] = N; WF[2] = J.stillMm; WF[3] = 1; WF.set([Lin[0], Lin[1], Lin[2], 0, Lin[3], Lin[4], Lin[5], 0, Lin[6], Lin[7], Lin[8], 0, ...org, 0], 4);
  const put1 = (cp, name, group, x, y = 1, z = 1) => { cp.setPipeline(made[name]); cp.setBindGroup(0, group); cp.dispatchWorkgroups(x, y, z); };
  async function setUp() {
    made = await warm(device).pipes; lap("pipelines"); groups(); slot(0, { n: 0, hand: 0 });
    const enc = device.createCommandEncoder({ label: "vw-setup" }), cp = enc.beginComputePass({ label: "vw_setup" }); put1(cp, "init", bind("init", 0, [B.R, B.pre, B.fac, B.len, B.bs]), NL / 64); put1(cp, "clear", bind("clear", 0, [B.R, tS, smp, B.bs]), Math.ceil(ND / 64)); cp.end(); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); lap("set up");
  }

  // ---- the state
  const S = { mode: "rest", sha: "rest", n: 0, steps: 0, last: null, lag: 0, quiet: 0, quietT: 0, calm: 0, calmer: 0, t: 0, w: 1, stillN: 0, stat: { v: 0, d: 0, bad: 0, quick: 0, far: 0, hand: 0, depth: 0, n: -1 }, lost: 0, resets: 0, late: 0, reel: 1 };
  const hand = { q: [], down: false, on: false, fresh: false, x: 0, y: 0, tx: 0, ty: 0, t: 0 }; let fing = null, plan = null; const sec = { n: 0, t: 0, max: 0 };
  const dirOf = (x, y) => { const a = (x - cam.width / 2) / cam.focal, b = -(y - cam.height / 2) / cam.focal; return [0, 1, 2].map((d) => cam.forward[d] + a * cam.right[d] + b * cam.up[d]); };
  // what the last steps left, read back a frame or two late
  const ring = Array.from({ length: 4 }, (_, i) => ({ buf: device.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "vw-rb" + i }), busy: false }));
  function measure(enc, k, n) {
    const r = ring.find((q) => !q.busy); if (!r) return; r.busy = true; enc.clearBuffer(B.ST); const cp = enc.beginComputePass({ label: "vw_stat" }); put1(cp, "stat", g[k].stat, NL / 64); cp.end(); enc.copyBufferToBuffer(B.ST, 0, r.buf, 0, 32); enc.copyBufferToBuffer(B.HS, 0, r.buf, 32, 16);
    Promise.resolve().then(() => r.buf.mapAsync(GPUMapMode.READ)).then(() => { const a = r.buf.getMappedRange(), u = new Uint32Array(a.slice(0)), f = new Float32Array(u.buffer); r.buf.unmap(); r.busy = false; if (n > S.stat.n) S.stat = { v: f[0] * SC, d: f[1] * SC, bad: u[2], lost: u[5], quick: u[3] / ND, far: u[4] / ND, depth: f[8], hand: f[9], n }; }, () => { r.busy = false; });
  }
  // the finger's place at the start, the middle and the end of this tick, spread over its steps
  function fingerPath(caps, m) {
    const c = caps || []; const out = new Array(m).fill(null); if (!c[0] && !c[1]) { fing = null; return out; }
    const st = (q) => q.slice(0, 6), en = (q) => q.slice(6, 12), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    const p0 = c[0] ? (fing || st(c[0])) : null, p1 = c[0] ? en(c[0]) : st(c[1]), p2 = c[1] ? en(c[1]) : null;
    const at = (s) => (s <= 0.5 ? (p0 ? mix(p0, p1, 2 * s) : null) : p2 ? mix(p1, p2, 2 * s - 1) : null);
    for (let i = 0; i < m; i++) { const a = at(i / m) || (i / m < 0.5 && !p0 && (i + 1) / m > 0.5 ? p1 : null), b = at((i + 1) / m) || (p0 && i / m < 0.5 ? p1 : null); if (a && b) out[i] = [...a, ...b]; }
    if (m) fing = p2; return out;
  }
  // home: before the scene is let go the hair goes back to its place by itself, every contact on; a touch of it ends that
  function goHome() { if (S.mode === "rest" || S.mode === "settle" || S.home) return; S.home = { t: 0, w: 0, far: 1, since: 0 }; if (S.mode === "still") { wake(); S.last = null; } }   // a still page made no ticks: the minutes it stood are not the way's
  function wake() { if (S.mode === "rest" || S.mode === "still") { S.lag = 0; fing = null; } S.mode = "live"; S.quiet = 0; S.quietT = 0; S.calm = 0; S.calmer = 0; }
  function tick(fr) {
    const now = clock(); let dt = S.last === null || now === null ? 1 / 60 : Math.max(0, (now - S.last) / 1000); S.last = now; S.n++; const st = S.stat;
    if (K.log) { sec.n++; sec.t += dt; sec.max = Math.max(sec.max, dt); if (sec.t >= 1) { log(`VW ${S.mode} pictures ${(sec.n / sec.t).toFixed(1)}/s longest ${(sec.max * 1000).toFixed(0)} ms, quick ${(st.quick * 100).toFixed(2)} % far ${(st.far * 100).toFixed(0)} % kept ${st.lost || 0} lost ${S.lost.toFixed(2)} s`); sec.n = 0; sec.t = 0; sec.max = 0; } }
    for (const [, x, y, down] of hand.q) {
      if (down && !hand.down) { hand.down = true; hand.on = S.mode !== "rest" || onHair(x, y); hand.fresh = hand.on; hand.x = x; hand.y = y; hand.t = 0; hand.sx = x; hand.sy = y; } else if (!down) { hand.down = false; hand.on = false; hand.fresh = false; }
      hand.tx = x; hand.ty = y;
    }
    hand.q.length = 0;
    const touch = !!fr.caps && (fr.caps[0] || fr.caps[1]) && (S.mode !== "rest" || fr.near < 0.03), busy = hand.on || touch;
    if (busy) S.home = null;
    if (busy && S.mode !== "live") { const cold = S.mode !== "settle"; wake(); if (cold) dt = 1 / 60; }
    if (st.bad) { atRest(); st.bad = 0; S.resets++; log("VW: not finite, the hair set back to its rest"); }
    const steps = [], lag0 = S.lag; let moved = 0; const mode = S.mode;
    if (mode === "live") {
      let m = Math.max(0, Math.ceil((dt - S.lag) / H - 1e-4)); if (m > K.cap) { S.lost += dt - S.lag - K.cap * H; m = K.cap; S.lag = 0; } else { S.lag += m * H - dt; if (S.lag < 1e-6) S.lag = 0; }
      S.quietT = busy ? 0 : S.quietT + dt; const cq = Math.min(1, Math.max(0, (S.quietT - K.calmFrom) / (K.calmTo - K.calmFrom))), alpha = K.alpha + (K.calmA - K.alpha) * cq * cq * (3 - 2 * cq);   // left alone, the hair comes to rest
      const caps = fingerPath(touch ? fr.caps : null, m), x0 = hand.sx, y0 = hand.sy, vmax = (K.handV * H * cam.focal) / (st.depth > 0 ? st.depth : 2.4);
      for (let i = 0; i < m; i++) {
        const s = { n: S.steps++, hand: 0, cap: caps[i], alpha, lie: K.lie + (K.lieTo - K.lie) * Math.min(1, Math.max(0, (S.quietT - 2) / 1.5)) };
        if (S.home) { const e = (S.home.t += H); s.alpha = K.calmA; s.home = [K.homeK * H, e / K.homeRun, K.homeNear, K.homeV * Math.min(1, e / 0.6)]; }
        if (hand.on) {
          const tx = x0 + ((hand.tx - x0) * (i + 1)) / m, ty = y0 + ((hand.ty - y0) * (i + 1)) / m, d = Math.hypot(tx - hand.x, ty - hand.y), f = hand.fresh ? 0 : d > vmax ? vmax / d : 1; hand.x += (tx - hand.x) * f; hand.y += (ty - hand.y) * f; hand.t += H;
          const c = Math.min(1, hand.t / K.holdCloseS); s.hand = hand.fresh ? 2 : 1; hand.fresh = false; s.dir = [...dirOf(hand.x, hand.y), K.holdK]; s.close = 1 - (1 - K.holdClose) * c * c * (3 - 2 * c); s.reach = (K.pickPx / cam.focal) * 2.5;
        }
        steps.push(s);
      }
      if (m) { hand.sx = hand.tx; hand.sy = hand.ty; }
      moved = Math.max(1e-5, st.v / 60); S.sha = "m" + S.n; S.stillN = 0;
      S.quiet = busy ? 0 : S.quiet + 1; const ok = S.quiet > 8 && st.n > S.n - 8; S.calm = ok && st.quick < K.share ? S.calm + Math.min(dt, 0.1) : 0; S.calmer = ok && st.quick < K.few ? S.calmer + Math.min(dt, 0.1) : 0;
      if (S.home) {   // there: every hair within 6 mm of its place, or all but one in a hundred and no more of them for a second (a few always hook round her shoulder), or the time is up
        const o = S.home; o.w += dt; if (ok && (st.far < o.far - 0.002 || (st.far === 0 && o.far > 0))) { o.far = st.far; o.since = o.t; }   // one hair in five hundred: a last few trickling in, out of sight, are not waited for
        if ((ok && (st.far === 0 || (st.far < K.homeFew && o.t - o.since > 1))) || o.t > K.homeS || o.w > 1.4 * K.homeS) { S.homeS = +o.t.toFixed(2); S.homeFar = st.far; S.home = null; S.mode = "settle"; S.t = 0; S.w = 1; S.late = st.far > 0 ? 1 : 0; } }
      else if (S.reel === 1 && (S.calmer > 0.32 || S.calm >= K.calmS)) {   // all of it still (or for ten seconds all but a few hairs): a lock that is still falling must not stop in the air
        if (st.far === 0) { S.mode = "settle"; S.t = 0; S.w = 1; S.late = 0; } else S.mode = "still"; }
    } else if (mode === "settle") {
      S.t += dt; const q = Math.min(1, S.t / K.settleS), w = 1 - q * q * (3 - 2 * q); steps.push({ n: S.steps, hand: 0, cap: null, settle: q >= 1 ? 1 : 1 - w / S.w, home: [0, q >= 1 ? 0 : S.late, 0, 0] }); S.w = w;
      if (S.late === 1) { S.reel = Math.max(0, S.reel - dt / 0.5); if (S.reel === 0) S.late = 2; }   // the hairs left behind: half a second to draw them in, half to let them out
      if (q >= 1) S.reel = 1; S.lag = 0; moved = 1e-5; S.sha = "m" + S.n; if (q >= 1) S.mode = "rest";
    } else { if (mode === "still") S.stillN++; else S.sha = "rest"; }
    if (S.reel < 1 && !(S.mode === "settle" && S.late === 1)) S.reel = Math.min(1, S.reel + dt / 0.5);
    plan = { steps, back: S.lag, n: S.n, done: false, reel: S.reel < 1 ? 0.02 + 0.98 * S.reel * S.reel * (3 - 2 * S.reel) : 1 };
    return { frame: S.n, went: mode === "live" ? steps.length * H + lag0 - S.lag : dt, rows: plan, lockT: null, maxMove: moved, steps: S.steps, stillN: S.stillN, stillDmm: 0, xsha: S.sha, touchCut: 0, touchPushed: 0, solverMs: 0, rowsMs: 0, workerMs: fr.workerMs || 0,
      tail: { mode, m: steps.length, lag: +S.lag.toFixed(5), v: +(st.v * 1e3).toFixed(1), d: +(st.d * 1e3).toFixed(2), quick: +st.quick.toFixed(4), far: +st.far.toFixed(4), lost: st.lost || 0, resets: S.resets, ...(S.home ? { home: +S.home.t.toFixed(3) } : {}), ...(S.reel < 1 ? { reel: +S.reel.toFixed(3) } : {}), hand: hand.on ? st.hand : 0, finger: !!touch } };
  }
  // the steps of one picture, one after the other
  function encodeSteps(enc, steps) {
    steps.forEach((s, k) => {
      if (!s.settle) {
        if (s.hand === 2) { const cp = enc.beginComputePass({ label: "vw_pick" }); put1(cp, "pick", g[k].pick, (NL / 64) * P); put1(cp, "seen", g[k].seen, 1); cp.end(); } else if (s.hand) { const cp = enc.beginComputePass({ label: "vw_pick" }); put1(cp, "hand", g[k].hand, 1); cp.end(); }
        enc.clearBuffer(B.G); enc.clearBuffer(B.FL); enc.clearBuffer(B.AR);
        let cp = enc.beginComputePass({ label: "vw_splat" }); put1(cp, "splat", g[k].splat, (NL / 64) * P); cp.end();
        cp = enc.beginComputePass({ label: "vw_grid" }); put1(cp, "list", g[k].list, Math.ceil(NB / 64)); const ind = (n) => { cp.setPipeline(made[n]); cp.setBindGroup(0, g[k][n]); cp.dispatchWorkgroupsIndirect(B.AR, 0); };
        ind("node"); ind("rhs"); for (let i = 0; i < K.iters; i++) { ind("grad"); ind("press"); } ind("grad"); ind("tex"); cp.end(); enc.copyBufferToBuffer(B.X, 0, B.X0, 0, ND * 16);
      }
      const cp = enc.beginComputePass({ label: "vw_strands" }); put1(cp, "step", g[k].step, NL / 64); cp.end();
    });
  }
  const atRest = () => { device.queue.writeBuffer(B.X, 0, Xi); device.queue.writeBuffer(B.V, 0, new Float32Array(ND * 4)); };
  let todo = null, mend = null, landing = null;
  return {
    setUp, K, S, B, NL, get bytes() { return bytes; }, E, dumps: new Set(String(prm.t_dump || "").split(",").filter(Boolean).map(Number)), data: { set: light ? "light" : "full", leaders: NL, locks: J.locks, bytes: bin.byteLength, took, pipes: warm(device).ms },
    async speed() {   // five steps by the clock, at rest, again and again until they are quick or the card has had its time to wake up; the least counts
      const rounds = [], five = [0, 1, 2, 3, 4].map((n) => ({ n, hand: 0, cap: null })); let ms = Infinity; await device.queue.onSubmittedWorkDone();
      for (const t0 = performance.now(); ms > SLOW && performance.now() - t0 < WAKE; ms = Math.min(ms, rounds.at(-1))) {
        five.forEach((s, k) => slot(k, s)); const enc = device.createCommandEncoder({ label: "vw-speed" }); encodeSteps(enc, five); const t = performance.now(); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone();
        rounds.push(+(performance.now() - t).toFixed(1));
      }
      atRest(); lap("speed"); return { ms, rounds };
    },
    upload(p) {
      todo = p && p.steps && !p.done ? p : null; if (todo) { p.done = true; todo.steps.forEach((s, k) => slot(k, s)); if (todo.steps.some((s) => s.hand === 2)) device.queue.writeBuffer(B.D, 0, new Uint32Array([0xffffffff, 0])); }
      WF[1] = p ? p.back : 0; WF[3] = p ? p.reel : 1; device.queue.writeBuffer(uw, 0, WA);
    },
    encode(enc) {
      const T = todo; todo = null;
      if (T) encodeSteps(enc, T.steps);
      if (T && T.steps.length) measure(enc, 0, T.n);
      const cp = enc.beginComputePass({ label: "vw_follow" }); put1(cp, "follow", gF, Math.ceil(N / 256)); cp.end();
    },
    worker(Wk) {
      return { ...Wk, frameX: async (base) => tick(await Wk.frameX(base)), samples: (m) => { for (const s of m.s) hand.q.push(s); return Wk.samples(m); }, atrest: async () => ({ differ: S.mode === "rest" ? 0 : 1 }), xsha: async () => ({ sha256: S.sha }),
        near: async (k) => { const r = await Wk.near(k); if (hand.q.some((s) => s[3] && (S.mode !== "rest" || onHair(s[1], s[2]))) || (hand.on && S.mode !== "rest")) return { ...r, d: 0 }; return S.mode === "rest" ? r : { ...r, d: Number.isFinite(r.d) ? 0 : Infinity }; } };
    },
    // the drawn hair is brought out of the still shapes (vx_one/field.mjs) by one pass a frame, vw_land; what each point keeps at rest is measured once here, vw_level
    async takeShapes(shapes, { restBuf, dOutBuf }) {
      const lu = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), a = new ArrayBuffer(64), f = new Float32Array(a), sc2 = SC * SC, dm = J.sdf.dim;
      new Uint32Array(a)[0] = N; f[1] = K.landLev; f[2] = K.landMarg; f[3] = K.landFar; const T = frame.T_new_from_old, t = [0, 1, 2].map((d) => T[d][3]);   // tail frame = L' (room - t) / scale^2
      for (let d = 0; d < 3; d++) { const row = [0, 1, 2].map((k) => T[k][d] / sc2), k = 1 / (J.sdf.cell * dm[d]); f.set([...row.map((v) => v * k), (-(row[0] * t[0] + row[1] * t[1] + row[2] * t[2]) - J.sdf.lo[d] - org[d]) * k], 4 + 4 * d); }
      device.queue.writeBuffer(lu, 0, a); const lv = mk("level", N * 4), head = [shapes.F.table, shapes.F.nodes, lu, tS, smp, restBuf, pfibBuf, lv];
      const enc = device.createCommandEncoder({ label: "vw-level" }), cp = enc.beginComputePass({ label: "vw_level" }); put1(cp, "level", bind("level", 0, head, { buffer: shapes.uBuf }), Math.ceil(N / 256)); cp.end(); device.queue.submit([enc.finish()]);
      landing = bind("land", 0, [...head, E, dOutBuf], { buffer: shapes.uBuf }); B.lv = lv; return "land";
    },
    land(enc) { const q = enc.beginComputePass({ label: "vw_land" }); put1(q, "land", landing, Math.ceil(N / 256)); q.end(); },
    // the picture behind moving hair: its edge pixels (tail_mend.mjs); drawn after every live picture
    async takePicture(R, still) { const m = mend = await createMend(device, { R, still, cam, B, NL, P, SC, org, front }); R.vw.setAfter((enc) => m.encode(enc)); bytes += m.bytes; return { edges: m.n }; },
    home() { goHome(); return S.mode === "rest"; },   // sends the hair home and says whether it is there
    going: () => !!S.home,
    // where a press would find hair now: at rest its place in the accepted picture, else where it hangs
    over(x, y) { const a = S.mode !== "rest" && mend ? mend.at(x, y) : null; return a === null ? onHair(Math.round(x), Math.round(y)) : a; },
    async tips(light) {   // the light kept with the tips that the still picture hides (see S_TIPS): the hair's own answer to each light, medians of the hair in view
      const u = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), a = new ArrayBuffer(144), f = new Float32Array(a), c = device.createBuffer({ size: 16, usage: S0 }), rb = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      new Uint32Array(a)[0] = N; f[1] = 450; f[2] = K.tipK; f.set(cam.eye, 4); f.set([J.sdf.lo[0] + org[0], J.sdf.lo[1] + org[1], J.sdf.lo[2] + org[2], J.sdf.cell], 8); f.set(J.sdf.dim, 12); TIP.forEach((k, i) => f.set(k, 16 + 4 * i)); device.queue.writeBuffer(u, 0, a);
      const enc = device.createCommandEncoder({ label: "vw-tips" }), cp = enc.beginComputePass({ label: "vw_tips" }); put1(cp, "tips", bind("tips", 0, [prestBuf, arcBuf, light.mrest, light.carried, tS, smp, c], { buffer: u }), Math.ceil(N / 256)); cp.end(); enc.copyBufferToBuffer(c, 0, rb, 0, 16); device.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ); const n = Array.from(new Uint32Array(rb.getMappedRange())); rb.destroy(); u.destroy(); c.destroy(); S.tips = { seen: n[0], hidden: n[1], dimmed: n[2] }; return S.tips;
    },
    destroy() { for (const b of [...Object.values(B), uni, uw, ...ring.map((r) => r.buf)]) b.destroy(); for (const t of [tS, tD, tV, tW]) t.destroy(); },
  };
}
