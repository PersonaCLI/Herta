import {fieldNodes} from "../../vd_stage/field_codec.mjs";
// JOB L3c2, unit EB: the live chain in the page, and its gate measures (own code). Called by eb_test.mjs mode=live.
//   Worker (solver + rows) -> rows / lockT upload -> GPU skin -> GPU rule (point pass, fibre sweeps) -> EA's drawing
//   (ea_draw/strands_ea.mjs, unchanged: its points pass forms rest + d', its GPU order, its strands and compose).
// params: runs=rec | sweep | <deg:speed,...>   variant=1|2   useW=1|0   measure=1|0   tsel=0.0005
//         render=<frames, "clip", "all"> (png of the full frame; "all" writes jpg)   crops=<frames> (the clip crop's linear
//         rgba, EB6)   positions=<frames> (EA's position buffer read back, npy)   lamsave=<frames> (lambda and flags)
//         tag=<name prefix of the outputs>
// Outputs (in --out): <tag>_<run>_frames.json (per frame: the measures), sel/<tag>_<run>_partK.bin (float32 records
// frame, point (u32 bits), x, y, z: the points the field pre-selects for the exact test), samp/<tag>_<run>.bin (the same
// for the one-in-4096 sample of moved points not selected), img/, crop/, pos/.
import { createLutTexture, GROUPS } from "/live/gpu/frame_pass.mjs";
import { cameraA1, cameraUniform } from "/live/gpu/camera.mjs";
import { createTailRendererEA, STRANDS_VERSION } from "/live/ea_draw/strands_ea.mjs";
import { createRuleGPU, RULE_VERSION } from "/live/eb_motion/chain/rule_gpu.mjs";
import { createMeasureGPU, NST, NHIST, SEL_CAP, SAMP_CAP } from "/live/eb_motion/chain/measure_gpu.mjs";
import { okeyToF32 } from "/live/eb_motion/chain/skin_gpu.mjs";
import { startWorker, readBytes, readJson, SWEEP } from "/live/eb_motion/tools/eb_test.mjs";

const W = 2048, H = 1152, LO = -16, HI = 7;
const CROP = [779, 389, 1243, 1144];
import { VF } from "../../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const EBP = VF.live + "/eb_motion/prep";
const fstr = (f) => String(f).padStart(4, "0");
export const CLIP = (() => { const o = [0]; for (let f = 33; f <= 321; f += 2) o.push(f); return o; })();

function parseFrames(s) {
  if (!s) return new Set();
  if (s === "clip") return new Set(CLIP);
  if (s === "all") { const o = new Set(); for (let f = 0; f <= 720; f++) o.add(f); return o; }
  return new Set(s.split(",").map(Number));
}

export async function loadField(step = null, device=null, verify=false, streams=null) {
  if(streams){
    if(!device)throw Error("Unsupported field layout");
    if(step)await step("decode");
    const [field,nodes]=await Promise.all([
      streams.take("collision"),fieldNodes(device,VF.live,readBytes,verify,streams.take("bricks"))
    ]);
    return {...field,nodes};
  }   // app step 7: step(name), if given, is awaited before each file (the host may hold the build there)
  const meta = await readJson(EBP + "/field.json");
  const u8 = async (n) => { if (step) await step(n); const u=await readBytes(EBP + "/" + n); return !u.byteOffset && u.byteLength===u.buffer.byteLength ? u : u.slice(); };
  const t = await u8("field_table.i32"), c = await u8("field_core.u8"), co = await u8("field_coarse.u16"), no = device
    ? await fieldNodes(device,VF.live,readBytes,verify) : await u8("field_nodes.u16");
  const blist = { meta: await readJson(EBP + "/blists.json"), off: new Uint32Array((await u8("blist_off.u32")).buffer), idx: new Uint32Array((await u8("blist_idx.u32")).buffer),
    tris: new Float32Array((await u8("blist_tris.f32")).buffer), guard: new Float32Array((await u8("guard_pt.f32")).buffer) };
  return { meta, table: new Int32Array(t.buffer), core: c, coarse: new Uint16Array(co.buffer), nodes: device ? no : new Uint16Array(no.buffer), blist };
}

