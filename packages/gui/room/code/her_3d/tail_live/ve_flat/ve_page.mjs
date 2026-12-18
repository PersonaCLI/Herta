// VE: the page. A 2D canvas (2048 x 1152, scaled by CSS to the window) showing the rest picture made by the worker
// (ve_worker.mjs over ve_core.mjs). The main thread only puts each frame's changed rectangle on the canvas. Nothing is touchable:
// no pointer or key handler. URL switches: tod=HH:MM:SS (start time; default the machine's local time), todrate=<n> (the day n
// times real time; 1 default; 0 freezes the day), stats=1 (a text overlay), hold=<s> (VE2), slice=<ms> (VE3: a change of the day's
// light is drawn a band of rows a beat, each band given that many milliseconds, so the clock never stands still; 0 = off).
// window.veFlat = { ready, stats, sha256OfPicture(), sha256OfWorkerPicture(), error }
// VI (unit VI, 2026-12-14): a changed copy (the bundle's; sha256 in vi_read/code/manifest.json "vi.changed"). The page takes its
// reader (window.runner when a host built one, else its own: the port main hands it through the preload), opens the picture-only
// form (the data worker checks its files; refused: the error is shown and the worker is not started) and gives the worker a reader
// port of its own in the worker's first message. Nothing else changed. Marked VI.
import { localTod, sha256Hex, W, H } from "./ve_core.mjs";
import { pageReader } from "../vi_reader/reader.mjs";   // VI
const RD = window.runner && window.runner.channel ? window.runner : await pageReader();   // VI
const FORM = await RD.form("flat");   // VI

const prm = new URLSearchParams(location.search);
const tod = prm.get("tod") || localTod(new Date());   // the machine's time read ONCE (the window's tod=<machine time>, events=dom)
const rate = prm.has("todrate") ? Number(prm.get("todrate")) : 1;
const showStats = prm.get("stats") === "1";
const hold = prm.has("hold") ? Number(prm.get("hold")) : 0;   // VE2: hold=<seconds> the day's light is held between full pictures (0 = the rest tier exactly)
if (!(hold >= 0) || !Number.isFinite(hold)) throw new Error("VE: hold=<seconds, 0 or more>");   // VE2
const slice = prm.has("slice") ? Number(prm.get("slice")) : 0;   // VE3: slice=<milliseconds a beat gives to a band of the full picture> (0 = whole remakes, the rest tier exactly)
if (!(slice >= 0) || !Number.isFinite(slice)) throw new Error("VE: slice=<milliseconds, 0 or more>");   // VE3
const clockDir = prm.get("clockdir") || "wd_shadow";   // VE4: clockdir=wd_shadow reads the clock's bake with the larger crop (the pendulum's shadow under the clock)   // VE6: now the default (clockdir=wb_clock: the tier as it was, the shadow cut under the bob)
if (!["wb_clock", "wd_shadow"].includes(clockDir)) throw new Error("VE: clockdir=wb_clock or wd_shadow");   // VE4
const canvas = document.getElementById("ve");
canvas.width = W; canvas.height = H;
const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });   // a plain 2D context (software-friendly)
const overlay = document.getElementById("stats");
overlay.style.display = showStats ? "block" : "none";

const stats = { tod, rate, hold, slice, clockDir, frames: 0, drawn: 0, lastRemakeMs: null, lastPatchMs: null, lastPutMs: null, setupMs: null, day: null, remakes: 0, sweeps: 0, sweepFrames: 0, lastSweepMs: null, lastSliceMs: null, maxFrameMs: 0 };   // VE3: slice, remakes, sweeps, sweepFrames, lastSweepMs, lastSliceMs, maxFrameMs (the worker's)
let readyResolve;
const veFlat = {
  ready: false, error: null, stats,
  whenReady: new Promise((ok) => { readyResolve = ok; }),
  // sha256 of the shown canvas's R G B bytes (as the rest tier hashes its picture)
  async sha256OfPicture() {
    const d = ctx.getImageData(0, 0, W, H).data, rgb = new Uint8Array(W * H * 3);
    for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; }
    return sha256Hex(rgb);
  },
  // sha256 of the worker's picture (the same bytes, before the canvas)
  sha256OfWorkerPicture() { return new Promise((ok) => { shaWait.push(ok); worker.postMessage({ type: "sha" }); }); },
};
window.veFlat = veFlat;
const shaWait = [];

