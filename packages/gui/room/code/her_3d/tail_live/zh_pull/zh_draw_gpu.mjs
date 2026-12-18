// zh_draw_gpu.mjs: ZH COPY of zg_draw/zg_draw_gpu.mjs (sha256 in zh_pull/copies.json), LEGWEAR_PLAN ZH step 5: imports from ../zg_draw/, opts.maps (the caller's async map functions; absent = ZG's own calls), getters mask and base; nothing else changed.
// ZG (own code): LEGWEAR_PLAN ZG step 2, METHOD's drawing of the pulled stocking on the GPU, inside a pose's box (D_BOX), per light
// group (sun, sky, lamp, screen, ceiling; rgb each) in linear light. The CPU reference is ze_draw.py (tail_live/ze_draw, read-only);
// this module keeps its rules and its order of operations, in float32.
//
//   const zg = createZgDraw(device);
//   await zg.setPose({ box, camera, faces, nV, rest: { X, N }, kind, dep, idsMeta, base, params, skin });   // once per pose and base
//   zg.setTarget(destBuffer, region);           // the caller's five groups over region [x0, y0, x1, y1] (15 f32 a pixel, row-major)
//   zg.drawFrame({ X, N, ks, kp }, { timestampWrites })   // per frame; null: nothing to draw
//   zg.release();
//
// WHAT IT WRITES, AND WHY THAT IS RIGHT AT EVERY TIME AND WITH THE LAMP SWITCHED. The output is written IN PLACE, into the caller's
// group buffer: at the box's pixels the drawing changes it writes base + d (per group: the picture itself, linear light), and at
// the pixels the last frame wrote and this one does not it writes the base back (restore, by a mask the module keeps). Elsewhere it
// writes nothing. Every pixel it writes is one group value, and the page composes the frame from the five groups with each time's
// weights (and the lamp's switch) AFTER, so a pixel drawn here is right whatever the weights are: the drawing, its weight w and its
// filter are linear per group and shared by the groups (METHOD: "a drawing made per group is right at every time"). A difference
// added to a COMPOSED picture would have to be made again for every time; this never sees the weights. The base the module draws
// from must be the base the caller's buffer holds at those pixels (the job's rest groups of this pose): it restores to it.
//
// MADE ONCE PER POSE AND BASE (setPose): the rest vertices projected; the hide depth per sample (ZF's ids: +inf where the zone's own
// fabric or nothing near); the two maps; the rest drawing (raster + samples, the same pipeline as a frame's, so that with zero
// displacement both drawings are the same bits); its filtered picture; the residual base - F(rest).
//   THE TWO MAPS are made on the CPU in plain JavaScript (zg_chamfer.mjs), by the CPU reference's rule (OpenCV's DIST_L2 mask-5
//   chamfer with pixel labels, two raster sweeps over the 696 x 720 samples): safe_of from the fabric ids (kind bit 0), and
//   outside_of from the rest drawing's coverage, which is read back from the GPU (63 KB of bits) between two passes of the rest
//   drawing. checks/maps.json: equal to cv2's maps at rest and cycle059, every sample; about 11 ms each on this machine's CPU in
//   Node (median of 7). They depend on the pose only, never on the frame.
// PER FRAME (drawFrame): the pulled vertices projected in JS (float64, then float32: 12 floats a vertex, 272 544 bytes uploaded);
// then one compute pass: clear the keys; pass 1 (the raster at 4 x 4 samples a pixel, two dispatches: the nearest depth, then the
// lowest face at that depth); the samples (hide test, colour at the rest place, terms; flags: covered in one drawing only, changed);
// the filter (rows, then columns); the restore of the last frame's pixels; the weight (box 7 x 7 of the filtered flag) and the
// combine. Counts of pixels written and restored are kept in a small buffer the caller may read.
import { COMMON, RASTER, SAMPLES, PACKCOV, HFILTER, VFILTER, RESID, COMBINE } from "../zg_draw/zg_draw_wgsl.mjs";
import { safeOf, outsideOf } from "../zg_draw/zg_chamfer.mjs";

export const ZG_VERSION = "zg-draw-1";
export const SS = 4;
export const SAFE_PX = 1.5;
export const HIDE_EPS = 0.002;
export const W_BOX = 7;
export const W_GAIN = 4.0;

