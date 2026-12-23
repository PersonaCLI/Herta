// VD2 (unit VD, part 3, 2026-12-13, the orchestrator's own): THE WARM-UP. Two halves, both used only by vd_page.mjs.
//   recordPipelines(device)        a measuring run only (--param warm=save, stage=all): the device's own create calls are wrapped on the
//                                  object, and every shader module, bind group layout, pipeline layout and pipeline the live module asks
//                                  for is noted. manifest() gives them as JSON (the WGSL, the descriptors, no GPU object).
//   warmPipelines(device, man)     staging (--param prewarm=1): on a device of its own, the manifest's pipelines are asked for again with the
//                                  async call, all at once, and dropped. Nothing of the live module is touched: the point is that the GPU
//                                  process and the driver have compiled these programs once in this process before the live module asks.
// Why: the live module's first build in a process spends its longest waits in the driver's compile of a few compute pipelines (24 s on the
// 780M with the accepted rule, 11 s asked together); a second build in the same process was measured at 8.7 s on both adapters (ruling 54).
// The warm-up moves that first compile into the time the rest view is already showing.
export const VD_WARM_VERSION = "vd-warm-1";   // VD2

// VK (VK step 2, gate VK5): the fingerprint of a warm list is the sha256 of the UTF-8 bytes of its modules' WGSL, in the list's order,
// joined by one NUL character. WARM_FINGERPRINT is the fingerprint of the WGSL this code makes, per list shipped (the rtx list, which the
// 780M uses too, warmlist=rtx): recorded by unit VK (run vk_ready/runs/VK_W_rec_high) and checked against the live module's own WGSL by
// the VK1 recorder. A list whose fingerprint is not this is skipped by the page (room.mjs). Re-record the list and this value together.
export const WARM_FINGERPRINT = Object.freeze({ rtx_hairs: "e2f347769d880e53ce7f3dc4e901aa500629dac0cc1c09f4a68fad2ad8994f42", rtx: "198d74d64d03db6f6987e245d5a0d3a114fd4ea1350828b1bd58e157154aa51d" });   // VK
export async function warmFingerprint(man) {   // VK
  const b = new TextEncoder().encode(man.modules.map((m) => String(m.code)).join("\u0000"));   // VK
  const d = await crypto.subtle.digest("SHA-256", b);   // VK
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");   // VK
}   // VK

const isA = (v, name) => typeof globalThis[name] === "function" && v instanceof globalThis[name];   // VD2

