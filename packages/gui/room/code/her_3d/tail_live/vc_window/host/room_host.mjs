function manualEntry({eligible, ready, build, stop, verify}){
  let current=null;
  function ask(){
    if(!current || current.started || !ready())return false;
    current.started=true;
    try{build();}
    catch(e){end(true);throw e;}
    return true;
  }
  function begin(){
    if(!eligible()||current)return false;
    let release;
    const done=new Promise(ok=>{release=ok;});
    // File validation has no dependency on the standby renderer. It
    // remains gated by the user's explicit forward request.
    const check=verify?.();
    check?.catch(()=>{});

    let finishMove;
    const motion=new Promise(ok=>{finishMove=ok;});
    current={started:false,done,release,check,motion,finishMove};
    ask();
    return true;
  }
  function end(cancelled=false){
    const gate=current;
    if(!gate)return;
    current=null;
    try{if(cancelled&&gate.started)stop();}
    finally{gate.finishMove();gate.release();}
  }
  return {begin,ask,end,motion:()=>current?.motion??null,played:()=>current?.finishMove(),wait:()=>current?.done??null,active:()=>!!current,checked:()=>current?.check};
}
import {entryCache} from "../../vd_stage/entry_cache.mjs";
// VT (unit VT, 2026-12-18; APP_PAGE_PLAN.md ruling 25; ADR 0090 amendment 2026-12-18 (3)): A COPY of VS's room_host.mjs (sha256 in
// vt_stage/copies.json); changes marked VT. THE ORDER: the glass is made as soon as the inputs manifest names the view table, and
// 'enter' lays the app's picture once the screen's layers and the glass are ready, WITHOUT waiting for the room's first state; 'go'
// plays stage 1 at once and stage 2 when the room's first state is there. THE VIEW TABLE is read once, by whichever of the glass and the
// rest view asks first, and shared: the host lets its reference go when both have taken it (or, if the rest view never asked by the
// room's first state, then). A 'leave' that comes while the way in still waits for the room stops the way in where it is (its 'entered'
// says stopped); a room failure during a move stops the move. Reports added: 'entered' carries s1ms, s2ms and heldMs, 'left' the two
// stages' ms, and 'held' is sent once when stage 1 holds at its end. TEST ONLY: holdroom=<ms> holds the room's first state back from the
// screen for that long after it came (VT4); SG.vt lists the times.
// VJ (unit VJ, 2026-12-16): THE ROOM'S HOST SCRIPT (the page that stays), made from vc_host.mjs (VI's, sha256 in vj_page/copies.json).
// Every line VJ. What it keeps of vc_host.mjs: window.runner from the preload's viBridge and the reader (read, readRange, form, channel,
// held, stats); the backend made and the page's module (cfg.testUrl: vd_stage/room.mjs) called with ctx; the window's shell (vc_shell.mjs:
// pointer and keys to window.vbLive.event, --play of an events file on the page's clock, --record); the counts every --counts-every s.
// What changed:
//  - no inline style (ruling (g)): the canvases are fitted through the CSSOM (element.style), a MutationObserver fits each new canvas;
//  - the forms: the page's form (rest) is asked first, then the forms below it; the highest offered is handed to the room (ctx.room.form),
//    and with none the room reports 'failed' and draws nothing (decision 7) instead of throwing;
//  - ctx.room: the room's door: send(m) to main (states, failed, closed), onSignal(cb) (main's messages), phase(name) (for the long
//    tasks by phase), counts(o) (the room's lists, into main's log), test(what) (TEST ONLY: kill-dw, gpucrash);
//  - main's messages (window.vjRoom.onMessage): 'ping' is answered HERE, in the message handler (never from a frame loop); 'dw-gone'
//    fails every pending read (reader.gone) and tells the room; any other message is a signal for the room;
//  - test=0 (the default): the page writes nothing (window.runner.write is a counted no-op) and reports nothing (runner.report is a
//    no-op); when the room's module returns (signal 'close'), main is told 'closed'. test=1: result.json and every write as before;
//  - TEST files: a read of /live/vj_page/files/... goes to main (vjRoom.testRead), which serves it only for the room page (signal
//    scripts always; anything else under vj_page/files with test=1 only);
//  - the long tasks of the main thread (PerformanceObserver 'longtask'), the longest per phase, sent to main with each state.
import { createBackend } from "/s2/engine/gpu/lib/backend.mjs";
import { parseNpy, buildNpy } from "/s2/engine/gpu/lib/npy.mjs";
import { createShellState, shellEvent, SHELL_VERSION } from "./vc_shell.mjs";
import { frameToClient, clientToFrame } from "/live/va_feed/va_map.mjs";
import { pageReader } from "/live/vi_reader/reader.mjs";
import { vkRecEnable, vkSetParams } from "/live/vk_ready/vk_gpu.mjs";   // VK: the VK1 recorder (test=1 and vkrec=1 only)

