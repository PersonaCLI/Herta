// VI (unit VI, 2026-12-14): a changed copy (the bundle's, sha256 in vi_read/code/manifest.json "vi.changed"): the two data reads that
// were fetches on the scheme (the rest page's ticks and events, the staged page's ticks) go through the reader (window.runner.read);
// a live session opens the touchable form first (window.runner.form("live"): the data worker checks its files). warm.json is code and
// stays a fetch. Marked VI.
// VD (unit VD, 2026-12-13): THE STAGED PAGE, what the window's program loads with --page=stage (vc_window/app/main.cjs's page table:
// dir vd_stage, file vd_page.mjs, the hair page's parameters). Own code, every line VD.
//   --param stage=all   (default) the control: the live module (vd_hair.mjs) alone on the host's own device, run with the host's ctx
//                       unchanged (no ctx.vd: the module behaves exactly as the hair page); its result is the page's result, with res.vd
//                       (the marks, the pack) and res.vdPage added. Stage 2: the live module is imported when this stage runs (a
//                       dynamic import), so that stage=rest loads none of its code.
//   --param stage=rest  (stage 2) the rest tier alone (vd_rest.mjs) on the host's own device: no live module, no hair code.
//                       ticks=<file>: fixed ticks, frames 0..last, every frame read back and hashed into rest_rows.json
//                       (p, ms, imgSha256, w, ...); png=<list> (and restpng=<list>) frames kept as img/f_NNNN.png.
//                       ticks=clock: frame 0, then a heartbeat per animation frame until restms=<ms> (default 30000) of page time.
//                       events=dom (none) or a file of key events of the day; restcut=1 stops before the first frame whose tick
//                       would take an event that is not a key of the day (a session's frames before its first touch).
//                       The page then returns its result (result.json is written): res.vd.rest = { marks, bytes, filesRead, beats, ... }.
//   --param stage=rest bg=live | trig=1   (stage 3) STAGING: the rest tier first on the host's device, the live module (vd_hair.mjs) on a
//                       SECOND device (ctx.createBackend()) built behind it (bg=live: after the rest tier's first picture + bgdelayms;
//                       trig=1: at the first pointer event), the hand-over at the live module's first picture, the let-go at its end
//                       (its device destroyed), the rest tier again; again=1 a second session after gapms. README.md lists every switch.
//   --param gpucount=1  measurement only (M1): the GPU buffers and textures the page creates counted by label (vd_gpucount.mjs); for
//                       stage=all without keeping any reference. Never in a gate run.
//   --param reads=1     measurement only (M1, stage=all): window.runner.read / readRange counted (if the bridge's object can be wrapped).
import { countGpu } from "./vd_gpucount.mjs";   // VD

export const VD_PAGE_VERSION = "vd-page-3";   // VD: 2 = stage 2 (stage=rest; the live module imported dynamically); 3 = stage 3 (stage=rest with bg=live or trig=1: staging)
const STAGES = ["all", "rest"];   // VD: the stages this page knows