// ---- the recorder
export function recordPipelines(device) {   // VD2
  const mods = new Map(), bgls = new Map(), pls = new Map();   // VD2: GPU object -> index
  const modList = [], bglList = [], plList = [], pipes = [], notes = [];   // VD2
  const o = { csm: device.createShaderModule, cbgl: device.createBindGroupLayout, cpl: device.createPipelineLayout,   // VD2
    ccp: device.createComputePipeline, ccpa: device.createComputePipelineAsync, crp: device.createRenderPipeline, crpa: device.createRenderPipelineAsync };   // VD2
  const enc = (v) => {   // VD2: a descriptor as plain data; a GPU object becomes a reference to the recorder's own list
    if (v === null) return null;   // VD2
    if (v === undefined) return undefined;   // VD2
    if (typeof v === "string" || typeof v === "boolean") return v;   // VD2
    if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("a number that is not finite"); return v; }   // VD2
    if (isA(v, "GPUShaderModule")) { const i = mods.get(v); if (i === undefined) throw new Error("a shader module made before the recorder"); return { $m: i }; }   // VD2
    if (isA(v, "GPUPipelineLayout")) { const i = pls.get(v); if (i === undefined) throw new Error("a pipeline layout made before the recorder"); return { $l: i }; }   // VD2
    if (isA(v, "GPUBindGroupLayout")) { const i = bgls.get(v); if (i === undefined) throw new Error("a bind group layout the recorder did not see made (a pipeline's own?)"); return { $b: i }; }   // VD2
    if (Array.isArray(v) || (typeof v === "object" && typeof v[Symbol.iterator] === "function")) return Array.from(v, (x) => { const e = enc(x); return e === undefined ? null : e; });   // VD2
    if (typeof v === "object") { const out = {}; for (const k of Object.keys(v)) { const e = enc(v[k]); if (e !== undefined) out[k] = e; } return out; }   // VD2
    throw new Error("a " + typeof v + " in a descriptor");   // VD2
  };   // VD2
  const note = (what, d, e) => notes.push({ what, label: (d && d.label) || null, why: String(e && e.message) });   // VD2
  const pipe = (kind, isAsync, d) => { try { pipes.push({ kind, async: isAsync, t: +performance.now().toFixed(2), desc: enc(d) }); } catch (e) { note(kind + " pipeline not recorded", d, e); } };   // VD2
  device.createShaderModule = function (d) { const m = o.csm.call(device, d); try { mods.set(m, modList.push({ code: String(d.code), label: d.label || null }) - 1); } catch (e) { note("module not recorded", d, e); } return m; };   // VD2
  device.createBindGroupLayout = function (d) { const b = o.cbgl.call(device, d); try { bgls.set(b, bglList.push(enc(d)) - 1); } catch (e) { note("bind group layout not recorded", d, e); } return b; };   // VD2
  device.createPipelineLayout = function (d) { const l = o.cpl.call(device, d); try { pls.set(l, plList.push(enc(d)) - 1); } catch (e) { note("pipeline layout not recorded", d, e); } return l; };   // VD2
  device.createComputePipeline = function (d) { pipe("compute", false, d); return o.ccp.call(device, d); };   // VD2
  device.createComputePipelineAsync = function (d) { pipe("compute", true, d); return o.ccpa.call(device, d); };   // VD2
  device.createRenderPipeline = function (d) { pipe("render", false, d); return o.crp.call(device, d); };   // VD2
  device.createRenderPipelineAsync = function (d) { pipe("render", true, d); return o.crpa.call(device, d); };   // VD2
  const wrapped = device.createShaderModule !== o.csm && device.createComputePipeline !== o.ccp;   // VD2: false if the assignments were ignored
  return {   // VD2
    wrapped,   // VD2
    stop() { for (const k of ["createShaderModule", "createBindGroupLayout", "createPipelineLayout", "createComputePipeline", "createComputePipelineAsync", "createRenderPipeline", "createRenderPipelineAsync"]) delete device[k]; },   // VD2: the prototype's methods again
    manifest(extra = {}) {   // VD2: modules with the same WGSL once; pipelines with the same descriptor once (the first ask's time kept)
      const codeIdx = new Map(), modules = [], modMap = [];   // VD2
      modList.forEach((m, i) => { let j = codeIdx.get(m.code); if (j === undefined) { j = modules.push({ label: m.label, code: m.code }) - 1; codeIdx.set(m.code, j); } modMap[i] = j; });   // VD2
      const remap = (v) => (v === null || typeof v !== "object" ? v : Array.isArray(v) ? v.map(remap) : v.$m !== undefined && Object.keys(v).length === 1 ? { $m: modMap[v.$m] } : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x)])));   // VD2
      const seen = new Map(), pipelines = [];   // VD2
      let asked = 0;   // VD2
      for (const p of pipes) { asked++; const desc = remap(p.desc), key = p.kind + JSON.stringify(desc); const j = seen.get(key); if (j !== undefined) { pipelines[j].asked++; continue; } seen.set(key, pipelines.push({ kind: p.kind, async: p.async, t: p.t, asked: 1, desc }) - 1); }   // VD2
      return { version: VD_WARM_VERSION, ...extra, counts: { modulesMade: modList.length, modules: modules.length, bindGroupLayouts: bglList.length, pipelineLayouts: plList.length, pipelinesAsked: asked, pipelines: pipelines.length,   // VD2
        compute: pipelines.filter((p) => p.kind === "compute").length, render: pipelines.filter((p) => p.kind === "render").length, wgslChars: modules.reduce((a, m) => a + m.code.length, 0), notes: notes.length },   // VD2
        notes, modules, bindGroupLayouts: bglList, pipelineLayouts: plList, pipelines };   // VD2
    },   // VD2
  };   // VD2
}   // VD2

