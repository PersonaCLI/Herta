// RE COPY of rd_cloth/tools/rd_modes.mjs (re_cloth/copies.json): re_cloth paths; RE changes marked RE.
// JOB L3f, unit RD: the modes of rd_test.mjs that are RD's own (own code). The page's chain (the page's Worker, the skin and the
// hold pass, TB's rule) is run as rd_test.mjs builds it; RA's cloth (rd_cloth/cloth_gpu.mjs, its DEFAULTS) reads the drawn fibres
// after the rule in the same frame; nothing of the cloth or of these measures is written into a buffer of the chain.
//   mode=crest                     RD1 / RD2: asleep (the flag): every soft vertex of the cloth against x_rest and every vertex of the
//                                  tie (tpos) against co32, bit for bit; forced awake with no input, 600 frames at 60 Hz and 300 at
//                                  30 Hz: the largest move of a soft vertex and of a tie vertex, the floats differing, the nodes
//   mode=csweep runs=all|d:s,... hz=60|30 [last=720] [tag=] [cpu=1] [spos=touch] [positions=list] [softsave=list]
//                                  per frame: the chain, the cloth (asleep until the hair first moves), then: TB's count of the
//                                  drawn segments through T and through the soft parts at rest (tb_part.mjs cs_xcount: C_T, C still),
//                                  RD's own count on the same still triangles and on the cloth (rd_part.mjs), the place on the
//                                  ribbon, the hair's speed near the soft vertices, buried vertices (RA's), the solids' field
//                                  (RA's cs_sel), the frozen and stiff checks, T's counters (tctl: ruling 7), the nodes;
//                                  cpu=1: the dumps for the CPU at plan/cpu_frames.json's frames; spos=touch: the soft vertices'
//                                  room positions at frames 30..120 of the touching flicks and every 30th of every flick (the
//                                  ribbons against the bow and each other, exact, on the CPU)
//   mode=cgeo runs=d:s,... frames=list|all [src=cloth|still|both] [inview=list] [tag=]   the geometry view's frames
import { createMeasureT } from "/live/tb_tie/tools/tb_part.mjs";
import { countRow, NBIN, NHB } from "/live/re_cloth/tools/re_part.mjs";
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";
import { SWEEP } from "/live/eb_motion/tools/eb_test.mjs";

import { VF } from "../../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const H3 = VF.h3;
const RDD = H3 + "/tail_live/re_cloth";
const fstr = (f) => String(f).padStart(4, "0");
const okeyF = (u) => { const v = (u & 0x80000000) ? (u & 0x7fffffff) : ~u; return new Float32Array(new Uint32Array([v >>> 0]).buffer)[0]; };
const parseRuns = (s) => (!s || s === "all" || s === "sweep" ? SWEEP : s.split(",").map((x) => { const [d, v] = x.split(":").map(Number); return { deg: d, speed: v }; }));
const TOUCHING = ["270:1.5", "270:1", "330:1.5", "300:1.5", "330:1", "300:1", "0:1.5"];

// the cloth from rest: the hair grid of the rest frame (dispBuf = 0), then x = rest, v = 0, the levels; asleep
export async function clothFromRest(device, cloth, rdm, dispBuf) {
  const enc = device.createCommandEncoder();
  enc.clearBuffer(dispBuf); enc.clearBuffer(cloth.B.dprev); cloth.encodeSplat(enc); cloth.encodeInit(enc); rdm.resetLast(enc);
  device.queue.submit([enc.finish()]);
  cloth.set({ awake: 0 });
  await device.queue.onSubmittedWorkDone();
}
// one frame of the cloth after the chain (the same frame's drawn fibres), and the tie in room coordinates
export function clothFrame(enc, cloth, rdm, awake) {
  cloth.encodeSplat(enc); if (awake) cloth.encodeStep(enc); cloth.encodeBind(enc); rdm.encodeTie(enc);
}

function cmpBits(a, b, stride, n) {
  let differ = 0, maxd = 0;
  for (let i = 0; i < n; i++) {
    let d2 = 0;
    for (let c = 0; c < 3; c++) { const x = a[stride * i + c], y = b[stride * i + c]; if (!Object.is(x, y)) differ++; const d = x - y; d2 += d * d; }
    if (d2 > maxd) maxd = d2;
  }
  return { floatsDiffer: differ, maxMoveMm: Math.sqrt(maxd) * 1e3 };
}

