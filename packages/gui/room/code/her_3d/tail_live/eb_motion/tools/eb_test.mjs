// JOB L3c2, unit EB: the test module for tail_live/gpu2/run.mjs (own code). Inputs: eb_motion/tools/inputs.json.
//   --param mode=check            EB5 (the live solver against motion_tailframe.f32), the live rows against FA's
//                                 rows_cont / lockT_cont at every frame, EB2 (the GPU skin fed the RECORDED rows against
//                                 rest + FA's displacement), the skin at frame 0
//   --param mode=box runs=all|0:1,30:1.5,...   the box of rest + d (unlimited, the skin's output) over every frame of
//                                 each run, and the largest |d|
// This module never reads a file of tail_contact/cb_clip or tail_clip/fb_clip.
import { createSkinGPU, BOX_INIT, okeyToF32 } from "/live/eb_motion/chain/skin_gpu.mjs";
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";
import { runLive, runTiming } from "/live/eb_motion/tools/eb_live.mjs";

import { VF } from "../../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const H3 = VF.h3;
const fstr = (f) => String(f).padStart(4, "0");
export const SWEEP = (() => { const o = []; for (const speed of [1, 1.5]) for (let deg = 0; deg < 360; deg += 30) o.push({ deg, speed }); return o; })();

function guard(p) {
  const s = String(p).replace(/\\/g, "/").toLowerCase();
  if (s.includes("/cb_clip/") || s.includes("/fb_clip/")) throw new Error(`guard: the run may not read ${p}`);
}
export async function readBytes(p) { guard(p); return window.runner.read(p); }
export async function readRange(p, o, n) { guard(p); return window.runner.readRange(p, o, n); }
export const readJson = async (p) => JSON.parse(new TextDecoder().decode(await readBytes(p)));
const asF32 = (u8) => new Float32Array(u8.buffer, u8.byteOffset, u8.byteLength / 4);
const copyAs = (u8, T) => new T(u8.slice().buffer);

export function startWorker(deg, speed) {
  const w = new Worker("/live/eb_motion/chain/sim_worker.mjs", { type: "module" });
  let pending = null;
  w.onmessage = (ev) => { const p = pending; pending = null; if (ev.data.type === "error") p.rej(new Error(ev.data.error)); else p.res(ev.data); };
  w.onerror = (ev) => { if (pending) { const p = pending; pending = null; p.rej(new Error("worker error: " + ev.message)); } };
  const call = (msg) => new Promise((res, rej) => { pending = { res, rej }; w.postMessage(msg); });
  return {
    init: () => call({ cmd: "init", deg, speed }),
    frame: (wantX = false) => call({ cmd: "frame", wantX }),
    stats: () => call({ cmd: "stats" }),
    terminate: () => w.terminate(),
  };
}

export async function loadSkinPrep(ctx) {
  const tauRaw = copyAs(await readBytes(ctx.inputs.skin_pt_tau), Float32Array);
  const tau = new Float32Array(tauRaw.length);
  let neg = 0;
  for (let i = 0; i < tau.length; i++) { const t = tauRaw[i]; if (t >= 0) tau[i] = t; else { tau[i] = -1; neg++; } }   // NaN or < 0 -> -1 (the shader's "t < 0" branch)
  const prest = copyAs(await readBytes(ctx.inputs.skin_pt_rest), Float32Array);
  return {
    nPoints: tau.length, tauNegative: neg,
    prest, ptau: tau, pfib: copyAs(await readBytes(ctx.inputs.skin_pt_fib), Uint32Array),
    fi: copyAs(await readBytes(ctx.inputs.skin_fib_i32), Int32Array), ff: copyAs(await readBytes(ctx.inputs.skin_fib_f32), Float32Array),
  };
}
export async function linFromTailFrame(ctx) {
  const TF = await readJson(ctx.inputs.tail_frame);
  const T = TF.T_new_from_old;
  return [T[0][0], T[0][1], T[0][2], T[1][0], T[1][1], T[1][2], T[2][0], T[2][1], T[2][2]];
}
export function makeReader(device) {
  return async function readBuffer(buf, size, offset = 0) {
    const rb = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(buf, offset, rb, 0, size);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const out = new Uint8Array(rb.getMappedRange()).slice();
    rb.unmap();
    rb.destroy();
    return out;
  };
}
const eqBytes = (a, b) => { if (a.byteLength !== b.byteLength) return false; const A = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), B = new Uint8Array(b.buffer, b.byteOffset, b.byteLength); for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return false; return true; };

