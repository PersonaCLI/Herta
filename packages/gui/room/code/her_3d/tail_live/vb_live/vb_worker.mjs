// VJ (unit VJ, 2026-12-16; VJ-EDIT-1): a changed copy of VI's (vi_read/code; sha256 in vj_page/code/manifest.json "vj.changed"): with
// logcap=N in the init message (the room under test=0) the touch log is a RING of the last N steps (decision 10); without it, as
// before (test=1 keeps the whole log for the checkers). Marked VJ.
// JOB L7b2, unit VB: A COPY of ub_touch/ub_worker.mjs (sha256 in vb_live/copies.json); every change marked VB. Without touch.live and
// touch.vahair it is ub_worker.mjs's code path exactly. Added (HAND_WINDOW_PLAN.md VB steps 1, 2 and 4):
//   touch.live = true: the pointer's path starts EMPTY and the source is lazy (no capsule) until the feed names k0, as
//     va_feed/tools/va_run.mjs does: {cmd: "samples", k0?, s: [[t, x, y, down], ...]} pushes the feed's hair samples into the
//     list the pointer reads (the one list given once to setPath) and, the first time, makes pointerSource(pointer, k0).
//     {cmd: "l2", wakeD, away} feeds the second limb for the LAST stepped frame (its solver state, its maxMove, its stillReset),
//     with the pointer's near at that frame's base + 2: the page sends it at the next frame's start, after that frame's samples,
//     so that no step of the pointer is taken before its samples are known (UB fed it inside the frame message).
//   touch.vahair = <url of a VA run's hair.json>: the path and k0 are that file's (k0 as written, odd or even), for the check modes.
// JOB L7b1, unit UB (2026-12-12): A COPY of pb_touch/pb_worker.mjs (sha256 214112eb..., ub_touch/copies.json). Changed, marked "UB"
// (FINGER_RULE_PLAN.md UB step 1 and ruling 5); with m.touch.frule absent and every path named as PB names it, it does
// exactly what pb_worker.mjs does (gate UB1):
//  - a path may be named <set>/<name>: "l7a/<name>" is pa_finger/paths/<name>.json (as a bare <name> is), any other set
//    "<set>/<name>" is ua_finger/paths_<set>/<name>.json (UA's stroke sets), "ub/<name>" is ub_touch/paths/<name>.json (UB's own
//    pair for the flick clip). A bare name is read exactly as PB read it.
//  - m.touch.frule === "l7b": the pointer is UA's (ua_finger/ua_pointer.mjs) built with opts.rule = "l7b" (and the same
//    radius, data and touchdepth as PB's); absent, PA's pointer exactly as PB built it. Any other value throws.
//  - with frule "l7b" and a "frame" message that carries ub2 = {wakeD, away} (the page's runSleep sends it, nothing else
//    does): the SECOND LIMB of the STILL state (ub_still2.mjs, ruling 5) is fed after the solver's frame: (a) = the
//    pointer is away (ub2.away: the page's test switch) or C.near(fingerBase + 2) >= wakeD (the page's nearOf(p + 1), the
//    measure the first limb reads at the end of frame p); (b) = fr.maxMove (the largest move of a solver point j < count over
//    the frame, room metres) x 1e3 <= 1.0 mm; the positions are solver.x at the PB points PTS. The reply carries l2 =
//    {c, k?, drift?, fire, nearNextM, ms}. The two sums live HERE, in the worker (2 x 3 x nPts float64; ready.touch.l2Bytes).
//    stillReset (the page's wake) clears them as it restarts PB's window.
// JOB L7a, unit PB: A CHANGED COPY of fc_ramp/chain/sim_worker_fc.mjs (sha256 in pb_touch/copies.json). Changed, marked "PB":
//  - the import of the core is by absolute URL (this file lives in pb_touch/; the core is fc_ramp's, unchanged);
//  - init with m.touch = {path, k0, depth?}: the finger is PA's pointer (pa_finger/pa_pointer.mjs, PA's camera pa_cam.mjs, PA's
//    span/depth_span.json, the set's capsules + lidCapsules) fed the path's samples (pa_finger/paths/<path>.json), through PA's
//    core (pa_finger/pa_core.mjs: the UNCHANGED fc_ramp/chain/sim_core_fb.mjs handed pa_set.mjs; pointerSource(pointer, k0)):
//    step k of the solver (whatever clock asks: the page's fingerBase, or the core's own k) takes the pointer's capsule of step
//    k, which is pointer.update((k - k0) / 120, (k - k0 + 1) / 120). deg / speed are then not used. Without m.touch nothing
//    of this exists and init is FC's exactly.
//  - with touch, every pointer step is logged (13 float64 a step, PA's caps.f64 layout: present, a0, b0, a1, b1; solver units)
//    with its time; "caplog" returns the log from k0 on and the steps the solver stepped (PB2).
//  - with touch, "frame" also returns: stillN / stillDmm (the STILL window: frames since the anchor, and the largest distance in
//    the room, mm, of a solver point j < count from where it was at the anchor; the anchor moves to the frame's positions
//    when that distance passes 0.5 mm or when the page sends stillReset), and with wantPos the solver points j < count
//    (strand g, point j in order, float32: solver.x's own bits, PA's pos.f32 layout). "atrest" returns how many floats of
//    solver.x differ from its state after reset (frame 0's: the rest).
// Messages in:  {cmd: "init", deg, speed, touch?} -> {type: "ready", tieCentre, params, scale, touch?}
//               {cmd: "frame", fingerBase, wantX, wantPos?, stillReset?} -> as FC's, plus (touch) stillN, stillDmm, pos?
//               {cmd: "near", k} {cmd: "touch", k} {cmd: "xsha"} {cmd: "stats"} as FC's; (PB) {cmd: "atrest"}, {cmd: "caplog"}
// (FC's header follows.)
// JOB L3e2, unit FC: A CHANGED COPY of fb_hold/chain/sim_worker_fb.mjs (fc_ramp/copies.json): the solver URL is fc_ramp/chain/hair_fb.mjs
// (an unchanged copy of fb_hold's) and the set is fc_ramp/set_fc (a2 as it is, held unchanged, plus touchFrom). Nothing else changed.
// JOB L3e, unit FB: A CHANGED COPY of hb_cost/chain/sim_worker_hb.mjs (sha256 070bab1d..., fb_hold/copies.json): it runs
// fb_hold/chain/sim_core_fb.mjs with the solver fb_hold/chain/hair_fb.mjs and the set fb_hold/set_fb (held raised, touchFrom,
// heldA2); "frame" also returns the solver's touch counters; "touch" {k} returns the finger's distance to the no-touch zone.
// Nothing else changed.
// JOB L3c4, unit HB: A CHANGED COPY of eb_motion/chain/sim_worker.mjs (hb_cost/copies.json): it runs hb_cost/chain/sim_core_hb.mjs;
// "frame" takes fingerBase (see sim_core_hb.mjs) and returns maxMove and the solver's step count; "near" {k} returns the
// finger's distance to the hair (m) without stepping; "xsha" returns the sha256 of the solver's state x (float64 bytes).
// JOB L3c2, unit EB: the page's module Worker: the solver and the rows (sim_core.mjs) off the main thread. Own code.
// Messages in:  {cmd: "init", deg, speed}  -> {type: "ready", tieCentre, params}
//               {cmd: "frame", wantX}      -> {type: "frame", frame, rows (Float32Array, transferred copy), lockT, x?, solverMs, rowsMs, workerMs}
//                                             the first "frame" gives frame 0, every next one the next 60 Hz frame
//               {cmd: "stats"}             -> {type: "stats", stats, timing}
// VI (unit VI, 2026-12-14): a changed copy (the bundle's; sha256 in vi_read/code/manifest.json "vi.changed"). Every data file this
// worker read by fetch on the scheme (read(key): the set, prep.json, the k10 / k5 tables, static/; getJson: CAMERA_A1, tail_frame,
// depth_span, the paths) comes through the reader on a port of its own: the page gives it in the FIRST message ("init", m.reader;
// the page made it with window.runner.channel). The URLs are the same; modules are still imported on the scheme. Marked VI.
import "/live/vk_ready/vk_gpu.mjs";   // VK: the VK1 recorder in this worker's realm (first import)
import { createSimCore } from "/live/fc_ramp/chain/sim_core_fb.mjs";   // FB; PB: absolute URL (fc_ramp's file, unchanged)
import { makeReader } from "/live/vi_reader/reader.mjs";   // VI
let RD = null;   // VI: the reader (set by the first message)
const rd = () => { if (!RD) throw new Error("VI: vb_worker has no reader (the first message gives its port)"); return RD; };   // VI

