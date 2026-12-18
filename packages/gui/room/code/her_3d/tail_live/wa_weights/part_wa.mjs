// JOB L4a, unit WA: A COPY of qb_levels/part_qb.mjs (wa_weights/copies.json). Changed, marked "WA": ribmod lb imports wa_weights/rib_wa.mjs (the colour per group). Nothing else changed.
// JOB L3o, unit QB: A COPY of lb_ribbon/tools/lb_part.mjs (qb_levels/copies.json). Changed, marked "QB": ribmod lb imports qb_levels/rib_qb.mjs.
// JOB L3k, unit LB: A CHANGED COPY of rc_draw/tools/rc_part.mjs (sha256 in lb_ribbon/copies.json). Changed, marked LB:
//   makeRib   ribmod=lb (default): lb_ribbon/rib_lb.mjs with RC's tables and prep; --param fac=<file relative to tail_live> (e.g.
//             rc_draw/prep/fac.npy or lb_ribbon/prep/fac.npy; recorded as given); the metal table lb_ribbon/prep/metal.npy unless
//             metal=0; rate=<fade rate per frame> (default 1/6; 1 = RC's weight), blurr=<px>, depthcov=<threshold>. ribmod=rc / rb:
//             RC's / RB's module (baselines).
//   applyShade --param shade=<JSON relative to tail_live> {k: [5], o: [[dx, dy] x 5], blurR}: R.setShade (before prepare()).
//   runFit    also the still layer per group (strands debug 3) beside RB's ribA and lin: fit/still_<g>.npy.
//   runGivenPoses the weight state is set to the pose's target (one step at rate 1) before each pose is drawn.
// JOB L3h, unit RC: A CHANGED COPY of rb_draw/tools/rb_part.mjs (sha256 in rc_draw/copies.json), used by rc_draw/tools/rc_test.mjs.
// Changed, marked RC:
//   makeRib   --param ribmod=rc (default): rc_draw/rib_rc.mjs with RB's tables (rb_draw/prep/rib), RC's (rc_draw/prep: vnorm, sidx,
//             t_idx, static_depth, reach.json), the cloth's node buffers (read only) and the factors (--param fac=<file under rc_draw>,
//             [nV, 5, 4] float32; absent: 1). --param ribmod=rb: RB's rb_draw/rib_gpu.mjs exactly as RB's page made it (baselines).
//   recHooks  (RB's nodes, g2, dep, ribsave, rcov unchanged) plus: lay=list (RC: the still layer before the ribbons (strands debug 3),
//             the hair's accA, the live normals, the tie's live positions), live=list (the LIVE-ONLY drawing's 8-bit frame,
//             strands liveonly flag, img_live/), nfin=list (count of non-finite floats in the page's linear output over the region,
//             no file), tie=list (the tie's live positions [nTie, 3] float32, scene order, tie/), travall=1 (the largest vertex
//             travel of every frame, res.travMax); at the end the ribbons' counters (RC: vertices cut off by the fine box, vertices
//             not finite).
//   runFit    RB's, unchanged.
//   runGivenPoses (RC, step 7) mode gpose: the tie's positions read from a file (rc_draw/poses/test/<name>.npy) into the tie buffer and
//             the cloth's nodes from <name>_nodes.npy (the nodes turned with the ribbon), the cloth not run, the hair at rest; per pose
//             the 8-bit frame, the ribbons' layer (ribA), the hair's coverage with and without the ribbons' depth, the live normals.
import { GROUPS } from "/live/gpu/frame_pass.mjs";

