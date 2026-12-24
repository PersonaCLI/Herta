import {stageBuffer,trackMove} from "/live/vd_stage/scene_codec.mjs";
function openStreams(runner,proof=false,WorkerType=Worker){
  const workers=new Set(), pending=new Map(), stats={}, tasks=[];
  let stopped=false,failure;
  function finish(error){
    if(stopped)return;
    stopped=true;
    failure=error;
    for(const worker of workers)worker.terminate();
    workers.clear();
    for(const p of pending.values())p.reject(error);
    pending.clear();
  }
  function stream(group,names){
    const worker=new WorkerType("/live/vd_stage/entry_decode.mjs",{type:"module"});
    workers.add(worker);
    const left=new Set(names);
    for(const name of [...names,group+"Done"]){
      let resolve,reject;
      const value=new Promise((yes,no)=>{resolve=yes;reject=no;});
      value.catch(()=>{}); // a join below propagates a worker failure
      const slot={resolve,reject,value};
      pending.set(name,slot);
      if(name===group+"Done")tasks.push(value);
    }
    const fail=e=>finish(new Error("Preparing "+group+": "+String(e)));
    worker.onerror=e=>fail(e.message||"worker error");
    worker.onmessageerror=()=>fail("invalid worker message");
    worker.onmessage=({data})=>{
      if(stopped)return;
      if(data.error)return fail(data.error);
      if(data.done){
        if(left.size)return fail("incomplete output");
        stats[group]=data.stats;
        pending.get(group+"Done").resolve(true);
        pending.delete(group+"Done");
        workers.delete(worker);
        worker.terminate();
        return;
      }
      if(!left.delete(data.name))return fail("unexpected packet "+data.name);
      const p=pending.get(data.name);
      p.resolve(data.value);
    };
    const port=runner.channel("entry_"+group);
    try{worker.postMessage({port,group,proof},[port]);}catch(e){port.close();throw e;}
  }
  try{
    stream("groom",["geometry","bricks"]);
    stream("collision",["prest","collision"]);
  }catch(e){finish(e);throw e;}
  return {
    take:async name=>{
      if(failure)throw failure;
      const p=pending.get(name);
      if(!p||p.claimed)throw Error("Startup packet unavailable: "+name);
      p.claimed=true;
      const v=await p.value;
      pending.delete(name);
      return v;
    },
    async end(){
      await Promise.all(tasks);
      if(pending.size)throw Error("Unconsumed startup inputs");
      finish();
      return stats;
    },
    close:()=>finish(Error("Live view closed during startup"))
  };
}
function onceReady(start,early){
  let work=early ? start() : null, used=false;
  work?.catch(()=>{});
  return ()=>{
    if(used)throw Error("Startup job was already consumed");
    used=true;
    const result=work;
    work=null;
    return result??start();
  };
}
import { roomPlates, clockLayers, carriedLayers } from "./scene_codec.mjs";
import { createStocking } from "../vy_net/net.mjs";   // VY
import { SHADOW } from "/live/vw_hairs/tail_mend.mjs";   // VW
// THE LIVE MODULE of the room: her desk one can touch. room.mjs (the app's page) and vd_page.mjs (the study's) call it: the set-up (vdMain),
// then the loop (runSleep) until the page stops it.
// VX (2026-12-23): the ponytail of 0.2.0 is out of this module with everything only it used: its solver's worker, the skin and the hold
// passes, the contact rule with its place guard, their measures, and the study's other modes (rec, flick, prof, measure, legstill, clk ...),
// all of which stepped it. The module as it was, with the long history of its parts, is vw_hairs/code.
//
// Every frame is one of three:
//   AWAKE    the hair moves, or has just stopped: hair, ribbons and their light are made and drawn
//   STILL    the hair lies where it is, away from its place, and nothing near it moves: the drawn picture is held; drawn again only when the
//            day's weights, her leg, the clock's hands, a thing on the desk or a pull of the stocking change it
//   ASLEEP   the hair is home, to the bit: the picture of frame 0 is held, relit when the day's weights change
//
// The letters in the comments name the study's units: VB the live loop, VC the window, VD the staged start, VI the reader, VJ the room, VK the
// graphics' limits, VU and VV the mends and the faster start, VW the hair (vw_hairs/), VX this one (vx_one/); FA .. HB, TB the still hair and its
// drawing, LC its light, RB and WA the ribbons' picture and the day's weights, RD the ribbons as cloth, QA and QB the levels, SC and SD the things on the desk, WB .. WD
// the clock, XC and ZC her leg and the stocking, PB and UB the finger. RTX = the big GPU of the PC the engine was made on, 780M its small one.
//
// PARAMETERS (all strings; the page gives them, the app's from room-config.ts and the bundle's manifest):
//   mode=live (nothing else)   tail=hairs (nothing else; may be left out)   level=A   props=1   rib=1   leg=swing:<frame>:<cycles>   tod=HH:MM:SS
//   todrate=0   lamp=auto   last=<frame>   strandsmod=<the drawing's module>   fac, shade, light=<files of the ribbons and the hair's light>
//   ticks=clock | <file>, events=dom | <file>   the page's clock and its pointer, or a recorded session: frame p at the file's ms[p]
//   fabric=step|live   stocking=0 (no pull can be made)   sleeptick=<ms> (the wait between two ticks with nothing to do)   vbendms=<ms>
//   lean=1             set-up data that nothing reads again is let go at once; with it the steps of the set-up run beside each other (concurrent=0: not)
//   stream, prime, held, history, overlap, late, weighted = 1     the faster loop (A1); overlapcloth, earlyfabric, wakeprime, holdstart = 0 switch theirs off
//   vbread=0           no picture is read back; without it every frame's sha256 is in sleep_rows.json, and png=, vid=a-b, legcrop=a-b save pictures
//   marks=0|1|2        the set-up's marks (2: with a drain of the queue before each)   pack=save (the still pictures written out)
//   checkprep=1, verifyfield=1    the prepared data are checked against their sums
//   vbchunk=<n>, vjlogcap=<n>     the logs leave the page every n frames; the lists are cut back to n
//   stillsw=<frame>, stilldraw=always, stillcheck=1, vbcov=, dayhold=1, dstat=1, scdiag=1, gpuby=1, scbox=1    for the checks
//   t_<name>=<value>   the hair's own numbers (vw_hairs/tail_hairs.mjs); c_<name>=<value> the ribbons'
import { createLutTexture, GROUPS, WGSL_VIEW_TRANSFORM } from "/live/gpu/frame_pass.mjs";   // WA: WGSL_VIEW_TRANSFORM (the held pictures' remake)
import { rowAt, lampDefault, weights15, presetWeights, lerp15, toMin, WA_TOD_VERSION } from "/live/wa_weights/wa_tod.mjs";   // WA
import { cameraA1, cameraUniform } from "/live/gpu/camera.mjs";
import { createStillShadow, STILL_VERSION } from "/live/wa_weights/still_wa.mjs";   // WA: its copy; QB: the copy with the half-resolution switch (gh, off by default)
import { createField } from "/live/vx_one/field.mjs";   // VX: the still shapes' distances, for the ribbons and the hair
import { createTie, clothFromRest, clothFrame } from "/live/vx_one/ribbons.mjs";   // VX: the bow's tie and the ribbons' place in the frame
import { createCloth, CLOTH_VERSION } from "/live/vd_stage/vd_cloth_async.mjs";   // RD: the ribbons as cloth
import { fieldNodes } from "/live/vd_stage/field_codec.mjs";
import { createTail, warm as warmTail } from "/live/vw_hairs/tail_hairs.mjs";   // VW: her ponytail
const makeReader = (device) => async (buf, size, offset = 0) => {   // a GPU buffer read back
  const rb = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const enc = device.createCommandEncoder();
  enc.copyBufferToBuffer(buf, offset, rb, 0, size);
  device.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const out = new Uint8Array(rb.getMappedRange()).slice();
  rb.unmap(); rb.destroy();
  return out;
};
// the pushing finger's worker (vx_one/hand_worker.mjs), started with the set-up; it answers in the order it is asked
function startHand(logcap) {
  const w = new Worker("/live/vx_one/hand_worker.mjs", { type: "module" }), asked = [], mark = (name) => VDS.marks.push({ name, t: +performance.now().toFixed(2), heap: null, total: null });
  let failed = null;
  const fail = (e) => { failed = e; for (const q of asked.splice(0)) q.no(e); };
  w.onmessage = ({ data }) => { if (data.type === "error") fail(new Error(data.error)); else asked.shift()?.ok(data); };
  w.onerror = (e) => fail(new Error("worker error: " + e.message));
  const call = (msg, tr) => new Promise((ok, no) => { if (failed) { no(failed); return; } asked.push({ ok, no }); w.postMessage(msg, tr || []); });
  const reader = window.runner.channel("hand");   // its own port to the data worker, in its first message
  mark("early worker asked");
  const ready = call({ cmd: "init", reader, logcap }, [reader]).then((r) => { mark("early worker ready"); return r; });
  ready.catch(() => {});   // a failure is thrown where the loop awaits it
  return { ready, frameX: (fingerBase) => call({ cmd: "frame", fingerBase }), samples: (o) => call({ cmd: "samples", ...o }), near: (k) => call({ cmd: "near", k }), caplog: () => call({ cmd: "caplog" }), terminate: () => w.terminate() };
}
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";
import { createLightModel, LIGHT_VERSION } from "/live/lc_hair/light_perf.mjs";   // LC: the light copy   // RB: GB's model, its bake textures returned
import { makeRib, applyShade } from "/live/wa_weights/part_wa.mjs";   // WA: its copy (rib_wa); RB; RC: rc_part.mjs; LB: lb_part.mjs; QB: its copy
import { createClock, parseClock, CLOCK_VERSION } from "/live/wc_day/wc_clock_gpu.mjs";   // WB; WC: its copy (the time per frame)
import { wcDay, hhmmss, WC_TOD_VERSION } from "/live/wc_day/wc_tod.mjs";   // WC
import { createLeg, parseLeg, LEG_VERSION } from "/live/pb_touch/pb_leg_gpu.mjs";
import { createSCProps, SC_VERSION } from "/live/sd_look/sd_props_gpu.mjs";   // SC: the four things' drawing   // SD: the copy (was /live/sc_props/sc_props_gpu.mjs)
import { createFeed } from "/live/va_feed/va_feed.mjs";   // VB: VA's feed, where it is
import { pickThing } from "/live/va_feed/va_pick.mjs";   // APP (2026-12-19): the feed's own pick, asked for the pointer's shape (vbLive.hover)
import { createLiveMotion } from "/live/vc_window/vc_step.mjs";   // VB: the props stepped by the feed's ops   // VC: vc_window/vc_step.mjs (was /live/vb_live/vb_step.mjs; without vcwin the same code)
import { gripPixels } from "/live/zd_knit/zd_pointer.mjs";   // VB: the grips' pixels (the feed's world.grips), as va_run.mjs makes them
import { withNodeMath } from "/live/sc_props/sc_libm.mjs";   // VB
let VB_LIVE = null;   // VB: the live loop's state
let LEG = null, XC_KEPT = null, XC_COVLO = null;   // XC: the leg (null: leg=0), WA's kept rest groups when the weights change, the compose's COV_LO
// ZC: THE PULL (LEGWEAR_PLAN.md ZC step 3). --param pull=<track>@<frame>[,...] (a case of zd_knit/tracks.json, or zc_page/tracks/<name>.json:
// {pose, track, stills}), --param pullmode=step|live (step if absent). Without pull: ZCP = null and nothing below is called (XH's page).
// Everything of the pull (the worker, ZH's module, the box's group buffer, ZF's index and static data, the box layer's pipelines and
// textures) is made when the first pointer goes down; it is kept to the run's end and freed there (res.zc.made, res.zc.freed).
// Per frame: step(p) (the worker's frame, before the leg's pose is read: the leg holds its pose while the fabric is held), legF(p) (the
// leg's own frame: p less the frames it waited), draw() (the module's frame, inside the page's timed frame), encode() (the box layer:
// the texture the leg's page shows copied into the pull's own, the mask's pixels written; before the clock), after() (the checks).
let ZCP = null;
let SCP = null, SCM = null, SC_TOD = null, SC_BOXES = null;   // SC: the props' drawing (sc_props_gpu.mjs), their motion (sc_step.mjs), the day's table (the switch's default)
import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const ZC_TL = VF.live;   // VF: the folder comes from vf_roots.mjs (was the literal path of tail_live on the build PC)
const ZC_BOX = [1174, 816, 1348, 996], ZC_REG = [1158, 800, 1364, 1012];   // ZC: the stocking's box (D_BOX) and the group buffer's region (the box grown 16 px, as ZH's)
let ZC_SEEN = ZC_BOX;   // VY: the box in use
const ZC_STILLS = { W1: [15, 60], W4: [12], W2: [60], W3: [60], W9: [60], W10: [40], W7: [60] };   // ZC: the stills, frames counted from the pointer going down
function zcMake(ctx, { device, R, res, spec, read8 }) {   // ZC: the controller; it makes nothing until the first down
  const now = () => performance.now();
  const sum = { made: false, madeAtFrame: null, makeMs: null, freed: false, pulls: [], errors: [], frames: 0 };
  res.zc = { spec, box: ZC_BOX, region: ZC_REG, ...sum };
  let M = null, poseName = null, act = null, waited = 0, k = 0, fr = null, rbuf = null;
  const rw = ZC_REG[2] - ZC_REG[0], rh = ZC_REG[3] - ZC_REG[1];
  const bw = ZC_BOX[2] - ZC_BOX[0], bh = ZC_BOX[3] - ZC_BOX[1];
  const vbRead = async (p) => (VB_LIVE && p.startsWith(ZC_TL + "/") ? window.runner.read("/live/" + p.slice(ZC_TL.length + 1)) : window.runner.read(p));   // VB: mode live reads the pull's data by the page's own path   // VI: through the reader (was fetch("/live/" + ...))
  const readJson = async (p) => JSON.parse(new TextDecoder().decode(await vbRead(p)));   // VB: vbRead (was window.runner.read)
  const u8copy = (u) => { const c = new Uint8Array(u.byteLength); c.set(u); return c; };
  const u8 = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

  let task=null, prepared=null, starting=null, closed=false;
  async function start(before) {
    const t0 = now();
    const { createZgDraw } = await import("/live/zh_pull/zh_draw_gpu.mjs");
    const { arraysFrom } = await import("/live/zf_pose/zf_posedata.mjs");
    const index = await readJson(`${ZC_TL}/zf_pose/pose/index.json`);
    const tracks = await readJson(`${ZC_TL}/zd_knit/tracks.json`);
    const tethers = await readJson(`${ZC_TL}/zd_knit/tethers.json`);
    const facts = await readJson(`${ZC_TL}/zg_draw/checks/facts.json`);
    const nV = index.static.scalars.nV;
    const staticBin = u8copy(await vbRead(`${ZC_TL}/zf_pose/pose/static.bin`)).buffer;   // VB: vbRead
    const faces = Uint32Array.from(arraysFrom(staticBin, index.static.arrays.filter((a) => a.name === "Fl")).Fl);
    const restPs = arraysFrom(u8copy(await vbRead(`${ZC_TL}/zf_pose/pose/${index.poses.rest.file}`)).buffer,   /* VB: vbRead */ index.poses.rest.arrays.filter((a) => a.name === "X0"));
    const XrefRest = Float64Array.from(restPs.X0);
    if(closed)throw Error("Fabric closed during startup");
    const worker = starting = new Worker("/live/zh_pull/worker_perf.mjs", { type: "module" });
    const W = { received: 0, posted: 0, waiters: [], mapWaiters: new Map(), mapId: 0, liveSink: null, errors: [] };

    let failed;
    worker.onerror=worker.onmessageerror=e=>{
      failed=new Error("Fabric: "+String(e.message||e));
      W.errors.push(failed.message);
      for(const reply of W.waiters.splice(0))reply(Promise.reject(failed));
      for(const reply of W.mapWaiters.values())reply({out:Promise.reject(failed)});
      W.mapWaiters.clear();
    };
    worker.onmessage = (e) => {
      W.received++;
      const m = e.data;
      if (m.type === "map") { const r = W.mapWaiters.get(m.id); W.mapWaiters.delete(m.id); r(m); return; }
      if (W.liveSink && m.type === "state") { W.liveSink(m); return; }
      const w = W.waiters.shift();
      if (w) w(m); else W.errors.push(`unexpected ${m.type}`);
    };
    const post = (msg, transfer = []) => { W.posted++; worker.postMessage(msg, transfer); };
    const call = (msg, transfer = []) => new Promise((r) => { if(failed)throw failed; W.waiters.push(r); post(msg, transfer); });
    const mapCall = (type) => (src, Wd, Hd) => new Promise((r) => { if(failed)throw failed; const id = ++W.mapId; W.mapWaiters.set(id, (m) => r(m.out)); post({ type, id, src: src.slice(), W: Wd, H: Hd }); });
    const sOk = await call({ type: "static", index, staticBin: staticBin.slice(0), tethers, XrefRest });
    if (sOk.type !== "static_ok") throw new Error("ZC: static " + sOk.type);

    if(before){
      prepared=await workerPose({index,arraysFrom,call},"rest");
      if(ctx.params.warm==="1")await primeSteps(call);
      res.zc.earlyMs=now()-t0;
    }
    return {index,tracks,facts,nV,faces,arraysFrom,worker,W,post,call,mapCall,createZgDraw,sOk,t0};
  }
  async function make(p) {
    const {index,tracks,facts,nV,faces,arraysFrom,worker,W,post,call,mapCall,createZgDraw,sOk,t0}=await (task?task():start(false));
    task=null;
    if(closed)throw Error("Fabric closed before material");
    const zh = await createZgDraw(device, {   /* VK: async (VK1) */ label: "zc", maps: { safeOf: mapCall("safe_of"), outsideOf: mapCall("outside_of") } });
    const zbuf = device.createBuffer({ size: rh * rw * 15 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: "zc-zbuf" });
    const box = await LEG.makeBox({ box: ZC_BOX, region: ZC_REG });
    M = { index, tracks, facts, nV, faces, arraysFrom, worker, W, post, call, zh, zbuf, box };
    Object.assign(res.zc, { made: true, madeAtFrame: p, makeMs: now() - t0, staticMs: sOk.ms });
    ctx.log(`[zc] made at ${p}: ${(now() - t0).toFixed(1)} ms`);
  }

  async function primeSteps(call){
    const w=await call({type:"warm"});
    if(w.type!=="warm_ok")throw Error("fabric startup failed");
    res.zc.warm={steps:w.steps,ms:w.ms,wasm:w.wasm};
  }
  function trackOf(name) {
    if (M.tracks.cases[name]) { const c = M.tracks.cases[name]; return { pose: c.pose, track: c.track, stills: ZC_STILLS[name] || [] }; }
    return null;
  }
  const boxOf = (reg, box) => { const w = box[2] - box[0], h = box[3] - box[1], out = new Float32Array(w * h * 15); for (let y = 0; y < h; y++) { const o = ((box[1] - ZC_REG[1] + y) * rw + (box[0] - ZC_REG[0])) * 15; out.set(reg.subarray(o, o + w * 15), y * w * 15); } return out; };
  async function workerPose(M,tag) {
    const P = M.index.poses[tag];
    if (!P) throw new Error("ZC: no ZF pose " + tag);
    if (P.box.join() !== ZC_BOX.join()) throw new Error("ZC: the pose's box " + P.box);
    const bin = u8copy(await vbRead(`${ZC_TL}/zf_pose/pose/${P.file}`));   // VB: vbRead
    const v = M.arraysFrom(bin.buffer, P.arrays.filter((a) => a.name === "kind" || a.name === "dep"));
    const kind = v.kind.slice(), dep = v.dep.slice();
    const ok = await M.call({ type: "pose", name: tag, poseBin: bin.buffer }, [bin.buffer]);
    if (ok.type !== "pose_ok") throw new Error(`ZC: pose ${tag}: ${ok.type}`);
    return {P,kind,dep,ok};
  }
  async function setPose(tag) {
    const t0=now();
    const {P,kind,dep,ok}=tag==="rest"&&prepared?prepared:await workerPose(M,tag);
    prepared=null;
    const b = await M.box.pullBase(tag);
    const info = await M.zh.setPose({ box: P.box, camera: P.prep_meta.camera, faces: M.faces, nV: M.nV, rest: { X: ok.rest.X, N: ok.rest.N }, kind, dep, idsMeta: P.ids_meta, base: boxOf(b.base, P.box), params: M.facts.params, skin: M.facts.skin });
    M.zh.setTarget(M.zbuf, ZC_REG);
    device.queue.writeBuffer(M.zbuf, 0, b.base);
    await device.queue.onSubmittedWorkDone();
    poseName = tag; M.base = b.base;
    const w = await ctx.writeNpy(`pull/base_${tag}.npy`, { dtype: "float32", shape: [rh, rw, 15], data: b.base });
    const row = { pose: tag, ms: now() - t0, workerPoseMs: ok.ms, seen: ok.seen, baseMs: b.ms, bakeEntriesInRegion: b.held, moduleMs: info.ms, baseSha256: w.sha256 };
    res.zc.poseSets = (res.zc.poseSets || []).concat([row]);
    return row;
  }
  async function readBuf() {
    if (!rbuf) rbuf = device.createBuffer({ size: rh * rw * 15 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "zc-read" });
    const mb = device.createBuffer({ size: bw * bh * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "zc-mread" });
    const enc = device.createCommandEncoder({ label: "zc-read" });
    enc.copyBufferToBuffer(M.zbuf, 0, rbuf, 0, rbuf.size);
    enc.copyBufferToBuffer(M.box.copyMask(enc, M.zh.mask), 0, mb, 0, mb.size);   // the module's mask has no COPY_SRC: copied by a pass first
    device.queue.submit([enc.finish()]);
    await Promise.all([rbuf.mapAsync(GPUMapMode.READ), mb.mapAsync(GPUMapMode.READ)]);
    const a = new Float32Array(rbuf.getMappedRange().slice(0)); rbuf.unmap();
    const m = new Uint32Array(mb.getMappedRange().slice(0)); mb.unmap(); mb.destroy();
    return { a, m };
  }
  async function readMask() {
    const mb = device.createBuffer({ size: bw * bh * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "zc-mread" });
    const enc = device.createCommandEncoder({ label: "zc-mread" });
    enc.copyBufferToBuffer(M.box.copyMask(enc, M.zh.mask), 0, mb, 0, mb.size);   // the module's mask has no COPY_SRC: copied by a pass first
    device.queue.submit([enc.finish()]);
    await mb.mapAsync(GPUMapMode.READ);
    const m = new Uint32Array(mb.getMappedRange().slice(0)); mb.unmap(); mb.destroy();
    return m;
  }
  function take(s) {
    act.newest = s; act.states++;
    act.disp.push(s.disp);
    if (s.asleep) act.asleepState = s.frame;
    act.ms.push([s.msStep, s.msArrays]);   // ZC r2: the worker's step (solver, arrays) per state, for ZC7
  }
  async function begin(item, p, legTag) {
    const t0 = now();
    if (!M) await make(p);
    const tr = trackOf(item.name) || await readJson(`${ZC_TL}/zc_page/tracks/${item.name}.json`);
    if (tr.pose && tr.pose !== legTag) throw new Error(`ZC: ${item.name}'s pose ${tr.pose}, the leg's at ${p} is ${legTag}`);
    let ps = null;
    if (poseName !== legTag) ps = await setPose(legTag);
    else if (M.drew) { M.zh.drawFrame(null); M.drew = false; }   // ZC r2: ZH's forNext (the group buffer back to the base before a pull), made at the next down so that from the asleep frame on nothing runs (ZC5)
    if (!LEG.hasKept && !LEG.hasLinHold) { const enc = device.createCommandEncoder({ label: "zc-lh" }); M.box.lhFromLin(enc); device.queue.submit([enc.finish()]); }
    const live = spec.mode === "live";
    const tag = `${item.name}_${p}`;
    act = { item, tag, D: p, legTag, track: tr.track, stills: tr.stills || [], i: 0, newest: null, drawnSeq: -1, states: 0, disp: [], t0, firstDrawn: null, frames: [], live, liveStates: 0, ms: [], arrivals: [], ahead: null, prefetched: 0 };   // ZC r2: ms, arrivals, ahead, prefetched
    if (live) M.W.liveSink = (m) => { if (!act) { M.W.errors.push("state after the pull ended"); return; } act.liveStates++; act.arrivals.push([m.state.seq, m.state.frame, now() - act.t0]); take(m.state); };   // ZC r2: arrivals (seq, the state's frame, ms since the page's down began)
    const d = await M.call({ type: "down", sample: tr.track[0], live });
    if (!d.picked) { res.zc.pulls.push({ tag, D: p, picked: null, reason: d.reason }); act = null; M.W.liveSink = null; return; }
    act.picked = d.picked; act.downMs = now() - t0; act.poseSet = ps;
    take(d.state);
    if (live) act.arrivals.push([d.state.seq, 0, now() - t0]);   // ZC r2: the down's state (frame 0)
    if (live) {
      // ZC (live, v3): a pointer moves on the wall clock, not on the page's frames: the track's sample j is posted once 1/60 s x j has
      // passed since the down (only the newest counts: the worker steps with the newest it has), and past the track's end the pointer
      // goes up (undefined, runTrack's rule, as the stepped path). A timer of its own, so a slow page frame (this page's per-frame checks)
      // slows what is drawn, never the pointer or the fabric.
      const mine = act;
      mine.tDown = now(); mine.sent = 0; mine.upSent = false; mine.samplesPosted = 0;
      const feed = () => {
        mine.feeder = null;
        if (act !== mine || mine.upSent) return;
        const j = Math.floor((now() - mine.tDown) / (1000 / 60));
        if (j > mine.sent) {
          if (j < mine.track.length) { M.post({ type: "sample", sample: mine.track[j] }); mine.samplesPosted++; }
          else { M.post({ type: "sample", sample: undefined }); mine.upSent = true; mine.upAtMs = now() - mine.tDown; }
          mine.sent = j;
        }
        if (!mine.upSent) mine.feeder = setTimeout(feed, 2);
      };
      mine.feeder = setTimeout(feed, 2);
    }
  }
  function end(p) {
    const a = act;
    a.A = p;
    const row = { tag: a.tag, name: a.item.name, D: a.D, A: p, legTag: a.legTag, picked: a.picked.node, states: a.states, liveStates: a.liveStates, framesHeld: p - a.D, downMs: a.downMs, firstDrawnMs: a.firstDrawnMs,
      poseSet: a.poseSet, asleepStateFrame: a.asleepState, lastDispAllPlusZero: new Uint32Array(a.disp[a.disp.length - 1].buffer, a.disp[a.disp.length - 1].byteOffset, a.disp[a.disp.length - 1].length).every((x) => x === 0), waitedAfter: waited };
    if (a.live) { if (a.feeder) clearTimeout(a.feeder); Object.assign(row, { samplesPosted: a.samplesPosted, upSent: a.upSent, upAtMs: a.upAtMs, liveMs: now() - a.tDown, firstStateFrame: a.firstLiveFrame, lastStateFrame: a.newest ? a.newest.frame : null, arrivals: a.arrivals, tDownFromT0: a.tDown - a.t0 }); }   // ZC (live, v3); ZC r2: arrivals, tDownFromT0
    row.workerMs = a.ms; row.prefetched = a.prefetched;   // ZC r2: per state [solver ms, arrays ms]; the states fetched a frame ahead (stepped, after the release)
    res.zc.pulls.push(row);
    a.row = row;
    act = null;
    if (M.W.liveSink) M.W.liveSink = null;
    return a;
  }
  let ended = null;
  let vbGrips = null, vbN = 0;   // VB
  let lastZ = null, span = { r0: 0, p0: 0 };   // ZC r2: the frame span's message counts (step to step)
  const recvN = () => (M ? M.W.received : 0), postN = () => (M ? M.W.posted : 0);   // ZC r2
  return {
    spec,
    get active() { return !!act; },
    // VB: mode live. prepare (orders.prepare = "pull"): the worker, the module, the rest pose and the grips' pixels, made once
    // Build static mesh, GPU pipelines and the fixed rest-pose material now.
    // The event feed must not see grips before its normal prepare call.

    prepareEarly(){
      if(task || M || closed)throw Error("Unexpected fabric preparation");
      task=onceReady(()=>start(true),true);
    },
    async prime() {
      if (!M) await make(-1);
      if (poseName !== "rest") await setPose("rest");
      if(ctx.params.warm==="1" && !res.zc.warm)await primeSteps(M.call);
    },
    async prepare(p) {
      if (!M) await make(p);
      if (poseName !== "rest") await setPose("rest");
      if (!vbGrips) {
        const P = M.index.poses.rest;
        const bin = u8copy(await vbRead(`${ZC_TL}/zf_pose/pose/${P.file}`));
        const v = M.arraysFrom(bin.buffer, P.arrays.filter((a) => a.name === "X0" || a.name === "seen"));
        const seen = M.index.grip_points.grip_points.filter((_, k) => v.seen[k] === 1);
        vbGrips = withNodeMath(() => gripPixels(P.prep_meta.camera, v.X0, seen));
        res.zc.vbPrepared = { p, grips: vbGrips.length };
      }
    },
    get grips() { return vbGrips; },
    get fabricAwake() { return !!(act && act.newest && !act.newest.asleep && !act.newest.capped); },
    // VB: one fabric message of the feed (down / step / sample), after step(p) of the same frame
    async feedMsg(m, p, legTag) {
      if (m.type === "down") {
        if (act) { res.zc.vbDownsIgnored = (res.zc.vbDownsIgnored || 0) + 1; return; }
        const t0 = now();
        if (!M) await make(p);
        let ps = null;
        if (poseName !== legTag) ps = await setPose(legTag);
        else if (M.drew) { M.zh.drawFrame(null); M.drew = false; }
        if (!LEG.hasKept && !LEG.hasLinHold) { const enc = device.createCommandEncoder({ label: "zc-lh" }); M.box.lhFromLin(enc); device.queue.submit([enc.finish()]); }
        const tag = `feed${vbN++}_${p}`;
        act = { item: { name: "feed" }, tag, D: p, legTag, track: null, stills: [], i: 0, newest: null, drawnSeq: -1, states: 0, disp: [], t0, firstDrawn: null, frames: [], live: false, feed: true, liveStates: 0, ms: [], arrivals: [], ahead: null, prefetched: 0 };
        const d = await M.call({ type: "down", sample: m.sample, live: false });
        if (!d.picked) { res.zc.pulls.push({ tag, D: p, picked: null, reason: d.reason }); act = null; return; }
        act.picked = d.picked; act.downMs = now() - t0; act.poseSet = ps;
        take(d.state);
      } else if (m.type === "step") {
        if (!act) { res.zc.errors.push(`VB: a step with no pull at ${p}`); return; }
        act.i++;
        const r = await M.call({ type: "step", sample: m.sample });
        if (!r.state) throw new Error(`VB: ${act.tag}: null state at ${act.i}`);
        take(r.state);
        if (act.newest.asleep || act.newest.capped) ended = end(p);
      } else if (m.type === "sample") { if (M) M.post({ type: "sample", sample: m.sample }); }
    },
    wantsImg: () => !!(act && fr && fr.shown),
    legF: (p) => p - waited,
    // the worker's frame (before the leg's pose of this frame is read)
    async step(p, legTagAt) {
      // ZC r2: a frame's messages are those the page got and posted from this step() to the next one (a live state that comes between
      // one frame's checks and the next step() is counted in the frame it came in, not lost); the frame before is closed here
      if (lastZ) { lastZ.msgs = recvN() - span.r0; lastZ.posts = postN() - span.p0; lastZ = null; }
      span = { r0: recvN(), p0: postN() };
      fr = { p, recv0: M ? M.W.received : 0, posted0: M ? M.W.posted : 0, zf0: M ? M.zh.stats.frames : 0, zn0: M ? M.zh.stats.nullFrames : 0, box0: M ? M.box.st.boxPasses : 0, bytes: 0, drawn: false, waitMs: 0, mainMs: 0, i: null, tag: null };
      ended = null;
      const t0 = now();
      if (!act && k < spec.items.length && spec.items[k].f === p) { const it = spec.items[k++]; await begin(it, p, legTagAt(p - waited)); fr.begin = it.name; }
      else if (!act && k < spec.items.length && spec.items[k].f < p) throw new Error(`ZC: pull ${spec.items[k].name}@${spec.items[k].f} missed (the one before still held)`);
      else if (act) {
        act.i++;
        if (!act.live && !act.feed) {   // VB: a pull of the feed is stepped by its messages (feedMsg)
          const smp = (i) => (i < act.track.length ? act.track[i] : undefined);
          let st = null;
          if (act.ahead) { st = act.ahead; act.ahead = null; }   // ZC r2: fetched in the frame before (below)
          else { const r = await M.call({ type: "step", sample: smp(act.i) }); st = r.state; }
          if (!st) throw new Error(`ZC: ${act.tag}: null state at ${act.i}`);
          take(st);
          // ZC r2: once the grip has let go (the state's row: grip false after frame 0), zh_pull's stepper no longer reads the pointer's
          // sample (st.released), so the next frame's state is the same bytes whenever it is asked for: it is fetched now, with the sample
          // that frame would send, and the frame the fabric is asleep on gets no message (ZC5 as worded). The bytes: ZC2.
          if (!st.asleep && act.i >= 1 && st.row && st.row.grip === false) {
            const r2 = await M.call({ type: "step", sample: smp(act.i + 1) });
            if (!r2.state) throw new Error(`ZC: ${act.tag}: null state ahead of ${act.i}`);
            act.ahead = r2.state; act.prefetched++;
          }
        }   // ZC (live, v3): the live pointer's samples are posted by feed() on the wall clock, not per page frame
        if (act.newest && act.newest.asleep) ended = end(p);
      }
      if (act) { fr.i = act.i; fr.tag = act.tag; if (act.live) { fr.t = now(); fr.newestFrame = act.newest ? act.newest.frame : null; fr.liveStates = act.liveStates; } }   // ZC (live, v3): when the frame ran and the newest state it had
      if (act && p > act.D) waited++;
      fr.waitMs = now() - t0;
    },
    // the module's frame: the newest state not yet drawn (never the asleep one: from that frame nothing is drawn)
    draw() {
      if (!act || !act.newest || act.newest.seq === act.drawnSeq || act.newest.asleep) return;
      const t0 = now();
      const s = act.newest;
      const r = M.zh.drawFrame({ X: s.X, N: s.N, ks: s.ks, kp: s.kp });
      act.drawnSeq = s.seq; act.drawnState = s; M.drew = true;   // ZC r2: M.drew
      fr.drawn = true; fr.bytes = r.bytesUploaded; fr.mainMs += now() - t0;
      if (act.firstDrawn === null) act.firstDrawn = fr.p;
    },
    // the box layer over the texture the leg's page shows (curTex); returns the texture to show
    encode(enc, c15, curTex, path) {
      if (!act) return curTex;
      const t0 = now();
      const t = M.box.copySrc(enc, curTex);
      M.box.encodeBox(enc, c15, t, path, M.zbuf, M.zh.mask);
      fr.path = path; fr.src = curTex; fr.shown = t;
      fr.mainMs += now() - t0;
      return t;
    },
    // after the frame's submit: the frame's counts; on a pull frame the checks (the frame without the pull, the mask) and the stills
    async after(row, img) {
      const z = { legF: row.legF, i: fr.i, tag: fr.tag, drawn: fr.drawn, bytes: fr.bytes, waitMs: fr.waitMs, mainMs: fr.mainMs, path: fr.path || null };
      if (M) {
        z.msgs = M.W.received - fr.recv0; z.posts = M.W.posted - fr.posted0;
        z.moduleFrames = M.zh.stats.frames - fr.zf0; z.moduleNullFrames = M.zh.stats.nullFrames - fr.zn0; z.boxPasses = M.box.st.boxPasses - fr.box0;
      } else { z.msgs = 0; z.posts = 0; z.moduleFrames = 0; z.moduleNullFrames = 0; z.boxPasses = 0; }
      lastZ = z;   // ZC r2: msgs and posts above are this far; the next step() (or finish()) sets them for the whole frame span
      if (fr.begin) z.begin = fr.begin;
      if (fr.t !== undefined) { z.t = fr.t; z.newestFrame = fr.newestFrame; z.liveStates = fr.liveStates; }   // ZC (live, v3)
      if (ended) { z.asleep = ended.tag; }
      if (act && fr.shown) {
        if (act.firstDrawn === fr.p && act.firstDrawnMs === undefined) { await device.queue.onSubmittedWorkDone(); act.firstDrawnMs = now() - act.t0; }
        const src = await read8(fr.src);
        const mask = await readMask();
        // the shown frame with the mask's pixels taken from the frame without the pull: the leg's page's own frame where the mask is not
        const comp = img.slice();
        let nMask = 0, dOutMask = 0, dInMask = 0, maxIn = 0;
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          const m = mask[y * bw + x];
          const o = ((ZC_BOX[1] + y) * W + ZC_BOX[0] + x) * 3;
          if (m) { nMask++; for (let c = 0; c < 3; c++) { const d = Math.abs(img[o + c] - src[o + c]); if (d) { dInMask++; if (d > maxIn) maxIn = d; } comp[o + c] = src[o + c]; } }
        }
        // outside the mask, the shown frame against the frame without the pull (the clock's crop aside: the clock composes its own there)
        const cc = CLK ? CLK.crop : null;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          if (cc && x >= cc[0] && y >= cc[1] && x < cc[2] && y < cc[3]) continue;
          const bi = x >= ZC_BOX[0] && y >= ZC_BOX[1] && x < ZC_BOX[2] && y < ZC_BOX[3] ? (y - ZC_BOX[1]) * bw + (x - ZC_BOX[0]) : -1;
          if (bi >= 0 && mask[bi]) continue;
          const o = (y * W + x) * 3;
          if (img[o] !== src[o] || img[o + 1] !== src[o + 1] || img[o + 2] !== src[o + 2]) dOutMask++;
        }
        z.maskPx = nMask; z.diffInMaskChannels = dInMask; z.maxInMask = maxIn; z.diffOutsideMaskPx = dOutMask;
        z.compSha256 = await ctx.sha256(comp);
        z.srcSha256 = await ctx.sha256(src);
        if (act.stills.includes(act.i) && fr.drawn) {
          const d = `pull/${act.tag}`;
          const s = act.drawnState;
          const b = await readBuf();
          z.still = {
            buf: (await ctx.writeNpy(`${d}/buf_f${String(act.i).padStart(3, "0")}.npy`, { dtype: "float32", shape: [rh, rw, 15], data: b.a })).sha256,
            mask: (await ctx.writeNpy(`${d}/mask_f${String(act.i).padStart(3, "0")}.npy`, { dtype: "uint32", shape: [bh, bw], data: b.m })).sha256,
          };
          const ab = new Uint8Array(s.X.byteLength + s.N.byteLength + s.ks.byteLength + s.kp.byteLength);
          let o = 0; for (const a of [s.X, s.N, s.ks, s.kp]) { ab.set(u8(a), o); o += a.byteLength; }
          z.still.arrays = (await VDW(`${d}/arr_f${String(act.i).padStart(3, "0")}.bin`, ab)).sha256;   // VD: VDW (the prefix)
          const crop = (im) => { const c = new Uint8Array(bw * bh * 3); for (let y = 0; y < bh; y++) c.set(im.subarray(((ZC_BOX[1] + y) * W + ZC_BOX[0]) * 3, ((ZC_BOX[1] + y) * W + ZC_BOX[2]) * 3), y * bw * 3); return c; };
          z.still.shownBox = (await ctx.writeNpy(`${d}/shown_f${String(act.i).padStart(3, "0")}.npy`, { dtype: "uint8", shape: [bh, bw, 3], data: crop(img) })).sha256;
          z.still.srcBox = (await ctx.writeNpy(`${d}/src_f${String(act.i).padStart(3, "0")}.npy`, { dtype: "uint8", shape: [bh, bw, 3], data: crop(src) })).sha256;
          z.still.frame = act.i; z.still.stateFrame = s.frame;
        }
      }
      if (ended) {
        const a = ended;
        const n = a.disp.reduce((t, x) => t + x.length, 0), all = new Float32Array(n);
        let o = 0; for (const x of a.disp) { all.set(x, o); o += x.length; }
        a.row.disp = (await ctx.writeNpy(`pull/${a.tag}/disp.npy`, { dtype: "float32", shape: [a.disp.length, 1535, 3], data: all })).sha256;
        a.row.dispFrames = a.disp.length;
        ended = null;
      }
      res.zc.frames++;
      row.zc = z;
    },
    async finish() {
      if (act) res.zc.errors.push(`pull ${act.tag} still held at the run's end`);
      if (lastZ) { lastZ.msgs = recvN() - span.r0; lastZ.posts = postN() - span.p0; lastZ = null; }   // ZC r2: the last frame's span (before the stats call)
      closed=true;
      if(!M){starting?.terminate();starting=null;task=null;prepared=null;return;}
      res.zc.workerStats = (await M.call({ type: "stats" })).stats;
      res.zc.workerErrors = M.W.errors;
      res.zc.moduleStats = { ...M.zh.stats };
      res.zc.heldBytes = { module: M.zh.heldBytes(), box: M.box.bytes, zbuf: M.zbuf.size, read: rbuf ? rbuf.size : 0 };
      res.zc.boxStats = { ...M.box.st };
      await M.call({ type: "release" });
      M.worker.terminate();
      M.zh.release(); M.box.free(); M.zbuf.destroy(); if (rbuf) rbuf.destroy();
      await device.queue.onSubmittedWorkDone();
      res.zc.freed = true;
    },
  };
}
// XC rework 1 (LS_high stopped for size at start-up, exit 77, 6.098 GB tree, 13 s): a console marker (time, JS heap) at the start-up's
// stages and the legstill items, read in the runner's log; it touches no GPU work and no pixel
const XCM = (s) => { const m = performance.memory; console.log(`[xc] ${s} t=${(performance.now() / 1000).toFixed(2)} heapMB=${m ? (m.usedJSHeapSize / 1048576).toFixed(0) : "?"} totalMB=${m ? (m.totalJSHeapSize / 1048576).toFixed(0) : "?"}`);   // VD: the line split (its end below)
  VDS.marks.push({ name: s, t: +performance.now().toFixed(2), heap: m ? m.usedJSHeapSize : null, total: m ? m.totalJSHeapSize : null }); };   // VD: XCM2 = today's XCM plus a record in res.vd.marks
