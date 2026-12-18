// VK (unit VK, 2026-12-17; APP_PAGE_PLAN.md part VK): own code, every line VK.
// THE PIPELINE RECORDER (gate VK1, TEST ONLY). Realm-agnostic: the room's page, the touchable scene's frame and each engine worker.
//  - In a page or a frame, vkRecEnable(realm, runner) (called by room_host.mjs / room_live.mjs only with test=1 and vkrec=1) patches this
//    realm's GPUAdapter.prototype.requestDevice (devices made) and GPUDevice.prototype's createComputePipeline / createRenderPipeline
//    (synchronous) and their Async forms, each call counted by kind, mode and calling site (the first stack line outside this file), and
//    each descriptor serialised (a shader module as its WGSL, a layout as its own serialised descriptor, "auto" as is) and hashed
//    (sha256), so that a run on the converted code can be compared descriptor for descriptor with a run on the unchanged code. It wraps
//    this realm's Worker so that each worker made after it can be asked for its own record. The record is written through
//    runner.write as vk_rec/<realm>.json, 2 s after the last pipeline call and again at vkRecFlush().
//  - In a worker (no window), importing this file installs the same counters at once (integers and one entry per calling site, so
//    nothing grows by frame) and answers {vkrec:"ask"} with {vkrec: record}, the message stopped before the worker's own handler.
const IS_WORKER = typeof window === "undefined" && typeof self !== "undefined" && typeof self.postMessage === "function";
const REC = { version: "vk-rec-1", realm: null, enabled: false, devices: 0, sync: { compute: 0, render: 0 }, async: { compute: 0, render: 0 },
  sites: {}, descs: [], workers: [], gpu: typeof navigator !== "undefined" && !!navigator.gpu };