import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const RBD = VF.live + "/rb_draw";
const RCD = VF.live + "/rc_draw";
const TLD = VF.live;   // LB
const LBD = `${TLD}/lb_ribbon`;   // LB
const fstr = (f) => String(f).padStart(4, "0");
// LB: the shade from a JSON file (relative to tail_live), before prepare()
export async function applyShade(ctx, { R, readJson, readNpyP, prm, res }) {   // LB REPAIR: readNpyP
  if (!R.setShade) return;
  if (!prm.shade) { res.shade = "off"; return; }
  const s = await readJson(`${TLD}/${prm.shade}`);
  if (s.blurR !== undefined && R.rib && R.rib.setLb) R.rib.setLb({ blurR: s.blurR });
  R.setShade({ k: s.k, o: s.o, kh: s.kh || 0, oh: s.oh || [0, 0], kr: s.kr || 0 });
  res.shade = { file: prm.shade, k: s.k, o: s.o, kh: s.kh || 0, oh: s.oh || [0, 0], kr: s.kr || 0, blurR: R.rib ? R.rib.lb.blurR : null };
  if (s.prox && R.rib && R.rib.setProx) {   // LB REPAIR LB-e: the contact shade's static map (relative to tail_live)
    const pn = await readNpyP(ctx, `${TLD}/${s.prox}`);
    R.rib.setProx(pn.data instanceof Float32Array ? pn.data : Float32Array.from(pn.data));
    res.shade.prox = { file: s.prox, shape: pn.shape, lam_m: s.lam_m ?? null };
  }
}
// IEEE half -> number
function h2f(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

export async function makeRib(ctx, { device, readNpyP, readJson, rdm, cloth, LM, meta, fp, still, CROP, camU, cam, W, H, errors, res, prm, be }) {
  if (!rdm) throw new Error("rib=1 needs the cloth (the ribbons read its tie positions)");
  const ribmod = prm.ribmod || "lb";   // LB
  const rn = async (n) => (await readNpyP(ctx, `${RBD}/prep/rib/${n}.npy`)).data;
  const tables = { vset: await rn("vset"), corners: await rn("corners"), tieTri: await rn("tie_tri"), inc: await rn("inc"), pix: await rn("pix"), own: await rn("own"), adj: await rn("adj") };
  const alb = await readNpyP(ctx, `${RBD}/prep/albedo_rgba8.npy`);
  const light = { dTex: LM.textures.dTex, shTex: LM.textures.shTex, mdirTex: LM.textures.mdirTex, visTex: LM.textures.visTex, dD: LM.dD, h: 0.004, steps: 48, grow: 1 / 16, meta,
    params: { kappa: fp.kappa, m: fp.m, msun: fp.msun } };
  let rib;
  res.rib = { ribmod };
  if (ribmod === "rb") {
    const M = await import("/live/rb_draw/rib_gpu.mjs");
    rib = await M.createRibbons(device, { tables, albedo: { data: alb.data, w: alb.shape[1], h: alb.shape[0] }, tpos: rdm.B.tpos, co32: rdm.B.co32, light,
      stillDepth: still.depth, region: CROP, camU, fx: cam.fx, eye: cam.eye, W, H, errors, cull: prm.cull || "none" });
    res.rib.RIB_VERSION = M.RIB_VERSION;
  } else {
    const M = await import(ribmod === "rc" ? "/live/rc_draw/rib_rc.mjs" : "/live/wa_weights/rib_wa.mjs");   // WA: its copy (colours); LB; QB: the copy with rc_filter's weight table (rct, off by default)
    const rc = async (n) => (await readNpyP(ctx, `${RCD}/prep/${n}.npy`)).data;
    tables.vnorm = await rc("vnorm"); tables.sidx = await rc("sidx"); tables.tIdx = await rc("t_idx");
    if (ribmod === "lb" && prm.metal !== "0") {   // LB-c
      const mt = await readNpyP(ctx, `${LBD}/prep/metal.npy`);
      tables.metal = mt.data;
    }
    const reach = (await readJson(`${RCD}/prep/reach.json`)).reach_xyxy;
    const sdN = await readNpyP(ctx, `${RCD}/prep/static_depth.npy`);
    const staticDepth = be.textureFromNpy(sdN, { label: "rc_static_depth" }).gpu;
    rib = await M.createRibbons(device, { tables, albedo: { data: alb.data, w: alb.shape[1], h: alb.shape[0] }, tpos: rdm.B.tpos, co32: rdm.B.co32, cloth, light,
      staticDepth, region: CROP, reach, camU, fx: cam.fx, eye: cam.eye, W, H, errors, cull: prm.cull || "none" });
    res.rib.RIB_VERSION = M.RIB_VERSION;
    res.rib.reach = reach; res.rib.S = rib.S; res.rib.fineBytes = rib.fineBytes; res.rib.staticDepthSha256 = await ctx.sha256(sdN.data);
    if (prm.fac) {
      const fa = await readNpyP(ctx, `${TLD}/${prm.fac}`);   // LB: relative to tail_live
      rib.setFactors(fa.data);
      res.rib.factors = { file: prm.fac, sha256: await ctx.sha256(fa.data) };
    } else res.rib.factors = "ones";
    if (rib.setLb) {   // LB
      const o = {};
      if (prm.rate) o.rate = Number(prm.rate);
      if (prm.blurr) o.blurR = Number(prm.blurr);
      if (prm.depthcov) o.depthCov = Number(prm.depthcov);
      rib.setLb(o);
      res.rib.lb = rib.lb;
      if (tables.metal) res.rib.metalSha256 = await ctx.sha256(tables.metal);
    }
  }
  Object.assign(res.rib, { cull: prm.cull || "none", nV: rib.nV, nPix: rib.nPix, nCorner: rib.nCorner, bufBytes: rib.bufBytes, texBytes: rib.texBytes, labels: rib.labels, tablesSha256: {} });
  for (const [k, v] of Object.entries(tables)) res.rib.tablesSha256[k] = await ctx.sha256(v);
  res.rib.albedoSha256 = await ctx.sha256(alb.data);
  if (prm.gains !== "ones") {
    try {
      const gj = await readJson(`${RBD}/prep/gains.json`);
      rib.setGains(gj.gains);
      res.rib.gains = gj.gains; res.rib.gainsFile = "rb_draw/prep/gains.json";
    } catch (e) { res.rib.gains = rib.gains; res.rib.gainsMissing = String(e).slice(0, 200); }
  } else res.rib.gains = rib.gains;
  tables.pixIdx = new Uint32Array(tables.pix.length);
  const RW = CROP[2] - CROP[0];
  for (let i = 0; i < tables.pix.length; i++) tables.pixIdx[i] = (tables.pix[i] >>> 16) * RW + (tables.pix[i] & 0xffff);
  rib.tables = tables;
  rib.ribmod = ribmod;
  return rib;
}

// one region read of a texture with bpp bytes per pixel (raw bytes)
export async function readRaw(device, tex, box, bpp, layer = 0) {
  const [x0, y0, x1, y1] = box, cw = x1 - x0, ch = y1 - y0, bpr = Math.ceil((cw * bpp) / 256) * 256;
  const rb = device.createBuffer({ size: bpr * ch, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex, origin: { x: x0, y: y0, z: layer } }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: ch }, [cw, ch, 1]);
  device.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const src = new Uint8Array(rb.getMappedRange()), o = new Uint8Array(cw * bpp * ch);
  for (let y = 0; y < ch; y++) o.set(src.subarray(y * bpr, y * bpr + cw * bpp), y * cw * bpp);
  rb.unmap(); rb.destroy();
  return o;
}