// VD: the session's own state (made anew by the default export at every start; VDS.ctxvd is ctx.vd or null)
let VDS = { level: 0, marks: [], ctxvd: null, prefix: "", packSave: false, wk: null, canvas: null };   // VD
const VDD = async () => { if (VDS.level >= 2 && WC_DEV) await WC_DEV.queue.onSubmittedWorkDone(); };   // VD: marks=2 drains the queue before a mark (timing only)
// App step 7: the host may hold the build at a mark (ctx.vd.pause(mark) gives a promise while the way back plays: the move's frames are
// drawn by the same GPU process the build loads). Every marks level; null (no host, or nothing held) costs nothing.
const VDP = (s) => (VDS.ctxvd && VDS.ctxvd.pause ? VDS.ctxvd.pause(s) || null : null);
const VDM = async (s) => { const w = VDP(s); if (w) await w; if (VDS.level < 1) return; await VDD(); XCM(s); };   // VD: a fine mark (marks >= 1)
// VV (2026-12-22): a step of the build that loads the GPU. It takes the hold before it starts, and the host is told until the GPU is
// through with it, so the way back does not begin on top of it (the steps run beside the main line, whose marks say nothing of them).
const VDH = async (s, device, job) => { const w = VDP(s); if (w) await w; const r = Promise.resolve(job()); if (VDS.ctxvd && VDS.ctxvd.heavy) VDS.ctxvd.heavy(r.then(() => device.queue.onSubmittedWorkDone())); return r; };
const VDA = async (s) => { const w = VDP(s); if (w) await w; await VDD(); XCM(s); };   // VD: a mark made at every marks level ("first picture", "end")
const VDW = (rel, data) => (VDS.noWrite ? (VDS.notWritten++, Promise.resolve({ path: null, bytes: 0, dropped: true })) : window.runner.write(VDS.prefix + rel, data));   // VD: the run's writer with ctx.vd.prefix (no prefix: window.runner.write as it was)   // VR: noWrite (step 7)
let WCD = null;   // WC: the run's day (wc_tod.mjs wcDay) when --param tod is given, else null
let WC_DPREV = null;   // WC: the frame before (mode sleep, dstat=1)
let CLK = null;   // WB: the clock (null: no clock part, no pass)
const WB_DIRS = { wb_clock: { dir: "wb_clock", crop: [352, 96, 512, 452] }, wd_shadow: { dir: "wd_shadow", crop: [352, 96, 584, 516] }, wd_ctl: { dir: "wd_shadow/ctl", crop: [352, 96, 584, 516] } };   // WD: the clock's data by --param clockdir. wb_clock: WB's bake (its crop ends under the bob, so the pendulum's shadow is cut there). wd_shadow, the default: the same bake in a larger crop that also holds the shadow on the wall and the sideboard (tail_live/wd_shadow/README.md). wd_ctl: WB's entries in the larger crop, nothing added (a check: wb_clock's picture)
const wdHit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];   // WD: two boxes [x0, y0, x1, y1] share a pixel
let WB_CROP = WB_DIRS.wd_shadow.crop;   // WB: clock.json "crop" (the zeroed box of outSha256 when no clock runs; checked against clock.json when one does)   // WD: (was const [352, 96, 512, 452]) the crop of the folder --param clockdir names, set where the clock is made
const WB_ROOT = VF.live + "/";   // VF: from vf_roots.mjs (was the literal path)   // WB   // WD: (was WBD = .../tail_live/wb_clock) the folder under it is WB_DIRS[clockdir].dir
const zeroCrop = (img, crop, W0) => { const o = img.slice(); const [x0, y0, x1, y1] = crop; for (let y = y0; y < y1; y++) o.fill(0, (y * W0 + x0) * 3, (y * W0 + x1) * 3); return o; };   // WB
// QA: the levers' runtime state (header); lit / drawn decide per frame
const QA = { qkeys: 0, fstep: 1, fws: null, sres: 0, lrate: 1, grate: 1, dhz: 1, rct: 0, gh: 0 };   // QB: rct, gh (step 7)
// QB: the levels (TAIL_QUALITY_PLAN.md QB step 8); B780X = step 7's pieces that held (qb_levels/levels.json says which)
const B780X = "+rct";   // QB step 7: rct held (START.json step7_rule; work/rct_pixdiff.json, runs/S7_low); gh did not
const LEVELS = {
  rtx: { A: "qkeys", B: "qkeys+l3+f2", C: "qkeys+l3+f2+s75", D: "qkeys+l3+f2+s75+z2" },
  "780m": { A: "qkeys", B: "qkeys+l3+f2+g3" + B780X, C: "qkeys+l3+f2+g3" + B780X + "+s50", D: "qkeys+l3+f2+g3" + B780X + "+s50+z2" },
};
let QB_AD = null;   // "rtx" | "780m", from the adapter
const QB_N = 15;   // the fade's frames (header)
const qbExpand = (s) => String(s || "L0").split("+").filter(Boolean).map((t) => (/^[ABCD]$/.test(t) ? LEVELS[QB_AD][t] : t)).join("+");
const qaLit = (f) => f % (QA.lrate * QA.dhz) === 0 || (QA.lrate === 1 && QA.dhz === 1);   // the light's passes this frame
const qaStill = (f) => qaLit(f) && f % QA.grate === 0;   // the still pass's shadow this frame
const qaDrawn = (f) => f % QA.dhz === 0;   // the drawing this frame (dhz)
// QA-R: the held untouched frame (level 0's rest picture, rgba8unorm) and whether the hair has moved yet in this run
let HOLD0 = null, qaTouched = false;
const qaHoldOn = () => QA.fstep > 1 || QA.sres > 0 || QA.lrate > 1 || QA.grate > 1 || QA.dhz > 1 || QA.rct > 0 || QA.gh > 0;   // QB: rct, gh
// QB: the display (header, THE UNTOUCHED FRAME). DISP = null on level A (the frame shown is out8).
let DISP = null;
const WGSL_FADE = /* wgsl */ `
struct FU { w: f32, a: f32, b: f32, c: f32, }
@group(0) @binding(0) var<uniform> fu: FU;
@group(0) @binding(1) var tA: texture_2d<f32>;
@group(0) @binding(2) var tH: texture_2d<f32>;
@group(0) @binding(3) var tR: texture_2d<f32>;
@group(0) @binding(4) var outF: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(16, 16) fn cs_fade(@builtin(global_invocation_id) gid: vec3u) {
  let d = textureDimensions(outF);
  if (gid.x >= d.x || gid.y >= d.y) { return; }
  let p = vec2i(gid.xy);
  let a = textureLoad(tA, p, 0);
  let h = textureLoad(tH, p, 0);
  let r = textureLoad(tR, p, 0);
  textureStore(outF, p, vec4f(clamp(a.rgb + fu.w * (h.rgb - r.rgb), vec3f(0.0), vec3f(1.0)), a.a));
}`;
// QB REPAIR (round 2, QB3): aMode = level A in mode sleep. HOLD0 is level A's own frame 0 (copied from out8 in frame 0's encoder,
// the hair unmoved), shown before the first move, on every asleep frame (no fade: level A's asleep picture differs from its rest
// frame by at most 1 level, r1/gates/qb3.json) and after a wake until the hair moves; from the first move on out8 (live, no fade).
// Modes rec / flick / prof of level A keep DISP = null (LF's pixels, QB1).
async function makeDisplay(device, out8, aMode = false) {   // VK: async (VK1)
  const usage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
  const mk = (label) => device.createTexture({ size: [W, H], format: "rgba8unorm", usage, label });
  const T = { hold0: mk("qb-hold0"), own: mk("qb-own"), fade: mk("qb-fade"), last: mk("qb-last") };
  const module = device.createShaderModule({ code: WGSL_FADE, label: "qb_fade" });
  const pipe = await device.createComputePipelineAsync({ label: "qb_fade", layout: "auto", compute: { module, entryPoint: "cs_fade" } });   // VK: async (VK1)
  const mkBG = (a, h, r) => {
    const u = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "qb-fade-u" });
    return { u, bg: device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u } }, { binding: 1, resource: a.createView() }, { binding: 2, resource: h.createView() }, { binding: 3, resource: r.createView() }, { binding: 4, resource: T.fade.createView() }] }) };
  };
  const bIn = mkBG(out8, T.hold0, T.own), bOut = mkBG(T.last, T.hold0, T.last);
  const fade = (enc, b, w) => {
    device.queue.writeBuffer(b.u, 0, new Float32Array([w, 0, 0, 0]));
    const cp = enc.beginComputePass({ label: "qb_fade" });
    cp.setPipeline(pipe); cp.setBindGroup(0, b.bg); cp.dispatchWorkgroups(Math.ceil(W / 16), Math.ceil(H / 16)); cp.end();
  };
  const st = { moved: false, f1: -1, sleepAt: -1 };
  let wrm = null;   // WA: the remake of the held pictures ({ hold0, own }: wa_rest passes), set by setRemake
  return {
    T, st, bytes: 4 * W * H * 4, aMode,
    setRemake(r) { wrm = r; },   // WA
    get remakes() { return wrm ? wrm.count : 0; },   // WA
    // WA: the weights changed this frame: HOLD0 (and OWN, levels B to D) made again at the weights in force, in this frame's encoder
    remake(enc, c15) { if (!wrm) throw new Error("WA: the weights changed but no kept groups (setRemake)"); wrm.encode(enc, c15, T.hold0, aMode ? null : T.own); },
    reset() { st.moved = false; st.f1 = -1; st.sleepAt = -1; },
    // awake frame f (the frame's passes are encoded already): the hair's first move this frame?  returns the texture shown
    // and the kind ("held" | "fadeIn" k | "live")
    awake(enc, f, movedNow, encodeIt = true) {
      st.sleepAt = -1;
      if (!st.moved && movedNow) { st.moved = true; st.f1 = f; }
      if (!st.moved) return { tex: T.hold0, kind: "held" };
      if (aMode) return { tex: out8, kind: "live" };   // QB REPAIR: level A, no fade
      const k = f - st.f1;
      if (k >= QB_N) return { tex: out8, kind: "live" };
      if (encodeIt) fade(enc, bIn, 1 - k / QB_N);
      return { tex: T.fade, kind: "fadeIn", k };
    },
    // the last awake frame's shown picture kept (encode BEFORE the first asleep frame)
    keepLast(enc, shownTex) { if (aMode) return; enc.copyTextureToTexture({ texture: shownTex }, { texture: T.last }, [W, H, 1]); },   // QB REPAIR: aMode keeps nothing
    // asleep frame p: the blend, then HOLD0 held
    asleep(enc, p) {
      if (st.sleepAt < 0) { st.sleepAt = p; st.moved = false; st.f1 = -1; }
      if (aMode) return { tex: T.hold0, kind: "held" };   // QB REPAIR: level A, HOLD0 at once
      const k = p - st.sleepAt;
      if (k >= QB_N - 1) return { tex: T.hold0, kind: "held" };
      fade(enc, bOut, (k + 1) / QB_N);
      return { tex: T.fade, kind: "fadeOut", k };
    },
  };
}
// ---- WA: the weights in force (header). WAS = the run's schedule, WCUR = the fifteen numbers last given to the drawing, WA_SET = the
// call that gives them (R.setUniforms with the run's camera). waApply(f) gives frame f's weights if they differ from WCUR; true = changed.
let WAS = null, WCUR = null, WA_SET = null;
const WA_CHANGES = [];
const same15 = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function waApply(f) {
  const w = WAS.at(f);
  if (WCUR && same15(w, WCUR)) return false;
  WA_SET(w); WCUR = w.slice();
  WA_CHANGES.push([f, w.map((x) => Math.fround(x))]);
  return true;
}
const waRow = () => WCUR.map((x) => Math.fround(x));   // the fifteen numbers as the uniforms hold them
function waSchedule(prm, tod) {
  const ONES15 = new Array(15).fill(1);
  let base = { name: "ones", w: ONES15, t: null, lamp: null };
  if (prm.gw && prm.preset) throw new Error("WA: gw and preset together");
  if (prm.gw) {
    const v = String(prm.gw).split(",").map(Number);
    if (!(v.length === 15 || v.length === 5) || v.some((x) => !Number.isFinite(x))) throw new Error("WA: gw needs 15 (or 5) numbers");
    base = { name: "gw", w: v.length === 15 ? v : [0, 1, 2, 3, 4].flatMap((g) => [v[g], v[g], v[g]]), t: null, lamp: null };
  } else if (prm.preset) { const p = presetWeights(tod, prm.preset); base = { name: p.name, w: p.w, t: p.t, lamp: p.lamp, row: p.row }; }
  const ev = { ramp: null, lamp: [] };
  if (prm.gwramp) {
    const [name, f0, n] = String(prm.gwramp).split(":");
    const p = presetWeights(tod, name);
    ev.ramp = { to: name, w: p.w, f0: Number(f0), n: Number(n) };
    if (!(ev.ramp.n >= 1) || !(ev.ramp.f0 >= 0)) throw new Error("WA: gwramp=<preset>:<f0>:<n>");
  }
  if (prm.lampsw) {
    if (ev.ramp) throw new Error("WA: lampsw with gwramp");
    if (!base.row) throw new Error("WA: lampsw needs preset=");
    let lam = base.lamp;
    for (const s of String(prm.lampsw).split(",").filter(Boolean)) {
      const [f, o] = s.split(":");
      const to = o === "on" ? 1 : o === "off" ? 0 : NaN;
      if (!(to === 0 || to === 1)) throw new Error("WA: lampsw=<f>:<on|off>");
      ev.lamp.push({ f: Number(f), from: lam, to, n: tod.rules.lamp_ramp_frames });
      lam = to;
    }
    ev.lamp.sort((a, b) => a.f - b.f);
  }
  const memo = new Map();
  const at = (f) => {
    if (memo.has(f)) return memo.get(f);
    let w = base.w;
    if (ev.ramp) { const s = Math.min(1, Math.max(0, (f - ev.ramp.f0 + 1) / ev.ramp.n)); w = f < ev.ramp.f0 ? base.w : lerp15(base.w, ev.ramp.w, s); }
    if (ev.lamp.length) {
      let lam = base.lamp;
      for (const e of ev.lamp) { if (f < e.f) break; const s = Math.min(1, (f - e.f + 1) / e.n); lam = s === 1 ? e.to : e.from + s * (e.to - e.from); }
      w = weights15(base.row, lam);
    }
    memo.set(f, w);
    return w;
  };
  return { base, ev, at, dynamic: !!(ev.ramp || ev.lamp.length), desc: { base: { name: base.name, t: base.t, lamp: base.lamp, w: base.w }, ramp: ev.ramp, lamp: ev.lamp } };
}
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
// keep: { hold0: kept texture (level A's rest per group), own: kept texture or null }; returns { encode(enc, c15, hold0Tex, ownTex), count }
async function makeWRest(device, { lut, still, region, keep, errors }) {   // VK: async (VK1)
  const module = device.createShaderModule({ code: WGSL_WREST, label: "wa_rest" });
  const pipe = await device.createComputePipelineAsync({ label: "wa_rest", layout: "auto", compute: { module, entryPoint: "cs_wrest" } });   // VK: async (VK1)
  const u = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "wa-rest-u" });
  const bgs = new Map();
  const bg = (kept, out) => {
    const key = kept.label + ">" + out.label;
    if (!bgs.has(key)) bgs.set(key, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: u } }, { binding: 1, resource: lut.tex.createView({ dimension: "3d" }) },
      ...GROUPS.map((g, i) => ({ binding: 2 + i, resource: still.full[g].createView() })),
      { binding: 7, resource: kept.createView({ dimension: "2d-array" }) }, { binding: 8, resource: out.createView() }] }));
    return bgs.get(key);
  };
  const o = { count: 0 };
  o.encode = (enc, c15, hold0Tex, ownTex) => {
    const a = new Float32Array(28), ai = new Int32Array(a.buffer);
    for (let g = 0; g < 5; g++) a.set([c15[3 * g], c15[3 * g + 1], c15[3 * g + 2], 0], 4 * g);
    a.set([LO, HI, lut.N, 0], 20);
    ai.set(region, 24);
    device.queue.writeBuffer(u, 0, a);
    const run = (kept, out) => { const cp = enc.beginComputePass({ label: "wa_rest" }); cp.setPipeline(pipe); cp.setBindGroup(0, bg(kept, out)); cp.dispatchWorkgroups(Math.ceil(W / 16), Math.ceil(H / 16)); cp.end(); };
    run(keep.hold0, hold0Tex);
    if (ownTex && keep.own) run(keep.own, ownTex);
    o.count++;
  };
  return o;
}
// WA: the linear region of the drawing at rest, one group at a time (one-hot weights, the frame's buffers as they are), into a kept
// texture (rgba32float, the region, 5 layers); the weights in force are given back after it
async function keepGroups(device, { R, camU, cam, encDraw, region, label }) {
  const [x0, y0, x1, y1] = region, RWk = x1 - x0, RHk = y1 - y0;
  const tex = device.createTexture({ size: [RWk, RHk, 5], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | (VDS.packSave ? GPUTextureUsage.COPY_SRC : 0), label });   // VD: + COPY_SRC with pack=save only (to read it back; no value changes)
  for (let g = 0; g < 5; g++) {
    const w = [0, 0, 0, 0, 0]; w[g] = 1;
    R.setUniforms(camU, w, { fx: cam.fx, widthScale: 1 });
    const enc = device.createCommandEncoder();
    encDraw(enc);
    enc.copyTextureToTexture({ texture: R.T.lin, origin: { x: x0, y: y0, z: 0 } }, { texture: tex, origin: { x: 0, y: 0, z: g } }, [RWk, RHk, 1]);
    device.queue.submit([enc.finish()]);
  }
  WA_SET(WCUR);
  await device.queue.onSubmittedWorkDone();
  return tex;
}
function qaParse(s) {   // a cfg string -> lever values (tokens joined by '+')
  const o = { qkeys: 0, fstep: 1, fws: null, sres: 0, lrate: 1, grate: 1, dhz: 1, rct: 0, gh: 0 };   // QB
  for (const t of qbExpand(s).split("+").filter(Boolean)) {   // QB: level tokens
    if (t === "L0") continue;
    else if (t === "rct") o.rct = 1;   // QB step 7
    else if (t === "gh") o.gh = 1;   // QB step 7
    else if (t === "qkeys") o.qkeys = 1;
    else if (/^f\d$/.test(t)) o.fstep = Number(t.slice(1));
    else if (t === "s75") o.sres = 0.75;
    else if (t === "s50") o.sres = 0.5;
    else if (/^l\d$/.test(t)) o.lrate = Number(t.slice(1));
    else if (/^g\d$/.test(t)) o.grate = Number(t.slice(1));
    else if (/^z\d$/.test(t)) o.dhz = Number(t.slice(1));
    else throw new Error("QA cfg token " + t);
  }
  return o;
}

