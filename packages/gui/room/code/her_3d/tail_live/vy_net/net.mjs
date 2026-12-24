// VY (2026-12-23): HER STOCKING AS A FINE NET ON THE GRAPHICS CHIP. Own code; net_wgsl.mjs holds its programs, net.json and net.bin its data
// (vy_net/tools/net_data.py makes them). The whole stocking of her top leg, 25,488 points, 2.4 mm apart along it and 2.0 mm round it.
//   THE CLOTH is a thick, firm knit: it gives a tenth of its length, then it stops (net_data.py, CLOTH), and it does not swing or shake. It goes by the clock: small steps of 1/480 s,
//     as many a picture as fit the time since the last one, each on three nets at once, so that a pull at one place is felt far off in the same step.
//   THE HAND takes it at the pixel pressed: two fingertips close on it, draw it into a fold, lift it and follow the pointer, over her legs and
//     never through them, and stop at the edge of her clothes and her boot. Their force is limited: a thick cloth comes two or three centimetres and
//     stands, however far the pointer goes on, and it stays in the fingers until they let go.
//   THE PICTURE stays the still one: a pixel's light changes by what the drawn cloth differs from its own drawing at rest. Where nothing moved
//     nothing changes, at any hour; the light of the hour is mixed from tables of the room's five lights (balls of the same knit, lit in Blender).
// With nothing held none of this runs. createStocking keeps the calls the page made on the pull before it (vd_hair.mjs, zcMake).
import { GROUPS, WGSL_VIEW_TRANSFORM } from "../gpu/frame_pass.mjs";
import { WGSL_DRAW, WGSL_LAY, WGSL_LIGHT, WGSL_OVER, WGSL_SHAPE, WGSL_STEP, WGSL_STILL } from "./net_wgsl.mjs";

// the hand, and how a thick, firm cloth behaves in it: chosen for the owner's eye and hand, not measured (README.md)
export const SET = {
  slip: 14, hand: 2000, far: 65 / 3,                             // the hand's strongest pull (N), the fingers' hold (N/m); out of them is what lags behind them by this much more than their strongest pull stretches the hold (mm; 29 in all)
  keep: 87,                                                      // how far (mm) from where it took the cloth the hand goes, and further by what its strongest pull stretches the hold
  close: 0.2, lift: 6, turn: 78, padr: 7, padd: 11, gap: 6.5,    // the fingers: seconds to close, mm they lift, degrees they turn, a fingertip's radius, its way from the middle, the space between them (mm)
  room: 4, rub: 0.5, catch: 960,                                 // how near (pixels) the hand comes to her clothes and her boot; how much it sticks at their edge; how fast it then catches up with the pointer (pixels a second)
  open: 0.07, letgo: 0.15, home: 40,                             // let go: seconds the fingers take to open, the cloth to slip on the leg; how fast it goes home (1/s)
  skin: 0.03,                                                    // how much of her skin shows through where it is stretched most
  damp: 60, comp: 0.08, mus: 0.25, muk: 0.25, ekw: 0.05, hw: 40, ekc: 0.05, hc: 40, thick: 2.6, cell: 5, near: 5, moved: 0.6,
  own: 1, coarse: 1, lies: 0.05, least: 0.1, ahead: 0.05, apart: 300,   // the small step (net_wgsl.mjs, U): own + 2 coarse has to stay under 2 (1 + what is left of a speed after a step) = 3.76, or the cloth builds up
};
const ALONG = [0.8, 0.6, 0.45, 0.3], H = 1 / 480, MOST = 60, EVERY = 4, SLOT = 256, STILL = 0.45, FADE = 0.2, EDGE = 4, SS = 2, W = 2048, HH = 1152, PIECE = 2 ** 21;

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / Math.max(Math.hypot(a[0], a[1], a[2]), 1e-12)), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (t) => { const s = clamp(t, 0, 1); return s * s * (3 - 2 * s); };
const half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e === 0 ? s * m * 2 ** -24 : s * (1 + m / 1024) * 2 ** (e - 15); };
const slices = (ms = 4) => { let t = performance.now(); return async () => { if (performance.now() - t < ms) return; await (globalThis.scheduler?.yield?.() ?? new Promise((ok) => setTimeout(ok, 0))); t = performance.now(); }; };