// RC: the extra dumps shared by recHooks and runGivenPoses
async function dumpLayers(ctx, { device, R, rib, rdm, readTex, submit, encDraw, CROP, readBuffer }, dir, f, row) {
  const RW = CROP[2] - CROP[0], RH = CROP[3] - CROP[1];
  const aa = await readTex(R.T.accA, CROP);
  row.layAccA = (await ctx.writeNpy(`${dir}/accA_${fstr(f)}.npy`, { dtype: "float32", shape: [RH, RW, 4], data: aa })).sha256;
  const dbg0 = R.flags.debug;
  R.setFlags({ debug: 3 }); submit((e) => encDraw(e));
  const st = await readTex(R.T.lin, CROP);
  R.setFlags({ debug: dbg0 }); submit((e) => encDraw(e));
  const s3 = new Float32Array(RW * RH * 3);
  for (let i = 0; i < RW * RH; i++) { s3[3 * i] = st[4 * i]; s3[3 * i + 1] = st[4 * i + 1]; s3[3 * i + 2] = st[4 * i + 2]; }
  row.layStill = (await ctx.writeNpy(`${dir}/still_${fstr(f)}.npy`, { dtype: "float32", shape: [RH, RW, 3], data: s3 })).sha256;
  const nr = new Float32Array((await readBuffer(rib.B.nA, rib.nV * 16)).buffer);
  row.layNrm = (await ctx.writeNpy(`${dir}/nrm_${fstr(f)}.npy`, { dtype: "float32", shape: [rib.nV, 4], data: nr })).sha256;
  const tp = new Float32Array((await readBuffer(rdm.B.tpos, rdm.nTie * 16)).buffer);
  row.layTpos = (await ctx.writeNpy(`${dir}/tpos_${fstr(f)}.npy`, { dtype: "float32", shape: [rdm.nTie, 4], data: tp })).sha256;
  const a = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 0);
  row.layRibA = (await ctx.writeNpy(`${dir}/ribA_${fstr(f)}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(a.buffer) })).sha256;
  const w = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 1);
  row.layWr = (await ctx.writeNpy(`${dir}/wr_${fstr(f)}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(w.buffer) })).sha256;
  const vl = new Float32Array((await readBuffer(rib.B.vl, rib.nV * 80)).buffer);
  row.layVl = (await ctx.writeNpy(`${dir}/vl_${fstr(f)}.npy`, { dtype: "float32", shape: [rib.nV, 5, 4], data: vl })).sha256;
}