const W = 2048, H = 1152, LO = -16, HI = 7;
const CROP = [779, 389, 1243, 1144];
const H3 = VF.h3;   // VF: from vf_roots.mjs (was the literal path of her_3d on the build PC)
const GA = H3 + "/tail_live/ga_bake";
const GB = H3 + "/tail_live/gb_light";
const RBD = H3 + "/tail_live/rb_draw";   // RB
const fstr = (f) => String(f).padStart(4, "0");
function guard(p) {
  const s = String(p).replace(/\\/g, "/").toLowerCase();
  if (s.includes("/cb_clip/") || s.includes("/fb_clip/") || s.includes("/truth_heldout") || s.includes("/truth_dev") || s.includes("truth_look"))
    throw new Error(`GC guard: the run may not read ${p}`);
}
const readBytes = async (p) => { guard(p); return window.runner.read(p); };
let VD_LEAN = null;   // VD4: --param lean=1 (mode live only): set-up data that nothing reads again is let go right after its last reader, not at some later collection; { n, bytes, failed, items } goes to res.vd.lean
const vdDrop = (name, a) => {   // VD4: the array's own ArrayBuffer is handed away, so a later read of it would see an empty array
  if (!VD_LEAN || !a) return;   // VD4: without lean=1 nothing is done
  const b = a.buffer instanceof ArrayBuffer ? a.buffer : a instanceof ArrayBuffer ? a : null;   // VD4
  if (!b || !b.byteLength) return;   // VD4
  const n = b.byteLength;   // VD4
  // VD4: how. b.transfer(0) was tried first (VD4_L_S1state_high): the heap's count fell by 570 MB and the page process's private
  // bytes did not, so the bytes were still held (measured; why was not: a buffer that has been given to writeBuffer or to the   // VD4
  // digest has a second holder inside the browser that lives until a collection, is the likely reason). Here the buffer is   // VD4
  // transferred into a message on a channel nobody reads and both ports are closed: the bytes then belong to the message alone.   // VD4
  try { const ch = new MessageChannel(); ch.port1.postMessage(0, [b]); ch.port1.close(); ch.port2.close(); VD_LEAN.n++; VD_LEAN.bytes += n; VD_LEAN.items[name] = (VD_LEAN.items[name] || 0) + n; } catch (e) { VD_LEAN.failed.push(name + ": " + String((e && e.message) || e)); }   // VD4
};   // VD4
let WC_DEV = null;   // WC rework 1 (Sm_high stopped at start-up, exit 77, 6.012 GB tree, 12 s): the device, for a drain before every file read (qb_levels/qb_test_t.mjs's drain; exact: the GPU order is unchanged)

const readNpyP=async(ctx,name)=>{
  const np=await readOriginalNpy(ctx,name);
  if (String(name).endsWith("/rb_draw/prep/still_depth.npy") ||
      String(name).endsWith("/rc_draw/prep/static_depth.npy")){
    const raw=await readBytes(H3+"/tail_live/vd_stage/pack/rtx/depth.bin");
    const fix=new Uint32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
    const dest=new Uint32Array(np.data.buffer,np.data.byteOffset,np.data.length);
    if (fix.length!==17887*2 || dest.length!==2048*1152) throw Error("Invalid A1 depth patch");
    for (let i=0;i<fix.length;i+=2) dest[fix[i]]=fix[i+1];
  }
  return np;
};
const readOriginalNpy = async (ctx, nameOrPath) => { if (WC_DEV) await WC_DEV.queue.onSubmittedWorkDone(); const raw = await readBytes(ctx.inputs[nameOrPath] || nameOrPath), np = parseNpy(raw); if (np.data.buffer !== raw.buffer) vdDrop("npy file bytes", raw); return np; };   // WC rework 1: the drain   // VD4: was "return parseNpy(await readBytes(...))"; with lean=1 the file's own bytes go once parsed (parseNpy copies the data out of them)
const readJson = async (p) => JSON.parse(new TextDecoder().decode(await readBytes(p)));