const statusEl = document.getElementById("status");
const pageErrors = [];
window.addEventListener("error", (e) => { if (pageErrors.length < 100) pageErrors.push({ source: "window.error", message: String(e.message), file: e.filename, line: e.lineno }); });
window.addEventListener("unhandledrejection", (e) => { if (pageErrors.length < 100) pageErrors.push({ source: "unhandledrejection", message: String(e.reason && e.reason.stack ? e.reason.stack : e.reason) }); });
const VB = window.viBridge, VR = window.vjRoom;
const cfg0 = await VB.config();
const TEST = (cfg0.params || {}).test === "1";
// ---- the long tasks, by the room's phase (bounded: one entry per phase name)
let PHASE = "start";
const LT = { supported: false, byPhase: {} };
try {
  const po = new PerformanceObserver((list) => { for (const e of list.getEntries()) { const b = LT.byPhase[PHASE] || (LT.byPhase[PHASE] = { n: 0, maxMs: 0, totalMs: 0 }); b.n++; b.totalMs += e.duration; if (e.duration > b.maxMs) b.maxMs = +e.duration.toFixed(1); } });
  po.observe({ type: "longtask", buffered: true });
  LT.supported = true;
} catch (e) { LT.error = String(e && e.message); }
// ---- the room's message handler (main's messages). ping is answered here, at once.
let roomSignal = null, dwGoneCb = null;
const early = [];
const RDbox = { RD: null };
var screenEarly = [], SCREEN_READY = false;   // VS-JOIN-EDIT: the screen's messages from main before the screen is made
const SCREEN_KINDS = new Set(["enter", "go", "leave", "breathe", "leaveon"]);   // VS: the screen's messages (ruling 20, decision 5)
VR.onMessage((m) => {
  if (!m) return;
  if (SCREEN_KINDS.has(m.kind)) { if (SCREEN_READY) screenMsg(m); else if (screenEarly.length < 50) screenEarly.push(m); return; }   // VS
  if (m.kind === "ping") { VR.send({ kind: "pong", n: m.n }); return; }
  if (m.kind === "dw-gone") { const n = RDbox.RD ? RDbox.RD.gone(`the data worker is gone (exit ${m.code})`) : 0; VR.send({ kind: "state", state: PHASE, why: `data worker gone; ${n} pending reads failed` }); if (dwGoneCb) dwGoneCb(m); else early.push(m); return; }
  if (roomSignal) roomSignal(m); else if (early.length < 50) early.push(m);
});
// ---- the reader, then window.runner
const RD = await pageReader();
RDbox.RD = RD;
let writesRefused = 0;
const refusedShapes = new Map();   // VR: which writes were refused (test=0): a path's shape (digits as #) -> count, at most 32 shapes
const noteRefused = (rel) => { const k = String(rel).replace(/[0-9]+/g, "#").slice(0, 80); if (refusedShapes.has(k)) refusedShapes.set(k, refusedShapes.get(k) + 1); else if (refusedShapes.size < 32) refusedShapes.set(k, 1); };   // VR
const isTestFile = (p) => typeof p === "string" && (p.startsWith("/live/vt_stage/files/") || p.startsWith("gpurun://h/live/vt_stage/files/"));   // VT: VT's program's test files (were vs_join's)   // VS: the test files of VS's program (were vr_mend's)
const testRead = async (p) => { const rel = p.slice(p.indexOf("/live/") + 6); const u = await VR.testRead(rel); return u instanceof Uint8Array ? u : new Uint8Array(u); };
window.runner = Object.freeze({
  config: () => VB.config(),
  write: (rel, data) => (TEST ? VB.write(rel, data) : (writesRefused++, noteRefused(rel), Promise.resolve({ path: null, bytes: 0, dropped: true }))),   // VR: noteRefused
  log: (m) => VB.log(m),
  report: (r) => (TEST ? VB.report(r) : Promise.resolve(false)),
  read: (p) => (isTestFile(p) ? testRead(p) : lutRead(p)),   // VT: the view table shared (was tapLut)   // VS: tapLut
  readRange: (p, o, n) => RD.readRange(p, o, n), form: (f) => RD.form(f), release: () => (RD.release ? RD.release() : Promise.resolve(null)), channel: (n) => RD.channel(n), held: () => RD.held(), stats: () => RD.stats() });
