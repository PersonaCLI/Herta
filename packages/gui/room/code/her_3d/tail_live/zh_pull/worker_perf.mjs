// zh_worker.mjs (ZH step 6, own code): the pull's module Worker, one for the page. It holds the static data, the tethers, the solver
// (zh_knit.mjs), the stepper (zh_pull.mjs) and the arrays (zh_arrays.mjs), and answers the drawing module's two maps with ZG's
// zg_chamfer.mjs as it is. Plain JavaScript, no dependency; the page starts it as
//   new Worker("/live/zh_pull/zh_worker.mjs", { type: "module" })      (the leg's page: the same, or its own path to this file)
//
// MESSAGES IN (page -> worker), each a plain object { type, ... }:
//   { type: "static", index, staticBin, tethers, XrefRest }        once, before anything else
//        index: zf_pose/pose/index.json parsed (its static.scalars, static.arrays and grip_points are read); staticBin: the bytes of
//        zf_pose/pose/static.bin (ArrayBuffer, transferred); tethers: zd_knit/tethers.json parsed ({ i, p, r }); XrefRest: the rest
//        pose's X0 (Float64Array, 1535 x 3; the grip patch's reference, ZD's Xref)
//        -> { type: "static_ok", ms }
//   { type: "pose", name, poseBin }                                 when a pull may begin at that pose (only while asleep)
//        name: the pose's tag in index.poses; poseBin: the bytes of zf_pose/pose/<file> (ArrayBuffer, transferred). The worker keeps
//        the pose's solver input, its seen grip points and the arrays' per-pose state (the rest picture, the collider's boxes).
//        -> { type: "pose_ok", name, ms, seen, rest: { X, N, ks, kp } }   (rest: the zero frame's arrays, transferred: the drawing
//           module's setPose takes rest.X and rest.N; ks and kp are all zero)
//        while awake -> { type: "pose_refused", name } (the pose is fixed from down until asleep)
//   { type: "down", sample, live, gripNodes }                       the pointer went down
//        sample: { x, y, down: true } in frame px; live: true = the worker steps by itself (below), false = stepped by "step";
//        gripNodes: optional, the list offered to the pick (default: the points ZF marks seen at the pose)
//        -> { type: "down", picked: null }                         nothing within reach (or awake: ignored, nothing changes)
//        -> { type: "down", picked: { node, x, y, z }, state }     state as below, frame 0 (all words +0)
//   { type: "step", sample }                                        stepped mode: one frame with this sample (undefined = up)
//        -> { type: "state", state } | { type: "state", state: null } (asleep: nothing was done)
//   { type: "sample", sample }                                      live mode: the newest pointer sample (no answer)
//   { type: "safe_of" | "outside_of", id, src, W, H }               the drawing module's maps (src: Uint8Array, transferred)
//        -> { type: "map", id, out, ms }                            (out: zg_chamfer's result, transferred)
//   { type: "stats" }                                               -> { type: "stats", stats }  (counters, for tests)
//   { type: "release" }                                             drops the pose and the pull -> { type: "released" }
//
// A STATE: { frame, disp (Float32Array n x 3), row (ZD's run row), X, N (Float64Array nV x 3), ks, kp (Float32Array nV), asleep,
//   msStep (solver), msArrays, seq }; its buffers are transferred to the page (the worker keeps no reference).
// LIVE: after a live down the worker steps by itself while the fabric is awake: each step with the newest sample it has been sent
// (none since the down: the down's own sample), at most one step every 1/60 s (a step is started no sooner than 1000/60 ms after
// the previous one started; a step that takes longer is followed by the next at once), and posts every state. When the fabric falls
// asleep it posts that state (asleep: true) and stops: from then on it steps nothing and posts nothing until the next message.
import "../vk_ready/vk_gpu.mjs";   // VK: the VK1 recorder in this worker's realm (first import)
import { Knit } from "./zh_perf.mjs";
import { gripPixels } from "../zd_knit/zd_pointer.mjs";
import { createPull } from "./zh_pull.mjs";
import { makeArrays } from "./arrays_perf.mjs";
import { arraysFrom, bindingInputs } from "../zf_pose/zf_posedata.mjs";
import { safeOf, outsideOf } from "../zg_draw/zg_chamfer.mjs";

const PREP_NAMES = ["X0", "N0", "pinned", "row", "col", "mass", "course", "wale", "shear", "bendc", "bendw", "cells", "CX", "CN", "CT", "CTrc"];
const now = () => performance.now();
const W = { st: null, scalars: null, index: null, teth: null, Xref: null, pose: null, pull: null, live: false, newest: null, timer: null,
  lastStart: 0, seq: 0, counts: { posted: 0, steps: 0, liveSteps: 0, downs: 0, maps: 0, poses: 0, messagesIn: 0 } };

function post(msg, transfer = []) { W.counts.posted++; self.postMessage(msg, transfer); }

function stateOf(r) {
  const t0 = now();
  const a = W.pose.arrays.frame(r.disp);
  const msArrays = now() - t0;
  return { frame: r.frame, disp: r.disp, row: r.row, X: a.X, N: a.N, ks: a.ks, kp: a.kp, asleep: !!r.asleep, capped: !!r.capped,
    msStep: r.ms, msArrays, seq: ++W.seq };
}
const tx = (s) => (s ? [s.disp.buffer, s.X.buffer, s.N.buffer, s.ks.buffer, s.kp.buffer] : []);

function stepOnce(sample) {
  const r = W.pull.step(sample);
  if (!r) return null;
  W.counts.steps++;
  return stateOf(r);
}

