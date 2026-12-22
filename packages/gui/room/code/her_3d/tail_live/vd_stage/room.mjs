// VJ (unit VJ, 2026-12-16; ADR 0090 build step 2, APP_PAGE_PLAN.md part VJ): THE PAGE THAT STAYS. Made from vd_stage/vd_page.mjs (VI's
// changed copy, sha256 in vj_page/copies.json): its rest tier, its staging of the live module on a second device, its hand-over and
// let-go, its warm-up and its result's shape are kept; its fixed sequence (bg= / trig= / again=) is replaced by MESSAGES. Every line VJ.
// The host is vc_window/host/room_host.mjs (ctx.room); main is vj_page/app/main.cjs (--page=room).
//
// SIGNALS (decision 6), from main (ctx.room.onSignal) or from the signal script (--param sig=<file>, played here because its waits are
// counted in the rest tier's frames under fixed ticks):
//   build            the touchable scene built behind the rest view, handed over at its first picture (refused: in still mode, when
//                    the touchable scene is no longer offered, or while one is built or shown)
//   letgo            the touchable scene let go (its device destroyed), the rest view again
//   form flat|rest|live   flat: the picture-only form; rest: let go if touched; live: build
//   still on|off     still mode (decision 8): the rest view's picture with the clock and the day's light stepped once a minute on the
//                    minute (R.still); no touchable scene, no touch, no swing
//   swing on|off     the leg's swing by itself (decision 9) allowed or not
//   close            the page ends (test=1: its result is reported as before; test=0: main is told 'closed')
//   ping             answered by the host in its message handler (room_host.mjs), never here
//   test <what>      TEST ONLY (test=1): livedestroy, restdestroy (device.destroy() on that device), gpucrash, killdw (main does it),
//                    pointer (a pointer event to the shell's stub: refused in still mode), buildthrow (the next build throws)
// STATES reported to main (ctx.room.send): rest, building, touch, letgo, still, flat, failed, fallback (with from= and why=), refused.
// FAILURES (decision 7) go one form lower and never end the page: a build that throws or misses its guard (guardms, 180 s): back to the
// rest view and the touchable scene not offered again; a lost device in the touchable scene: the same; the data worker gone: the same
// (pending reads fail, the rest view keeps drawing from what it holds); a lost device or a throw in the rest view: the picture-only form
// (vj_flat.mjs); a failure there: 'failed' and nothing drawn.
// test=1 keeps every write the checkers read: result.json (the result's shape as vd_page.mjs's), chunk rows, rest/rows.json (staged),
// rest_rows.json (a script with no build: the rest view alone, as vd_page.mjs's restPage), s<i>/ folders (more than one build). test=0
// writes nothing, reports nothing, and keeps every list bounded (decision 10): see LISTS below.
//
// THE SIGNAL SCRIPT: { "vj": "signal script 1", "base": "frames" | "ms", "signals": [ { "signal": ..., "wait": W, ...args } ] }
//   played in order; each waits W after the one before took effect: a number = rest frames (base frames, fixed ticks) or ms (base ms,
//   the clock); "end" = until the touchable session ends by itself (its last frame / vbendms); { "live": p } = until the current
//   session's live frame p; { "rest": k } = until the rest tier has drawn k frames in all. The first wait counts from the rest view's
//   first picture (and the warm-up's end if prewarmwait=1).
//
// THE SCENE'S FRAME (VJ-R2, the repair round, for VJ2): each build makes a same-origin iframe (vc_window/host/room_live.html); the live
// module, its device and its reader live in that frame's realm, and the frame is removed at the let-go, so the renderer's WebGPU
// client for that device, which keeps a shared-memory section the size of each largest upload for its realm's life, goes with it.
// At the let-go the page also tells the data worker to let go of the files it held for range reads (runner.release). test=0 keeps
// no session's result, and the host drops a lost backend from its list. The pictures are the same bytes (VJ1).
// LISTS (decision 10) and their bounds under test=0: S.sessions <= 16, S.signals <= 64, S.fallbacks <= 16, S.swings <= 64, S.refused
// <= 64, S.stateLog <= 64, marks <= 200 (cut to 100); S.heap, RS.rows and RS.beats are kept only under test=1 (RS.beats is a ring of
// 1200 under test=0); the rest tier's clock beats a ring of 1200 (vd_rest.mjs); the live module's lists and the worker's touch log are
// cut back to vjlogcap=4096 (vd_hair.mjs, vc_step.mjs, vb_worker.mjs); the swing's own list <= 64 per session (vj_swing.mjs).
import { createSwingGen, createSwingSchedule, DEFAULT_SEED, VJ_SWING_VERSION } from "./vj_swing.mjs";