const CODE = new WeakMap(), LAY = new WeakMap();
let HASH = false, RUNNER = null, timer = null, installed = false;
const WORKERS = [];
const WGSL = [], WGSL_SEEN = new Set();   // VK: distinct WGSL in order of first making, this realm (recording runs only)
function site() {
  const st = String(new Error().stack || "").split("\n").slice(1);
  for (const l of st) if (!l.includes("vk_gpu.mjs")) { const m = l.match(/(\/[^\s()]*?):(\d+):\d+/); return m ? m[1].replace(/^.*?\/\/[^/]+/, "") + ":" + m[2] : l.trim(); }
  return "?";
}
function ser(v) {
  if (v === null || v === undefined) return v;
  if (typeof v !== "object") return v;
  if (typeof GPUShaderModule !== "undefined" && v instanceof GPUShaderModule) return { wgsl: CODE.get(v) ?? null };
  if (typeof GPUPipelineLayout !== "undefined" && v instanceof GPUPipelineLayout) return { pipelineLayout: LAY.get(v) ?? null };
  if (typeof GPUBindGroupLayout !== "undefined" && v instanceof GPUBindGroupLayout) return { bindGroupLayout: LAY.get(v) ?? null };
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v, ser);
  const o = {};
  for (const k of Object.keys(v)) o[k] = ser(v[k]);
  return o;
}
async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function note(kind, mode, desc) {
  REC[mode][kind]++;
  const s = site(), key = `${mode} ${kind} ${s}`;
  REC.sites[key] = (REC.sites[key] || 0) + 1;
  if (HASH) {
    const j = JSON.stringify(ser(desc));
    const e = { kind, mode, site: s, label: desc && desc.label, sha256: null, bytes: j.length };
    REC.descs.push(e);
    sha(j).then((h) => { e.sha256 = h; });
  }
  arm();
}
function install() {
  if (installed || typeof GPUDevice === "undefined") return;
  installed = true;
  if (!IS_WORKER) installUse();   // VK3: the usage measure (counts only while HASH, i.e. vkrec=1)
  const D = GPUDevice.prototype, A = typeof GPUAdapter !== "undefined" ? GPUAdapter.prototype : null;
  if (A) { const rq = A.requestDevice; A.requestDevice = function (...a) { REC.devices++; return rq.apply(this, a); }; }
  const csm = D.createShaderModule;
  D.createShaderModule = function (d) { const m = csm.call(this, d); if (HASH && d) { const c = String(d.code); CODE.set(m, c); if (!WGSL_SEEN.has(c)) { WGSL_SEEN.add(c); WGSL.push(c); } } return m; };   // VK: the WGSL in order of first making (VK5)
  const cbgl = D.createBindGroupLayout;
  D.createBindGroupLayout = function (d) { const l = cbgl.call(this, d); if (HASH) LAY.set(l, ser(d)); return l; };
  const cpl = D.createPipelineLayout;
  D.createPipelineLayout = function (d) { const l = cpl.call(this, d); if (HASH) LAY.set(l, ser(d)); return l; };
  const cc = D.createComputePipeline, cr = D.createRenderPipeline, cca = D.createComputePipelineAsync, cra = D.createRenderPipelineAsync;
  D.createComputePipeline = function (d) { note("compute", "sync", d); return cc.call(this, d); };
  D.createRenderPipeline = function (d) { note("render", "sync", d); return cr.call(this, d); };
  D.createComputePipelineAsync = function (d) { const t0 = performance.now(); note("compute", "async", d); const p = cca.call(this, d); if (HASH) { const e = REC.descs[REC.descs.length - 1]; e.t0 = +t0.toFixed(1); p.then(() => { e.t1 = +performance.now().toFixed(1); }, () => { e.t1 = -1; }); } return p; };   // VR: asked and settled (step 2, test only)
  D.createRenderPipelineAsync = function (d) { const t0 = performance.now(); note("render", "async", d); const p = cra.call(this, d); if (HASH) { const e = REC.descs[REC.descs.length - 1]; e.t0 = +t0.toFixed(1); p.then(() => { e.t1 = +performance.now().toFixed(1); }, () => { e.t1 = -1; }); } return p; };   // VR: asked and settled (step 2, test only)
}
// ---- VK3: the usage measure (recording runs only), per device. WGSL figures per entry point, as an auto layout takes them.
const LIMS = ["maxBufferSize", "maxStorageBufferBindingSize", "maxUniformBufferBindingSize", "maxTextureDimension1D", "maxTextureDimension2D",
  "maxTextureDimension3D", "maxTextureArrayLayers", "maxColorAttachments", "maxColorAttachmentBytesPerSample", "maxBindGroups",
  "maxBindingsPerBindGroup", "maxVertexBuffers", "maxVertexAttributes", "maxComputeWorkgroupsPerDimension", "maxComputeWorkgroupSizeX",
  "maxComputeWorkgroupSizeY", "maxComputeWorkgroupSizeZ", "maxComputeInvocationsPerWorkgroup", "maxComputeWorkgroupStorageSize",
  "maxStorageBuffersPerShaderStage", "maxUniformBuffersPerShaderStage", "maxSampledTexturesPerShaderStage", "maxSamplersPerShaderStage",
  "maxStorageTexturesPerShaderStage"];
const UD = new Map(), U_ALL = [];
function U_of(dev) {
  let u = UD.get(dev);
  if (!u) {
    u = { device: U_ALL.length, label: dev && dev.label, form: dev && dev.__vkForm || null, where: {}, unparsed: [],
      features: { "shader-f16": 0, "timestamp-query": 0, "float32-blendable": 0, "float32-filterable(candidate)": 0, "rg11b10ufloat-renderable": 0, "bgra8unorm-storage": 0 } };
    for (const k of LIMS) u[k] = 0;
    UD.set(dev, u); U_ALL.push(u);
  }
  return u;
}
const BPS = { r8unorm: 1, r8uint: 1, r8sint: 1, rg8unorm: 2, rg8uint: 2, rg8sint: 2, rgba8unorm: 8, "rgba8unorm-srgb": 8, bgra8unorm: 8, "bgra8unorm-srgb": 8,
  rgba8uint: 4, rgba8sint: 4, r16float: 2, r16uint: 2, r16sint: 2, rg16float: 4, rg16uint: 4, rg16sint: 4, rgba16float: 8, rgba16uint: 8, rgba16sint: 8,
  r32float: 4, r32uint: 4, r32sint: 4, rg32float: 8, rg32uint: 8, rg32sint: 8, rgba32float: 16, rgba32uint: 16, rgba32sint: 16, rgb10a2unorm: 8, rg11b10ufloat: 8 };
