// VX (2026-12-23): the pushing finger, in a worker of its own. The rule of ua_finger/ua_pointer.mjs (l7b) turns the pointer's samples into a
// finger's capsule for every step of 1/120 s, stopped by the solid things it meets; this worker keeps that rule fed and says how near the
// finger is to the hair at rest. It stands where vb_live/vb_worker.mjs stood, which carried the whole solver of 0.2.0's ponytail.
//   {cmd: "init", reader, logcap?}  -> {type: "ready", touch}              reader: a port of its own to the data worker, in the first message
//   {cmd: "samples", k0?, s}        -> {type: "samples", n}                s: [t, x, y, down] each; k0, once: the step the pointer's time begins at
//   {cmd: "frame", fingerBase}      -> {type: "frame", caps, near, workerMs}   the finger at the tick's two steps (a and b at a step's start and end)
//   {cmd: "near", k}                -> {type: "near", d}                   metres from the finger at steps k, k + 1 to the hair at rest
//   {cmd: "caplog"}                 -> the finger at every step since k0; with logcap at the last logcap steps
// The solver's frame and units: the room at A1 / 1.116 (pa_finger/pa_cam.mjs). hand.bin (tools/hand.mjs): the solid things as capsules, in the
// order the rule has always had them (the invisible bowl round the chair's rim left out: the finger meets real things only), and the hair at rest.
import { makeReader } from "/live/vi_reader/reader.mjs";
import { createPointer } from "/live/ua_finger/ua_pointer.mjs";
import { cameraA1Solver } from "/live/pa_finger/pa_cam.mjs";
import { pointerData, pointerSource } from "/live/pa_finger/pa_core.mjs";

const RADIUS = 0.00825;   // the finger's
let ptr = null, src = null, k0 = null, scale = 1, X = null;
const samples = [];   // the list the rule reads, filled as the feed goes
let cap = 0, log = null, n = 0, ms = [], used = [];

const logged = { update(t0, t1) {
  const a = performance.now(), cl = ptr.update(t0, t1);
  ms.push(performance.now() - a);
  if (cap) { if (ms.length > 2 * cap) ms.splice(0, ms.length - cap); } else if (13 * (n + 1) > log.length) { const b = new Float64Array(log.length * 2); b.set(log); log = b; }
  const o = 13 * (cap ? n % cap : n), c = cl[0];
  log.fill(0, o, o + 13);
  if (c) { log[o] = 1; log.set(c.a0, o + 1); log.set(c.b0, o + 4); log.set(c.a1, o + 7); log.set(c.b1, o + 10); }
  n++;
  return cl;
} };
const at = (k) => (src ? src.capsAt(k)[0] : undefined);

async function init(m) {
  const R = makeReader(m.reader, "hand"), json = async (u) => JSON.parse(new TextDecoder().decode(await R.read(u)));
  const [camJson, tf, span, bin] = await Promise.all([json("/h3/CAMERA_A1.json"), json("/h3/tail_frame.json"), json("/live/pa_finger/span/depth_span.json"), R.read("/live/vx_one/hand.bin")]);
  const own = bin.slice().buffer, [nCaps, nPts, s] = new Float64Array(own, 0, 3), C = new Float64Array(own, 24, 7 * nCaps), capsules = [];
  for (let i = 0; i < C.length; i += 7) capsules.push({ name: "", a: [C[i], C[i + 1], C[i + 2]], b: [C[i + 3], C[i + 4], C[i + 5]], r: C[i + 6] });
  scale = s; X = new Float32Array(own, 24 + 56 * nCaps, 3 * nPts);
  if (m.logcap) cap = Math.max(16, Number(m.logcap) | 0);
  log = new Float64Array(13 * (cap || 4096));
  ptr = createPointer(pointerData({ camera: cameraA1Solver(camJson, tf), span, capsules }), { radius: RADIUS, rule: "l7b" });
  ptr.setPath(samples);
  return { type: "ready", touch: { rule: "l7b", capsules: nCaps, points: nPts } };
}
// the least distance from the finger, at the start and the end of the two steps, to a point of the hair at rest
function near(k) {
  let best = Infinity;
  for (let s = 0; s < 2; s++) {
    const c = at(k + s); if (!c) continue;
    for (const [a, b] of [[c.a0, c.b0], [c.a1, c.b1]]) {
      const e0 = b[0] - a[0], e1 = b[1] - a[1], e2 = b[2] - a[2], L = e0 * e0 + e1 * e1 + e2 * e2;
      for (let q = 0; q < X.length; q += 3) {
        const p0 = X[q] - a[0], p1 = X[q + 1] - a[1], p2 = X[q + 2] - a[2], t = L > 0 ? Math.max(0, Math.min(1, (p0 * e0 + p1 * e1 + p2 * e2) / L)) : 0;
        const d0 = p0 - t * e0, d1 = p1 - t * e1, d2 = p2 - t * e2, d = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2) - c.r;
        if (d < best) best = d;
      }
    }
  }
  return best * scale;
}
const answer = {
  init,
  samples(m) {
    if (m.k0 !== undefined) { if (src) throw new Error("hand: k0 twice"); k0 = m.k0; src = pointerSource(logged, k0); }
    for (const s of m.s) samples.push({ t: s[0], x: s[1], y: s[2], down: s[3] });
    return { type: "samples", n: samples.length };
  },
  frame({ fingerBase: k }) {
    const t0 = performance.now(), caps = [null, null]; let d = Infinity;
    if (typeof k === "number") {
      for (let i = 0; i < 2; i++) { const c = at(k + i); if (c) caps[i] = [...c.a0, ...c.b0, ...c.a1, ...c.b1]; }
      used.push(k, k + 1); if (cap && used.length > 4 * cap) used.splice(0, used.length - 2 * cap);
      if (caps[0] || caps[1]) d = near(k);
    }
    return { type: "frame", caps, near: d, workerMs: performance.now() - t0 };
  },
  near: ({ k }) => ({ type: "near", d: near(k) }),
  caplog: () => ({ type: "caplog", k0, n, log: log.slice(0, 13 * (cap ? Math.min(n, cap) : n)), ms: Float64Array.from(ms), used: Int32Array.from(used) }),
};
self.onmessage = async ({ data: m }) => {
  try { self.postMessage(await answer[m.cmd](m)); } catch (e) { self.postMessage({ type: "error", error: String((e && e.stack) || e) }); }
};