export function recHooks(ctx, { device, R, rib, rdm, cloth, readTex, read8, crop8, submit, encDraw, prm, CROP, N, readBuffer, parse, res, name, pngOf }) {
  const RW = CROP[2] - CROP[0], RH = CROP[3] - CROP[1];
  const g2 = parse(prm.g2), dep = parse(prm.dep), ribs = parse(prm.ribsave), rcv = parse(prm.rcov);
  const lay = parse(prm.lay), live = parse(prm.live), nfin = parse(prm.nfin), tie = parse(prm.tie);   // RC
  const travAll = prm.travall === "1" && rib;   // RC
  if (travAll) res.travMax = {};
  const nodesOn = prm.nodes === "1" && cloth;
  const NN = cloth ? cloth.meta.NN : 0;
  let nodesBuf = null, lastF = 0;
  const box = [902 - 6, 520 - 6, 995 + 6, 640 + 6];   // the soft parts' rest box (prep.json raster.soft_box_xyxy) grown 6 px
  return {
    begin(last) {
      lastF = last;
      if (nodesOn) nodesBuf = device.createBuffer({ size: (last + 1) * NN * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | GPUBufferUsage.STORAGE, label: "rb-nodes" });
    },
    wantsDraw(f) { return g2.has(f) || dep.has(f) || ribs.has(f) || rcv.has(f) || lay.has(f) || live.has(f) || nfin.has(f) || travAll; },   // RC: lay, live, nfin, travall
    encode(enc, f) { if (nodesBuf) enc.copyBufferToBuffer(cloth.B.nx, 0, nodesBuf, f * NN * 16, NN * 16); },
    async after(f, row) {
      if (rcv.has(f) && rib) {
        // RB3 / RB9: the ribbons' live coverage over the region, uint8 = round(255 * ribA.a) (first, before any redraw below)
        const a = new Uint16Array((await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 0)).buffer);
        const o = new Uint8Array(RW * RH);
        for (let i = 0; i < RW * RH; i++) o[i] = Math.round(255 * Math.min(1, Math.max(0, h2f(a[4 * i + 3]))));
        row.rcov = (await ctx.writeNpy(`rcov/r_${fstr(f)}.npy`, { dtype: "uint8", shape: [RH, RW], data: o })).sha256;
      }
      if (travAll) {   // RC
        const tv = new Float32Array((await readBuffer(rib.B.trav, rib.nV * 4)).buffer);
        let mx = 0; for (let i = 0; i < tv.length; i++) if (!(tv[i] <= mx)) mx = tv[i];
        res.travMax[f] = mx;
      }
      if (nfin.has(f) && rib) {   // RC: non-finite floats in the page's linear output over the region (the picture as drawn)
        const lin = await readTex(R.T.lin, CROP);
        let bad = 0; for (let i = 0; i < lin.length; i++) if (!Number.isFinite(lin[i])) bad++;
        row.nonFinite = bad;
      }
      if (tie.has(f) && rdm) {   // RC
        const tp = new Float32Array((await readBuffer(rdm.B.tpos, rdm.nTie * 16)).buffer);
        const o = new Float32Array(rdm.nTie * 3);
        for (let i = 0; i < rdm.nTie; i++) { o[3 * i] = tp[4 * i]; o[3 * i + 1] = tp[4 * i + 1]; o[3 * i + 2] = tp[4 * i + 2]; }
        row.tie = (await ctx.writeNpy(`tie/f_${fstr(f)}.npy`, { dtype: "float32", shape: [rdm.nTie, 3], data: o })).sha256;
      }
      if (ribs.has(f) && rib) {
        const a = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 0);
        row.ribA = (await ctx.writeNpy(`rib/ribA_${fstr(f)}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(a.buffer) })).sha256;
        const w = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 1);
        row.wr = (await ctx.writeNpy(`rib/wr_${fstr(f)}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(w.buffer) })).sha256;
        const vl = new Float32Array((await readBuffer(rib.B.vl, rib.nV * 80)).buffer);
        row.vl = (await ctx.writeNpy(`rib/vl_${fstr(f)}.npy`, { dtype: "float32", shape: [rib.nV, 5, 4], data: vl })).sha256;
        const tv = new Float32Array((await readBuffer(rib.B.trav, rib.nV * 4)).buffer);
        row.trav = (await ctx.writeNpy(`rib/trav_${fstr(f)}.npy`, { dtype: "float32", shape: [rib.nV], data: tv })).sha256;
      }
      if (lay.has(f) && rib) await dumpLayers(ctx, { device, R, rib, rdm, readTex, submit, encDraw, CROP, readBuffer }, "lay", f, row);   // RC
      if (dep.has(f) && rib) {
        // RB5: the hair's coverage with the ribbons' depth (as drawn) and without, the ribbons' coverage, the hair's points near
        // the tie (projected: x_px, y_px, d, width px; index k), the tie's live positions
        const aOn = await readTex(R.T.accA, CROP);
        const ra = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 0);
        rib.setDepthOn(false); submit((e) => encDraw(e));
        const aOff = await readTex(R.T.accA, CROP);
        rib.setDepthOn(true); submit((e) => encDraw(e));
        const cov = new Float32Array(RW * RH * 2);
        for (let i = 0; i < RW * RH; i++) { cov[2 * i] = 1 - aOn[4 * i + 3]; cov[2 * i + 1] = 1 - aOff[4 * i + 3]; }
        row.depCov = (await ctx.writeNpy(`dep/cov_${fstr(f)}.npy`, { dtype: "float32", shape: [RH, RW, 2], data: cov })).sha256;
        row.depRib = (await ctx.writeNpy(`dep/ribA_${fstr(f)}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(ra.buffer) })).sha256;
        const proj = new Float32Array((await readBuffer(R.B.proj, N * 16)).buffer);
        const keep = [];
        for (let k = 0; k < N; k++) { const x = proj[4 * k], y = proj[4 * k + 1]; if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) keep.push(k); }
        const sel = new Set(); for (const k of keep) { sel.add(k); if (k > 0) sel.add(k - 1); if (k + 1 < N) sel.add(k + 1); }
        const ks = [...sel].sort((a, b) => a - b);
        const out = new Float32Array(ks.length * 5), ou = new Uint32Array(out.buffer);
        ks.forEach((k, i) => { ou[5 * i] = k; out[5 * i + 1] = proj[4 * k]; out[5 * i + 2] = proj[4 * k + 1]; out[5 * i + 3] = proj[4 * k + 2]; out[5 * i + 4] = proj[4 * k + 3]; });
        row.depProj = (await ctx.writeNpy(`dep/proj_${fstr(f)}.npy`, { dtype: "float32", shape: [ks.length, 5], data: out })).sha256;
        // RC round 2: EVERY hair point's projection (x_px, y_px, view depth, width px), the drawn buffer as it is, for RC7's hair reference
        row.depProjAll = (await ctx.writeNpy(`dep/projall_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 4], data: proj })).sha256;
        const tp = new Float32Array((await readBuffer(rdm.B.tpos, rdm.nTie * 16)).buffer);
        row.depTpos = (await ctx.writeNpy(`dep/tpos_${fstr(f)}.npy`, { dtype: "float32", shape: [rdm.nTie, 4], data: tp })).sha256;
      }
      if (live.has(f) && rib) {   // RC: the live-only drawing (last of the hooks: the page's own picture was read before)
        R.setFlags({ liveonly: 1 }); submit((e) => encDraw(e));
        const img = await read8();
        row.imgLive = (await window.runner.write(`img_live/f_${fstr(f)}.png`, await pngOf(img))).sha256;
        R.setFlags({ liveonly: 0 }); submit((e) => encDraw(e));
      }
      if (g2.has(f) && rib) {
        // RB2: per RMASK pixel (prep/rib/pix.npy order): dbg (wgt, inR, ribA.a, wr.x), accA (rgb, T), Tnow (5 groups), 8-bit rgb
        R.setFlags({ debug: 2 }); submit((e) => encDraw(e));
        const dl = await readTex(R.T.lin, CROP);
        const aa = await readTex(R.T.accA, CROP);
        const t0 = await readTex(R.T.tn, [0, 0, RW, RH], 0);
        const t1 = await readTex(R.T.tn, [0, 0, RW, RH], 1);
        const c8 = crop8(await read8());
        R.setFlags({ debug: 0 }); submit((e) => encDraw(e));
        const P = rib.tables.pixIdx, nP = P.length, K = 16;
        const o = new Float32Array(nP * K);
        for (let j = 0; j < nP; j++) {
          const i = P[j], b = j * K;
          for (let c = 0; c < 4; c++) { o[b + c] = dl[4 * i + c]; o[b + 4 + c] = aa[4 * i + c]; o[b + 8 + c] = t0[4 * i + c]; }
          o[b + 12] = t1[4 * i]; o[b + 13] = c8[3 * i]; o[b + 14] = c8[3 * i + 1]; o[b + 15] = c8[3 * i + 2];
        }
        row.g2 = (await ctx.writeNpy(`g2/p_${fstr(f)}.npy`, { dtype: "float32", shape: [nP, K], data: o })).sha256;
      }
    },
    async end() {
      if (rib && rib.B.cnt) {   // RC
        const c = new Uint32Array((await readBuffer(rib.B.cnt, 16)).buffer);
        res.ribCounters = { cutOffVertexFrames: c[0], nonFiniteVertexFrames: c[1] };
      }
      if (!nodesBuf) return;
      const nd = new Float32Array((await readBuffer(nodesBuf, (lastF + 1) * NN * 16)).buffer);
      const file = await ctx.writeNpy(`nodes/${name}.npy`, { dtype: "float32", shape: [lastF + 1, NN, 4], data: nd });
      res.nodes = { file: `nodes/${name}.npy`, sha256: file.sha256, frames: lastF + 1, NN };
      nodesBuf.destroy();
    },
  };
}

