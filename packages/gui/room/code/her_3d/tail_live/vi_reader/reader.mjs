// VJ (unit VJ, 2026-12-16): a changed copy of VI's (vi_read/code, sha256 in vj_page/code/manifest.json "vj.changed"): gone(why) added: when main
// tells the page that the data worker is gone, every waiting read fails and every later read is refused at once (pending reads fail).
// Marked VJ.
// VI (unit VI, 2026-12-14; ADR 0090 build step 2, decision 5): THE READER. Every data file the engine reads comes over a message
// port from the data worker (the host's utility process, vi_read/app/dataworker.mjs); the program's main process never relays a byte.
// Code (modules, shaders, warm.json) is NOT read here: it stays a fetch / import on the scheme.
//   in the page:    const R = await pageReader();   the port main hands the page through the preload (window.postMessage to the page's
//                   own origin, taken only when event.source === window), asked for once by window.viBridge.wantPort()
//   in a worker:    const R = makeReader(port, "<name>")   the port the page gave it in its FIRST message (R.channel() in the page)
// R.read(path)            -> Uint8Array, the whole file
// R.readRange(path, o, n) -> Uint8Array, n bytes at offset o (fewer at the file's end)
// R.form(name)            -> { ok, form, ms, failed? }   flat | rest | live: the data worker checks every stored data file of that form
//                            (and of every form below it) against the manifest's SHA-256 before it serves any file of it
// R.channel(name)         -> MessagePort: a new channel to the data worker (the other end is sent to it over this port); give it to a
//                            worker in its first message
// R.held(), R.stats()     -> the data worker's held list / its counts (measurement)
// A path may be a manifest path (her_3d/..., stage2/..., combined1/...), a URL root form (/live/, /h3/, /s2/, /c1/, also as
// gpurun://h/live/...) or an absolute path built from globalThis.VF_ROOTS; the data worker maps it to one manifest path or refuses it.
export const VI_READER_VERSION = "vi-reader-1";

export function makeReader(port, who) {
  let nextId = 0;
  const waiting = new Map();
  port.onmessage = (e) => {
    const m = e.data;
    if (!m || typeof m.id !== "number") return;
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.ok(m); else w.no(new Error(`VI reader (${who}): ${m.error}`));
  };
  let goneWhy = null;   // VJ: set by gone(): every waiting read fails, and every later one at once
  const ask = (msg) => new Promise((ok, no) => { if (goneWhy) { no(new Error(`VI reader (${who}): ${goneWhy}`)); return; } const id = ++nextId; waiting.set(id, { ok, no }); port.postMessage({ ...msg, id, who }); });   // VJ: refused once gone
  const asU8 = (buf) => (buf instanceof Uint8Array ? buf : new Uint8Array(buf));
  return Object.freeze({
    version: VI_READER_VERSION,
    async read(p) { const m = await ask({ kind: "read", path: String(p) }); return asU8(m.buf); },
    async readRange(p, o, n) { const m = await ask({ kind: "range", path: String(p), o: Number(o), n: Number(n) }); return asU8(m.buf); },
    async form(name) { const m = await ask({ kind: "form", form: String(name) }); return m.state; },
    channel(name) { const ch = new MessageChannel(); port.postMessage({ kind: "chan", name: String(name || "worker"), from: who }, [ch.port2]); return ch.port1; },
    async held() { return (await ask({ kind: "held" })).held; },
    async release() { return (await ask({ kind: "release" })).released; },   // VJ-R2: the page's let-go: the worker lets go of what it held for range reads
    async stats() { return (await ask({ kind: "stats" })).stats; },
    gone(why) { goneWhy = String(why || "the data worker is gone"); for (const w of waiting.values()) w.no(new Error(`VI reader (${who}): ${goneWhy}`)); const n = waiting.size; waiting.clear(); try { port.close(); } catch {} return n; },   // VJ: main told the page the data worker is gone (decision 7): pending reads fail
    get isGone() { return goneWhy !== null; },   // VJ
  });
}

let pagePromise = null;
export function pageReader() {
  if (pagePromise) return pagePromise;
  pagePromise = new Promise((ok, no) => {
    if (typeof window === "undefined" || !window.viBridge) { no(new Error("VI reader: no window.viBridge (not in VI's program)")); return; }
    const onMsg = (e) => {
      if (e.source !== window || e.origin !== window.location.origin) return;   // decision 5: the page's own window, its own origin
      if (!e.data || e.data.kind !== "vi-port" || !e.ports || !e.ports[0]) return;
      window.removeEventListener("message", onMsg);
      ok(makeReader(e.ports[0], "page"));
    };
    window.addEventListener("message", onMsg);
    window.viBridge.wantPort().then((r) => { if (!r || !r.ok) { window.removeEventListener("message", onMsg); no(new Error("VI reader: main gave no port: " + JSON.stringify(r))); } }, no);
  });
  return pagePromise;
}
