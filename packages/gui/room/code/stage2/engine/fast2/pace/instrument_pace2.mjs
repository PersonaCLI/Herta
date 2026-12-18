// Stage 2 round 2c, part T: GPU timestamps for every pass of INT's FAST frame (S2/engine/fast/frame/frame.mjs, imported
// read-only), without changing the frame, its modules or the backend.
//
// A COPY of round 2b's S2/engine/frame/timing/instrument.mjs (t-instrument-1, sha256 8277b010, frozen), changed only
// where the fast frame differs. The definitions are round 2b's:
//
// WebGPU (timestamp-query), unchanged in method:
//   GPUCommandEncoder.prototype.beginRenderPass / beginComputePass are wrapped. While a frame is open
//   (beginFrame .. endFrame) every pass whose descriptor has no timestampWrites of its own gets
//   { beginningOfPassWriteIndex: 2 i, endOfPassWriteIndex: 2 i + 1 } in this frame's query set, and its label is
//   recorded in recording order. In the fast frame every pass of the frame is recorded into ONE command encoder (part
//   BK's), so the wrapper sees them in the frame's order: the fibre pass (fibres-fast-*), fr_straight, port A (pa_*,
//   render and compute), port B (pb_*), the P1 skin pass (p1-skin), the present pass (int_present), and the marker pass
//   this module submits first (t_mark, an empty render pass on a 1 x 1 target, its own command buffer, BEFORE the
//   frame's pose upload, as in round 2b).
//   endFrame() appends ONE command buffer that resolves the queries into a buffer and copies them into a mappable one;
//   the map happens later (mapAsync), outside the frame and never waited on inside it. Ring of `ring` sets.
//   CHANGE 1: opts.only (a Set of labels or null): when given, only passes whose label is in it get timestamps (the
//   "light" run: t_mark and int_present only, to measure what the per-pass timestamps themselves cost). Default null =
//   every pass, as round 2b.
//   The instrument's two command buffers (t_mark before the frame, the resolve after it) are submitted OUTSIDE BK's
//   frame (before frameBegin / after frameEnd): BK counts them as direct submits (extSubmits) of no frame.
//
// WebGL2 (EXT_disjoint_timer_query_webgl2), unchanged in method (TIMESTAMP_EXT if it has bits, else "elapsed" mode:
//   even frames one TIME_ELAPSED query around the whole frame, odd frames one around each timed call; GPU_DISJOINT_EXT
//   read at every harvest; results read between frames).
//   CHANGE 2: what is wrapped, because the fast frame's calls differ from round 2b's:
//     be.runPass        (async, as round 2b: fr_straight, every pb_* pass, p1-skin)
//     fr.fp.encode      (sync; label "fibres-fast-<mode>"; round 2b wrapped fr.fp.draw)
//     fr.presenter.encode (sync; label "int_present"; round 2b wrapped presenter.present)
//     port A's kit hook kit.glTimer = { begin(label), end() } around each of its draws (label "pa_<place>"; round 2b's
//                       port A went through be.runPass)
//   CHANGE 3: a nesting guard: a timed call that starts while another is open is not timed on its own (TIME_ELAPSED
//   cannot nest); counted in stats().nested (expected 0).
//
// FIX ROUND (S2/r2c/timing/timing_plan_v2.json), this file is a copy of part T's instrument.mjs (t2c-instrument-1,
// sha256 55c01c90, kept unchanged for round 1's evidence), changed in ONE place:
//   CHANGE 4 (WebGL2 elapsed mode only): which frames carry the whole-frame query. v1 (and round 2b) alternated by the
//   parity of the frame counter, so with the 10 truth poses cycled per frame a run's whole-frame queries fell on one
//   half of the poses only (its skeptic: f0 / 18 / 24 / 28 / 44 in one run, f16 / 21 / 26 / 34 / 60 in another). Now
//   frame i carries the whole-frame query when (i + floor(i / 10)) is even: the parity flips every 10 frames, so each
//   pose gets the whole-frame query in every other cycle (half of its frames) and its per-pass queries in the others.
//   The definition of T_frame (the whole-frame TIME_ELAPSED query) and of every per-pass number is unchanged; WebGPU is
//   unchanged.
//
// ROUND 2D, PACE step 0: this file is a COPY of S2/engine/fast/timing/instrument_fx.mjs (t2c-instrument-2, sha256
// 76b000f7, frozen), changed in TWO places, WebGPU only; no pass, query, label, ring or definition changes:
//   CHANGE P1: beginFrame records the page clock (performance.now(), absolute) IMMEDIATELY BEFORE the t_mark command
//     buffer's queue.submit call; the harness reads it as timer.lastMarkSubmit and stores cs = it - T0 per frame. cs is a
//     valid lower bound for the page time at which t_mark can begin on the GPU (plan v3 found the submit RETURN time,
//     cm, is not one). It feeds markStartDelay / completionSeen (pace_plan.json).
//   CHANGE P2: timer.baseNs() returns the BigInt GPU timestamp the frames' t0 are relative to (the first timed frame's
//     t_mark begin), so the harness can place its own side timestamps (keep-alive, filler) on the same GPU axis.
//
// ROUND 2D, PACE step 2: this file is a COPY of PACE step 0's S2/engine/fast2/pace/instrument_pace.mjs
// (pace-instrument-1, sha256 3df1b661), changed in ONE place, WebGPU only; no pass, query, label, ring, definition or
// the beginFrame / endFrame path changes:
//   CHANGE P3: THE SPLIT FRAME (ruling 25c, FRM step 2's fr.prepare / fr.commit). A pre-recorded frame keeps the same
//     queries in the same order as a frame() frame (t_mark, every pass of the frame, int_present) in one ring set, and
//     t_mark is still SUBMITTED at the slot, first:
//       h = await timer.prepareBegin(i)  takes the frame's ring set (a ring wait, if any, is counted as before), records
//                                       t_mark's command buffer (pass 0 of the set; NOT submitted) and turns the
//                                       injection on, so the passes fr.prepare records next get their timestamps
//       timer.prepareEnd(h)              injection off (call it right after fr.prepare resolves, or after it throws)
//       timer.markFor(h)                 -> the function to pass as fr.commit's `mark`: at the slot, it records the page
//                                       clock (lastMarkSubmit, as CHANGE P1), submits t_mark's command buffer and turns
//                                       the injection on again for the commit's own pass (the present pass)
//       timer.commitEnd(h)               injection off, then the resolve command buffer and its map, as endFrame
//     Only one frame records at a time (prepare and commit are never interleaved: the harness runs each in one task).
export const INSTRUMENT_VERSION = "pace-instrument-2";
export const WEBGL2_ALTERNATION = "whole-frame query on frame i when (i + floor(i / 10)) % 2 == 0, per-pass queries otherwise";