export async function setupChain(ctx, { device, be, rest, N, restBuf, skin, draw = true, light = true }) {
  const fibreOff = (await ctx.readNpy("fibre_off")).data;
  const F = fibreOff.length - 1;
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const offBuf = mk(new Uint32Array(fibreOff.buffer, fibreOff.byteOffset, fibreOff.length), "eb-off");
  const dispBuf = device.createBuffer({ size: N * 12, usage: SB, label: "eb-disp" });   // d' (EA's geo.disp)
  const rd = rest.data;
  const restLen = new Float32Array(N);
  for (let f = 0; f < F; f++) for (let b = fibreOff[f]; b < fibreOff[f + 1] - 1; b++) restLen[b] = Math.hypot(rd[3 * b + 3] - rd[3 * b], rd[3 * b + 4] - rd[3 * b + 1], rd[3 * b + 5] - rd[3 * b + 2]);
  const field = await loadField();
  const rule = await createRuleGPU(device, { field, restBuf, dUBuf: skin.B.dU, dOutBuf: dispBuf, offBuf, restLen, nPoints: N, nFibres: F, errors: be.errors });
  const out = { F, fibreOff, offBuf, dispBuf, rule, field, restLen };
  if (draw) {
    const cam = cameraA1(await readJson(ctx.inputs.camera));
    const camU = cameraUniform(cam);
    const lut = createLutTexture(device, await ctx.readNpy("lut"));
    const radBuf = mk((await ctx.readNpy("radius")).data, "eb-rad");
    let lightBuf, lightSha = null;
    if (light) { const L = await ctx.readNpy("light"); lightSha = await ctx.sha256(L.data); lightBuf = mk(L.data, "eb-light"); }
    else lightBuf = mk(new Float32Array(N * 15), "eb-light0");
    const still = { full: {}, base: {} };
    for (const scn of ["full", "base"]) for (const g of GROUPS) still[scn][g] = be.textureFromNpy(await ctx.readNpy(`${scn}_${g}`), { label: `${scn}_${g}` }).gpu;
    still.mask = be.textureFromNpy(await ctx.readNpy("mask_g0"), { label: "mask_g0" }).gpu;
    still.depth = be.textureFromNpy(await ctx.readNpy("still_depth"), { label: "still_depth" }).gpu;
    const geo = { rest: restBuf, disp: dispBuf, rad: radBuf, light: lightBuf, off: offBuf, nPoints: N, nFibres: F };
    const R = await createTailRendererEA(device, { lut, lo: LO, hi: HI, geo, still, W, H, kernel: "tent", M: 3, errors: be.errors });
    R.setUniforms(camU, [1, 1, 1, 1, 1], { fx: cam.fx, widthScale: 1 });
    Object.assign(out, { R, cam, camU, lut, lightBuf, lightSha, radBuf, stillBytes: 10 * W * H * 16 + 2 * W * H * 4 });
  }
  return out;
}