export const VJ_ROOM_VERSION = "vj-room-1";
const LOGCAP = 4096;
const heapNow = () => (performance.memory ? { heap: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : { heap: null, total: null });
const numP = (v, d) => (v === undefined || v === "" ? d : Number(v));
const nowT = () => +performance.now().toFixed(2);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
function beatStats(b) {
  const s = b.slice().sort((x, y) => x - y), n = s.length, q = (f) => (n ? +s[Math.min(n - 1, Math.floor(f * n))].toFixed(2) : null);
  return { n, median: q(0.5), p95: q(0.95), max: n ? +s[n - 1].toFixed(2) : null, over50: s.filter((x) => x > 50).length, over250: s.filter((x) => x > 250).length };
}
function beatSummary(b) {
  const s = b.slice(1).sort((x, y) => x - y), n = s.length, q = (f) => (n ? s[Math.min(n - 1, Math.floor(f * n))] : null);
  return { n, median: q(0.5), p95: q(0.95), p99: q(0.99), max: n ? s[n - 1] : null, over25: s.filter((x) => x > 25).length, over50: s.filter((x) => x > 50).length, over100: s.filter((x) => x > 100).length, first: b.length ? +b[0].toFixed(2) : null };
}
let PNG_CV = null, PNG_CX = null, PNG_ID = null;
async function pngOf(img, type = "image/png", quality = 0.92) {   // vd_page.mjs's pngOf
  const W = 2048, H = 1152;
  if (!PNG_CV) { PNG_CV = new OffscreenCanvas(W, H); PNG_CX = PNG_CV.getContext("2d", { willReadFrequently: true }); PNG_ID = new ImageData(W, H); }
  const rgba = PNG_ID.data;
  for (let i = 0; i < W * H; i++) { rgba[4 * i] = img[3 * i]; rgba[4 * i + 1] = img[3 * i + 1]; rgba[4 * i + 2] = img[3 * i + 2]; rgba[4 * i + 3] = 255; }
  PNG_CX.putImageData(PNG_ID, 0, 0);
  return new Uint8Array(await (await PNG_CV.convertToBlob({ type, quality })).arrayBuffer());
}

let WAKE = null;
let VK_TABLE = null;   // VK: the chooser's answer (VK4), in the page's result
const DIAG = { on: false, by: {} };   // VJ-R2 diag
function diagWrap(dev, tag) {   // VJ-R2 diag: sizes only; every call passed through as it came
  if (!DIAG.on || !dev) return;   // VJ-R2 diag
  const r = DIAG.by[tag] = { wb: { n: 0, bytes: 0, max: 0 }, wt: { n: 0, bytes: 0, max: 0 }, map: { n: 0, bytes: 0, max: 0 }, big: [] };   // VJ-R2 diag
  const rec = (k, n, label) => { const o = r[k]; o.n++; o.bytes += n; if (n > o.max) o.max = n; if (n >= 4e6 && r.big.length < 60) r.big.push([k, n, label || null, Math.round(performance.now())]); };   // VJ-R2 diag
  const q = dev.queue, oWB = q.writeBuffer, oWT = q.writeTexture, oCB = dev.createBuffer;   // VJ-R2 diag
  q.writeBuffer = function (b, off, data) { rec("wb", data ? data.byteLength : 0, b && b.label); return oWB.apply(q, arguments); };   // VJ-R2 diag
  q.writeTexture = function (d, data) { rec("wt", data ? data.byteLength : 0, d && d.texture && d.texture.label); return oWT.apply(q, arguments); };   // VJ-R2 diag
  dev.createBuffer = function (d) { if (d && (d.usage & 3)) rec("map", d.size, d.label); return oCB.apply(dev, arguments); };   // VJ-R2 diag
}   // VJ-R2 diag
export default async function (ctx0) {
  let ctx = ctx0, prm = ctx0.params || {};
  {   // VK (VK4, decision 13): the quality table by the chooser; what the modules would take by the vendor alone is overridden where it differs
    const { vkChooseTable } = await import("/live/vk_ready/vk_gpu.mjs");   // VK
    const vend = String((ctx0.be && ctx0.be.info && ctx0.be.info.vendor) || "").toLowerCase();   // VK
    const byModules = vend.includes("nvidia") ? "rtx" : vend.includes("amd") ? "780m" : null;   // VK: vd_hair's and vd_rest's own reading
    const ch = vkChooseTable(vend, prm);   // VK
    const add = {};   // VK
    if (prm.profile === undefined && ch.name !== byModules) add.profile = ch.name;   // VK
    if (prm.restpack === undefined && ch.table) add.restpack = ch.table.restpack;   // VK: always the table's (the lean bundle has only the rtx pack)
    if (prm.warmlist === undefined && ch.table) add.warmlist = ch.table.warmlist;   // VK: always the table's (profile= would otherwise name the warm list)
    prm = { ...prm, ...add }; ctx = { ...ctx0, params: prm };   // VK
    VK_TABLE = { ...ch, added: add };   // VK
  }   // VK
  if (prm.wake !== undefined) {   // vd_page.mjs's wake=fast (the room is always staged)
    if (prm.wake !== "fast") throw new Error("VD2: wake=fast (nothing else)");
    const amd = String((ctx0.be && ctx0.be.info && ctx0.be.info.vendor) || "").toLowerCase().includes("amd");
    const lean = prm.lean === undefined && prm.mode === "live";
    const early = lean || prm.lean === "1" || !amd;
    prm = { ...prm, rulemod: "vd_stage/vd_rule_async.mjs", clothmod: "vd_stage/vd_cloth_async.mjs", ...(early ? { earlyworker: "1" } : {}), ...(lean ? { lean: "1" } : {}), ...(prm.prewarm === undefined ? { prewarm: "1" } : {}) };
    WAKE = { staged: true, amd, rulemod: prm.rulemod, clothmod: prm.clothmod, earlyworker: prm.earlyworker || null, prewarm: prm.prewarm || null, lean: prm.lean || null };
    ctx = { ...ctx0, params: prm };
  }
  if (!ctx.room) throw new Error("VJ room: no ctx.room (the room's host is vc_window/host/room.html)");
  if (prm.vjdiag === "1") { if (prm.test !== "1") throw new Error("VJ room: vjdiag=1 needs test=1"); DIAG.on = true; diagWrap(ctx.be.raw.device, "rest"); }   // VJ-R2 diag
  return roomPage(ctx, prm, performance.now());
}

async function roomPage(ctx, prm, t0) {
  const TEST = prm.test === "1";
  const HO = ctx.room;
  if (prm.mode !== "live") throw new Error("VJ room: mode=live (the window's mode) is required");
  for (const k of ["bg", "trig", "again", "gapms", "bgdelayms", "trigwaitms", "restafter", "idle", "restfree"]) if (prm[k] !== undefined) throw new Error(`VJ room: ${k}= is the old page's sequence; the room is driven by signals (sig=<script>)`);
  const clockMode = (prm.ticks || "clock") === "clock", domEvents = (prm.events || "dom") === "dom";
  const guardms = numP(prm.guardms, 180000);
  const KEEP = (arr, n) => { if (!TEST && arr.length > n) arr.splice(0, arr.length - n); };
  const marks = [];
  const mark = (name) => { const h = heapNow(); marks.push({ name, t: nowT(), heap: h.heap, total: h.total }); if (!TEST && marks.length > 200) marks.splice(0, 100); };
  mark("room page start");
  const S = { sessions: [], ev: { n: 0, byType: {}, delivered: 0, refused: 0 }, heap: [], restRuns: [], signals: [], refused: [], fallbacks: [], swings: [], stateLog: [], stillRows: [], stillRefs: [], tests: [] };
  const heapTimer = TEST ? setInterval(() => { const h = heapNow(); S.heap.push([Math.round(performance.now()), h.heap, h.total]); }, 1000) : null;
  const ST = { mode: "start", liveOffered: HO.form === "rest" || HO.form === "live", stillOn: prm.still === "1", swingOn: prm.swing !== "0", dwGone: false, failBuild: false, closing: false, nBuild: 0 };
  const state = (s, extra = {}) => {
    if (["rest", "building", "touch", "letgo", "still", "flat", "failed"].includes(s)) { ST.mode = s; HO.phase(s); }
    const m = { kind: s === "failed" ? "failed" : "state", state: s, ...extra };
    S.stateLog.push({ t: nowT(), ...m }); KEEP(S.stateLog, 64);
    try { HO.send({ ...m, lt: HO.longTasks ? HO.longTasks().byPhase : undefined }); } catch {}
  };
  // ---- the signal script
  const SCRIPT = prm.sig ? JSON.parse(new TextDecoder().decode(await window.runner.read("/live/" + prm.sig))) : { base: clockMode ? "ms" : "frames", signals: [] };
  if (SCRIPT.base !== (clockMode ? "ms" : "frames")) throw new Error(`VJ room: the signal script's base is ${SCRIPT.base}; ${clockMode ? "on the clock: ms" : "fixed ticks: frames"}`);
  const nBuilds = SCRIPT.signals.filter((s) => s.signal === "build").length;
  const restOnly = TEST && nBuilds === 0 && !SCRIPT.signals.some((s) => s.signal === "form" && s.form === "live");
  const prefixed = nBuilds > 1;
  // ---- the rest tier's events (a script with no build, fixed ticks: the day's keys of events=<file>, as vd_page.mjs's restPage)
  const { createRest, VD_REST_VERSION, DAY_KEYS } = await import("./vd_rest.mjs");
  const fetched = [];
  let restEvents = [], cut = null;
  if (restOnly && !clockMode && !domEvents) {
    const t = new TextDecoder().decode(await window.runner.read("/live/" + prm.events)); fetched.push({ name: prm.events, bytes: t.length });
    const EV = JSON.parse(t);
    const t0s = (() => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(prm.tod)); return m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0)) : null; })();
    if (EV.dayStartMs !== t0s * 1000) throw new Error(`VD rest: the events' dayStartMs ${EV.dayStartMs} is not tod= (${t0s * 1000})`);
    const firstOther = EV.events.find((e) => !(e.type === "key" && DAY_KEYS.includes(String(e.key))));
    if (firstOther && prm.restcut !== "1") throw new Error("VD rest: the events hold more than keys of the day (restcut=1 runs the frames before the first): " + JSON.stringify(firstOther));
    if (firstOther) cut = { ms: firstOther.ms, event: firstOther };
    restEvents = EV.events.filter((e) => !cut || e.ms < cut.ms);
  }
  const daySec0 = (() => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(prm.tod)); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0) : 0; })();
  // VU (2026-12-20): the page's own time of day NOW: on the clock tod= plus the rest view's clock (as HO.daySec below), else tod=.
  const hmsOf = (s) => { const v = ((Math.floor(s) % 86400) + 86400) % 86400; return [Math.floor(v / 3600), Math.floor((v % 3600) / 60), v % 60].map((x) => String(x).padStart(2, "0")).join(":"); };
  const dayMsNow = () => (daySec0 * 1000 + (RS.R && RS.R.t0c !== undefined ? Math.max(0, performance.now() - RS.R.t0c) : 0)) % 86400000;
  const nowTod = () => (clockMode && prm.tod !== undefined ? hmsOf(dayMsNow() / 1000) : String(prm.tod));
  const restPngs = restOnly ? new Set(String(prm.png || "").split(",").concat(String(prm.restpng || "").split(",")).filter((s) => s !== "").map(Number)) : new Set();

  // ---- the rest tier: RS.R the module; fixed ticks: a 60 Hz pacer of R.frame (every frame read back and hashed); clock: R.runClock
  const restTicksName = clockMode ? null : (prm.restticks || "va_feed/files/frames/T60.json");
  const RS = { R: null, n: 0, rows: [], beats: [], phase: "pre", running: false, k: 0, ticks: null, inflight: null, err: null, lastBeat: null, due: 0, timer: null, firstT: null, stillMin: null, stillTimer: null, destroying: false, dead: false };
  if (restTicksName) RS.ticks = JSON.parse(new TextDecoder().decode(await window.runner.read("/live/" + restTicksName))).ms;
  const restFrames = () => (clockMode ? (RS.R ? RS.R.st.frames : 0) : RS.k);
  HO.daySec = () => (prm.tod === undefined ? null : Math.floor(daySec0 + (clockMode ? (RS.R && RS.R.t0c !== undefined ? Math.max(0, performance.now() - RS.R.t0c) : 0) : (RS.ticks && RS.k > 0 ? RS.ticks[Math.min(RS.k, RS.ticks.length) - 1] : 0)) / 1000) % 86400);   // VS: the room's own time of day (its clock's reckoning, or the fixed ticks'), for her desktop's clock and the glass
  const frameWaiters = new Set();   // { cond, ok }: resolved by the pacer, the live module's ticks and the session ends
  const poke = () => { for (const w of [...frameWaiters]) if (w.cond()) { frameWaiters.delete(w); w.ok(); } };
  const until = (cond) => (cond() ? Promise.resolve() : new Promise((ok) => frameWaiters.add({ cond, ok })));
  const pacer = {
    async start(phase) { RS.phase = phase; if (RS.inflight) await RS.inflight.catch(() => {}); if (RS.running) return; RS.running = true; RS.lastBeat = null; RS.due = performance.now(); RS.timer = setTimeout(pacer.beat, 0); },
    stop() { RS.running = false; if (RS.timer) { clearTimeout(RS.timer); RS.timer = null; } },
    async beat() {
      RS.timer = null;
      if (!RS.running) return;
      const now = performance.now();
      if (RS.lastBeat !== null) { RS.beats.push(now - RS.lastBeat); if (!TEST && RS.beats.length > 1200) RS.beats.splice(0, 600); }
      RS.lastBeat = now;
      const k = RS.k, phase = RS.phase;
      if (k >= RS.ticks.length) { restFailed(new Error("VJ room: the rest tier's ticks are exhausted at frame " + k)); return; }
      if (cut && RS.ticks[k] >= cut.ms) { RS.stoppedAt = k; RS.running = false; ST.closing = true; poke(); closeResolve(); return; }
      RS.k++;
      try {
        if (ST.stillOn) {   // decision 8: a picture only when the day's minute changes (and, under test=1, the picture read every 30th frame)
          const minute = Math.floor(((daySec0 + RS.ticks[k] / 1000) % 86400) / 60);   // VU: % 86400 (past midnight the day starts over)
          let row = null;
          if (RS.stillMin !== minute) { RS.inflight = RS.R.still(minute * 60, { read: TEST }); row = await RS.inflight; row.k = k; row.ms = RS.ticks[k]; row.drew = true; RS.stillMin = minute; }
          else if (TEST && k % 30 === 0) { RS.inflight = RS.R.readPicture(); row = { k, ms: RS.ticks[k], drew: false, imgSha256: await RS.inflight }; }
          if (row && TEST) S.stillRows.push(row);
        } else {
          RS.inflight = RS.R.frame(RS.ticks[k], { img: restPngs.has(k) });
          const row = await RS.inflight;
          if (row._img) { row.png = (await window.runner.write(`img/f_${String(k).padStart(4, "0")}.png`, await pngOf(row._img))).sha256; }
          delete row._img; if (!restOnly) row.phase = phase;   // (a rest view alone: restPage's rows, no phase)
          if (TEST) RS.rows.push(row);
          RS.stillMin = null;
        }
      } catch (e) { restFailed(e); return; }
      finally { RS.inflight = null; }
      poke();
      if (!RS.running) return;
      const t = performance.now(); RS.due = Math.max(RS.due + 1000 / 60, t); RS.timer = setTimeout(pacer.beat, RS.due - t);
    },
  };
  const clockStill = {   // on the clock: still mode stops the rest tier's own loop and draws on each minute boundary
    async on() { RS.R.stop(); await clockStill.draw(); },
    async draw() {
      if (!ST.stillOn || RS.dead) return;
      const sec = (daySec0 + (performance.now() - RS.R.t0c) / 1000) % 86400, minute = Math.floor(sec / 60);   // VU: % 86400: past midnight the day starts over (it asked for the picture of 24:00:00, which is no time of day: the rest view threw and the room fell to the picture-only form)
      try { if (RS.stillMin !== minute) { await RS.R.still(minute * 60); RS.stillMin = minute; } } catch (e) { restFailed(e); return; }
      const next = (minute + 1) * 60 - sec;
      RS.stillTimer = setTimeout(clockStill.draw, Math.max(50, next * 1000 + 5));
    },
    off() { if (RS.stillTimer) { clearTimeout(RS.stillTimer); RS.stillTimer = null; } RS.stillMin = null; if (!RS.dead) RS.R.resume(); },
  };
  async function restBuild() {
    const tag = RS.n === 0 ? "rest" : `rest#${RS.n + 1}`;
    const R = await createRest(ctx, { device: ctx.be.raw.device, be: ctx.be, 
      prm, events:restEvents,
      onPlanes:()=>{
        if(HO.early&&HO.gate?.active()&&prm.prewarm==="1")startWarm();
      },
      mark: (n) => mark(`${tag} ${n}`) });
    RS.R = R; RS.n++;
    if (clockMode) { const cp = R.runClock({ restms: Infinity, sched: prm.restsched || "t60" }); cp.catch((e) => restFailed(e)); if (ST.stillOn) clockStill.on(); }
    else await pacer.start(RS.phase);
    await R.firstPicture;
    if (RS.firstT === null) RS.firstT = nowT();
    ctx.be.raw.device.lost.then((info) => { if (!RS.destroying) restFailed(new Error(`the rest view's device was lost (${info && info.reason}: ${info && info.message})`)); });
  }
  const restStop = () => { if (RS.dead) return; if (clockMode) RS.R.stop(); else pacer.stop(); };
  const restResume = async (phase) => { if (RS.dead) return; if (clockMode) { if (ST.stillOn) clockStill.on(); else RS.R.resume(); } else await pacer.start(phase); };
  const restBeats = () => (clockMode ? (RS.R ? RS.R.beats || [] : []) : RS.beats);
  const restRun = (R, why) => ({ n: RS.n, why, frames: R.st.frames, draws: R.st.draws, remakes: R.st.remakes, stills: R.st.stills || 0, beats: clockMode && R.beats && TEST ? beatStats(R.beats.slice(1)) : null, errors: R.errors.slice() });

  // ---- the forms below: the rest view lost -> the picture-only form; that lost -> failed (decision 7)
  let FLAT = null;
  const failNow = (why) => { ST.liveOffered = false; if (FLAT) { try { FLAT.stop(); } catch {} FLAT = null; } state("failed", { why: String(why).slice(0, 400) }); };
  async function goFlat(why) {
    if (ST.mode === "flat" || ST.mode === "failed" || ST.goingFlat) return;
    ST.goingFlat = true; ST.liveOffered = false;
    S.fallbacks.push({ t: nowT(), from: "rest", to: "flat", why: String(why).slice(0, 400) }); KEEP(S.fallbacks, 16);
    state("fallback", { from: "rest", to: "flat", why: String(why).slice(0, 400) });
    if (LIVE.active) LIVE.stopReq = true;
    RS.dead = true; RS.destroying = true; pacer.stop(); if (RS.stillTimer) clearTimeout(RS.stillTimer); poke();   // VJ: a script's wait on the rest view's frames ends with it (nothing else pokes once the pacer stops)
    if (RS.R) { try { if (clockMode && RS.R.endClock) RS.R.endClock(); } catch {} try { S.restRuns.push(restRun(RS.R, "lost (fallback to the picture-only form)")); await Promise.race([RS.R.destroy(), wait(3000)]); } catch {} if (RS.R.canvas && RS.R.canvas.parentNode) RS.R.canvas.parentNode.removeChild(RS.R.canvas); }
    if (ST.dwGone) { failNow("the picture-only form cannot be opened: the data worker is gone"); return; }
    try {
      const { createFlat } = await import("./vj_flat.mjs");
      // VU (2026-12-20): the form starts at the page's time NOW (it started at the entry's tod= however late it opened); flatrate=1 lets its
      // day run with the clock (its rate was todrate's, which the scene needs at 0: the light and the hands stood at the entry time while
      // the pendulum moved); it starts still when the room is and follows the 'still' signal; a worker's error after the first picture
      // ends the form (it stood on its last picture and nothing said so).
      FLAT = await createFlat({ runner: window.runner, parent: document.body, tod: nowTod(), rate: prm.flatrate !== undefined ? Number(prm.flatrate) : Number(prm.todrate || 0), hold: numP(prm.flathold, 6), slice: numP(prm.flatslice, 8), still: ST.stillOn,
        onError: (e) => { if (FLAT) failNow("the picture-only form failed: " + (e && e.message)); } });
      if (FLAT.error) { failNow("the picture-only form failed: " + FLAT.error); return; }   // VU: an error between the first picture and here
      state("flat");
    } catch (e) { failNow("the picture-only form failed: " + (e && e.message)); }
  }
  function restFailed(e) {
    if (RS.destroying || RS.dead) return;
    RS.err = RS.err || e; RS.running = false;
    ST.flatP = goFlat("the rest view: " + (e && e.message ? e.message : e)).catch((x) => failNow(x && x.message));
  }

  // ---- window.vbLive (events=dom): vd_page.mjs's stub and accessor; a pointer event is refused (counted) in still mode
  let LIVEOBJ = null, LIVEVIEW = null, LIVEDT = 0;   // VJ-R2: LIVEVIEW: what the shell reads; LIVEDT: the frame's time origin less the page's (ms)
  const viewOf = (v) => Object.defineProperties({}, {   // VJ-R2: the frame's vbLive as the page's shell reads it, clock0 in the page's own time
    event: { value: (e) => v.event(e), enumerable: true },   // VJ-R2
    clock0: { get: () => (v.clock0 === undefined || v.clock0 === null ? v.clock0 : v.clock0 + LIVEDT), enumerable: true },   // VJ-R2
    lastMs: { get: () => v.lastMs, enumerable: true }, counts: { get: () => v.counts, enumerable: true }, frames: { get: () => v.frames, enumerable: true },   // VJ-R2
    askCounts: { get: () => (typeof v.askCounts === "function" ? () => v.askCounts() : undefined), enumerable: true },   // VJ-R2
    hairAt: { get: () => (typeof v.hairAt === "function" ? (x, y) => v.hairAt(x, y) : undefined), enumerable: true },   // VW: where hair is now, for the pointer's shape
    hover: { get: () => (typeof v.hover === "function" ? (x, y) => v.hover(x, y) : undefined), enumerable: true },   // APP (2026-12-19, ADR 0090 question 39): what a press would take, asked by the shell for the pointer's shape
  });   // VJ-R2
  const restClock0 = () => (RS.R && RS.R.t0c !== undefined ? RS.R.t0c : null);
  const STUB = { event: (e) => { S.ev.n++; S.ev.byType[e.type] = (S.ev.byType[e.type] || 0) + 1; if (e.type !== "key" && ST.stillOn) S.ev.refused++; } };
  Object.defineProperties(STUB, { clock0: { get: restClock0, enumerable: true }, lastMs: { get: () => { const c = restClock0(); return c === null ? -Infinity : performance.now() - c; }, enumerable: true } });
  const installVbLive = () => {
    LIVEOBJ = null; LIVEVIEW = null;   // VJ-R2
    Object.defineProperty(window, "vbLive", { configurable: true, enumerable: true,
      get: () => (LIVEOBJ && (!Object.prototype.hasOwnProperty.call(LIVEOBJ, "askCounts") || (LIVEOBJ.clock0 !== undefined && LIVEOBJ.clock0 !== null)) ? LIVEVIEW : STUB),   // VJ-R2: the view
      set: (v) => { LIVEOBJ = v; LIVEVIEW = v ? viewOf(v) : null; if (v && typeof v.event === "function") { const ev0 = v.event; v.event = (e) => { S.ev.delivered++; return ev0(e); }; } } });   // VJ-R2: the view
  };
  if (domEvents) installVbLive();

  // ---- the leg's swing by itself (decision 9): one generator per page life
  // app (2026-12-18): the schedule's numbers may be given: swingfirst=<ms> (the first swing after the scene's start), swingmin=<ms> and
  // swingmax=<ms> (the bounds of each next wait), swingpress=hold (a press no longer starts the wait again). Without them: VJ's.
  const SWP = {};
  for (const k of ["swingfirst", "swingmin", "swingmax"]) if (prm[k] !== undefined) { const v = Number(prm[k]); if (!Number.isFinite(v) || v < 1000 || v > 3600000) throw new Error(`VJ room: ${k}=${prm[k]} is not a time from 1000 to 3600000 ms`); SWP[k] = v; }
  if ((SWP.swingmin === undefined) !== (SWP.swingmax === undefined) || (SWP.swingmin !== undefined && SWP.swingmax < SWP.swingmin)) throw new Error("VJ room: swingmin= and swingmax= come together, the smaller first");
  if (prm.swingpress !== undefined && prm.swingpress !== "hold" && prm.swingpress !== "restart") throw new Error(`VJ room: swingpress=${prm.swingpress} is not hold or restart`);
  const GEN = createSwingGen(prm.swingseed === undefined ? DEFAULT_SEED : Number(prm.swingseed), SWP.swingmin === undefined ? {} : { minMs: SWP.swingmin, maxMs: SWP.swingmax });
  // ---- VJ-R2: the touchable scene's frame (vc_window/host/room_live.html): made per build, removed at the let-go
  const plain = (x) => (x === undefined || x === null || typeof x !== "object" ? x : JSON.parse(JSON.stringify(x)));   // VJ-R2
  const FRAME_URL = new URL("../vc_window/host/room_live.html", import.meta.url).href;   // VJ-R2
  async function openFrame(i) {   // VJ-R2
    const t1 = performance.now();   // VJ-R2
    const fr = document.createElement("iframe");   // VJ-R2
    Object.assign(fr.style, { position: "fixed", left: "0", top: "0", width: "100%", height: "100%", border: "0", margin: "0", padding: "0", opacity: "0", zIndex: "0", pointerEvents: "none", background: "transparent" });   // VJ-R2: invisible until the hand-over (never display:none: its frames would not be drawn)
    fr.title = "the touchable scene " + i;   // VJ-R2
    const loaded = new Promise((ok, no) => { fr.addEventListener("load", ok, { once: true }); fr.addEventListener("error", () => no(new Error("the scene's frame did not load")), { once: true }); });   // VJ-R2
    fr.src = FRAME_URL; document.body.appendChild(fr);   // VJ-R2
    try {   // VJ-R2
      await loaded;   // VJ-R2
      const W2 = fr.contentWindow, api = W2 && W2.vjLiveFrame;   // VJ-R2
      if (!api) throw new Error("the scene's frame has no vjLiveFrame (its script did not run)");   // VJ-R2
      W2.postMessage({ kind: "vj-live-port" }, location.origin === "null" ? "*" : location.origin, [window.runner.channel("live")]);   // VJ-R2: the frame's own reader port
      LIVEDT = W2.performance.timeOrigin - performance.timeOrigin;   // VJ-R2
      const R = HO.liveFrame;   // VJ-R2: what the host gives a frame (runner, roots, backend kind, adopt, fit)
      const o = await api.open({ runner: window.runner, isTestFile: R.isTestFile, roots: R.roots, kind: R.kind, gpu: R.gpu, validate: R.validate, params: prm, inputs: ctx.inputs, room: HO, vd: null, fit: R.fit,   // VJ-R2
        setVbLive: (v) => { window.vbLive = v; } });   // VJ-R2
      R.adopt(o.be);   // VJ-R2: into the host's list of backends (its report, test=1; test=0 drops it when lost)
      return { fr, api, be: o.be, ctx: o.ctx, timeOrigin: o.timeOrigin, ms: +(performance.now() - t1).toFixed(1) };   // VJ-R2
    } catch (e) { if (fr.parentNode) fr.parentNode.removeChild(fr); throw e; }   // VJ-R2
  }   // VJ-R2
  // ---- one touchable session
  const LEAVE_MS = 15000;   // VW: the longest a scene that is let go waits for itself to come to rest
  const LIVE = { leave: 0, ask: null, active: false, stopReq: false, p: -1, endP: null, session: null, be: null, maxEv: -Infinity, lf: null };   // VJ-R2: lf the scene's frame
  async function liveSession(i) {
    const ss = { i, prefix: prefixed ? `s${i}/` : null, trigT: null, trigToFirstPictureMs: null, buildStartT: nowT(), backendT: null, firstPictureT: null, handoverT: null, endT: null, lossT: null, restBackT: null, buildMs: null, frames: null, stopAt: null, beats: null, evAtBuild: S.ev.n, evAtHandover: null, deliveredAtEnd: null, released: null, loss: null, backendErrors: null, adapter: null, failure: null, swings: [] };
    S.sessions.push(ss); KEEP(S.sessions, 16);
    LIVE.active = true; LIVE.stopReq = false; LIVE.leave = 0; LIVE.p = -1; LIVE.maxEv = -Infinity; LIVE.session = ss;
    let endResolve; LIVE.endP = new Promise((ok) => { endResolve = ok; });
    state("building", { n: i }); mark(`live ${i} build start`);
    if (!clockMode) RS.phase = `build${i}`;
    const bArr = restBeats(), b0 = bArr.length;
    let be2 = null, liveCanvas = null, lostByUs = false, lostInfo = null, lostResolve, res = null, LF = null;   // VJ-R2: LF the scene's frame
    const lostP = new Promise((ok) => { lostResolve = ok; });
    const goneP = new Promise((ok) => { LIVE.goneNow = () => ok("gone"); });   // VV
    try {
      const verified=window.runner.form && HO.early && prm.concurrent!=="0" ?
        HO.gate?.checked()??window.runner.form("live") : null;
      verified?.catch(()=>{}); // consumed below or discarded if the frame cannot open
      LF = await openFrame(i);   // VJ-R2: the touchable scene's own frame (its realm, its WebGPU client)
      be2 = LF.be; ss.frameMs = LF.ms; LIVE.lf = LF;   // VJ-R2: the frame's backend (was ctx.createBackend(): the page's realm)
      if (ST.dwGone) LIVE.goneNow();   // VV
      if (ST.dwGone) LF.api.close("the data worker is gone");   // VJ-R2: gone while the frame opened: its reader refuses at once
      LIVE.be = be2; diagWrap(be2.raw.device, `live${i}`);   // VJ-R2 diag
      ss.backendT = nowT(); ss.adapter = { vendor: be2.info.vendor, description: be2.info.description };
      be2.raw.device.lost.then((info) => { if (!lostByUs) { lostInfo = { reason: info && info.reason, message: info && info.message }; LIVE.stopReq = true; lostResolve("lost"); } });
      let fpResolve = null;
      const fpP = new Promise((ok) => { fpResolve = ok; });
      const SW = createSwingSchedule(GEN, { on: ST.swingOn, still: ST.stillOn, ...(SWP.swingfirst === undefined ? {} : { firstMs: SWP.swingfirst }), restart: prm.swingpress !== "hold" });
      const PTR = { down: false, lastUpMs: null };
      const evq = [];
      LIVE.ask = prm.tail !== "hairs" ? null : () => { if (PTR.down || LIVE.p < 0) LIVE.stopReq = true; else if (!LIVE.leave) { LIVE.leave = nowT(); PTR.tap = false; mark(`live ${i} asked to go`); } };   // VW
      let feedRaw = null;
      const vd = {
        entered:()=>HO.gate?.wait(),
        afterMove:()=>HO.gate?.motion?.(),
        position:()=>HO.position?.()??1,
        onCanvas: (c) => { liveCanvas = c; c.style.display = "none"; },
        onFirstPicture: () => {   // THE HAND-OVER
          ss.firstPictureT = nowT(); mark(`live ${i} first picture`);
          if (TEST) ss.beats = beatStats(bArr.slice(b0));
          ss.buildMs = +(ss.firstPictureT - ss.buildStartT).toFixed(2);
          restStop();
          if (RS.R && RS.R.canvas) RS.R.canvas.style.display = "none";
          if (liveCanvas) liveCanvas.style.display = "";
          if (LF) { LF.fr.style.opacity = "1"; LF.fr.style.zIndex = "1"; }   // VJ-R2: the frame shown
          ss.handoverT = nowT(); ss.evAtHandover = S.ev.n;
          if(TEST)ss.staged=HO.inputs?.stats();
          state("touch", { n: i });
          fpResolve();
        },
        // VW (2026-12-22): a scene that is let go ends at rest: a swing of her leg ends, hair left over her shoulder goes home by itself, then the scene goes. A press meanwhile keeps the scene: the page says "touch" again,
        // which starts main's minutes anew. With a press already held, in still mode, for a smaller form, at the page's end and with the device lost it ends at once, as before.
        stop: (calm) => {
          if (LIVE.stopReq || !LIVE.leave) return LIVE.stopReq;
          if (PTR.down || PTR.tap || evq.some((e) => e.type === "down")) { LIVE.leave = 0; mark(`live ${i} kept`); state("touch", { n: i }); return false; }
          return !calm || calm() || nowT() - LIVE.leave > LEAVE_MS;
        },
        pause: (s) => (HO.pause ? HO.pause(s) : null),   // app step 7: the host holds the build while the way back plays
        heavy: (p) => { if (HO.heavy) HO.heavy(p); },   // VV: a step that loads the GPU, until the GPU is through with it: the way back waits for it
        buildDevice: (d) => { if (HO.buildDevice) HO.buildDevice(d); },   // VV
        removeCanvas: true,
        wrapFeed: (f) => { feedRaw = f; return { version: f.version, event: (e) => { if (e && e.type !== "key") evq.push({ ms: e.ms, type: e.type }); if (e && Number.isFinite(e.ms) && e.ms > LIVE.maxEv) LIVE.maxEv = e.ms; return f.event(e); }, tick: (ms, w) => f.tick(ms, w), get stats() { return f.stats; }, get holder() { return f.holder; } }; },
        beforeTick: (p, ms) => {
          LIVE.p = p;
          while (evq.length && evq[0].ms <= ms) { const e = evq.shift(); if (e.type === "down") PTR.down = PTR.tap = true; else if (e.type === "up" || e.type === "cancel" || e.type === "leave") { if (PTR.down) PTR.lastUpMs = e.ms; PTR.down = false; } }
          SW.on = ST.swingOn; SW.still = ST.stillOn || LIVE.leave > 0;   // VW: no new swing of a scene that is going
          if (SW.tick(ms, PTR) && feedRaw) {   // decision 9: WHEN; the feed's own key path decides WHAT (the leg still, the stocking not held)
            const at = Math.max(ms, LIVE.maxEv);
            feedRaw.event({ type: "key", key: "S", ms: at }); LIVE.maxEv = at;
            const sw = { session: i, p, ms, at, n: SW.nAsked }; ss.swings.push(sw); KEEP(ss.swings, 64); S.swings.push(sw); KEEP(S.swings, 64);
          }
          poke();
        },
      };
      if (ss.prefix) vd.prefix = ss.prefix;
      // VU (2026-12-20): THE SCENE'S DAY STARTS NOW. It was built with the entry's tod=: its clock and its light went back to the entry
      // time at every hand-over, by the build's seconds the first time and by the whole stay when a scene let go was built again. On
      // the clock the build takes the page's own time of day as its tod=, and its feed's day starts at that time's value at the
      // scene's tick 0 (vd.dayStartMs, asked by va_feed.mjs at its first tick). Under fixed ticks nothing changes.
      const vuNow = clockMode && prm.tod !== undefined;
      if (vuNow) vd.dayStartMs = () => dayMsNow();
      const p2 = { ...prm, ...(vuNow ? { tod: nowTod() } : {}), ...(TEST ? {} : { vjlogcap: String(LOGCAP) }) };
      const ctx2 = LF.ctx; ctx2.params = p2; ctx2.vd = vd;   // VJ-R2: the frame's ctx (its backend, its reader's readNpy / writeNpy, this page's writes)
      if (window.runner.form) { const fsl = await (verified || window.runner.form("live")); ss.form = fsl; if (!fsl.ok) throw new Error("the touchable form is refused: " + fsl.why); }
      if (ST.failBuild) { ST.failBuild = false; throw new Error("VJ TEST: a build that throws (test buildthrow)"); }
      const live = await LF.api.liveFn(new URL("./vd_hair.mjs", import.meta.url).href);   // VJ-R2: imported in the frame's realm (was import("./vd_hair.mjs") here)
      const run = live(ctx2);
      const ended = run.then(() => "ended"); ended.catch(() => {});
      let gT = null;
      const guard = new Promise((_, no) => { gT = setTimeout(() => no(new Error(`the live module (session ${i}) did not reach its first picture within guardms=${guardms} ms`)), guardms); });
      guard.catch(() => {});
      const w = await Promise.race([fpP.then(() => "first"), ended, guard, lostP, goneP]);
      clearTimeout(gT);
      if (w === "lost") throw new Error(`the touchable scene's device was lost before its first picture (${lostInfo && lostInfo.reason})`);
      if (w === "gone") throw new Error(`the live session ${i} had no first picture yet`);   // VV: the catch below names the data worker
      if (w !== "first") throw new Error(`the live session ${i} ended before its first picture`);
      const r2 = await Promise.race([run.then((x) => ({ x })), lostP.then(() => wait(15000).then(() => ({ lost: true })))]);
      if (lostInfo) throw new Error(`the touchable scene's device was lost (${lostInfo.reason}: ${lostInfo.message})`);
      if (r2.lost) throw new Error("the touchable scene's device was lost and its module did not end within 15 s");
      res = r2.x;
      ss.endT = nowT(); mark(`live ${i} end`);
      ss.frames = res && res.vb ? res.vb.frames : null; ss.stopAt = res && res.vd ? res.vd.stopAt : null; ss.released = res && res.vd ? res.vd.released : null; ss.deliveredAtEnd = S.ev.delivered;
      ss.liveMarks = res && res.vd && res.vd.marks ? res.vd.marks.filter((m) => ["first picture", "end", "startup end", "renderer"].includes(m.name)) : null;
      ss.frames = plain(ss.frames); ss.stopAt = plain(ss.stopAt); ss.released = plain(ss.released); ss.liveMarks = plain(ss.liveMarks); ss.liveTimeOrigin = LF.timeOrigin;   // VJ-R2: this page's own copies (nothing of the frame's realm is kept)
    } catch (e) {
      ss.failure = String(e && e.message ? e.message : e);
      if (lostInfo === null && ST.dwGone) ss.failure += " (the data worker is gone)";
    }
    // THE LET-GO (also after a failure): the device destroyed, the canvas removed, the rest view again
    state("letgo", { n: i });
    lostByUs = true;
    if (be2) { ss.backendErrors = be2.errors.length; try { ss.loss = plain(await Promise.race([be2.forceLoss(), wait(5000).then(() => ({ timeout: true }))])); } catch (e) { ss.loss = { error: String(e && e.message) }; } ss.lossT = nowT(); }   // VJ-R2: plain
    if (liveCanvas && liveCanvas.parentNode) liveCanvas.parentNode.removeChild(liveCanvas);
    if (window.runner.release) { try { ss.release = await window.runner.release(); } catch (e) { ss.release = { error: String(e && e.message) }; } }   // VJ-R2: the data worker lets go of what it held for this scene's range reads
    be2 = null; liveCanvas = null; LIVE.be = null; LIVE.ask = null;   // VW: ask
    if (LF) { try { LF.api.close("the touchable scene let go"); } catch {} if (LF.fr.parentNode) LF.fr.parentNode.removeChild(LF.fr); LF = null; LIVE.lf = null; ss.frameRemovedT = nowT(); }   // VJ-R2: the frame goes, and its realm, its device's WebGPU client and their memory with it
    if (domEvents) installVbLive();
    else if (Object.prototype.hasOwnProperty.call(window, "vbLive")) { try { delete window.vbLive; } catch {} }   // VR (step 6): with events from a file the frame set window.vbLive to its own feed (setVbLive), which kept the frame's realm and its arrays (92 MB) after the let-go; taken off here
    if (ss.failure) {
      ST.liveOffered = false;
      S.fallbacks.push({ t: nowT(), from: "live", to: "rest", session: i, why: ss.failure }); KEEP(S.fallbacks, 16);
      state("fallback", { from: "live", to: RS.dead ? "flat" : "rest", why: ss.failure.slice(0, 400) });
    }
    if (!RS.dead) {
      if (RS.R && RS.R.canvas) RS.R.canvas.style.display = "";
      try { await restResume(ss.failure ? `fallback${i}` : `gap${i}`); } catch (e) { restFailed(e); }
    }
    ss.restBackT = nowT(); mark(`live ${i} let go`);
    LIVE.active = false; LIVE.session = null; endResolve(); poke();
    if (!RS.dead) state(ST.stillOn ? "still" : "rest");
    return { res, ss };
  }

  // ---- the signals
  let CHAIN = Promise.resolve();
  const enqueue = (f) => (CHAIN = CHAIN.then(f, f));
  const results = [];
  let closeResolve; const CLOSE = new Promise((ok) => { closeResolve = ok; });
  const refuse = (sig, why) => { S.refused.push({ t: nowT(), signal: sig, why }); KEEP(S.refused, 64); state("refused", { signal: sig, why }); };
  function apply(m) {
    const sig = String(m.signal || m.kind || "");
    S.signals.push({ t: nowT(), signal: sig, arg: m.form || m.on || m.what || null, restFrame: restFrames(), liveFrame: LIVE.active ? LIVE.p : null }); KEEP(S.signals, 64);
    if (sig === "build") {
      if (ST.stillOn) return refuse(sig, "still mode");
      if (!ST.liveOffered) return refuse(sig, "the touchable scene is not offered");
      if (LIVE.active || ST.mode !== "rest") return refuse(sig, `the page is ${ST.mode}`);
      const i = ++ST.nBuild;
      LIVE.active = true;   // (set again in the session) no second build is queued
      enqueue(() => liveSession(i).then((r) => { if (!TEST) return; if (r.res) results.push(r.res); else results.push({ errors: [{ source: "VJ room", message: "session " + i + ": " + r.ss.failure }] }); }));   // VJ-R2: test=0 keeps no session's result
      return true;
    }
    if (sig === "letgo") { if (LIVE.ask) LIVE.ask(); else if (LIVE.active) LIVE.stopReq = true; return true; }   // VW: ask
    if (sig === "form") {
      if (m.form === "flat") { ST.flatP = goFlat("signal form flat"); return true; }
      if (m.form === "rest") { if (LIVE.active) LIVE.stopReq = true; return true; }
      if (m.form === "live") return apply({ signal: "build" });
      return refuse(sig, "form " + m.form);
    }
    if (sig === "still") {
      const on = m.on === true || m.on === "on" || m.on === 1;
      if (on === ST.stillOn) return true;
      ST.stillOn = on;
      if (FLAT && FLAT.setStill) FLAT.setStill(on);   // VU: the picture-only form too (a picture a minute, its pendulum held)
      if (HO.screenStill) HO.screenStill(on);   // VS: still mode for the screen too (decision 9: the move a cut, the clock and the glass on the minute)
      if (on) { if (LIVE.active) LIVE.stopReq = true; enqueue(async () => { if (clockMode && !RS.dead) await clockStill.on(); if (!RS.dead) state("still"); }); }
      else enqueue(async () => { if (clockMode && !RS.dead) clockStill.off(); RS.stillMin = null; if (!RS.dead && ST.mode !== "flat") state("rest"); });
      return true;
    }
    if (sig === "swing") { ST.swingOn = m.on === true || m.on === "on" || m.on === 1; return true; }
    if (sig === "close") { ST.closing = true; if (LIVE.active) LIVE.stopReq = true; closeResolve(); return true; }
    if (sig === "test") {
      if (!TEST) return refuse(sig, "test signals need test=1");
      S.tests.push({ t: nowT(), what: m.what, restFrame: restFrames(), liveFrame: LIVE.active ? LIVE.p : null, mode: ST.mode });
      if (m.what === "livedestroy") { if (LIVE.be) LIVE.be.raw.device.destroy(); else refuse(sig, "no touchable scene"); return true; }
      if (m.what === "restdestroy") { ctx.be.raw.device.destroy(); return true; }
      if (m.what === "gpucrash" || m.what === "killdw") { HO.test(m.what === "gpucrash" ? "gpucrash" : "kill-dw"); return true; }
      if (m.what === "buildthrow") { ST.failBuild = true; return true; }
      if (m.what === "pointer") { window.vbLive.event({ type: "down", ms: 0, x: 10, y: 10 }); return true; }
      return refuse(sig, "unknown test " + m.what);
    }
    if (HO.screen && ["enter", "go", "leave", "breathe", "leaveon", "screentest"].includes(sig)) return HO.screen(m);   // VS-JOIN-EDIT: the screen's messages (ruling 20, decision 5), from main or the signal script, handed to the host's screen
    return refuse(sig, "unknown signal");
  }
  HO.onSignal((m) => { if (m && m.kind !== "ping") apply(m); });
  HO.onDwGone(() => {   // decision 7: the data worker gone: the touchable scene let go and not offered again; the rest view keeps drawing
    ST.dwGone = true; ST.liveOffered = false;
    S.fallbacks.push({ t: nowT(), from: ST.mode, why: "the data worker is gone" }); KEEP(S.fallbacks, 16);
    if (LIVE.active) LIVE.stopReq = true;
    if (LIVE.active && LIVE.goneNow) LIVE.goneNow();   // VV
    if (LIVE.lf) { try { LIVE.lf.api.close("the data worker is gone"); } catch {} }   // VJ-R2: the scene's frame's reader: its pending reads fail too
    if (ST.mode === "flat") failNow("the data worker is gone (the picture-only form reads through it)");
  });

  // ---- the start: the rest view (or the forms below it)
  let WARM=null,releaseStandby;
  const standby=new Promise(resolve=>{releaseStandby=resolve;});
    function startWarm(){
      if(WARM || RS.dead || prm.prewarm===undefined || prm.prewarm==="0")return;   // VU: prewarm=0: none (a room that builds no scene)   // vd_page.mjs's warm-up: ONCE per page life
      if (prm.prewarm !== "1") throw new Error("VD2 stage: prewarm=1 (nothing else)");
      const vend = String((ctx.be.info && ctx.be.info.vendor) || "").toLowerCase(), vfNamed = prm.warmlist !== undefined ? String(prm.warmlist) : prm.profile !== undefined ? String(prm.profile) : null, ad = vfNamed !== null ? (["rtx", "780m"].includes(vfNamed) ? vfNamed : null) : vend.includes("nvidia") ? "rtx" : vend.includes("amd") ? "780m" : null;
      if (!ad) throw new Error("VD2 stage: unknown adapter vendor " + vend);
      WARM = { startT: nowT(), endT: null, res: null, beats: null, be: null };
      const wb0 = restBeats().length;
      mark("warm start");
      WARM.p = (async () => {
        const W = await import("./vd_warm.mjs");
        const vwList = prm.tail === "hairs" ? "rtx_hairs" : ad;   // VW: the new ponytail's list
        let man;   // VK
        if (TEST && prm.warmtest !== undefined) man = JSON.parse(new TextDecoder().decode(await window.runner.read("/live/" + String(prm.warmtest))));   // VK: TEST ONLY (VK5): a list from vk_ready/files
        else { const r = await fetch(`/live/vd_stage/warm/${vwList}/warm.json`); if (!r.ok) throw new Error("VD2 stage: fetch warm.json " + r.status); man = await r.json(); }   // VK
        const fp = await W.warmFingerprint(man), want = W.WARM_FINGERPRINT[vwList] || null;   // VK: VK5, the list's fingerprint against the code's
        if (fp !== want || man.fingerprint !== fp) {   // VK: skipped, and said once
          const why = `warm list ${vwList} skipped: its fingerprint ${fp.slice(0, 16)} (stated ${String(man.fingerprint || "none").slice(0, 16)}) is not the code's ${String(want || "none").slice(0, 16)}`;   // VK
          try { HO.send({ kind: "note", what: "warm", why }); } catch {}   // VK
          return { skipped: true, why, fingerprint: fp, stated: man.fingerprint || null, want };   // VK
        }   // VK
        const beW = await ctx.createBackend(undefined, { form: "live" }); diagWrap(beW.raw.device, "warm");   // VK: form live: it compiles the touchable scene's pipelines (VK3)   // VJ-R2 diag

        let out;
        try{
          out=await W.warmPipelines(beW.raw.device,man,HO.early?standby:null);
          out.manifest=man.counts;
          out.backendErrors=beW.errors.length;
          return out;
        }finally{
          const loss=await beW.forceLoss();
          if(out)out.loss=loss;
        }
      })().then((o) => { WARM.res = o; }, (e) => { WARM.res = { error: String(e && e.message) }; }).then(() => { WARM.endT = nowT(); if (TEST) WARM.beats = beatStats(restBeats().slice(wb0)); mark("warm end"); });

    }
  if (HO.form === "rest" || HO.form === "live") {

    try{await restBuild();}catch(e){restFailed(e);}
    finally{releaseStandby();}
    if (!RS.dead) { mark("rest tier drawing"); state(ST.stillOn ? "still" : "rest"); }

    startWarm();
    if(WARM&&prm.prewarmwait==="1")await WARM.p;
  } else if (HO.form === "flat") { RS.dead = true; await goFlat("the rest form is refused (the highest form offered is the picture-only one)"); }
  else { RS.dead = true; failNow("no form offered"); }

  // ---- the script's player (waits in rest frames under fixed ticks, in ms on the clock)
  const player = (async () => {
    let markF = restFrames(), markT = performance.now();
    const list = SCRIPT.signals;
    for (let j = 0; j < list.length; j++) {
      const s = list[j];
      if (ST.closing) break;
      if (s.signal === "close" && !LIVE.active && !clockMode) RS.phase = "after";
      const w = s.wait === undefined ? 0 : s.wait;
      if (w === "end") await (LIVE.active && LIVE.endP ? LIVE.endP : Promise.resolve());
      else if (typeof w === "number") { if (clockMode) { const d = markT + w - performance.now(); if (d > 0) await Promise.race([wait(d), CLOSE]); } else { const target = markF + w; await Promise.race([until(() => restFrames() >= target || RS.dead || ST.closing), CLOSE]); } }
      else if (w && typeof w === "object" && w.live !== undefined) await Promise.race([until(() => !LIVE.active || LIVE.p >= w.live), CLOSE]);
      else if (w && typeof w === "object" && w.rest !== undefined) await Promise.race([until(() => restFrames() >= w.rest || RS.dead || ST.closing), CLOSE]);
      else throw new Error("VJ room: a signal's wait is a number, \"end\", {live: p} or {rest: k}: " + JSON.stringify(w));
      if (ST.closing && s.signal !== "close") break;
      if (s.signal === "letgo" && w === "end") { S.signals.push({ t: nowT(), signal: "letgo", natural: true, restFrame: restFrames() }); KEEP(S.signals, 64); }
      else apply(s);
      if (s.signal === "build") await until(() => !LIVE.active || ST.mode === "touch" || LIVE.p >= 0).catch(() => {});
      markF = restFrames(); markT = performance.now();
    }
  })();
  player.catch((e) => { S.playerError = String(e && e.message); state("refused", { signal: "script", why: S.playerError }); });

  // ---- the counts (decision 10): the room's own lists every 60 s into main's log
  const counts = () => ({ sessions: S.sessions.length, signals: S.signals.length, refused: S.refused.length, fallbacks: S.fallbacks.length, swings: S.swings.length, stateLog: S.stateLog.length, marks: marks.length, heap: S.heap.length, restRows: RS.rows.length, restBeats: RS.beats.length, restClockBeats: RS.R && RS.R.beats ? RS.R.beats.length : null, restKeys: RS.R && RS.R.st ? RS.R.st.keys.length : null, stillRows: S.stillRows.length, frameWaiters: frameWaiters.size, mode: ST.mode, restFrames: restFrames(), flatFrames: FLAT ? FLAT.frames : null });
  const countsTimer = setInterval(() => { try { HO.counts(counts()); } catch {} }, 60000);

  // ---- the end: 'close'
  await CLOSE;
  if (LIVE.active) { LIVE.stopReq = true; await CHAIN; }
  await CHAIN;
  clearInterval(countsTimer); if (heapTimer) clearInterval(heapTimer);
  mark("stage end");
  let restEnd = null, lastR = RS.R, destroyed = null;
  if (!RS.dead && lastR) {
    RS.destroying = true;
    if (clockMode) { if (RS.stillTimer) clearTimeout(RS.stillTimer); const c = lastR.endClock(); restEnd = { frames: c.frames, ms: +c.ms.toFixed(1) }; S.restRuns.push(restRun(lastR, "the page's end")); if (TEST) await ctx.writeJson("rest_beats.json", { sched: c.sched, t0c: c.t0c, intervalsMs: c.beats.map((x) => +x.toFixed(3)) }); }
    else { pacer.stop(); if (RS.inflight) await RS.inflight.catch(() => {}); S.restRuns.push(restRun(lastR, "the page's end")); restEnd = { frames: RS.rows.length, lastK: RS.k - 1 }; if (TEST) await ctx.writeJson(restOnly ? "rest_rows.json" : "rest/rows.json", RS.rows); }
  }
  if (TEST && S.stillRows.length) await ctx.writeJson("still_rows.json", S.stillRows);
  if (TEST && prm.stillref === "1" && !RS.dead) {   // VJ4's references, made in the same session: for each minute shown in still mode, a rest view started at that minute with dayhold, frame 0
    const mins = [...new Set(S.stillRows.filter((r) => r.drew).map((r) => r.still))];
    for (const tod of mins) {
      const Rr = await createRest(ctx, { device: ctx.be.raw.device, be: ctx.be, prm: { ...prm, tod, dayhold: "1" }, events: [], mark: () => {} });
      const row = await Rr.frame(0);
      S.stillRefs.push({ tod, imgSha256: row.imgSha256, w: row.w, clk: row.clk || null });
      await Rr.destroy();
    }
    await ctx.writeJson("still_refs.json", S.stillRefs);
  }
  if (ST.flatP) await ST.flatP.catch(() => {});   // a fall to the picture-only form finishes before the end
  if (TEST && FLAT) { await wait(5000); try { S.flatSha256 = await FLAT.sha256(); } catch (e) { S.flatSha256 = "error " + (e && e.message); } }   // test=1: the picture-only form drawn for 5 s, its picture hashed
  if (WARM) await WARM.p;
  if (!RS.dead && lastR) destroyed = prm.restkeep === "1" ? null : await lastR.destroy();
  if (FLAT) { FLAT.stop(); }
  mark("rest destroyed");
  if (!TEST) return { vjRoom: VJ_ROOM_VERSION, closed: true };   // test=0: nothing reported (the host tells main 'closed')
  const restErrors = S.restRuns.flatMap((r) => r.errors.map((e) => ({ source: "VD rest tier #" + r.n, ...(typeof e === "object" ? e : { message: String(e) }) })));
  const warmErrors = !WARM || !WARM.res ? [] : WARM.res.error ? [{ source: "VD2 warm", message: WARM.res.error }] : (WARM.res.errors || []).map((e) => ({ source: "VD2 warm", ...e }));
  const vjInfo = { version: VJ_ROOM_VERSION, swing: VJ_SWING_VERSION, swingSeed: GEN.seed, script: prm.sig || null, signals: S.signals, refused: S.refused, fallbacks: S.fallbacks, swings: S.swings, states: S.stateLog, tests: S.tests, still: { rows: S.stillRows.length, refs: S.stillRefs }, events: S.ev, finalMode: ST.mode, liveOffered: ST.liveOffered, dwGone: ST.dwGone, flat: FLAT ? { frames: FLAT.frames, drawn: FLAT.drawn, error: FLAT.error, sha256: S.flatSha256 || null } : null, playerError: S.playerError || null, diag: DIAG.on ? DIAG.by : undefined, longTasks: HO.longTasks ? HO.longTasks() : null };
  if (restOnly) {   // vd_page.mjs's restPage shape (gate C reads res.vd.rest)
    const fp = marks.find((m) => m.name === "rest first picture");
    const filesRead = lastR ? lastR.filesRead.concat(fetched.map((f) => ({ name: f.name, bytes: f.bytes, ms: null, fetch: true }))) : [];
    return { errors: (lastR ? lastR.errors.slice() : []).concat(RS.err ? [{ source: "VJ room", message: String(RS.err.message) }] : []),
      vd: { rest: { version: VD_REST_VERSION, timeOrigin: performance.timeOrigin, marks, firstPictureT: fp ? fp.t : null, bytes: lastR ? lastR.bytes : null, filesRead, files: { n: filesRead.length, bytes: filesRead.reduce((a, f) => a + f.bytes, 0) }, beats: null, info: lastR ? lastR.info : null, st: lastR ? lastR.st : null, rows: RS.rows.length, stoppedAt: RS.stoppedAt === undefined ? null : RS.stoppedAt, cut, destroyed } },
      vdPage: { version: VJ_ROOM_VERSION, stage: "rest", pageStartT: +t0.toFixed(2), sessionEndT: nowT(), ticks: prm.ticks || "clock", events: prm.events || "dom" }, vj: vjInfo };
  }
  const phases = {};
  for (const r of RS.rows) phases[r.phase] = (phases[r.phase] || 0) + 1;
  const stageInfo = { version: VJ_ROOM_VERSION, restVersion: VD_REST_VERSION, timeOrigin: performance.timeOrigin, marks, restFirstPictureT: RS.firstT,
    params: { signals: true, builds: nBuilds, guardms, clock: clockMode, restTicks: restTicksName },
    sessions: S.sessions, events: S.ev, trig: [], heap: S.heap, rest: { runs: S.restRuns, end: restEnd, beatsAll: clockMode ? null : beatStats(RS.beats), rowsByPhase: phases, info: lastR ? lastR.info : null, bytes: lastR ? lastR.bytes : null, files: lastR ? { n: lastR.filesRead.length, bytes: lastR.filesRead.reduce((a, f) => a + f.bytes, 0) } : null, destroyed } };
  stageInfo.warm = WARM ? { startT: WARM.startT, endT: WARM.endT, ms: WARM.endT === null ? null : +(WARM.endT - WARM.startT).toFixed(1), waited: prm.prewarmwait === "1", kept: false, beats: WARM.beats, res: WARM.res } : null;
  stageInfo.vkTable = VK_TABLE;   // VK: the chooser's answer (VK4)
  let res;
  if (results.length === 1 && !prefixed) { res = results[0]; res.errors = (res.errors || []).concat(restErrors, warmErrors); res.vd = res.vd || {}; res.vd.stage = stageInfo; }
  else res = { errors: results.flatMap((r, j) => (r.errors || []).map((e) => ({ session: j + 1, e }))).concat(restErrors, warmErrors), vd: { stage: stageInfo }, sessions: results };
  res.vdPage = { version: VJ_ROOM_VERSION, stage: "rest", staged: "room", pageStartT: +t0.toFixed(2), sessionEndT: nowT(), wake: WAKE };
  res.vj = vjInfo;
  return res;
}