vkSetParams(cfg0.params || {});   // VK: the device request reads vkreq / vklimit (test)
if (TEST && (cfg0.params || {}).vkrec === "1") vkRecEnable("page", window.runner);   // VK: before any device or worker of this realm
const FORMS = ["flat", "rest", "live"];
const readJsonR = async (p) => JSON.parse(new TextDecoder().decode(await window.runner.read(p)));
const normPath = (p) => { const out = []; for (const s of p.split("/")) { if (s === "..") out.pop(); else if (s !== "." && s !== "") out.push(s); } return (p.startsWith("/") ? "/" : "") + out.join("/"); };
async function sha256(typed) {
  const bytes = typed instanceof Uint8Array ? typed : new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// ---- the window's shell (vc_host.mjs's), the canvases fitted through the CSSOM
const H = await window.vcHost.settings();
const SH = createShellState(window.innerWidth, window.innerHeight);
// ---- VS (unit VS, 2026-12-17; ruling 20): THE SCREEN on the room's page. The layers are vs_join/screen.mjs's (made here, before the
// room's module runs, at t = 1 with her desktop and no window on it); the room's picture (every canvas of the page that is not the
// screen's, the scene's frame's included) is placed by view(t) through fitOne; the screen's messages (enter, go, leave, breathe,
// leaveon) come from main (vjRoom) or from the room's signal script (room.mjs hands them to ctx.room.screen) and are taken here in
// order; the way back (decision 6) is decided in handle(), before the shell, for DOM events and --play events alike.
// TEST ONLY: screen=0 makes no layer; timehold=1 holds the screen's time at tod=; lutfull=1 keeps the whole view table; the
// 'screentest' signal runs vs_join/screen_test.mjs. demo=1 (with app=day|night|card) plays the app's part for a shown window.
const PRM0 = cfg0.params || {};   // VS
const SCREEN_ON = !(TEST && PRM0.screen === "0");   // VS
const MANUAL = PRM0.manualentry === "1" || PRM0.demo === "1" || TEST;   // VV (2026-12-22): the scene may be built while the camera moves: the app says so for a room opened by hand that will build one
const DEMO = PRM0.demo === "1";   // VS
const KEYS = PRM0.keys === "1" || TEST || !!H.play;   // VU (2026-12-20): the study's keys (L ] [ 0 S D H) reach the scene only in the study: keys=1, a test, or a played file. The app gives none of the three, so no key of the page changes her room (ADR 0090: the study's test keys are not the app's)
let ROOMXF = null, SCR = null, LEAVEON = "escape";   // VS
const SG = { gate: [], askLeave: 0, droppedMove: 0, droppedT: 0, droppedHit: 0, keysTaken: 0, refused: 0, reports: [], msgs: 0, mv: {} };   // VS-R2: mv, TEST ONLY: the downs that arrived during each move (uncapped), and how many passed the gate   // VS: the screen's counts (reports kept under test=1 only)
const LUTTAP = { path: null, p: null, by: new Set(), done: false };   // VT: one read of the view table, shared by the glass and the rest view (VS: the rest view's own read, handed to the glass)
let ROOMFR = null;   // VS-R2: the room's frame size in CSS px, from the screen
function placeRoomXf(c) {   // VS-R2: with the layers on, the canvas at its frame size at 0, 0 under view(t) (VQ's placement and sampling); with none, VR's fit box
  if (ROOMXF && ROOMFR) { c.style.left = "0px"; c.style.top = "0px"; c.style.width = ROOMFR[0] + "px"; c.style.height = ROOMFR[1] + "px"; c.style.transformOrigin = "0 0"; c.style.transform = ROOMXF; return; }   // VS-R2
  const R = SH.R; c.style.left = R.left + "px"; c.style.top = R.top + "px"; c.style.width = R.w + "px"; c.style.height = R.h + "px"; c.style.transformOrigin = ""; c.style.transform = "";   // VS-R2: VR's fit
}
function roomCanvases() { const a = [...document.querySelectorAll("canvas")].filter((c) => !c.classList.contains("scr")); for (const f of document.querySelectorAll("iframe")) { let d = null; try { d = f.contentDocument; } catch {} if (d) a.push(...d.querySelectorAll("canvas")); } return a; }   // VS
function fitOne(c) { if (c.classList && c.classList.contains("scr")) return; c.style.position = "fixed"; placeRoomXf(c); }   // VS-R2: the box is placeRoomXf's (VR's fit with no layers, unchanged)   // VS: the screen's layers are not fitted; the room's picture placed by view(t)
function fit() { shellEvent(SH, { type: "resize", innerW: window.innerWidth, innerH: window.innerHeight }, null); if (SCR && SCR.resize) SCR.resize({ w: window.innerWidth, h: window.innerHeight }, window.devicePixelRatio || 1); /* VU: the screen's layers, the room's picture and the way back's place follow the window (screen.mjs's resize; it places the room's canvases) */ for (const c of document.querySelectorAll("canvas")) fitOne(c); for (const f of document.querySelectorAll("iframe")) { let d = null; try { d = f.contentDocument; } catch {} if (d) for (const c of d.querySelectorAll("canvas")) fitOne(c); } }   // VJ-R2: a scene's frame's canvases too
fit();
window.addEventListener("resize", fit);
{ const watchDpr = () => { const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`); mq.addEventListener("change", () => { fit(); watchDpr(); }, { once: true }); }; try { watchDpr(); } catch {} }   // VU: the pixel ratio can change with no resize (the window moved to another display)
new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) if (n.nodeName === "CANVAS") fitOne(n); }).observe(document.body, { childList: true, subtree: true });
// ---- VS: the screen made, and its messages
const ROOMREF = { room: null, preparing: false };   // VS: the room's door, once main() has made it (its daySec)
const WHOLE = { registered: false, bytes: null, collected: false, atMs: null };   // VS: TEST ONLY (VS6)
const FRW = TEST ? new FinalizationRegistry(() => { WHOLE.collected = true; WHOLE.atMs = +performance.now().toFixed(1); }) : null;   // VS
let roomFirstOk; const ROOM_FIRST = new Promise((ok) => { roomFirstOk = ok; });   // VS: the room's first picture (or its first form's state)
let glassOk; const GLASS_READY = new Promise((ok) => { glassOk = ok; });   // VT: the glass made (or failed, or none): 'enter' waits for this, not for ROOM_FIRST
SG.vt = { roomFirstSeenT: null, roomFirstT: null, holdroomMs: null, glassStartT: null, glassReadyT: null, enters: [], lut: [] };   // VT: TEST ONLY reads it (result.json); bounded
const todSec = (v) => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(v)); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0) : null; };   // VS
function screenSec() {   // VS: the room's own time of day; held at tod= under test (timehold=1); the machine's when the room names none
  if (TEST && PRM0.timehold === "1" && todSec(PRM0.tod) !== null) return todSec(PRM0.tod) % 86400;
  const r = ROOMREF.room && ROOMREF.room.daySec ? ROOMREF.room.daySec() : null;
  if (r !== null && r !== undefined && Number.isFinite(r)) return r;
  const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}
function rep(what, extra = {}) {   // VS: a report of the screen's to main (logged there); kept in the page's list under test=1 only
  const m = { kind: "screen", what, t: SCR ? SCR.t : null, ...extra };
  if (TEST && SG.reports.length < 400) SG.reports.push({ ...m, pageT: +performance.now().toFixed(1) });
  try { VR.send(m); } catch {}
}
const twoFrames = async () => { for (let i = 0; i < 2; i++) await Promise.race([new Promise((ok) => requestAnimationFrame(() => ok())), new Promise((ok) => setTimeout(ok, 1500))]); };   // VS: a frame drawn (a hidden window gives few: a 1.5 s backstop)
async function toPicture(p) {   // VS: what the host may hand over: a Blob, an ImageBitmap, or the picture file's bytes (over IPC)
  if (p instanceof Blob) return p;
  if (typeof ImageBitmap !== "undefined" && p instanceof ImageBitmap) return p;
  if (p instanceof ArrayBuffer || ArrayBuffer.isView(p)) return new Blob([p], { type: "image/png" });
  throw new Error("enter: the picture is not a Blob, an ImageBitmap or bytes");
}
async function standIn(name) {   // VS: THE STUDY'S OWN stand-in pictures (not for the app): the host loads them by name and hands them over
  if (name === "day" || name === "night") { const r = await fetch(`/live/vn_desk/app_${name}.png`); if (!r.ok) throw new Error(`stand-in ${name}: ${r.status}`); return r.blob(); }
  if (name === "card") {   // VL's card: a grey grid and the words "app picture"
    const w = window.innerWidth, h = window.innerHeight, oc = new OffscreenCanvas(w, h), c = oc.getContext("2d");
    c.fillStyle = "rgb(200,200,200)"; c.fillRect(0, 0, w, h); c.fillStyle = "rgb(100,100,100)";
    for (let x = 40; x < w; x += 40) c.fillRect(x, 0, 1, h);
    for (let y = 40; y < h; y += 40) c.fillRect(0, y, w, 1);
    c.fillStyle = "rgb(40,40,40)"; c.font = `${Math.round(Math.min(w, h) * 0.09)}px system-ui, sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("app picture", w / 2, h / 2);
    return oc.transferToImageBitmap();
  }
  throw new Error("stand-in: app=day|night|card (got " + name + ")");
}
let SQ = Promise.resolve();   // VS: the screen's messages, taken in order
// App step 7: while the way back plays, the build of the touchable scene waits at its next mark (room.pause): the move's frames are drawn
// by the GPU process the build loads, and a build step that held it 0.7 to 0.9 s cut the move. Let go HOLD_AFTER_MS after the move (in the
// app the page is gone by then), or at once when the room is entered again.
// The way back begins when the build has reached a mark and the GPU process answers, LEAVE_WAIT_MS at most for the two: a step given
// before the hold is then over, and what it cost is a late start, not a cut. With no build in flight only the GPU is asked, 1 to 3 ms.
const HOLD_AFTER_MS = 600, LEAVE_WAIT_MS = 1000;
let HOLD = null, holdOk = null, holdAt = null, holdTimer = 0, PARK = null, parkOk = null, BUILD_ON = false;
const HEAVY = new Set();   // VV: the build's steps that load the GPU, while they do (vd_hair VDH)
const HOLDDEV = { d: null, live: null };   // VV: live, the device of the scene in building
//   // the page's own device (the rest view's), asked for a round trip
const holdOn = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; } if (!HOLD) { holdAt = null; HOLD = new Promise((ok) => { holdOk = ok; }); PARK = new Promise((ok) => { parkOk = ok; }); } };
const holdOff = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; } if (HOLD) { const ok = holdOk; HOLD = null; holdOk = null; PARK = null; parkOk = null; ok(); } };
const holdOffSoon = () => { if (HOLD && !holdTimer) holdTimer = setTimeout(() => { holdTimer = 0; holdOff(); }, HOLD_AFTER_MS); };
const holdAsk = (s) => { if (HOLD && holdAt === null) { holdAt = String(s); rep("build held", { at: holdAt }); if (parkOk) { parkOk(); parkOk = null; } } return HOLD; };
const noteBuild = (m) => { noteBuild0(m); if (!BUILD_ON) { HOLDDEV.live = null; HEAVY.clear(); } };   // VV
const noteBuild0 = (m) => { if (!m) return; if (m.kind === "failed") BUILD_ON = false; else if (m.kind === "state") { if (m.state === "building") BUILD_ON = true; else if (["touch", "rest", "still", "flat", "letgo", "fallback"].includes(m.state)) BUILD_ON = false; } };
const within = (p, ms, late) => { let h = 0; return Promise.race([p, new Promise((r) => { h = setTimeout(() => r(late), ms); })]).finally(() => clearTimeout(h)); };
const gpuAnswer = (ms) => { const d = HOLDDEV.d; if (!d) return Promise.resolve(null); const t = performance.now(), l = BUILD_ON && HOLDDEV.live; return within(Promise.all([d.queue.onSubmittedWorkDone(), l ? l.queue.onSubmittedWorkDone().catch(() => undefined) : null]).then(() => +(performance.now() - t).toFixed(1), () => null), ms, -1); };
const gapOf = (mv) => (Array.isArray(mv.gap) ? mv.gap : null);   // the longest time between two frames of a move, and when (ms): the move keeps it (screen.mjs)
function screenMsg(m) {
  SG.msgs++;
  const sig = String(m.signal || m.kind || "");
  if (!SCR) { SG.refused++; rep("refused", { why: `${sig}: no screen (screen=0)` }); return false; }
  if (sig === "breathe") { SCR.breathe(m.on === true || m.on === "on" || m.on === 1); return true; }
  if (sig === "leaveon") { const w = String(m.on || m.which || ""); if (w !== "escape" && w !== "anykey") { SG.refused++; rep("refused", { why: "leaveon escape|anykey" }); return false; } LEAVEON = w; return true; }
  if (sig === "screentest") { if (!TEST) { SG.refused++; rep("refused", { why: "screentest needs test=1" }); return false; } SQ = SQ.then(() => import("/live/vs_join/screen_test.mjs").then((T) => T.run(m, { SCR, runner: window.runner, rep, SG, roomCanvases, twoFrames, screenSec, PRM: PRM0, WHOLE, capture: (n) => VR.capture(n) }))).catch((e) => rep("failed", { why: "screentest: " + String(e && e.message) })); return true; }
  if (sig === "leave" && SCR.movingForward && !ROOM_FIRST_SEEN) SCR.stopMove("leave");   // VT: the way in waits for the room: it stops where it is
  if (sig === "leave" && SCR.hasApp) holdOn(); else if (sig === "enter" || sig === "go") holdOff();   // app step 7
  if (sig === "enter" && SG.vt.enters.length < 50) SG.vt.enters.push(+performance.now().toFixed(1));   // VT
  const job = async () => {
    if (sig === "enter") {
      await GLASS_READY;   // VT: was ROOM_FIRST
      const pic = m.picture !== undefined ? await toPicture(m.picture) : await standIn(String(m.app || m.name || "day"));
      await SCR.setApp(pic);
      if (SCR.t !== 0) SCR.setT(0);
      await twoFrames();
      rep("laid", { ms: SCR.S.lastAppBuild ? SCR.S.lastAppBuild.buildMs : null });
      if (DEMO) DEMOST.laid = true;
      return;
    }
    if (sig === "go") {
      if (!SCR.hasApp || SCR.t !== 0) { SG.refused++; rep("refused", { why: `go: ${SCR.hasApp ? "t is " + SCR.t : "no picture laid"}` }); return; }
      ROOMREF.preparing=true;
      let mv;
      try {
        ROOMREF.room?.prepare();
        mv = await SCR.play(false, { isReady: () => ROOM_FIRST_SEEN, readyP: ROOM_FIRST, onHeld: (ms) => rep("held", { ms }) });   // VT

        ROOMREF.room?.gate.played();
      } finally {
        ROOMREF.preparing=false;
        ROOMREF.room?.gate.end(!mv||!!mv.stopped);
      }
      rep("entered", { frames: mv.frames, ms: mv.endT - mv.startT, s1ms: mv.s1Ms, s2ms: mv.s2Ms, heldMs: mv.heldMs, gap: gapOf(mv), ...(mv.stopped ? { stopped: mv.stopped } : {}) });   // VT: s1ms, s2ms, heldMs, stopped
      if (mv.stopped) return;
      if (DEMO) { const room = ROOMREF.room; if (room && room.demoBuild) room.demoBuild(); }
      return;
    }
    if (sig === "leave") {
      ROOMREF.preparing=false;
      ROOMREF.room?.inputs.discard();
      if (!SCR.hasApp) { SG.refused++; rep("refused", { why: "leave: no picture laid" }); holdOffSoon(); return; }
      const w0 = performance.now();   // app step 7: [ms waited before the move, the build reached a mark (null: none in flight), the GPU's answer in ms (-1: not in time)]
      const parked = BUILD_ON && PARK ? await within(PARK.then(() => true), LEAVE_WAIT_MS, false) : null;
      const quiet = BUILD_ON && HEAVY.size ? await within(Promise.allSettled([...HEAVY]).then(() => true), Math.max(0, LEAVE_WAIT_MS - (performance.now() - w0)), false) : null;   // VV
      const gpuMs = await gpuAnswer(Math.max(50, LEAVE_WAIT_MS - (performance.now() - w0)));
      const waited = [+(performance.now() - w0).toFixed(1), parked, gpuMs, quiet];
      let mv; try { mv = await SCR.play(true); } finally { holdOffSoon(); }   // app step 7: the build held until the move is over
      rep("left", { frames: mv.frames, ms: mv.endT - mv.startT, s2ms: mv.d2Ms, s1ms: mv.d1Ms, gap: gapOf(mv), waited, ...(mv.stopped ? { stopped: mv.stopped } : {}) });   // VT: the two stages' ms
      if (DEMO) { DEMOST.n++; DEMOST.laid = false; SQ = SQ.then(() => (screenMsg({ signal: "enter", app: DEMOST.n % 2 ? DEMOST.other : DEMOST.first }), null)); }
      return;
    }
    SG.refused++; rep("refused", { why: "unknown " + sig });
  };
  const p = SQ.then(job, job);
  SQ = p.catch((e) => rep("failed", { why: `${sig}: ` + String(e && e.message).slice(0, 300) }));
  return true;
}
const DEMOST = { first: String(PRM0.app || "day"), other: String(PRM0.app || "day") === "night" ? "day" : "night", n: 0, laid: false };   // VS: demo=1
// the way back (decision 6): a pointer down in the hit area, Escape (or any key with leaveon anykey) report 'ask leave' and reach
// nothing else; at t != 1 and during a move no pointer or key reaches the scene; in demo=1 a down or a key at t = 0 sends 'go'
const HELD = new Set();   // VS: pointers whose down was taken by the screen: their moves and up are not the scene's either
function screenGate(ev) {   // true: the event is the screen's and goes no further
  if (!SCR || ev.type === "resize") return false;
  const isDown = ev.type === "pointerdown", isKey = ev.type === "keydown", pid = ev.pointerId === undefined ? 1 : ev.pointerId;
  if (SCR.moving || SCR.t !== 1) {
    if (SCR.moving) SG.droppedMove++; else SG.droppedT++;
    if (isDown) HELD.add(pid);
    if (ev.type === "pointerup" || ev.type === "pointercancel") HELD.delete(pid);
    if (DEMO && !SCR.moving && SCR.t === 0 && DEMOST.laid && (isDown || isKey)) { DEMOST.laid = false; screenMsg({ signal: "go" }); }
    return true;
  }
  if (HELD.has(pid) && !isKey) { SG.droppedHit++; if (ev.type === "pointerup" || ev.type === "pointercancel") HELD.delete(pid); return true; }
  if (isDown && SCR.hasApp && SCR.inHit(ev.clientX, ev.clientY)) { HELD.add(pid); SG.askLeave++; rep("ask leave", { via: "pointer", x: +Number(ev.clientX).toFixed(2), y: +Number(ev.clientY).toFixed(2) }); if (DEMO) screenMsg({ signal: "leave" }); return true; }   // VS: demo=1: ask leave sends leave (decision 10; the first freeze lacked it, found by the demo run)
  if (isKey && SCR.hasApp && (ev.key === "Escape" || LEAVEON === "anykey")) { SG.askLeave++; SG.keysTaken++; rep("ask leave", { via: "key", key: String(ev.key).slice(0, 12) }); if (DEMO) screenMsg({ signal: "leave" }); return true; }   // VS: demo=1, the same
  return false;
}
if (SCREEN_ON) {
  const { createScreen } = await import("/live/vs_join/screen.mjs");
  SCR = await createScreen({
    doc: document, win: { w: window.innerWidth, h: window.innerHeight }, dpr: window.devicePixelRatio || 1, prm: PRM0, test: TEST, still: PRM0.still === "1",
    pageSec: screenSec, liveRoot: (cfg0.roots || {}).live,
    readJson: async (p) => JSON.parse(new TextDecoder().decode(await window.runner.read(p))),
    readLut: async () => { if (!LUTTAP.path) throw new Error("the inputs manifest names no view table"); return lutShared("glass", () => RD.read(LUTTAP.path)); },   // VT: shared
    placeRoom: (css, fw, fh) => { ROOMXF = css; ROOMFR = css ? [fw, fh] : null; for (const c of roomCanvases()) placeRoomXf(c); },   // VS-R2: fw, fh
    onWholeTable: TEST ? (buf) => { FRW.register(buf, 0); WHOLE.registered = true; WHOLE.bytes = buf.byteLength; } : null,   // VS: TEST ONLY: is the whole view table collected (VS6)
  });
}
if (SCR) fit();   // VU: a window sized again while the screen was being made
SCREEN_READY = true;   // VS: main's screen messages that came before the screen was made are taken now
for (const m of screenEarly.splice(0)) screenMsg(m);   // VS
function noteRoomState(m) {   // VS: the room's first state (its first picture, or its first form's)   // VT: no longer gates 'enter' or the glass
  if (!m) return;
  if (m.kind === "failed" && SCR && SCR.moving) SCR.stopMove("room failed");   // VT: a room failure during a move stops it
  if (ROOM_FIRST_NOTED) return;   // VT: was ROOM_FIRST_SEEN
  if (!((m.kind === "state" && ["rest", "still", "flat", "touch", "building"].includes(m.state)) || m.kind === "failed")) return;
  ROOM_FIRST_NOTED = true; SG.vt.roomFirstSeenT = +performance.now().toFixed(1);   // VT
  lutRoomFirst();   // VT
  startGlass();   // VT: if main never reached the inputs manifest
  const release = () => { ROOM_FIRST_SEEN = true; SG.vt.roomFirstT = +performance.now().toFixed(1); roomFirstOk(); };   // VT
  const hold = TEST && Number(PRM0.holdroom) > 0 ? Number(PRM0.holdroom) : 0;   // VT: TEST ONLY (VT4)
  if (hold) { SG.vt.holdroomMs = hold; setTimeout(release, hold); } else release();   // VT
}
var ROOM_FIRST_SEEN = false, ROOM_FIRST_NOTED = false;   // VS   // VT: NOTED (the room's own first state), SEEN (the screen told; later only under holdroom)
let GLASS_STARTED = false;   // VT
function startGlass() {   // VT: the glass made as soon as the view table's path is known (VS: after the room's first state)
  if (GLASS_STARTED) return;
  GLASS_STARTED = true;
  if (!SCR) { glassOk(); return; }
  SG.vt.glassStartT = +performance.now().toFixed(1);
  SCR.initGlass(null).then(() => rep("ready", { glassMode: SCR.S.glassMode || "none" }), (e) => rep("failed", { why: "glass: " + String(e && e.message).slice(0, 300) }))
    .then(() => { SG.vt.glassReadyT = +performance.now().toFixed(1); glassOk(); if (DEMO) screenMsg({ signal: "enter", app: DEMOST.first }); });   // VT: demo=1's first enter (VS: at the room's first state)
}
const isLutPath = (p) => !!LUTTAP.path && String(p).replace(/\\/g, "/") === LUTTAP.path;   // VT
function lutShared(who, readFn) {   // VT: the view table read once; the first asker starts the read, the second gets the same bytes and the host lets go
  if (LUTTAP.done || LUTTAP.by.has(who)) return readFn();
  if (!LUTTAP.p) LUTTAP.p = readFn();
  const p = LUTTAP.p;
  LUTTAP.by.add(who);
  if (SG.vt.lut.length < 20) SG.vt.lut.push({ who, n: LUTTAP.by.size, pageT: +performance.now().toFixed(1) });
  if (LUTTAP.by.size >= 2) { LUTTAP.p = null; LUTTAP.done = true; }
  return p;
}
function lutRead(p) { return SCR && isLutPath(p) ? lutShared("rest", () => RD.read(p)) : RD.read(p); }   // VT: with no screen (screen=0) the rest view reads alone
function lutRoomFirst() { if (LUTTAP.by.has("glass") && !LUTTAP.by.has("rest")) { LUTTAP.p = null; LUTTAP.done = true; } }   // VT: the rest view did not ask by the room's first state: the host's reference goes
const flags = { D: false, H: false };
const dline = document.getElementById("dline"), keysEl = document.getElementById("keys"), waitEl = document.getElementById("wait");
let recBatch = [], given = 0, dropped = 0, errors = 0;
function clk() { const L = window.vbLive; if (!L || L.clock0 === undefined || L.clock0 === null) return null; return { clock0: L.clock0, lastTickMs: L.lastMs, nowMs: performance.now() - L.clock0 }; }
function handle(ev) {
  if (TEST && SCR && SCR.moving && ev.type === "pointerdown") { const k = String(SCR.S.moves.length); const r = SG.mv[k] || (SG.mv[k] = { downs: 0, passed: 0, reverse: null }); r.downs++; ev.__vsMv = r; }   // VS-R2: TEST ONLY
  { const took = screenGate(ev); if (TEST && (ev.type === "pointerdown" || ev.type === "keydown") && SG.gate.length < 400) SG.gate.push({ type: ev.type, x: ev.clientX, y: ev.clientY, key: ev.key, t: SCR ? SCR.t : null, moving: SCR ? SCR.moving : null, screen: took, pageT: +performance.now().toFixed(1) }); if (ev.__vsMv && !took) ev.__vsMv.passed++; if (took) return; }   // VS-R2: passed, TEST ONLY   // VS: the way back and the move (ruling 20, decisions 5 and 6), before the shell; TEST ONLY: each down and key with whose it was
  if (!H.eventsDom) return;
  if (ev.type === "keydown" && !KEYS) return;   // VU: Escape was the screen's, above; no other key is the app's
  const c = clk();
  if (!c) { if (ev.type !== "resize") dropped++; return; }
  const out = shellEvent(SH, ev, c);
  for (const e of out) {
    try { window.vbLive.event(e); given++; if (H.record) recBatch.push(e); }
    catch (err) { errors++; window.vcHost.log({ shellError: String(err && err.message), ev: e }); }
    if (e.type === "key" && (e.key === "D" || e.key === "H")) { flags[e.key] = !flags[e.key]; dline.style.display = flags.D ? "block" : "none"; keysEl.style.display = flags.H ? "block" : "none"; }
  }
}
if (H.record) setInterval(() => { if (recBatch.length) { const b = recBatch; recBatch = []; window.vcHost.rec(b); } }, 250);
const hit = document.getElementById("hit");
const pev = (e) => ({ type: e.type, clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp, button: e.button, pointerId: e.pointerId, getCoalescedEvents: e.getCoalescedEvents ? () => e.getCoalescedEvents() : undefined });
if (!H.hidden) {
  hit.addEventListener("pointerdown", (e) => { e.preventDefault(); if (e.button === 0) { try { hit.setPointerCapture(e.pointerId); } catch {} } handle(pev(e)); });
  hit.addEventListener("pointermove", (e) => handle(pev(e)));
  hit.addEventListener("pointerup", (e) => handle(pev(e)));
  hit.addEventListener("pointercancel", (e) => handle(pev(e)));
  hit.addEventListener("pointerleave", (e) => handle(pev(e)));
  hit.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener("keydown", (e) => { if (!e.ctrlKey && !e.altKey && !e.metaKey) { if (KEYS && ["l", "L", "]", "[", "0", "s", "S", "d", "D", "h", "H"].includes(e.key)) e.preventDefault();   /* VU: KEYS */ handle({ type: "keydown", key: e.key, repeat: e.repeat, timeStamp: e.timeStamp }); } });
}
// ---- APP (2026-12-19, ADR 0090 question 39; the owner: "Yes, a hand"): THE POINTER'S SHAPE. With hand=1 the pointer is an open hand over
// what a press would take at that moment, and a closed one while a thing is held: a prop's moving part and a grip point of her stocking
// as the feed's own pick finds them (vbLive.hover: va_feed/va_pick.mjs over the props, the grips and the leg of the moment), her hair
// where it hangs at rest (the cells of pa_finger/span/depth_span.json that hold the hair and the cells beside them; the page reads that
// file once, at the first move over the scene that finds no prop and no grip). Asked 30 times a second at most, never while the screen
// moves, and only while the scene takes events. It sends the feed nothing and draws nothing. Without hand=1 nothing here runs: the
// pointer is the page's own, as before.
const HAND = !H.hidden && PRM0.hand === "1";
if (HAND) {
  const HS = { at: null, held: false, shape: "", last: -Infinity, timer: 0, foot: null, footAsked: false, footFails: 0 };
  const set = (s) => { if (s !== HS.shape) { HS.shape = s; hit.style.cursor = s; } };
  const overHair = (x, y) => {
    const F = HS.foot, i = Math.floor((x - F.x0) / F.cell), j = Math.floor((y - F.y0) / F.cell);
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) if (a >= 0 && a < F.nx && b >= 0 && b < F.ny && F.inside[b * F.nx + a]) return true;
    return false;
  };
  const askFoot = () => {
    if (HS.footAsked || HS.footFails >= 3) return;
    HS.footAsked = true;
    readJsonR("/live/pa_finger/span/depth_span.json").then(
      (ds) => { HS.foot = { x0: ds.x0, y0: ds.y0, cell: ds.cell, nx: ds.nx, ny: ds.ny, inside: Uint8Array.from(ds.inside, (v) => (v ? 1 : 0)) }; },
      () => { HS.footAsked = false; HS.footFails++; });
  };
  const thingAt = (cx, cy) => {
    const L = window.vbLive;
    if (!L || typeof L.hover !== "function" || !H.eventsDom || !clk() || (SCR && SCR.moving)) return null;
    const f = clientToFrame(SH.R, cx, cy);
    if (!f.inside) return null;
    let th = null;
    try { th = L.hover(f.x, f.y); } catch { th = null; }
    if (th !== "hair") return th;
    if (typeof L.hairAt === "function") return L.hairAt(f.x, f.y) ? "hair" : null;   // VW: the new ponytail says where it is now
    if (!HS.foot) { askFoot(); return null; }
    return overHair(f.x, f.y) ? "hair" : null;
  };
  const ask = () => { HS.timer = 0; HS.last = performance.now(); if (HS.held) return; set(HS.at && thingAt(HS.at[0], HS.at[1]) ? "grab" : ""); };
  const soon = () => { if (HS.timer) return; const d = 33 - (performance.now() - HS.last); if (d <= 0) ask(); else HS.timer = setTimeout(ask, d); };
  hit.addEventListener("pointermove", (e) => { HS.at = [e.clientX, e.clientY]; soon(); });
  hit.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; HS.at = [e.clientX, e.clientY]; if (thingAt(e.clientX, e.clientY)) { HS.held = true; set("grabbing"); } });
  const up = (e) => { HS.held = false; HS.at = e.type === "pointerup" ? [e.clientX, e.clientY] : null; soon(); };
  hit.addEventListener("pointerup", up);
  hit.addEventListener("pointercancel", up);
  hit.addEventListener("pointerleave", () => { if (!HS.held) { HS.at = null; set(""); } });
}
window.vcHost.onStats((s) => { if (waitEl && s.frames > 0) waitEl.style.display = "none"; if (flags.D) dline.textContent = `${s.fps.toFixed(1)} frames/s   memory ${(s.ws / 1024 ** 3).toFixed(2)} GiB`; });
async function play() {   // vc_host.mjs's play(), unchanged in what it gives
  const fs = await window.runner.form("live");
  if (!fs.ok) throw new Error("VI: --play: the touchable form is refused: " + fs.why);
  const J = await readJsonR("/live/" + H.play);
  const base = J.events.filter((e) => e.ms < H.playCut);
  const rounds = H.playAgain !== null && H.playAgain !== undefined && Number.isFinite(H.playAgain) ? [0, H.playAgain] : [0];
  const PCLK = TEST && PRM0.playclock === "page";   // VS-R2: TEST ONLY: the events on the page's own clock from here
  const p0 = performance.now();   // VS-R2
  if (!PCLK) while (!clk()) await new Promise((ok) => setTimeout(ok, 50));   // VS-R2: the wait is the scene clock's only
  window.vcHost.log({ play: H.play, events: base.length, rounds, cut: Number.isFinite(H.playCut) ? H.playCut : null, shell: SHELL_VERSION });
  let k = 0;
  for (const off of rounds) {
    for (const e of base) {
      const ms = e.ms + off;
      for (;;) { const nowMs = PCLK ? performance.now() - p0 : clk().nowMs; const d = ms - nowMs; if (d <= 0) break; await new Promise((ok) => setTimeout(ok, Math.min(d, 1000))); }   // VS-R2: PCLK
      const c = PCLK ? null : clk();   // VS-R2
      const ts = PCLK ? p0 + ms : c.clock0 + ms;   // VS-R2
      let ev;
      if (e.type === "key") ev = { type: "keydown", key: e.key, repeat: false, timeStamp: ts };
      else if (e.type === "leave") ev = { type: "pointerleave", timeStamp: ts, pointerId: 1 };
      else if (e.type === "cancel") ev = { type: "pointercancel", timeStamp: ts, pointerId: 1 };
      else {
        const hasXY = e.x !== undefined && e.x !== null;
        const q = hasXY ? frameToClient(SH.R, e.x, e.y) : null;
        ev = { type: e.type === "down" ? "pointerdown" : e.type === "up" ? "pointerup" : "pointermove", clientX: q ? q.cx : NaN, clientY: q ? q.cy : NaN, timeStamp: ts, button: e.type === "down" ? 0 : -1, pointerId: 1 };
        if (!hasXY && e.type === "up") ev.clientX = ev.clientY = -1e9;
      }
      handle(ev);
      k++;
    }
  }
  window.vcHost.log({ played: k, given, dropped, errors });
}
let countsAsked = 0;
const askCounts = () => { if (window.vbLive && window.vbLive.askCounts) { window.vbLive.askCounts(); countsAsked++; setTimeout(() => { const c = window.vbLive.counts; window.vcHost.counts({ asked: countsAsked, given, dropped, errors, c }); }, 1500); } };
setTimeout(() => { askCounts(); setInterval(askCounts, Math.max(10, H.countsEvery) * 1000); }, 60000);