async function pngOf(img, type = "image/png", quality = 0.92) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  const d = img.data;
  for (let i = 0; i < W * H; i++) { rgba[4 * i] = d[3 * i]; rgba[4 * i + 1] = d[3 * i + 1]; rgba[4 * i + 2] = d[3 * i + 2]; rgba[4 * i + 3] = 255; }
  const cv = new OffscreenCanvas(W, H);
  cv.getContext("2d").putImageData(new ImageData(rgba, W, H), 0, 0);
  const blob = await cv.convertToBlob({ type, quality });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function runLive(ctx, { device, be, res, readBuffer, rest, N, restBuf, skin, prm }) {
  const C = await setupChain(ctx, { device, be, rest, N, restBuf, skin, draw: true });
  const { rule, R } = C;
  const meas = await createMeasureGPU(device, rule, { restBuf, dUBuf: skin.B.dU, dLBuf: C.dispBuf, offBuf: C.offBuf, nPoints: N, errors: be.errors });
  const variant = Number(prm.variant || 1), useW = Number(prm.useW ?? 1), measure = prm.measure !== "0";
  const tSel = Number(prm.tsel || 0.0005);
  rule.set({ variant, useW });
  { const enc = device.createCommandEncoder(); rule.encodeLevel(enc); device.queue.submit([enc.finish()]); }
  const tag = prm.tag || `v${variant}w${useW}`;
  const runs = prm.runs === "sweep" ? SWEEP : (!prm.runs || prm.runs === "rec") ? [{ deg: 0, speed: 1, rec: true }] : prm.runs.split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const render = parseFrames(prm.render), crops = parseFrames(prm.crops), positions = parseFrames(prm.positions), lamsave = parseFrames(prm.lamsave);
  const renderAll = prm.render === "all";
  res.setup = { RULE_VERSION, STRANDS_VERSION, variant, useW, tSel, fieldMeta: C.field.meta, ruleBytes: rule.bytes, fieldBytes: rule.fieldBytes, guardBytes: rule.guardBytes, skinBytes: skin.bytes, lightSha: C.lightSha, rendererTexBytes: R.texBytes, rendererBufBytes: R.bufBytes, stillBytes: C.stillBytes };
  // the levels, once (and their hash: static)
  res.levSha256 = await ctx.sha256(new Uint8Array(await readBuffer(rule.F.lev, N * 4)));
  const out8 = { kind: "tex", w: W, h: H, format: "rgba8unorm", family: "unorm8", channels: 4, logicalChannels: 4, npyShape: null, label: "eb-out8", gpu: R.T.out8 };
  async function readLin(box) {
    const [x0, y0, x1, y1] = box, cw = x1 - x0, ch = y1 - y0, bpr = Math.ceil((cw * 16) / 256) * 256;
    const rb = device.createBuffer({ size: bpr * ch, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: R.T.lin, origin: { x: x0, y: y0 } }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: ch }, [cw, ch]);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(rb.getMappedRange()), o = new Uint8Array(cw * 16 * ch);
    for (let y = 0; y < ch; y++) o.set(src.subarray(y * bpr, y * bpr + cw * 16), y * cw * 16);
    rb.unmap(); rb.destroy();
    return { data: new Float32Array(o.buffer), shape: [ch, cw, 4] };
  }
  res.runs = [];
  for (const run of runs) {
    const name = `${tag}_d${run.deg}_s${run.speed}`;
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    const per = [];
    let selParts = 0, selBuf = [], selBytes = 0, selTotal = 0, sampAll = [], overflow = 0;
    const flushSel = async () => {
      if (!selBuf.length) return;
      const tot = selBuf.reduce((a, b) => a + b.length, 0), all = new Float32Array(tot);
      let o = 0; for (const b of selBuf) { all.set(b, o); o += b.length; }
      await ctx.writeNpy(`sel/${name}_part${selParts++}.npy`, { dtype: "float32", shape: [tot / 5, 5], data: all });
      selBuf = []; selBytes = 0;
    };
    const t0 = performance.now();
    let next = Wk.frame();
    for (let f = 0; f <= 720; f++) {
      const fr = await next;
      if (f < 720) next = Wk.frame();
      skin.upload(fr.rows, fr.lockT);
      if (measure) { meas.reset(f, tSel); meas.resetHist(); rule.clearStats(); }
      const enc = device.createCommandEncoder({ label: "eb-frame" });
      skin.encode(enc);
      rule.encodePoint(enc);
      rule.encodeSweep(enc);
      if (measure) meas.encode(enc);
      const draw = renderAll || render.has(f) || crops.has(f) || positions.has(f);
      if (draw) { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu" }); }
      device.queue.submit([enc.finish()]);
      const row = { f, solverMs: +fr.solverMs.toFixed(3), rowsMs: +fr.rowsMs.toFixed(3) };
      if (measure) {
        const st = new Uint32Array((await readBuffer(meas.B.st, NST * 4)).buffer);
        const fs = new Uint32Array((await readBuffer(rule.F.fstat, 32)).buffer);
        const k = (i) => okeyToF32(st[i]);
        Object.assign(row, { moved: st[0], held: st[1], ownHit: st[2], below0: st[3], below025: st[4], minMarginMm: st[0] ? k(5) * 1e3 : null, maxHoldMm: st[1] ? k(6) * 1e3 : 0,
          sel: st[7], selOverflow: st[8], samp: st[9], segOver: st[10], segUnder: st[11], minRatio: k(12), maxRatio: k(13), bendMaxDeg: st[22] ? k(14) : 0, bendsNonzero: st[22],
          pathCrossBFree: st[15], endInB: st[16], marchCap: st[17], intervalsFallback: st[18], sInBStretch: st[19], mid025: st[20], mid0: st[26], minMidMarginMm: st[21] !== 0xffffffff ? k(21) * 1e3 : null,
          maxDispMm: st[0] ? k(23) * 1e3 : 0, guardHeld: st[27], fibresHeld: fs[0], fibresRounds: fs[1], fibresFallback: fs[2] });
        if (st[22]) {
          const hist = new Uint32Array((await readBuffer(meas.B.hist, NHIST * 4)).buffer);
          const NA = N - 2 * C.F, zeros = NA - st[22];
          const q = (p) => { const target = p * (NA - 1); let a = zeros; if (a > target) return 0; for (let i = 0; i < NHIST; i++) { a += hist[i]; if (a > target) return (i + 1) * 0.02; } return 90; };
          row.bendP99Deg = q(0.99); row.bendP999Deg = q(0.999);
        } else { row.bendP99Deg = 0; row.bendP999Deg = 0; }
        const ns = Math.min(st[7], SEL_CAP);
        overflow += st[8];
        if (ns) {
          const raw = new Uint32Array((await readBuffer(meas.B.sel, ns * 16)).buffer);
          const recs = new Float32Array(ns * 5), ru = new Uint32Array(recs.buffer);
          for (let i = 0; i < ns; i++) { ru[i * 5] = f; ru[i * 5 + 1] = raw[i * 4]; ru[i * 5 + 2] = raw[i * 4 + 1]; ru[i * 5 + 3] = raw[i * 4 + 2]; ru[i * 5 + 4] = raw[i * 4 + 3]; }
          selBuf.push(recs); selBytes += recs.byteLength; selTotal += ns;
          if (selBytes > 96 * 2 ** 20) await flushSel();
        }
        const nsamp = Math.min(st[9], SAMP_CAP);
        if (nsamp) {
          const raw = new Uint32Array((await readBuffer(meas.B.samp, nsamp * 16)).buffer);
          const recs = new Float32Array(nsamp * 5), ru = new Uint32Array(recs.buffer);
          for (let i = 0; i < nsamp; i++) { ru[i * 5] = f; ru[i * 5 + 1] = raw[i * 4]; ru[i * 5 + 2] = raw[i * 4 + 1]; ru[i * 5 + 3] = raw[i * 4 + 2]; ru[i * 5 + 4] = raw[i * 4 + 3]; }
          sampAll.push(recs);
        }
      } else if (!draw && f % 30 === 0) await device.queue.onSubmittedWorkDone();
      if (positions.has(f)) {
        const got = new Float32Array((await readBuffer(R.B.pos, N * 12)).buffer);
        row.pos = await ctx.writeNpy(`pos/${name}_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: got });
        const dd = new Float32Array((await readBuffer(C.dispBuf, N * 12)).buffer);
        row.dispSha256 = await ctx.sha256(dd);
      }
      if (lamsave.has(f)) {
        const lam = new Float32Array((await readBuffer(rule.F.lam, N * 4)).buffer);
        const pf = new Uint32Array((await readBuffer(rule.F.pflag, N * 4)).buffer);
        await ctx.writeNpy(`lam/${name}_${fstr(f)}.npy`, { dtype: "float32", shape: [N], data: lam });
        await ctx.writeNpy(`lam/${name}_${fstr(f)}_flags.npy`, { dtype: "uint32", shape: [N], data: pf });
        const dd = new Float32Array((await readBuffer(C.dispBuf, N * 12)).buffer);
        await ctx.writeNpy(`lam/${name}_${fstr(f)}_disp.npy`, { dtype: "float32", shape: [N, 3], data: dd });
      }
      if (render.has(f) || renderAll) {
        const img = await be.readTexture(out8, { channels: 3 });
        const bytes = await pngOf(img, renderAll ? "image/jpeg" : "image/png", 0.93);
        row.img = (await window.runner.write(`img/${name}/f_${fstr(f)}.${renderAll ? "jpg" : "png"}`, bytes)).sha256;
      }
      if (crops.has(f)) {
        const c = await readLin(CROP);
        row.crop = (await ctx.writeNpy(`crop/${name}/c_${fstr(f)}.npy`, { dtype: "float32", shape: c.shape, data: c.data })).sha256;
      }
      per.push(row);
      if (f % 120 === 0) ctx.log(`${name} frame ${f} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    await flushSel();
    if (sampAll.length) {
      const tot = sampAll.reduce((a, b) => a + b.length, 0), all = new Float32Array(tot); let o = 0; for (const b of sampAll) { all.set(b, o); o += b.length; }
      await ctx.writeNpy(`samp/${name}.npy`, { dtype: "float32", shape: [tot / 5, 5], data: all });
    }
    const wst = await Wk.stats();
    Wk.terminate();
    await ctx.writeJson(`frames/${name}.json`, per);
    const mx = (k) => Math.max(...per.map((r) => r[k] ?? -Infinity));
    const mn = (k) => Math.min(...per.filter((r) => r[k] != null).map((r) => r[k]));
    const summ = { ...run, name, ms: performance.now() - t0, solverAsleep: wst.stats.asleep, nanResets: wst.stats.nanResets, workerTiming: wst.timing };
    if (measure) Object.assign(summ, { selTotal, selParts, overflow, maxHeld: mx("held"), maxHoldMm: mx("maxHoldMm"), minMarginMm: mn("minMarginMm"), below025Frames: per.filter((r) => r.below025 > 0).length,
      segOverMax: mx("segOver"), segUnderMax: mx("segUnder"), maxRatio: mx("maxRatio"), minRatio: mn("minRatio"), bendP999MaxDeg: mx("bendP999Deg"), bendMaxDeg: mx("bendMaxDeg"),
      pathCrossBFreeMax: mx("pathCrossBFree"), endInBMax: mx("endInB"), marchCapTotal: per.reduce((a, r) => a + r.marchCap, 0), fallbackTotal: per.reduce((a, r) => a + r.intervalsFallback, 0),
      mid025Max: mx("mid025"), guardHeldMax: mx("guardHeld"), guardHeldTotal: per.reduce((a, r) => a + (r.guardHeld || 0), 0), minMidMarginMm: mn("minMidMarginMm"), maxDispMm: mx("maxDispMm") });
    res.runs.push(summ);
    ctx.log(`run ${name} done ${JSON.stringify(summ).slice(0, 600)}`);
  }
}

// EB8: the recorded flick running live for its 721 frames, as fast as the frame allows (no measures): per stage GPU
// time (Stage 2's timestamp instrument), the Worker's solver and rows time, the main thread's time per frame (upload,
// encode, submit), the whole frame's wall time. params: variant, step (every step-th fibre drawn), ws (width scale),
// loops (the 721 frames repeated, a fresh Worker each time), warm (frames not counted at the start of each loop)
export async function runTiming(ctx, { device, be, res, readBuffer, rest, N, restBuf, skin, prm }) {
  const { createGpuTimer, INSTRUMENT_VERSION } = await import("/s2/engine/fast2/pace/instrument_pace2.mjs");
  const C = await setupChain(ctx, { device, be, rest, N, restBuf, skin, draw: true });
  const { rule, R } = C;
  const variant = Number(prm.variant || 1), step = Number(prm.step || 1), ws = Number(prm.ws || 1), loops = Number(prm.loops || 1), warm = Number(prm.warm || 30);
  rule.set({ variant, useW: 1 });
  { const enc = device.createCommandEncoder(); rule.encodeLevel(enc); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone(); }
  R.setStep(step);
  R.setUniforms(C.camU, [1, 1, 1, 1, 1], { fx: C.cam.fx, widthScale: ws });
  const nDrawn = Math.ceil(C.F / step);
  const timer = createGpuTimer(be, null, { ring: 8, maxPasses: 16 });
  const names = ["eb_skin", "eb_rule_point", "eb_rule_sweep", "ea_points", "ea_keys", "ea_sort", "ea_depth", "ea_strands", "ea_compose"];
  const per = Object.fromEntries([...names, "gpu_total"].map((n) => [n, []]));
  const wall = [], main = [], solver = [], rows = [], workerMs = [], waitWorker = [];
  let fi = 0;
  const frameIds = [];
  try {
    for (let L = 0; L < loops; L++) {
      const Wk = startWorker(0, 1);
      await Wk.init();
      let next = Wk.frame();
      for (let f = 0; f <= 720; f++) {
        const t0 = performance.now();
        const fr = await next;
        const tw = performance.now();
        if (f < 720) next = Wk.frame();
        await timer.beginFrame(fi);
        const tm = performance.now();
        skin.upload(fr.rows, fr.lockT);
        const enc = device.createCommandEncoder({ label: "eb-frame" });
        skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
        R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu", nFibresDrawn: nDrawn });
        device.queue.submit([enc.finish()]);
        const tmEnd = performance.now();
        timer.endFrame();
        await device.queue.onSubmittedWorkDone();
        if (f >= warm) { wall.push(performance.now() - t0); main.push(tmEnd - tm); solver.push(fr.solverMs); rows.push(fr.rowsMs); workerMs.push(fr.workerMs); waitWorker.push(tw - t0); frameIds.push(fi); }
        fi++;
      }
      Wk.terminate();
    }
    await timer.flush();
  } finally { timer.restore(); }
  let missing = 0;
  for (const i of frameIds) {
    const r = timer.take(i);
    if (!r || r.error) { missing++; continue; }
    let tot = 0;
    for (let k = 0; k < r.labels.length; k++) { const v = (r.d[2 * k + 1] - r.d[2 * k]) / 1e6; if (per[r.labels[k]]) { per[r.labels[k]].push(v); tot += v; } }
    per.gpu_total.push(tot);
  }
  const stat = (a) => { const s = a.slice().sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; return s.length ? { n: s.length, median_ms: q(0.5), p99_ms: q(0.99), max_ms: s[s.length - 1], mean_ms: s.reduce((x, y) => x + y, 0) / s.length } : { n: 0 }; };
  res.timing = { INSTRUMENT_VERSION, variant, step, ws, loops, warm, fibresDrawn: nDrawn, missing, instrument: timer.mode, stats: timer.stats(),
    wall_frame_incl_wait: stat(wall), main_thread_upload_encode_submit: stat(main), worker_solver_per_frame: stat(solver), worker_rows_per_frame: stat(rows), worker_total_per_frame: stat(workerMs), main_wait_for_worker: stat(waitWorker) };
  for (const n of [...names, "gpu_total"]) res.timing[n] = stat(per[n]);
  res.memory = { fieldBytes: rule.fieldBytes, ruleBuffersBytes: rule.bytes, skinBytes: skin.bytes, restBytes: N * 12, dispBytes: N * 12, rendererTexBytes: R.texBytes, rendererBufBytes: R.bufBytes, stillTexBytes: C.stillBytes, lightBytes: N * 60, lutBytes: C.lut.bytes };
  await ctx.writeJson("timing_raw.json", { per, wall, main, solver, rows });
}