const heapNow = () => (performance.memory ? { heap: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : { heap: null, total: null });   // VD
function wrapReads() {   // VD: measurement only: count the bridge's reads (null if the object cannot be wrapped)
  const r = window.runner, list = [];   // VD
  try {   // VD
    const o1 = r.read, o2 = r.readRange;   // VD
    const w1 = async (p) => { const b = await o1(p); list.push([String(p), b.byteLength, "read"]); return b; };   // VD
    const w2 = async (p, o, n) => { const b = await o2(p, o, n); list.push([String(p), b.byteLength, "range"]); return b; };   // VD
    r.read = w1; r.readRange = w2;   // VD
    if (r.read !== w1 || r.readRange !== w2) return { ok: false, why: "assignment ignored (frozen: " + Object.isFrozen(r) + ")", list };   // VD
    return { ok: true, list, undo: () => { r.read = o1; r.readRange = o2; } };   // VD
  } catch (e) { return { ok: false, why: String(e && e.message), frozen: Object.isFrozen(r), list }; }   // VD
}   // VD

let WAKE = null;   // VD2: what wake=fast turned on in this page (null without the switch); written into res.vdPage.wake
export default async function (ctx0) {   // VD2: was (ctx): --param wake=fast below gives the modules a copy of ctx with its parameters added
  let ctx = ctx0, prm = ctx0.params || {};   // VD2: was 'const prm = ctx.params || {}'
  if (prm.wake !== undefined) {   // VD2: --param wake=fast = the wake-up changes all on: the rule's and the cloth's copies that ask for their pipelines together, the early worker and, staged, the warm-up
    if (prm.wake !== "fast") throw new Error("VD2: wake=fast (nothing else)");   // VD2
    const staged = prm.stage === "rest" && (prm.bg !== undefined || prm.trig !== undefined);   // VD2
    const amd = String((ctx0.be && ctx0.be.info && ctx0.be.info.vendor) || "").toLowerCase().includes("amd");   // VD2: the 780M, as the warm-up below names it   // VF: by the DEVICE whatever profile= says (the rule below is about this device's memory)
    const lean = prm.lean === undefined && prm.mode === "live";   // VD4: wake=fast also turns on lean=1 (the live module lets its set-up data go; mode live only); lean=0 given by hand leaves it off
    const early = lean || prm.lean === "1" || !(staged && amd);   // VD2: staged on the 780M the early worker was left off (ruling 63: with it one run's hand-over crossed the 6.5 GiB memory line)   // VD4: with lean=1 it is on there too (peak 5.4 to 5.7 GiB in six runs); earlyworker=1 given by hand still turns it on
    prm = { ...prm, rulemod: "vd_stage/vd_rule_async.mjs", clothmod: "vd_stage/vd_cloth_async.mjs", ...(early ? { earlyworker: "1" } : {}), ...(lean ? { lean: "1" } : {}), ...(staged && prm.prewarm === undefined ? { prewarm: "1" } : {}) };   // VD2   // VD4: lean added
    WAKE = { staged, amd, rulemod: prm.rulemod, clothmod: prm.clothmod, earlyworker: prm.earlyworker || null, prewarm: prm.prewarm || null, lean: prm.lean || null };   // VD2: what the switch turned on, into the result   // VD4: lean added
    ctx = { ...ctx0, params: prm };   // VD2
  }   // VD2
  const stage = prm.stage === undefined || prm.stage === "" ? "all" : String(prm.stage);   // VD
  if (!STAGES.includes(stage)) throw new Error(`VD: --param stage=${stage} is not known (known: ${STAGES.join(", ")})`);   // VD
  const t0 = performance.now();   // VD
  if (stage === "rest") return prm.bg !== undefined || prm.trig !== undefined ? stagePage(ctx, prm, t0) : restPage(ctx, prm, t0);   // VD: stage 3: bg= or trig= stages the live module behind the rest tier
  const meas = {};   // VD
  const gc = prm.gpucount === "1" ? countGpu(ctx.be.raw.device, { keep: false, timeline: true }) : null;   // VD
  const rd = prm.reads === "1" ? wrapReads() : null;   // VD
  if (prm.prewarm !== undefined && prm.prewarm !== "save") throw new Error("VD2: with stage=all, prewarm=save (nothing else)");   // VD2
  const wrec = prm.prewarm === "save" ? (await import("./vd_warm.mjs")).recordPipelines(ctx.be.raw.device) : null;   // VD2: measurement only: the pipelines the live module asks for, noted (warm.json)
  const tImp = performance.now();   // VD
  const { default: liveSession, VD_VERSION } = await import("./vd_hair.mjs");   // VD
  meas.importMs = +(performance.now() - tImp).toFixed(1);   // VD
  const res = await liveSession(ctx);   // VD: stage=all: the host's ctx as it is
  if (wrec) {   // VD2
    wrec.stop();   // VD2
    const man = wrec.manifest({ adapter: ctx.be.info, live: VD_VERSION, params: prm, firstPictureT: res.vd && res.vd.firstPicture ? res.vd.firstPicture.t : null });   // VD2
    await ctx.writeJson("warm.json", man);   // VD2
    meas.warm = { wrapped: wrec.wrapped, counts: man.counts, notes: man.notes };   // VD2
  }   // VD2
  if (gc) {   // VD
    gc.stop();   // VD
    const fp = res.vd && res.vd.marks ? res.vd.marks.find((m) => m.name === "first picture") : null;   // VD
    meas.gpu = { createdTotal: gc.bytes.total, createdN: gc.bytes.n, buffers: gc.bytes.buffers, textures: gc.bytes.textures, unknownFormats: gc.bytes.unknownFormats, toFirstPicture: fp ? gc.at(fp.t) : null, byLabel: gc.bytes.byLabel };   // VD
  }   // VD
  if (rd) {   // VD
    if (rd.undo) rd.undo();   // VD
    const fp = res.vd && res.vd.marks ? res.vd.marks.find((m) => m.name === "first picture") : null;   // VD
    meas.reads = { wrapped: rd.ok, why: rd.why || null, n: rd.list.length, bytes: rd.list.reduce((a, x) => a + x[1], 0), files: rd.list };   // VD
    void fp;   // VD
  }   // VD
  res.vdPage = { version: VD_PAGE_VERSION, live: VD_VERSION, stage, pageStartT: +t0.toFixed(2), sessionEndT: +performance.now().toFixed(2), meas, wake: WAKE };   // VD2: wake added   // VD
  return res;   // VD
}   // VD

// ---- VD: stage=rest (stage 2: the rest tier alone)
async function restPage(ctx, prm, t0) {   // VD
  const { createRest, VD_REST_VERSION, DAY_KEYS } = await import("./vd_rest.mjs");   // VD
  const marks = [];   // VD
  const mark = (name) => { const h = heapNow(); marks.push({ name, t: +performance.now().toFixed(2), heap: h.heap, total: h.total }); };   // VD
  mark("rest page start");   // VD
  if (prm.mode !== "live") throw new Error("VD rest: mode=live (the window's mode) is required");   // VD
  const readJsonVB = async (rel) => { const t = new TextDecoder().decode(await window.runner.read("/live/" + rel)); fetched.push({ name: rel, bytes: t.length }); return JSON.parse(t); };   // VD: vc_hair 2895   // VI: through the reader (was fetch("/live/" + rel))
  const fetched = [];   // VD
  const ticksName = prm.ticks || "clock", eventsName = prm.events || "dom";   // VD: vc_hair 2898-2900
  const ticks = ticksName === "clock" ? null : (await readJsonVB(ticksName)).ms;   // VD
  let events = [], cut = null;   // VD
  if (eventsName !== "dom") {   // VD
    const EV = await readJsonVB(eventsName);   // VD
    const t0s = (() => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(prm.tod)); return m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0)) : null; })();   // VD
    if (EV.dayStartMs !== t0s * 1000) throw new Error(`VD rest: the events' dayStartMs ${EV.dayStartMs} is not tod= (${t0s * 1000})`);   // VD: vc_hair 2902
    const firstOther = EV.events.find((e) => !(e.type === "key" && DAY_KEYS.includes(String(e.key))));   // VD
    if (firstOther && prm.restcut !== "1") throw new Error("VD rest: the events hold more than keys of the day (restcut=1 runs the frames before the first): " + JSON.stringify(firstOther));   // VD
    if (firstOther) cut = { ms: firstOther.ms, event: firstOther };   // VD
    events = EV.events.filter((e) => !cut || e.ms < cut.ms);   // VD: (the day's keys before the cut only)
  }   // VD
  const R = await createRest(ctx, { device: ctx.be.raw.device, be: ctx.be, prm, events, mark });   // VD
  const rows = [];   // VD
  let beats = null, stoppedAt = null;   // VD
  if (ticks) {   // VD: fixed ticks
    const last = Number(prm.last);   // VD
    if (!(last >= 0) || last >= ticks.length) throw new Error("VD rest: last=" + prm.last + " with " + ticks.length + " ticks");   // VD
    const pngs = new Set(String(prm.png || "").split(",").concat(String(prm.restpng || "").split(",")).filter((s) => s !== "").map(Number));   // VD
    for (let p = 0; p <= last; p++) {   // VD
      if (cut && ticks[p] >= cut.ms) { stoppedAt = p; break; }   // VD: this tick would take the first event that is not the day's
      const row = await R.frame(ticks[p], { img: pngs.has(p) });   // VD
      if (row._img) { row.png = (await window.runner.write(`img/f_${String(p).padStart(4, "0")}.png`, await pngOf(row._img))).sha256; delete row._img; }   // VD
      rows.push(row);   // VD
    }   // VD
    await ctx.writeJson("rest_rows.json", rows);   // VD
  } else {   // VD: on the clock
    const restms = prm.restms === undefined ? 30000 : Number(prm.restms);   // VD
    if (!(restms > 0)) throw new Error("VD rest: restms=<ms>");   // VD
    const c = await R.runClock({ restms, sched: prm.restsched || "t60" });   // VD: t60 by default: the hidden window gives about one animation frame a second (VD_M1_rest1b_high)
    beats = beatSummary(c.beats);   // VD
    beats.sched = c.sched; beats.frames = c.frames; beats.endMs = +c.ms.toFixed(1);   // VD
    await ctx.writeJson("rest_beats.json", { sched: c.sched, t0c: c.t0c, intervalsMs: c.beats.map((x) => +x.toFixed(3)) });   // VD: also makes the --out folder (main.cjs writes result.json there without making it)
  }   // VD
  mark("rest session end");   // VD
  const fp = marks.find((m) => m.name === "first picture");   // VD
  const destroyed = prm.restkeep === "1" ? null : await R.destroy();   // VD: let go at the end (stage 3 keeps it for the hand-over)
  mark("rest destroyed");   // VD
  const filesRead = R.filesRead.concat(fetched.map((f) => ({ name: f.name, bytes: f.bytes, ms: null, fetch: true })));   // VD
  const res = {   // VD
    errors: R.errors.slice(),   // VD
    vd: { rest: { version: VD_REST_VERSION, timeOrigin: performance.timeOrigin, marks, firstPictureT: fp ? fp.t : null, bytes: R.bytes, filesRead,   // VD
      files: { n: filesRead.length, bytes: filesRead.reduce((a, f) => a + f.bytes, 0) }, beats, info: R.info, st: R.st, rows: rows.length, stoppedAt, cut, destroyed } },   // VD
    vdPage: { version: VD_PAGE_VERSION, stage: "rest", pageStartT: +t0.toFixed(2), sessionEndT: +performance.now().toFixed(2), ticks: ticksName, events: eventsName },   // VD
  };   // VD
  return res;   // VD
}   // VD
// ---- VD: stage=rest with bg=live or trig=1 (stage 3: STAGING). The rest tier on the host's device; the live module on a second device.
const numP = (v, d) => (v === undefined || v === "" ? d : Number(v));   // VD
const nowT = () => +performance.now().toFixed(2);   // VD
function beatStats(b) {   // VD: the rest tier's heartbeat intervals (ms) over a span: median, p95, max, count over 50 ms and over 250 ms
  const s = b.slice().sort((x, y) => x - y), n = s.length, q = (f) => (n ? +s[Math.min(n - 1, Math.floor(f * n))].toFixed(2) : null);   // VD
  return { n, median: q(0.5), p95: q(0.95), max: n ? +s[n - 1].toFixed(2) : null, over50: s.filter((x) => x > 50).length, over250: s.filter((x) => x > 250).length };   // VD
}   // VD
async function stagePage(ctx, prm, t0) {   // VD
  const { createRest, VD_REST_VERSION } = await import("./vd_rest.mjs");   // VD
  const bg = prm.bg !== undefined, trig = prm.trig !== undefined;   // VD
  if (bg && prm.bg !== "live") throw new Error("VD stage: bg=live (nothing else)");   // VD
  if (trig && prm.trig !== "1") throw new Error("VD stage: trig=1 (nothing else)");   // VD
  if (bg === trig) throw new Error("VD stage: exactly one of bg=live, trig=1");   // VD
  if (prm.mode !== "live") throw new Error("VD stage: mode=live (the window's mode) is required");   // VD
  if (prm.again !== undefined && !["0", "1"].includes(String(prm.again))) throw new Error("VD stage: again=0|1");   // VD
  const clockMode = (prm.ticks || "clock") === "clock", domEvents = (prm.events || "dom") === "dom", again = prm.again === "1";   // VD
  const gapms = numP(prm.gapms, 30000), restafter = numP(prm.restafter, 3000), guardms = numP(prm.guardms, 180000), bgdelayms = numP(prm.bgdelayms, 0), trigwaitms = numP(prm.trigwaitms, 120000);   // VD
  for (const [k, v] of Object.entries({ gapms, restafter, guardms, bgdelayms, trigwaitms })) if (!(v >= 0)) throw new Error(`VD stage: ${k}=<ms>`);   // VD
  const idleMs = prm.idle === undefined ? null : Number(prm.idle) * 1000, restfree = prm.restfree === "1";   // VD
  if (idleMs !== null && !(idleMs > 0)) throw new Error("VD stage: idle=<s>");   // VD
  if (idleMs !== null && !clockMode) throw new Error("VD stage: idle= is for the clock (ticks=clock)");   // VD
  if (restfree && !clockMode) throw new Error("VD stage: restfree=1 is for the clock (a gate's rest rows would restart at frame 0)");   // VD
  if (trig && !domEvents) throw new Error("VD stage: trig=1 needs events=dom (the shell's events, --play)");   // VD
  const restTicksName = clockMode ? null : (prm.restticks || "va_feed/files/frames/T60.json");   // VD: fixed ticks: the rest tier's own frame times (its frame k at restticks[k])
  const marks = [];   // VD
  const mark = (name) => { const h = heapNow(); marks.push({ name, t: +performance.now().toFixed(2), heap: h.heap, total: h.total }); };   // VD
  mark("stage page start");   // VD
  const S = { sessions: [], ev: { n: 0, byType: {}, delivered: 0 }, heap: [], restRuns: [], trig: [] };   // VD
  const heapTimer = setInterval(() => { const h = heapNow(); S.heap.push([Math.round(performance.now()), h.heap, h.total]); }, 1000);   // VD: the JS heap once a second (M4)
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));   // VD

  // ---- the rest tier: RS.R the module; fixed ticks: a 60 Hz pacer of R.frame (every frame read back and hashed: rows); clock: R.runClock
  const RS = { R: null, n: 0, rows: [], beats: [], phase: "pre", running: false, k: 0, ticks: null, inflight: null, err: null, lastBeat: null, due: 0, timer: null, firstT: null };   // VD
  if (restTicksName) { RS.ticks = JSON.parse(new TextDecoder().decode(await window.runner.read("/live/" + restTicksName))).ms; }   // VD   // VI: through the reader (was fetch("/live/" + restTicksName))
  const pacer = {   // VD: fixed ticks only
    async start(phase) { RS.phase = phase; if (RS.inflight) await RS.inflight.catch(() => {}); if (RS.running) return; RS.running = true; RS.lastBeat = null; RS.due = performance.now(); RS.timer = setTimeout(pacer.beat, 0); },   // VD
    stop() { RS.running = false; if (RS.timer) { clearTimeout(RS.timer); RS.timer = null; } },   // VD
    async beat() {   // VD
      RS.timer = null;   // VD
      if (!RS.running) return;   // VD
      const now = performance.now();   // VD
      if (RS.lastBeat !== null) RS.beats.push(now - RS.lastBeat);   // VD
      RS.lastBeat = now;   // VD
      const k = RS.k, phase = RS.phase;   // VD
      if (k >= RS.ticks.length) { RS.err = RS.err || new Error("VD stage: the rest tier's ticks are exhausted at frame " + k); RS.running = false; return; }   // VD
      RS.k++;   // VD
      try { RS.inflight = RS.R.frame(RS.ticks[k]); const row = await RS.inflight; delete row._img; row.phase = phase; RS.rows.push(row); }   // VD
      catch (e) { RS.err = RS.err || e; RS.running = false; return; }   // VD
      finally { RS.inflight = null; }   // VD
      if (!RS.running) return;   // VD
      const t = performance.now(); RS.due = Math.max(RS.due + 1000 / 60, t); RS.timer = setTimeout(pacer.beat, RS.due - t);   // VD
    },   // VD
  };   // VD
  async function restBuild() {   // VD: (again, after restfree) the rest module made and started
    const tag = RS.n === 0 ? "rest" : `rest#${RS.n + 1}`;   // VD
    const R = await createRest(ctx, { device: ctx.be.raw.device, be: ctx.be, prm, events: [], mark: (n) => mark(`${tag} ${n}`) });   // VD: staging: the rest tier takes no events (the session's are the live module's)
    RS.R = R; RS.n++;   // VD
    if (clockMode) { const cp = R.runClock({ restms: Infinity, sched: prm.restsched || "t60" }); cp.catch((e) => { RS.err = RS.err || e; }); }   // VD: ended by R.endClock()
    else await pacer.start(RS.phase);   // VD
    await R.firstPicture;   // VD
    if (RS.firstT === null) RS.firstT = nowT();   // VD
  }   // VD
  const restStop = () => { if (clockMode) RS.R.stop(); else pacer.stop(); };   // VD
  const restResume = async (phase) => { if (clockMode) RS.R.resume(); else await pacer.start(phase); };   // VD
  const restBeats = () => (clockMode ? RS.R.beats : RS.beats);   // VD
  const restRun = (R, why) => ({ n: RS.n, why, frames: R.st.frames, draws: R.st.draws, remakes: R.st.remakes, beats: clockMode && R.beats ? beatStats(R.beats.slice(1)) : null, errors: R.errors.slice() });   // VD
  async function restFree() {   // VD: restfree=1: at the hand-over the rest tier's GPU objects destroyed (rebuilt at the return)
    const R = RS.R; R.endClock(); S.restRuns.push(restRun(R, "freed at a hand-over"));   // VD
    const d = await R.destroy(); RS.R = null; S.restRuns[S.restRuns.length - 1].destroyed = d;   // VD
  }   // VD

  // ---- window.vbLive (events=dom): the shell's view of the page. Before a live session's frame 0 (and between sessions) the shell sees a
  // stub on the rest tier's clock that counts every event and delivers none (a pointer event can trigger the build); from the live
  // module's frame 0 on it sees the live module's own object (the module's own assignment is caught by an accessor; during the module's
  // set-up of that object, until it has assigned askCounts, the accessor gives the module its object). vdRelease's `delete window.vbLive` removes the accessor;
  // it is put back at once.
  let LIVEOBJ = null, lastPtr = -Infinity, onPointer = null;   // VD
  const restClock0 = () => (RS.R && RS.R.t0c !== undefined ? RS.R.t0c : null);   // VD
  const STUB = { event: (e) => { S.ev.n++; S.ev.byType[e.type] = (S.ev.byType[e.type] || 0) + 1; if (e.type !== "key" && onPointer) onPointer(e); } };   // VD
  Object.defineProperties(STUB, { clock0: { get: restClock0, enumerable: true }, lastMs: { get: () => { const c = restClock0(); return c === null ? -Infinity : performance.now() - c; }, enumerable: true } });   // VD
  const installVbLive = () => {   // VD
    LIVEOBJ = null;   // VD
    Object.defineProperty(window, "vbLive", { configurable: true, enumerable: true,   // VD
      get: () => (LIVEOBJ && (!Object.prototype.hasOwnProperty.call(LIVEOBJ, "askCounts") || (LIVEOBJ.clock0 !== undefined && LIVEOBJ.clock0 !== null)) ? LIVEOBJ : STUB),   // VD: the module's object until its set-up ends (askCounts assigned, vc_hair 3066), then from its frame 0 on
      set: (v) => {   // VD
        LIVEOBJ = v;   // VD
        if (v && typeof v.event === "function") { const ev0 = v.event; v.event = (e) => { S.ev.delivered++; if (e.type !== "key") lastPtr = performance.now(); return ev0(e); }; }   // VD: counted, then delivered as before
      } });   // VD
  };   // VD
  if (domEvents) installVbLive();   // VD

  // ---- the end of a live session by idle=<s>: the rows the module hands out (chunks/rows_k.json, every vbchunk frames) are read on the way
  const IDLE = { lastBusy: -Infinity, rows: 0 };   // VD
  const observeRows = (rows) => { const t = performance.now(); for (const r of rows) { IDLE.rows++; const vb = r.vb || {}; if (!r.asleep || vb.holder || vb.propsRest === false || vb.fabricAwake) IDLE.lastBusy = t; } };   // VD

  // ---- one live session: built on a second device behind the rest tier, handed over at its first picture, let go at its end
  async function liveSession(i, trigT) {   // VD
    const ss = { i, prefix: again ? `s${i}/` : null, trigT: trigT === undefined ? null : +trigT.toFixed(2), buildStartT: nowT(), backendT: null, firstPictureT: null, handoverT: null, endT: null, lossT: null, restBackT: null,   // VD
      buildMs: null, trigToFirstPictureMs: null, frames: null, stopAt: null, beats: null, evAtBuild: S.ev.n, evAtHandover: null, deliveredAtEnd: null, released: null, loss: null, backendErrors: null, adapter: null };   // VD
    S.sessions.push(ss);   // VD
    mark(`live ${i} build start`);   // VD
    if (!clockMode) RS.phase = `build${i}`;   // VD
    const bArr = restBeats(), b0 = bArr.length;   // VD
    IDLE.lastBusy = performance.now(); IDLE.rows = 0; lastPtr = -Infinity;   // VD
    let be2 = await ctx.createBackend();   // VD: the SECOND device (the host adds it to its backends: its summary and errors are in the report)
    ss.backendT = nowT(); ss.adapter = { vendor: be2.info.vendor, description: be2.info.description };   // VD
    let liveCanvas = null, fpResolve = null;   // VD
    const fpP = new Promise((ok) => { fpResolve = ok; });   // VD
    const vd = {   // VD: vd_hair.mjs's hooks
      onCanvas: (c) => { liveCanvas = c; c.style.display = "none"; },   // VD: hidden until its first picture
      onFirstPicture: () => {   // VD: THE HAND-OVER
        ss.firstPictureT = nowT(); mark(`live ${i} first picture`);   // VD
        ss.beats = beatStats(bArr.slice(b0)); ss.buildMs = +(ss.firstPictureT - ss.buildStartT).toFixed(2);   // VD
        if (ss.trigT !== null) ss.trigToFirstPictureMs = +(ss.firstPictureT - ss.trigT).toFixed(2);   // VD
        restStop();   // VD
        if (RS.R && RS.R.canvas) RS.R.canvas.style.display = "none";   // VD
        if (liveCanvas) liveCanvas.style.display = "";   // VD
        ss.handoverT = nowT(); ss.evAtHandover = S.ev.n;   // VD
        if (restfree) RS.freeing = restFree();   // VD
        fpResolve();   // VD
      },   // VD
      stop: () => idleMs !== null && IDLE.rows > 0 && performance.now() - Math.max(IDLE.lastBusy, lastPtr, ss.firstPictureT || 0) >= idleMs,   // VD
      removeCanvas: true,   // VD
    };   // VD
    if (ss.prefix) vd.prefix = ss.prefix;   // VD
    const ctx2 = { ...ctx, be: be2, vd, writeJson: (rel, o) => { if (/(^|\/)chunks\/rows_\d+\.json$/.test(String(rel)) && Array.isArray(o)) observeRows(o); return ctx.writeJson(rel, o); } };   // VD
    if (window.runner.form) { const fsl = await window.runner.form("live"); ss.form = fsl; if (!fsl.ok) throw new Error("VI: the touchable scene is refused: " + fsl.why); }   // VI: the touchable form opened (its files checked) before its module is loaded
    const { default: live } = await import("./vd_hair.mjs");   // VD
    const run = live(ctx2);   // VD
    const ended = run.then(() => "ended"); ended.catch(() => {});   // VD
    let gT = null;   // VD
    const guard = new Promise((_, no) => { gT = setTimeout(() => no(new Error(`VD stage: the live module (vd_hair.mjs, session ${i}) did not reach its first picture within guardms=${guardms} ms`)), guardms); });   // VD
    guard.catch(() => {});   // VD
    const w = await Promise.race([fpP.then(() => "first"), ended, guard]);   // VD
    clearTimeout(gT);   // VD
    if (w !== "first") throw new Error(`VD stage: the live session ${i} ended before its first picture`);   // VD
    const res = await run;   // VD: the session runs to its end (its last frame, vbendms, or vd.stop())
    ss.endT = nowT(); mark(`live ${i} end`);   // VD
    ss.frames = res && res.vb ? res.vb.frames : null; ss.stopAt = res && res.vd ? res.vd.stopAt : null; ss.released = res && res.vd ? res.vd.released : null; ss.deliveredAtEnd = S.ev.delivered;   // VD
    ss.liveMarks = res && res.vd && res.vd.marks ? res.vd.marks.filter((m) => ["first picture", "end", "startup end", "renderer"].includes(m.name)) : null;   // VD
    ss.backendErrors = be2.errors.length;   // VD
    ss.loss = await be2.forceLoss(); ss.lossT = nowT();   // VD: THE LET-GO: device.destroy(), resolved on device.lost
    be2 = null; liveCanvas = null;   // VD
    if (domEvents) installVbLive();   // VD
    if (restfree) { await RS.freeing; RS.freeing = null; await restBuild(); }   // VD
    if (RS.R && RS.R.canvas) RS.R.canvas.style.display = "";   // VD
    if (!restfree) await restResume(`gap${i}`);   // VD
    ss.restBackT = nowT(); mark(`live ${i} let go`);   // VD
    return res;   // VD
  }   // VD

  // ---- the sequence: one promise chain (no second build while one is in flight)
  await restBuild();   // VD
  mark("rest tier drawing");   // VD
  // VD2: --param prewarm=1: the live module's pipelines compiled ahead on a device of their own while the rest view shows (vd_warm.mjs,
  // VD2 from vd_stage/warm/<rtx|780m>/warm.json); prewarmwait=1: the sequence below waits for it; prewarmkeep=1: its device kept to the page's end
  let WARM = null;   // VD2
  if (prm.prewarm !== undefined) {   // VD2
    if (prm.prewarm !== "1") throw new Error("VD2 stage: prewarm=1 (nothing else)");   // VD2
    const vend = String((ctx.be.info && ctx.be.info.vendor) || "").toLowerCase(), vfNamed = prm.warmlist !== undefined ? String(prm.warmlist) : prm.profile !== undefined ? String(prm.profile) : null, ad = vfNamed !== null ? (["rtx", "780m"].includes(vfNamed) ? vfNamed : null) : vend.includes("nvidia") ? "rtx" : vend.includes("amd") ? "780m" : null;   // VD2: as vd_rest.mjs names the pack   // VF: or the named list (warmlist=, else profile=); the two lists hold the same pipelines
    if (!ad) throw new Error(vfNamed !== null ? "VF stage: warmlist= / profile= is rtx|780m (got " + vfNamed + ")" : "VD2 stage: unknown adapter vendor " + vend + " (name the list: --param warmlist=rtx)");   // VD2   // VF
    WARM = { startT: nowT(), endT: null, res: null, beats: null, be: null };   // VD2
    const wb0 = restBeats().length;   // VD2
    mark("warm start");   // VD2
    WARM.p = (async () => {   // VD2
      const W = await import("./vd_warm.mjs");   // VD2
      const r = await fetch(`/live/vd_stage/warm/${ad}/warm.json`); if (!r.ok) throw new Error("VD2 stage: fetch warm.json " + r.status);   // VD2
      const man = await r.json();   // VD2
      const beW = await ctx.createBackend();   // VD2: a device of its own (the host adds it to its backends)
      const out = await W.warmPipelines(beW.raw.device, man);   // VD2
      out.manifest = man.counts; out.backendErrors = beW.errors.length;   // VD2
      if (prm.prewarmkeep === "1") WARM.be = beW; else out.loss = await beW.forceLoss();   // VD2
      return out;   // VD2
    })().then((o) => { WARM.res = o; }, (e) => { WARM.res = { error: String(e && e.message) }; }).then(() => { WARM.endT = nowT(); WARM.beats = beatStats(restBeats().slice(wb0)); mark("warm end"); });   // VD2
    if (prm.prewarmwait === "1") await WARM.p;   // VD2
  }   // VD2
  let CHAIN = Promise.resolve();   // VD
  const enqueue = (f) => (CHAIN = CHAIN.then(f));   // VD
  const checkRest = () => { if (RS.err) throw RS.err; };   // VD
  const results = [];   // VD
  const n = again ? 2 : 1;   // VD
  for (let i = 1; i <= n; i++) {   // VD
    if (i > 1) { if (!clockMode) RS.phase = `gap${i - 1}`; await wait(gapms); }   // VD
    checkRest();   // VD
    if (bg) { if (i === 1 && bgdelayms) await wait(bgdelayms); results.push(await enqueue(() => liveSession(i))); }   // VD
    else {   // VD: trig=1: the first pointer event (counted, not delivered) starts the build
      const tr = await Promise.race([new Promise((ok) => { onPointer = (e) => { onPointer = null; ok({ t: performance.now(), type: e.type, ms: e.ms }); }; }), wait(trigwaitms).then(() => null)]);   // VD
      onPointer = null;   // VD
      S.trig.push(tr ? { i, t: +tr.t.toFixed(2), type: tr.type, shellMs: tr.ms } : { i, none: `no pointer event in ${trigwaitms} ms` });   // VD
      if (!tr) break;   // VD
      results.push(await enqueue(() => liveSession(i, tr.t)));   // VD
    }   // VD
    checkRest();   // VD
  }   // VD
  if (!clockMode) RS.phase = "after";   // VD
  await wait(restafter);   // VD
  checkRest();   // VD
  mark("stage end");   // VD
  let restEnd = null;   // VD
  if (clockMode) { const c = RS.R.endClock(); restEnd = { frames: c.frames, ms: +c.ms.toFixed(1) }; S.restRuns.push(restRun(RS.R, "the page's end")); await ctx.writeJson("rest_beats.json", { sched: c.sched, t0c: c.t0c, intervalsMs: c.beats.map((x) => +x.toFixed(3)) }); }   // VD
  else { pacer.stop(); if (RS.inflight) await RS.inflight.catch(() => {}); S.restRuns.push(restRun(RS.R, "the page's end")); await ctx.writeJson("rest/rows.json", RS.rows); restEnd = { frames: RS.rows.length, lastK: RS.k - 1 }; }   // VD
  clearInterval(heapTimer);   // VD
  if (WARM) { await WARM.p; if (WARM.be) { WARM.res.loss = await WARM.be.forceLoss(); WARM.be = null; } }   // VD2
  const lastR = RS.R;   // VD
  const destroyed = prm.restkeep === "1" ? null : await lastR.destroy();   // VD
  mark("rest destroyed");   // VD
  const restErrors = S.restRuns.flatMap((r) => r.errors.map((e) => ({ source: "VD rest tier #" + r.n, ...(typeof e === "object" ? e : { message: String(e) }) })));   // VD
  const phases = {};   // VD
  for (const r of RS.rows) phases[r.phase] = (phases[r.phase] || 0) + 1;   // VD
  const stageInfo = { version: VD_PAGE_VERSION, restVersion: VD_REST_VERSION, timeOrigin: performance.timeOrigin, marks, restFirstPictureT: RS.firstT,   // VD
    params: { bg, trig, again, gapms, restafter, guardms, bgdelayms, trigwaitms, idleMs, restfree, clock: clockMode, restTicks: restTicksName },   // VD
    sessions: S.sessions, events: S.ev, trig: S.trig, heap: S.heap, rest: { runs: S.restRuns, end: restEnd, beatsAll: clockMode ? null : beatStats(RS.beats), rowsByPhase: phases, info: lastR.info, bytes: lastR.bytes, files: { n: lastR.filesRead.length, bytes: lastR.filesRead.reduce((a, f) => a + f.bytes, 0) }, destroyed } };   // VD
  stageInfo.warm = WARM ? { startT: WARM.startT, endT: WARM.endT, ms: WARM.endT === null ? null : +(WARM.endT - WARM.startT).toFixed(1), waited: prm.prewarmwait === "1", kept: prm.prewarmkeep === "1", beats: WARM.beats, res: WARM.res } : null;   // VD2
  const warmErrors = !WARM || !WARM.res ? [] : WARM.res.error ? [{ source: "VD2 warm", message: WARM.res.error }] : (WARM.res.errors || []).map((e) => ({ source: "VD2 warm", ...e }));   // VD2
  let res;   // VD
  if (results.length === 1 && !again) { res = results[0]; res.errors = (res.errors || []).concat(restErrors, warmErrors); res.vd = res.vd || {}; res.vd.stage = stageInfo; }   // VD2: warmErrors added   // VD: one session: the live session's own result (its files without a prefix), the stage beside it
  else { res = { errors: results.flatMap((r, j) => (r.errors || []).map((e) => ({ session: j + 1, e }))).concat(restErrors, warmErrors), vd: { stage: stageInfo }, sessions: results }; }   // VD2: warmErrors added   // VD
  res.vdPage = { version: VD_PAGE_VERSION, stage: "rest", staged: bg ? "bg" : "trig", pageStartT: +t0.toFixed(2), sessionEndT: nowT(), wake: WAKE };   // VD2: wake added   // VD
  return res;   // VD
}   // VD
function beatSummary(b) {   // VD: the heartbeat intervals (ms): the main thread's stalls
  const s = b.slice(1).sort((x, y) => x - y), n = s.length, q = (f) => (n ? s[Math.min(n - 1, Math.floor(f * n))] : null);   // VD: the first interval (to the first beat) left out
  return { n, median: q(0.5), p95: q(0.95), p99: q(0.99), max: n ? s[n - 1] : null, over25: s.filter((x) => x > 25).length, over50: s.filter((x) => x > 50).length, over100: s.filter((x) => x > 100).length, first: b.length ? +b[0].toFixed(2) : null };   // VD
}   // VD
// VD: a copy of vc_hair.mjs 1733-1740 (pngOf: one canvas, one pixel buffer)
let PNG_CV = null, PNG_CX = null, PNG_ID = null;   // VD
async function pngOf(img, type = "image/png", quality = 0.92) {   // VD
  const W = 2048, H = 1152;   // VD
  if (!PNG_CV) { PNG_CV = new OffscreenCanvas(W, H); PNG_CX = PNG_CV.getContext("2d", { willReadFrequently: true }); PNG_ID = new ImageData(W, H); }   // VD
  const rgba = PNG_ID.data;   // VD
  for (let i = 0; i < W * H; i++) { rgba[4 * i] = img[3 * i]; rgba[4 * i + 1] = img[3 * i + 1]; rgba[4 * i + 2] = img[3 * i + 2]; rgba[4 * i + 3] = 255; }   // VD
  PNG_CX.putImageData(PNG_ID, 0, 0);   // VD
  return new Uint8Array(await (await PNG_CV.convertToBlob({ type, quality })).arrayBuffer());   // VD
}   // VD