function liveTick() {
  W.timer = null;
  if (!W.live || !W.pull || !W.pull.awake) { W.live = false; return; }
  W.lastStart = now();
  const s = stepOnce(W.newest);
  W.counts.liveSteps++;
  if (s) post({ type: "state", state: s }, tx(s));
  if (!s || s.asleep || s.capped || !W.pull.awake) { W.live = false; return; }
  const wait = 1000 / 60 - (now() - W.lastStart);
  // a step that took the whole 1/60 s is followed at once: through a MessageChannel, not setTimeout(0), which a browser holds back at
  // least 4 ms once timers nest (measured in dev_1: 37 steps a second where the steps took 23 ms)
  if (wait > 0) W.timer = setTimeout(liveTick, wait);
  else { W.timer = "now"; W.kick.port2.postMessage(0); }
}
W.kick = new MessageChannel();
W.kick.port1.onmessage = () => { if (W.timer === "now") liveTick(); };

self.onmessage = (e) => {
  const m = e.data;
  W.counts.messagesIn++;
  switch (m.type) {
    case "static": {
      const t0 = now();
      W.index = m.index;
      W.scalars = m.index.static.scalars;
      W.st = arraysFrom(m.staticBin, m.index.static.arrays);
      W.teth = { i: m.tethers.i, p: m.tethers.p, r: m.tethers.r };
      W.Xref = m.XrefRest;
      post({ type: "static_ok", ms: now() - t0 });
      break;
    }
    case "pose": {
      if (W.pull && W.pull.awake) { post({ type: "pose_refused", name: m.name }); break; }
      const t0 = now();
      const P = W.index.poses[m.name];
      const ps = arraysFrom(m.poseBin, P.arrays);
      const A = {};
      for (const k of PREP_NAMES) A[k] = ps[k];
      const prep = { meta: { ...P.prep_meta }, A };
      const { S, P: BP } = bindingInputs(W.st, W.scalars, ps);
      const arrays = makeArrays(S, BP);
      const all = W.index.grip_points.grip_points;
      const seen = all.filter((_, k) => ps.seen[k] === 1);
      W.pose = { name: m.name, prep, arrays, seen, S, BP, first: null };
      W.pull = createPull({ makeKnit: () => {
        const first = W.pose.first;
        W.pose.first = null;
        return first || new Knit(prep, { tethers: W.teth });
      }, Xref: W.Xref, clock: now });
      W.live = false;
      W.counts.poses++;
      const r0 = arrays.frame(null);
      const rest = { X: r0.X, N: r0.N, ks: r0.ks, kp: r0.kp };
      post({ type: "pose_ok", name: m.name, ms: now() - t0, seen: seen.length, arraysInfo: arrays.info, rest }, [rest.X.buffer, rest.N.buffer, rest.ks.buffer, rest.kp.buffer]);
      break;
    }
    case "warm": {
      // Before the input clock starts, exercise the cold JIT paths on throwaway
      // state. Never send the trials, alter the live pose or advance live counters.
      const t0 = now();
      if (!W.pose || W.pull.awake || W.pose.name !== "rest") throw Error("warm requires idle rest");
      const {prep,S,BP,seen} = W.pose;
      const fresh = () => new Knit(prep,{tethers:W.teth});
      const privatePull = createPull({makeKnit:fresh,Xref:W.Xref,clock:now});
      const point = gripPixels(prep.meta.camera,prep.A.X0,seen)[seen.length >> 1];
      let steps = 0;
      if (point && privatePull.down({x:point.x,y:point.y,down:true},seen)) {
        const privateArrays = makeArrays(S,BP);
        for (let k=1;k<=6;k++) {
          const sample = {x:point.x+2*k,y:point.y-k,down:true};
          const step = privatePull.step(sample);
          if (!step) break;
          privateArrays.frame(step.disp);
          steps++;
        }
      }
      W.pose.first = fresh();
      post({type:"warm_ok",steps,ms:now()-t0,wasm:!!W.pose.first.fixed.kernel});
      break;
    }
    case "down": {
      W.counts.downs++;
      if (!W.pull) { post({ type: "down", picked: null, reason: "no pose" }); break; }
      if (W.pull.awake) { post({ type: "down", picked: null, reason: "awake" }); break; }
      const t0 = now();
      const d = W.pull.down(m.sample, m.gripNodes || W.pose.seen);
      if (!d) { post({ type: "down", picked: null, reason: "out of reach" }); break; }
      const s = stateOf({ frame: 0, disp: d.disp, row: d.row, ms: null });
      const msDown = now() - t0;
      post({ type: "down", picked: d.picked, state: s, msDown }, tx(s));
      W.newest = m.sample;
      if (m.live) {
        W.live = true;
        W.lastStart = now();
        W.timer = setTimeout(liveTick, 1000 / 60);
      }
      break;
    }
    case "step": {
      if (!W.pull) { post({ type: "state", state: null }); break; }
      const s = stepOnce(m.sample);
      post({ type: "state", state: s }, tx(s));
      break;
    }
    case "sample": W.newest = m.sample; break;
    case "safe_of":
    case "outside_of": {
      const t0 = now();
      const out = m.type === "safe_of" ? safeOf(m.src, m.W, m.H) : outsideOf(m.src, m.W, m.H);
      W.counts.maps++;
      post({ type: "map", id: m.id, out, ms: now() - t0 }, [out.buffer]);
      break;
    }
    case "stats": post({ type: "stats", stats: { ...W.counts, pull: W.pull ? W.pull.stats : null, awake: W.pull ? W.pull.awake : false, live: W.live, arrays: W.pose ? W.pose.arrays.stats : null } }); break;
    case "release": {
      if (W.timer) clearTimeout(W.timer);
      W.timer = null; W.live = false; W.pull = null; W.pose = null;
      post({ type: "released" });
      break;
    }
    default: post({ type: "error", error: `unknown message ${m.type}` });
  }
};