const F32 = new Set(["r32float", "rg32float", "rgba32float"]);
const TEXF = new WeakMap(), VIEWF = new WeakMap(), SAMPL = new WeakMap(), BUFU = new WeakMap(), DEVOF = new WeakMap();
const up = (u, k, v, w) => { if (v > u[k]) { u[k] = v; u.where[k] = w || site(); } };
const SZ = { f32: 4, u32: 4, i32: 4, f16: 2, bool: 4, "atomic<u32>": 4, "atomic<i32>": 4, vec2f: 8, vec2u: 8, vec2i: 8, "vec2<f32>": 8, "vec2<u32>": 8,
  "vec2<i32>": 8, vec3f: 16, vec3u: 16, vec3i: 16, "vec3<f32>": 16, "vec3<u32>": 16, "vec3<i32>": 16, vec4f: 16, vec4u: 16, vec4i: 16,
  "vec4<f32>": 16, "vec4<u32>": 16, "vec4<i32>": 16, vec2h: 4, vec4h: 8, mat4x4f: 64 };
const WG = new Map();   // WGSL text -> its parsed table
function wgslTable(code0) {
  let t = WG.get(code0);
  if (t) return t;
  const code = code0.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  const consts = {};
  for (const m of code.matchAll(/\b(?:const|override)\s+(\w+)\s*(?::\s*\w+)?\s*=\s*(\d+)[ui]?\s*;/g)) consts[m[1]] = Number(m[2]);
  const glob = {};
  for (const m of code.matchAll(/@group\(\s*(\d+)\s*\)\s*@binding\(\s*(\d+)\s*\)\s*var(<[^>]*>)?\s+(\w+)\s*:\s*([^;]+);/g)) {
    const as = (m[3] || "").replace(/\s/g, ""), ty = m[5].trim();
    const kind = as.startsWith("<storage") ? "storage" : as.startsWith("<uniform") ? "uniform" : /^texture_storage_/.test(ty) ? "storageTexture" : /^texture_/.test(ty) ? "texture" : /^sampler/.test(ty) ? "sampler" : "other";
    glob[m[4]] = { kind, group: +m[1] };
  }
  const wgv = {};
  for (const m of code.matchAll(/var<workgroup>\s+(\w+)\s*:\s*([^;]+);/g)) wgv[m[1]] = m[2].trim().replace(/\s+/g, "");
  const fns = {}, eps = {};
  for (const m of code.matchAll(/((?:@\w+(?:\([^)]*\))?\s*)*)fn\s+(\w+)\s*\(/g)) {
    let i = code.indexOf("{", m.index + m[0].length), d = 0, j = i;
    for (; j < code.length; j++) { if (code[j] === "{") d++; else if (code[j] === "}") { d--; if (d === 0) break; } }
    const body = code.slice(m.index + m[0].length, j + 1);
    fns[m[2]] = new Set(body.match(/\b[A-Za-z_]\w*\b/g) || []);
    const at = m[1] || "";
    const st = /@compute/.test(at) ? "compute" : /@vertex/.test(at) ? "vertex" : /@fragment/.test(at) ? "fragment" : null;
    if (st) { const ws = at.match(/@workgroup_size\(([^)]*)\)/); eps[m[2]] = { stage: st, ws: ws ? ws[1].split(",").map((x) => x.trim()) : null }; }
  }
  t = { consts, glob, wgv, fns, eps, f16: /\benable\s+f16\s*;/.test(code) };
  WG.set(code0, t);
  return t;
}
function entryUse(u, code, entry, stage, constants, label) {
  const t = wgslTable(code);
  let ep = entry;
  if (!ep) { const c = Object.keys(t.eps).filter((k) => t.eps[k].stage === stage); if (c.length === 1) ep = c[0]; else { u.unparsed.push({ label, what: "entry point of " + stage }); return; } }
  if (!t.fns[ep]) { u.unparsed.push({ label, what: "no fn " + ep }); return; }
  const seen = new Set([ep]), st = [ep];
  while (st.length) { const f = st.pop(); for (const id of t.fns[f]) if (t.fns[id] && !seen.has(id)) { seen.add(id); st.push(id); } }
  const ids = new Set(); for (const f of seen) for (const id of t.fns[f]) ids.add(id);
  const n = { storage: 0, uniform: 0, texture: 0, sampler: 0, storageTexture: 0 }, groups = {};
  let gmax = -1;
  for (const [name, g] of Object.entries(t.glob)) if (ids.has(name)) { if (n[g.kind] !== undefined) n[g.kind]++; gmax = Math.max(gmax, g.group); groups[g.group] = (groups[g.group] || 0) + 1; }
  const w = label + " " + ep;
  up(u, "maxStorageBuffersPerShaderStage", n.storage, w); up(u, "maxUniformBuffersPerShaderStage", n.uniform, w);
  up(u, "maxSampledTexturesPerShaderStage", n.texture, w); up(u, "maxSamplersPerShaderStage", n.sampler, w);
  up(u, "maxStorageTexturesPerShaderStage", n.storageTexture, w); up(u, "maxBindGroups", gmax + 1, w);
  for (const k of Object.values(groups)) up(u, "maxBindingsPerBindGroup", k, w);
  if (t.f16) u.features["shader-f16"]++;
  if (stage === "compute") {
    const cs = { ...t.consts, ...(constants || {}) };
    const num = (x) => (/^\d+[ui]?$/.test(x) ? parseInt(x, 10) : cs[x]);
    let bytes = 0;
    for (const [name, ty] of Object.entries(t.wgv)) if (ids.has(name)) {
      let bb = SZ[ty]; const a = ty.match(/^array<(.+),(\w+)>$/);
      if (a) { const k = num(a[2]), e = SZ[a[1]]; bb = k !== undefined && e !== undefined ? k * e : undefined; }
      if (bb === undefined) u.unparsed.push({ label: w, what: "workgroup " + name + ": " + ty }); else bytes += Math.ceil(bb / 16) * 16;   // WGSL: each variable counts rounded up to 16 bytes (measured: 23056 asked where the unrounded sum was 23048)
    }
    up(u, "maxComputeWorkgroupStorageSize", bytes, w);
    const ws = t.eps[ep] && t.eps[ep].ws;
    if (ws) { const d = ws.map(num); if (d.some((x) => x === undefined)) u.unparsed.push({ label: w, what: "workgroup_size " + ws }); else {
      const [x, y = 1, z = 1] = d; up(u, "maxComputeWorkgroupSizeX", x, w); up(u, "maxComputeWorkgroupSizeY", y, w); up(u, "maxComputeWorkgroupSizeZ", z, w);
      up(u, "maxComputeInvocationsPerWorkgroup", x * y * z, w); } }
  }
}
function pipeUse(dev, kind, d) {
  if (!HASH || !d) return;
  const u = U_of(dev), auto = d.layout === "auto";
  const lab = String(d.label || "?");
  if (kind === "compute") { const c = CODE.get(d.compute && d.compute.module); if (c && auto) entryUse(u, c, d.compute.entryPoint, "compute", d.compute.constants, lab); else if (c) entryUse(u, c, d.compute.entryPoint, "compute", d.compute.constants, lab + " (explicit layout: workgroup only)"); }
  else {
    const vc = CODE.get(d.vertex && d.vertex.module), fc = d.fragment && CODE.get(d.fragment.module);
    if (vc && auto) entryUse(u, vc, d.vertex.entryPoint, "vertex", d.vertex.constants, lab);
    if (fc && auto) entryUse(u, fc, d.fragment.entryPoint, "fragment", d.fragment.constants, lab);
    const t = (d.fragment && d.fragment.targets) || [];
    up(u, "maxColorAttachments", t.length, lab);
    let bytes = 0; for (const x of t) if (x) { bytes += BPS[x.format] || 16; if (x.blend && F32.has(x.format)) u.features["float32-blendable"]++; }
    up(u, "maxColorAttachmentBytesPerSample", bytes, lab);
    const vb = (d.vertex && d.vertex.buffers) || [];
    up(u, "maxVertexBuffers", vb.length, lab); up(u, "maxVertexAttributes", vb.reduce((a, b) => a + ((b && b.attributes) || []).length, 0), lab);
  }
}
function installUse() {
  const D = GPUDevice.prototype;
  const cb = D.createBuffer; D.createBuffer = function (d) { const b = cb.call(this, d); if (HASH) { up(U_of(this), "maxBufferSize", d.size); BUFU.set(b, d.usage); } return b; };
  const ct = D.createTexture; D.createTexture = function (d) {
    const t = ct.call(this, d);
    if (HASH) {
      const u = U_of(this);
      const sz = Array.isArray(d.size) ? d.size : [d.size.width, d.size.height || 1, d.size.depthOrArrayLayers || 1];
      const dim = d.dimension || "2d";
      if (dim === "1d") up(u, "maxTextureDimension1D", sz[0]); else if (dim === "3d") up(u, "maxTextureDimension3D", Math.max(sz[0], sz[1] || 1, sz[2] || 1));
      else { up(u, "maxTextureDimension2D", Math.max(sz[0], sz[1] || 1)); up(u, "maxTextureArrayLayers", sz[2] || 1); }
      TEXF.set(t, d.format);
      if (d.format === "rg11b10ufloat" && (d.usage & GPUTextureUsage.RENDER_ATTACHMENT)) u.features["rg11b10ufloat-renderable"]++;
      if (String(d.format).startsWith("bgra8unorm") && (d.usage & GPUTextureUsage.STORAGE_BINDING)) u.features["bgra8unorm-storage"]++;
    }
    return t;
  };
  const cv = GPUTexture.prototype.createView; GPUTexture.prototype.createView = function (d) { const v = cv.call(this, d); if (HASH) VIEWF.set(v, (d && d.format) || TEXF.get(this)); return v; };
  const cs = D.createSampler; D.createSampler = function (d) { const x = cs.call(this, d); if (HASH) SAMPL.set(x, !!d && [d.magFilter, d.minFilter, d.mipmapFilter].includes("linear")); return x; };
  const cqs = D.createQuerySet; D.createQuerySet = function (d) { if (HASH && d && d.type === "timestamp") U_of(this).features["timestamp-query"]++; return cqs.call(this, d); };
  const cbg = D.createBindGroup; D.createBindGroup = function (d) {
    if (HASH && d && d.entries) {
      const u = U_of(this);
      let f32 = false, lin = false;
      for (const e of d.entries) {
        const r = e.resource;
        if (r && r.buffer) { const us = BUFU.get(r.buffer) || 0, size = r.size !== undefined ? r.size : r.buffer.size - (r.offset || 0);
          if (us & GPUBufferUsage.STORAGE) up(u, "maxStorageBufferBindingSize", size); else if (us & GPUBufferUsage.UNIFORM) up(u, "maxUniformBufferBindingSize", size); }
        else if (typeof GPUTextureView !== "undefined" && r instanceof GPUTextureView) { if (F32.has(VIEWF.get(r))) f32 = true; }
        else if (typeof GPUSampler !== "undefined" && r instanceof GPUSampler) { if (SAMPL.get(r)) lin = true; }
      }
      if (f32 && lin) u.features["float32-filterable(candidate)"]++;
    }
    return cbg.call(this, d);
  };
  const cbl = D.createBindGroupLayout; D.createBindGroupLayout = function (d) {
    if (HASH && d && d.entries) {
      const u = U_of(this), w = "bind group layout " + String(d.label || "?");
      up(u, "maxBindingsPerBindGroup", d.entries.length, w);
      for (const st of [GPUShaderStage.VERTEX, GPUShaderStage.FRAGMENT, GPUShaderStage.COMPUTE]) {
        const es = d.entries.filter((e) => e.visibility & st);
        up(u, "maxStorageBuffersPerShaderStage", es.filter((e) => e.buffer && e.buffer.type && e.buffer.type !== "uniform").length, w);
        up(u, "maxUniformBuffersPerShaderStage", es.filter((e) => e.buffer && (!e.buffer.type || e.buffer.type === "uniform")).length, w);
        up(u, "maxSampledTexturesPerShaderStage", es.filter((e) => e.texture).length, w);
        up(u, "maxSamplersPerShaderStage", es.filter((e) => e.sampler).length, w);
        up(u, "maxStorageTexturesPerShaderStage", es.filter((e) => e.storageTexture).length, w);
      }
    }
    return cbl.call(this, d);
  };
  const cpl = D.createPipelineLayout; D.createPipelineLayout = function (d) { if (HASH && d) up(U_of(this), "maxBindGroups", d.bindGroupLayouts.length, "pipeline layout " + String(d.label || "?")); return cpl.call(this, d); };
  for (const [k, kind] of [["createComputePipeline", "compute"], ["createComputePipelineAsync", "compute"], ["createRenderPipeline", "render"], ["createRenderPipelineAsync", "render"]]) {
    const f = D[k]; D[k] = function (d) { try { pipeUse(this, kind, d); } catch (e) { U_of(this).unparsed.push({ what: String(e) }); } return f.call(this, d); };
  }
  const cce = D.createCommandEncoder; D.createCommandEncoder = function (d) { const e = cce.call(this, d); if (HASH) DEVOF.set(e, this); return e; };
  const bcp = GPUCommandEncoder.prototype.beginComputePass; GPUCommandEncoder.prototype.beginComputePass = function (d) { const p = bcp.call(this, d); if (HASH) DEVOF.set(p, DEVOF.get(this)); return p; };
  const dw = GPUComputePassEncoder.prototype.dispatchWorkgroups;
  GPUComputePassEncoder.prototype.dispatchWorkgroups = function (x, y = 1, z = 1) { if (HASH) { const dv = DEVOF.get(this); if (dv) { const u = U_of(dv), m = Math.max(x, y, z); if (m > u.maxComputeWorkgroupsPerDimension) up(u, "maxComputeWorkgroupsPerDimension", m); } } return dw.call(this, x, y, z); };
}
export function vkUsage() { return U_ALL; }
function arm() {
  if (!RUNNER) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; vkRecFlush(); }, 2000);
}
async function askWorkers() {
  const out = [];
  for (const w of WORKERS) {
    out.push(await new Promise((ok) => {
      const ch = new MessageChannel();   // VK: the answer comes on a port of its own, never on the worker's own channel
      const to = setTimeout(() => { ch.port1.close(); ok({ url: w.vkUrl, answered: false }); }, 1500);
      ch.port1.onmessage = (e) => { clearTimeout(to); ch.port1.close(); ok({ url: w.vkUrl, answered: true, rec: e.data }); };
      try { w.postMessage({ vkrec: "ask" }, [ch.port2]); } catch (err) { clearTimeout(to); ok({ url: w.vkUrl, answered: false, error: String(err) }); }
    }));
  }
  return out;
}
// ---- VK3: the device request. A device that serves a form (opts.form: "rest" for the rest view, "live" for the touchable scene and the
// warm-up that compiles its pipelines) asks for exactly limits.json's features and limits for that form: the required features (the
// form is refused where the adapter lacks one), the optional ones where offered, and each limit whose measured need is above the WebGPU
// default at that need (the others stay at the default). No form named, or vkreq=max: the earlier request (every optional feature
// offered, seven limits at the adapter's maximum). TEST ONLY: vklimit=<name> asks for that limit's default instead (gate VK3).
let PRM = {}, LIMITS = null;
export function vkSetParams(p) { PRM = p || {}; }
export async function vkDeviceRequest(adapter, opts, OPTIONAL, RAISED) {
  const form = opts && opts.form ? String(opts.form) : null;
  if (!form) throw new Error("VK: a device request must name its form (rest or live); one that names none is refused (VS: it asked for the adapter's maximum)");   // VS: ruling 21, change 4: a call that names no form throws
  if (PRM.test === "1" && PRM.vkreq === "max") {   // VR: vkreq=max is a measuring switch, read only with test=1 (ruling 18, item 4)   // VS: was (!form || ...)
    const enable = OPTIONAL.filter((f) => adapter.features.has(f) && (!opts.features || opts.features.includes(f)));
    const requiredLimits = {};
    for (const k of RAISED) if (adapter.limits[k] !== undefined) requiredLimits[k] = adapter.limits[k];
    return { requiredFeatures: enable, requiredLimits, how: form ? "max (vkreq=max, test=1)" : "max (no form named)", form };   // VR
  }
  if (!LIMITS) { const r = await fetch("/live/vk_ready/limits.json"); if (!r.ok) throw new Error("VK: limits.json " + r.status); LIMITS = await r.json(); }
  const F = LIMITS.forms && LIMITS.forms[form];
  if (!F) throw new Error("VK: limits.json has no form " + form);
  const miss = F.features.filter((f) => !adapter.features.has(f));
  if (miss.length) throw new Error(`VK: the adapter lacks ${miss.join(", ")}, which the ${form} form needs`);
  const drop = PRM.test === "1" && PRM.vkdrop !== undefined ? String(PRM.vkdrop) : null;   // TEST ONLY: vkdrop=<feature> leaves that feature out (VK3)
  const requiredFeatures = [...F.features, ...F.optionalFeatures.filter((f) => adapter.features.has(f))].filter((f) => f !== drop);
  const requiredLimits = {};
  for (const [k, v] of Object.entries(F.limits)) {
    if (PRM.test === "1" && PRM.vklimit === k) continue;
    if (!(adapter.limits[k] >= v)) throw new Error(`VK: the adapter's ${k} is ${adapter.limits[k]}, the ${form} form needs ${v}`);
    requiredLimits[k] = v;
  }
  return { requiredFeatures, requiredLimits, how: "limits.json " + LIMITS.version + (PRM.test === "1" && PRM.vklimit ? " less " + PRM.vklimit : "") + (drop ? " without " + drop : ""), form };
}
// ---- VK4: the quality table (decision 13): an NVIDIA adapter takes "rtx", every other adapter "780m" (an AMD discrete card included);
// profile= still overrides. The lean bundle holds ONE rest pack and ONE warm list (the rtx ones), so both tables draw the rest view from
// the rtx pack and warm up from the rtx list (ruling 16: restpack=rtx and warmlist=rtx on the 780M). TEST ONLY: fakevendor=<name> is
// what the chooser reads in place of the adapter's vendor.
export const VK_TABLES = Object.freeze({ rtx: Object.freeze({ levels: "rtx", restpack: "rtx", warmlist: "rtx" }),
  "780m": Object.freeze({ levels: "780m", restpack: "rtx", warmlist: "rtx" }) });
