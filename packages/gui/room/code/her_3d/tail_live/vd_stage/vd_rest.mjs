// VJ (unit VJ, 2026-12-16; VJ-EDIT-1): a changed copy of VI's (vi_read/code; sha256 in vj_page/code/manifest.json "vj.changed"):
// R.still(daySec, {read}) draws the still mode's picture (decision 8): the clock and the day's light held at daySec, the weights those
// of a rest view started at that time with dayhold (wcDay of tod=that time, at 0); under test=0 the clock's heartbeat list is a ring
// of at most 600 (decision 10). Nothing else changed. Marked VJ.
// VD (unit VD, stage 2, 2026-12-13): THE REST MODULE. Own code, every line VD. It draws the picture the hair page (vc_window/vc_hair.mjs)
// shows at rest, from the rest pack (vd_stage/pack/<rtx|780m>/, saved by vd_hair.mjs pack=save), the colour table and the clock, on the
// GPU device it is given, and presents it through a presenter of its own:
//   hold0 = wa_rest(kept groups inside CROP, still.full outside, the light's fifteen weights)     (vc_hair.mjs makeWRest, 944-999)
//   then the clock's crop composed into hold0 at the same weights                                (wc_day/wc_clock_gpu.mjs, as vc_hair 3106)
//   then the present pass of hold0 into the canvas                                               (gpu2/present.mjs, as vc_hair 3107)
// The weights and the clock's time come from the feed exactly as the hair page's mode live takes them (va_feed/va_feed.mjs: the feed's
// day; vc_hair 2989-2991, waApply 890-896): the weights are applied when they differ from the ones in force (frame 0 draws the set-up's
// weights, wc_tod.mjs wcDay(...).at(0), vc_hair 1375). It never imports or reads the strand renderer, the hair's geometry, the cloth, the
// rule, the skin, the hold, the props, the leg, the fabric or their data: its reads are refused outside the pack, the colour table,
// wa_weights/tod.json and the clock's folder (wd_shadow/, or the one clockdir names; READS below). Imports: gpu/frame_pass.mjs (the view transform's WGSL, the table's texture, the
// group order), wc_day/wc_clock_gpu.mjs, wa_weights/wa_tod.mjs, wc_day/wc_tod.mjs, va_feed/va_feed.mjs (+ its va_day.mjs, va_pick.mjs),
// Stage 2's npy.mjs, gpu2/present.mjs, and vd_gpucount.mjs (the count of what it creates).
//
//   const R = await createRest(ctx, { device, be, prm, events, mark })
//     device   the GPU device to draw on (stage 2: the host's own, ctx.be.raw.device); be its backend (be.info: the adapter)
//     prm      the page's parameters: tod (HH:MM[:SS], required), todrate (0), lamp (auto), dayhold (1 = the day held at tod), clock
//              (absent = the day's clock; 0 = none), fabric (the feed's fabricMode)
//     events   the events the feed is given before the first tick: key events of the day only (L ] [ 0); anything else is refused
//     mark     (name) -> void, the page's time marks
//   R.firstPicture    a promise: resolved after frame 0's submit has completed on the GPU (present included)
//   R.frame(ms, {img}) fixed ticks: one frame at page time ms (strictly increasing), drawn and read back; returns its row
//                     { p, ms, imgSha256, w, wChanged, clk, day } (imgSha256 = sha256 of hold0's R G B bytes, as vc_hair 3324-3326 hashes
//                     the shown texture); with {img: true} the row's _img holds the R G B bytes
//   R.runClock({ restms, sched }) on the clock: frame 0 at once, then one heartbeat per animation frame (the interval recorded), a
//                     feed tick each beat and a draw only when the weights or the clock's picture changed; ends after restms of page
//                     time (from frame 0), returns the beats' summary
//   R.bytes / R.filesRead / R.errors / R.info
//   R.stop() / R.resume() / R.destroy()
import { createLutTexture, GROUPS, WGSL_VIEW_TRANSFORM, FRAME_PASS_VERSION } from "/live/gpu/frame_pass.mjs";   // VD
import { createClock, parseClock, CLOCK_VERSION } from "/live/wc_day/wc_clock_gpu.mjs";   // VD
import { rowAt, lampDefault, weights15, toMin, WA_TOD_VERSION } from "/live/wa_weights/wa_tod.mjs";   // VD
import { wcDay, WC_TOD_VERSION } from "/live/wc_day/wc_tod.mjs";   // VD
import { createFeed, FEED_VERSION } from "/live/va_feed/va_feed.mjs";   // VD
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";   // VD
import { createPresenter, PRESENT_VERSION } from "/live/gpu2/present.mjs";   // VD
import { countGpu } from "./vd_gpucount.mjs";   // VD