function bhTaps() {   // ze_draw._bh_taps, in float64, then float32
  const w = [];
  for (let t = 0; t < 6; t++) {
    const x = (t - 2.5) / SS;
    const u = x / 1.5 + 0.5;
    w.push(0.35875 - 0.48829 * Math.cos(2 * Math.PI * u) + 0.14128 * Math.cos(4 * Math.PI * u) - 0.01168 * Math.cos(6 * Math.PI * u));
  }
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / s);
}
export const TAPS = bhTaps();

const SU = GPUBufferUsage;

export async function createZgDraw(device, opts = {}) {   // VK: async (VK1): its pipelines are asked for asynchronously
  const label = opts.label || "zg";
  const maps = opts.maps || { safeOf: async (a, W, H) => safeOf(a, W, H), outsideOf: async (a, W, H) => outsideOf(a, W, H) };   // ZH
  const mods = {};
  const pipe = (name, code, entry) => {
    const module = mods[name] ||= device.createShaderModule({ code: COMMON + code, label: `${label}-${name}` });
    return device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint: entry }, label: `${label}-${entry}` });   // VK: async (VK1)
  };
  const P = {
    clearKeys: await pipe("raster", RASTER, "clearKeys"),
    raster: await pipe("raster", RASTER, "raster"),
    samples: await pipe("samples", SAMPLES, "samples"),
    packCov: await pipe("packcov", PACKCOV, "packCov"),
    hfilter: await pipe("hfilter", HFILTER, "hfilter"),
    vfilter: await pipe("vfilter", VFILTER, "vfilter"),
    resid: await pipe("resid", RESID, "resid"),
    restore: await pipe("combine", COMBINE, "restore"),
    combine: await pipe("combine", COMBINE, "combine"),
  };
  const owned = [];
  const buf = (size, usage, lab) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage, label: `${label}-${lab}` }); owned.push(b); return b; };
  let S = null;          // the pose's state
  let tgt = null;        // the target and its bind groups
  let lastDrew = false;  // the mask may hold pixels (a frame was drawn since the last restore)
  const stats = { poseSets: 0, frames: 0, nullFrames: 0, bytesUploadedLastFrame: 0 };

  function uniform(over, list) {
    const a = new ArrayBuffer(128);
    const u32 = new Uint32Array(a), f32 = new Float32Array(a);
    const g = S.geo;
    u32.set([g.W4, g.H4, g.w, g.h, g.nF, g.nV, over.mode || 0, over.restMode || 0, tgt ? tgt.dX : 0, tgt ? tgt.dY : 0, tgt ? tgt.dW : 0, (W_BOX - 1) >> 1], 0);
    const pr = S.params;
    f32.set([pr.a_graze, pr.a_up, pr.b_sheen, pr.b_skin], 12);
    f32.set([S.skin[0], S.skin[1], S.skin[2], 0], 16);
    f32.set([HIDE_EPS, W_GAIN, 1 / (W_BOX * W_BOX), 0], 20);
    f32.set(TAPS.slice(0, 4), 24);
    f32.set([TAPS[4], TAPS[5], 0, 0], 28);
    const b = buf(128, SU.UNIFORM | SU.COPY_DST, "u");
    if (list) list.push(b);
    device.queue.writeBuffer(b, 0, a);
    return b;
  }
  const bg = (p, ub, list) => [
    device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ub } }] }),
    device.createBindGroup({ layout: p.getBindGroupLayout(1), entries: list.map((b, i) => (b ? { binding: i, resource: { buffer: b } } : null)).filter(Boolean) }),
  ];
  const run = (pass, p, groups, n) => {
    pass.setPipeline(p);
    pass.setBindGroup(0, groups[0]);
    pass.setBindGroup(1, groups[1]);
    pass.dispatchWorkgroups(n);
  };

  // per vertex 12 floats: (qx, qy, z, ks), (ex, ey, ez, kp), (nx, ny, nz, 0); X, N float64 (A1), ks, kp per vertex or null
  function project(X, N, ks, kp, out, off) {
    const c = S.cam, g = S.geo;
    const e = c.eye, R = c.R;
    for (let v = 0; v < g.nV; v++) {
      const x0 = X[3 * v] - e[0], x1 = X[3 * v + 1] - e[1], x2 = X[3 * v + 2] - e[2];
      const d0 = x0 * R[0][0] + x1 * R[1][0] + x2 * R[2][0];
      const d1 = x0 * R[0][1] + x1 * R[1][1] + x2 * R[2][1];
      const d2 = x0 * R[0][2] + x1 * R[1][2] + x2 * R[2][2];
      const z = -d2;
      const px = c.W / 2 + c.f * d0 / z, py = c.H / 2 - c.f * d1 / z;
      const o = off + 12 * v;
      out[o] = SS * (px - g.bx0); out[o + 1] = SS * (py - g.by0); out[o + 2] = z; out[o + 3] = ks ? ks[v] : 0;
      out[o + 4] = x0; out[o + 5] = x1; out[o + 6] = x2; out[o + 7] = kp ? kp[v] : 0;
      out[o + 8] = N[3 * v]; out[o + 9] = N[3 * v + 1]; out[o + 10] = N[3 * v + 2]; out[o + 11] = 0;
    }
  }

  function freePose() {
    if (!S) return;
    const drop = [...S.bufs, ...(tgt ? [tgt.counts, tgt.uC] : [])];
    for (const b of drop) { b.destroy(); const i = owned.indexOf(b); if (i >= 0) owned.splice(i, 1); }
    S = null;
    tgt = null;
  }

  function restoreOnly() {   // the last frame's pixels back to the base (before a new pose, a new target, or a null frame)
    if (!S || !tgt || !lastDrew) return false;
    const enc = device.createCommandEncoder({ label: `${label}-restore` });
    enc.clearBuffer(tgt.counts);
    const pass = enc.beginComputePass();
    run(pass, P.restore, tgt.gRestore, Math.ceil(S.geo.w * S.geo.h / 64));
    pass.end();
    device.queue.submit([enc.finish()]);
    lastDrew = false;
    return true;
  }

  async function setPose(o) {
    const t0 = performance.now();
    restoreOnly();
    const keepTarget = tgt ? { buffer: tgt.buffer, region: tgt.region } : null;
    freePose();
    const [bx0, by0, bx1, by1] = o.box;
    const w = bx1 - bx0, h = by1 - by0, W4 = SS * w, H4 = SS * h, n = W4 * H4;
    const nV = o.nV, nF = o.faces.length / 3;
    S = { geo: { bx0, by0, w, h, W4, H4, nV, nF }, cam: o.camera, params: o.params, skin: o.skin, bufs: [] };
    const mk = (size, usage, lab) => { const b = buf(size, usage, lab); S.bufs.push(b); return b; };
    const ST = SU.STORAGE, CD = SU.COPY_DST, CS = SU.COPY_SRC;
    const B = S.B = {
      depthKey: mk(4 * n, ST, "depthKey"), faceKey: mk(4 * n, ST, "faceKey"),
      faces: mk(4 * 3 * nF, ST | CD, "faces"), vtx: mk(2 * 48 * nV, ST | CD, "vtx"),
      sstat: mk(16 * n, ST | CD, "sstat"), base: mk(4 * 15 * w * h, ST | CD, "base"),
      vR: mk(64 * n, ST, "vR"), vP: mk(64 * n, ST, "vP"),
      covBits: mk(4 * Math.ceil(n / 32), ST | CS, "covBits"), covRead: mk(4 * Math.ceil(n / 32), SU.MAP_READ | CD, "covRead"),
      hbuf: mk(4 * 17 * (H4 + 2) * w, ST, "hbuf"), pbuf: mk(4 * 17 * w * h, ST, "pbuf"),
      res: mk(4 * 15 * w * h, ST, "res"), mask: mk(4 * w * h, ST | CD, "mask"),
    };
    S.vtxHost = new Float32Array(24 * nV);
    device.queue.writeBuffer(B.faces, 0, Uint32Array.from(o.faces));
    project(o.rest.X, o.rest.N, null, null, S.vtxHost, 0);
    S.vtxHost.copyWithin(12 * nV, 0, 12 * nV);           // the rest slot: the rest vertices (ks = kp = 0)
    device.queue.writeBuffer(B.vtx, 0, S.vtxHost);
    device.queue.writeBuffer(B.base, 0, o.base);
    device.queue.writeBuffer(B.mask, 0, new Uint32Array(w * h));
    // the hide depth and the fabric (ZF's ids: kind bit 0 fabric, bit 1 own zone fabric, bit 2 depth stored)
    const t1 = performance.now();
    const kind = o.kind, dep = o.dep, im = o.idsMeta;
    const sst = new Uint32Array(4 * n);
    const hf = new Float32Array(1), hu = new Uint32Array(hf.buffer);
    const fab = new Uint8Array(n);
    let di = 0;
    for (let s = 0; s < n; s++) {
      const k = kind[s];
      fab[s] = k & 1;
      let hd = Infinity;
      if (k & 4) hd = im.depth0 + dep[di++] * im.step;
      if (k & 2) hd = Infinity;
      hf[0] = hd;
      sst[4 * s + 2] = hu[0];
    }
    if (di !== dep.length) throw new Error(`zg: ${di} depths read, ${dep.length} stored`);
    const so = await maps.safeOf(fab, W4, H4);   // ZH
    for (let s = 0; s < n; s++) sst[4 * s] = so[s];
    const tMapSafe = performance.now() - t1;
    // the rest drawing, first pass (its coverage does not depend on outside_of)
    S.U = { r0: uniform({ mode: 0 }, S.bufs), r1: uniform({ mode: 1 }, S.bufs), rest: uniform({ restMode: 1 }, S.bufs), main: uniform({}, S.bufs) };
    S.G = {
      clear: bg(P.clearKeys, S.U.r0, [B.depthKey, B.faceKey]),
      r0: bg(P.raster, S.U.r0, [B.depthKey, B.faceKey, B.faces, B.vtx]),
      r1: bg(P.raster, S.U.r1, [B.depthKey, B.faceKey, B.faces, B.vtx]),
      sRest: bg(P.samples, S.U.rest, [B.faceKey, B.faces, B.vtx, B.sstat, B.base, B.vP, B.vR]),
      sMain: bg(P.samples, S.U.main, [B.faceKey, B.faces, B.vtx, B.sstat, B.base, B.vR, B.vP]),
      pack: bg(P.packCov, S.U.main, [B.vR, B.covBits]),
      hR: bg(P.hfilter, S.U.main, [B.vR, B.hbuf]), hP: bg(P.hfilter, S.U.main, [B.vP, B.hbuf]),
      v: bg(P.vfilter, S.U.main, [B.hbuf, B.pbuf]),
      resid: bg(P.resid, S.U.main, [B.pbuf, B.base, B.res]),
    };
    const nS = Math.ceil(n / 256);
    const raster = (pass) => {
      run(pass, P.clearKeys, S.G.clear, nS);
      run(pass, P.raster, S.G.r0, Math.ceil(nF / 64));
      run(pass, P.raster, S.G.r1, Math.ceil(nF / 64));
    };
    device.queue.writeBuffer(B.sstat, 0, sst);
    let enc = device.createCommandEncoder({ label: `${label}-pose1` });
    let pass = enc.beginComputePass();
    raster(pass);
    run(pass, P.samples, S.G.sRest, nS);
    run(pass, P.packCov, S.G.pack, Math.ceil(n / 32 / 256));
    pass.end();
    enc.copyBufferToBuffer(B.covBits, 0, B.covRead, 0, B.covRead.size);
    device.queue.submit([enc.finish()]);
    await B.covRead.mapAsync(GPUMapMode.READ);
    const bits = new Uint32Array(B.covRead.getMappedRange().slice(0));
    B.covRead.unmap();
    const t2 = performance.now();
    const covR = new Uint8Array(n);
    let nCov = 0;
    for (let s = 0; s < n; s++) if ((bits[s >> 5] >>> (s & 31)) & 1) { covR[s] = 1; nCov++; }
    const oo = await maps.outsideOf(covR, W4, H4);   // ZH
    for (let s = 0; s < n; s++) {
      const q = oo[s];
      sst[4 * s + 1] = (((q / W4) | 0) >> 2) * w + ((q % W4) >> 2);
      sst[4 * s + 3] = covR[s];
    }
    const tMapOut = performance.now() - t2;
    device.queue.writeBuffer(B.sstat, 0, sst);
    // the rest drawing again, with outside_of; its filtered picture and the residual
    enc = device.createCommandEncoder({ label: `${label}-pose2` });
    pass = enc.beginComputePass();
    raster(pass);
    run(pass, P.samples, S.G.sRest, nS);
    run(pass, P.hfilter, S.G.hR, Math.ceil((H4 + 2) * w / 256));
    run(pass, P.vfilter, S.G.v, Math.ceil(w * h / 64));
    run(pass, P.resid, S.G.resid, Math.ceil(w * h / 64));
    pass.end();
    device.queue.submit([enc.finish()]);
    S.raster = raster;
    S.nS = nS;
    lastDrew = false;
    if (keepTarget) setTarget(keepTarget.buffer, keepTarget.region);
    await device.queue.onSubmittedWorkDone();
    stats.poseSets++;
    S.info = { ms: performance.now() - t0, msMapSafe: tMapSafe, msMapOutside: tMapOut, covR: nCov, samples: n, bytesHeld: heldBytes() };
    return S.info;
  }

  // the caller's group buffer: [x0, y0, x1, y1] in frame px, 15 f32 a pixel, row-major; the box must lie inside it
  function setTarget(buffer, region) {
    if (!S) throw new Error("zg: setPose first");
    restoreOnly();
    const g = S.geo;
    const dX = g.bx0 - region[0], dY = g.by0 - region[1], dW = region[2] - region[0];
    if (dX < 0 || dY < 0 || g.bx0 + g.w > region[2] || g.by0 + g.h > region[3]) throw new Error("zg: the box is not inside the target's region");
    if (tgt && tgt.counts) { for (const b of [tgt.counts, tgt.uC]) { b.destroy(); const i = owned.indexOf(b); if (i >= 0) owned.splice(i, 1); } }
    tgt = { buffer, region: region.slice(), dX, dY, dW };
    tgt.uC = uniform({});
    tgt.counts = buf(8, SU.STORAGE | SU.COPY_SRC | SU.COPY_DST, "counts");
    const B = S.B;
    tgt.gRestore = bg(P.restore, tgt.uC, [null, null, B.base, buffer, B.mask, tgt.counts]);
    tgt.gCombine = bg(P.combine, tgt.uC, [B.pbuf, B.res, B.base, buffer, B.mask, tgt.counts]);
    device.queue.writeBuffer(B.mask, 0, new Uint32Array(g.w * g.h));
    lastDrew = false;
  }

  // one frame. fr = { X, N (float64, nV*3, A1), ks, kp (per vertex) } or null (nothing pulled: nothing is drawn; the last frame's
  // pixels, if any, are put back). opt.timestampWrites: given to the frame's one compute pass. Returns what it did.
  function drawFrame(fr, opt = {}) {
    if (!S || !tgt) throw new Error("zg: setPose and setTarget first");
    if (!fr) {
      stats.nullFrames++;
      const r = restoreOnly();
      stats.bytesUploadedLastFrame = 0;
      return { drew: false, restoreOnly: r, bytesUploaded: 0 };
    }
    const g = S.geo, B = S.B;
    const v = S.vtxHost.subarray(0, 12 * g.nV);
    project(fr.X, fr.N, fr.ks, fr.kp, v, 0);
    device.queue.writeBuffer(B.vtx, 0, v);
    const enc = device.createCommandEncoder({ label: `${label}-frame` });
    enc.clearBuffer(tgt.counts);
    const pass = enc.beginComputePass(opt.timestampWrites ? { timestampWrites: opt.timestampWrites } : undefined);
    S.raster(pass);
    run(pass, P.samples, S.G.sMain, S.nS);
    run(pass, P.hfilter, S.G.hP, Math.ceil((g.H4 + 2) * g.w / 256));
    run(pass, P.vfilter, S.G.v, Math.ceil(g.w * g.h / 64));
    run(pass, P.restore, tgt.gRestore, Math.ceil(g.w * g.h / 64));
    run(pass, P.combine, tgt.gCombine, Math.ceil(g.w * g.h / 64));
    pass.end();
    if (opt.afterPass) opt.afterPass(enc);
    device.queue.submit([enc.finish()]);
    lastDrew = true;
    stats.frames++;
    stats.bytesUploadedLastFrame = v.byteLength;
    return { drew: true, bytesUploaded: v.byteLength };
  }

  function heldBytes() { return owned.reduce((a, b) => a + b.size, 0); }

  function release() {
    for (const b of owned) b.destroy();
    owned.length = 0;
    S = null;
    tgt = null;
    lastDrew = false;
  }

  return {
    setPose, setTarget, drawFrame, release, stats, heldBytes,
    get counts() { return tgt ? tgt.counts : null; },
    get mask() { return S ? S.B.mask : null; },   // ZH
    get base() { return S ? S.B.base : null; },   // ZH
    get poseInfo() { return S ? S.info : null; },
    // for the test page only: the module's rest coverage bits and per-sample buffers (not needed by a caller)
    get debugBuffers() { return S ? S.B : null; },
  };
}