export default async function (ctx) {
  const be = ctx.be;
  const device = be.raw.device;
  const prm = ctx.params;
  const mode = prm.mode || "check";
  const res = { mode, params: prm, adapter: be.info, frames: {} };
  const readBuffer = makeReader(device);
  const rest = await ctx.readNpy("rest_pos");
  const N = rest.shape[0];
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const restBuf = device.createBuffer({ size: N * 12, usage: SB, label: "eb-rest" });
  device.queue.writeBuffer(restBuf, 0, rest.data);
  const prep = await loadSkinPrep(ctx);
  if (prep.nPoints !== N) throw new Error("skin prep points " + prep.nPoints + " != " + N);
  const Lin = await linFromTailFrame(ctx);
  const skin = await createSkinGPU(device, { prep, Lin, errors: be.errors });
  res.skin = { bytes: skin.bytes, tauNegative: prep.tauNegative, Lin };
  const boxBuf = device.createBuffer({ size: 32, usage: SB, label: "eb-box" });
  const boxEnc = skin.boxPass(restBuf, skin.B.dU, boxBuf);
  const RS = 800 * 22 * 4, LS = 44 * 22;

  if (mode === "check") {
    // ---- EB5 + the live rows against FA's rows, every frame of the recorded flick
    const W = startWorker(0, 1);
    res.worker = await W.init();
    const eb5 = { frames: [60, 120, 240, 360, 720], per: {} };
    const rowsCheck = { framesRowsDiffer: 0, framesLockTDiffer: 0, firstDiffer: null };
    const tWall = performance.now();
    const t5 = new Set(eb5.frames);
    let frame0Skin = null;
    for (let f = 0; f <= 720; f++) {
      const fr = await W.frame(t5.has(f));
      if (fr.frame !== f) throw new Error(`worker frame ${fr.frame} != ${f}`);
      const rr = asF32(await readRange(ctx.inputs.fa_rows_cont, f * RS * 4, RS * 4));
      const rl = asF32(await readRange(ctx.inputs.fa_lockT_cont, f * LS * 4, LS * 4));
      if (!eqBytes(fr.rows, rr)) { rowsCheck.framesRowsDiffer++; if (rowsCheck.firstDiffer == null) rowsCheck.firstDiffer = f; }
      if (!eqBytes(fr.lockT, rl)) rowsCheck.framesLockTDiffer++;
      if (t5.has(f)) {
        const XS = fr.x.length;
        const ref = asF32(await readRange(ctx.inputs.motion_tailframe, f * XS * 4, XS * 4));
        let mx = 0; for (let i = 0; i < XS; i++) mx = Math.max(mx, Math.abs(fr.x[i] - ref[i]));
        eb5.per[f] = { bitEqual: eqBytes(fr.x, ref), maxAbsDiff_tail: mx, maxAbsDiffMm_room: mx * res.worker.scale * 1000, floats: XS };
        await ctx.writeNpy(`eb5/x_${fstr(f)}.npy`, { dtype: "float32", shape: [XS / 3, 3], data: fr.x });
      }
      if (f === 0) {
        skin.upload(fr.rows, fr.lockT);
        const enc = device.createCommandEncoder(); skin.encode(enc); device.queue.submit([enc.finish()]);
        const dU = new Float32Array((await readBuffer(skin.B.dU, N * 12)).buffer);
        let nz = 0; for (let i = 0; i < dU.length; i++) if (dU[i] !== 0) nz++;
        let rnz = 0; for (let i = 0; i < fr.rows.length; i++) if (fr.rows[i] !== 0) rnz++;
        frame0Skin = { dUNonzeroFloats: nz, rowsNonzeroFloats: rnz, dUSha256: await ctx.sha256(dU) };
      }
    }
    res.eb5 = eb5; res.rowsCheck = rowsCheck; res.frame0Skin = frame0Skin; res.liveLoopMs = performance.now() - tWall;
    res.workerStats = await W.stats();
    W.terminate();
    // ---- EB2: the GPU skin fed the recorded rows, against float32(rest + FA's displacement)
    const fj = await readJson(ctx.inputs.fa_fibres_json);
    const all = Object.values(fj.files).map((v) => v.frame).sort((a, b) => a - b);
    const must = [53, 57, 63, 103, 181, 720];
    const others = all.filter((f) => !must.includes(f) && f !== 0);
    const pick = []; for (let k = 0; k < 20; k++) pick.push(others[Math.round(k * (others.length - 1) / 19)]);
    const frames = [...new Set([...must, ...pick])].sort((a, b) => a - b);
    const eb2 = { frames, per: {}, note: "distance |fround(rest + d_gpu) - fround(rest + d_FA)| in mm over every drawn point" };
    const rd = rest.data;
    for (const f of frames) {
      const rr = asF32(await readRange(ctx.inputs.fa_rows_cont, f * RS * 4, RS * 4));
      const rl = asF32(await readRange(ctx.inputs.fa_lockT_cont, f * LS * 4, LS * 4));
      skin.upload(rr, rl);
      const enc = device.createCommandEncoder(); skin.encode(enc); device.queue.submit([enc.finish()]);
      const dG = new Float32Array((await readBuffer(skin.B.dU, N * 12)).buffer);
      const name = `d_${fstr(f)}.npy`;
      const fa = parseNpy(await readBytes(`${H3}/tail_clip/fa_fibres/disp/${name}`));
      const dF = fa.data;
      const dist = new Float32Array(N);
      let bitEq = 0, dBitEq = 0;
      const a = new Float32Array(3), b = new Float32Array(3);
      for (let i = 0; i < N; i++) {
        let s = 0, same = true;
        for (let c = 0; c < 3; c++) { a[c] = rd[3 * i + c] + dG[3 * i + c]; b[c] = rd[3 * i + c] + dF[3 * i + c]; const e = a[c] - b[c]; s += e * e; if (a[c] !== b[c]) same = false; }
        if (same) bitEq++;
        if (dG[3 * i] === dF[3 * i] && dG[3 * i + 1] === dF[3 * i + 1] && dG[3 * i + 2] === dF[3 * i + 2]) dBitEq++;
        dist[i] = Math.sqrt(s) * 1000;
      }
      dist.sort();
      eb2.per[f] = { p999Mm: dist[Math.floor(0.999 * (N - 1))], maxMm: dist[N - 1], positionsBitEqual: bitEq, dispBitEqual: dBitEq, points: N, faSha256: await ctx.sha256(fa.data), faFile: name, sha256InFibresJson: fj.files[name] ? fj.files[name].sha256 : null };
    }
    eb2.p999MaxMm = Math.max(...Object.values(eb2.per).map((r) => r.p999Mm));
    eb2.maxMm = Math.max(...Object.values(eb2.per).map((r) => r.maxMm));
    eb2.pass = eb2.p999MaxMm <= 0.01 && eb2.maxMm <= 0.1;
    res.eb2 = eb2;
  } else if (mode === "live") {
    await runLive(ctx, { device, be, res, readBuffer, rest, N, restBuf, skin, prm });
  } else if (mode === "timing") {
    await runTiming(ctx, { device, be, res, readBuffer, rest, N, restBuf, skin, prm });
  } else if (mode === "box") {
    const runs = prm.runs === "all" || !prm.runs ? SWEEP : prm.runs.split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
    res.runs = [];
    for (const r of runs) {
      const W = startWorker(r.deg, r.speed);
      await W.init();
      device.queue.writeBuffer(boxBuf, 0, BOX_INIT);
      const t0 = performance.now();
      let next = W.frame();
      for (let f = 0; f <= 720; f++) {
        const fr = await next;
        if (f < 720) next = W.frame();
        skin.upload(fr.rows, fr.lockT);
        const enc = device.createCommandEncoder(); skin.encode(enc); boxEnc(enc); device.queue.submit([enc.finish()]);
        if (f % 60 === 0) await device.queue.onSubmittedWorkDone();
      }
      const bx = new Uint32Array((await readBuffer(boxBuf, 32)).buffer);
      const v = [...bx].map(okeyToF32);
      const st = await W.stats();
      W.terminate();
      res.runs.push({ ...r, boxLo: v.slice(0, 3), boxHi: v.slice(3, 6), maxDispM: v[6], ms: performance.now() - t0, solver: { asleep: st.stats.asleep, nanResets: st.stats.nanResets }, timing: st.timing });
      ctx.log(`box run ${r.deg}:${r.speed} ${JSON.stringify(res.runs[res.runs.length - 1].boxLo)} ${JSON.stringify(res.runs[res.runs.length - 1].boxHi)}`);
    }
  }
  res.errors = be.errors.slice();
  return res;
}