// job(name, f): does one piece of the making. The page's waits while the camera's move plays, and has the way back wait for a piece begun (vd_hair.mjs, VDH)
export function createStocking({ device, read, range, res, leg, full, weights, clock, set = {}, job = (_, f) => f() }) {
  const K = { ...SET, ...set }, log = (res.zc = { stocking: "net", made: false, freed: false, pulls: [], errors: [], frames: 0 });
  let M = null, early = null, ready = false, closed = false;

  // ---------------------------------------------------------------- everything that needs neither the picture nor the leg: made beside the scene's build
  async function make() {
    const t0 = performance.now(), breathe = slices(), J = JSON.parse(new TextDecoder().decode(await read("net.json"))); let bytes = 0;
    if (closed) throw new Error("VY: closed while it was made");
    // net.bin comes in pieces, and the next one is asked for when the graphics card has the last: this is made while the camera moves, and in one go it held the graphics card
    const TYPE = { float32: Float32Array, float16: Uint16Array, uint32: Uint32Array, uint16: Uint16Array, uint8: Uint8Array }, arr = (n) => J.arrays.find((q) => q.name === n);
    const typed = (n, u) => { const T = TYPE[arr(n).dtype]; return new T(u.buffer, u.byteOffset, u.byteLength / T.BYTES_PER_ELEMENT); };
    const pieces = async (n, take, step = PIECE) => { const a = arr(n); for (let o = 0; o < a.bytes; o += step) { let u = await range("net.bin", a.offset + o, Math.min(step, a.bytes - o)); if (closed) throw new Error("VY: closed while it was made"); if (u.byteOffset % 4) u = u.slice(); if (take(u, o)) await device.queue.onSubmittedWorkDone(); else await breathe(); } };
    const whole = async (n) => { const all = new Uint8Array(arr(n).bytes); await pieces(n, (u, o) => { all.set(u, o); }); return typed(n, all); };
    const { STORAGE, UNIFORM, COPY_DST, COPY_SRC, INDEX } = GPUBufferUsage, T = GPUTextureUsage, { NR, NT, fine: [FR, FC], box: [bx, by, bx1, by1] } = J, NN = NR * NT, bw = bx1 - bx, bh = by1 - by, NC = Math.floor((NR + 1) / 2) * (NT / 2), R1 = Math.floor((NR + 3) / 4), N1 = (R1 * NT) / 4, N2 = (Math.floor((R1 + 3) / 4) * NT) / 16;   // N1, N2: points of the two coarser nets
    const own = []; const buf = (label, size, usage = STORAGE, data = null) => { const b = device.createBuffer({ label: "vy-" + label, size: Math.ceil(size / 16) * 16, usage: usage | COPY_DST }); if (data) device.queue.writeBuffer(b, 0, data); bytes += b.size; own.push(b); return b; };
    const TEXEL = { rgba32float: 16, rgba16float: 8, rg16float: 4, depth32float: 4, rg8uint: 2 };
    const tex = (label, format, size, usage, o = {}) => { const t = device.createTexture({ label: "vy-" + label, format, size, usage, ...o }); bytes += size[0] * size[1] * (size[2] || 1) * TEXEL[format] * (o.sampleCount || 1); own.push(t); return t; };
    const fill = async (t, n, [w, h, d = 1], also = null) => { const row = w * TEXEL[t.format], lay = row * h, many = d > 1 ? Math.max(1, Math.floor(PIECE / lay)) * lay : Math.floor(PIECE / row) * row;   // whole layers, or whole rows of a flat one
      await pieces(n, (u, o) => { if (also) also(typed(n, u), o); device.queue.writeTexture({ texture: t, origin: d > 1 ? [0, 0, o / lay] : [0, o / row, 0] }, u, { bytesPerRow: row, rowsPerImage: h }, d > 1 ? [w, h, u.byteLength / lay] : [w, u.byteLength / row, 1]); return true; }, many); };
    const load = async (n, usage) => { const b = (B[n] = buf(n, arr(n).bytes, usage)); await pieces(n, (u, o) => { device.queue.writeBuffer(b, o, u); return true; }); };
    const B = {}, X = {}, dist = new Uint16Array(arr("sdf").bytes / 8); let x0, n0, st, pick, stop;
    await job("stocking: buffers", async () => {
    [x0, n0, st, pick, stop] = [await whole("x0"), await whole("n0"), await whole("st"), await whole("pick"), await whole("stop")];
    for (const n of ["x0", "pos", "a", "b"]) B[n] = buf(n, NN * 16, STORAGE | COPY_SRC, x0);
    B.st = buf("st", st.byteLength, STORAGE, st); await device.queue.onSubmittedWorkDone();
    for (const n of ["fine", "coef", "pat", "pxmap", "pxval"]) await load(n, STORAGE);
    await load("tri", INDEX);
    for (const [n, s] of [["work", (NN + N1 + N2) * 112], ["grip", NN * 4], ["ghost", NN * 16], ["cells", 65552 * 4], ["links", NN * 40], ["mesh", FR * FC * 80], ["cn", NC * 32], ["ao", NC * 4], ["lifted", 16 + NC * 4], ["r0", bw * bh * 16], ["xp", bw * bh * 16]]) B[n] = buf(n, s, n === "xp" ? STORAGE | COPY_SRC : STORAGE);
    B.uS = buf("u-step", 160, UNIFORM); B.uK = buf("u-steps", SLOT * MOST, UNIFORM); B.uL = buf("u-light", 96, UNIFORM); B.uB = buf("u-over", 160, UNIFORM); B.u = [0, 1, 2].map((i) => buf("u-view" + i, 288, UNIFORM));
    });
    await job("stocking: textures", async () => {
    X.sdf = tex("sdf", "rgba16float", J.dim, T.TEXTURE_BINDING | T.COPY_DST, { dimension: "3d" }); await fill(X.sdf, "sdf", J.dim, (q, o) => { for (let i = 0, k = o / 8; i < q.length; i += 4, k++) dist[k] = q[i + 3]; });
    X.place = tex("place", "rg8uint", J.dim, T.TEXTURE_BINDING | T.COPY_DST, { dimension: "3d" }); await fill(X.place, "place", J.dim);
    const [ah, aw] = arr("alb").shape; X.alb = tex("alb", "rgba16float", [aw, ah], T.TEXTURE_BINDING | T.COPY_DST); await fill(X.alb, "alb", [aw, ah]);
    X.tab = tex("tab", "rgba16float", [378, 230, 25], T.TEXTURE_BINDING | T.STORAGE_BINDING);
    for (const [n, f] of [["still", "rgba32float"], ["beside", "rgba32float"], ["own", "rgba16float"]]) X[n] = tex(n, f, [bw, bh], T.TEXTURE_BINDING | T.STORAGE_BINDING);
    for (const [n, f, s] of [["a4", "rgba16float", 4], ["b4", "rg16float", 4], ["z4", "depth32float", 4], ["a1", "rgba16float", 1], ["b1", "rg16float", 1]]) X[n] = tex(n, f, [bw * SS, bh * SS], T.RENDER_ATTACHMENT | (s === 1 ? T.TEXTURE_BINDING : 0), { sampleCount: s });
    });
    const linear = { magFilter: "linear", minFilter: "linear" }, smp = device.createSampler(linear), round = device.createSampler({ ...linear, addressModeU: "repeat" });
    // what the hand asks of the data on the processor: the distance to her legs, where the points lie and face, which are held still, which one a pixel shows, where her clothes are
    const free = new Uint8Array(NN); for (let i = 0; i < NN; i++) free[i] = st[16 * i + 15]; st = null;

    // the programs
    const V = { u: { buffer: {} }, k: { buffer: { hasDynamicOffset: true, minBindingSize: 128 } }, r: { buffer: { type: "read-only-storage" } }, w: { buffer: { type: "storage" } }, s: { sampler: {} }, t: { texture: {} }, n: { texture: { sampleType: "unfilterable-float" } },
      a: { texture: { viewDimension: "2d-array" } }, m: { texture: { viewDimension: "2d-array", sampleType: "unfilterable-float" } }, 3: { texture: { viewDimension: "3d" } }, i: { texture: { viewDimension: "3d", sampleType: "uint" } }, l: { texture: { viewDimension: "3d", sampleType: "unfilterable-float" } },
      A: { storageTexture: { format: "rgba16float", viewDimension: "2d-array" } }, F: { storageTexture: { format: "rgba32float" } }, O: { storageTexture: { format: "rgba16float" } } };
    const CS = GPUShaderStage.COMPUTE, VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const L = {}; for (const [n, kinds, vis] of [["step", "ukrrwrww3swww", CS], ["light", "urrA", CS], ["still", "urrnnnnnFF", CS], ["shape", "urrrw3siwww", CS], ["draw", "uratntss", VF], ["lay", "unnnnwwrO", CS], ["over", "urlnmnmnmnnnnn", VF]]) L[n] = device.createBindGroupLayout({ label: "vy-" + n, entries: [...kinds].map((q, i) => ({ binding: i, visibility: vis, ...V[q] })) });
    const layout = (n) => device.createPipelineLayout({ label: "vy-" + n, bindGroupLayouts: [L[n]] }), code = (label, c) => device.createShaderModule({ label: "vy_" + label, code: c });
    const cs = (mod, n, entry) => device.createComputePipelineAsync({ label: "vy_" + entry, layout: layout(n), compute: { module: mod, entryPoint: entry } });
    const mS = code("step", WGSL_STEP), mL = code("light", WGSL_LIGHT(J.kpat)), mF = code("still", WGSL_STILL), mM = code("shape", WGSL_SHAPE), mD = code("draw", WGSL_DRAW), mY = code("lay", WGSL_LAY), P = {};
    await job("stocking: programs", () => Promise.all([...["rest", "clear", "insert", "find", "force", "up1", "up2", "step"].map((e) => [mS, "step", e]), [mL, "light", "table"], [mF, "still", "main"], ...["coarse", "shade", "mesh"].map((e) => [mM, "shape", e]), [mY, "lay", "lay"], [mY, "lay", "left"]].map(async ([m, n, e]) => { P[e] = await cs(m, n, e); })
      .concat((async () => { P.draw = await device.createRenderPipelineAsync({ label: "vy_draw", layout: layout("draw"), vertex: { module: mD, entryPoint: "vs" }, fragment: { module: mD, entryPoint: "fs", targets: [{ format: "rgba16float" }, { format: "rg16float" }] }, primitive: { topology: "triangle-list" }, depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" }, multisample: { count: 4 } }); })())));
    if (closed) throw new Error("VY: closed while it was made");
    const view = (r) => (r instanceof GPUBuffer ? { buffer: r } : r instanceof GPUTexture ? r.createView(r.dimension === "3d" ? {} : { dimension: r.depthOrArrayLayers > 1 ? "2d-array" : "2d" }) : r);
    const bind = (n, list) => device.createBindGroup({ label: "vy-" + n, layout: L[n], entries: list.map((r, i) => ({ binding: i, resource: view(r) })) });
    const cloth = (a, b) => bind("step", [B.uS, { buffer: B.uK, size: 128 }, B.st, B.grip, B.pos, a, b, B.ghost, X.sdf, smp, B.cells, B.links, B.work]);
    const G = { step: [cloth(B.a, B.b), cloth(B.b, B.a)], light: bind("light", [B.uL, B.coef, B.pat, X.tab]), lay: B.u.map((u) => bind("lay", [u, X.a1, X.b1, X.still, X.beside, B.r0, B.xp, B.pxmap, X.own])),
      shape: B.u.map((u) => bind("shape", [u, B.pos, B.x0, B.fine, B.mesh, X.sdf, smp, X.place, B.cn, B.ao, B.lifted])), draw: B.u.map((u) => bind("draw", [u, B.mesh, X.tab, X.alb, X.beside, X.own, smp, round])) };

    // the camera in the net's millimetres, and what the programs are told once
    const R = J.R, turn = (d) => [0, 1, 2].map((k) => d[0] * R[0][k] + d[1] * R[1][k] + d[2] * R[2][k]), eye = mul(turn(sub(J.eye, J.K)), 1e3), f = turn(J.f), r = turn(J.r), u = turn(J.u), [cx, cy] = J.centre, b = J.ball;
    const us = new Float32Array(40), un = new Uint32Array(us.buffer); un.set([NR, NT]); us.set([H, Math.exp(-K.damp * H), K.comp, K.letgo, K.ekw, K.hw, K.ekc, K.hc, K.thick, K.cell, K.near, K.moved, ...J.box_lo, 1 / J.vx, ...J.dim, 0], 4); us.set([K.own, K.coarse, K.lies, K.least, K.ahead, K.apart], 32);
    const uv = B.u.map((_, i) => { const v = new Float32Array(72), n = new Uint32Array(v.buffer); v.set([...eye, 0, ...f, J.foc, ...r, 0, ...u, 0, ...J.box_lo, 1 / J.vx, ...J.dim, 0, ...turn(b.right), 0, ...turn(b.up), 0, bx, by, bw, bh]); n.set([FR, FC, NR, NT], 36);
      v.set([J.sign, 1.5, K.skin, SS, ...b.h, b.rows[0], 0, 0, ...b.ring], 40); v.set([0, 0, 0, i < 2 ? 1 : 0, i < 2 ? 0 : 1, i > 0 ? 1 : 0], 64); device.queue.writeBuffer(B.u[i], 0, v); return v; });   // 0: at rest, without the still picture's own light; 1: at rest; 2: now
    device.queue.writeBuffer(B.uS, 0, us);
    const enc = device.createCommandEncoder({ label: "vy-rest" }), cp = enc.beginComputePass({ label: "vy_rest" }); cp.setPipeline(P.rest); cp.setBindGroup(0, G.step[0], [0]); cp.dispatchWorkgroups(Math.ceil(NN / 64)); cp.end(); device.queue.submit([enc.finish()]);
    M = { J, NR, NT, NN, N1, N2, NC, FR, FC, bx, by, bw, bh, B, X, L, P, G, own, bind, code, layout, us, uv, x0, n0, free, pick, stop, dist, eye, f, r, u, cx, cy, tris: arr("tri").bytes / 4, sk: new Float32Array((SLOT / 4) * MOST) }; M.skn = new Uint32Array(M.sk.buffer);
    log.bytes = bytes; log.earlyMs = performance.now() - t0;
  }
  // the rest of it, once the picture's lights and the leg are there; then one drawing at rest, so that the first press finds everything warm
  async function finishMaking() {
    if (ready) return;
    await (early ??= make()); if (ready || closed) return;
    const t0 = performance.now(), F = full(), { L, G, B, X, P } = M, Lg = leg().over, m = M.code("over", WGSL_OVER(Lg.COV_LO, WGSL_VIEW_TRANSFORM));
    await job("stocking: first drawing", async () => {
    G.still = M.bind("still", [B.uL, B.pxmap, B.pxval, ...GROUPS.map((g) => F[g]), X.still, X.beside]);
    await Promise.all(["live", "held"].map(async (e) => { P[e] = await device.createRenderPipelineAsync({ label: "vy_over_" + e, layout: M.layout("over"), vertex: { module: m, entryPoint: "vs" }, fragment: { module: m, entryPoint: e, targets: [{ format: "rgba8unorm" }] }, primitive: { topology: "triangle-list" } }); }));
    M.shown = device.createTexture({ label: "vy-shown", format: "rgba8unorm", size: [W, HH], usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }); M.own.push(M.shown); log.bytes += W * HH * 4;
    const enc = device.createCommandEncoder({ label: "vy-first" }); light(enc); moves(enc, 1); picture(enc, 2); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone();
    });
    S.reset = true; ready = true; log.made = true; log.makeMs = performance.now() - t0;
  }

  // ---------------------------------------------------------------- the passes
  const run = (cp, p, g, x, y = 1, z = 1, off = null) => { cp.setPipeline(M.P[p]); if (off) cp.setBindGroup(0, g, off); else cp.setBindGroup(0, g); cp.dispatchWorkgroups(x, y, z); };   // an `undefined` in the third place is taken a few hundred times and then refused (Chromium 146)
  function moves(enc, n) {   // n small steps, the grid for its layers every fourth
    const cp = enc.beginComputePass({ label: "vy_cloth" }), w = Math.ceil(M.NN / 64);
    for (let i = 0; i < n; i++, S.k++) {
      const g = M.G.step[S.k & 1], at = [i * SLOT];
      if (S.k % EVERY === 0) { run(cp, "clear", g, 1024, 1, 1, at); run(cp, "insert", g, w, 1, 1, at); run(cp, "find", g, w, 1, 1, at); }
      run(cp, "force", g, w, 1, 1, at); run(cp, "up1", g, Math.ceil(M.N1 / 64), 1, 1, at); run(cp, "up2", g, Math.ceil(M.N2 / 64), 1, 1, at); run(cp, "step", g, w, 1, 1, at);
    }
    cp.end();
  }
  function shape(enc, i) {
    enc.clearBuffer(M.B.lifted, 0, 16);
    const cp = enc.beginComputePass({ label: "vy_shape" }), g = M.G.shape[i], c = Math.ceil(M.NC / 64);
    run(cp, "coarse", g, c); run(cp, "shade", g, c); run(cp, "mesh", g, Math.ceil((M.FR * M.FC) / 64)); cp.end();
  }
  function drawn(enc, i) {
    const X = M.X, at = (t, to) => ({ view: t.createView(), resolveTarget: to.createView(), loadOp: "clear", storeOp: "discard", clearValue: [0, 0, 0, 0] });
    const rp = enc.beginRenderPass({ label: "vy_draw", colorAttachments: [at(X.a4, X.a1), at(X.b4, X.b1)], depthStencilAttachment: { view: X.z4.createView(), depthLoadOp: "clear", depthStoreOp: "discard", depthClearValue: 1 } });
    rp.setPipeline(M.P.draw); rp.setBindGroup(0, M.G.draw[i]); rp.setIndexBuffer(M.B.tri, "uint32"); rp.drawIndexed(M.tris); rp.end();
  }
  const lay = (enc, i, what = "lay") => { const cp = enc.beginComputePass({ label: "vy_" + what }); run(cp, what, M.G.lay[i], Math.ceil(M.bw / 8), Math.ceil(M.bh / 8)); cp.end(); };
  const picture = (enc, i) => { shape(enc, i); drawn(enc, i); lay(enc, i); };
  // the light of the moment: the table mixed from the five lights, the still picture's part, and the cloth's own drawing at rest in it
  let lit = "";
  function light(enc) {
    const c = weights(), key = Array.from(c).join(); if (key === lit) return; lit = key;
    const v = new Float32Array(24), n = new Int32Array(v.buffer); for (let g = 0; g < 5; g++) v.set([c[3 * g], c[3 * g + 1], c[3 * g + 2]], 4 * g); n.set([M.bx, M.by, M.bw, M.bh], 20); device.queue.writeBuffer(M.B.uL, 0, v);
    const cp = enc.beginComputePass({ label: "vy_light" }); run(cp, "table", M.G.light, 18, 23, 25); run(cp, "main", M.G.still, Math.ceil(M.bw / 8), Math.ceil(M.bh / 8)); cp.end();
    shape(enc, 0); drawn(enc, 0); lay(enc, 0, "left"); drawn(enc, 1); lay(enc, 1); log.lights = (log.lights || 0) + 1;
  }

  // ---------------------------------------------------------------- the hand
  const S = { on: false, held: false, reset: false, k: 0, j: 0, n: 0, lag: 0, last: null, lost: 0, t: 0, since: 0, back: Infinity, drawn: false };   // t: seconds held, since: since it was let go, back: since the hold before was let go; k, j: small steps of this pull, of all pulls
  const X0 = (i) => [M.x0[4 * i], M.x0[4 * i + 1], M.x0[4 * i + 2]], N0 = (i) => [M.n0[3 * i], M.n0[3 * i + 1], M.n0[3 * i + 2]];
  const ray = (x, y) => add(M.f, add(mul(M.r, (x - M.cx) / M.J.foc), mul(M.u, -(y - M.cy) / M.J.foc)));   // a pixel's way into the room, one mm of depth
  const pixel = (p) => { const d = sub(p, M.eye), z = dot(d, M.f); return [M.cx + (M.J.foc * dot(d, M.r)) / z, M.cy - (M.J.foc * dot(d, M.u)) / z, z]; };
  function field(p) {   // how far a place is from her legs (mm)
    const { dim, box_lo: lo, vx } = M.J, q = [0, 1, 2].map((a) => clamp((p[a] - lo[a]) / vx, 0, dim[a] - 1.001)), b = q.map(Math.floor), f = q.map((v, a) => v - b[a]); let o = 0;
    for (let c = 0; c < 8; c++) { const i = c & 1, j = (c >> 1) & 1, k = c >> 2; o += (i ? f[0] : 1 - f[0]) * (j ? f[1] : 1 - f[1]) * (k ? f[2] : 1 - f[2]) * half(M.dist[b[0] + i + dim[0] * (b[1] + j + dim[1] * (b[2] + k))]); }
    return o;
  }
  function nodeAt(x, y) {   // the point of the cloth a pixel shows, or the nearest one shown within EDGE pixels
    const i = Math.floor(x) - M.bx, j = Math.floor(y) - M.by; let best = -1, d = EDGE * EDGE + 1;
    for (let b = -EDGE; b <= EDGE; b++) for (let a = -EDGE; a <= EDGE; a++) { const q = a * a + b * b, u = i + a, v = j + b; if (q < d && u >= 0 && v >= 0 && u < M.bw && v < M.bh && M.pick[v * M.bw + u] !== 0xffff) { d = q; best = M.pick[v * M.bw + u]; } }
    return best;
  }
  const grips = { pick: (x, y) => { const node = nodeAt(x, y); return node < 0 ? null : { node, x, y }; } };
  function press(x, y) {
    const node = nodeAt(x, y); if (node < 0) return false;
    const { NT, NN } = M, G = X0(node), row = Math.floor(node / NT) * NT, col = node % NT, near = (i, p, r) => (M.x0[4 * i] - p[0]) ** 2 + (M.x0[4 * i + 1] - p[1]) ** 2 + (M.x0[4 * i + 2] - p[2]) ** 2 < r * r;
    let n = [0, 0, 0]; for (let i = 0; i < NN; i++) if (M.free[i] & 1 && near(i, G, 9)) n = add(n, N0(i)); n = unit(n);
    let a = sub(X0(row + ((col + 3) % NT)), X0(row + ((col + NT - 3) % NT))); a = unit(sub(a, mul(n, dot(a, n))));
    const closest = (p) => { let k = -1, d = Infinity; for (let i = 0; i < NN; i++) if ((M.free[i] & 3) === 1) { const q = (M.x0[4 * i] - p[0]) ** 2 + (M.x0[4 * i + 1] - p[1]) ** 2 + (M.x0[4 * i + 2] - p[2]) ** 2; if (q < d) { d = q; k = i; } } return X0(k); };
    const P1 = closest(add(G, mul(a, -K.padd))), P2 = closest(add(G, mul(a, K.padd))), grip = new Uint32Array(NN); let held = 0;
    for (let i = 0; i < NN; i++) if ((M.free[i] & 3) === 1) { if (near(i, P1, K.padr)) grip[i] = 1; else if (near(i, P2, K.padr)) grip[i] = 2; if (grip[i]) held++; }
    device.queue.writeBuffer(M.B.grip, 0, grip); M.us.set([...P1, K.mus, ...P2, K.muk], 24); device.queue.writeBuffer(M.B.uS, 0, M.us);
    S.back = !S.on ? Infinity : S.held ? 0 : S.since; if (!S.on) Object.assign(S, { reset: true, k: 0, n: 0, lag: 0, last: clock(), lost: 0, ticks: 0, steps: 0 });
    Object.assign(S, { on: true, held: true, fresh: 1, t: 0, since: 0, had: 0, up: false, node, G, nm: n, a, b: cross(n, a), P1, P2, held0: held, at: [x, y], to: [x, y], from: [x, y], gp: pixel(G), q: 0 });
    S.hand = S.gp.slice(0, 2); S.leash = ((K.keep + (K.slip * 1e3) / K.hand) * M.J.foc) / S.gp[2]; S.room = Math.min(K.room, clothes(...S.hand)[0]); S.pads = pads(0, S.hand, 0); return true;
  }
  // how far a place of the picture is from her clothes and boot (pixels, inside them less than nought), and which way leads out
  function clothes(x, y) {
    const at = (a, b) => { const u = clamp(a - M.bx - 0.5, 0, M.bw - 1.001), v = clamp(b - M.by - 0.5, 0, M.bh - 1.001), i = Math.floor(u), j = Math.floor(v), e = u - i, h = v - j, k = j * M.bw + i, D = M.stop; return (1 - h) * ((1 - e) * D[k] + e * D[k + 1]) + h * ((1 - e) * D[k + M.bw] + e * D[k + M.bw + 1]); };
    const gx = at(x + 1.5, y) - at(x - 1.5, y), gy = at(x, y + 1.5) - at(x, y - 1.5), l = Math.max(Math.hypot(gx, gy), 1e-6); return [at(x, y), gx / l, gy / l];
  }
  // the hand's way in the picture towards the pointer, a pixel at a time and `most` of them: at the edge of her clothes and boot it stops, and slides along it where the pull is slanted enough
  function go([x, y], [tx, ty], most) {
    for (; most > 0; most--) {
      const l = Math.hypot(tx - x, ty - y); if (l < 1e-3) break;
      const step = Math.min(1, l, most), wx = (tx - x) / l, wy = (ty - y) / l; let nx = x + wx * step, ny = y + wy * step; const [d, ox, oy] = clothes(nx, ny), into = -(wx * ox + wy * oy);
      if (d < S.room && into > 0) {
        const ax = wx + into * ox, ay = wy + into * oy, along = Math.hypot(ax, ay), s = (step * Math.max(0, along - K.rub * into)) / Math.max(along, 1e-6), up = Math.min(step * into, Math.max(0, clothes(x, y)[0] - S.room));
        nx = x + ax * s - ox * up; ny = y + ay * s - oy * up;
        for (let k = 0; k < 2; k++) { const [e, px, py] = clothes(nx, ny); if (e < S.room) { nx += px * (S.room - e); ny += py * (S.room - e); } }
        if (Math.hypot(nx - x, ny - y) < 2e-3 || clothes(nx, ny)[0] < S.room - 0.25) break;   // it holds still, or it is a corner
      }
      x = nx; y = ny;
    }
    return [x, y];
  }
  // the two fingertips at a moment of the hold, the hand at a place of the picture: places and turns
  function pads(t, [x, y], dt) {
    const s = ease(t / K.close), need = 0.95 * K.lift * s, over = (px, py) => {   // over her legs: towards the camera to the first place clear of both
      const C = add(add(M.eye, mul(ray(px, py), S.gp[2])), mul(S.nm, K.lift * s)), way = unit(sub(M.eye, C)); let q = 0;
      for (let i = 0; i < 90 && q < 150; i++) { const d = need - field(add(C, mul(way, q))); if (d <= 0) break; q += Math.max(0.5, d); }
      return [C, way, q];
    };
    let [C, way, q] = over(x, y);
    for (const e of ALONG) q = Math.max(q, Math.min(150, over(S.gp[0] + (x - S.gp[0]) * e, S.gp[1] + (y - S.gp[1]) * e)[2] / e));   // and so far that the straight way there from where the cloth was taken is clear of them too: the cloth is drawn over her legs, not against them
    S.q += clamp(q - S.q, -600 * dt, 1000 * dt);
    const c = add(C, mul(way, S.q)), at = (P, side) => mix(add(P, sub(c, S.G)), add(c, mul(S.a, (side * K.gap) / 2)), s), rot = (deg) => { const h = (deg * Math.PI) / 360; return [...mul(S.b, Math.sin(h)), Math.cos(h)]; };
    return [at(S.P1, -1), rot(-K.turn * s), at(S.P2, 1), rot(K.turn * s)];
  }
  // what the next n small steps are told: the fingers every fourth step and straight between, the hold, the friction, the way home
  const homeward = (t) => 1 - Math.exp(-K.home * ease((t - 0.04) / 0.35) * H);
  function plan(n) {
    const v = M.sk, kg = K.hand / S.held0, most = (K.slip * 1e3) / S.held0, fast = homeward(1), at = (e) => { const d = [0, 1].map((k) => S.at[k] + (S.to[k] - S.at[k]) * e - S.from[k]), s = Math.min(1, S.leash / Math.max(Math.hypot(...d), 1e-6)); return [S.gp[0] + d[0] * s, S.gp[1] + d[1] * s]; };
    for (let i = 0; i < n; i += EVERY) {
      const m = Math.min(EVERY, n - i), was = S.pads; if (S.held) { const a = at(i / n), b = at((i + m) / n); S.hand = go(S.hand, b, Math.hypot(b[0] - a[0], b[1] - a[1]) + K.catch * m * H); S.pads = pads(S.t + m * H, S.hand, m * H); }
      const moved = mul(add(sub(S.pads[0], was[0]), sub(S.pads[2], was[2])), 0.5 / m);
      for (let j = 0; j < m; j++) {
        const e = (j + 1) / m, p = was.map((q, k) => (k & 1 ? unit4(mix(q, S.pads[k], e)) : mix(q, S.pads[k], e))); const o = (i + j) * (SLOT / 4); let hold = 1, slide = 1, home = 0, far = K.far + (K.slip * 1e3) / K.hand, on = 1, back = 0;
        if (S.held) { S.t += H; hold = S.had = Math.min(1, S.t / 0.06); }
        else { S.since += H; const open = Math.exp(-S.since / K.open); hold = S.had * open; far *= open; slide = Math.exp(-S.since / K.letgo); home = homeward(S.since); on = S.since < 5 * K.open ? 2 : 0; }   // fingers that open reach less and less far
        if (S.back < STILL + FADE) { S.back += H; back = homeward(S.back) * (1 - ease((S.back - STILL) / FADE)); }
        v.set([...p[0], kg * hold, ...p[1], ...p[2], most * hold, ...p[3], slide, home, far, back, on, S.fresh, fast, 0, ...moved, S.held ? S.held0 : 0], o); M.skn[o + 28] = ++S.j; S.fresh = 0;
      }
    }
    S.at = S.to; device.queue.writeBuffer(M.B.uK, 0, v, 0, n * (SLOT / 4));
  }
  const unit4 = (q) => { const l = Math.hypot(...q); return q.map((v) => v / l); };
  const end = () => { log.pulls.push({ node: S.node, held: +S.t.toFixed(3), pictures: S.ticks, steps: S.steps, lost: +S.lost.toFixed(3) }); Object.assign(S, { on: false, held: false, last: null, drawn: false }); };

  return {
    spec: { items: [], mode: "net", text: "feed" },
    get active() { return S.on; },
    get fabricAwake() { return S.on; },
    get grips() { return ready ? grips : null; },   // what a press asks: the point of the cloth a pixel shows (90 % of what is seen of it; the rest is within 8 mm of her clothes and boot)
    prepareEarly() { early = make(); early.catch(() => {}); },   // looked at again when it is awaited
    prime: finishMaking, prepare: finishMaking,
    wantsImg: () => false, legF: (p) => p,
    async step() {   // once a tick, before the pointer's news of it: how many small steps this picture takes
      S.n = 0; if (!S.on) return;
      const now = clock(), all = S.lag + Math.max(0, now - S.last) / 1000 / H, n = Math.floor(all); S.last = now; S.lag = all - n; S.n = Math.min(MOST, n); S.lost += (n - S.n) * H;   // a picture that took longer than an eighth of a second: the rest of it does not count
      if (!S.held && S.since >= STILL + FADE) end();
    },
    async feedMsg(m) {
      if (m.type === "down") { if (!ready || !press(m.sample.x, m.sample.y)) log.errors.push("VY: a press found no cloth"); return; }
      if (S.on && S.held) { S.to = [m.sample.x, m.sample.y]; S.up = !m.sample.down; }
    },
    draw() {
      if (!S.on) return;
      const enc = device.createCommandEncoder({ label: "vy-net" }), { B, uv, NN } = M;
      if (S.reset) { for (const b of [B.pos, B.a, B.b]) enc.copyBufferToBuffer(B.x0, 0, b, 0, NN * 16); S.reset = false; }
      light(enc);
      if (S.n) { plan(S.n); moves(enc, S.n); S.steps += S.n; }
      if (S.up) { S.held = false; S.up = false; S.since = 0; }   // let go: from the next picture on
      uv[2][68] = 1 - ease((S.since - STILL) / FADE); device.queue.writeBuffer(B.u[2], 0, uv[2]);   // the last hair's breadth home is only drawn
      picture(enc, 2); device.queue.submit([enc.finish()]); S.drawn = true; S.ticks++;
    },
    // the change laid over the picture the leg's page shows; what comes back is what is shown
    encode(enc, c15, cur, path) {
      if (!S.on || !S.drawn) return cur;
      const o = leg().over, { B, bx, by, bw, bh, shown } = M, [cx0, cy0, cx1, cy1] = o.clockCrop || [0, 0, 0, 0], F = full();
      if (path === "held" && !o.kept && !o.linHold) throw new Error("VY: the held picture's own light is not kept");
      for (const [x0, y0, x1, y1] of [[0, 0, W, cy0], [0, cy0, cx0, cy1], [cx1, cy0, W, cy1], [0, cy1, W, HH]]) if (x1 > x0 && y1 > y0) enc.copyTextureToTexture({ texture: cur, origin: [x0, y0] }, { texture: shown, origin: [x0, y0] }, [x1 - x0, y1 - y0]);   // but the clock's part, which the clock draws itself
      const v = new Float32Array(40), n = new Int32Array(v.buffer); for (let g = 0; g < 5; g++) v.set([c15[3 * g], c15[3 * g + 1], c15[3 * g + 2]], 4 * g); v.set([o.lo, o.hi, o.N, 0], 20);
      n.set([...o.region, bx, by, bw, bh, o.at[0], o.at[1], 0, 0, o.rib ? 1 : 0, o.stepFour ? 1 : 0, o.kept ? 1 : 0, 0], 24); device.queue.writeBuffer(B.uB, 0, v);
      const list = [B.uB, B.xp, o.lut, o.T.lin, o.T.reg, o.T.accU, o.rib || o.none5, o.linHold || o.none, o.kept || o.none5, ...GROUPS.map((g) => F[g])]; if (!M.over || list.some((t, i) => t !== M.over.list[i])) M.over = { list, bg: M.bind("over", list) };
      const rp = enc.beginRenderPass({ label: "vy_over", colorAttachments: [{ view: shown.createView(), loadOp: "load", storeOp: "store" }] }); rp.setPipeline(M.P[path]); rp.setBindGroup(0, M.over.bg); rp.setScissorRect(bx, by, bw, bh); rp.draw(3); rp.end();
      return shown;
    },
    async after(row) { log.frames++; row.zc = { on: S.on, held: S.held, steps: S.n, t: +S.t.toFixed(4), since: +S.since.toFixed(4), lost: S.lost }; },
    async finish() {
      closed = true; if (early) await early.catch(() => {}); if (!M) return;
      await device.queue.onSubmittedWorkDone(); for (const o of M.own) o.destroy(); M = null; ready = false; log.freed = true;
    },
    peek: () => ({ M, S, K, light, picture }),   // for the checks
  };
}