export const VD_REST_VERSION = "vd-rest-4";   // VD: 2 = stage 3 (runClock exposes R.beats, R.t0c, R.endClock(); nothing drawn changes)   // WD: 3 = the clock's data by clockdir, default wd_shadow (with clockdir=wb_clock: version 2's picture)
import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const H3 = VF.h3;   // VF: from vf_roots.mjs (was the literal path of her_3d on the build PC);   // VD: vc_hair 1098
const TLP = H3 + "/tail_live";   // VD
const PACKD = TLP + "/vd_stage/pack";   // VD
const WB_DIRS = { wb_clock: { dir: "wb_clock", crop: [352, 96, 512, 452] }, wd_shadow: { dir: "wd_shadow", crop: [352, 96, 584, 516] }, wd_ctl: { dir: "wd_shadow/ctl", crop: [352, 96, 584, 516] } };   // WD (as vc_hair.mjs and vd_hair.mjs): the clock's data by --param clockdir. wb_clock: WB's bake (its crop ends under the bob, so the pendulum's shadow is cut there). wd_shadow, the default: the same bake in a larger crop that also holds the shadow on the wall and the sideboard (tail_live/wd_shadow/README.md). wd_ctl: WB's entries in the larger crop, nothing added (a check: wb_clock's picture)
const wdHit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];   // WD: two boxes [x0, y0, x1, y1] share a pixel
const W = 2048, H = 1152, LO = -16, HI = 7;   // VD: vc_hair 1043
const CROP = [779, 389, 1243, 1144];   // VD: vc_hair 1097
export const DAY_KEYS = ["L", "]", "[", "0"];   // VD: the feed's keys that act on the day only (va_feed.mjs 137-138)
// VD: the versions of the code the pack was drawn with (pack.json "versions" of both saves, stage 1). A pack naming anything else is refused.
const EXPECT_VERSIONS = {   // VD
  LIGHT_VERSION: "l3c3-gb-light-7", STRANDS_VERSION: "l3g-rb-strands-1", STILL_VERSION: "l3c3-gc-still-1",   // VD
  RULE_VERSION: "tb-rule-1 = ta-rule-1 (hb-rule-2 + the tie's stiff part T as an unsigned solid after HA's addition: check, exact, fix)",   // VD
  TAU_PX: 1.5, COV_LO: 0.005, SC_VERSION: "l7c-sd-1", CLOCK_VERSION: "wb-clock-3", WA_TOD_VERSION: "l4a-wa-tod-1", WC_TOD_VERSION: "l4a-wc-tod-1",   // VD
  LEG_VERSION: "xh-leg-1", VD_VERSION: "vd-live-1",   // VD
};   // VD
const EXPECT_KIT = "aa5081f413778d718eed6605b6111abd25e7198e3f934a1198f3dbec570b4ded";   // VD: the hair layers' kit (pack.json plate.kit)
const ADAPTER_KEYS = ["vendor", "architecture", "device", "description", "driver", "backend"];   // VD: the adapter as the pack names it
const PARTS = ["still_full_sun", "still_full_sky", "still_full_lamp", "still_full_screen", "still_full_ceiling", "kept"];   // VD: what the rest picture reads (reg0: only after a prop moved; not loaded)

