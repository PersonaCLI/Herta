// VJ (unit VJ, 2026-12-16): THE PICTURE-ONLY FORM INSIDE THE ROOM (decision 7's lowest form): the room's own driver of VE's worker
// (ve_flat/ve_worker.mjs, unchanged), made from ve_flat/ve_page.mjs (which is tied to its own document and URL). Own code, every line VJ.
//   const F = await createFlat({ runner, parent, tod, rate, hold, slice, clockDir, readyMs })
//     the flat form opened (runner.form("flat"): the data worker checks its files), a 2D canvas added to parent, the worker given its
//     own reader port (runner.channel) in its first message; resolves once the first picture is put, throws if the form is refused,
//     the worker reports an error or no picture comes within readyMs.
//   F.frames, F.drawn, F.error, F.canvas, F.stop() (the worker ended, the canvas removed), F.sha256() (the picture's RGB sha256)
//   Beats: one tick at a time (a beat while the worker is busy is skipped), every 1000/60 ms by setTimeout (a hidden window gives no
//   animation frames). No list grows: the counters are numbers.
import { W, H, sha256Hex } from "../ve_flat/ve_core.mjs";

export const VJ_FLAT_VERSION = "vj-flat-1";
export async function createFlat({ runner, parent, tod, rate = 0, hold = 0, slice = 0, clockDir = "wd_shadow", readyMs = 60000 }) {
  const fs = await runner.form("flat");
  if (!fs.ok) throw new Error("VJ flat: the picture-only form is refused: " + fs.why);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  parent.appendChild(canvas);
  const c2 = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  const worker = new Worker(new URL("../ve_flat/ve_worker.mjs", import.meta.url), { type: "module" });
  const F = { version: VJ_FLAT_VERSION, frames: 0, drawn: 0, error: null, ready: false, canvas, stopped: false, maxFrameMs: 0 };
  let busy = false, t0 = null, timer = null, readyOk = null, readyNo = null;
  const ready = new Promise((ok, no) => { readyOk = ok; readyNo = no; });
  const beat = () => {
    timer = null;
    if (F.error || F.stopped) return;
    if (!busy) { const now = performance.now(); if (t0 === null) t0 = now; busy = true; worker.postMessage({ type: "tick", ms: now - t0 }); }
    timer = setTimeout(beat, 1000 / 60);
  };
  let shaWait = null;
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === "ready") beat();
    else if (m.type === "frame") {
      if (m.parts.length) { for (const q of m.parts) c2.putImageData(new ImageData(q.rgba, q.rect.w, q.rect.h), q.rect.x, q.rect.y); F.drawn++; }
      F.frames++; busy = false; F.maxFrameMs = m.stats && m.stats.maxFrameMs ? m.stats.maxFrameMs : F.maxFrameMs;
      if (!F.ready) { F.ready = true; readyOk(F); }
    } else if (m.type === "sha") { if (shaWait) { const ok = shaWait; shaWait = null; ok(m.hex); } }
    else if (m.type === "error") { F.error = String(m.message); readyNo(new Error("VJ flat: " + F.error)); }
  };
  worker.onerror = (e) => { F.error = String(e.message || e); readyNo(new Error("VJ flat: worker error " + F.error)); };
  F.stop = () => { F.stopped = true; if (timer) clearTimeout(timer); try { worker.terminate(); } catch {} if (canvas.parentNode) canvas.parentNode.removeChild(canvas); };
  F.sha256 = async () => { const d = c2.getImageData(0, 0, W, H).data, rgb = new Uint8Array(W * H * 3); for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; } return sha256Hex(rgb); };
  const rp = runner.channel("ve_worker");
  worker.postMessage({ type: "init", tod, rate, hold, slice, clockDir, reader: rp }, [rp]);
  const tm = setTimeout(() => readyNo(new Error(`VJ flat: no picture within ${readyMs} ms`)), readyMs);
  try { await ready; } catch (e) { F.stop(); throw e; } finally { clearTimeout(tm); }
  return F;
}
