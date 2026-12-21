// VI (unit VI, 2026-12-14): a changed copy (the bundle's; sha256 in vi_read/code/manifest.json "vi.changed"). The files are read
// through the reader on a port of the worker's own, given in its FIRST message ("init", m.reader; the page made it with
// window.runner.channel or its reader's channel), at the same /live/ path; nothing else changed. Marked VI.
// VE: the page's worker (a module worker). A thin wrapper over ve_core.mjs's createSession: it reads the files over the page's
// own server (/live/ = tail_live), makes the picture, and per tick answers with the one rectangle that changed (its RGBA bytes
// transferred). No GPU, no OffscreenCanvas. Messages in: {type:"init", tod, rate} | {type:"tick", ms} | {type:"sha"}.
// Messages out: {type:"ready", stats} | {type:"frame", parts, stats, row} | {type:"sha", hex} | {type:"error", message}.
// VE3: parts = [{ rect, rgba }]: the rectangles to put, one on an ordinary frame, the band and the clock's apart during a sweep.
import "../vk_ready/vk_gpu.mjs";   // VK: the VK1 recorder in this worker's realm (first import)
import { createSession } from "./ve_core.mjs";
import { makeReader } from "../vi_reader/reader.mjs";   // VI

let se = null;
let RD = null;   // VI: the reader (set by the first message)
const read = async (p) => {
  if (!RD) throw new Error("VI: ve_worker has no reader (the first message gives its port)");   // VI
  const u = await RD.read("/live/" + p);   // VI: was fetch("/live/" + p)
  return u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u.buffer : u.slice().buffer;   // VI: an ArrayBuffer, as r.arrayBuffer() gave
};
const fail = (e) => postMessage({ type: "error", message: String((e && e.stack) || e) });

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      if (m.reader && !RD) RD = makeReader(m.reader, "ve_worker");   // VI: the port in the first message
      se = await createSession({ read, tod: m.tod, rate: m.rate, hold: m.hold || 0, slice: m.slice || 0, clockDir: m.clockDir || undefined });   // VE4: clockDir   // VE2: hold   // VE3: slice
      postMessage({ type: "ready", stats: se.stats, filesRead: se.F.filesRead });
    } else if (m.type === "tick") {
      const { row, parts } = se.step(m.ms, { still: m.still === true });   // VU: still (vj_flat.mjs's still mode)   // VE3: parts (was rect, rgba)
      const day = { sec: row.day.sec, lam: row.day.lam, clk: row.clk };
      postMessage({ type: "frame", parts, stats: se.stats, row: day }, parts.map((q) => q.rgba.buffer));   // VE3
    } else if (m.type === "sha") {
      postMessage({ type: "sha", hex: se ? se.sha256() : null });
    }
  } catch (e) { fail(e); }
};