async function main() {
  const cfg = cfg0;
  const t0 = performance.now();
  const backends = [];
  const backendsGone = { n: 0, errors: 0 };   // VJ-R2: test=0: lost backends taken out of the list (counted)
  const report = { ok: false, backend: cfg.backend, test: cfg.test, params: cfg.params, pageStart: new Date().toISOString() };
  let be = null;
  try {
    // the forms: the page's own (rest) first, then the ones below it; the highest offered goes to the room
    let offered = null;
    const fs0 = await window.runner.form(cfg.form);
    report.forms = { asked: cfg.form, state: fs0, tried: [] };
    if (fs0.ok) offered = cfg.form;
    else for (const f of FORMS.slice(0, FORMS.indexOf(cfg.form)).reverse()) { const s = await window.runner.form(f); report.forms.tried.push({ f, ok: s.ok, why: s.why || null }); if (s.ok) { offered = f; break; } }
    report.forms.offered = offered;
    const man = await readJsonR(cfg.roots.live + "/vb_live/tools/inputs.json").catch(() => null);
    cfg.inputs = {};
    if (man) for (const [k, v] of Object.entries(man.inputs || man)) if (typeof v === "string") cfg.inputs[k] = normPath(cfg.roots.live + "/vb_live/tools/" + v).replace(/\//g, "\\");
    LUTTAP.path = String(cfg.inputs.lut || normPath(cfg.roots.live + "/da_frame/view/lut_N129.npy")).replace(/\\/g, "/");   // VS: the view table's path, for the glass's part   // step 6 (2026-12-18): with no inputs list (the picture-only form's data hold none: its read is refused) the table is where the list names it, the flat form's own default (ve_core.mjs); the glass failed there, and the screen with it
    startGlass();   // VT: the glass is made now, beside the room's own start
    if (offered === "rest" || offered === "live") {   // the flat form needs no device
      try { be = await createBackend(cfg.backend, { gpu: cfg.gpu, validate: cfg.params.validate !== "0", form: "rest" }); backends.push(be); if (be.raw && be.raw.device) { const dv = be.raw.device; HOLDDEV.d = dv; dv.lost.then(() => { if (HOLDDEV.d === dv) HOLDDEV.d = null; }); }   /* app step 7: the device asked before the way back */ }   // VK: form rest (VK3)
      catch (e) { report.backendError = String(e && e.message); offered = (await window.runner.form("flat")).ok ? "flat" : null; report.forms.offered = offered; }
    }
    statusEl.textContent = `${offered} ready`;


    const inputs=entryCache();
    const manual=MANUAL && cfg.params.stage==="rest" &&
      cfg.params.events==="dom" && cfg.params.ticks==="clock" &&
      cfg.params.still!=="1" && (offered==="rest" || offered==="live");
    const manualEarly=manual && cfg.params.directentry!=="0";
    let requested=false;
    const gate=manualEntry({
      eligible:()=>manualEarly && (PHASE==="rest"||PHASE==="start"),
      ready:()=>!!roomSignal && PHASE==="rest",
      verify:()=>cfg.params.earlycheck!=="0" && cfg.params.concurrent!=="0" ?
        window.runner.form?.("live") : null,
      build:()=>{requested=true;roomSignal({signal:"build"});},
      stop:()=>{if(PHASE==="building")roomSignal({signal:"letgo"});}
    });
    const room = {
      inputs, early:manualEarly, gate,position:()=>SCR?.t??1,
      prepare:()=>{
        requested=false;
        if(manualEarly){
          gate.begin();
          return;
        }
        // A second visit can reuse the live iframe. Do not allocate another
        // 186 MiB of staged inputs while building, live, flat or held still.
        if (MANUAL && (PHASE==="start"||PHASE==="rest") &&
            (offered==="rest"||offered==="live")) inputs.begin(cfg,window.runner);
      },
      form: offered, test: TEST,
      send: (m) => {
        if (m.kind==="failed" || ["touch","failed","fallback","letgo","still","flat"].includes(m.state)) {
          ROOMREF.preparing=false;
          inputs.discard();
        }
        noteBuild(m); noteRoomState(m);
        if(m.state==="rest" && gate.active())queueMicrotask(gate.ask);
        return VR.send(m); },   // VS: noteRoomState
      screen: (m) => screenMsg(m), screenStill: (on) => { if (SCR) SCR.setStill(on); }, demoBuild: () => { if(!requested && roomSignal && PHASE==="rest")roomSignal({signal:"build"}); },   // VS
      pause: (s) => holdAsk(s),   // app step 7
      heavy: (p) => { HEAVY.add(p); const off = () => HEAVY.delete(p); p.then(off, off); },   // VV
      buildDevice: (d) => { HOLDDEV.live = d; },   // VV
      onSignal: (cb) => { roomSignal = cb; for (const m of early.filter((x) => x.kind !== "dw-gone")) cb(m); },
      onDwGone: (cb) => { dwGoneCb = cb; for (const m of early.filter((x) => x.kind === "dw-gone")) cb(m); },
      phase: (p) => { PHASE = String(p); if (waitEl && PHASE !== "start") waitEl.style.display = "none"; },   // VW: the study window's line "loading the room" goes when the room is there
      longTasks: () => LT,
      counts: (o) => window.vcHost.counts({ room: o, writesRefused, refusedShapes: Object.fromEntries(refusedShapes), given, dropped, errors, longTasks: LT }),   // VR: refusedShapes
      test: (what) => (TEST ? VR.send({ kind: "test", what }) : Promise.resolve(false)),
      reader: RD,
      liveFrame: { isTestFile, roots: cfg.roots || {}, kind: cfg.backend, gpu: cfg.gpu, validate: cfg.params.validate !== "0", fit: (c) => fitOne(c),   // VJ-R2: what a touchable scene's frame needs
        adopt: (b) => { backends.push(b); if (!TEST) b.raw.device.lost.then(() => { const i = backends.indexOf(b); if (i >= 0) { backendsGone.n++; backendsGone.errors += b.errors.length; backends.splice(i, 1); } }); } },   // VJ-R2
    };
    const ctx = {
      be, backendKind: cfg.backend, params: cfg.params || {}, inputs: cfg.inputs || {}, room,
      async createBackend(kind = cfg.backend, opts = {}) { const b = await createBackend(kind, { gpu: cfg.gpu, validate: cfg.params.validate !== "0", ...opts }); backends.push(b); if (!TEST) b.raw.device.lost.then(() => { const i = backends.indexOf(b); if (i >= 0) { backendsGone.n++; backendsGone.errors += b.errors.length; backends.splice(i, 1); } }); return b; },   // VJ-R2: test=0: a lost backend leaves the list
      async readNpy(nameOrPath) { const p = (cfg.inputs || {})[nameOrPath] || nameOrPath; return parseNpy(await window.runner.read(p)); },
      async writeNpy(rel, npy) { return window.runner.write(rel, buildNpy(npy)); },
      async writeJson(rel, obj) { return window.runner.write(rel, JSON.stringify(obj, null, 1)); },
      sha256,
      log: (m) => window.runner.log(m),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    if (H.play) play().catch((e) => window.vcHost.log({ playError: String(e && e.stack) }));
    globalThis.VF_ROOTS = Object.freeze({ ...(cfg.roots || {}) });
    ROOMREF.room = room;
    if (ROOMREF.preparing) room.prepare();   // VS
    const mod = await import(cfg.testUrl);
    const tt = performance.now();
    report.result = await mod.default(ctx);
    report.testMs = +(performance.now() - tt).toFixed(1);
    for (const b of backends) { try { if (!b.lossEvents.length) await b.finish(); } catch (e) { pageErrors.push({ source: "finish", message: String(e) }); } }
    report.ok = !report.result || report.result.vjFailed !== true;
  } catch (e) {
    report.error = String(e && e.stack ? e.stack : e);
    noteRoomState({ kind: "failed" });   // VT: a failure stops a move and lets 'enter' and the glass go on
    VR.send({ kind: "failed", why: report.error.slice(0, 400) });
  }
  report.backends = backends.map((b) => b.summary());
  report.validationErrors = backends.reduce((a, b) => a + b.errors.length, 0);
  report.pageErrors = pageErrors;
  report.pageMs = +(performance.now() - t0).toFixed(1);
  report.vcShell = { given, dropped, errors };
  report.vjHost = { longTasks: LT, writesRefused };
  if (TEST) report.screen = SCR ? { version: SCR.S.version, moveVersion: SCR.S.moveVersion, state: SCR.state(), moves: SCR.S.moves, memory: SCR.memory(), glass: SCR.S.glass || null, table: SCR.S.table || null, counts: SG, log: SCR.S.log, deskBuilds: SCR.S.deskBuilds || [], lastAppBuild: SCR.S.lastAppBuild || null, hit: SCR.hitQuad(), win: SCR.S.win, dpr: SCR.S.dpr, whole: WHOLE } : { made: false };   // VS
  statusEl.textContent = report.ok ? "done" : "error";
  if (TEST) await window.runner.report(JSON.parse(JSON.stringify(report)));
  else if (report.ok) VR.send({ kind: "closed" });   // test=0: the room ended by 'close'; a failure stays up, drawing nothing, until main ends the run
}

main().catch(async (e) => {
  try { VR.send({ kind: "failed", why: String(e && e.stack ? e.stack : e).slice(0, 400) }); if (TEST) await window.runner.report({ ok: false, error: String(e && e.stack ? e.stack : e), pageErrors }); } catch {}
});
