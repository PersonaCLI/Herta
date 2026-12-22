// VJ-R2 (unit VJ, repair round 2026-12-16; APP_PAGE_PLAN.md part VJ, gate VJ2): THE TOUCHABLE SCENE'S FRAME, the script of room_live.html.
// Own code, every line VJ-R2. Why: the renderer's WebGPU client keeps, for the life of the realm that asked for the device, a shared
// memory section the size of each largest upload it has carried (the repair's diagnosis: the live module's 237,118,464 B and
// 107,090,856 B writeBuffer calls left 239.1 MB and 109.1 MB sections mapped in the renderer AND the GPU process after the let-go, VJ2's
// +870 MB of working set). A same-origin iframe has a realm, and a WebGPU client, of its own; removing it releases them (probe
// VJR_X4_high: 240 MB written in an iframe's realm left both processes with the iframe). So room.mjs builds each touchable scene in one
// of these frames and removes the frame at the let-go.
// What runs here: the live module (vd_stage/vd_hair.mjs, imported in THIS realm, so its module instances go with the frame), its
// device (createBackend of /s2/engine/gpu/lib/backend.mjs, in this realm), and its reader (vi_reader/reader.mjs's makeReader on a port the
// room's page asked the data worker for (runner.channel("live")) and moved into this realm by postMessage, so every array read is this
// realm's). Writes, logs and test files go through the room's page's window.runner, as before. window.vbLive set here is handed to the
// room's page (o.setVbLive), whose shell reads it.
// The room's page calls window.vjLiveFrame.open(o) once, then .liveFn() and, at the let-go, .close().
import { createBackend } from "/s2/engine/gpu/lib/backend.mjs";
import { parseNpy, buildNpy } from "/s2/engine/gpu/lib/npy.mjs";
import { makeReader } from "/live/vi_reader/reader.mjs";
import { vkRecEnable, vkRecFlush, vkSetParams } from "/live/vk_ready/vk_gpu.mjs";   // VK: the VK1 recorder (test=1 and vkrec=1 only)

export const VJ_LIVE_FRAME_VERSION = "vj-live-frame-1";
const portP = new Promise((ok) => {
  const on = (e) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    if (!e.data || e.data.kind !== "vj-live-port" || !e.ports || !e.ports[0]) return;
    window.removeEventListener("message", on);
    ok(e.ports[0]);
  };
  window.addEventListener("message", on);
});
async function sha256(typed) {
  const bytes = typed instanceof Uint8Array ? typed : new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let IR = null;
window.vjLiveFrame = Object.freeze({
  version: VJ_LIVE_FRAME_VERSION,
  async open(o) {
    const port = await portP;
    IR = makeReader(port, "live");
    const PR = o.runner;
    window.runner = Object.freeze({
      config: () => PR.config(),
      write: (rel, data) => PR.write(rel, data),
      log: (m) => PR.log(m),
      report: (r) => PR.report(r),
      read: async (p)=>{
        if(o.isTestFile(p))return new Uint8Array(await PR.read(p));
        const staged=o.room?.inputs?.take(p);
        if(!staged)return IR.read(p);
        try{
          const a=await staged;
          return structuredClone(a,{transfer:[a.buffer]});
        }catch {return IR.read(p);}
      },
      readRange: (p, a, n) => IR.readRange(p, a, n),
      form: (f) => IR.form(f),
      channel: (n) => IR.channel(n),
      held: () => IR.held(),
      stats: () => IR.stats(),
    });
    globalThis.VF_ROOTS = Object.freeze({ ...(o.roots || {}) });
    vkSetParams(o.params || {});   // VK: this realm's device request (VK3)
    if (o.params && o.params.test === "1" && o.params.vkrec === "1") { const P = window.parent; P.__vkLiveN = (P.__vkLiveN || 0) + 1; vkRecEnable("live" + P.__vkLiveN, window.runner); }   // VK: this frame's realm, before its device and workers
    let cur;
    Object.defineProperty(window, "vbLive", { configurable: true, enumerable: true, get: () => cur, set: (v) => { cur = v; o.setVbLive(v); } });
    new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) if (n.nodeName === "CANVAS") o.fit(n); }).observe(document.body, { childList: true, subtree: true });
    const be = await createBackend(o.kind, { gpu: o.gpu, validate: o.validate, form: "live" });   // VK: form live (VK3)
    const ctx = {
      be, backendKind: o.kind, params: o.params, inputs: o.inputs || {}, room: o.room, vd: o.vd,
      async createBackend() { throw new Error("VJ live frame: the touchable scene has one backend"); },
      async readNpy(nameOrPath) { const p = (o.inputs || {})[nameOrPath] || nameOrPath; return parseNpy(await window.runner.read(p)); },
      noWrite: !(o.params && o.params.test === "1"), notWritten: 0,   // VR (step 7): under test=0 nothing the scene writes is kept, so nothing is built or asked
      async writeNpy(rel, npy) { if (this.noWrite) { this.notWritten++; return { path: null, bytes: 0, dropped: true }; } return window.runner.write(rel, buildNpy(npy)); },   // VR: noWrite
      async writeJson(rel, obj) { if (this.noWrite) { this.notWritten++; return { path: null, bytes: 0, dropped: true }; } return window.runner.write(rel, JSON.stringify(obj, null, 1)); },   // VR: noWrite
      sha256,
      log: (m) => window.runner.log(m),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    return { be, ctx, timeOrigin: performance.timeOrigin };
  },
  async liveFn(url) { return (await import(url)).default; },
  close(why) { try { vkRecFlush(); } catch {}   // VK
    if (IR) { try { IR.gone(why || "the touchable scene let go"); } catch {} IR = null; } },
});