export async function runCRest(ctx, { device, res, cloth, rdm, readBuffer, prm, dispBuf }) {
  const nS = cloth.meta.nSoft, NN = cloth.meta.NN, nTie = rdm.nTie;
  const xRest = new Float32Array(nS * 4); for (let i = 0; i < nS; i++) for (let c = 0; c < 3; c++) xRest[4 * i + c] = cloth.T.bind[16 * i + 8 + c];
  const co32 = new Float32Array((await readBuffer(rdm.B.co32, nTie * 16)).buffer);
  const submit = (fn) => { const enc = device.createCommandEncoder(); fn(enc); device.queue.submit([enc.finish()]); };
  const mst = async () => new Uint32Array((await readBuffer(rdm.B.mst, 256)).buffer);
  await clothFromRest(device, cloth, rdm, dispBuf);
  submit((enc) => { cloth.encodeBind(enc); rdm.encodeTie(enc); });
  const sx0 = new Float32Array((await readBuffer(cloth.B.sx, nS * 16)).buffer), tp0 = new Float32Array((await readBuffer(rdm.B.tpos, nTie * 16)).buffer);
  const m0 = await mst();
  res.asleep = { soft: cmpBits(sx0, xRest, 4, nS), tie: cmpBits(tp0, co32, 4, nTie), frozenMoved: m0[30], stiffMoved: m0[31],
    softSha256: await ctx.sha256(sx0), tieSha256: await ctx.sha256(tp0) };
  ctx.log(`crest asleep ${JSON.stringify(res.asleep)}`);
  res.awake = [];
  const nrest = new Float32Array((await readBuffer(cloth.B.nrest, NN * 16)).buffer);
  for (const [hz, nsub, frames] of [[60, 2, 600], [30, 4, 300]]) {
    await clothFromRest(device, cloth, rdm, dispBuf);
    cloth.set({ awake: 1, nsub, frameDt: 1 / hz });
    let worstSoft = { floatsDiffer: 0, maxMoveMm: 0 }, worstTie = { floatsDiffer: 0, maxMoveMm: 0 }, framesDiffer = 0, nodesDiffer = 0, frozen = 0, stiff = 0;
    for (let f = 1; f <= frames; f++) {
      submit((enc) => clothFrame(enc, cloth, rdm, true));
      const s = cmpBits(new Float32Array((await readBuffer(cloth.B.sx, nS * 16)).buffer), xRest, 4, nS);
      const t = cmpBits(new Float32Array((await readBuffer(rdm.B.tpos, nTie * 16)).buffer), co32, 4, nTie);
      if (s.floatsDiffer || t.floatsDiffer) framesDiffer++;
      if (s.maxMoveMm > worstSoft.maxMoveMm || s.floatsDiffer > worstSoft.floatsDiffer) worstSoft = { ...s, f };
      if (t.maxMoveMm > worstTie.maxMoveMm || t.floatsDiffer > worstTie.floatsDiffer) worstTie = { ...t, f };
      const nx = new Float32Array((await readBuffer(cloth.B.nx, NN * 16)).buffer);
      for (let i = 0; i < NN * 4; i++) if (i % 4 !== 3 && !Object.is(nx[i], nrest[i])) { nodesDiffer++; break; }
      const m = await mst(); frozen += m[30]; stiff += m[31];
    }
    res.awake.push({ hz, nsub, frames, framesWithAnyFloatDiffering: framesDiffer, framesWithNodesDiffering: nodesDiffer, worstSoft, worstTie, frozenMovedSum: frozen, stiffMovedSum: stiff });
    ctx.log(`crest ${hz} Hz: ${JSON.stringify(res.awake[res.awake.length - 1])}`);
  }
  cloth.set({ awake: 0, nsub: 2, frameDt: 1 / 60 });
}

// one frame's record: rd counters (mst 64 + hist 64) for the still count and the cloth count, TB's xst (32), buried rest / cloth
// (8 + 8), the cloth's sel (8) and step (16) counters, T's tctl (16), the speed histogram (NHB), the nodes
const RB = { still: 0, cloth: 512, tb: 1024, bR: 1152, bC: 1184, sst: 1216, st: 1248, tctl: 1312, shist: 1408 };
RB.nx = RB.shist + NHB * 4;