export function vkChooseTable(vendor, prm) {
  const fake = prm && prm.test === "1" && prm.fakevendor !== undefined ? String(prm.fakevendor) : null;
  const read = String(fake !== null ? fake : vendor || "").toLowerCase();
  const byChooser = read.includes("nvidia") ? "rtx" : "780m";
  const name = prm && prm.profile !== undefined ? String(prm.profile) : byChooser;
  return { name, table: VK_TABLES[name] || null, read, fake: fake !== null, byChooser, overridden: !!(prm && prm.profile !== undefined) };
}
export function vkRecEnable(realm, runner) {
  if (REC.enabled) return REC;
  REC.realm = realm; REC.enabled = true; HASH = true; RUNNER = runner;
  install();
  const W0 = globalThis.Worker;
  if (W0) {
    globalThis.Worker = class extends W0 {
      constructor(u, o) { super(u, o); this.vkUrl = String(u); WORKERS.push(this); REC.workers.push(String(u)); this.postMessage({ vkrec: "on" }); }   // VR: the worker's recorder is switched on by this message (sent only here, i.e. with test=1 and vkrec=1), before any other
    };
  }
  return REC;
}
export async function vkRecFlush() {
  if (!RUNNER) return null;
  await new Promise((r) => setTimeout(r, 50));
  const rec = { ...REC, workerRecs: await askWorkers(), utcMs: Date.now(), usage: U_ALL, wgslModules: WGSL.length, wgslFingerprint: WGSL.length ? await sha(WGSL.join("\u0000")) : null, wgslSha256: await Promise.all(WGSL.map((w) => sha(w))) };   // VK5: the warm list's rule
  try { await RUNNER.write(`vk_rec/${REC.realm}.json`, JSON.stringify(rec, null, 1)); } catch (e) { rec.writeError = String(e); }
  return rec;
}
export function vkRecord() { return REC; }
if (IS_WORKER) {   // VR: importing this file patches nothing in a worker: its recorder is installed only when the page that made it, recording
  REC.realm = "worker";   // VR: (test=1 and vkrec=1: vkRecEnable wraps Worker), sends {vkrec: "on"} (ruling 18, item 4)
  self.addEventListener("message", (e) => {
    if (e.data && e.data.vkrec === "on") { e.stopImmediatePropagation(); install(); return; }   // VR
    if (e.data && e.data.vkrec === "ask") { e.stopImmediatePropagation(); if (e.ports && e.ports[0]) { e.ports[0].postMessage({ ...REC, url: String(self.location && self.location.href) }); e.ports[0].close(); } }
  });
}