const worker = new Worker(new URL("./ve_worker.mjs", import.meta.url), { type: "module" });
let busy = false, t0 = null;
const fmt = (x) => (x === null || x === undefined ? "-" : String(x));
const paintStats = () => {
  if (!showStats) return;
  const d = stats.day;
  overlay.textContent = `tod ${tod} x${rate} hold ${hold} s  slice ${slice} ms  frames ${stats.frames}  drawn ${stats.drawn}\nremake ${fmt(stats.lastRemakeMs)} ms  patch ${fmt(stats.lastPatchMs)} ms  put ${fmt(stats.lastPutMs)} ms  setup ${fmt(stats.setupMs)} ms` +
    (slice > 0 ? `\nsweeps ${stats.sweeps}  last ${fmt(stats.lastSweepMs)} ms  band ${fmt(stats.lastSliceMs)} ms  longest frame ${fmt(stats.maxFrameMs)} ms` : "") +   // VE3
    (d ? `\nday ${d.sec} s  lamp ${(+d.lam).toFixed(3)}  clock m${d.clk ? d.clk.m : "-"} h${d.clk ? d.clk.h : "-"} p${d.clk ? d.clk.p : "-"}` : "");
};
const beat = () => {
  if (veFlat.error) return;
  if (!busy) {   // a beat while the worker is busy is skipped (a late beat is not made up)
    const now = performance.now();
    if (t0 === null) t0 = now;
    busy = true;
    worker.postMessage({ type: "tick", ms: now - t0 });
  }
  requestAnimationFrame(beat);
};
worker.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === "ready") { stats.setupMs = m.stats.setupMs; paintStats(); requestAnimationFrame(beat); }
  else if (m.type === "frame") {
    if (m.parts.length) {   // VE3: parts (was one rect)
      const t = performance.now();
      for (const q of m.parts) ctx.putImageData(new ImageData(q.rgba, q.rect.w, q.rect.h), q.rect.x, q.rect.y);
      stats.lastPutMs = +(performance.now() - t).toFixed(2);
      stats.drawn++;
    }
    stats.frames++; stats.lastRemakeMs = m.stats.lastRemakeMs; stats.lastPatchMs = m.stats.lastPatchMs; stats.day = m.row;
    stats.remakes = m.stats.remakes; stats.sweeps = m.stats.sweeps; stats.sweepFrames = m.stats.sweepFrames; stats.lastSweepMs = m.stats.lastSweepMs; stats.lastSliceMs = m.stats.lastSliceMs; stats.maxFrameMs = m.stats.maxFrameMs;   // VE3
    busy = false;
    if (!veFlat.ready) { veFlat.ready = true; readyResolve(); }
    paintStats();
  } else if (m.type === "sha") { const ok = shaWait.shift(); if (ok) ok(m.hex); }
  else if (m.type === "error") { veFlat.error = m.message; overlay.style.display = "block"; overlay.textContent = "VE error: " + m.message; }
};
worker.onerror = (e) => { veFlat.error = String(e.message || e); overlay.style.display = "block"; overlay.textContent = "VE worker error: " + veFlat.error; };
if (!FORM.ok) { veFlat.error = "VI: no form offered (the picture-only form, the lowest, is refused: " + FORM.why + ")"; overlay.style.display = "block"; overlay.textContent = veFlat.error; worker.terminate(); }   // VI
else { const rp = RD.channel("ve_worker"); worker.postMessage({ type: "init", tod, rate, hold, slice, clockDir, reader: rp }, [rp]); }   // VE4: clockDir   // VE2: hold   // VE3: slice   // VI: reader (the worker's own port, in its first message)