export async function runCSweep(ctx, a) {
  const { device, res, cloth, rdm, rule, skin, readBuffer, prm, startWorker, tdata, N, restBuf, dispBuf, errors, rest } = a;
  const nS = cloth.meta.nSoft, NN = cloth.meta.NN;
  const arcD = parseNpy(await window.runner.read(H3 + "/tail_live/fb_hold/set/arc_mm.npy")).data;
  const arcBuf = device.createBuffer({ size: arcD.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(arcBuf, 0, arcD);
  const meas = await createMeasureT(device, { tdata, restBuf, dispBuf, restLenBuf: rule.F.restLen, dUBuf: skin.B.dU, lamPreBuf: null, lamBuf: rule.F.lam, nPoints: N, errors, arcBuf });
  const runs = parseRuns(prm.runs);
  const hz = Number(prm.hz || 60), per = hz === 30 ? 2 : 1, nsub = 2 * per;
  const lastF = Math.round(Number(prm.last || 720) / per);
  const tag = prm.tag || `h${hz}`;
  const cpuFrames = prm.cpu === "1" ? JSON.parse(new TextDecoder().decode(await window.runner.read(RDD + "/plan/cpu_frames.json"))).frames60 : {};
  const parseL = (s) => new Set(s ? s.split(",").map(Number) : []);
  const positions = parseL(prm.positions), softsave = parseL(prm.softsave);
  const recBuf = device.createBuffer({ size: RB.nx + NN * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const isTA = !!rule.F.tctl;
  res.csweep = { tag, hz, per, runs: [] };
  for (const run of runs) {
    const key = `${run.deg}:${run.speed}`;
    const name = `${tag}_d${run.deg}_s${run.speed}`;
    await clothFromRest(device, cloth, rdm, dispBuf);
    cloth.set({ awake: 0, nsub, frameDt: 1 / hz });
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    const rows = [], nodesAll = new Float32Array((lastF + 1) * NN * 4);
    const cpuSet = new Set(cpuFrames[key] || []);
    // cpux=300:1.5@46,64,72,84;0:1@53,...: more dumps (the frames of tb_tie/pos, where the CPU checks the dump is complete)
    for (const part of (prm.cpux || "").split(";").filter(Boolean)) { const [k, fl] = part.split("@"); if (k === key) fl.split(",").map(Number).forEach((x) => cpuSet.add(x)); }
    const touching = TOUCHING.includes(key);
    let awake = false, wokeAt = null;
    const t0 = performance.now();
    for (let f = 0; f <= lastF; f++) {
      let fr = null, moved = false;
      for (let q = 0; q < per; q++) { if (f === 0 && q > 0) break; fr = await Wk.frame(); if (fr.maxMove > 0) moved = true; }
      if (!awake && moved) { awake = true; wokeAt = f; cloth.set({ awake: 1 }); }
      skin.upload(fr.rows, fr.lockT);
      const F60 = f * per;
      const dumpIt = cpuSet.has(F60);
      rdm.set({ dump: 0, hitDump: 0 });
      let enc = device.createCommandEncoder({ label: "rd-frame-a" });
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
      clothFrame(enc, cloth, rdm, awake);
      cloth.encodeSel(enc);
      rdm.encodeSpeed(enc);
      meas.encode(enc, { count: true });
      enc.copyBufferToBuffer(meas.B.xst, 0, recBuf, RB.tb, 128);
      if (isTA) enc.copyBufferToBuffer(rule.F.tctl, 0, recBuf, RB.tctl, 64);
      rdm.encodeCount(enc, "still");
      enc.copyBufferToBuffer(rdm.B.mst, 0, recBuf, RB.still, 256); enc.copyBufferToBuffer(rdm.B.hist, 0, recBuf, RB.still + 256, 256);
      cloth.encodePointLists(enc);
      cloth.encodeBuried(enc, "rest"); enc.copyBufferToBuffer(cloth.B.bst, 0, recBuf, RB.bR, 32);
      cloth.encodeBuried(enc, "main"); enc.copyBufferToBuffer(cloth.B.bst, 0, recBuf, RB.bC, 32);
      enc.copyBufferToBuffer(cloth.B.sst, 0, recBuf, RB.sst, 32);
      enc.copyBufferToBuffer(cloth.B.st, 0, recBuf, RB.st, 64);
      enc.copyBufferToBuffer(rdm.B.shist, 0, recBuf, RB.shist, NHB * 4);
      enc.copyBufferToBuffer(cloth.B.nx, 0, recBuf, RB.nx, NN * 16);
      device.queue.submit([enc.finish()]);
      rdm.set({ dump: dumpIt ? 1 : 0, hitDump: 0 });
      enc = device.createCommandEncoder({ label: "rd-frame-b" });
      rdm.encodeCount(enc, "cloth");
      enc.copyBufferToBuffer(rdm.B.mst, 0, recBuf, RB.cloth, 256); enc.copyBufferToBuffer(rdm.B.hist, 0, recBuf, RB.cloth + 256, 256);
      device.queue.submit([enc.finish()]);
      const r = await readBuffer(recBuf, RB.nx + NN * 16);
      const u = new Uint32Array(r.buffer), fl = new Float32Array(r.buffer);
      const w = (o) => o / 4;
      const cS = countRow(u.subarray(w(RB.still), w(RB.still) + 64), u.subarray(w(RB.still) + 64, w(RB.still) + 128));
      const cC = countRow(u.subarray(w(RB.cloth), w(RB.cloth) + 64), u.subarray(w(RB.cloth) + 64, w(RB.cloth) + 128));
      const x = u.subarray(w(RB.tb), w(RB.tb) + 32);
      const sh = u.subarray(w(RB.shist), w(RB.shist) + NHB);
      const mC = u.subarray(w(RB.cloth), w(RB.cloth) + 64);
      let nNear = 0; for (let i = 0; i < NHB; i++) nNear += sh[i];
      let p99 = 0; if (nNear) { let acc = 0; const lim = 0.99 * nNear; for (let i = 0; i < NHB; i++) { acc += sh[i]; if (acc >= lim) { p99 = (i + 1) * 0.01; break; } } }
      const nz = (b) => b.map((v, i) => [i, v]).filter((p) => p[1]);
      const row = { f, F60, awake, hairMaxMoveMm: fr.maxMove * 1e3,
        tb: { CT: [x[0], x[2]], C: [x[1], x[3]], walkCap: x[4] },
        still: { pairs: cS.pairs, segs: cS.segs, pairsSide: cS.pairsSide, outside: cS.outside, listOver: cS.listOver, walkCap: cS.walkCap },
        cloth: { pairs: cC.pairs, segs: cC.segs, pairsSide: cC.pairsSide, segsSide: cC.segsSide, bins: [nz(cC.bins[0]), nz(cC.bins[1])], outside: cC.outside, listOver: cC.listOver, walkCap: cC.walkCap, walked: cC.walked, dyn: cC.dyn },
        frozenMoved: mC[30], stiffMoved: mC[31],
        speed: { near: mC[33], maxMm: mC[33] ? new Float32Array(new Uint32Array([mC[34]]).buffer)[0] * 1e3 : 0, p99Mm: p99, nearCheck: nNear, sOutside: mC[32], sListOver: mC[35] },
        clothMaxNodeMoveMm: fl[w(RB.st)] * 1e3, drag: u[w(RB.st) + 2], push: u[w(RB.st) + 3], solid: u[w(RB.st) + 4], charm: u[w(RB.st) + 5], charmHair: u[w(RB.st) + 6],
        sub: { moveMm: fl[w(RB.st) + 9] * 1e3, vPred: fl[w(RB.st) + 10], pushMm: fl[w(RB.st) + 11] * 1e3, carryDv: fl[w(RB.st) + 12], vCapped: u[w(RB.st) + 13], pushCapped: u[w(RB.st) + 14] },   // RE repair: per frame, the largest substep move of a node, predicted speed (m/s), end row's summed charm push in a substep, RE-2's velocity change (m/s); RE-4's counts
        BR: [u[w(RB.bR)], u[w(RB.bR) + 1]], BC: [u[w(RB.bC)], u[w(RB.bC) + 1]],
        fieldMarginMm: [0, 1, 2].map((k) => okeyF(u[w(RB.sst) + k]) * 1e3), nSel: u[w(RB.sst) + 4], fieldChairMm: okeyF(u[w(RB.sst) + 5]) * 1e3, fieldBMm: okeyF(u[w(RB.sst) + 6]) * 1e3,
        T: isTA ? { listed: u[w(RB.tctl)], flagged: u[w(RB.tctl) + 1], fails: u[w(RB.tctl) + 3] } : null };
      nodesAll.set(fl.subarray(w(RB.nx), w(RB.nx) + NN * 4), f * NN * 4);
      if (dumpIt) {
        const n = cC.dumped;
        if (n > 1 << 21) throw new Error(`dump overflow ${n}`);
        const d = new Uint32Array((await readBuffer(rdm.B.dump, Math.max(28, n * 28))).buffer).subarray(0, n * 7);
        row.dump = { n, sha256: (await ctx.writeNpy(`cpu/dump_${name}_${fstr(F60)}.npy`, { dtype: "uint32", shape: [n, 7], data: d })).sha256 };
        const tv = new Float32Array((await readBuffer(rdm.B.trvC, rdm.nTri * 36)).buffer);
        row.tri = (await ctx.writeNpy(`cpu/tri_${name}_${fstr(F60)}.npy`, { dtype: "float32", shape: [rdm.nTri, 9], data: tv })).sha256;
      }
      if (prm.spos === "touch" && ((touching && F60 >= 30 && F60 <= 120) || F60 % 30 === 0)) {
        const sp = new Float32Array((await readBuffer(rdm.B.spos, nS * 16)).buffer);
        row.spos = (await ctx.writeNpy(`spos/${name}_${fstr(F60)}.npy`, { dtype: "float32", shape: [nS, 4], data: sp })).sha256;
      }
      if (softsave.has(F60)) {
        const sx = new Float32Array((await readBuffer(cloth.B.sx, nS * 16)).buffer);
        row.soft = (await ctx.writeNpy(`soft/${name}_${fstr(F60)}.npy`, { dtype: "float32", shape: [nS, 4], data: sx })).sha256;
      }
      if (positions.has(F60)) {
        const d = new Float32Array((await readBuffer(dispBuf, N * 12)).buffer);
        const p = new Float32Array(N * 3); for (let i = 0; i < N * 3; i++) p[i] = Math.fround(rest.data[i] + d[i]);
        const ref = run.deg === 0 && run.speed === 1 && [0, 53, 57, 63, 103, 181].includes(F60) ? `${H3}/tail_live/tb_tie/pos/rec_f_${fstr(F60)}.npy` : run.deg === 300 && run.speed === 1.5 && [46, 64, 72, 84].includes(F60) ? `${H3}/tail_live/tb_tie/pos/b_f_${fstr(F60)}.npy` : null;
        row.posSha256 = await ctx.sha256(p);
        if (ref) { const R = parseNpy(await window.runner.read(ref)).data; let differ = 0; for (let i = 0; i < p.length; i++) if (!Object.is(p[i], R[i])) differ++; row.rd3 = { ref, floatsDiffer: differ, n: p.length }; }
      }
      rows.push(row);
      if (f % 120 === 0) ctx.log(`${name} f ${f} ${((performance.now() - t0) / 1000).toFixed(1)} s tb ${row.tb.C} still ${row.still.pairs} cloth ${row.cloth.pairs} speed ${row.speed.maxMm.toFixed(2)}`);
    }
    Wk.terminate();
    const nodesFile = await ctx.writeNpy(`nodes/${name}.npy`, { dtype: "float32", shape: [lastF + 1, NN, 4], data: nodesAll });
    await ctx.writeJson(`rows/${name}.json`, rows);
    const A = Math.round(30 / per), Bm = Math.round(360 / per);
    const mov = rows.filter((x) => x.f >= A && x.f <= Bm);
    const sum = (sel, rr = rows) => rr.reduce((s, x) => s + sel(x), 0);
    const mx = (sel) => rows.reduce((m, x) => (sel(x) > m.v ? { v: sel(x), f: x.F60 } : m), { v: -1, f: -1 });
    const summ = { ...run, name, hz, wokeAt, frames: rows.length, ms: performance.now() - t0, nodesSha256: nodesFile.sha256,
      tbStillPairs: sum((x) => x.tb.C[0]), tbStillPairsMoving: sum((x) => x.tb.C[0], mov), tbCT: sum((x) => x.tb.CT[0]), tbWalkCapMax: Math.max(...rows.map((x) => x.tb.walkCap)),
      rdStillPairs: sum((x) => x.still.pairs), rdStillEqualsTbEveryFrame: rows.every((x) => x.still.pairs === x.tb.C[0] && x.still.segs === x.tb.C[1]),
      clothPairs: sum((x) => x.cloth.pairs), clothPairsMoving: sum((x) => x.cloth.pairs, mov), clothPairsSide: [sum((x) => x.cloth.pairsSide[0]), sum((x) => x.cloth.pairsSide[1])],
      clothWorst: mx((x) => x.cloth.pairs), clothLastFrameWithC: rows.reduce((m, x) => (x.cloth.pairs > 0 ? x.F60 : m), -1), C_f0: [rows[0].tb.C[0], rows[0].still.pairs, rows[0].cloth.pairs],
      overflow: { outside: Math.max(...rows.map((x) => Math.max(x.cloth.outside, x.still.outside))), listOver: Math.max(...rows.map((x) => Math.max(x.cloth.listOver, x.still.listOver))), walkCap: Math.max(...rows.map((x) => Math.max(x.cloth.walkCap, x.still.walkCap))) },
      frozenMovedSum: sum((x) => x.frozenMoved), stiffMovedSum: sum((x) => x.stiffMoved), TflaggedSum: isTA ? sum((x) => x.T.flagged) : null,
      buriedStill: sum((x) => x.BR[0] + x.BR[1], mov), buriedCloth: sum((x) => x.BC[0] + x.BC[1], mov),
      speed: { hairNearMaxMm: Math.max(...rows.map((x) => x.speed.maxMm)), hairNearP99MaxMm: Math.max(...rows.map((x) => x.speed.p99Mm)), clothNodeMaxMm: Math.max(...rows.map((x) => x.clothMaxNodeMoveMm)), sOutside: Math.max(...rows.map((x) => x.speed.sOutside)), sListOver: Math.max(...rows.map((x) => x.speed.sListOver)) },
      field: { minMarginMm: [0, 1, 2].map((k) => Math.min(...rows.map((x) => x.fieldMarginMm[k]))), nSelSum: sum((x) => x.nSel), minChairMm: Math.min(...rows.map((x) => x.fieldChairMm)), minBMm: Math.min(...rows.map((x) => x.fieldBMm)) } };
    res.csweep.runs.push(summ);
    ctx.log(`run ${name} ${JSON.stringify(summ).slice(0, 700)}`);
  }
}

// the geometry view: listed frames drawn (cloth and/or still), and at the inview frames the crossing points with the cloth and how
// many lie not behind nearer hair or her by more than 2 mm in camera A1's depth (the geometry view's own depth, 1:1 frame pixels)
export async function runCGeo(ctx, a) {
  const { device, res, cloth, rdm, rule, skin, readBuffer, prm, startWorker, N, restBuf, dispBuf, off32 } = a;
  const { createGeoView } = await import("/live/re_cloth/geo_view.mjs");
  const camA1 = JSON.parse(new TextDecoder().decode(await window.runner.read(H3 + "/CAMERA_A1.json")));
  const sv = prm.side ? prm.side.split(",").map(Number) : null;   // side=ex,ey,ez,tx,ty,tz,fw,fc (relative to the rig origin)
  const G = await createGeoView(device, { cloth, restBuf, dispBuf, off32, nPoints: N, camA1, H3, side: sv ? { eye: sv.slice(0, 3), target: sv.slice(3, 6), fw: sv[6], fc: sv[7] } : null, close: prm.closeh ? { hc: Number(prm.closeh), cy: prm.closecy ? Number(prm.closecy) : undefined } : null });
  res.geoSide = G.cfg.side;
  const runs = parseRuns(prm.runs);
  const want = (s, f) => { if (!s) return false; if (s === "all") return true; return s.split(",").some((part) => { if (part.includes("-")) { const [x, y] = part.split("-").map(Number); return f >= x && f <= y; } return Number(part) === f; }); };
  const lastF = Number(prm.last || 720);
  const tag = prm.tag || "geo";
  const srcs = prm.src === "both" ? ["cloth", "still"] : [prm.src || "cloth"];
  const fmt = prm.fmt || "jpg";
  res.cgeo = { tag, srcs, runs: [] };
  for (const run of runs) {
    const name = `d${run.deg}_s${run.speed}`;
    await clothFromRest(device, cloth, rdm, dispBuf);
    cloth.set({ awake: 0, nsub: 2, frameDt: 1 / 60 });
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    let awake = false, n = 0, marks = null;
    const iv = [];
    for (let f = 0; f <= lastF; f++) {
      const fr = await Wk.frame();
      if (!awake && fr.maxMove > 0) { awake = true; cloth.set({ awake: 1 }); }
      skin.upload(fr.rows, fr.lockT);
      const draw = want(prm.frames, f), inview = want(prm.inview, f);
      const enc = device.createCommandEncoder();
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
      clothFrame(enc, cloth, rdm, awake);
      device.queue.submit([enc.finish()]);
      if (inview) {
        rdm.set({ dump: 0, hitDump: 1 });
        const e2 = device.createCommandEncoder(); rdm.encodeCount(e2, "cloth"); G.encodeZ(e2); device.queue.submit([e2.finish()]);
        rdm.set({ hitDump: 0 });
        const m = new Uint32Array((await readBuffer(rdm.B.mst, 256)).buffer);
        const nh = Math.min(m[27], 1 << 18);
        const hb = new Float32Array((await readBuffer(rdm.B.hitb, Math.max(24, nh * 24))).buffer);
        const Z = await G.readZ();
        let inV = 0, offCrop = 0; const perSide = [[0, 0], [0, 0]];
        const tb = rdm.tbin;
        const O = [5.7392578125, 2.8984375, 1.0380859375];
        for (let i = 0; i < nh; i++) {
          const t = new Uint32Array(hb.buffer, (6 * i + 1) * 4, 1)[0];
          const side = Math.floor(rdm.tbinHost[t] / 32);
          const p = [O[0] + hb[6 * i + 2], O[1] + hb[6 * i + 3], O[2] + hb[6 * i + 4]];
          const q = G.projA1(p);
          const x = Math.floor(q.px) - Z.x0, y = Math.floor(q.py) - Z.y0;
          let vis;
          if (x < 0 || y < 0 || x >= Z.w || y >= Z.h) { offCrop++; vis = true; }
          else vis = q.z <= Z.z[y * Z.w + x] + 0.002;
          perSide[side][0]++; if (vis) { perSide[side][1]++; inV++; }
        }
        iv.push({ f, hits: m[27], pairs: m[4], read: nh, inView: inV, offCrop, perSide });
        marks = []; for (let i = 0; i < nh; i++) marks.push([O[0] + hb[6 * i + 2], O[1] + hb[6 * i + 3], O[2] + hb[6 * i + 4]]);
        if (prm.savehits === "1") iv[iv.length - 1].hitsFile = (await ctx.writeNpy(`hits/${name}_${fstr(f)}.npy`, { dtype: "float32", shape: [nh, 6], data: hb.subarray(0, nh * 6) })).sha256;
        ctx.log(`inview ${name} f ${f}: ${JSON.stringify(iv[iv.length - 1])}`);
      }
      if (draw) {
        for (const src of srcs) {
          const e3 = device.createCommandEncoder(); G.encode(e3, src); device.queue.submit([e3.finish()]);
          const img = await G.read();
          if (src === "cloth" && marks && inview && prm.mark !== "0") {   // RD: the crossing points, magenta rings on the close panels
            for (const p of marks) for (const v of [1, 3]) {
              const [cx, cy] = G.panelXY(p, v);
              for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
                const rr = dx * dx + dy * dy; if (rr < 12 || rr > 25) continue;
                const x = Math.round(cx) + dx, y = Math.round(cy) + dy;
                if (x < (v % 2) * 640 || x >= (v % 2 + 1) * 640 || y < Math.floor(v / 2) * 540 || y >= (Math.floor(v / 2) + 1) * 540) continue;
                const q = 4 * (y * G.W + x); img[q] = 255; img[q + 1] = 0; img[q + 2] = 255;
              }
            }
          }
          await window.runner.write(`geo/${tag}/${name}/${src}_${fstr(f)}.${fmt}`, fmt === "png" ? await G.png(img) : await G.jpeg(img));
        }
        n++;
      } else if (f % 30 === 0) await device.queue.onSubmittedWorkDone();
    }
    Wk.terminate();
    res.cgeo.runs.push({ ...run, name, frames: n, inview: iv });
    ctx.log(`cgeo ${name} ${n} frames`);
  }
}