async function vdMain(ctx) {   // VD: was "export default async function (ctx)"; the default export is the wrapper after this function
  const be = ctx.be;
  const device = be.raw.device;
  WC_DEV = device;   // WC rework 1
  await VDM("module start");   // VD
  const prm = ctx.params;
  if (prm.mode !== "live") throw new Error("VX: mode=" + prm.mode + ": this module runs mode live only (the study's other modes: vw_hairs/code)");
  if (prm.tail !== undefined && prm.tail !== "hairs") throw new Error("VX: tail=" + prm.tail + ": there is one ponytail, tail=hairs (the one of 0.2.0: vw_hairs/code)");
  if (prm.lean !== undefined && prm.lean !== "1" && prm.lean !== "0") throw new Error("VD4: lean=1 or lean=0");   // VD4
  VD_LEAN = prm.lean === "1" ? { n: 0, bytes: 0, failed: [], items: {} } : null;   // VD4: set again at every build
  VB_LIVE = { prm };   // VB
  if (prm.vcwin !== undefined && prm.vcwin !== "1") throw new Error("VC: --param vcwin=1 (nothing else)");   // VC
  // the workers first: the pushing finger's, and the two that rebuild the hair's points and the still shapes' field from their stored parts
  VDS.wk = startHand(prm.vjlogcap ? Number(prm.vjlogcap) : 0);
  const streams = VDS.preparing = openStreams(window.runner, prm.checkprep === "1" || VDS.packSave);
  const RIB = prm.rib === "1";   // RB
  const concurrent = prm.concurrent !== "0" && prm.lean === "1";
  if (ctx.vd && ctx.vd.buildDevice) ctx.vd.buildDevice(device);   // VV
  warmTail(device, CROP);   // VW: the hair's data and shaders beside the page's own preparation
  if (concurrent) trackMove(device, ctx.vd?.afterMove?.());

  // HB: the drawing module (default GC's, unchanged); --param strandsmod=hb_cost/strands_hb.mjs with accu=r32float, M=n
  const SM = await import(prm.strandsmod ? "/live/" + prm.strandsmod : "/live/gc_still/strands_gc.mjs");
  await VDM("modules imported");   // VD
  const { createTailRendererGC, STRANDS_VERSION, TAU_PX, COV_LO } = SM;
  const res = { mode: prm.mode, params: prm, adapter: be.info, versions: { LIGHT_VERSION, STRANDS_VERSION, STILL_VERSION, TAU_PX, COV_LO }, started: new Date().toISOString() };
  const readBuffer = makeReader(device);
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const initial=stageBuffer(device,SB,4,mk);
  const mkEmpty = (size, label) => device.createBuffer({ size, usage: SB, label });
  const later=job=>onceReady(job,concurrent);
  // Only startup() and subsequent prop draws touch the plate textures.
  // Share the same object, and populate it before joining the setup.
  const still={};
  const nextProps=prm.props==="1" && String(prm.level)==="A" ?
    later(()=>VDH("props start",device,()=>createSCProps(device,{prm,still,readBytes,parseNpy,sha256:b=>ctx.sha256(b),W,H,log:s=>ctx.log(s)}))) : null;

  // ---- the drawn hairs at rest: their points, the length along each hair, where each hair begins and which one a point is of
  const geometry = await streams.take("geometry"), N = geometry.rest.shape[0];
  const restBuf = await initial(geometry.rest.data, "gc-rest");
  if (geometry.restHash) res.restSha256 = geometry.restHash;
  await VDM("rest read");   // VD
  const off32 = new Uint32Array(geometry.fibreOff.buffer, geometry.fibreOff.byteOffset, geometry.fibreOff.length), F = off32.length - 1;
  const offBuf = mk(off32, "gc-off");
  await VDM("fibre_off read");   // VD
  // ---- the still shapes' field (vx_one/field.mjs): the distance to the chair, her body and the bow, for the ribbons and for the hair's landing
  const nextShapes = later(async () => {
    const pause = VDP("field decode"); if (pause) await pause;   // app step 7: the host may hold the build here
    const [field, nodes] = await Promise.all([streams.take("collision"), fieldNodes(device, VF.live, readBytes, prm.verifyfield === "1", streams.take("bricks"))]);
    res.roomField = { decoded: true, verified: nodes.verified, bytes: nodes.byteLength };
    const shapes = await createField(device, { field, nodes: nodes.gpu, nPoints: N, nFibres: F, pause: (s) => VDP(s) });
    for (const k of ["table", "core", "coarse"]) vdDrop("field." + k, field[k]);   // VD4
    return shapes;
  });
  // QA: the levers from the page's params
  // QB: the adapter and the level
  const vend = String((be.info && be.info.vendor) || "").toLowerCase();
  QB_AD = vend.includes("nvidia") ? "rtx" : vend.includes("amd") ? "780m" : null;
  // VF (2026-12-14): profile=rtx|780m names the levels' table (and, in vd_page.mjs, the warm-up list) whatever the adapter's vendor is, so a
  // PC with another vendor's adapter can run. Without it: by the vendor, as before. A pack is not saved under a named profile.
  if (prm.profile !== undefined) {   // VF
    if (!Object.hasOwn(LEVELS, String(prm.profile))) throw new Error("VF: --param profile=" + Object.keys(LEVELS).join("|") + " (got " + prm.profile + ")");   // VF
    if (prm.pack === "save") throw new Error("VF: pack=save with a named profile");   // VF
    res.vfProfile = { profile: String(prm.profile), byVendor: QB_AD };   // VF
    QB_AD = String(prm.profile);   // VF
  }   // VF
  if (!QB_AD) throw new Error("QB: unknown adapter vendor " + vend + " (name a profile: --param profile=780m)");   // VF: the hint
  if (prm.ad && prm.ad !== QB_AD) throw new Error(`QB: --param ad=${prm.ad} but the adapter is ${QB_AD}`);
  if (prm.level && prm.qacfg) throw new Error("QB: level and qacfg together");
  res.qb = { adapter: QB_AD, level: prm.level || null, cfg: prm.level ? LEVELS[QB_AD][prm.level] : prm.qacfg || null, N: QB_N, LEVELS };
  if (prm.level && !LEVELS[QB_AD][prm.level]) throw new Error("QB: level " + prm.level);
  Object.assign(QA, qaParse(prm.level ? prm.level : prm.qacfg || "L0"));
  for (const k of ["qkeys", "fstep", "lrate", "grate", "dhz"]) if (prm[k] !== undefined) QA[k] = Number(prm[k]);
  if (prm.sres !== undefined) QA.sres = Number(prm.sres);
  if (prm.fws !== undefined) QA.fws = Number(prm.fws);
  // ---- the hair (VW, vw_hairs/tail_hairs.mjs): each frame it writes how far every drawn point is from its rest into E, and the drawn
  // points, brought out of the still shapes, into dispBuf (land); its arrays and shaders are made beside the steps below
  const E = mkEmpty(N * 12, "fc-E");
  const arcBuf = await initial(geometry.arc.data, "fc-arc"), prestBuf = await initial(await streams.take("prest"), "eb-prest"), pfibBuf = await initial(geometry.pfib, "eb-pfib");
  const camera = await readJson(H3 + "/CAMERA_A1.json"), frame = await readJson(H3 + "/tail_frame.json");
  VDS.tail = createTail(device, { prm, N, F, E, arcBuf, prestBuf, pfibBuf, Lin: frame.T_new_from_old.slice(0, 3).flatMap((row) => row.slice(0, 3)), camera, frame, errors: be.errors, clock: () => (VB_LIVE ? VB_LIVE.lastMs : null), log: (s) => ctx.log(s) });
  res.tail = {}; await VDM("new tail made");
  for (const [name, a] of [["rest", geometry.rest.data], ["arc", geometry.arc.data], ["pfib", geometry.pfib]]) vdDrop(name, a);   // VD4
  const dispBuf = mkEmpty(N * 12, "gc-disp");
  const zeroDispBuf = mkEmpty(N * 12, "gc-zero");
  const shapes = await nextShapes();
  res.prepared = await streams.end(); VDS.preparing = null;
  await VDM("field read");   // VD
  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  await VDM("drain 1213");   // VD

  const nextRoom=later(async()=>{
  const plateTime=performance.now();
  const plateRoot=H3+"/tail_live/vd_stage/pack/rtx/";
  const pack=await readJson(plateRoot+"pack.json");
  const [main,extra]=await Promise.all([readBytes(plateRoot+"rest.bin"),readBytes(plateRoot+"overlays.bin")]);

  // A delayed click leaves enough time to upload the live room in
  // separate light layers. Near the end, keep the standby picture and
  // defer the one large allocation until the last animation callback.
  if((ctx.vd?.position?.()??1)>0.565)await ctx.vd?.afterMove?.();
  Object.assign(still,await VDH("room plates upload",device,()=>roomPlates(device,main,extra,pack.layout)));   // VV
  vdDrop("rest indices",main); vdDrop("overlay indices",extra);
    return {plateTime,pack};
  });
  const nextLut=later(()=>readNpyP(ctx,"lut"));
  const nextRadius=later(()=>readNpyP(ctx,"radius"));

  await VDM("rule buffers");
  const nextDepth=later(async()=>await readNpyP(ctx, RIB ? `${RBD}/prep/still_depth.npy` : "still_depth"));
  const nextBake=later(async()=>{
  const meta = await readJson(GA + "/bake.json");
  const bk = { meta, sh: {}, mdir: {} };
  for (const k of ["sun_ind", "sky", "lamp", "screen", "ceiling"]) {
    bk.sh[k] = (await readNpyP(ctx, `${GA}/bake/sh_${k}.npy`)).data;
    bk.mdir[k] = (await readNpyP(ctx, `${GA}/bake/maindir_${k}.npy`)).data;
  }
  bk.vis = (await readNpyP(ctx, `${GA}/bake/sun_vis.npy`)).data;
    return bk;
  });
  // VY: stock=net: her whole stocking, simulated on the graphics chip (vy_net/net.mjs); it answers the same calls as zcMake's pull
  const net=()=>createStocking({device,res,read:n=>window.runner.read("/live/vy_net/"+n),range:(n,o,k)=>window.runner.readRange("/live/vy_net/"+n,o,k),leg:()=>LEG,full:()=>still.full,weights:()=>WCUR,clock:()=>VB_LIVE?VB_LIVE.lastMs:performance.now(),job:(s,f)=>VDH(s,device,f)});
  if(prm.stock==="net")ZC_SEEN=[1096,744,1368,1024];
  const earlyPull=concurrent && prm.earlyfabric!=="0" && prm.prime==="1" && prm.stocking!=="0" ?
    prm.stock==="net" ? net() : zcMake(ctx,{device,res,spec:{items:[],mode:"step",text:"feed"},read8}) : null;
  if(earlyPull){ZCP=earlyPull;earlyPull.prepareEarly();}   // VD

  // RD: RA's cloth beside the page (its DEFAULTS; a c_* parameter would be recorded, none is used by RD) and the ribbons' tie
  let cloth = null, rdm = null;
  if (prm.cloth !== "0") {
    const cparams = {};
    for (const [k, v] of Object.entries(prm)) if (k.startsWith("c_")) cparams[k.slice(2)] = Number(v);
    await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
    await VDM("drain 1225");   // VD
    cloth = await VDH("cloth", device, () => createCloth(device, { rule: shapes, restBuf, dispBuf, nPoints: N, errors: be.errors, params: cparams, shareCloth: prm.overlapcloth !== "0" }));   // VX: VDH: the host is told of it; the room's plates ask for the hold beside it
    await VDM("cloth made");   // VD
    await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
    await VDM("drain 1228");   // VD
    rdm = await createTie(device, { cloth, errors: be.errors });
    await VDM("rd made");   // VD
    res.cloth = { CLOTH_VERSION, params: cloth.params, overrides: cparams, bytes: cloth.bytes, rdBytes: rdm.bytes, prestress: cloth.prestress, meta: { nSoft: cloth.meta.nSoft, nTri: cloth.meta.nTri, nEdges: cloth.meta.nEdges, NN: cloth.meta.NN, origin: cloth.meta.origin, box: cloth.meta.box } };
  }
  // ---- the drawing (GC's copy), its light buffer = GB's model's output
  const cam = cameraA1(await readJson(ctx.inputs.camera));
  const camU = cameraUniform(cam);
  await VDM("camera read");   // VD
  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  await VDM("drain 1294");   // VD
  const lut = createLutTexture(device, await nextLut());
  await VDM("lut read");   // VD
  const radBuf = mk((await nextRadius()).data, "gc-rad");
  await VDM("radius read");   // VD
  const outBuf = mkEmpty(N * 60, "gc-light-out");

  if (!RIB || prm.level!=="A" || W!==2048 || H!==1152 || prm.props!=="1")
    throw Error("The packed scene requires A1 with props");

  const nextTabs=later(async()=>{
    const tabs=[];
    for(let j=0;j<7;j++){
      const pause=VDP("tab "+j); if(pause)await pause;
      tabs.push(await readNpyP(ctx,RBD+"/prep/tab"+j+".npy"));
    }
    return tabs;
  });

  const nextLight=later(async()=>{
    if((ctx.vd?.position?.()??1)>0.82)await ctx.vd?.afterMove?.();
  const bk=await nextBake(),meta=bk.meta;
  await VDM("bake read");   // VD
  const fz = await readJson(GB + "/frozen.json");
  const fp = fz.params;
  // LC: the hair's light from an LC light file (--param light=<json under tail_live>: {variant, params, still, carried}); absent: GB's frozen
  // numbers exactly as LB's page; --param lset=k:v,k:v overrides single light params (development runs only)
  const lcl = prm.light ? await readJson(H3 + "/tail_live/" + prm.light) : null;
  const lvar = (lcl && lcl.variant) || fz.variant;
  const LM = await VDH("light model", device, () => createLightModel(device, { N, geo: { restBuf, dispBuf, zeroDispBuf, radBuf, outBuf, fibreOff: off32 }, bake: bk, eye: cam.eye, variant: lvar, errors: be.errors }));   // VV

    return {bk,meta,fz,fp,lcl,lvar,LM};
  });
  const {plateTime,pack}=await nextRoom();
  await VDM("room plates");
  SCP = null; SCM = null;   // SC
  if (prm.props !== undefined && prm.props !== "0") {   // SC: the four things (sc_props_gpu.mjs header), written into the still pictures before anything reads them
    if (prm.props !== "1") throw new Error("SC: --param props=1");
    if (String(prm.level) !== "A") throw new Error("SC: props at level A only");
    await device.queue.onSubmittedWorkDone();
    SCP=await nextProps();
    SCM = createLiveMotion({ SB: SCP.SB, spec: SCP.spec, sha256: (b) => ctx.sha256(b), vcwin: prm.vcwin === "1", vjcap: prm.vjlogcap ? Number(prm.vjlogcap) : 0 });   // VB
    await VDM("props made");   // VD
    await SCP.startup(SCM.startMats);
    await VDM("props startup");   // VD
    res.sc = { version: SC_VERSION, boxes: SCP.st.boxes, materials: SCP.st.materials, gbuffer: SCP.st.gbuffer, bytesAtStart: SCP.st.bytes, P0: SCM.P0, paths: SCM.st.paths, proppose: SCM.st.proppose, mayClick: SCM.st.mayClick, crystals: SCP.st.crystals };   // SD: crystals
  }
  SC_BOXES = prm.scbox === "1" ? (await readJson(H3 + "/tail_live/sa_room/boxes.json")).boxes.map((b) => b.box) : null;   // SC (SC2, a diagnostic like gpuby: hashes only, after the frame)
  still.depth = be.textureFromNpy(await nextDepth(), { label: "still_depth" }).gpu;   // RB
  await VDM("still depth read");   // VD
  const RW = CROP[2] - CROP[0], RH = CROP[3] - CROP[1];
  still.tabs = device.createTexture({ size: [RW, RH, 7], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: "gc-tabs" });
  const tabs=await nextTabs();
  res.tabs = {};
  for (let j = 0; j < 7; j++) {
    const t=tabs[j]; tabs[j]=null;   // FA: the table remade on the new FULL; RB: RB's
    if (t.shape[0] !== RH || t.shape[1] !== RW || t.shape[2] !== 4) throw new Error("tab shape " + t.shape);
    device.queue.writeTexture({ texture: still.tabs, origin: { x: 0, y: 0, z: j } }, t.data, { bytesPerRow: RW * 16, rowsPerImage: RH }, [RW, RH, 1]);
    res.tabs[j] = await ctx.sha256(t.data);
  }
    await VDM("tabs read");   // VD
  const geo = { rest: restBuf, disp: dispBuf, rad: radBuf, light: outBuf, off: offBuf, nPoints: N, nFibres: F };
  // ---- GA's bake and GB's model with its frozen numbers (RB: made before the renderer, the ribbons read its textures)
  const {bk,meta,fz,fp,lcl,lvar,LM}=await nextLight();
  await VDM("light model made");
  let nextCarried=later(()=>readBytes(H3+"/tail_live/lc_hair/prep/carried.q16"));   // VD
  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads drained before the next (exact: the GPU order is unchanged)
  await VDM("drain 1342");   // VD
  for (const k of Object.keys(bk.sh)) bk.sh[k] = null; for (const k of Object.keys(bk.mdir)) bk.mdir[k] = null; bk.vis = null;   // QB rework: the bake's arrays let go once uploaded (bk.meta kept)
  LM.setParams({ kappa: fp.kappa, m: fp.m, kd: fp.kd, hi: prm.lhi ? Number(prm.lhi) : fp.hi, msun: fp.msun });   // LA: lhi
  if (lcl && lcl.params) LM.setParams(lcl.params);   // LC
  if (prm.lset) LM.setParams(Object.fromEntries(String(prm.lset).split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split(":"); return [k, Number(v)]; })));   // LC
  const stp = { kappa: fp.kappa, m: fp.m, msun: fp.msun, ...((lcl && lcl.still) || {}) };
  if (prm.t_law !== "0") stp.cap = SHADOW.cap;   // VW   // LC: the still scene's shadow numbers
  res.model = { frozenUtc: fz.frozen_utc, variant: lvar, params: LM.params, dD: LM.dD, lightFile: prm.light || null, still: stp };
  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  const rib = RIB ? await makeRib(ctx, { device, readNpyP, readJson, rdm, cloth, LM, meta, fp, still, CROP, camU, cam, W, H, errors: be.errors, res, prm, be }) : null;   // RB; RC: cloth, be
  await VDM("ribbons made");   // VD

  res.plate={...pack.plate,layout:pack.layout,uploadSectionMs:performance.now()-plateTime};

  if (res.rib.staticDepthSha256!==res.plate.ribbon.after)throw Error('ribbon depth was not uploaded')

  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  await VDD();   // VD
  await VDA("renderer");   // XC rework 1: a marker   // VX: and a hold of the main line's own, before the hair asks for one beside it
  const hairReady = VDH("hair", device, () => VDS.tail.ready()); hairReady.catch(() => {});   // VX: its failure is met where it is awaited, below
  const R = await createTailRendererGC(device, { lut, lo: LO, hi: HI, geo, still, region: CROP, W, H, kernel: "tent", M: Number(prm.M || 3), errors: be.errors, ...(prm.accu ? { accUFormat: prm.accu } : {}), ...(prm.indexed ? { indexed: prm.indexed === "1" } : {}), ...(rib ? { rib } : {}), vw: prm.t_law !== "0", tiled: prm.t_tiles !== "0" });   // RB: rib   // VW: vw, tiled
  await VDM("renderer made");
  Object.assign(res.tail, await hairReady); await VDM("new tail ready");   // VW
  if(prm.wakeprime!=="0")res.primedDraw=R.primeIndirect();   // VD
  if (rib) rib.setDepth1(R.T.depth1);   // RB
  if (rib) await applyShade(ctx, { R, readJson, readNpyP, prm, res });   // LB: before prepare(), so the stored difference holds the shade; LB REPAIR: readNpyP for the prox map
  await VDM("shade applied");   // VD
  // QA: the drawing's levers, before prepare()
  const qaApply = async () => {
    if (!R.setQa) { if (QA.qkeys || QA.fstep > 1 || QA.sres) throw new Error("QA: a drawing lever needs strandsmod=qa_levers/strands_qa.mjs"); return null; }
    return R.setQa({ keysco: QA.qkeys, step: QA.fstep, ...(QA.fws !== null ? { wscale: QA.fws } : {}), sres: QA.sres });
  };
  res.qa = { levers: { ...QA }, drawing: await qaApply() };
  await VDM("qa set");   // VD
  if (QA.rct && !(rib && rib.setRct)) throw new Error("QB: rct needs the ribbons' copy with the table (ribmod=qb)");
  if (rib && rib.setRct) rib.setRct(QA.rct);   // QB step 7: rc_filter's weight table (before prepare(): the stored look holds it)
  const ONES = [1, 1, 1, 1, 1];
  // WA: the run's weights (tod.json through wa_tod.mjs); ONES stays for prepare()'s own all-ones draw (H, the stored difference)
  const tod = await readJson(H3 + "/tail_live/wa_weights/tod.json");
  WCD = prm.tod !== undefined ? wcDay(prm, tod) : null;   // WC: one time parameter (wc_tod.mjs)
  SC_TOD = tod;   // SC
  WAS = WCD ? { at: WCD.at, dynamic: WCD.dynamic, desc: { wc: WCD.desc } } : waSchedule(prm, tod);   // WC: the day's schedule (else WA's)
  WA_SET = (w) => R.setUniforms(camU, w, { fx: cam.fx, widthScale: 1 });
  WCUR = WAS.at(0).slice();
  WA_CHANGES.length = 0;
  res.wa = { version: WA_TOD_VERSION, todSha256: await ctx.sha256(new TextEncoder().encode(JSON.stringify(tod))), desc: WAS.desc, w0: waRow(), dynamic: WAS.dynamic };
  res.wc = WCD ? { ...WCD.desc, version: WC_TOD_VERSION, sched: prm.sched || null } : null;   // WC
  WA_SET(WCUR);   // WA: was R.setUniforms(camU, ONES, ...)
  await VDM("weights set");   // VD
  // (RB: GA's bake and GB's model are made above, before the renderer)
  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  const ST = await createStillShadow(device, { dTex: LM.textures.dTex, shadowBox: LM.B.shadowBox, dD: LM.dD, h: 0.004, origin: meta.probe_grid.origin, toSun: meta.sun.to_sun, tabs: still.tabs, regionW: RW, regionH: RH,
    params: stp, outRest: R.T.reg.createView({ dimension: "2d-array", baseArrayLayer: 5, arrayLayerCount: 2 }),
    outNow: R.T.tn.createView({ dimension: "2d-array" }), errors: be.errors });
  ST.setHalf(QA.gh);   // QB step 7: the still pass at half resolution (before prepare(): the rest values are made the same way)
  if (prm.t_law !== "0") { res.tail.mend = await VDS.tail.takePicture(R, still); }   // VW
  await VDM("still shadow made");   // VD

  const submit = (fn) => { const enc = device.createCommandEncoder(); fn(enc); device.queue.submit([enc.finish()]); };
  const readCnt = async () => Array.from(new Uint32Array((await readBuffer(LM.B.cnt, 64)).buffer));
  async function readTex(tex, box, layer = 0) {
    const [x0, y0, x1, y1] = box, cw = x1 - x0, ch = y1 - y0, bpr = Math.ceil((cw * 16) / 256) * 256;
    const rb = device.createBuffer({ size: bpr * ch, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex, origin: { x: x0, y: y0, z: layer } }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: ch }, [cw, ch, 1]);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(rb.getMappedRange()), o = new Uint8Array(cw * 16 * ch);
    for (let y = 0; y < ch; y++) o.set(src.subarray(y * bpr, y * bpr + cw * 16), y * cw * 16);
    rb.unmap(); rb.destroy();
    return new Float32Array(o.buffer);
  }
  // one read per readback (no "read until two agree": with the compose targets loaded the zero tiles do not occur, and
  // a read that is wrong must show in GC7's scan, not be hidden by re-reading)
  const readLin = (box) => readTex(R.T.lin, box);
  // HB: the 8-bit picture read with its staging buffer destroyed at once (be.readTexture's were left to the collector, and
  // with HB's faster frames the GPU process passed the memory rule in a run that saves every frame); the same bytes
  async function read8(tex = null) {   // QB: tex = the texture to read (default out8)
    const bpr = W * 4, rb = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex || R.T.out8 }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: H }, [W, H, 1]);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(rb.getMappedRange()), o = new Uint8Array(W * H * 3);
    for (let i = 0, j = 0; i < W * H; i++, j += 4) { o[3 * i] = src[j]; o[3 * i + 1] = src[j + 1]; o[3 * i + 2] = src[j + 2]; }
    rb.unmap(); rb.destroy();
    return o;
  }
  const crop8 = (full) => { const [x0, y0, x1, y1] = CROP, cw = x1 - x0, ch = y1 - y0, o = new Uint8Array(cw * ch * 3); for (let y = 0; y < ch; y++) o.set(full.subarray(((y0 + y) * W + x0) * 3, ((y0 + y) * W + x1) * 3), y * cw * 3); return o; };
  const encDraw = (enc) => { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu" }); };
  // the light and the still scene's transmittance for the positions now in dispBuf
  const liveLight = () => submit((enc) => { LM.clearCounters(enc); LM.encodeLive(enc); ST.encode(enc, "now"); });

  // ---- prepare: GB's M(rest) and its carried light; GC's Trest; the stored look D; accU_rest, cov_rest, H
  async function prepare({ light = true } = {}) {   // QA-R: light = false skips the light's part (carried, M(rest), Trest, the light at rest), which no lever touches
    if (light) {   // QA-R

    const radiance=await (nextCarried?nextCarried():readBytes(H3+"/tail_live/lc_hair/prep/carried.q16")); nextCarried=null;
    await carriedLayers(device,LM.B.carried,radiance,N);
    res.encodedCarriedSha256=await ctx.sha256(radiance);
    vdDrop("carried light",radiance);
    await VDM("carried read");   // VD
    submit((enc) => { LM.clearCounters(enc); LM.encodeRest(enc); ST.encode(enc, "rest"); enc.clearBuffer(dispBuf); });
    if (VDS.tail) { VDS.tail.tips(LM.B).then((r) => { res.tail.tips = r; }, (e) => be.errors.push("VW: tips: " + e.message)); }   // VW
    if (prm.msave === "1") {   // LC: M(rest) as the model keeps it (8 u32 a point: 15 f16 values, pairs packed low first)
      await device.queue.onSubmittedWorkDone();
      const mr = new Uint32Array((await readBuffer(LM.B.mrest, N * 32)).buffer);
      res.mrest = await ctx.writeNpy("mrest_u32.npy", { dtype: "uint32", shape: [N, 8], data: mr });
    }
    if (prm.rebuild === "1") {   // LC: the carried light rebuilt with THIS model's M(rest) (GB's step 4 recipe, cs_rebuild), FA's light_v0 / src / rr
      const P0 = H3 + "/tail_live/fa_frame/prep/";
      const lv0 = await readNpyP(ctx, P0 + "light_v0.npy"), src = await readNpyP(ctx, P0 + "src_dd10.npy"), rr = await readNpyP(ctx, P0 + "rr_dd10.npy");
      LM.setRebuildInputs({ lv0: lv0.data, src: new Uint32Array(src.data.buffer, src.data.byteOffset, src.data.length), rr: rr.data });
      submit((enc) => LM.encodeRebuild(enc));
      await device.queue.onSubmittedWorkDone();
      const cb = new Float32Array((await readBuffer(LM.B.carried, N * 60)).buffer);
      res.rebuiltCarried = await ctx.writeNpy("carried_rebuilt.npy", { dtype: "float32", shape: [N, 5, 3], data: cb });
      res.rebuildCnt = await readCnt();
    }
    liveLight();
    }   // QA-R: end of the light's part
    R.setFlags({ stepFour: 0, debug: 0, law: prm.t_law !== "0" ? 1 : 0 });   // VW: law
    // first H (the still scene's source depends on it), then the per-group rest frames with that still scene
    R.setUniforms(camU, ONES, { fx: cam.fx, widthScale: 1 });
    submit((enc) => { encDraw(enc); R.encodeCapture(enc); });
    for (let g = 0; g < 5; g++) {
      const w = [0, 0, 0, 0, 0]; w[g] = 1;
      R.setUniforms(camU, w, { fx: cam.fx, widthScale: 1 });
      submit((enc) => { encDraw(enc); R.encodeKeepGroup(enc, g); });
    }
    submit((enc) => R.encodeDprep(enc));
    WA_SET(WCUR);   // WA: the weights in force (was ONES)
    R.setFlags({ stepFour: 1 });
    await device.queue.onSubmittedWorkDone();
    if (prm.saveprep === "1") {
      const all = new Float32Array(RW * RH * 7 * 4);
      for (let l = 0; l < 7; l++) {
        const a = await readTex(R.T.reg, [0, 0, RW, RH], l);
        for (let i = 0; i < RW * RH; i++) for (let c2 = 0; c2 < 4; c2++) all[(i * 7 + l) * 4 + c2] = a[4 * i + c2];
      }
      res.prepReg = await ctx.writeNpy("prep_reg.npy", { dtype: "float32", shape: [RH, RW, 7, 4], data: all });
      const tn = new Float32Array(RW * RH * 8);
      for (let l = 0; l < 2; l++) { const a = await readTex(R.T.tn, [0, 0, RW, RH], l); for (let i = 0; i < RW * RH; i++) for (let c2 = 0; c2 < 4; c2++) tn[(i * 2 + l) * 4 + c2] = a[4 * i + c2]; }
      res.prepTnAtRest = await ctx.writeNpy("prep_tn_rest.npy", { dtype: "float32", shape: [RH, RW, 2, 4], data: tn });
      let neq = 0;
      for (let i = 0; i < RW * RH; i++) for (let l = 0; l < 2; l++) for (let c2 = 0; c2 < 4; c2++) if (Object.is(tn[(i * 2 + l) * 4 + c2], all[(i * 7 + 5 + l) * 4 + c2]) === false) neq++;
      res.tnEqualsTrAtRest = { floatsDiffer: neq };
    }
  }
  if (qaHoldOn() && R.setQa) {   // QB: level A's rest frame and the level's own, kept
    const keep = { ...QA };
    Object.assign(QA, { rct: 0, gh: 0 });   // QB: level A's drawing (step 7's switches off too)
    if (rib && rib.setRct) rib.setRct(0);
    ST.setHalf(0);
    await R.setQa({ keysco: QA.qkeys, step: 1, wscale: 1, sres: 0 });
    await prepare();
    WA_SET(WCUR);   // WA: level A's rest frame at the weights in force (was ONES)
    const waKeepA = (WAS.dynamic || parseLeg(prm)) ? await keepGroups(   // XD rework 1: || the leg on
     device, { R, camU, cam, encDraw, region: CROP, label: "wa-keep-hold0" }) : null;   // WA
    submit((enc) => encDraw(enc));
    DISP = await makeDisplay(device, R.T.out8);   // VK: async (VK1)
    HOLD0 = DISP.T.hold0;
    submit((enc) => enc.copyTextureToTexture({ texture: R.T.out8 }, { texture: HOLD0 }, [W, H, 1]));
    await device.queue.onSubmittedWorkDone();
    res.qaHold = { levelARestSha256: await ctx.sha256(await read8()), prepClampLevelA: await readCnt(), displayTexBytes: DISP.bytes };
    Object.assign(QA, keep);
    if (rib && rib.setRct) rib.setRct(QA.rct);
    ST.setHalf(QA.gh);
    if (QA.gh) submit((e) => ST.encode(e, "rest"));   // QB step 7: the rest values made as the level makes the live ones (dTex holds the rest density)
    res.qaHold.drawingAfter = await qaApply();   // the level's levers again, then prepare()'s look part (the light's part is done)
    await prepare({ light: false });   // QA-R (round 2b): the light's part once only
    liveLight();   // QB: the light and the still pass at rest as the level computes them (gh), then the level's own rest frame
    WA_SET(WCUR);   // WA: at the weights in force (was ONES)
    const waKeepO = WAS.dynamic ? await keepGroups(device, { R, camU, cam, encDraw, region: CROP, label: "wa-keep-own" }) : null;   // WA
    submit((enc) => encDraw(enc));
    submit((enc) => enc.copyTextureToTexture({ texture: R.T.out8 }, { texture: DISP.T.own }, [W, H, 1]));
    await device.queue.onSubmittedWorkDone();
    res.qaHold.ownRestSha256 = await ctx.sha256(await read8());
    if (WAS.dynamic) { DISP.setRemake(await makeWRest(device, {   /* VK: async (VK1) */ lut, still, region: CROP, keep: { hold0: waKeepA, own: waKeepO }, errors: be.errors })); res.wa.kept = ["hold0", "own"]; XC_KEPT = waKeepA; } else if (waKeepA) XC_KEPT = waKeepA;   // WA; XC: XC_KEPT; XD rework 1: levels B to D with the leg
  } else await prepare();
  await VDM("prepare done");   // VD
  if (!DISP) { DISP = await makeDisplay(device, R.T.out8, true);   /* VK: async (VK1) */ res.qaHold = { aMode: true, displayTexBytes: DISP.bytes };
    if (WAS.dynamic || (SCM && SCM.st.mayClick)) { const k = await keepGroups(device, { R, camU, cam, encDraw, region: CROP, label: "wa-keep-hold0" });   /* SC: || a prop path that may click the switch */ XC_KEPT = k; DISP.setRemake(await makeWRest(device, {   /* VK: async (VK1) */ lut, still, region: CROP, keep: { hold0: k, own: null }, errors: be.errors })); res.wa.kept = ["hold0"]; } }   // WA: level A's rest per group (prepare() left the hair at rest)   // QB REPAIR (QB3): level A's display in mode sleep (makeDisplay's aMode)
    await VDM("display and kept groups");   // VD
  if (SCP) await SCP.setHold({   /* VK: async (VK1) */ lut, LO, HI, region: CROP, regTex: R.T.reg, COV_LO, VT: WGSL_VIEW_TRANSFORM });   // SC: HOLD0's moved rectangles
  CLK = null;   // WB: the clock, after everything above (the page's start-up unchanged)
  const wcClock = !!WCD && prm.clock === undefined;   // WC: with tod and no clock= the clock shows the day's time (clock=0: none; clock=HH:MM:SS: WB's)
  const T0c = wcClock ? WCD.t0 * 60 : parseClock(prm.clock);   // WC: (was parseClock(prm.clock))
  res.clock = { version: CLOCK_VERSION, param: prm.clock === undefined ? null : String(prm.clock), clockf: prm.clockf === undefined ? 0 : Number(prm.clockf), on: T0c !== null };
  const clockDir = prm.clockdir === undefined ? "wd_shadow" : String(prm.clockdir);   // WD: the clock's data (default: the larger crop with the pendulum's shadow)
  if (!Object.hasOwn(WB_DIRS, clockDir)) throw new Error("WD: --param clockdir=" + Object.keys(WB_DIRS).join("|") + " (got " + clockDir + ")");   // WD
  WB_CROP = WB_DIRS[clockDir].crop;   // WD
  const WBD = WB_ROOT + WB_DIRS[clockDir].dir;   // WD
  res.clock.dir = clockDir;   // WD
  if (T0c !== null) {
    await device.queue.onSubmittedWorkDone();
    const C = await readJson(WBD + "/clock.json");
    const index = await readJson(WBD + "/bake/index.json");
    const view = (b, T) => (b.byteOffset % 4 === 0 ? new T(b.buffer, b.byteOffset, b.byteLength / 4) : new T(b.slice().buffer));   // no copy when aligned (memory)
    const idx = view(await readBytes(WBD + "/bake/idx.u32"), Uint32Array);
    const val = clockLayers(await readBytes(WBD + "/bake/val.q16"),idx.length);
    if (idx.length * 16 !== val.length || idx.length !== index.entries) throw new Error("WB: bake sizes");
    if (C.crop.join(",") !== WB_CROP.join(",")) throw new Error("WB: clock.json crop differs from WB_CROP");
    if (String(index.crop) !== String(C.crop)) throw new Error("WD: the clock's bake and clock.json name different crops");   // WD
    if (wdHit(C.crop, CROP) || wdHit(C.crop, prm.stock === "net" ? ZC_SEEN : ZC_REG)) throw new Error("WD: the clock's crop reaches into the hair's region or the stocking's");   // WD: the clock composes its crop from the still pictures alone
    if (SCP) for (const sb of SCP.st.boxes) if (sb.rect && wdHit(C.crop, sb.rect)) throw new Error("WD: the clock's crop reaches into the rectangle the props draw again (" + sb.name + ")");   // WD: a moved prop writes its rectangle again; the clock would not know
    VB_LIVE.clk = { Th: WCD.t0 * 60, Tp: WCD.t0 * 60 };   // VB
    const timeAt = wcClock ? (() => VB_LIVE.clk) : null;   // VB: the feed's time
    CLK = await createClock(device, { lut, lo: LO, hi: HI, full: still.full, W, H, C, index, idx, val, T0: T0c + res.clock.clockf, timeAt, errors: be.errors });   // WC: timeAt
    await VDM("clock made");   // VD
    res.clock.wcDay = wcClock;   // WC
    await device.queue.onSubmittedWorkDone();
    res.clock.T0 = T0c + res.clock.clockf; res.clock.crop = C.crop; res.clock.bytes = CLK.bytes; res.clock.hourStepMin = CLK.hourStepMin;
    res.clock.bakeIdxSha256 = await ctx.sha256(idx); res.clock.bakeValSha256 = await ctx.sha256(val); res.clock.at0 = CLK.at(0);
    await VDM("clock checked");   // VD
  }
  await VDD();   // VD
  XCM("startup end");   // XC rework 1: a marker
  LEG = null; XC_COVLO = COV_LO;   // XC: the leg, after everything above (the page's start-up unchanged)
  const legSpec = parseLeg(prm);   // XC
  res.leg = { version: LEG_VERSION, spec: legSpec };   // XC
  if (legSpec) {   // XC
    await device.queue.onSubmittedWorkDone();
    LEG = await createLeg(device, { spec: legSpec, lut, lo: LO, hi: HI, W, H, full: still.full, R, region: CROP, ribTex: rib ? rib.T.ribM : null, COV_LO, clockCrop: CLK ? CLK.crop : null,
      errors: be.errors, readJson, readRange: (p, o, n) => window.runner.readRange(p, o, n) });
    if (XC_KEPT) LEG.setKept(XC_KEPT);
    await VDD();   // VD
    XCM("leg made");   // XC rework 1: a marker
    Object.assign(res.leg, { B: LEG.B, swingEnd: LEG.swingEnd, seqLength: LEG.seq.length, poseTag: LEG.poseTag, maxN: LEG.maxN, kept: !!XC_KEPT });
  }
  ZCP = earlyPull;   // ZC: the pull's controller (it makes nothing until the first pointer goes down)
  {
    const zcSpec = prm.stocking === "0" ? null : { items: [], mode: "step", text: "feed" };   // VB: the pulls are the feed's   // step 7 (2026-12-18): stocking=0 makes no pull
    if (zcSpec) {
      if (!LEG) throw new Error("ZC: a pull needs the leg (--param leg=...)");
      ZCP=earlyPull??(prm.stock==="net"?net():zcMake(ctx,{device,R,res,spec:zcSpec,read8}));   // VY
      await VDM("fabric controller made");   // VD
    } else res.zc = { spec: null, made: false };
  }
  res.prepClamp = await readCnt();
  await VDM("prepClamp read");   // VD
  const diagnostics = ["qacfg","sres"];
  res.weighted = Boolean(prm.weighted === "1" && R.prepareWeighted && prm.level === "A" &&
    QA.lrate === 1 && QA.dhz === 1 &&
    !diagnostics.some(k => prm[k]));
  if (res.weighted) await LM.attachWeighted(R);
  await VDM("weighted attached");   // VD
  if (res.weighted && prm.history === "1") res.history = await R.prepareHistory();
  await VDM("history prepared");
  res.tail.shapes = await VDS.tail.takeShapes(shapes, { restBuf, dOutBuf: dispBuf });   // VW: the hair's landing on the still shapes
  await VDM("rule made");
  if(cloth?.bindCloth){
    await cloth.bindCloth();
    await VDM("cloth pipelines ready");
  }   // VD
  if (VDS.packSave) { if (!XC_KEPT) throw new Error("VD: pack=save needs the kept groups"); await vdSavePack(ctx, { device, res, still, kept: XC_KEPT, R }); await VDA("pack saved"); }   // VD
  await runSleep(ctx, { device, be, res, N, tail: VDS.tail, LM, R, ST, prm, readBuffer, dispBuf, read8, crop8, cloth, rdm, readLin });   // RD: cloth, rdm   // VB r2: readLin (vbcov)
  res.wa.changes = WA_CHANGES.slice(0, 400); res.wa.nChanges = WA_CHANGES.length; res.wa.remakes = DISP ? DISP.remakes : 0; res.wa.wEnd = waRow();   // WA
  if (LEG) { const s = { ...LEG.st }; delete s.perFrame; res.leg.st = s; res.leg.bytesAtEnd = LEG.bytes; }   // XC
  res.errors = be.errors.slice();
  return res;
}
export const VD_VERSION = "vd-live-1";   // VD
// VD: THE DEFAULT EXPORT. The session's state (marks, pack, ctx.vd) made anew, the page's own function run (with ctx.vd.prefix its two
// VD writers prefixed), the mark "end", res.vd; with ctx.vd present everything the module holds is let go (vdRelease).
export default async function (ctx) {   // VD
  const prm0 = ctx.params || {};   // VD
  if (prm0.marks !== undefined && !["0", "1", "2"].includes(String(prm0.marks))) throw new Error("VD: --param marks=0|1|2");   // VD
  if (prm0.pack !== undefined && prm0.pack !== "save") throw new Error("VD: --param pack=save (nothing else)");   // VD
  const cv = ctx.vd || null;   // VD
  VDS = { level: Number(prm0.marks || 0), marks: [], ctxvd: cv, prefix: cv && cv.prefix ? String(cv.prefix).replace(/\/*$/, "/") : "", packSave: prm0.pack === "save", wk: null, canvas: null, pack: null, firstPicture: null, stopAt: null, noWrite: !!ctx.noWrite, notWritten: 0 };   // VD   // VR: noWrite (step 7: the room's frame under test=0)
  const c2 = VDS.prefix ? { ...ctx, writeNpy: (rel, npy) => ctx.writeNpy(VDS.prefix + rel, npy), writeJson: (rel, o) => ctx.writeJson(VDS.prefix + rel, o) } : ctx;   // VD
  let res = null, failed = true;   // VD
  try { res = await vdMain(c2); failed = false; }   // VD
  finally {   // VD
    try { await VDA("end"); } catch { VDS.marks.push({ name: "end", t: +performance.now().toFixed(2), heap: null, total: null }); }   // VD
    if (res) res.vd = { version: VD_VERSION, timeOrigin: performance.timeOrigin, marksLevel: VDS.level, marks: VDS.marks, prefix: VDS.prefix || null, pack: VDS.pack, firstPicture: VDS.firstPicture, stopAt: VDS.stopAt, hooks: cv ? Object.keys(cv) : null, released: null, lean: VD_LEAN /* VD4 */ };   // VD
    if (cv) { const rl = await vdRelease(failed); if (res) res.vd.released = rl; }   // VD
  }   // VD
  return res;   // VD
}   // VD
// VD: let go of everything the module holds (only with ctx.vd). The normal end path already ended the hair worker (Wk.terminate) and the
// VD fabric's (ZCP.finish); after a throw they are ended here. Every module-level variable that can hold GPU objects or big arrays is cleared.
async function vdRelease(failed) {   // VD
  const out = { failed, worker: null, zc: null, canvasRemoved: false, vbLiveDeleted: false, cleared: [] };   // VD
  VDS.preparing?.close(); VDS.preparing=null;
  if (failed && VDS.wk) { try { VDS.wk.terminate(); out.worker = "terminated after a throw"; } catch (e) { out.worker = String(e); } }   // VD
  if (failed && ZCP) { try { await Promise.race([ZCP.finish(), new Promise((ok) => setTimeout(ok, 3000))]); out.zc = "finish called after a throw"; } catch (e) { out.zc = String(e); } }   // VD
  if (VDS.canvas && VDS.ctxvd && VDS.ctxvd.removeCanvas) { VDS.canvas.remove(); out.canvasRemoved = true; }   // VD
  if (window.vbLive !== undefined) { delete window.vbLive; out.vbLiveDeleted = window.vbLive === undefined; }   // VD
  VB_LIVE = null; LEG = null; XC_KEPT = null; XC_COVLO = null; ZCP = null; SCP = null; SCM = null; SC_TOD = null; SC_BOXES = null;   // VD
  WCD = null; WC_DPREV = null; CLK = null; DISP = null; HOLD0 = null; WAS = null; WCUR = null; WA_SET = null; WA_CHANGES.length = 0;   // VD
  WC_DEV = null; PNG_CV = null; PNG_CX = null; PNG_ID = null; XC_CV = null; XC_CX = null; XC_ID = null;   // VD
  qaTouched = false;   // VD
  out.cleared = ["VB_LIVE", "LEG", "XC_KEPT", "XC_COVLO", "ZCP", "SCP", "SCM", "SC_TOD", "SC_BOXES", "WCD", "WC_DPREV", "CLK", "DISP", "HOLD0", "WAS", "WCUR", "WA_SET", "WA_CHANGES",   // VD
    "WC_DEV", "PNG_CV", "PNG_CX", "PNG_ID", "XC_CV", "XC_CX", "XC_ID", "qaTouched"];   // VD
  VDS.wk = null; VDS.canvas = null;   // VD
  return out;   // VD
}   // VD
// VD: pack=save. Each texture read back whole (rows tight), written with the run's writer under pack/; pack.json names them. Read only:
// VD no pass, no write to any texture the page draws with.
async function vdReadTex(device, tex, w, h, layer, bpt) {   // VD
  const tight = w * bpt, bpr = Math.ceil(tight / 256) * 256;   // VD
  const rb = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: "vd-pack-read" });   // VD
  const enc = device.createCommandEncoder({ label: "vd-pack-read" });   // VD
  enc.copyTextureToBuffer({ texture: tex, origin: { x: 0, y: 0, z: layer } }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: h }, [w, h, 1]);   // VD
  device.queue.submit([enc.finish()]);   // VD
  await rb.mapAsync(GPUMapMode.READ);   // VD
  const src = new Uint8Array(rb.getMappedRange()), o = new Uint8Array(tight * h);   // VD
  for (let y = 0; y < h; y++) o.set(src.subarray(y * bpr, y * bpr + tight), y * tight);   // VD
  rb.unmap(); rb.destroy();   // VD
  return o;   // VD
}   // VD
async function vdSavePack(ctx, { device, res, still, kept, R }) {   // VD
  const t0 = performance.now();   // VD
  await device.queue.onSubmittedWorkDone();   // VD
  const parts = [];   // VD
  const put = async (name, tex, w, h, layers, what) => {   // VD
    if (tex.format !== "rgba32float") throw new Error(`VD pack: ${name} is ${tex.format}, not rgba32float`);   // VD
    const all = new Uint8Array(w * h * 16 * layers);   // VD
    for (let l = 0; l < layers; l++) all.set(await vdReadTex(device, tex, w, h, l, 16), l * w * h * 16);   // VD
    const data = new Float32Array(all.buffer);   // VD
    const shape = layers === 1 ? [h, w, 4] : [layers, h, w, 4];   // VD
    const wr = await ctx.writeNpy(`pack/${name}.npy`, { dtype: "float32", shape, data });   // VD
    parts.push({ name, file: `pack/${name}.npy`, what, format: tex.format, w, h, layers, shape, dataBytes: all.byteLength, dataSha256: await ctx.sha256(all), fileBytes: wr.bytes, fileSha256: wr.sha256 });   // VD
  };   // VD
  for (const g of GROUPS) await put(`still_full_${g}`, still.full[g], W, H, 1, `still.full[${g}] as on the GPU after the hair layers and the props' start pose`);   // VD
  await put("kept", kept, CROP[2] - CROP[0], CROP[3] - CROP[1], 5, "the kept rest pictures of the hair per group (keepGroups), layer g = GROUPS[g], over CROP");   // VD
  await put("reg0", R.T.reg, CROP[2] - CROP[0], CROP[3] - CROP[1], 1, "the renderer's region texture layer 0 (.w = H, .y = cov_rest) over CROP: read by the props' hold patch (sc_hold) after a prop moved; not read by a rest frame with nothing moved");   // VD
  const pack = { what: "VD rest pack (vd_hair.mjs pack=save)", made: new Date().toISOString(), adapter: res.adapter, ad: QB_AD, versions: { ...res.versions, SC_VERSION, CLOCK_VERSION, WA_TOD_VERSION, WC_TOD_VERSION, LEG_VERSION, VD_VERSION },   // VD
    groups: GROUPS, W, H, CROP, LO, HI, restSha256: res.restSha256, tabs: res.tabs, plate: res.plate, todSha256: res.wa ? res.wa.todSha256 : null, w0: WCUR ? WCUR.slice() : null,   // VD
    scBoxes: res.sc ? res.sc.boxes : null, params: res.params, parts, ms: +(performance.now() - t0).toFixed(1) };   // VD
  const wj = await ctx.writeJson("pack/pack.json", pack);   // VD
  VDS.pack = { parts: parts.map((p) => ({ name: p.name, dataSha256: p.dataSha256, fileSha256: p.fileSha256, dataBytes: p.dataBytes })), json: wj.sha256, bytes: parts.reduce((a, p) => a + p.fileBytes, 0), ms: pack.ms };   // VD
}   // VD