// ---- the warm-up: every pipeline of the manifest asked for with the async call on `device`, all at once; resolved when all have answered
async function warmBatches(device,man,standby){
  const start=performance.now(),errors=[],modules=[],layouts=[],requests=[],completed=[];
  const order=["ta_tfix","ha_mid","ra-step","hb_pguard_co"];
  const rank=p=>{const i=order.indexOf(p.desc.label);return i<0?order.length:i;};
  const sorted=[...man.pipelines.entries()].sort((a,b)=>rank(a[1])-rank(b[1]));
  const message=e=>String(e?.message??e).slice(0,300);
  let tAsk;
  device.pushErrorScope("validation");
  try{
    const groups=man.bindGroupLayouts.map(d=>device.createBindGroupLayout(d));
    function decode(v){
      if(!v||typeof v!=="object")return v;
      if(Array.isArray(v))return v.map(decode);
      if(Object.keys(v).length===1){
        if(v.$b!==undefined)return groups[v.$b];
        if(v.$l!==undefined)return layouts[v.$l];
        if(v.$m!==undefined){
          const m=man.modules[v.$m];
          return modules[v.$m]??=device.createShaderModule({code:m.code,label:"warm "+(m.label||"")});
        }
      }
      return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)]));
    }
    for(const d of man.pipelineLayouts)layouts.push(device.createPipelineLayout(decode(d)));
    tAsk=performance.now();
    for(let j=0;j<sorted.length;j++){
      if(j===2)await standby;
      if(j&&j%2===0)await new Promise(done=>setTimeout(done,22));
      const [i,p]=sorted[j],t=performance.now(),d=decode(p.desc);
      const label=p.desc.label||null,kind=p.kind;
      const pr=kind==="compute"?device.createComputePipelineAsync(d):device.createRenderPipelineAsync(d);
      const note=ok=>{completed[i]={kind,label,ms:+(performance.now()-t).toFixed(1),ok};};
      requests.push(pr.then(()=>note(true),e=>{
        note(false);errors.push({label,message:message(e)});
      }));
    }
  }finally{
    const validation=await device.popErrorScope();
    if(validation)errors.push({label:"warm list",message:message(validation)});
    await Promise.all(requests);
  }
  const slow=completed.filter(x=>x.ms>=100).sort((a,b)=>b.ms-a.ms).slice(0,12);
  return {version:man.version,modules:modules.filter(Boolean).length,pipelines:completed.length,
    ok:completed.filter(x=>x.ok).length,setupMs:+(tAsk-start).toFixed(1),
    ms:+(performance.now()-tAsk).toFixed(1),slow,errors};
}

export async function warmPipelines(device, man, standby=null) {
  if (!man || man.version !== VD_WARM_VERSION) throw new Error("VD2 warm: the manifest is not " + VD_WARM_VERSION);   // VD2
  if(standby)return warmBatches(device,man,standby);
  const t0 = performance.now();   // VD2
  const errors = [];   // VD2
  device.pushErrorScope("validation");   // VD2: around the synchronous creations only (popped before any await)
  const mods = man.modules.map((m) => device.createShaderModule({ code: m.code, label: "warm " + (m.label || "") }));   // VD2
  const bgls = man.bindGroupLayouts.map((d) => device.createBindGroupLayout(d));   // VD2
  const dec = (v) => {   // VD2: the recorder's references back to this device's objects
    if (v === null || typeof v !== "object") return v;   // VD2
    if (Array.isArray(v)) return v.map(dec);   // VD2
    const ks = Object.keys(v);   // VD2
    if (ks.length === 1 && ks[0] === "$m") return mods[v.$m];   // VD2
    if (ks.length === 1 && ks[0] === "$b") return bgls[v.$b];   // VD2
    if (ks.length === 1 && ks[0] === "$l") return pls[v.$l];   // VD2
    const out = {}; for (const k of ks) out[k] = dec(v[k]); return out;   // VD2
  };   // VD2
  const pls = [];   // VD2
  for (const d of man.pipelineLayouts) pls.push(device.createPipelineLayout(dec(d)));   // VD2
  const scope = device.popErrorScope();   // VD2
  const tAsk = performance.now();   // VD2
  const each = [];   // VD2
  const asks = man.pipelines.map((p, i) => {   // VD2
    const t = performance.now();   // VD2
    const d = dec(p.desc);   // VD2
    const pr = p.kind === "compute" ? device.createComputePipelineAsync(d) : device.createRenderPipelineAsync(d);   // VD2
    return pr.then(() => { each[i] = { kind: p.kind, label: p.desc.label || null, ms: +(performance.now() - t).toFixed(1), ok: true }; },   // VD2
      (e) => { each[i] = { kind: p.kind, label: p.desc.label || null, ms: +(performance.now() - t).toFixed(1), ok: false }; errors.push({ label: p.desc.label || null, message: String(e && e.message).slice(0, 300) }); });   // VD2
  });   // VD2
  const se = await scope;   // VD2
  if (se) errors.push({ label: "modules and layouts", message: String(se.message).slice(0, 300) });   // VD2
  await Promise.all(asks);   // VD2
  const slow = each.filter((e) => e.ms >= 100).sort((a, b) => b.ms - a.ms).slice(0, 12);   // VD2
  return { version: VD_WARM_VERSION, modules: mods.length, pipelines: each.length, ok: each.filter((e) => e.ok).length, setupMs: +(tAsk - t0).toFixed(1), ms: +(performance.now() - t0).toFixed(1), slow, errors };   // VD2
}   // VD2