export function createGpuTimer(be, fr, opts = {}) {
  return be.kind === "webgpu" ? webgpuTimer(be, opts) : webgl2Timer(be, fr, opts);
}

function webgpuTimer(be, { maxPasses = 192, ring = 8, only = null } = {}) {
  const device = be.raw.device;
  if (!be.caps.timestampQuery) throw new Error("timing: WebGPU timestamp-query is not enabled on this device");
  const sets = [];
  for (let k = 0; k < ring; k++) {
    sets.push({
      k,
      qs: device.createQuerySet({ type: "timestamp", count: 2 * maxPasses, label: `t-qs-${k}` }),
      res: device.createBuffer({ size: 16 * maxPasses, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC, label: `t-res-${k}` }),
      rb: device.createBuffer({ size: 16 * maxPasses, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: `t-rb-${k}` }),
      busy: null,
      n: 0,
      labels: [],
      frame: -1,
    });
  }
  const markTex = device.createTexture({ size: [1, 1], format: "r8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT, label: "t-mark" });
  const markView = markTex.createView();
  const st = { on: false, cur: null, overflow: 0, injected: 0, ownTs: 0, ringWaits: 0, notTimed: 0, only: only ? [...only] : null, splitPrepared: 0, splitCommitted: 0, splitUnmarked: 0 };
  let lastMarkSubmit = null; // CHANGE P1
  const origRP = GPUCommandEncoder.prototype.beginRenderPass;
  const origCP = GPUCommandEncoder.prototype.beginComputePass;
  function inject(desc) {
    const c = st.cur;
    if (!st.on || !c) return desc;
    if (desc && desc.timestampWrites) {
      st.ownTs++;
      return desc;
    }
    const label = (desc && desc.label) || "?";
    if (only && !only.has(label)) {
      st.notTimed++;
      return desc;
    }
    if (c.n >= maxPasses) {
      st.overflow++;
      return desc;
    }
    const i = c.n++;
    c.labels.push(label);
    st.injected++;
    return { ...(desc || {}), timestampWrites: { querySet: c.qs, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } };
  }
  GPUCommandEncoder.prototype.beginRenderPass = function (desc) {
    return origRP.call(this, inject(desc));
  };
  GPUCommandEncoder.prototype.beginComputePass = function (desc) {
    return origCP.call(this, inject(desc));
  };
  let next = 0;
  let base = null;
  const done = new Map(); // frame index -> { labels, d: [b0, e0, b1, e1, ...] ns rel. to first begin, t0: ns rel. to run base }
  const pendingMaps = new Set();
  async function beginFrame(i) {
    const s = sets[next % ring];
    next++;
    if (s.busy) {
      st.ringWaits++;
      await s.busy;
    }
    s.n = 0;
    s.labels = [];
    s.frame = i;
    st.cur = s;
    st.on = true;
    const enc = device.createCommandEncoder({ label: "t_mark" });
    const rp = enc.beginRenderPass({ label: "t_mark", colorAttachments: [{ view: markView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
    rp.end();
    const cb = enc.finish();
    lastMarkSubmit = performance.now(); // CHANGE P1: just before the submit call
    device.queue.submit([cb]);
  }
  function endFrame() {
    const s = st.cur;
    st.on = false;
    st.cur = null;
    resolveSet(s);
  }
  // CHANGE P3: the split frame (see the header)
  async function prepareBegin(i) {
    if (st.on) throw new Error("timer.prepareBegin: another frame is recording");
    const s = sets[next % ring];
    next++;
    if (s.busy) {
      st.ringWaits++;
      await s.busy;
    }
    s.n = 0;
    s.labels = [];
    s.frame = i;
    st.cur = s;
    st.on = true;
    const enc = device.createCommandEncoder({ label: "t_mark" });
    const rp = enc.beginRenderPass({ label: "t_mark", colorAttachments: [{ view: markView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
    rp.end();
    const h = { s, i, markCb: enc.finish(), marked: false, ended: false };
    st.splitPrepared++;
    return h;
  }
  function prepareEnd(h) {
    if (st.cur === h.s) {
      st.on = false;
      st.cur = null;
    }
  }
  function markFor(h) {
    return () => {
      if (h.marked) throw new Error("timer mark: already submitted");
      if (st.on) throw new Error("timer mark: another frame is recording");
      h.marked = true;
      const cb = h.markCb;
      h.markCb = null;
      lastMarkSubmit = performance.now(); // CHANGE P1: just before the submit call
      device.queue.submit([cb]);
      st.cur = h.s; // the commit's own pass (the present pass) joins this frame's set
      st.on = true;
    };
  }
  function commitEnd(h) {
    if (h.ended) return;
    h.ended = true;
    if (st.cur === h.s) {
      st.on = false;
      st.cur = null;
    }
    if (!h.marked) st.splitUnmarked++;
    st.splitCommitted++;
    resolveSet(h.s);
  }
  function resolveSet(s) {
    if (!s || !s.n) return;
    const n = s.n;
    const labels = s.labels;
    const i = s.frame;
    const enc = device.createCommandEncoder({ label: "t_resolve" });
    enc.resolveQuerySet(s.qs, 0, 2 * n, s.res, 0);
    enc.copyBufferToBuffer(s.res, 0, s.rb, 0, 16 * n);
    device.queue.submit([enc.finish()]);
    const p = s.rb
      .mapAsync(GPUMapMode.READ, 0, 16 * n)
      .then(() => {
        const t = new BigInt64Array(s.rb.getMappedRange(0, 16 * n).slice(0));
        s.rb.unmap();
        const b0 = t[0];
        if (base === null) base = b0;
        const d = new Array(2 * n);
        for (let j = 0; j < 2 * n; j++) d[j] = Number(t[j] - b0);
        done.set(i, { labels, d, t0: Number(b0 - base) });
      })
      .catch((e) => {
        done.set(i, { labels, error: String(e) });
      })
      .finally(() => {
        pendingMaps.delete(p);
        s.busy = null;
      });
    s.busy = p;
    pendingMaps.add(p);
  }
  async function flush(timeoutMs = 10000) {
    const all = Promise.all([...pendingMaps]);
    await Promise.race([all, new Promise((r) => setTimeout(r, timeoutMs))]);
    return pendingMaps.size;
  }
  function take(i) {
    const r = done.get(i);
    if (r) done.delete(i);
    return r || null;
  }
  function restore() {
    GPUCommandEncoder.prototype.beginRenderPass = origRP;
    GPUCommandEncoder.prototype.beginComputePass = origCP;
  }
  return {
    kind: "webgpu",
    mode: only ? `timestamp-query, injected timestampWrites on the passes labelled ${[...only].join(", ")} only (light)` : "timestamp-query, injected timestampWrites on every render / compute pass",
    beginFrame,
    endFrame,
    prepareBegin, // CHANGE P3
    prepareEnd,
    markFor,
    commitEnd,
    harvest() {},
    flush,
    take,
    restore,
    get lastMarkSubmit() {
      return lastMarkSubmit; // CHANGE P1
    },
    baseNs: () => base, // CHANGE P2 (BigInt or null)
    stats: () => ({ ...st, ring, maxPasses, pendingMaps: pendingMaps.size, waitingResults: done.size }),
  };
}

function webgl2Timer(be, fr, { maxPending = 4096 } = {}) {
  const gl = be.raw.gl;
  const ext = be.raw.ext.timer;
  if (!ext) throw new Error("timing: EXT_disjoint_timer_query_webgl2 is not offered");
  let tsBits = 0;
  try {
    tsBits = gl.getQuery(ext.TIMESTAMP_EXT, ext.QUERY_COUNTER_BITS_EXT) || 0;
  } catch {
    tsBits = 0;
  }
  const elBits = gl.getQuery(ext.TIME_ELAPSED_EXT, ext.QUERY_COUNTER_BITS_EXT) || 0;
  const mode = tsBits > 0 ? "timestamp" : "elapsed";
  const st = { mode, tsBits, elBits, disjointHarvests: 0, disjointFrames: 0, unavailableAtFlush: 0, wrapped: 0, nested: 0 };
  let cur = null; // { i, kind: 'frame' | 'pass' | 'ts', qs: [{label, q, q2}] , fq }
  let open = null; // the timed call in progress (nesting guard)
  const pending = []; // frames waiting for results
  const done = new Map();
  let frameCount = 0;
  function pre(label) {
    if (!cur) return null;
    if (cur.kind !== "pass" && cur.kind !== "ts") return null;
    if (open) {
      st.nested++;
      return null;
    }
    if (cur.kind === "pass") {
      const q = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      open = { label, q };
      return open;
    }
    const q = gl.createQuery();
    ext.queryCounterEXT(q, ext.TIMESTAMP_EXT);
    open = { label, q };
    return open;
  }
  function post(h) {
    if (!h || !cur) return;
    if (h !== open) return;
    open = null;
    if (cur.kind === "pass") {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      cur.qs.push({ label: h.label, q: h.q });
    } else if (cur.kind === "ts") {
      const q2 = gl.createQuery();
      ext.queryCounterEXT(q2, ext.TIMESTAMP_EXT);
      cur.qs.push({ label: h.label, q: h.q, q2 });
    }
  }
  // async wrapper (be.runPass returns a promise; BK issues the GL calls before returning it)
  const wrapAsync = (obj, key, labelOf) => {
    const orig = obj[key];
    obj[key] = async function (...a) {
      const h = pre(labelOf(a));
      const r = await orig.apply(this, a);
      post(h);
      return r;
    };
    st.wrapped++;
    return orig;
  };
  // sync wrapper (fp.encode, presenter.encode issue their GL calls and return)
  const wrapSync = (obj, key, labelOf) => {
    const orig = obj[key];
    obj[key] = function (...a) {
      const h = pre(labelOf(a));
      const r = orig.apply(this, a);
      post(h);
      return r;
    };
    st.wrapped++;
    return orig;
  };
  const origRun = wrapAsync(be, "runPass", (a) => (a[0] && a[0].name) || "?");
  const fpLabel = `fibres-fast-${fr.fp.mode || "?"}`;
  const origEncode = wrapSync(fr.fp, "encode", () => fpLabel);
  const origPresent = fr.presenter ? wrapSync(fr.presenter, "encode", () => "int_present") : null;
  // port A's kit: one hook per built port A (the timed runs build one)
  const kits = [];
  for (const pa of Object.values(fr.paByEdge || {})) {
    if (!pa || !pa.kit) continue;
    let h = null;
    const prefix = pa.edgeOn === false ? "paoff_" : "pa_";
    pa.kit.glTimer = {
      begin: (label) => {
        h = pre(`${prefix}${label}`);
      },
      end: () => {
        post(h);
        h = null;
      },
    };
    kits.push(pa.kit);
    st.wrapped++;
  }
  function beginFrame(i) {
    // CHANGE 4: alternate by (i + floor(i / 10)) so every pose of the 10-pose cycle gets whole-frame queries
    const kind = mode === "timestamp" ? "ts" : (i + Math.floor(i / 10)) % 2 === 0 ? "frame" : "pass";
    frameCount++;
    cur = { i, kind, qs: [], fq: null, fq2: null };
    open = null;
    if (kind === "frame") {
      cur.fq = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, cur.fq);
    } else if (kind === "ts") {
      cur.fq = gl.createQuery();
      ext.queryCounterEXT(cur.fq, ext.TIMESTAMP_EXT);
    }
  }
  function endFrame() {
    const c = cur;
    cur = null;
    open = null;
    if (!c) return;
    if (c.kind === "frame") gl.endQuery(ext.TIME_ELAPSED_EXT);
    else if (c.kind === "ts") {
      c.fq2 = gl.createQuery();
      ext.queryCounterEXT(c.fq2, ext.TIMESTAMP_EXT);
    }
    if (pending.length < maxPending) pending.push(c);
  }
  const last = (c) => c.fq2 || c.fq || (c.qs.length ? c.qs[c.qs.length - 1].q2 || c.qs[c.qs.length - 1].q : null);
  const val = (q) => {
    const v = gl.getQueryParameter(q, gl.QUERY_RESULT);
    gl.deleteQuery(q);
    return Number(v);
  };
  function harvest() {
    if (!pending.length) return 0;
    const disjoint = !!gl.getParameter(ext.GPU_DISJOINT_EXT);
    if (disjoint) st.disjointHarvests++;
    let n = 0;
    while (pending.length) {
      const c = pending[0];
      const lq = last(c);
      if (lq && !gl.getQueryParameter(lq, gl.QUERY_RESULT_AVAILABLE)) break;
      pending.shift();
      const r = { kind: c.kind, disjoint };
      if (c.kind === "frame") r.frameNs = val(c.fq);
      else if (c.kind === "pass") {
        r.labels = c.qs.map((x) => x.label);
        r.ns = c.qs.map((x) => val(x.q));
      } else {
        const t0 = gl.getQueryParameter(c.fq, gl.QUERY_RESULT);
        r.labels = c.qs.map((x) => x.label);
        r.d = [];
        for (const x of c.qs) {
          r.d.push(Number(gl.getQueryParameter(x.q, gl.QUERY_RESULT) - t0), Number(gl.getQueryParameter(x.q2, gl.QUERY_RESULT) - t0));
          gl.deleteQuery(x.q);
          gl.deleteQuery(x.q2);
        }
        r.frameNs = Number(gl.getQueryParameter(c.fq2, gl.QUERY_RESULT) - t0);
        gl.deleteQuery(c.fq);
        gl.deleteQuery(c.fq2);
      }
      if (disjoint) st.disjointFrames++;
      done.set(c.i, r);
      n++;
    }
    return n;
  }
  async function flush(timeoutMs = 10000) {
    const end = performance.now() + timeoutMs;
    gl.flush();
    while (pending.length && performance.now() < end) {
      await new Promise((r) => setTimeout(r, 5));
      harvest();
    }
    st.unavailableAtFlush = pending.length;
    return pending.length;
  }
  function take(i) {
    const r = done.get(i);
    if (r) done.delete(i);
    return r || null;
  }
  function restore() {
    be.runPass = origRun;
    fr.fp.encode = origEncode;
    if (origPresent) fr.presenter.encode = origPresent;
    for (const k of kits) k.glTimer = null;
  }
  return {
    kind: "webgl2",
    mode: mode === "timestamp" ? "EXT_disjoint_timer_query_webgl2 TIMESTAMP_EXT around every pass" : `EXT_disjoint_timer_query_webgl2 TIME_ELAPSED: ${WEBGL2_ALTERNATION}`,
    beginFrame,
    endFrame,
    harvest,
    flush,
    take,
    restore,
    stats: () => ({ ...st, pending: pending.length, waitingResults: done.size }),
  };
}