// HB: one canvas and one pixel buffer for every frame saved (a new 2048 x 1152 canvas per frame was left to the collector, and
// with HB's faster frames the GPU process passed the memory rule in a run that saves every frame); the same encoder, the same bytes
let PNG_CV = null, PNG_CX = null, PNG_ID = null;
async function pngOf(img, type = "image/png", quality = 0.92) {
  if (!PNG_CV) { PNG_CV = new OffscreenCanvas(W, H); PNG_CX = PNG_CV.getContext("2d", { willReadFrequently: true }); PNG_ID = new ImageData(W, H); }
  const rgba = PNG_ID.data;
  for (let i = 0; i < W * H; i++) { rgba[4 * i] = img[3 * i]; rgba[4 * i + 1] = img[3 * i + 1]; rgba[4 * i + 2] = img[3 * i + 2]; rgba[4 * i + 3] = 255; }
  PNG_CX.putImageData(PNG_ID, 0, 0);
  return new Uint8Array(await (await PNG_CV.convertToBlob({ type, quality })).arrayBuffer());
}

// XC: one canvas for the B crops (legcrop)
let XC_CV = null, XC_CX = null, XC_ID = null;
async function pngBox(img, box) {
  const [x0, y0, x1, y1] = box, bw = x1 - x0, bh = y1 - y0;
  if (!XC_CV) { XC_CV = new OffscreenCanvas(bw, bh); XC_CX = XC_CV.getContext("2d", { willReadFrequently: true }); XC_ID = new ImageData(bw, bh); }
  const d = XC_ID.data;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const s = ((y0 + y) * W + x0 + x) * 3, o = (y * bw + x) * 4; d[o] = img[s]; d[o + 1] = img[s + 1]; d[o + 2] = img[s + 2]; d[o + 3] = 255; }
  XC_CX.putImageData(XC_ID, 0, 0);
  return new Uint8Array(await (await XC_CV.convertToBlob({ type: "image/png" })).arrayBuffer());
}
// ---------------- THE LOOP (runSleep): nothing when nothing moves (HB step 4, PB's STILL state; the three states: the header).
// The page falls ASLEEP after SLEEP_N frames in which no hair moved SLEEP_V metres and the ribbons were as still, if the pushing finger will be
// farther than WAKE_D from the hair in the next frame and the hair is home to the bit. Hair that lies still somewhere else (the hair says so:
// fr.stillN, counted by tail_hairs.mjs) for 60 frames, with the ribbons within 0.5 mm of one place for a second: STILL. In both the finger is asked about
// every frame; within WAKE_D the hair goes on from the state it stopped in, and after a sleep the drawn positions are compared with the last ones.
export const SLEEP = { SLEEP_V: 1e-6, SLEEP_N: 30, WAKE_D: 0.1 };
async function runSleep(ctx, { device, be, res, N, tail, LM, R, ST, prm, readBuffer, dispBuf, read8, crop8, cloth, rdm, readLin }) {   // RD: cloth, rdm   // VB r2: readLin (vbcov)
  const { createGpuTimer, INSTRUMENT_VERSION } = await import("/s2/engine/fast2/pace/instrument_pace2.mjs");
  const { createPresenter } = await import("/live/gpu2/present.mjs");
  const P = await createPresenter(device, { errors: be.errors });
  VDS.canvas = P.canvas; if (VDS.ctxvd && VDS.ctxvd.onCanvas) VDS.ctxvd.onCanvas(P.canvas); await VDM("presenter made");   // VD
  if (prm.last === undefined) throw new Error("VB: mode live needs --param last");   // VB
  const last = Number(prm.last);
  const VCW = prm.vcwin === "1";   // VC
  const keep = VCW ? { has: (f) => (f >= 0 && f <= 140) || (f >= 961 && f <= last) } : new Set(); if (!VCW) for (const [a, b] of [[0, 140], [961, last]]) for (let f = a; f <= b; f++) keep.add(f);   // VC: with vcwin the same frames as a test, not a Set of last - 820 numbers (a week's last would not fit in a Set)
  const pngs = new Set((prm.png || "57,700,959,989,990,995,1017").split(",").map(Number));
  const timer = createGpuTimer(be, null, { ring: 8, maxPasses: 96 });   // VW: 64 -> 96   // RB: 40 -> 64
  const hand = VDS.wk, Wk = tail.worker(hand);   // the finger's worker, and the hair's answers on top of it (tail_hairs.mjs): frameX steps the hair
  await hand.ready;
  await VDM("worker init");   // VD
  let pbAway = false;   // PB: the test switch took the pointer away
  const baseOf = (p) => 2 * (p - 1);   // the finger's first step of frame p (two steps of 1/120 s a frame)
  const nearOf = async (p) => (tail.going() ? 0 : pbAway ? Infinity : (await Wk.near(baseOf(p))).d);   // VW: hair on its way home wakes the page   // PB: pbAway
  // PB: the STILL state's own variables
  const pbStillSw = prm.stillsw !== undefined ? Number(prm.stillsw) : null;
  const pbAlways = prm.stilldraw === "always";
  let still = false, clAnc = null, clN = 0, stillSx = null, pbSleepBlocked = 0, pbStillFrames = 0, pbStillDraws = 0;
  const pbLast = { legTag: null, clk: null };   // what the last drawn frame drew (the leg's pose tag, the clock's hands)
  // PB r2: a STILL frame drawn: the awake path from the kept state (frameEnc without the ribbons' step and their weight's step): the hair
  // where its last step left it, the light, the still pass, the drawing
  const pbStillEnc = (enc, p) => {
    tail.upload(lastRows.rows);   // PB r2 (a queue write: ordered before this frame's submit)
    tail.encode(enc); tail.land(enc);
    if (qaLit(p)) { LM.clearCounters(enc); LM.encodeLive(enc, qaDrawn(p)); }   // PB r2
    if (qaStill(p)) ST.encode(enc, "now");   // PB r2
    if (qaDrawn(p)) { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu" }); }
  };
  let pbStillPos = null;   // PB r2: the drawn positions at STILL's entry
  // VU (2026-12-20): two things of the STILL state that ran in the app's scene about thirty times a second with nothing moving.
  // (a) vuPullWas: a STILL frame is drawn through the awake path for the pull only while a pull is in hand, and on the frame after it
  //     ends (it was `!!ZCP`: with the stocking's pull made, EVERY STILL frame). With no pull in hand ZCP draws and encodes nothing,
  //     and the frame is the page's without a pull: only the clock's layer composed over out8 (the header's own rule).
  // (b) vuStillCheck: the two read-backs after a STILL frame (the drawn positions, 12 N bytes = 27.9 MB compared byte by byte with
  //     STILL's entry, and the cloth's nodes) are a test's. They are made where the run reads its pictures back (every mode but live
  //     with vbread=0), or with stillcheck=1; the app's scene (vbread=0) makes neither, and keeps no copy of the positions.
  let vuPullWas = false;
  const vuStillCheck = prm.stillcheck === "1" || prm.vbread !== "0";
  const pbNoPng = prm.pbpng === "0";   // PB r2
  const pbOut8 = prm.pbout8 === "1";   // PB r2
  const rows = [];
  // VB r2: --param vbcov=x0:y0:x1:y1:m[,...] (any mode sleep run; a measure, off unless given): after each frame the hair's live layer
  // (R.T.lin, its .w the coverage) is read over each rectangle grown by m px and clipped to the hair's region CROP (the hair is
  // drawn nowhere else); per rectangle: in = pixels inside with w > 0, inLo = with w > COV_LO, maxW, near = the least distance
  // (frame pixels, pixel centres i + 0.5) from a pixel with w > 0 outside it to the rectangle (null: none within m), nearAt.
  const VBCOV = prm.vbcov ? (() => {
    const rects = String(prm.vbcov).split(",").map((t) => t.split(":").map(Number));
    return async (p) => {
      const out = [];
      for (const [x0, y0, x1, y1, m] of rects) {
        const b = [Math.max(CROP[0], x0 - m), Math.max(CROP[1], y0 - m), Math.min(CROP[2], x1 + m), Math.min(CROP[3], y1 + m)];
        if (b[2] <= b[0] || b[3] <= b[1]) { out.push({ rect: [x0, y0, x1, y1], box: b, empty: true }); continue; }
        const a = await readLin(b), bw = b[2] - b[0];
        let inN = 0, inLo = 0, maxW = 0, near = Infinity, nearAt = null;
        for (let i = 0; i < a.length / 4; i++) {
          const w = a[4 * i + 3]; if (!(w > 0)) continue;
          const x = b[0] + (i % bw) + 0.5, y = b[1] + Math.floor(i / bw) + 0.5;
          const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0, dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
          if (dx === 0 && dy === 0) { inN++; if (w > XC_COVLO) inLo++; if (w > maxW) maxW = w; }
          else { const d = Math.hypot(dx, dy); if (d < near) { near = d; nearAt = [x - 0.5, y - 0.5]; } }
        }
        out.push({ in: inN, inLo, maxW, near: Number.isFinite(near) ? near : null, nearAt });
      }
      return out;
    };
  })() : null;   // VB r2
  const LCROP = prm.legcrop ? (() => { const [a, b] = String(prm.legcrop).split("-").map(Number); const s = new Set(); for (let q = a; q <= b; q++) s.add(q); return s; })() : null;   // XC
  let asleep = false, stillRun = 0, lastRows = null, prevCrop = null, prevImgSha = null, lastAwakePos = null, sleptXsha = null;
  const events = [];
  const out8 = R.T.out8;
  // RD: the cloth beside the page; the page sleeps only when the hair and the cloth are both still
  const nS = cloth ? cloth.meta.nSoft : 0;
  const flow = Boolean(cloth && prm.level === "A" && prm.stream === "1" && !prm.vbcov && pbStillSw === null);
  const fastCycle = flow && prm.vbread === "0";
  const stats = res.a1 = { flow, fastCycle, framesPacked: 0, advanced: 0, piped: 0 };
  const held = fastCycle && prm.held === "1";
  const overlap = fastCycle && prm.overlap === "1";
  stats.held = held;
  stats.heldOverlaps = 0;
  stats.posChecks = 0;
  let heldDone = null;
  let saved = null;
  let restBitsSha = null;
  stats.sleepChecks = 0;
  stats.wakeChecks = 0;
  async function prepDiff() {   // VK: async (VK1)
    const anchor = device.createBuffer({size:N*12,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.STORAGE});
    const counter = device.createBuffer({size:4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const module = device.createShaderModule({label:"held-byte-check",code:`
@group(0) @binding(0) var<storage, read> a: array<u32>;
@group(0) @binding(1) var<storage, read> b: array<u32>;
@group(0) @binding(2) var<storage, read_write> changed: atomic<u32>;
@compute @workgroup_size(256) fn compare(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&a)) { return; }
  let bits = a[i] ^ b[i];
  if (bits != 0u) {
    let v = vec4u(bits) & vec4u(255u,65280u,16711680u,4278190080u);
    let d = select(vec4u(0u),vec4u(1u),v != vec4u(0u));
    atomicAdd(&changed,d.x+d.y+d.z+d.w);
  }
}`});
    const pipe = await device.createComputePipelineAsync({label:"held-byte-check",layout:"auto",compute:{module,entryPoint:"compare"}});   // VK: async (VK1)
    const group = device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:
      [anchor,R.B.pos,counter].map((buffer,binding)=>({binding,resource:{buffer}}))});
    return {anchor,counter,pipe,group};
  }
  function compareRest(enc) {
    enc.clearBuffer(saved.counter);
    const cp = enc.beginComputePass({label:"held_check"});
    cp.setPipeline(saved.pipe); cp.setBindGroup(0,saved.group);
    cp.dispatchWorkgroups(Math.ceil(N*3/256)); cp.end();
  }
  async function restDifference() {
    const enc = device.createCommandEncoder({label:"check-rest-bytes"});
    compareRest(enc);
    device.queue.submit([enc.finish()]);
    const result = await readBuffer(saved.counter,4);
    return new Uint32Array(result.buffer,result.byteOffset,1)[0];
  }
  function heldValidation(enc,packed,wCh) {
    if (!wCh) return;
    compareRest(enc);
    // The first float of st is the only needed field. Use the last word for the count.
    enc.copyBufferToBuffer(saved.counter,0,packed,60,4);
    stats.posChecks++;
  }
  stats.overlap = overlap;
  stats.dual = 0;
  let flight = null;
  const late = fastCycle && prm.late === "1";
  stats.late = late;
  stats.paced = 0;
  const pace = {previous:-1, completed:0, service:0};
  function accountMotion(row, moving) {
    if (!late) return;
    const start = Math.max(row.a1Submit, pace.previous === row.p - 1 ? pace.completed : 0);
    const cost = row.a1Complete - start;
    if (moving && cost > 0 && cost < 350) {
      // Declines converge fast. Limit jumps due to an isolated stall.
      const prior = pace.service;
      pace.service = !prior ? cost : prior * 0.55 + Math.min(cost,1.15*prior)*0.45;
    }
    pace.previous = row.p;
    pace.completed = row.a1Complete;
  }
  async function beforeSample() {
    // Never exceed two frames. Sampling begins after this fence.
    if (flight) { await flight; flight = null; }
    const q = VB_LIVE?.pending;
    if (!late || !q?.finish || q.row.a1Complete !== undefined) return;
    if (!pace.service) { await q.finish; return; }
    const start = Math.max(q.row.a1Submit, pace.completed);
    // Leave time for an input decision, worker and command encoding.
    const margin = Math.max(4.5,Math.min(14,0.18*pace.service));
    const delay = Math.floor(start + pace.service - margin - performance.now());
    if (delay > 0) {
      let timer;
      stats.paced++;
      try {
        await Promise.race([q.finish, new Promise(resolve=>{timer=setTimeout(resolve, delay);})]);
      } finally { clearTimeout(timer); }
    }
  }
  const slots = Array.from({length: overlap ? 2 : 1}, () => flow && device.createBuffer({ label: "a1-cloth-sync", size: 64 + nS*16,
     usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
  function copyCloth(enc, packed) {
    enc.copyBufferToBuffer(cloth.B.st, 0, packed, 0, 64);
    enc.copyBufferToBuffer(cloth.B.sx, 0, packed, 64, nS*16);
    stats.framesPacked++;
  }
  async function takeCloth(packed) {
    await packed.mapAsync(GPUMapMode.READ);
    try {
      const range = packed.getMappedRange();
      return { bytesChanged: new Uint32Array(range,60,1)[0], st0: new Float32Array(range, 0, 1)[0], sx: new Float32Array(range.slice(64)) };
    } finally { packed.unmap(); }
  }
  if (held) saved = await prepDiff();   // VK: async (VK1)
  if (ZCP && (prm.prime === "1" || prm.stock === "net")) {   // VY: the net is made before the first press, always
    const then = performance.now();
    await ZCP.prime();
    stats.primeMs = performance.now() - then;
    await VDM("fabric primed");   // VD
  }
  let clAwake = false, clStill = true, paused = false, prevSx = null, prevStepMove = 0, sleptSx = null, justWoke = false;
  const readSx = async () => new Float32Array((await readBuffer(cloth.B.sx, nS * 16)).buffer);
  const maxMv = (a, b) => { let m = 0; for (let i = 0; i < a.length; i += 4) { const dx = a[i] - b[i], dy = a[i + 1] - b[i + 1], dz = a[i + 2] - b[i + 2]; const d = dx * dx + dy * dy + dz * dz; if (d > m) m = d; } return Math.sqrt(m); };
  if (cloth) await clothFromRest(device, cloth, dispBuf);
  await VDM("clothFromRest");   // VD
  qaTouched = false; res.qaHoldUsed = !!DISP; if (DISP) DISP.reset();   // QA-R; QB
  // QB: the display's state here, and the pngs written around each event (every level, so that level A's frames pair with a level's)
  let curTex = out8, shownPrev = out8, qbMoved = false, pos0 = null, sx0 = null;
  let anchor=null;
  stats.anchorTicks=0;
  const qbWanted = new Set(), qbRing = [], qbPending = [];
  const qbVid = prm.vid && prm.vid !== "0" ? String(prm.vid).split("-").map(Number) : null;   // QB: --param vid=a-b: every shown frame a..b as vid/f_XXXX.jpg
  const qbWant = (p, n) => { for (let q = p; q <= p + n; q++) qbWanted.add(q); for (const r of qbRing) if (!qbWanted.has(r.p)) { qbWanted.add(r.p); qbPending.push(r); } };
  const frameEnc = (enc, withCloth = true, p = 0, moving = false) => {   // QA: p decides lit / still / drawn (the wake check draws as frame 0 does: everything)
    tail.encode(enc); tail.land(enc);
    if (cloth && withCloth) clothFrame(enc, cloth, rdm, clAwake);   // RD
    if (qaLit(p)) { LM.clearCounters(enc); LM.encodeLive(enc, qaDrawn(p)); }   // QA
    if (qaStill(p)) ST.encode(enc, "now");   // QA
    if (R.rib && R.rib.encodeStep) R.rib.encodeStep(enc);   // LB
    if (qaDrawn(p)) { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu", useBundles: moving, history: !!res.history && withCloth }); }   // QA
  };
  // VB: THE FEED (va_feed/): every tick it turns the clock and the pointer's events into orders for the hair, the things, the fabric, the day and the leg
  const vbTag = () => VB_LIVE.legTag;   // the leg's pose drawn
  let vbTick = null, vbFinish = null;
  {
    const L = VB_LIVE;
    const readJsonVB = async (rel) => JSON.parse(new TextDecoder().decode(await window.runner.read("/live/" + rel)));   // the page's own path   // VI: through the reader (was fetch("/live/" + rel))
    if (!LEG || !LEG.seq.length) throw new Error("VB: mode live needs --param leg=swing:100000000:1 (the swing's rows)");
    if (!WCD || WCD.rate !== 0 || WCD.lampMode !== "auto") throw new Error("VB: mode live needs tod=, todrate=0, lamp=auto");
    L.ticksName = prm.ticks || "clock";
    L.ticks = L.ticksName === "clock" ? null : (await readJsonVB(L.ticksName)).ms;
    L.eventsName = prm.events || "dom";
    const EV = L.eventsName === "dom" ? { dayStartMs: WCD.t0 * 1000, events: [] } : await readJsonVB(L.eventsName);
    if (EV.dayStartMs !== WCD.t0 * 1000) throw new Error(`VB: the events' dayStartMs ${EV.dayStartMs} is not tod= (${WCD.t0 * 1000})`);
    const vuDay0 = L.eventsName === "dom" && L.ticksName === "clock" && VDS.ctxvd && typeof VDS.ctxvd.dayStartMs === "function" ? VDS.ctxvd.dayStartMs : null;   // VU (2026-12-20): the page's own time of day at this scene's tick 0 (room.mjs: a scene built again starts at the time it is, not at the entry's)
    L.feed = createFeed({ tod: SC_TOD, wa: { rowAt, lampDefault, weights15, toMin }, dayStartMs: vuDay0 || EV.dayStartMs, legRows: LEG.seq.length, fabricMode: prm.fabric || "step" });   // VU: vuDay0
    if (VDS.ctxvd && VDS.ctxvd.wrapFeed) L.feed = VDS.ctxvd.wrapFeed(L.feed);   // VJ
    for (const e of EV.events) L.feed.event(e);
    const hairOver = (x, y) => !!VDS.tail && VDS.tail.S.mode !== "rest" && VDS.tail.over(x, y);   // VY: hair that hangs over her leg is taken, not the stocking behind it
    L.hairOver = hairOver;
    window.vbLive = { hairAt: (x, y) => tail.over(x, y), event: (e) => {   // VW: hairAt
      const r = L.feed.event(e); if (L.wakeFn) L.wakeFn(); return r; }, get frames() { return L.nLines + L.lines.length; }, get idleWaits() { return L.idleWaits; },
      // APP (2026-12-19, ADR 0090 question 39): what a press at this frame pixel would take NOW, by the feed's own pick over the props, the grips and
      // the leg of the moment ("props" | "stocking" | "hair"; "hair" is the pick's last case, wherever the pointer is). It takes nothing and sends nothing.
      hover: (x, y) => pickThing(x, y, { prop: SCM && SCM.hover ? SCM.hover(x, y) : null, grips: ZCP ? ZCP.grips : null, hairOver, fabricAwake: ZCP ? !!ZCP.fabricAwake : false, legStill: L.legRow === null }).thing };   // events=dom: the window's shell   // app step 7: an event ends the idle wait
    // App step 7: sleeptick=<ms> (the clock only): after a tick in which the page was asleep (nothing moved, nothing was pressed) the next tick
    // waits <ms>, or until an event comes. Without it the loop ran as fast as the GPU answered, about 350 ticks a second with nothing to draw.
    L.idleMs = L.ticksName === "clock" && Number(prm.sleeptick) > 0 ? Number(prm.sleeptick) : 0; L.wakeFn = null; L.idleWaits = 0;
    L.lines = []; L.clicksNext = 0; L.pending = null; L.legRow = null; L.legTag = "rest"; L.legFrees = []; L.freeLeg = false; L.lastMs = -Infinity;
    L.w = WCUR.slice(); L.decideMs = []; L.chunk = prm.vbchunk ? Number(prm.vbchunk) : 0; L.chunkN = 0; L.nLines = 0;   // VB7: vbchunk=N writes the logs out every N frames
    await VDM("feed made");
    const gate=VDS.ctxvd?.entered?.();
    if(gate)await gate;
    await VDM("screen ready");   // VD
    WAS = { ...WAS, at: () => L.w, dynamic: true };   // the weights in force are the feed's
    // VC (ruling 25 (c), (f)): with vcwin the window's shell may read the page's clock (clock0: performance.now() at frame 0; lastMs: the
    // last tick's ms) and ask, between two frames, how long the page's and the worker's lists are (askCounts(); the answer in counts at
    // the next frame's start: lengths and counts only, no picture and no GPU read).
    if (VCW) {
      L.vc = { want: false, counts: null, asked: 0 };
      Object.defineProperties(window.vbLive, { clock0: { get: () => (L.tClock0 === undefined ? null : L.tClock0) }, lastMs: { get: () => L.lastMs }, counts: { get: () => L.vc.counts } });
      window.vbLive.askCounts = () => { L.vc.want = true; L.vc.asked++; };
    }
    const vcCounts = async (p) => {   // VC
      const a = performance.now();
      const cl = await Wk.caplog();
      const sm = await Wk.samples({ s: [] });
      const st = SCM ? SCM.st : null;
      const hp = performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null;
      return { p, ms: L.lastMs, page: { rows: rows.length, feedLines: L.lines.length, feedLinesOut: L.nLines, decideMs: L.decideMs.length, events: events.length,
        qbWanted: qbWanted.size, qbRing: qbRing.length, qbPending: qbPending.length, legFrees: L.legFrees.length,
        propsStepMs: st ? st.stepMs.length : null, propsPickMs: st ? st.pickMs.length : null, propsClicks: st ? st.clicks.length : null, propsCatchUps: st ? st.catchUps.length : null, propsRows: st ? st.rows : null, propsSteps: st ? st.steps : null, propsOwed: st ? st.owed : null,
        pulls: res.zc && res.zc.pulls ? res.zc.pulls.length : null, pullErrors: res.zc && res.zc.errors ? res.zc.errors.length : null, feed: L.feed.stats, jsHeap: hp },
        worker: { capLogSteps: cl.n, capLogBytes: cl.log.byteLength, pointerMs: cl.ms.length, usedSteps: cl.used.length, hairSamples: sm.n }, askMs: performance.now() - a };
    };
    const vwCalm = () => tail.home() && L.legRow === null && !(ZCP && ZCP.fabricAwake);   // VW: asked of a scene that is let go: is the hair home (it is sent there) and the leg at rest?
    vbTick = async (p) => {
      if (L.vc && L.vc.want) { L.vc.want = false; L.vc.counts = await vcCounts(p); }   // VC: between two frames
      if (VDS.ctxvd && VDS.ctxvd.stop && VDS.ctxvd.stop(vwCalm)) { VDS.stopAt = p; return null; }   // VD   // VW: vwCalm
      if (L.idleMs > 0 && L.rowInfo && (L.rowInfo.pageAsleep || (L.rowInfo.vwLies && still))) {   // app step 7: the idle wait   // VW: hair lying over something: nothing moves either (without the wait the same picture was shown 250 times a second until the hair went home)
        await new Promise((ok) => { let done = false; const fin = () => { if (done) return; done = true; clearTimeout(h); if (L.wakeFn === fin) L.wakeFn = null; ok(); }; const h = setTimeout(fin, L.idleMs); L.wakeFn = fin; });
        L.idleWaits++;
        if (VDS.ctxvd && VDS.ctxvd.stop && VDS.ctxvd.stop(vwCalm)) { VDS.stopAt = p; return null; }
      }
      if (prm.vjlogcap) { const c = Number(prm.vjlogcap); for (const a of [L.decideMs, events, L.legFrees]) if (Array.isArray(a) && a.length > 2 * c) a.splice(0, a.length - c); }   // VJ (VJ-EDIT-3): decision 10: the room under test=0: the per-frame lists cut back to vjlogcap
      let ms;
      if (L.ticks) { if (p >= L.ticks.length) return null; ms = L.ticks[p]; }
      else { if (p === 0) { L.tClock0 = performance.now(); L.wall0 = Date.now(); } ms = performance.now() - L.tClock0; if (prm.vbendms && ms > Number(prm.vbendms)) return null; }   // VB7: vbendms ends a clock run
      if (!(ms > L.lastMs)) throw new Error(`VB: tick ${p} at ${ms} ms is not after ${L.lastMs}`);
      L.lastMs = ms;
      const t0 = performance.now();
      const hairOver = L.hairOver, world = { propsPick: SCM ? (x, y) => SCM.pick(x, y) : null, grips: ZCP ? ZCP.grips : null, hairOver, fabricAwake: ZCP ? ZCP.fabricAwake : false, propsClicks: L.clicksNext };
      L.clicksNext = 0;
      if (VDS.ctxvd && VDS.ctxvd.beforeTick) VDS.ctxvd.beforeTick(p, ms);   // VJ
      const o = L.feed.tick(ms, world);
      L.lines.push(JSON.stringify(o));
      if (o.prepare === "pull" && ZCP) await ZCP.prepare(p);
      // the hair: the samples of this tick, then the decisions of the frame before (they ask the pointer at this frame's steps)
      if (o.hair.k0 !== undefined || o.hair.s.length) await Wk.samples(o.hair.k0 !== undefined ? { k0: o.hair.k0, s: o.hair.s } : { s: o.hair.s });
      if (L.pending) {
        const q = L.pending; L.pending = null;
        const a = performance.now();
        if (q.finish) {
          // The prior motion rules out entering sleep on this tick: the hair may take this tick's steps before that frame is through.
          L.lead = { p, frame: Wk.frameX(baseOf(p)) };
          L.lead.frame.catch(() => {}); // rethrown at the matching consume
          stats.advanced++;
          if (overlap && !(L.chunk && rows.length >= L.chunk)) {
            // q.finish exists only when hair motion resets stillRun, stillN < 59,
            // and stillsw is disabled. Then q.run cannot change next-tick state.
            flight = q.finish.then(async () => {
              const sx = q.row._sx;
              delete q.row._sx;
              await q.run(q.p, q.fr, q.row, sx);
            });
            flight.catch(() => {}); // rethrown on drain
            stats.dual++;
          } else {
            await q.finish;
            q.sxv = q.row._sx;
            delete q.row._sx;
          }
        }
        if (!flight) await q.run(q.p, q.fr, q.row, q.sxv);
        L.decideMs.push(performance.now() - a);
      }
      // the props, the fabric, the day, the clock, the leg
      let scD = null, propsSteps = 0;
      // VB r2 (VB5): THE PAGE ASLEEP. The hair asleep (the page's own rule, decided for this frame above), every prop at rest and none
      // held, the fabric not awake and no fabric message, no pull's things made this frame, the leg at rest (this row and the one
      // before), no ramp of the lamp and no glide of the day, no key, nothing taken, nothing holding the pointer and no props sample: then the props' steps of this frame are owed
      // (vb_step.mjs: made, in order, before the next ops carried out); a frame whose hair wakes below is not asleep (row.vb.pageAsleep).
      const vwQuiet = (!SCM || SCM.allRest) && !(ZCP && ZCP.fabricAwake) && !o.fabric.length && !o.prepare && o.leg === null && L.legRow === null && !o.day.ramping && !o.day.gliding && !o.keys.length && !o.took.length && o.holder == null && o.props.ops.every((op) => op[0] === "step");   // VB r2 (round 2, second build: nothing holds the pointer and no props sample)
      const vbAsleep = asleep && vwQuiet;   // VW: vwQuiet: all of it but the hair
      let propsDeferred = 0, propsCaughtUp = 0;   // VB r2
      if (SCM) { const d = await SCM.ops(o.props.ops, p, vbAsleep); L.clicksNext = d.clicks.length; propsSteps = d.steps; propsDeferred = d.deferred || 0; propsCaughtUp = d.caughtUp || 0; scD = { dirty: d.dirty, clicks: d.clicks, M: d.M, ms: 0 }; }   // VB r2: vbAsleep
      if (ZCP) { await ZCP.step(p, () => "rest"); for (const m of o.fabric) await ZCP.feedMsg(m, p, "rest"); }   // VF (2026-12-14): "rest" (was L.legTag, the pose of the tick BEFORE, which can still name a swing pose in a tick just after a swing although the leg is still; the fabric then loaded that pose). A stocking is picked only while the leg is still (va_pick.mjs), so the pose at a pull's start is the rest pose; no other pose file is read in the scene
      if (prm.dayhold === "1") { if (o.day.lam !== L.lamHeld) { L.lamHeld = o.day.lam; L.w = weights15(rowAt(SC_TOD, WCD.t0 / 60), o.day.lam); } }   // VB5: the day held at tod= (the feed's lamp)
      else if (o.day.w) L.w = o.day.w.slice();
      L.clk = { Th: o.clock.daySec * 60, Tp: WCD.t0 * 60 + o.clock.pageS * 60 };
      const prevRow = L.legRow;
      L.legRow = o.leg;
      L.legTag = o.leg === null ? "rest" : LEG.seq[o.leg];
      const nx = o.leg === null || o.leg + 1 >= LEG.seq.length ? "rest" : LEG.seq[o.leg + 1];
      L.legLd = await LEG.loadT(L.legTag, nx);
      if (prevRow !== null && o.leg === null) L.freeLeg = true;
      L.rowInfo = { ms, tickMs: performance.now() - t0, propsSteps, propsDeferred, propsCaughtUp, pageAsleep: vbAsleep, vwLies: still && vwQuiet, hairSamples: o.hair.s.length, fabricMsgs: o.fabric.length, propsOps: o.props.ops.length, propsRest: SCM ? SCM.allRest : true, fabricAwake: ZCP ? ZCP.fabricAwake : false, leg: o.leg, sec: o.day.sec, lam: o.day.lam,   // VB r2: propsDeferred .. propsOps
        ramping: o.day.ramping, gliding: o.day.gliding, pendingProps: L.feed.stats.pendingProps, holder: o.holder };
      if (o.keys.length) L.rowInfo.keys = o.keys;
      if (o.took.length) L.rowInfo.took = o.took;
      if (L.chunk && rows.length >= L.chunk && VDS.noWrite) { L.chunkN++; VDS.notWritten += SCM ? 3 : 2; rows.length = 0; L.nLines += L.lines.length; L.lines = []; if (SCM) SCM.takeRowsText(); }   // VR (step 7): nothing kept under test=0: the chunk dropped unbuilt
      else if (L.chunk && rows.length >= L.chunk) {   // VB7: the logs leave the page (rows, feed lines, props rows), so that its memory holds only the frame   // VR: else
        if (heldDone) { await heldDone; heldDone = null; }
        if (flight) { await flight; flight = null; }
        const k = L.chunkN++, enc = (s) => new TextEncoder().encode(s);
        await ctx.writeJson(`chunks/rows_${k}.json`, rows); rows.length = 0;
        await VDW(`chunks/feed_${k}.jsonl`, enc(L.lines.join("\n") + "\n")); L.nLines += L.lines.length; L.lines = [];   // VD: VDW (the prefix)
        if (SCM) await VDW(`chunks/sc_${k}.jsonl`, enc(SCM.takeRowsText()));   // VD: VDW (the prefix)
      }
      return { scD };
    };
    vbFinish = async () => {
      if (SCM) await SCM.flush(-1);   // VB r2: the props' owed steps made for the rows (after the run's last frame)
      const fw = await VDW("feed.jsonl", new TextEncoder().encode(L.lines.length ? L.lines.join("\n") + "\n" : ""));   // VD: VDW (the prefix)
      if (SCM) { const w = await VDW("sc/rows.jsonl", new TextEncoder().encode(SCM.rowsText())); res.sc.rowsSha256 = w.sha256; }   // VD: VDW (the prefix)
      const dm = L.decideMs.slice().sort((a, b) => a - b);
      res.vb = { wall0: L.wall0 ?? null, ticks: L.ticksName, events: L.eventsName, fabric: prm.fabric || "step", frames: L.nLines + L.lines.length, chunks: L.chunkN, feedJsonlSha256: fw.sha256, feedStats: L.feed.stats,
        props: SCM ? { steps: SCM.st.steps, samples: SCM.st.samples, picks: SCM.st.picks, pickMs: SCM.st.pickMs, clicks: SCM.st.clicks, deferredFrames: SCM.st.deferredFrames, deferredSteps: SCM.st.deferredSteps, catchUps: SCM.st.catchUps } : null, legFrees: L.legFrees,   // VB r2: deferred, catchUps
        decideMs: { n: dm.length, median: dm.length ? dm[dm.length >> 1] : null, max: dm.length ? dm[dm.length - 1] : null } };
    };
  }
  try {
    for (let p = 0; p <= last; p++) {
      if (late || flight) await beforeSample();
      const a1TickStart = performance.now();
      const t = await vbTick(p);
      if (p === 0) await VDM("frame 0 tick");   // VD
      if (heldDone) { await heldDone; heldDone = null; }
      if (!t) break;
      const scD = t.scD;   // VB: the feed's orders first   // SC: what moved of the things on the desk, the switch's clicks
      if (res.history && scD?.dirty.size) {
        for (const name of scD.dirty) R.invalidateHistory(SCP.rectOf(name));
      }
      const legF = ZCP ? ZCP.legF(p) : p;   // ZC: the leg's own frame (it holds its pose while the fabric is held)
      const legLd = LEG ? VB_LIVE.legLd : null;   // VB: loaded in vbTick
      const t0 = performance.now();
      const row = { p, a1TickStart, a1RenderStart: t0 };
      row.vb = VB_LIVE.rowInfo;   // VB
      if (ZCP) row.legF = legF;   // ZC
      if (scD) row.sc = { moved: [...scD.dirty], ms: scD.ms, clicks: scD.clicks.length };   // SC
      if (LEG) { row.legTag = legLd.tag; row.legMs = legLd.ms; }   // XC
      if (asleep) {
        const d = await nearOf(p);
        row.nearMm = d * 1e3;
        if (d < SLEEP.WAKE_D) {
          // wake: the chain once on the rows it slept on; positions against the last awake frame's
          asleep = false; paused = true;
          const xs = (await Wk.xsha()).sha256;
          if(anchor && (held||prm.proveanchor==="1") && xs===anchor && sleptXsha===anchor && !qaTouched &&
              !scD?.dirty.size && !clAwake && !prm.scdiag && !prm.vbcov) {
            const diff=held?await restDifference():
              +new Uint8Array(await readBuffer(R.B.pos,N*12)).some((v,i)=>pos0[i]!==v);
            if(diff)throw Error("Start position changed during sleep");
            justWoke=true;
            qbWant(p,6);
            stats.wakeChecks++;
            stats.initialWake=true;
            events.push({p,event:"wake",nearMm:d*1e3,solverXsha256AtWake:xs,
              solverXsha256AtSleep:sleptXsha,solverStateUnchanged:true,posBytesDifferFromLastAwake:diff,
              posSha256:await (restBitsSha||ctx.sha256(pos0)),fromAnchor:true});
          } else {
          tail.upload(lastRows.rows);
          const enc = device.createCommandEncoder(); frameEnc(enc, false); device.queue.submit([enc.finish()]);   // RD: the check of the hair only (the cloth is not stepped)
          justWoke = true;   // RD
          let differ = 0, posHash, imgSha, shownSha;
          if (held) {
            // All three copies are submitted while this wake image is still current.
            // Avoid redundant host transfers only for an exactly identical byte sequence.
            const imageHash = async tex => ctx.sha256(await read8(tex));
            const [changed,own,shown] = await Promise.all([
              restDifference(), imageHash(null), DISP ? imageHash(DISP.T.hold0) : null
            ]);
            stats.wakeChecks++;
            differ = changed;
            posHash = changed ? await ctx.sha256(await readBuffer(R.B.pos, N*12)) : await restBitsSha;
            imgSha = own;
            shownSha = DISP ? shown : own;
          } else {
            const pos = new Uint8Array(await readBuffer(R.B.pos, N * 12));
            for (let i = 0; i < pos.length; i++) if (pos[i] !== lastAwakePos[i]) differ++;
            const img = await read8();
            imgSha = await ctx.sha256(img);
            shownSha = DISP ? await ctx.sha256(await read8(DISP.T.hold0)) : imgSha;   // QB: what the page shows after the wake until the hair moves
            posHash = await ctx.sha256(pos);
          }
          events.push({ p, event: "wake", nearMm: d * 1e3, solverXsha256AtWake: xs, solverXsha256AtSleep: sleptXsha, solverStateUnchanged: xs === sleptXsha, posBytesDifferFromLastAwake: differ, posSha256: posHash, imgOfSleptStateEqualsHeldFrame: imgSha === prevImgSha, ownImgOfSleptStateSha256: imgSha, shownAfterWakeEqualsHeldFrame: shownSha === prevImgSha });
          qbWant(p, 6);   // QB: pngs around the wake
          ctx.log(`wake at ${p}: ${JSON.stringify(events[events.length - 1])}`);
          }
        }
      }
      if (row.vb.pageAsleep && !asleep) row.vb.pageAsleep = false;   // VB r2: the hair woke this frame
      if (still) {   // PB: STILL: the pointer asked every frame; within WAKE_D the hair goes on from the kept state
        const d = await nearOf(p);
        row.nearMm = d * 1e3;
        if (d < SLEEP.WAKE_D) { still = false; paused = true; stillRun = 0; events.push({ p, event: "wake from still", nearMm: d * 1e3 }); ctx.log(`wake from still at ${p}`); }
      }
      if (asleep) {
        // asleep: present the held frame only (timed), and check the held frame is the one before
        const wCh = waApply(p);
        // Relighting the held texture does not move a single control point.
        // Keep the anchor only while the unmodified solver is asleep.
        if(scD?.dirty.size)anchor=null;   // WA: the weights may change while asleep (the held picture is made again; nothing else runs)
        await timer.beginFrame(rows.length);
        if (ZCP) ZCP.draw();   // ZC: the module's frame (its own command buffer, inside the timed frame)
        const enc = device.createCommandEncoder({ label: "hb-asleep" });
        if (scD && scD.dirty.size) SCP.encodeDirty(enc, scD.dirty, scD.M);   // SC: the moved boxes, before anything reads the pictures
        curTex = out8;   // QB: level A presents the frame it holds (out8)
        if (DISP && wCh) DISP.remake(enc, WCUR);   // WA
        if (SCP && DISP && wCh) SCP.markHoldStale();   // SC
        if (wCh && !DISP) throw new Error("WA: the weights changed asleep without a held picture");
        if (wCh) row.wChanged = true;
        if (DISP) {   // QB: the blend from the last awake frame to HOLD0, then HOLD0 held
          if (DISP.st.sleepAt < 0) DISP.keepLast(enc, shownPrev);
          const dd = DISP.asleep(enc, p); curTex = dd.tex; row.disp = dd.kind; if (dd.k !== undefined) row.dispK = dd.k;
        }
        if (SCP && DISP && curTex === DISP.T.hold0 && SCP.encodeHold(enc, curTex, WCUR)) row.scHold = true;   // SC: HOLD0's moved rectangles (before the leg)
        if (LEG && DISP && curTex === DISP.T.hold0) { curTex = LEG.encodeHeld(enc, p, WCUR, curTex, vbTag(legF)); if (curTex !== DISP.T.hold0) row.legPath = "held"; }   /* VB: vbTag */   // XC: the asleep frame remade inside B; ZC: the pose of legF
        if (ZCP) curTex = ZCP.encode(enc, WCUR, curTex, curTex === out8 ? "live" : "held");   // ZC: the box layer (after the leg, before the clock)
        if (CLK) { const ps = CLK.encode(enc, p, WCUR, curTex); row.clk = { m: ps.m, h: ps.h, p: ps.p }; }   // WB: the clock swings asleep too
        P.encode(enc, curTex);
        if (held) {
          copyCloth(enc,slots[0]);
          heldValidation(enc,slots[0],wCh);
        }
        device.queue.submit([enc.finish()]);
        timer.endFrame(); row.a1Submit = performance.now();
        if (held) {
          row.asleep = true;
          const prev = sleptSx;
          const finishHeld = async () => {
            const s = await takeCloth(slots[0]);
            row.a1Complete = performance.now(); row.wall = row.a1Complete - t0;
            row.sxUnchanged = s.sx.every((v,i)=>Object.is(v,prev[i]));
            if (wCh) row.posBytesDifferFromSleep = s.bytesChanged;
            
          };
          if (p < last && ZCP?.fabricAwake) {
            heldDone = finishHeld();
            heldDone.catch(() => {});
            stats.heldOverlaps++;
          } else await finishHeld();
        } else {
          await device.queue.onSubmittedWorkDone();
          row.asleep = true; row.a1Complete = performance.now(); row.wall = row.a1Complete - t0;
          if (wCh) { const pb = new Uint8Array(await readBuffer(R.B.pos, N * 12)); let dif = 0; for (let i = 0; i < pb.length; i++) if (pb[i] !== lastAwakePos[i]) dif++; row.posBytesDifferFromSleep = dif; }   // WA7 (b): after the frame's timing
          if (cloth) { const sx = await readSx(); row.sxUnchanged = sx.every((v, i) => Object.is(v, sleptSx[i])); }   // RD
        }
      } else if (still) {   // PB: a STILL frame (header)
        const wCh = waApply(p);
        if (wCh) row.wChanged = true;
        const legTag = LEG ? vbTag(legF) : null;   // VB: vbTag
        const ck = CLK ? CLK.at(p) : null;
        const handCh = !!(CLK && pbLast.clk && (ck.m !== pbLast.clk.m || ck.h !== pbLast.clk.h));
        const legCh = !!(LEG && legTag !== pbLast.legTag);
        const scCh = !!(scD && scD.dirty.size);   // SC: a thing moved: the frame is drawn
        const zcCh = !!(ZCP && (ZCP.active || vuPullWas)); vuPullWas = !!(ZCP && ZCP.active);   // VU: a pull in hand, or ended on the frame before
        const change = pbAlways || wCh || legCh || handCh || zcCh || scCh;   // VU: zcCh (was !!ZCP)   // SC: || scCh
        await timer.beginFrame(rows.length);
        if (ZCP) ZCP.draw();
        const enc = device.createCommandEncoder({ label: change ? "pb-still-draw" : "pb-still" });
        if (scCh) SCP.encodeDirty(enc, scD.dirty, scD.M);   // SC
        if (DISP && wCh) DISP.remake(enc, WCUR);   // WA: the held picture follows the weights in force (as an awake frame keeps it)
        if (SCP && DISP && wCh) SCP.markHoldStale();   // SC
        if (change) {
          pbStillEnc(enc, p);
          if (LEG && qaDrawn(p) && LEG.encodeLive(enc, legF, WCUR, VB_LIVE ? VB_LIVE.legTag : null)) row.legPath = "live";
          pbLast.legTag = legTag; pbLast.clk = ck;
          row.stillDraw = true; pbStillDraws++;
          row.stillWhy = [pbAlways && "always", wCh && "weights", legCh && "leg", handCh && "hand", zcCh && "pull", scCh && "props"].filter(Boolean);   // SC: props
        }
        curTex = out8;
        if (ZCP) curTex = ZCP.encode(enc, WCUR, curTex, "live");
        if (CLK) { const ps = CLK.encode(enc, p, WCUR, curTex); row.clk = { m: ps.m, h: ps.h, p: ps.p }; }
        P.encode(enc, curTex);
        shownPrev = curTex;
        device.queue.submit([enc.finish()]);
        timer.endFrame(); row.a1Submit = performance.now();
        await device.queue.onSubmittedWorkDone();
        row.still = true; row.a1Complete = performance.now(); row.wall = row.a1Complete - t0; pbStillFrames++;
        if (vuStillCheck && row.stillDraw) { const pq = new Uint8Array(await readBuffer(R.B.pos, N * 12)); let dif = 0; for (let i = 0; i < pq.length; i++) if (pq[i] !== pbStillPos[i]) dif++; row.stillPosDiffer = dif; }   // PB r2: after the frame's timing
        if (vuStillCheck && cloth) { const sx = await readSx(); row.sxUnchanged = sx.every((v, i) => Object.is(v, stillSx[i])); }   // VU: vuStillCheck (this line and the one above)
      } else {
        const lead = VB_LIVE.lead;
        if (lead && lead.p !== p) throw Error("Stale A1 worker frame");
        if (lead) VB_LIVE.lead = null;
        const fr = lead ? await lead.frame : await Wk.frameX(p === 0 ? undefined : baseOf(p));   // PB: the finger at this frame's two steps, and the hair's own steps to it
        if (p === 0) await VDM("frame 0 worker frame");   // VD
        row.stillN = fr.stillN; row.stillDmm = fr.stillDmm;   // PB
        lastRows = fr;
        if (fr.tail) row.tail = fr.tail;   // VW
        row.xsha = fr.xsha;   // VB: the hair's state
        if (!qaTouched && fr.maxMove > 0) { qaTouched = true; res.qaFirstMove = p; }   // QA-R
        if (!qbMoved && fr.maxMove > 0) { qbMoved = true; qbWant(p, QB_N + 4); events.push({ p, event: "hair moves (first since start or sleep)" }); }   // QB: pngs at every level
        if (cloth && !clAwake && fr.maxMove > 0) { clAwake = true; cloth.set({ awake: 1 }); events.push({ p, event: "cloth wakes (the hair first moved)" }); }   // RD
        const wCh = p > 0 && waApply(p);   // WA
        if (wCh) row.wChanged = true;
        await timer.beginFrame(rows.length);
        if (ZCP) ZCP.draw();   // ZC
        if(p===0 && DISP?.aMode && prm.holdstart!=="0" && fr.xsha && fr.maxMove===0)
          anchor=fr.xsha;
        if(wCh || scD?.dirty.size || clAwake || fr.xsha!==anchor || fr.maxMove!==0 || qaTouched)
          anchor=null;
        const reuse=!!anchor && p>0;
        if(reuse){row.atAnchor=true;stats.anchorTicks++;}
        else tail.upload(fr.rows);
        if (cloth && clAwake) {   // VX: the ribbons go on by the time the drawn hair went on (two steps a picture before, whatever it took); after a pause by a sixtieth of a second, as the hair does
          row.clothS = paused ? 1 / 60 : fr.went; row.clothSteps = cloth.tick(row.clothS);
          if (R.rib) R.rib.setLb({ rate: Math.min(1, 10 * row.clothS) });   // and the held picture under them goes in a tenth of a second (a sixth of it a picture before)
        }
        paused = false;
        const enc = device.createCommandEncoder({ label: "hb-awake" });
        if (scD && scD.dirty.size) SCP.encodeDirty(enc, scD.dirty, scD.M);   // SC
        if(!reuse)frameEnc(enc, true, p, fr.maxMove > 0);   // QA: p
        if (LEG && DISP && !DISP.aMode && qaDrawn(p) && LEG.encodeLive(enc, legF, WCUR, VB_LIVE ? VB_LIVE.legTag : null)) row.legPath = "live";   // XC: levels B to D (before the fade reads out8); ZC: legF
        curTex = out8;
        if (DISP && wCh && !(DISP.aMode && p === 0)) DISP.remake(enc, WCUR);   // WA
        if (SCP && DISP && wCh && !(DISP.aMode && p === 0)) SCP.markHoldStale();   // SC
        if (DISP && DISP.aMode && p === 0) {   // QB REPAIR: level A's HOLD0 = its own frame 0, the hair unmoved
          if (fr.maxMove > 0) throw new Error("QB: the hair moved at frame 0 (level A's held frame)");
          enc.copyTextureToTexture({ texture: out8 }, { texture: DISP.T.hold0 }, [W, H, 1]);
          if (SCP) SCP.markHoldFresh();   // SC
          if (LEG) LEG.keepHold(enc);   // XC: the held picture's linear value over B
        }
        if (DISP) { const dd = DISP.awake(enc, p, fr.maxMove > 0, true); if(reuse && dd.tex!==DISP.T.hold0)throw Error("Anchor left before motion"); curTex = dd.tex; row.disp = dd.kind; if (dd.k !== undefined) row.dispK = dd.k; }   // QB
        if (SCP && DISP && curTex === DISP.T.hold0 && SCP.encodeHold(enc, curTex, WCUR)) row.scHold = true;   // SC: HOLD0's moved rectangles (before the leg)
        if (LEG && curTex === out8 && (!DISP || DISP.aMode) && qaDrawn(p) && LEG.encodeLive(enc, legF, WCUR, VB_LIVE ? VB_LIVE.legTag : null)) row.legPath = "live";   // XC: level A shows its own drawing; ZC: legF
        else if (LEG && DISP && curTex === DISP.T.hold0) { curTex = LEG.encodeHeld(enc, p, WCUR, curTex, vbTag(legF)); if (curTex !== DISP.T.hold0) row.legPath = "held"; }   /* VB: vbTag */   // XC: level A shows HOLD0 (the hair unmoved); ZC: legF
        if (ZCP) curTex = ZCP.encode(enc, WCUR, curTex, curTex === out8 ? "live" : "held");   // ZC
        if (CLK) { const ps = CLK.encode(enc, p, WCUR, curTex); row.clk = { m: ps.m, h: ps.h, p: ps.p }; }   // WB
        P.encode(enc, curTex);
        shownPrev = curTex;
        const packed = slots[p % slots.length];
        const prior = flight;
        // Only the first real frame establishes the reference. Never replace it on a later sleep.
        if (held && p === 0) enc.copyBufferToBuffer(R.B.pos,0,saved.anchor,0,N*12);
        if (flow) copyCloth(enc, packed);
        device.queue.submit([enc.finish()]);
        timer.endFrame(); row.a1Submit = performance.now();
        const defer = fastCycle && p > 0 && p < last && fr.maxMove >= SLEEP.SLEEP_V && fr.stillN < 59;
        if (p === 0) await VDM("frame 0 submitted");   // VD
        const finishFrame = async () => {
          const state = flow ? await takeCloth(packed) : await device.queue.onSubmittedWorkDone();
          if (prior) await prior;
          if (p === 0) {
            pos0 = new Uint8Array(await readBuffer(R.B.pos, N * 12));
            if (held) {
              restBitsSha = Promise.resolve(ctx.sha256(pos0));
              restBitsSha.catch(()=>{});
            }
          }   // QB: the rest positions as frame 0 drew them
          row.a1Complete = performance.now(); row.wall = row.a1Complete - t0;
          accountMotion(row,defer);
          row.maxMoveMm = fr.maxMove * 1e3;
          row.solverSteps = fr.steps;
          let clothStill = true;   // RD
          if (cloth) {
            const st0 = flow ? state.st0 : new Float32Array((await readBuffer(cloth.B.st, 64)).buffer)[0];
            const sx = flow ? state.sx : await readSx();
            row.clothNodeMaxMoveMm = clAwake ? st0 * 1e3 : 0;
            row.softMaxMoveMm = prevSx ? maxMv(sx, prevSx) * 1e3 : 0;
            if (justWoke) {
              justWoke = false;
              const ev = events.filter((e) => e.event === "wake").pop();
              ev.firstAwakeSoftMoveMm = row.softMaxMoveMm; ev.lastStepBeforeSleepMm = prevStepMove; ev.bound = prevStepMove + 0.15; ev.noJump = row.softMaxMoveMm <= prevStepMove + 0.15;
            }
            prevStepMove = row.softMaxMoveMm; prevSx = sx;
            if (row.clothSteps) clStill = st0 < (SLEEP.SLEEP_V * row.clothSteps) / 2;   // VX: SLEEP_V is a move in two steps; a frame without a step says nothing new
            clothStill = !clAwake || clStill;
            row._sx = sx;
          }
          stillRun = p > 0 && fr.maxMove < SLEEP.SLEEP_V && clothStill ? stillRun + 1 : 0;   // RD: && clothStill
          if (cloth) {   // PB: the cloth's STILL window: its soft nodes (sx, room metres) against the window's first frame
            if (!clAnc || fr.stillN === 0) { clAnc = row._sx.slice(); clN = 0; }
            else { const dm = maxMv(row._sx, clAnc) * 1e3; row.clothStillDmm = dm; if (dm > 0.5) { clAnc = row._sx.slice(); clN = 0; } else clN += clAwake ? row.clothSteps / 2 : 1; }   // VX: sixtieths of a second they went on (was: frames); by their steps, so that one long picture is not the whole second
            row.clothStillN = clN;
          }
        };
        let finish = null;
        if (defer) {
          finish = finishFrame();
          finish.catch(() => {}); // observed before deciding or encoding the next tick
          stats.piped++;
        } else await finishFrame();
        if (p === 0) { await VDA("first picture"); VDS.firstPicture = { t: +performance.now().toFixed(2) }; if (VDS.ctxvd && VDS.ctxvd.onFirstPicture) VDS.ctxvd.onFirstPicture(); }   // VD
        const vbDecide = async (p, fr, row, sxv) => {   // VB: the frame's end decisions, as they were (row._sx is sxv), run at once, or in mode live at the next frame's start
        let pbSlept = false;   // PB
        if (stillRun >= SLEEP.SLEEP_N) {
          const dn = await nearOf(p + 1);
          const pbRest = dn >= SLEEP.WAKE_D ? (await Wk.atrest()).differ : 0;   // PB: ASLEEP only at the rest's bits
          if (pbRest > 0) { pbSleepBlocked++; row.sleepBlockedNotAtRest = pbRest; }
          if (dn >= SLEEP.WAKE_D && pbRest === 0) {
            asleep = true; stillRun = 0; pbSlept = true;
            // The CPU path and assertion below are retained for non-streaming replays.
            let checkedBytes = 0;
            if (held) {
              const [changed,state] = await Promise.all([restDifference(),Wk.xsha()]);
              checkedBytes = changed;
              sleptXsha = state.sha256;
              lastAwakePos = pos0;
              stats.sleepChecks++;
            } else {
              lastAwakePos = new Uint8Array(await readBuffer(R.B.pos, N * 12));
              sleptXsha = (await Wk.xsha()).sha256;
            }
            if (cloth) sleptSx = sxv;   // RD   // VB: sxv
            let posVsRest = checkedBytes;
            if (!held) for (let i = 0; i < lastAwakePos.length; i++) if (lastAwakePos[i] !== pos0[i]) posVsRest++;   // QB: the hair at rest bit for bit?
            if (posVsRest !== 0) throw new Error(`PB: asleep at ${p + 1} with the solver at the rest's bits but ${posVsRest} drawn position bytes off frame 0's`);   // PB
            let sxVsRest = null; if (cloth && sx0) { sxVsRest = 0; for (let i = 0; i < sx0.length; i++) if (!Object.is(sx0[i], sxv[i])) sxVsRest++; }   /* VB: sxv */
            const sxMaxMm = cloth && sx0 ? maxMv(sxv, sx0) * 1e3 : null;   /* VB: sxv */   // QB REPAIR: how far the slept cloth's nodes are from frame 0's (largest, mm)
            events.push({ p: p + 1, event: "asleep from", nearMmNext: dn * 1e3, lastAwakeFrame: p, solverXsha256: sleptXsha, posBytesDifferFromFrame0: posVsRest, clothSxFloatsDifferFromFrame0: sxVsRest, clothSxMaxFromFrame0Mm: sxMaxMm });
            qbMoved = false; qbWant(p, QB_N + 4);   // QB
            ctx.log(`asleep from ${p + 1}`);
          }
        }
        if (!pbSlept) {   // PB: STILL (header): the window held 60 frames, the cloth's too, the pointer away, not at the rest's bits
          let enter = false, why = null;
          if (pbStillSw !== null && p === pbStillSw) { enter = true; why = "test switch (stillsw)"; pbAway = true; }
          else if (fr.stillN >= 59 && (!cloth || clN >= 58.5)) {
            const dn = await nearOf(p + 1);
            if (dn >= SLEEP.WAKE_D) { const ar = (await Wk.atrest()).differ; if (ar > 0) { enter = true; why = "window"; row.stillNotAtRest = ar; } }
          }
          if (enter) {
            still = true; stillRun = 0;
            if (vuStillCheck) pbStillPos = new Uint8Array(await readBuffer(R.B.pos, N * 12));   // VU: only where it is compared   // PB r2 (outside the frame's timing: row.wall is taken)
            if (cloth) stillSx = sxv;   // VB: sxv
            const xs = (await Wk.xsha()).sha256;
            events.push({ p: p + 1, event: "still from", why, lastAwakeFrame: p, solverXsha256: xs, stillN: fr.stillN, clothStillN: cloth ? clN : null });
            ctx.log(`still from ${p + 1} (${why})`);
          }
        }
        return pbSlept; };   // VB
        VB_LIVE.pending = { run: vbDecide, p, fr, row, sxv: row._sx, finish };   // VB
        pbLast.legTag = LEG ? vbTag(legF) : null; pbLast.clk = CLK ? CLK.at(p) : null;   // PB: what this awake frame drew
      }
      // the picture: every frame's 8-bit image hashed; the crop kept for the frame-to-frame measure where needed
      if (VBCOV) row.vbcov = await VBCOV(p);   // VB r2: the hair's coverage at the rectangles (after the frame's timing)
      if (VB_LIVE && prm.vbread === "0") {   // VB: no picture read back (the clock runs): the frame's row and the leg's free only
        if (VB_LIVE.freeLeg && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); VB_LIVE.freeLeg = false; VB_LIVE.legFrees.push(p); }
        if (!VB_LIVE.pending?.finish) delete row._sx; row.w = waRow(); rows.push(row); continue;
      }
      const img = await read8(curTex);   // QB: the frame shown
      if (cloth && p === 0 && row._sx) sx0 = row._sx;   // QB
      row.imgSha256 = await ctx.sha256(img);
      if (SCP && prm.scdiag === "1") await SCP.diagImage(p, img, { zc: LEG ? ZC_BOX : null, clk: CLK ? CLK.crop : null });   // SC REPAIR: SC4 diagnosis only (--param scdiag=1)
      if (LEG) row.outBSha256 = await ctx.sha256(zeroCrop(img, LEG.B, W));   // XC: the frame outside B
      if (LEG && CLK) row.outBCSha256 = await ctx.sha256(zeroCrop(zeroCrop(img, LEG.B, W), CLK.crop, W));   // XD: outside B and the clock's crop
      if (LEG) row.outDSha256 = await ctx.sha256(zeroCrop(img, ZC_SEEN, W));   // ZC: the frame with the stocking's box zeroed
      if (LEG && LCROP && LCROP.has(p)) row.legcrop = (await VDW(`legcrop/f_${fstr(p)}.png`, await pngBox(img, LEG.B))).sha256;   // XC   // VD: VDW (the prefix)
      if (VB_LIVE.freeLeg && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); VB_LIVE.freeLeg = false; VB_LIVE.legFrees.push(p); }   // VB: the feed's swing over
      if (LEG && LEG.swingEnd !== null && legF >= LEG.swingEnd && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); res.legFreedAt = p; }   // XC: the swing over; ZC: legF (was p)
      if (ZCP) await ZCP.after(row, img);   // ZC
      if (prm.clock !== undefined || CLK) row.outSha256 = await ctx.sha256(zeroCrop(img, CLK ? CLK.crop : WB_CROP, W));   // WB: the frame outside the clock's crop; WC: also when the day's clock runs
      if (SC_BOXES) { let z = img; for (const b of SC_BOXES) z = zeroCrop(z, b, W); if (CLK) z = zeroCrop(z, CLK.crop, W); if (LEG) z = zeroCrop(z, ZC_SEEN, W); row.outBoxSha256 = await ctx.sha256(z); }   // SC (SC2): the frame with SA's boxes, the clock's crop and the stocking's box zeroed
      if (pbOut8) { const o8 = curTex === out8 ? img : await read8(out8); row.out8OutCSha256 = await ctx.sha256(zeroCrop(zeroCrop(o8, CLK ? CLK.crop : WB_CROP, W), ZC_SEEN, W)); }   // PB r2
      if (prm.dstat === "1") {   // WC (WC3): outside the clock's crop, the frame's mean level per channel, and its change from the frame before
        const [cx0, cy0, cx1, cy1] = CLK ? CLK.crop : WB_CROP;
        const sm = [0, 0, 0]; let n = 0, mx = 0, mxAt = null, over1 = 0, over3 = 0, sad = 0;
        const pv = WC_DPREV;
        for (let y = 0; y < H; y++) {
          const inY = y >= cy0 && y < cy1;
          for (let x = 0; x < W; x++) {
            if (inY && x >= cx0 && x < cx1) continue;
            const i = (y * W + x) * 3;
            sm[0] += img[i]; sm[1] += img[i + 1]; sm[2] += img[i + 2]; n++;
            if (pv) {
              const d0 = Math.abs(img[i] - pv[i]), d1 = Math.abs(img[i + 1] - pv[i + 1]), d2 = Math.abs(img[i + 2] - pv[i + 2]);
              const d = d0 > d1 ? (d0 > d2 ? d0 : d2) : (d1 > d2 ? d1 : d2);
              sad += d0 + d1 + d2;
              if (d > 1) over1++;
              if (d > 3) over3++;
              if (d > mx) { mx = d; mxAt = [x, y]; }
            }
          }
        }
        row.ds = { meanOut: sm.map((s) => s / n), nOut: n };
        if (pv) Object.assign(row.ds, { dPrevMax: mx, dPrevMaxAt: mxAt, dPrevOver1: over1, dPrevOver3: over3, dPrevMeanAbs: sad / (3 * n) });
        WC_DPREV = img.slice();
      }
      if (WCD) { row.daySec = WCD.daySec(p); row.tod = hhmmss(WCD.daySec(p)); row.lam = WCD.lamAt(p); }   // WC: the frame's time of day and lamp weight
      row.sameAsBefore = row.imgSha256 === prevImgSha;
      prevImgSha = row.imgSha256;
      if (keep.has(p) || keep.has(p - 1)) {
        const c = crop8(img);
        if (prevCrop) { let s = [0, 0, 0]; for (let i = 0; i < c.length; i++) s[i % 3] += Math.abs(c[i] - prevCrop[i]); const n = c.length / 3; row.f2f = s.map((x) => x / n); }
        prevCrop = c;
      } else prevCrop = null;
      if (pbNoPng) qbPending.length = 0;   // PB r2: pbpng=0 writes no picture
      while (qbPending.length) { const r = qbPending.shift(); const rr = rows.find((x) => x.p === r.p); const sha = (await VDW(`img/f_${fstr(r.p)}.png`, await pngOf(r.img))).sha256; if (rr) rr.png = sha; }   // QB   // VD: VDW (the prefix)
      if (!pbNoPng && (pngs.has(p) || qbWanted.has(p))) row.png = (await VDW(`img/f_${fstr(p)}.png`, await pngOf(img))).sha256;   // QB: || the frames around a move / sleep / wake   // VD: VDW (the prefix)
      if (qbVid && p >= qbVid[0] && p <= qbVid[1]) await VDW(`vid/f_${fstr(p)}.jpg`, await pngOf(img, "image/jpeg", 0.92));   // QB: levels_real's frames (shown frame, jpeg)   // VD: VDW (the prefix)
      // QB: the last 3 pictures kept, so that the frames before an event can still be written
      qbRing.push({ p, img: img.slice() }); if (qbRing.length > 3) qbRing.shift();
      delete row._sx;   // RD
      row.w = waRow();   // WA
      rows.push(row);
      if (p % 120 === 0) ctx.log(`sleep run p ${p} asleep ${asleep}`);
    }
    if (flight) { await flight; flight = null; }
    if (heldDone) await heldDone;
    if (VB_LIVE.pending?.finish) {
      await VB_LIVE.pending.finish;
      delete VB_LIVE.pending.row._sx;
    }
    if (restBitsSha) await restBitsSha;
    if (VB_LIVE.lead) throw Error("Unconsumed A1 worker frame");
    await timer.flush();
  } finally { timer.restore(); if (saved) { saved.anchor.destroy(); saved.counter.destroy(); } for (const packed of slots) if (packed) packed.destroy(); }
  {   // PB: the finger's capsule at every step, the time its rule took
    const cl = await hand.caplog();
    const wc = await VDW("caps.f64", new Uint8Array(cl.log.buffer));   // VD: VDW (the prefix)
    const ms = Array.from(cl.ms).sort((a, b) => a - b);
    await ctx.writeJson("capsteps.json", { k0: cl.k0, steps: cl.n, used: Array.from(cl.used), pointerMs: { n: ms.length, median: ms.length ? ms[Math.floor(ms.length / 2)] : null, max: ms.length ? ms[ms.length - 1] : null } });
    res.pb = { capsSha256: wc.sha256, capSteps: cl.n, stillFrames: pbStillFrames, stillDraws: pbStillDraws, sleepBlockedNotAtRest: pbSleepBlocked, stillsw: pbStillSw, stilldraw: prm.stilldraw || null, pointerAway: pbAway };
  }
  hand.terminate();
  if (ZCP) await ZCP.finish();   // ZC
  rows.forEach((row, i) => {
    const r = timer.take(i);
    if (!r || r.error) { row.gpuMissing = true; return; }
    let tot = 0; for (let k = 0; k < r.labels.length; k++) tot += (r.d[2 * k + 1] - r.d[2 * k]) / 1e6;
    row.gpu = tot; row.passes = r.labels.length;
    if (prm.gpuby === "1") { row.gpuBy = {}; for (let k = 0; k < r.labels.length; k++) { const l = String(r.labels[k]); row.gpuBy[l] = (row.gpuBy[l] || 0) + (r.d[2 * k + 1] - r.d[2 * k]) / 1e6; } }   // WB: per pass label (diagnostic, --param gpuby=1)
  });
  await vbFinish();   // VB
  await ctx.writeJson("sleep_rows.json", rows);
  if (SCM) {   // SC: the module's rows (SC3), the pointer a frame (the clips), the drawing's numbers
    const ms = SCM.st.stepMs.slice().sort((a, b) => a - b);
    res.sc.motion = { rows: SCM.st.rows, clicks: SCM.st.clicks, stepMsMedian: ms.length ? ms[Math.floor(ms.length / 2)] : null, stepMsMax: ms.length ? ms[ms.length - 1] : null };
    await SCP.readVotes();   // SC REPAIR (SC4): the majority's counter
    res.sc.drawing = { ...SCP.st, boxes: undefined, materials: undefined };
  }
  res.sleep = { waRemakes: DISP ? DISP.remakes : 0, SLEEP, INSTRUMENT_VERSION, last, events, frames: rows.length };
  if (cloth) {   // RD
    const asl = rows.filter((r) => r.asleep);
    res.sleep.cloth = { asleepFrames: asl.length, everyAsleepFrameHoldsTheCloth: asl.every((r) => r.sxUnchanged === true), clothMaxNodeMoveMm: Math.max(0, ...rows.map((r) => r.clothNodeMaxMoveMm || 0)),
      wakes: events.filter((e) => e.event === "wake").map((e) => ({ p: e.p, firstAwakeSoftMoveMm: e.firstAwakeSoftMoveMm, lastStepBeforeSleepMm: e.lastStepBeforeSleepMm, bound: e.bound, noJump: e.noJump })) };
  }
}
