// VJ (unit VJ, 2026-12-16): THE PICTURE-ONLY FORM INSIDE THE ROOM (decision 7's lowest form): the room's own driver of VE's worker
// (ve_flat/ve_worker.mjs, unchanged), made from ve_flat/ve_page.mjs (which is tied to its own document and URL). Own code, every line VJ.
//   const F = await createFlat({ runner, parent, tod, rate, hold, slice, clockDir, readyMs })
//     the flat form opened (runner.form("flat"): the data worker checks its files), a 2D canvas added to parent, the worker given its
//     own reader port (runner.channel) in its first message; resolves once the first picture is put, throws if the form is refused,
//     the worker reports an error or no picture comes within readyMs.
//   VU (2026-12-20): still (the form starts in still mode) and F.setStill(on): in still mode one picture is asked for at each minute
//   of the day (the worker's frame with still: the hands on the minute, the pendulum held, the light made whole), nothing between;
//   onError(e): called once when the worker fails AFTER the first picture (before it, createFlat throws as it did).
//   F.frames, F.drawn, F.error, F.canvas, F.stop() (the worker ended, the canvas removed), F.sha256() (the picture's RGB sha256)
//   Beats: one tick at a time (a beat while the worker is busy is skipped), every 1000/60 ms by setTimeout (a hidden window gives no
//   animation frames). No list grows: the counters are numbers.
import { W, H, sha256Hex } from "../ve_flat/ve_core.mjs";

export const VJ_FLAT_VERSION = "vj-flat-1";
export async function createFlat({ runner, parent, tod, rate = 0, hold = 0, slice = 0, clockDir = "wd_shadow", readyMs = 60000, still = false, onError = null }) {   // VU: still, onError
  const fs = await runner.form("flat");
  if (!fs.ok) throw new Error("VJ flat: the picture-only form is refused: " + fs.why);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  parent.appendChild(canvas);
  const c2 = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const worker = new Worker(new URL("../ve_flat/ve_worker.mjs", import.meta.url), { type: "module" });
  const F = { version: VJ_FLAT_VERSION, frames: 0, drawn: 0, error: null, ready: false, canvas, stopped: false, maxFrameMs: 0, still: !!still };   // VU: still
  let busy = false, t0 = null, timer = null, readyOk = null, readyNo = null;
  const ready = new Promise((ok, no) => { readyOk = ok; readyNo = no; });
  let inStill = false;   // VU: the tick in flight was asked as a still one
  const fail = (msg) => {   // VU: one error: before the first picture createFlat throws; after it the room is told (it stood on its last picture, and nothing said so)
    if (F.error) return;
    F.error = msg;
    if (timer) { clearTimeout(timer); timer = null; }
    if (!F.ready) readyNo(new Error("VJ flat: " + msg));
    else if (onError && !F.stopped) { try { onError(new Error("VJ flat: " + msg)); } catch {} }
  };
  const beat = () => {
    timer = null;
    if (F.error || F.stopped) return;
    if (!busy) { const now = performance.now(); if (t0 === null) t0 = now; busy = true; inStill = F.still; worker.postMessage({ type: "tick", ms: now - t0, still: inStill }); }   // VU: still
    if (!F.still) timer = setTimeout(beat, 1000 / 60);   // VU: in still mode the next beat is set when the picture comes back (below)
  };
  let shaWait = null;
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === "ready") beat();
    else if (m.type === "frame") {
      if (m.parts.length) { for (const q of m.parts) c2.putImageData(new ImageData(q.rgba, q.rect.w, q.rect.h), q.rect.x, q.rect.y); F.drawn++; }
      F.frames++; busy = false; F.maxFrameMs = m.stats && m.stats.maxFrameMs ? m.stats.maxFrameMs : F.maxFrameMs;
      if (!F.ready) { F.ready = true; readyOk(F); }
      if (F.still && !F.stopped && !F.error && timer === null) {   // VU: still: the next picture at the day's next minute; at once when the tick that came back was not a still one
        const sec = m.row && Number.isFinite(m.row.sec) ? m.row.sec : 0;
        timer = setTimeout(beat, inStill ? Math.max(50, (60 - (sec % 60)) * 1000 + 5) : 0);
      }
    } else if (m.type === "sha") { if (shaWait) { const ok = shaWait; shaWait = null; ok(m.hex); } }
    else if (m.type === "error") fail(String(m.message));   // VU: fail (was: F.error set and a promise already settled rejected)
  };
  worker.onerror = (e) => fail("worker error " + String(e.message || e));   // VU: fail
  worker.onmessageerror = () => fail("a message of the worker could not be read");   // VU
  F.setStill = (on) => {   // VU: into still mode a still picture is asked for at once; out of it the beats start again
    on = !!on;
    if (on === F.still) return;
    F.still = on;
    if (timer) { clearTimeout(timer); timer = null; }
    if (F.ready && !F.stopped && !F.error) timer = setTimeout(beat, 0);
  };
  F.stop = () => { F.stopped = true; if (timer) clearTimeout(timer); try { worker.terminate(); } catch {} if (canvas.parentNode) canvas.parentNode.removeChild(canvas); };
  F.sha256 = async () => { const d = c2.getImageData(0, 0, W, H).data, rgb = new Uint8Array(W * H * 3); for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; } return sha256Hex(rgb); };
  const rp = runner.channel("ve_worker");
  worker.postMessage({ type: "init", tod, rate, hold, slice, clockDir, reader: rp }, [rp]);
  const tm = setTimeout(() => readyNo(new Error(`VJ flat: no picture within ${readyMs} ms`)), readyMs);
  try { await ready; } catch (e) { F.stop(); throw e; } finally { clearTimeout(tm); }
  return F;
}