export async function runFit(ctx, { device, res, R, rib, camU, cam, submit, encDraw, readTex, CROP }) {
  const RW = CROP[2] - CROP[0], RH = CROP[3] - CROP[1];
  R.setFlags({ stepFour: 0, debug: 0 });
  res.fit = { gainsUsed: rib.gains, files: {} };
  for (let g = 0; g < 5; g++) {
    const w = [0, 0, 0, 0, 0]; w[g] = 1;
    R.setUniforms(camU, w, { fx: cam.fx, widthScale: 1 });
    submit((enc) => encDraw(enc));
    const a = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 0);
    res.fit.files[`ribA_${GROUPS[g]}`] = (await ctx.writeNpy(`fit/ribA_${GROUPS[g]}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(a.buffer) })).sha256;
    const lin = await readTex(R.T.lin, CROP);
    res.fit.files[`lin_${GROUPS[g]}`] = (await ctx.writeNpy(`fit/lin_${GROUPS[g]}.npy`, { dtype: "float32", shape: [RH, RW, 4], data: lin })).sha256;
    R.setFlags({ debug: 3 }); submit((enc) => encDraw(enc));   // LB: the still layer of group g (before the ribbons)
    const st = await readTex(R.T.lin, CROP);
    R.setFlags({ debug: 0 });
    res.fit.files[`still_${GROUPS[g]}`] = (await ctx.writeNpy(`fit/still_${GROUPS[g]}.npy`, { dtype: "float32", shape: [RH, RW, 4], data: st })).sha256;
  }
  if (rib.T.ribZ) {   // LB: the ribbons' nearest depth at rest
    const z = await readRaw(device, rib.T.ribZ, [0, 0, RW, RH], 4, 0);
    res.fit.files.ribZ = (await ctx.writeNpy(`fit/ribZ.npy`, { dtype: "float32", shape: [RH, RW], data: new Float32Array(z.buffer) })).sha256;
  }
  R.setUniforms(camU, [1, 1, 1, 1, 1], { fx: cam.fx, widthScale: 1 });
  R.setFlags({ stepFour: 1 });
}

// RC step 7: the given poses (cloth off; the hair at rest, as prepare() left it)
export async function runGivenPoses(ctx, { device, res, R, rib, rdm, cloth, readTex, read8, submit, encDraw, prm, CROP, readBuffer, readNpyP, pngOf }) {
  const RW = CROP[2] - CROP[0], RH = CROP[3] - CROP[1];
  const names = (prm.poses || "").split(",").filter(Boolean);
  res.gpose = {};
  const nodesRest = new Float32Array((await readBuffer(cloth.B.nrest, cloth.meta.NN * 16)).buffer);
  for (const nm of names) {
    const p = await readNpyP(ctx, `${RCD}/poses/test/${nm}.npy`);
    if (p.shape[0] !== rdm.nTie || p.shape[1] !== 3) throw new Error("pose shape " + p.shape);
    const t4 = new Float32Array(rdm.nTie * 4);
    for (let i = 0; i < rdm.nTie; i++) { t4[4 * i] = p.data[3 * i]; t4[4 * i + 1] = p.data[3 * i + 1]; t4[4 * i + 2] = p.data[3 * i + 2]; }
    device.queue.writeBuffer(rdm.B.tpos, 0, t4);
    let nodesFile = null;
    try {
      const nd = await readNpyP(ctx, `${RCD}/poses/test/${nm}_nodes.npy`);
      device.queue.writeBuffer(cloth.B.nx, 0, nd.data);
      nodesFile = { file: `rc_draw/poses/test/${nm}_nodes.npy`, sha256: await ctx.sha256(nd.data) };
    } catch (e) { device.queue.writeBuffer(cloth.B.nx, 0, nodesRest); nodesFile = "rest nodes (no file)"; }
    if (rib.encodeStep) { const r0 = rib.lb.rate; rib.setLb({ rate: 1 }); submit((e) => rib.encodeStep(e)); rib.setLb({ rate: r0 }); }   // LB: the pose's own weight
    submit((e) => encDraw(e));
    const row = { pose: nm, poseSha256: await ctx.sha256(p.data), nodes: nodesFile };
    const img = await read8();
    row.img = (await window.runner.write(`gpose/${nm}.png`, await pngOf(img))).sha256;
    const ra = await readRaw(device, rib.T.ribM, [0, 0, RW, RH], 8, 0);
    row.ribA = (await ctx.writeNpy(`gpose/ribA_${nm}.npy`, { dtype: "float16", shape: [RH, RW, 4], data: new Uint16Array(ra.buffer) })).sha256;
    const aOn = await readTex(R.T.accA, CROP);
    rib.setDepthOn(false); submit((e) => encDraw(e));
    const aOff = await readTex(R.T.accA, CROP);
    rib.setDepthOn(true); submit((e) => encDraw(e));
    const cov = new Float32Array(RW * RH * 2);
    for (let i = 0; i < RW * RH; i++) { cov[2 * i] = 1 - aOn[4 * i + 3]; cov[2 * i + 1] = 1 - aOff[4 * i + 3]; }
    row.cov = (await ctx.writeNpy(`gpose/cov_${nm}.npy`, { dtype: "float32", shape: [RH, RW, 2], data: cov })).sha256;
    const nr = new Float32Array((await readBuffer(rib.B.nA, rib.nV * 16)).buffer);
    row.nrm = (await ctx.writeNpy(`gpose/nrm_${nm}.npy`, { dtype: "float32", shape: [rib.nV, 4], data: nr })).sha256;
    res.gpose[nm] = row;
    ctx.log(`gpose ${nm}`);
  }
  if (rib.B.cnt) {
    const c = new Uint32Array((await readBuffer(rib.B.cnt, 16)).buffer);
    res.ribCounters = { cutOffVertexFrames: c[0], nonFiniteVertexFrames: c[1] };
  }
}