// ---- VD: a copy of vc_window/vc_hair.mjs 942-999 (WGSL_WREST and makeWRest), unchanged except: the pack's textures are given
// (still.full as { group: texture }), no own picture (level A), and the uniform buffer's label. The WGSL is the page's text.
// WA: wa_rest, the held pictures made again at the weights in force: code8(view(sum_g c_g x_g)), x_g = the kept region (layer g) inside
// the page's region, FULL_g outside; the sum in the compose's order (sun, sky, lamp, screen, ceiling).
const WGSL_WREST = /* wgsl */ `
struct WU { c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f, c4: vec4f, vt: vec4f, reg: vec4i, }
@group(0) @binding(0) var<uniform> wu: WU;
@group(0) @binding(1) var lut: texture_3d<f32>;
@group(0) @binding(2) var f_sun: texture_2d<f32>;
@group(0) @binding(3) var f_sky: texture_2d<f32>;
@group(0) @binding(4) var f_lamp: texture_2d<f32>;
@group(0) @binding(5) var f_screen: texture_2d<f32>;
@group(0) @binding(6) var f_ceiling: texture_2d<f32>;
@group(0) @binding(7) var kept: texture_2d_array<f32>;
@group(0) @binding(8) var outP: texture_storage_2d<rgba8unorm, write>;
${WGSL_VIEW_TRANSFORM}
@compute @workgroup_size(16, 16) fn cs_wrest(@builtin(global_invocation_id) gid: vec3u) {
  let d = textureDimensions(outP);
  if (gid.x >= d.x || gid.y >= d.y) { return; }
  let q = vec2i(gid.xy);
  let inReg = q.x >= wu.reg.x && q.y >= wu.reg.y && q.x < wu.reg.z && q.y < wu.reg.w;
  var lin: vec3f;
  if (inReg) {
    let r = q - wu.reg.xy;
    lin = textureLoad(kept, r, 0, 0).xyz * wu.c0.xyz + textureLoad(kept, r, 1, 0).xyz * wu.c1.xyz + textureLoad(kept, r, 2, 0).xyz * wu.c2.xyz
        + textureLoad(kept, r, 3, 0).xyz * wu.c3.xyz + textureLoad(kept, r, 4, 0).xyz * wu.c4.xyz;
  } else {
    lin = textureLoad(f_sun, q, 0).xyz * wu.c0.xyz + textureLoad(f_sky, q, 0).xyz * wu.c1.xyz + textureLoad(f_lamp, q, 0).xyz * wu.c2.xyz
        + textureLoad(f_screen, q, 0).xyz * wu.c3.xyz + textureLoad(f_ceiling, q, 0).xyz * wu.c4.xyz;
  }
  textureStore(outP, q, vec4f(code8(view_transform(lin, wu.vt)), 1.0));
}`;
async function makeWRest(device, { lut, still, region, keep }) {   // VK: async (VK1)   // VD: vc_hair 973 (errors unused there; own picture never in level A)
  const module = device.createShaderModule({ code: WGSL_WREST, label: "wa_rest" });   // VD
  const pipe = await device.createComputePipelineAsync({ label: "wa_rest", layout: "auto", compute: { module, entryPoint: "cs_wrest" } });   /* VK: async (VK1) */   // VD
  const u = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "wa-rest-u" });   // VD
  const bgs = new Map();   // VD
  const bg = (kept, out) => {   // VD
    const key = kept.label + ">" + out.label;   // VD
    if (!bgs.has(key)) bgs.set(key, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [   // VD
      { binding: 0, resource: { buffer: u } }, { binding: 1, resource: lut.tex.createView({ dimension: "3d" }) },   // VD
      ...GROUPS.map((g, i) => ({ binding: 2 + i, resource: still.full[g].createView() })),   // VD
      { binding: 7, resource: kept.createView({ dimension: "2d-array" }) }, { binding: 8, resource: out.createView() }] }));   // VD
    return bgs.get(key);   // VD
  };   // VD
  const o = { count: 0 };   // VD
  o.encode = (enc, c15, hold0Tex) => {   // VD
    const a = new Float32Array(28), ai = new Int32Array(a.buffer);   // VD
    for (let g = 0; g < 5; g++) a.set([c15[3 * g], c15[3 * g + 1], c15[3 * g + 2], 0], 4 * g);   // VD
    a.set([LO, HI, lut.N, 0], 20);   // VD
    ai.set(region, 24);   // VD
    device.queue.writeBuffer(u, 0, a);   // VD
    const run = (kept, out) => { const cp = enc.beginComputePass({ label: "wa_rest" }); cp.setPipeline(pipe); cp.setBindGroup(0, bg(kept, out)); cp.dispatchWorkgroups(Math.ceil(W / 16), Math.ceil(H / 16)); cp.end(); };   // VD
    run(keep.hold0, hold0Tex);   // VD
    o.count++;   // VD
  };   // VD
  return o;   // VD
}   // VD
// ---- VD: end of the copy

const same15 = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);   // VD: vc_hair 889
function npyHead(u8) {   // VD: the header of an .npy (as Stage 2's parseNpy reads it) without copying the data: { descr, shape, start }
  const magic = String.fromCharCode(u8[1], u8[2], u8[3], u8[4], u8[5]);   // VD
  if (u8[0] !== 0x93 || magic !== "NUMPY") throw new Error("VD rest: not an .npy file");   // VD
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), major = u8[6];   // VD
  const hlen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true), off = major === 1 ? 10 : 12;   // VD
  let h = ""; for (let i = off; i < off + hlen; i++) h += String.fromCharCode(u8[i]);   // VD
  const d = /'descr':\s*'([^']+)'/.exec(h), f = /'fortran_order':\s*(True|False)/.exec(h), s = /'shape':\s*\(([^)]*)\)/.exec(h);   // VD
  if (!d || !f || !s || f[1] !== "False") throw new Error("VD rest: .npy header " + h);   // VD
  return { descr: d[1], shape: s[1].split(",").map((x) => x.trim()).filter((x) => x.length).map(Number), start: off + hlen };   // VD
}   // VD