const URLS = { core: "/c1/run/core.mjs", solver: "/live/fc_ramp/chain/hair_fb.mjs", rows: "/s2/geom/rows.mjs" };   // FC: fc_ramp's copy (was fb_hold's)
function keyUrl(key) {
  const [top, ...rest] = key.split("/");
  const r = rest.join("/");
  if (top === "set") return "/live/fc_ramp/set_fc/" + r;   // FC: a2 + touchFrom (FB: was /live/fb_hold/set_fb/; before FB /h3/tail_sim/tc_collar/set_d198_a2/)
  if (top === "prep.json") return "/h3/tail_sim/tb_motion/work/prep.json";
  if (top === "k10" || top === "k5") return "/s2/geom/tables/d198/" + top + "/" + r;
  if (top === "static") return "/s2/geom/static/" + r;
  throw new Error("unknown key " + key);
}
async function read(key) {
  return rd().read(keyUrl(key));   // VI: was fetch(keyUrl(key)) (a Uint8Array as before)
}
// PB: the pointer's files
async function getJson(url) { return JSON.parse(new TextDecoder().decode(await rd().read(url))); }   // VI: was fetch(url)
const PB_R = 0.00825;   // PB: the set's finger240.r (PA's R_F)
let TOUCH = null;   // PB: { k0, path, ptr, src, log: Float64Array, logN, ms: [], used: [] }
let X0 = null, ANCH = null, ANCH_N = 0, PTS = null;   // PB: the rest state; the STILL anchor; the point order (j < count)
const now = () => performance.now();
// UB: a path's URL: "<set>/<name>" (l7a: PA's paths; ub: UB's own ub_touch/paths/ (the clip's flick pair); else UA's
// paths_<set>/); a bare name is PB's URL exactly
function ubPathUrl(p) {
  const s = /^([a-z0-9]+)\/([A-Za-z0-9_.]+)$/.exec(p);
  if (!s) return "/live/pa_finger/paths/" + p + ".json";
  if (s[1] === "ub") return "/live/ub_touch/paths/" + s[2] + ".json";
  return s[1] === "l7a" ? "/live/pa_finger/paths/" + s[2] + ".json" : "/live/ua_finger/paths_" + s[1] + "/" + s[2] + ".json";
}
let UB_L2MOD = null, UB_L2 = null, UB_PTS = null;   // UB: the second limb's module, its state, the points as an Int32Array (frule=l7b only)
async function initTouch(m) {   // PB
  const PA = await import("/live/pa_finger/pa_core.mjs");
  if (m.touch.frule !== undefined && m.touch.frule !== "l7b") throw new Error("UB: frule=" + m.touch.frule);   // UB
  const { createPointer } = await import(m.touch.frule === "l7b" ? "/live/ua_finger/ua_pointer.mjs" : "/live/pa_finger/pa_pointer.mjs");   // UB: UA's pointer with frule=l7b
  const { cameraA1Solver } = await import("/live/pa_finger/pa_cam.mjs");
  const [camJson, tf, span] = await Promise.all([getJson("/h3/CAMERA_A1.json"), getJson("/h3/tail_frame.json"), getJson("/live/pa_finger/span/depth_span.json")]);
  // the paths joined in order, each path's times shifted by its page frame less the first's, 1/60 s a frame (one path: its samples as they are)
  const items = m.touch.items, samples = [];
  let vaK0 = null;   // VB
  if (m.touch.live) { m.touch.path = "live"; }   // VB: an empty path, filled by the feed
  else if (m.touch.vahair) { const J = await getJson(m.touch.vahair); vaK0 = J.k0; for (const s of J.samples) samples.push(s); m.touch.path = "va:" + m.touch.vahair; m.touch.k0 = vaK0; }   // VB: VA's run's samples and k0
  else for (const it of items) {
    const pth = await getJson(ubPathUrl(it.path));   // UB: <set>/<name> (a bare name: PB's URL)
    const sh = (it.frame - items[0].frame) / 60;
    if (samples.length && pth.samples[0].t + sh <= samples[samples.length - 1].t) throw new Error("PB: touch paths overlap in time");
    for (const s of pth.samples) samples.push(sh === 0 ? s : { ...s, t: s.t + sh });
  }
  const path = { samples };
  if (!m.touch.live && !m.touch.vahair) m.touch.path = items.map((it) => it.path + "@" + it.frame).join(",");   // VB: the live and VA paths keep their names
  const PC = await PA.createPaCore({ urls: { simCore: "/live/fc_ramp/chain/sim_core_fb.mjs", core: URLS.core, solver: URLS.solver, rows: URLS.rows }, read });
  const cam = cameraA1Solver(camJson, tf);
  const opts = { radius: PB_R };
  if (m.touch.depth !== undefined && m.touch.depth !== null) opts.depth = Number(m.touch.depth);   // touchdepth (absent: the pointer's own 0.45)
  if (m.touch.frule === "l7b") opts.rule = "l7b";   // UB: the rule's six parts (UA's forNext: createPointer(data, { radius, rule: "l7b" }))
  const ptr = createPointer(PA.pointerData({ camera: cam, span, capsules: m.touch.hairs ? PC.capsules.filter((c) => !c.name.startsWith("collar")) : PC.capsules }), opts);
  ptr.setPath(path.samples);
  const T = { k0: m.touch.k0, path: m.touch.path, ptr, log: new Float64Array(13 * 4096), logN: 0, ms: [], used: [], lastT: path.samples.length ? path.samples[path.samples.length - 1].t : null, nSamples: path.samples.length, live: !!m.touch.live, samples: path.samples, PA, last: null };   // VB: lastT null on an empty path; live, the list, PA, the last stepped frame
  const logged = {
    update(t0, t1) {
      const a = now();
      const cl = ptr.update(t0, t1);
      T.ms.push(now() - a);
      if (T.cap) { if (T.ms.length > 2 * T.cap) T.ms.splice(0, T.ms.length - T.cap); }   // VJ: the ring (VJ-EDIT-2): the step times too
      else if (13 * (T.logN + 1) > T.log.length) { const b = new Float64Array(T.log.length * 2); b.set(T.log); T.log = b; }   // VJ: was unconditional
      const o = 13 * (T.cap ? T.logN % T.cap : T.logN);   // VJ: under logcap the slot of the ring
      if (T.cap) T.log.fill(0, o, o + 13);   // VJ: a ring slot is reused (a step with no contact writes only its zeros)
      if (cl.length) { const c = cl[0]; T.log[o] = 1; T.log.set(c.a0, o + 1); T.log.set(c.b0, o + 4); T.log.set(c.a1, o + 7); T.log.set(c.b1, o + 10); }
      T.logN++;
      return cl;
    },
  };
  T.logged = logged;   // VB
  if (m.touch.logcap) { T.cap = Math.max(16, Number(m.touch.logcap) | 0); T.log = new Float64Array(13 * T.cap); }   // VJ: decision 10: the touch log a ring of logcap steps (the room under test=0)
  if (m.touch.live) { const NONE = []; T.src = null; PC.setSource({ capsAt(k) { return T.src ? T.src.capsAt(k) : NONE; } }); }   // VB: lazy until the feed names k0 (va_run.mjs's lazy source)
  else { T.src = PA.pointerSource(logged, m.touch.k0); PC.setSource(T.src); }   // VB: else PB's two lines
  T.count = PC.set.data.count;   // the set's strand point counts (buildSet's, as the core has them)
  if (m.touch.frule === "l7b") { const S2 = await import("/live/ub_touch/ub_still2.mjs"); UB_L2MOD = S2; }   // UB
  TOUCH = T;
  return PC.C;
}
let C = null, started = false;
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.cmd === "init") {
      if (m.reader && !RD) RD = makeReader(m.reader, "vb_worker");   // VI: the port in the first message
      C = m.touch ? await initTouch(m) : await createSimCore({ urls: URLS, read, deg: m.deg || 0, speed: m.speed || 1 });   // PB: touch
      started = false;
      if (TOUCH) {   // PB: the rest state and the point order
        X0 = Float32Array.from(C.solver.x); ANCH = null; ANCH_N = 0;
        const { G, P } = C; const cnt = TOUCH.count;
        PTS = []; for (let g = 0; g < G; g++) for (let j = 0; j < cnt[g]; j++) PTS.push(g * P + j);
        if (UB_L2MOD) { UB_PTS = Int32Array.from(PTS); UB_L2 = UB_L2MOD.createLimb2(PTS.length); }   // UB
      }
      const rdy = { type: "ready", tieCentre: C.tieCentre, params: C.params, scale: C.SCALE, touch: TOUCH ? { path: TOUCH.path, k0: TOUCH.k0, lastT: TOUCH.lastT, nSamples: TOUCH.nSamples, nPts: PTS ? PTS.length : null } : null };   // PB: touch
      if (UB_L2) { rdy.touch.frule = "l7b"; rdy.touch.l2Bytes = UB_L2.bytes; rdy.touch.l2 = { ...UB_L2MOD.L2, version: UB_L2MOD.L2_VERSION, where: "worker" }; }   // UB
      self.postMessage(rdy);
    } else if (m.cmd === "frame" && m.hairs) {   // VW (tail=hairs): the pointer's finger at this frame's two steps and how near it is to the hair at rest; the solver is not stepped
      const t0 = performance.now(), caps = [null, null]; let near = Infinity;
      if (typeof m.fingerBase === "number") {
        for (let i = 0; i < 2; i++) { const c = (TOUCH.src ? TOUCH.src.capsAt(m.fingerBase + i) : [])[0]; if (c) caps[i] = [...c.a0, ...c.b0, ...c.a1, ...c.b1]; }
        T_used(m.fingerBase); if (caps[0] || caps[1]) near = C.near(m.fingerBase);
      }
      self.postMessage({ type: "frame", caps, near, workerMs: performance.now() - t0 });
    } else if (m.cmd === "frame") {
      const t0 = performance.now();
      const fr = started ? C.nextFrame(m.fingerBase) : C.frame0();
      if (TOUCH && fr.frame > 0) { const kA = m.fingerBase === undefined ? fr.steps - 2 : m.fingerBase; if (m.fingerBase !== null) T_used(kA); }   // PB: the solver's steps (null: the finger away, no step asked)
      started = true;
      const rows = fr.rows.slice(), lockT = fr.lockT.slice();
      const msg = { type: "frame", frame: fr.frame, rows, lockT, solverMs: fr.solverMs || 0, rowsMs: fr.rowsMs || 0, workerMs: performance.now() - t0, maxMove: fr.maxMove ?? 0, steps: fr.steps ?? 0, touchCut: fr.touchCut ?? 0, touchPushed: fr.touchPushed ?? 0 };   // FB: touch counters
      const tr = [rows.buffer, lockT.buffer];
      if (m.wantX) { msg.x = Float32Array.from(fr.x); tr.push(msg.x.buffer); }
      if (TOUCH) {   // PB: the STILL window and the positions
        const X = C.solver.x, SC = C.SCALE;
        if (m.stillReset || !ANCH) { ANCH = Float32Array.from(X); ANCH_N = 0; msg.stillDmm = 0; }
        else {
          let d2 = 0;
          for (const q0 of PTS) { const q = q0 * 3; const dx = X[q] - ANCH[q], dy = X[q + 1] - ANCH[q + 1], dz = X[q + 2] - ANCH[q + 2]; const d = dx * dx + dy * dy + dz * dz; if (d > d2) d2 = d; }
          const dmm = Math.sqrt(d2) * SC * 1e3;
          if (dmm > 0.5) { ANCH = Float32Array.from(X); ANCH_N = 0; } else ANCH_N++;
          msg.stillDmm = dmm;
        }
        msg.stillN = ANCH_N;
        if (m.wantPos) { const pos = new Float32Array(PTS.length * 3); for (let i = 0; i < PTS.length; i++) { const q = PTS[i] * 3; pos[3 * i] = X[q]; pos[3 * i + 1] = X[q + 1]; pos[3 * i + 2] = X[q + 2]; } msg.pos = pos; tr.push(pos.buffer); }
        if (UB_L2 && m.ub2 && fr.frame > 0 && typeof m.fingerBase === "number") {   // UB: the second limb (ruling 5), runSleep's frames only
          const a = now();
          if (m.stillReset) UB_L2.reset();
          const dn = m.ub2.away ? Infinity : C.near(m.fingerBase + 2);   // the page's nearOf(p + 1)
          const r = UB_L2.feed(dn >= m.ub2.wakeD, fr.maxMove * 1e3, X, UB_PTS, SC * 1e3);
          msg.l2 = { c: r.c, fire: r.fire, nearNextM: dn, ms: now() - a };
          if (r.k !== undefined) { msg.l2.k = r.k; msg.l2.drift = r.drift; }
        }
        msg.workerMs = performance.now() - t0;
      }
      if (TOUCH && TOUCH.live && fr.frame > 0) TOUCH.last = { base: m.fingerBase, maxMove: fr.maxMove, stillReset: !!m.stillReset };   // VB: the frame the next l2 message feeds
      if (TOUCH && TOUCH.live) { const x = C.solver.x; const h = await crypto.subtle.digest("SHA-256", new Uint8Array(x.buffer, x.byteOffset, x.byteLength)); msg.xsha = Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join(""); }   // VB: the solver state's sha256 a stepped frame (va_run.mjs's rows.json)
      self.postMessage(msg, tr);
    } else if (m.cmd === "samples") {   // VB: the feed's hair samples of one tick (and k0 the first time)
      if (m.k0 !== undefined) { if (TOUCH.src) throw new Error("VB: k0 twice"); TOUCH.k0 = m.k0; TOUCH.src = TOUCH.PA.pointerSource(TOUCH.logged, m.k0); }
      for (const s of m.s) TOUCH.samples.push({ t: s[0], x: s[1], y: s[2], down: s[3] });
      TOUCH.nSamples = TOUCH.samples.length;
      self.postMessage({ type: "samples", n: TOUCH.nSamples });
    } else if (m.cmd === "l2") {   // VB: the second limb for the last stepped frame (UB's lines, fed one message later)
      const L = TOUCH.last; let l2 = null;
      if (UB_L2 && L && typeof L.base === "number") {
        const a = now();
        if (L.stillReset) UB_L2.reset();
        const dn = m.away ? Infinity : C.near(L.base + 2);
        const r = UB_L2.feed(dn >= m.wakeD, L.maxMove * 1e3, C.solver.x, UB_PTS, C.SCALE * 1e3);
        l2 = { c: r.c, fire: r.fire, nearNextM: dn, ms: now() - a };
        if (r.k !== undefined) { l2.k = r.k; l2.drift = r.drift; }
      }
      TOUCH.last = null;
      self.postMessage({ type: "l2", l2 });
    } else if (m.cmd === "near") {
      self.postMessage({ type: "near", d: C.near(m.k) });
    } else if (m.cmd === "touch") {   // FB
      self.postMessage({ type: "touch", ...C.touchNear(m.k) });
    } else if (m.cmd === "xsha") {
      const x = C.solver.x;
      const h = await crypto.subtle.digest("SHA-256", new Uint8Array(x.buffer, x.byteOffset, x.byteLength));
      self.postMessage({ type: "xsha", sha256: Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join(""), type2: x.constructor.name });
    } else if (m.cmd === "atrest") {   // PB
      const x = C.solver.x; let n = 0; for (let i = 0; i < x.length; i++) if (!Object.is(x[i], X0[i])) n++;
      self.postMessage({ type: "atrest", differ: n });
    } else if (m.cmd === "caplog") {   // PB
      const log = TOUCH.cap ? TOUCH.log.slice(0, 13 * Math.min(TOUCH.logN, TOUCH.cap)) : TOUCH.log.slice(0, 13 * TOUCH.logN);   // VJ: under the ring, what it holds
      const ms = Float64Array.from(TOUCH.ms);
      const used = Int32Array.from(TOUCH.used);
      self.postMessage({ type: "caplog", k0: TOUCH.k0, n: TOUCH.logN, log, ms, used }, [log.buffer, ms.buffer, used.buffer]);
    } else if (m.cmd === "stats") {
      self.postMessage({ type: "stats", stats: C.stats(), timing: C.timing });
    }
  } catch (e) {
    self.postMessage({ type: "error", error: String(e && e.stack ? e.stack : e) });
  }
};
function T_used(kA) { TOUCH.used.push(kA, kA + 1); if (TOUCH.cap && TOUCH.used.length > 4 * TOUCH.cap) TOUCH.used.splice(0, TOUCH.used.length - 2 * TOUCH.cap); }   // VJ: the ring   // PB: the two steps of a stepped frame