export async function createRest(ctx, { device, be, prm, events = [], mark = () => {} }) {   // VD
  const errors = [];   // VD
  const filesRead = [];   // VD: { name, bytes, ms }
  const inputLut = ctx.inputs && ctx.inputs.lut ? String(ctx.inputs.lut).replace(/\\/g, "/") : null;   // VD: the runner's manifest (vb_live/tools/inputs.json)
  if (!inputLut) throw new Error("VD rest: the inputs manifest has no lut");   // VD
  const vend = String((be.info && be.info.vendor) || "").toLowerCase();   // VD: vc_hair 1205-1206
  const adV = vend.includes("nvidia") ? "rtx" : vend.includes("amd") ? "780m" : null;   // VD   // VF: (was ad) the name by the adapter's vendor
  // VF (2026-12-14): restpack=<name> names the saved rest picture to draw from, whatever the adapter: ONE pack can serve every PC (the two
  // adapters' packs differ in 0.36 % of the stills' values, 0 to 13 values a still by more than 1/255). Without it: the pack of this
  // adapter's vendor, and its adapter must be this device's, as before. (pack=save is the live module's own switch.)
  const PACKS = ["rtx", "780m"];   // VF
  const packGiven = prm.restpack !== undefined;   // VF
  const ad = packGiven ? String(prm.restpack) : adV;   // VF: the PACK's name (was: the vendor's)
  if (!PACKS.includes(ad)) throw new Error(packGiven ? "VF rest: --param restpack=" + PACKS.join("|") + " (got " + ad + ")" : "VD rest: unknown adapter vendor " + vend + " (name a pack: --param restpack=rtx)");   // VD   // VF
  const packDir = PACKD + "/" + ad;   // VD
  const clockDir = prm.clockdir === undefined ? "wd_shadow" : String(prm.clockdir);   // WD: the clock's data (default: the larger crop with the pendulum's shadow)
  if (!Object.hasOwn(WB_DIRS, clockDir)) throw new Error("VD rest: --param clockdir=" + Object.keys(WB_DIRS).join("|") + " (got " + clockDir + ")");   // WD
  const WBD = TLP + "/" + WB_DIRS[clockDir].dir;   // WD (was the module's constant TLP + "/wb_clock")
  const READS = [packDir + "/", TLP + "/wa_weights/tod.json", WBD + "/clock.json", WBD + "/bake/index.json", WBD + "/bake/idx.u32", WBD + "/bake/val.f32", inputLut];   // VD: everything this module may read
  const readBytes = async (p) => {   // VD
    const s = String(p).replace(/\\/g, "/");   // VD
    if (!READS.some((r) => (r.endsWith("/") ? s.startsWith(r) : s === r))) throw new Error("VD rest: a read outside the rest tier's files refused: " + s);   // VD
    const t = performance.now(); const b = await window.runner.read(s);   // VD
    filesRead.push({ name: s.startsWith(TLP + "/") ? s.slice(TLP.length + 1) : s, bytes: b.byteLength, ms: +(performance.now() - t).toFixed(1) });   // VD
    return b;   // VD
  };   // VD
  const readJson = async (p) => JSON.parse(new TextDecoder().decode(await readBytes(p)));   // VD
  const cnt = countGpu(device);   // VD: every buffer and texture made below, by label (and kept, for destroy())
  device.pushErrorScope("out-of-memory"); device.pushErrorScope("validation");   // VD
  let built = false;   // VD
  try {   // VD
    // ---- the pack: its json first, refused unless it names this adapter, these versions and this day's table
    const pack = await readJson(packDir + "/pack.json");   // VD
    if (pack.ad !== ad) throw new Error(`VD rest: the pack at ${packDir} is for ${pack.ad}, the adapter is ${ad}`);   // VD
    if (!packGiven) for (const k of ADAPTER_KEYS) if (String(pack.adapter && pack.adapter[k]) !== String(be.info && be.info[k])) throw new Error(`VD rest: the pack's adapter ${k} "${pack.adapter && pack.adapter[k]}" is not this device's "${be.info && be.info[k]}"`);   // VD
    for (const [k, v] of Object.entries(EXPECT_VERSIONS)) if (!pack.versions || pack.versions[k] !== v) throw new Error(`VD rest: the pack's ${k} is "${pack.versions && pack.versions[k]}", expected "${v}"`);   // VD
    if (Object.keys(pack.versions).length !== Object.keys(EXPECT_VERSIONS).length) throw new Error("VD rest: the pack names versions this module does not know: " + Object.keys(pack.versions).join(","));   // VD
    if (CLOCK_VERSION !== EXPECT_VERSIONS.CLOCK_VERSION || WA_TOD_VERSION !== EXPECT_VERSIONS.WA_TOD_VERSION || WC_TOD_VERSION !== EXPECT_VERSIONS.WC_TOD_VERSION) throw new Error("VD rest: the clock or the day's code is not the pack's");   // VD
    if (!pack.plate || pack.plate.kit !== EXPECT_KIT) throw new Error("VD rest: the pack's hair layers kit is not the accepted one");   // VD
    if (pack.W !== W || pack.H !== H || String(pack.CROP) !== String(CROP) || pack.LO !== LO || pack.HI !== HI || String(pack.groups) !== String(GROUPS)) throw new Error("VD rest: the pack's frame, region or groups differ");   // VD
    mark("rest pack json");   // VD
    const tod = await readJson(TLP + "/wa_weights/tod.json");   // VD: vc_hair 1370
    if ((await ctx.sha256(new TextEncoder().encode(JSON.stringify(tod)))) !== pack.todSha256) throw new Error("VD rest: wa_weights/tod.json is not the pack's (todSha256)");   // VD: vc_hair 1377's hash
    // ---- the day (the set-up's weights, vc_hair 1371-1375) and the feed (vc_hair 2897-2908)
    const WCD = wcDay(prm, tod);   // VD
    if (WCD.rate !== 0 || WCD.lampMode !== "auto") throw new Error("VD rest: tod=, todrate=0, lamp=auto (as mode live)");   // VD: vc_hair 2897
    const W0 = WCD.at(0).slice();   // VD: WCUR at the set-up
    const dayhold = prm.dayhold === "1";   // VD
    const clockOn = prm.clock === undefined;   // VD: vc_hair 1571: with tod and no clock= the day's clock; clock=0 none
    if (!clockOn && parseClock(prm.clock) !== null) throw new Error("VD rest: clock=HH:MM:SS is not supported (the day's clock or clock=0)");   // VD
    for (const e of events) if (e.type !== "key" || !DAY_KEYS.includes(String(e.key))) throw new Error("VD rest: an event that is not a key of the day: " + JSON.stringify(e));   // VD
    const feed = createFeed({ tod, wa: { rowAt, lampDefault, weights15, toMin }, dayStartMs: WCD.t0 * 1000, legRows: 0, fabricMode: prm.fabric || "step" });   // VD: legRows 0: no swing (key S refused above)
    for (const e of events) feed.event(e);   // VD
    // ---- the colour table (vc_hair 1295: readNpyP "lut", which the hair layers pass through unchanged)
    const lutNpy = parseNpy(await readBytes(inputLut));   // VD
    const lut = createLutTexture(device, lutNpy);   // VD
    mark("rest lut");   // VD
    // ---- the pack's planes: each file's sha256 against pack.json, then written into rgba32float textures from the file's own bytes
    const byName = Object.fromEntries(pack.parts.map((q) => [q.name, q]));   // VD
    const still = { full: {} };   // VD
    let kept = null;   // VD
    const loads = PARTS.map(async (name) => {   // VD: the six files read together; each uploaded as it arrives
      const q = byName[name];   // VD
      if (!q) throw new Error("VD rest: the pack lacks " + name);   // VD
      const u8 = await readBytes(packDir + "/" + name + ".npy");   // VD
      if (u8.byteLength !== q.fileBytes) throw new Error(`VD rest: ${name}.npy is ${u8.byteLength} bytes, pack.json says ${q.fileBytes}`);   // VD
      const sh = await ctx.sha256(u8);   // VD
      if (sh !== q.fileSha256) throw new Error(`VD rest: ${name}.npy sha256 ${sh} is not pack.json's ${q.fileSha256}`);   // VD
      const hd = npyHead(u8);   // VD
      if (hd.descr !== "<f4" || String(hd.shape) !== String(q.shape) || u8.byteLength - hd.start !== q.dataBytes || q.format !== "rgba32float") throw new Error("VD rest: " + name + " shape/format");   // VD
      const layers = name === "kept" ? 5 : 1, w = name === "kept" ? CROP[2] - CROP[0] : W, h = name === "kept" ? CROP[3] - CROP[1] : H;   // VD
      if (w * h * layers * 16 !== q.dataBytes) throw new Error("VD rest: " + name + " size");   // VD
      const tex = device.createTexture({ size: [w, h, layers], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: name === "kept" ? "vd-rest-kept" : "vd-rest-" + name });   // VD
      device.queue.writeTexture({ texture: tex }, u8, { offset: hd.start, bytesPerRow: w * 16, rowsPerImage: h }, [w, h, layers]);   // VD
      if (name === "kept") kept = tex; else still.full[name.slice("still_full_".length)] = tex;   // VD
    });   // VD
    await Promise.all(loads);   // VD
    for (const g of GROUPS) if (!still.full[g]) throw new Error("VD rest: no still plane " + g);   // VD
    mark("rest pack uploaded");   // VD
    // ---- the held picture (vc_hair makeDisplay 836-838: hold0's format and usage) and its remake
    const hold0 = device.createTexture({ size: [W, H], format: "rgba8unorm", usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING, label: "qb-hold0" });   // VD
    const wrm = await makeWRest(device, {   /* VK: async (VK1) */ lut, still, region: CROP, keep: { hold0: kept } });   // VD
    // ---- the clock (vc_hair 1570-1589), its time the feed's (vc_hair 1583-1584, 2991)
    let clk = { Th: WCD.t0 * 60, Tp: WCD.t0 * 60 };   // VD
    let CLK = null;   // VD
    if (clockOn) {   // VD
      await device.queue.onSubmittedWorkDone();   // VD: vc_hair 1575
      const C = await readJson(WBD + "/clock.json");   // VD
      const index = await readJson(WBD + "/bake/index.json");   // VD
      const view = (b, T) => (b.byteOffset % 4 === 0 ? new T(b.buffer, b.byteOffset, b.byteLength / 4) : new T(b.slice().buffer));   // VD: vc_hair 1578
      const idx = view(await readBytes(WBD + "/bake/idx.u32"), Uint32Array);   // VD
      const val = view(await readBytes(WBD + "/bake/val.f32"), Float32Array);   // VD
      if (idx.length * 16 !== val.length || idx.length !== index.entries) throw new Error("VD rest: the clock's bake sizes");   // VD
      if (String(C.crop) !== String(WB_DIRS[clockDir].crop) || String(index.crop) !== String(C.crop)) throw new Error("VD rest: the clock's crop is not the one clockdir=" + clockDir + " names");   // WD
      if (wdHit(C.crop, CROP)) throw new Error("VD rest: the clock's crop reaches into the kept region");   // WD
      CLK = await createClock(device, { lut, lo: LO, hi: HI, full: still.full, W, H, C, index, idx, val, T0: WCD.t0 * 60, timeAt: () => clk, errors });   // VD
      await device.queue.onSubmittedWorkDone();   // VD: vc_hair 1587
      mark("rest clock");   // VD
    }   // VD
    // ---- the presenter (vc_hair 2678-2679)
    const P = await createPresenter(device, { errors });   // VD
    mark("rest presenter");   // VD
    built = true;   // VD
    const e1 = await device.popErrorScope(), e2 = await device.popErrorScope();   // VD
    if (e1) errors.push({ source: "rest build validation", message: String(e1.message) });   // VD
    if (e2) errors.push({ source: "rest build out-of-memory", message: String(e2.message) });   // VD
    if (e1 || e2) throw new Error("VD rest: the build's error scope: " + String((e1 || e2).message));   // VD

    // ---- the frames
    let p = 0, WCUR = W0.slice(), Lw = W0.slice(), lamHeld, lastMs = -Infinity, lastClk = null, firstDone = null, forcePresent = false;   // VD
    const st = { frames: 0, draws: 0, remakes: 0, clockPasses: 0, idle: 0, keys: [] };   // VD
    const WORLD = () => ({ propsPick: null, grips: null, fabricAwake: false, propsClicks: 0 });   // VD: no props, no fabric, no clicks
    let resolveFirst; const firstPicture = new Promise((ok) => { resolveFirst = ok; });   // VD
    const tickFeed = (ms) => {   // VD: vc_hair 2929-2991 for what the rest picture reads
      if (!(ms > lastMs)) throw new Error(`VD rest: tick at ${ms} ms is not after ${lastMs}`);   // VD
      lastMs = ms;   // VD
      const o = feed.tick(ms, WORLD());   // VD
      if (o.took.length || o.fabric.length || o.prepare || o.leg !== null || o.hair.s.length || o.props.ops.some((op) => op[0] !== "step")) throw new Error("VD rest: the feed ordered something beyond the day at " + ms);   // VD
      for (const k of o.keys) st.keys.push({ p, ...k });   // VD
      if (prm.test !== "1" && st.keys.length > 200) st.keys.splice(0, st.keys.length - 100);   // VJ: decision 10: the day keys a ring of at most 200 (100 kept at each cut) under test=0
      if (dayhold) { if (o.day.lam !== lamHeld) { lamHeld = o.day.lam; Lw = weights15(rowAt(tod, WCD.t0 / 60), o.day.lam); } }   // VD: vc_hair 2989
      else if (o.day.w) Lw = o.day.w.slice();   // VD: vc_hair 2990
      clk = { Th: o.clock.daySec * 60, Tp: WCD.t0 * 60 + o.clock.pageS * 60 };   // VD: vc_hair 2991
      return o;   // VD
    };   // VD
    // one frame: returns { wCh, drew, ps }; always=true draws (and presents) even when nothing changed (fixed ticks: as the hair page)
    const drawFrame = (always) => {   // VD
      const wCh = p > 0 && !same15(Lw, WCUR);   // VD: waApply (vc_hair 890-896); frame 0 keeps the set-up's weights (3181)
      if (wCh) WCUR = Lw.slice();   // VD
      const ps = CLK ? CLK.at(p) : null;   // VD: the clock's positions at the feed's time
      const ck = ps ? ps.tags.p + ps.tags.h + ps.tags.m : "";   // VD
      const need = always || p === 0 || wCh || ck !== lastClk || forcePresent;   // VD
      lastClk = ck;   // VD
      if (!need) { st.idle++; return { wCh, drew: false, ps }; }   // VD
      const enc = device.createCommandEncoder({ label: "vd-rest" });   // VD
      if (p === 0 || wCh) { wrm.encode(enc, WCUR, hold0); st.remakes++; }   // VD: vc_hair 3095 (frame 0: the remade picture, R1a)
      if (CLK) { CLK.encode(enc, p, WCUR, hold0); st.clockPasses++; }   // VD: vc_hair 3106
      P.encode(enc, hold0);   // VD: vc_hair 3107
      device.queue.submit([enc.finish()]);   // VD
      st.draws++; forcePresent = false;   // VD
      if (p === 0) {   // VD: the first picture: after frame 0's GPU work (present included) is complete
        cnt.stop();   // VD: what the rest tier made is counted to here (readbacks after this are not)
        firstDone = device.queue.onSubmittedWorkDone().then(() => { mark("first picture"); resolveFirst(performance.now()); });   // VD
      }   // VD
      return { wCh, drew: true, ps };   // VD
    };   // VD
    async function read8(tex) {   // VD: vc_hair 1407-1417 (the same bytes: R G B of each texel)
      const bpr = W * 4, rb = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });   // VD
      const enc = device.createCommandEncoder();   // VD
      enc.copyTextureToBuffer({ texture: tex }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: H }, [W, H, 1]);   // VD
      device.queue.submit([enc.finish()]);   // VD
      await rb.mapAsync(GPUMapMode.READ);   // VD
      const src = new Uint8Array(rb.getMappedRange()), o = new Uint8Array(W * H * 3);   // VD
      for (let i = 0, j = 0; i < W * H; i++, j += 4) { o[3 * i] = src[j]; o[3 * i + 1] = src[j + 1]; o[3 * i + 2] = src[j + 2]; }   // VD
      rb.unmap(); rb.destroy();   // VD
      return o;   // VD
    }   // VD
    const R = {   // VD
      version: VD_REST_VERSION, firstPicture, errors, filesRead, st, ad, adV, packGiven, packDir, clockDir,   /* VF: adV, packGiven */   // VD   // WD: clockDir
      get bytes() { return cnt.bytes; },   // VD
      info: { ad, pack: { made: pack.made, parts: pack.parts.filter((q) => PARTS.includes(q.name)).map((q) => ({ name: q.name, fileSha256: q.fileSha256, fileBytes: q.fileBytes })) }, versions: { FRAME_PASS_VERSION, CLOCK_VERSION, WA_TOD_VERSION, WC_TOD_VERSION, FEED_VERSION, PRESENT_VERSION },   // VD
        t0Sec: WCD.t0, w0: W0.map((x) => Math.fround(x)), dayhold, clock: clockOn, events: events.length },   // VD
      canvas: P.canvas,   // VD
      // fixed ticks: one frame at page time ms, drawn, read back and hashed (as vc_hair 3324-3326)
      async frame(ms, { img = false } = {}) {   // VD
        const o = tickFeed(ms);   // VD
        const d = drawFrame(true);   // VD
        if (p === 0) await firstDone;   // VD
        const px = await read8(hold0);   // VD
        const row = { p, ms, imgSha256: await ctx.sha256(px), w: WCUR.map((x) => Math.fround(x)), day: { sec: o.day.sec, lam: o.day.lam, ramping: o.day.ramping, gliding: o.day.gliding } };   // VD
        if (d.wCh) row.wChanged = true;   // VD
        if (d.ps) row.clk = { m: d.ps.m, h: d.ps.h, p: d.ps.p };   // VD
        if (o.keys.length) row.keys = o.keys;   // VD
        if (img) row._img = px;   // VD
        p++; st.frames++;   // VD
        return row;   // VD
      },   // VD
      // on the clock: frame 0 now, then a heartbeat per animation frame until restms of page time
      runClock({ restms, sched = "t60" }) {   // VD
        if (p !== 0) throw new Error("VD rest: runClock after frames");   // VD
        const beats = [];   // VD: the intervals between heartbeats (ms)
        const t0c = performance.now();   // VD: the page's clock (vc_hair 2933: tClock0 at frame 0)
        tickFeed(0); drawFrame(false); p++; st.frames++;   // VD: frame 0
        R.beats = beats; R.t0c = t0c;   // VD stage 3: the live list of intervals and the clock's origin (the staged page reads them while the clock runs)
        return new Promise((done, fail) => {   // VD
          R.endClock = () => { R._stopped = true; R._clock = { beats, sched: mode, t0c, ms: performance.now() - t0c, frames: p }; done(R._clock); return R._clock; };   // VD stage 3: end the clock run now (the staged page's end)
          let lastBeat = performance.now(), mode = sched, rafSeen = false;   // VD
          let due = performance.now();   // VD: t60: the next beat's due time (1000/60 ms apart, drift-corrected; a late beat is not made up)
          const next = () => {   // VD
            if (R._stopped) return;   // VD
            if (mode === "raf") { requestAnimationFrame(beat); return; }   // VD
            if (mode === "t60") { const now = performance.now(); due = Math.max(due + 1000 / 60, now); setTimeout(beat, Math.max(0, due - now)); return; }   // VD
            setTimeout(beat, 4);   // VD
          };   // VD
          const beat = () => {   // VD
            if (R._stopped) return;   // VD
            const now = performance.now();   // VD
            if (mode === "raf") rafSeen = true;   // VD
            beats.push(now - lastBeat); lastBeat = now;   // VD
            if (prm.test !== "1" && beats.length > 1200) beats.splice(0, beats.length - 600);   // VJ: decision 10: a ring of at most 1200 (600 kept at each cut) under test=0
            const ms = now - t0c;   // VD
            if (ms > restms) { R._clock = { beats, sched: mode, t0c, ms, frames: p }; done(R._clock); return; }   // VD
            try { tickFeed(ms); drawFrame(false); p++; st.frames++; } catch (e) { fail(e); return; }   // VD
            next();   // VD
          };   // VD
          R._resumeLoop = () => { lastBeat = performance.now(); forcePresent = true; next(); };   // VD
          if (mode === "raf") setTimeout(() => { if (!rafSeen && !R._stopped) { mode = "timeout(4ms): no animation frame in 500 ms"; next(); } }, 500);   // VD: a hidden window may give no animation frames
          next();   // VD
        });   // VD
      },   // VD
      // VJ: the still mode (decision 8): one picture with the clock and the day's light held at daySec (seconds of the day); the
      // weights wcDay({ ...prm, tod: that time }).at(0) (a rest view started there), the clock at that second; remade and presented
      async still(daySec, { read = false } = {}) {   // VJ
        daySec = ((Number(daySec) % 86400) + 86400) % 86400;   // VU: a time of day whatever the caller counted (24:00:00 is none: wcDay refuses it)
        const hh = Math.floor(daySec / 3600), mm = Math.floor((daySec % 3600) / 60), ss = Math.floor(daySec % 60);   // VJ
        const todS = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;   // VJ
        const Wd = wcDay({ ...prm, tod: todS }, tod);   // VJ
        WCUR = Wd.at(0).slice(); forcePresent = true;   // VJ: the still picture's weights; Lw (the rest view's own) is kept, so that the next normal frame remakes the picture with them
        clk = { Th: Wd.t0 * 60, Tp: Wd.t0 * 60 };   // VJ: as frame 0 of that rest view (pageS 0)
        const ps = CLK ? CLK.at(p) : null;   // VJ
        const enc = device.createCommandEncoder({ label: "vd-rest still" });   // VJ
        wrm.encode(enc, WCUR, hold0); st.remakes++;   // VJ
        if (CLK) { CLK.encode(enc, p, WCUR, hold0); st.clockPasses++; }   // VJ
        P.encode(enc, hold0); device.queue.submit([enc.finish()]); st.draws++; st.stills = (st.stills || 0) + 1;   // VJ
        lastClk = ps ? ps.tags.p + ps.tags.h + ps.tags.m : "";   // VJ
        if (p === 0) { cnt.stop(); firstDone = device.queue.onSubmittedWorkDone().then(() => { mark("first picture"); resolveFirst(performance.now()); }); await firstDone; }   // VJ
        p++; st.frames++;   // VJ
        const row = { still: todS, daySec, w: WCUR.map((x) => Math.fround(x)) };   // VJ
        if (ps) row.clk = { m: ps.m, h: ps.h, p: ps.p };   // VJ
        if (read) { const px = await read8(hold0); row.imgSha256 = await ctx.sha256(px); }   // VJ
        return row;   // VJ
      },   // VJ
      async readPicture() { await device.queue.onSubmittedWorkDone(); return ctx.sha256(await read8(hold0)); },   // VJ: the picture held now (still mode's rows)
      _stopped: false,   // VD
      stop() { R._stopped = true; },   // VD
      resume() { if (!R._stopped) return; R._stopped = false; if (R._resumeLoop) R._resumeLoop(); else forcePresent = true; },   // VD
      async destroy() {   // VD: every object this module made destroyed, the canvas removed, the references dropped
        R._stopped = true;   // VD
        await device.queue.onSubmittedWorkDone();   // VD
        let n = 0; for (const o of cnt.objects) { try { o.destroy(); n++; } catch {} }   // VD
        cnt.objects.length = 0;   // VD
        if (P.canvas && P.canvas.parentNode) P.canvas.parentNode.removeChild(P.canvas);   // VD
        CLK = null; kept = null; for (const g of GROUPS) delete still.full[g];   // VD
        R.destroyed = { objects: n, t: performance.now() };   // VD
        return R.destroyed;   // VD
      },   // VD
    };   // VD
    return R;   // VD
  } finally {   // VD
    if (!built) { try { await device.popErrorScope(); await device.popErrorScope(); } catch {} cnt.stop(); }   // VD
  }   // VD
}   // VD
