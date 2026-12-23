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
    stream("groom",["geometry","bricks","tie"]);
    stream("collision",["skin","guard","collision"]);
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
import { SHADOW } from "/live/vw_hairs/tail_mend.mjs";   // VW
// VJ (unit VJ, 2026-12-16; VJ-EDIT-1): a changed copy of VI's (vi_read/code; sha256 in vj_page/code/manifest.json "vj.changed"): two
// hooks of ctx.vd, both absent = the module exactly as before: wrapFeed(feed) returns the feed the module uses (the room watches the
// feed's events), beforeTick(p, ms) is called before each tick of the feed (the room may give the feed a key "S" there). Marked VJ.
// VI (unit VI, 2026-12-14): a changed copy (the bundle's; sha256 in vi_read/code/manifest.json "vi.changed"). The data reads that were
// fetches on the scheme go through the reader: the pull's files (vbRead) and mode live's ticks / events (readJsonVB) as
// window.runner.read of the same /live/ path; the hair's worker (vb_live/vb_worker.mjs) gets a reader port of its own in its first
// message (init: reader = window.runner.channel("vb_worker")). Nothing else changed. Marked VI.
// VD (unit VD, stage 1, 2026-12-13): THE LIVE MODULE of the staged-loading trial. A COPY of tail_live/vc_window/vc_hair.mjs (sha256
// VD  cc379f67ed121742e10fa5f02edd6c0993a88bfdc06e30ff6ebd7c4e70ccb931, 3,427 lines; HAND_WINDOW_PLAN.md rulings 45 and 46). THE VD RULE:
// VD  every changed or added line carries the comment VD; nothing changes a drawn pixel, a solver step, a shader, a data format or the rest
// VD  shape. Added (VD/README.md lists the switches):
// VD    --param marks=0|1|2   0 (default): only the marks the page always had (still upload, renderer, startup end, leg made), "first picture"
// VD                          and "end"; 1: fine marks through the set-up and frame 0; 2: as 1 with a queue drain before every mark (timing only).
// VD                          Every mark goes to res.vd.marks {name, t (performance.now()), heap, total}; res.vd.timeOrigin = performance.timeOrigin.
// VD    --param pack=save     after the set-up: the five still planes (still.full, after the hair layers and the props' start pose), the kept
// VD                          groups (464 x 755 x 5 rgba32float), the renderer's region layer 0 (the props' hold patch reads it after a move)
// VD                          read back from the GPU and written under pack/ with pack.json (sha256 of each, the adapter, the versions).
// VD    ctx.vd (optional; absent = the page exactly as before): onCanvas(canvas), onFirstPicture(), stop() polled once a frame (true ends the
// VD    session through the page's own end path), prefix (a folder put before every file the session writes), removeCanvas (at the end);
// VD    with ctx.vd present the session's end lets go of every module-level reference (vdRelease).
// VD  The text below is the copied page's, unchanged.
// JOB L7b2, unit VC: A COPY of vb_live/vb_test.mjs (sha256 9d3aee0e...748b, vc_window/copies.json); every change marked VC (HAND_WINDOW_PLAN.md
// ruling 25 (a)). ONE new parameter, --param vcwin=1 (mode live only; any other use throws): the props' module is vc_window/vc_step.mjs
// with vcwin (its steps never deferred, no row kept); the frames kept for the f2f measure are a test of the same two ranges instead of a
// Set sized by last (a week's last does not fit in a Set); window.vbLive also gives the shell clock0, lastMs and askCounts()/counts
// (lengths of the page's and the worker's lists, asked between two frames). Without vcwin it is VB's page (vc_step.mjs without vcwin is
// vb_step.mjs's code). No pass, number or composing changed. The worker is vb_live/vb_worker.mjs and VA's modules are imported where
// they are.
// JOB L7b2, unit VB: A COPY of sd_look/sd_test.mjs (sha256 e7590bc6...) with unit UB's changes (ub_touch/ub_test.mjs against
// pb_touch/pb_test.mjs, carried by vb_live/tools/vb_merge_ub.py; the places in vb_live/copies.json); every other change marked VB.
// The Worker with touch is vb_live/vb_worker.mjs (ub_worker.mjs's copy). Without --param mode=live it is SD's page, and with
// --param frule=l7b UB's lines, as they were (gate VB1).
// MODE LIVE (HAND_WINDOW_PLAN.md VB): --param mode=live runs mode sleep's loop (level A, props=1, a leg spec, tod) with VA's feed
// (va_feed/va_feed.mjs, imported where it is) asked for every drawn frame's orders:
//   --param ticks=<file under tail_live> | clock   a frame-time file ({ms: [...]}, VA's files/frames/*.json): frame p's time is the
//             file's ms[p], never the page's clock; or the page's own clock (performance.now() since frame 0)
//   --param events=<file under tail_live> | dom    VA's event file ({dayStartMs, events}), every event given to the feed at the start
//             (a file played on the clock: the feed takes each event at the first tick at or after its ms); dom: none from a file,
//             the window's shell calls window.vbLive.event({ms, type, x, y, key}) (feed.event) as events come
//   --param fabric=step|live (default step)        the feed's fabricMode
//   --param stocking=0                             mode live: no pull is made, so the stocking cannot be taken (the app: ADR 0090 question 11)
//   --param last=<frame>                           the last frame drawn (required); a ticks file that ends sooner ends the run
//   --param vbread=0                               no picture is read back (the clock runs: reports); default: every frame's sha256
//   --param dayhold=1                              the time of day held at tod= (VB5): the weights are tod='s row with the feed's
//                                                  lamp weight (its ramps kept); the feed's orders are unchanged. Default: the feed's day
//   --param vbchunk=N                              every N frames the rows, feed lines and props rows are written to chunks/ and
//                                                  dropped from the page (VB7: the page's memory without its own logs). Default: kept
//   --param vbendms=<ms>                           ticks=clock only: the run ends at the first frame after that clock time
// VB4 (mode measure, not live): --param touch=vahair:<a VA run's hair.json under tail_live> --param frule=l7b: the hair's pointer
//   takes VA's samples and k0 (the worker reads the file); --param xsha=1 adds each frame's solver-state sha256 to frames/<name>.json
// The run must give tod= (the events file's dayStartMs, HH:MM:SS), lamp=auto, todrate=0, leg=swing:100000000:1 (the leg module with
// the swing's 132 rows; the row drawn is the feed's), props=1, level=A, set=fc; the finger's rule is always on (frule l7b).
// Per frame (vbTick, before anything of the frame is drawn): feed.tick(ms, world) -> orders (the line kept for feed.jsonl); the pull's
// things made on orders.prepare (decision 7: the worker, the module, the pose's data, the grips' pixels; data read through /live/, not
// an absolute path); the hair's samples to the worker (one message, k0 the first time); the hair's end-of-frame decisions of the frame
// before (asleep, STILL by either limb: they ask the pointer one frame ahead, so they wait for that frame's samples); the props' ops
// (vb_step.mjs, every SB call under withNodeMath); the fabric's messages (stepped: one state a message); the day's weights (WAS reads
// the feed's), the clock's time (the feed's second and page seconds), the leg's row (the feed's; its pose loaded). Then the frame is
// drawn by mode sleep's code as it is (hair ASLEEP / STILL / AWAKE).
// JOB L7c, unit SD: A COPY of sc_props/sc_test.mjs (sha256 7cb8d6c2..., the diff in sd_look/copies.json); every change marked SD: the drawing is sd_look/sd_props_gpu.mjs (only the crystals' light differs from SC's; its header) and the run record names its crystal forms. Nothing else changed.
// JOB L7c, unit SC: A COPY of pb_touch/pb_test.mjs (sha256 in sc_props/copies.json; the changes listed there as the diff) with every change marked SC: --param props=1 (the four things: sc_props_gpu.mjs, sc_step.mjs), prop=, proppose=. Without props nothing of SC is made or run.
// JOB L7b1, unit UB (2026-12-12): A COPY of pb_touch/pb_test.mjs (sha256 68181e22..., ub_touch/copies.json). Changed, marked "UB"
// (FINGER_RULE_PLAN.md UB step 1 and ruling 5). Without --param frule and with every touch path named as PB names it, the page
// is pb_touch's frame for frame in every mode (gate UB1):
//   --param touch=<path>@<frame>: a path may also be named <set>/<name> (l7a: PA's paths; ub: ub_touch/paths/; else UA's ua_finger/paths_<set>/).
//   --param frule=l7b (touch only; any other value throws): handed to the worker in the touch message; the worker builds UA's
//             ua_finger/ua_pointer.mjs with rule "l7b" in place of PA's pointer (every mode that steps the solver).
//   With touch the page's Worker is ub_touch/ub_worker.mjs (pb_worker.mjs's copy; with no frule it is that worker's code path).
//   MODE SLEEP WITH TOUCH AND frule=l7b: THE STILL STATE GAINS A SECOND WAY IN (ruling 5). Every awake frame's message carries
//             ub2 = {wakeD: SLEEP.WAKE_D, away: pbAway}; the worker feeds the second limb (ub_still2.mjs: the count c, the two
//             block sums) and returns fr.l2. After an awake frame, if the first limb did not put the page STILL (it is tested
//             first and is unchanged), and fr.l2.fire, and the cloth is within the first limb's own measure (its soft nodes not
//             farther than 0.5 mm, room, from where they were at the first of the last 60 frames: a window of its own, ubClN,
//             because PB's cloth window restarts whenever the hair's does), and the page's own rule has not put it ASLEEP,
//             and the solver is not at the rest's bits (the worker's atrest), the page goes STILL on that frame exactly as by
//             the first limb (why "second limb"). Rows carry l2c, l2k, l2drift, l2near; res.pb.l2 the firing and the tests.
// JOB L7a, unit PB: A COPY of zc_page/zc_test.mjs (sha256 in pb_touch/copies.json). Changed, marked "PB" (POINTER_PLAN.md PB):
//   THE FINGER OF A PERSON: --param touch=<path>@<frame>[,...] (PA's paths, pa_finger/paths/<path>.json; a path's sample times count
//             from the start of page frame <frame>, a page frame being 1/60 s: its step k0 = 2 (frame - 1); several paths are joined
//             into one sample list by the worker, in order, each shifted by its frame), --param touchdepth=<number> (absent: the
//             pointer's own 0.45). With touch EVERY worker the page starts is pb_touch/pb_worker.mjs with PA's pointer and PA's core
//             (startWorkerFB), so every mode that steps the solver (rec, flick, sleep and the check modes move, measure, tcount,
//             tgeo, csweep, cgeo through setWorker / rda.startWorker) runs the person's path: the step k of the solver, whatever
//             clock asks it, takes the pointer's capsule of step k. Without touch nothing of this exists: the workers are FC's
//             (fc_ramp/chain/sim_worker_fc.mjs) exactly as zc_page's page starts them, and every line below marked PB is skipped.
//   MODE SLEEP WITH TOUCH (runSleep): the finger's step of frame p is 2 (p - 1) whatever --param sched says (the schedule's finger
//             is the pointer); THREE STATES: AWAKE (as before), ASLEEP (as before, the held picture; entered by the page's own
//             rule and only with the solver's positions at the rest's bits: the worker's "atrest" is asked and the drawn
//             positions are compared with frame 0's, and the page throws if the solver is at rest but the drawn positions are
//             not), STILL (entered after an awake frame when the pointer of the next frame is up or at least WAKE_D away, the
//             worker's window says that for 60 frames no solver point (j < count) was farther than 0.5 mm in the room from where
//             it was at the first of them, the cloth's soft nodes (sx, room metres) were not farther than 0.5 mm from where they
//             were at the first of the same 60 frames, the page's own rule has not put it ASLEEP, and the solver is NOT at the
//             rest's bits (at the rest's bits the page's own rule puts it ASLEEP: PB's reading, END.json). In STILL the solver,
//             the cloth and the ribbons' weight state are not stepped and keep their state; the last drawn picture (out8) stays
//             on screen. A frame whose weights change, whose leg pose differs from the last drawn one, whose clock hands (m, h)
//             differ from the last drawn ones, or that has a pull, is drawn through the awake path from the kept state (the
//             kept rows into the skin, the rule, the light, the still pass, the drawing, the leg, the clock) without stepping
//             anything; on any other STILL frame only the clock's own layer (its crop, as the asleep frames compose it over
//             the held picture) is composed again over out8 before it is presented. --param stilldraw=always draws every STILL
//             frame through the awake path. A pointer within WAKE_D wakes it (asked every STILL frame), and the solver goes on
//             from the kept state; the window starts again.
//             --param stillsw=<frame> (THE TEST SWITCH of PB5's fallback): after awake frame <frame> the pointer is taken away
//             (the page asks it nothing more and treats it as away) and the page enters STILL there, the solver stopped.
//             --param touchpos=0 turns off the positions file (default on with touch): every stepped frame's solver points
//             j < count (PA's pos.f32 layout) written in chunks pos/c_<first frame>.f32 with pos/frames.json; and at the run's
//             end the worker's capsule log (caps.f64 from step k0, PA's layout; capsteps.json: k0, the steps the solver stepped,
//             the pointer's time a step).
//   PB REPAIR (round 2, marked "PB r2"; round 1's file: pb_touch/r1/pb_test.mjs; mode sleep with touch only):
//             (1) a STILL frame that changes the picture (and every STILL frame with stilldraw=always) is drawn through the awake
//             path from the kept state, as this header always said: the kept rows into the skin, the rule's point and sweep, the
//             light, the still pass, the drawing (round 1 drew the points, the order and the drawing alone); the cloth and the
//             ribbons' weight state are not stepped. On every drawn STILL frame the drawn positions (R.B.pos) are read back after
//             the frame's timing and compared with those at STILL's entry (row.stillPosDiffer, bytes).
//             (2) --param pbpng=0 writes no picture file (row.png absent); the frames' sha256 are as before.
//             (3) --param pbout8=1 records every frame's out8 (the awake drawing, whether shown or not) as row.out8OutCSha256:
//             the sha256 of its 8-bit picture with the clock's crop and the stocking's box zeroed (after the frame's timing).
//   Nothing else changed.
// JOB L6b-3, unit ZC: A COPY of xh_leg/xh_test.mjs (sha256 in zc_page/copies.json). Changed, marked "ZC" (LEGWEAR_PLAN.md ZC step 3):
//   THE PULL: --param pull=<track>@<frame>[,...] --param pullmode=step|live (zcParse, zcMake below; the leg module is the copy
//             zc_page/zc_leg_gpu.mjs, its makeBox). Modes sleep and flick/rec: per frame the pull's step before the leg's pose is
//             read, the leg's pose taken at legF (the page's frame less the frames it waited while the fabric was held), the module's
//             frame inside the timed frame, the box layer after the leg and before the clock, the checks after the frame. res.zc says
//             what was made and when. Without pull nothing of this is called: res.zc = {spec: null, made: false}.
//   ZC REPAIR (round 2, marked "ZC r2"): stepped, after the grip lets go the next frame's state is fetched a frame ahead (the frame the
//             fabric is asleep on gets no message); a frame's message counts span step() to step(); the group buffer is put back to
//             the base (drawFrame(null)) at the next down at the same pose; per pull the worker's step times and, live, each state's
//             arrival time. Round 1's file: zc_page/r1/zc_test.mjs.
//   Nothing else changed.
// JOB L5b, unit XD: A COPY of xc_module/xc_test.mjs (xd_leg/copies.json). Changed, marked "XD" (LEG_PLAN.md XD):
//   mode legstill: a preset token "tod" takes the run's own day weights at frame 0 (--param tod / lamp: WCD.at(0)); with the clock on
//             (tod without clock=) the clock is drawn into the frame after the leg (XD2). mode sleep: rows carry outBCSha256 (the frame
//             with B and the clock's crop zeroed) when the leg and the clock are both on (XD3). Nothing else changed.
// JOB L5b, unit XC: A COPY of wc_day/wc_test.mjs (sha256 a38927b10d5e27ed..., xc_module/copies.json). Changed, marked "XC" (LEG_PLAN.md XC):
//   THE LEG (xc_module/xc_leg_gpu.mjs, XF's bake): --param leg=0 (absent: no module, WC's page) | rest (the module on, no pose, no pass) |
//             swing:<frame>:<cycles> (IN from that page frame, CYCLE <cycles> times, then OUT); --param legpose=<index | tag> (a still pose
//             on every frame). Made after everything else at start-up (the clock's place); nothing of the bake is read at start-up.
//             A frame's pose is read (readRange) before its encoder; drawn into out8 after the compose when out8 is the frame shown (live),
//             or into a copy of the held picture when HOLD0 is shown (held; HOLD0 itself is never written); before the clock.
//             The leg's buffers are freed on the frame after the swing's last row.
//   mode legstill: --param legstill=<preset>:<pose>,... (preset = a named time of wa_weights/tod.json or ones): per item the weights set,
//             the rest frame drawn, the pose drawn over it (live), the frame written as legstill/<preset>_<tag>.png (XC2).
//   --param tailcov=1 (modes rec / flick): per drawn frame the hair's live coverage (R.T.lin .w > COV_LO) inside B and the page's region
//             counted, and its frame count per pixel kept (tailcov.npy); --param legcrop=a-b (mode sleep): the shown frame's B crop as
//             legcrop/f_XXXX.png. Mode sleep rows carry legTag, legMs and outBSha256 (the frame with B zeroed) when the module is on.
//   Nothing else changed.
// JOB L4a, unit WC: A COPY of wb_clock/wb_test.mjs (sha256 5af92dcb..., wc_day/copies.json). Changed, marked "WC" (TIME_OF_DAY_PLAN.md WC):
//   ONE TIME PARAMETER (wc_day/wc_tod.mjs): --param tod=HH:MM[:SS] --param todrate=<minutes of the day per second of the page, 0 =
//             the time stands still> --param lamp=on|off|auto (auto default) --param lampsw=<f>:<on|off>[,...]. With tod the weights of
//             every frame are the table's at the frame's time (WA's wa_tod.mjs arithmetic) with the lamp's weight (its default or its
//             switch, ramped over 12 frames), given through WA's path (waApply / the held pictures' remake); tod cannot be combined
//             with gw / preset / gwramp. Without tod the page is WB's.
//   THE CLOCK: with tod and no --param clock the clock shows the day's time (wc_day/wc_clock_gpu.mjs timeAt: the hands at the day's
//             time, the pendulum on the page's time); --param clock=0 draws no clock; clock=HH:MM:SS is WB's clock. outSha256 (the
//             frame outside the crop) is also written in mode sleep when the day's clock runs.
//   mode sleep: --param sched=rest (the finger never comes; the page falls asleep by its own rule); --param dstat=1 (per frame,
//             outside the clock's crop: the mean level per channel and the change from the frame before); rows carry daySec, tod, lam.
//   Nothing else changed.
// (WB's header follows.)
// JOB L4a, unit WB: A COPY of wa_weights/wa_test.mjs (sha256 46bc325c..., wb_clock/copies.json). Changed, marked "WB" (TIME_OF_DAY_PLAN.md WB):
//   THE CLOCK (wb_clock/wb_clock_gpu.mjs): --param clock=HH:MM:SS sets the clock's time at frame 0 (--param clockf=n adds n frames),
//             each frame adds 1/60 s; clock=0 (or no clock) draws no clock part and runs no clock pass. With a clock the crop of
//             wb_clock/clock.json is composed again every frame into the texture shown (QB's held pictures included), after
//             everything that writes it and before it is presented or read. Every frame of mode sleep also gets outSha256 (the
//             frame's sha256 with the clock's crop zeroed) when --param clock is given (0 included). Mode clk: the rest frame drawn
//             once, then N frames (--param last) of the clock's passes alone; the crop of every frame kept (clk/chunk_XX.bin, raw rgb).
//   Nothing else changed.
// (WA's header follows.)
// JOB L4a, unit WA: A COPY of qb_levels/qb_test.mjs (sha256 1cd4c4bd..., wa_weights/copies.json). Changed, marked "WA" (TIME_OF_DAY_PLAN.md WA):
//   THE WEIGHTS: a colour per group (fifteen numbers: sun r g b, sky r g b, lamp, screen, ceiling; the exposure folded in), in force from
//             frame 0 and able to change while the page runs. Modules: wa_weights/strands_wa.mjs (use --param strandsmod=wa_weights/
//             strands_wa.mjs), rib_wa.mjs via part_wa.mjs; still / hold / cloth are unchanged copies. Weights enter ONLY through
//             R.setUniforms (the points' colour, the compose, the ribbons' vertex colour); nothing of the chain, the cloth, the light model,
//             the still pass's transmittance or prepare()'s stored difference reads them (wa_weights/how.json).
//   --param gw=<15 numbers, or 5>   the weights (the 15 multipliers as the page uses them)
//   --param preset=<name>           a named time of wa_weights/tod.json (wa_tod.mjs: the table interpolated, the lamp, the exposure)
//   --param gwramp=<preset>:<f0>:<n>  from the weights in force to the preset's, linearly in the fifteen numbers, over n frames:
//             frame f0 + k (k = 0 .. n - 1) has s = (k + 1) / n; from f0 + n - 1 on the preset's weights exactly
//   --param lampsw=<f>:<on|off>[,...]  the lamp switched at frame f: its weight and the exposure between its two values ramp over 12
//             frames (frame f + k has lam moved by (k + 1) / 12), at the preset's time (needs preset=; not with gwramp)
//   None of them: the weights are all ones and every call is the copy's (the same uniform values: QB's page).
//   THE HELD PICTURES: levels B to D draw level A's rest frame (HOLD0) and their own (OWN) at the weights of frame 0; level A in mode
//             sleep keeps its frame 0 (drawn at the weights of frame 0). When the weights CHANGE in a run (a schedule above), the page
//             first keeps, at rest after prepare(), the linear region of level A's rest drawing per group (one-hot draws; and the level's
//             own for B to D), and on every frame whose weights differ from the frame before it remakes HOLD0 (and OWN) by one compute
//             pass (wa_rest): code8(view(sum_g c_g * X_g)), X_g = the kept region of group g inside the page's region, FULL_g outside.
//             The remake is encoded in that frame, before the display reads the pictures; a frame whose weights did not change runs
//             nothing more. A change of weights moves nothing and wakes nothing (no chain or cloth buffer is touched).
//   Hooks: saveGrp's lin_all.npy and img8.png are drawn at the weights in force (all ones: as before); rows of saved frames carry
//             w (the fifteen numbers as float32); res.wa.changes lists every frame whose weights changed. mode zr's "all" draw is at the
//             weights in force. mode prof: --param wcfgs=<tok;tok;...> (tok = ones | <preset> | ramp:<preset>) times each in turn in one
//             session (ramp: from all ones to the preset over the timed frames, a change on every frame).
// JOB L3o, unit QB: A COPY of qa_levers/qa_test.mjs (sha256 b6181061..., qb_levels/copies.json). Changed, marked "QB":
//   --param level=A|B|C|D   the levels (TAIL_QUALITY_PLAN.md QB step 8), per adapter (be.info.vendor: nvidia = rtx, amd = 780m;
//             --param ad=rtx|780m must agree when given): LEVELS below. Absent: --param qacfg as QA's page (absent too: LF's page).
//             In prof's cfgs a token A..D stands for the level's cfg on the run's adapter.
//   THE UNTOUCHED FRAME (step 3) replaces QA-R's: with a lossy lever on, the page keeps level A's rest picture (HOLD0: prepare() with
//             the drawing levers off, the rest frame drawn) and the level's own rest picture (OWN: drawn after the level's prepare()).
//             The frame SHOWN (its png / hash, the present pass) is: HOLD0 before the hair first moves (the Worker's maxMove > 0);
//             from the first move f1 for QB_N frames out8 + w (HOLD0 - OWN), w = 1 - k / QB_N at f1 + k (k = 0 .. QB_N - 1); then
//             out8 (live). Falling asleep at p_s (sleep mode): frames p_s + k (k = 0 .. QB_N - 2) show LAST + w (HOLD0 - LAST), LAST =
//             the last awake shown frame, w = (k + 1) / QB_N; from p_s + QB_N - 1 on HOLD0 itself is presented (no blend, the present
//             pass only). Asleep resets "moved": after a wake the page shows HOLD0 until the hair moves, then fades in again. The
//             blend is one compute pass (qb_fade) over the frame; no simulation pass runs for it. QB_N = 15 = ceil(57 / 4): 57 = the
//             largest per-channel difference of a level's own rest frame from level 0's in QA's round-1 frames
//             (qb_levels/work/restdiff_N.json), 4 = half of QB4's 8 levels. Level A never uses it (LF's pixels).
//   QB REPAIR (round 2, QB3): in mode sleep level A too shows its rest frame (its own frame 0) whenever the hair is at rest bit for
//             bit: before the first move, on every asleep frame (at once, no fade) and after a wake until the hair moves (makeDisplay
//             aMode). Its modes rec / flick / prof are unchanged (DISP = null: LF's pixels). The "asleep from" event records how far
//             the slept cloth's nodes are from frame 0's (clothSxMaxFromFrame0Mm). Pipelining (pipe) stays a prof-mode switch in no level.
//             out8 stays the level's own live picture: the hooks (img_live, grp) read it as before; the frame's png reads SHOWN.
//   mode prof: --param tmode=full|light|none (the timer on every pass / on t_mark only / no timer), rows carry the GPU timeline
//             (span, markToFirst, gaps, gapBefore per pass) and --param fence=1 an empty onSubmittedWorkDone after each frame
//             (fenceMs, outside the wall); --param pipe=1 submits frame f before awaiting frame f-1's completion (wall = completion to
//             completion); each run ends with the sha256 of dispBuf, the cloth's sx and out8 (endSha).
// JOB L3n, unit QA: A COPY of lc_hair/tools/lc_test.mjs (sha256 73b6337b..., qa_levers/copies.json), LF's harness. Changed, marked "QA":
// THE LEVERS, every one a page parameter that is OFF by default (absent = LF's page exactly; use --param strandsmod=qa_levers/strands_qa.mjs,
// whose level 0 is LB's drawing):
//   qhold=1   X1 (exact): the hold pass by the workgroup (qa_levers/hold_qa.mjs), writing FC's own E buffer
//   qkeys=1   X2 (exact): ea_keys by the workgroup (strands_qa.mjs QA-X2)
//   fstep=2|4 F (lossy): every second / fourth fibre drawn, the width times the step (strands_qa.mjs QA-F); fws=<x> overrides the width
//   sres=0.75|0.5 S (lossy): the strand pass at that resolution inside the region, filtered up (strands_qa.mjs QA-S)
//   lrate=2|3 L (lossy): the light's passes (gb_deposit, gb_dtex, gb_T, gb_light) and the still pass's shadow (gc_still) only on
//             frames f % lrate == 0; between, the light and the transmittance of the frame before are drawn
//   grate=2|3 G (lossy): the still pass's shadow (gc_still) only on frames f % grate == 0
//   dhz=2|3   Z (lossy): the light, the still pass and the DRAWING (points, keys, sort, ribbons' colour and depth, strands,
//             compose) only on frames f % dhz == 0 (30 / 20 Hz), the chain, the cloth and the ribbons' weight state every
//             60 Hz frame as before; a frame not drawn shows the last frame drawn
//   The levers are applied BEFORE prepare(), so the stored look is made with them (the untouched frame stays the accepted one).
//   mode prof: --param cfgs=<cfg;cfg;...> (a cfg = tokens joined by '+': L0, qhold, qkeys, f2, f4, s75, s50, l2, l3, g2, g3,
//             z2, z3) times every cfg in turn in ONE session (level 0 first and last); rows record lit / drawn per frame.
//   mode mchk: --param flicks=<deg:speed,...> first last: every frame drawn and its 8-bit picture hashed (QA8's M = 1 / M = 3).
// QA REPAIR (round 2), marked "QA-R": THE HELD UNTOUCHED FRAME. With a lossy lever on (fstep > 1, sres, lrate > 1, grate > 1 or
//   dhz > 1) in modes rec / flick / sleep, the page first runs prepare() with every drawing lever off (level 0), draws the rest frame
//   and keeps its 8-bit picture (HOLD0); then the lever is set again and prepare() runs as in round 1 (the stored look is the
//   lever's). Until the hair first moves (the worker's maxMove > 0, the signal that wakes the cloth) every pass still runs as in
//   round 1, and the shown 8-bit frame (out8) is then overwritten by HOLD0: when nothing has moved, the frame shown is level 0's
//   (the plan: "No lever changes the untouched frame"). From the first move on nothing differs from round 1. Level 0 and the exact
//   levers never use it. mode prof (time) and mode zr are unchanged. mode mchk also records the worker's maxMove per frame.
// JOB L3l, unit LC: A COPY of lb_ribbon/tools/lb_test.mjs (sha256 da964bff..., lc_hair/copies.json). Changed, marked "LC": the light module is
// lc_hair/light_lc.mjs; --param light=<json under tail_live> gives the light's variant, numbers, the still shadow's numbers and the carried
// light file (absent: GB's frozen numbers and fa_frame/carried.npy, i.e. LB's page); --param lset=k:v,... overrides light numbers.
// JOB L3k, unit LB: A COPY of la_truth/tools/la_test.mjs (sha256 in lb_ribbon/copies.json). Changed, marked "LB": the part module is
// lb_ribbon/tools/lb_part.mjs; the ribbons' weight state is advanced once per simulation frame (R.rib.encodeStep) in the frame loops of
// rec / flick, prof and sleep (awake frames), never by a draw; after prepare() the shade is set from --param shade=<file under lb_ribbon>
// (lb_part.mjs applyLb, also fade rate / metal / blur radius). Use --param strandsmod=lb_ribbon/strands_lb.mjs.
// JOB L3i, unit LA: A COPY of rc_draw/tools/rc_test.mjs (sha256 b3262f95..., la_truth/copies.json). Changed, marked "LA": (1) --param grp=list in
// modes rec / flick: at those frames, after everything the frame does, the page is drawn again with each light group alone (one-hot
// weights, exactly as saveGroups and GC's prepare do) and with all on: grp/f_<frame>/lin_<group>.npy (the linear frame of that group
// alone, RGB float32 over the page's region CROP), lin_all.npy (RGBA: the linear frame with every group on and the hair coverage in
// alpha), img8.png (the whole 8-bit frame of that last draw) and its sha256 beside the frame's own png when png= names it; then the
// weights are back to all on. Nothing the chain, the cloth or the light computes is touched: the redraw reads the frame's buffers.
// (2) --param lhi=X sets the light model's clamp hi to X (default the frozen 8): lhi=1 clamps the ratio to 1, so the hair's light
// is the carried light alone (LA5's variant). With neither parameter this module is rc_test.mjs.
// JOB L3h, unit RC: A COPY of rb_draw/tools/rb_test.mjs (sha256 in rc_draw/copies.json). Changed, marked "RC": the part module is
// rc_draw/tools/rc_part.mjs (makeRib with --param ribmod=rc|rb, RC's hooks lay / live / nfin / tie / travall, mode gpose: the given
// poses of step 7); makeRib gets the cloth and the backend; the hooks get the PNG writer. Use --param strandsmod=rc_draw/strands_rc.mjs.
// JOB L3g, unit RB: A COPY of re_cloth/tools/re_test.mjs (sha256 in rb_draw/copies.json) with the ribbons drawn. Changed, marked "RB":
//   --param rib=1   the ribbons (rb_draw/rib_gpu.mjs, made by rb_draw/tools/rb_part.mjs makeRib) are given to the drawing (use
//                   --param strandsmod=rb_draw/strands_rb.mjs); the still layer's base textures are S0 (rb_draw/prep/s0_*), the still
//                   depth and GC's tables RB's (rb_draw/prep/still_depth.npy, tab0..6.npy). The light model is imported from
//                   rb_draw/light_rb.mjs (GB's, returning its bake textures; nothing it computes changed) and made BEFORE the renderer
//                   (the ribbons read its textures). rib absent: the page as re_test.mjs draws it.
//   modes rec / flick: nodes=1, g2=list, dep=list, ribsave=list (rb_part.mjs recHooks); mode fit (rb_part.mjs runFit).
//   prof / sleep: the timer's pass cap 48 / 40 -> 64 (four more passes).
// RE COPY of rd_cloth/tools/rd_test.mjs (sha256 240def35..., re_cloth/copies.json): imports re_cloth/cloth_gpu.mjs, re_part.mjs, re_modes.mjs; RE changes marked RE.
// JOB L3f, unit RD: A COPY of tb_tie/tools/tb_test.mjs (sha256 b7bae6db..., rd_cloth/copies.json). Changed, marked "RD": RA's cloth
// (rd_cloth/cloth_gpu.mjs: RA's cloth_gpu.mjs with only its prep path changed; DEFAULTS are RA's) is wired BESIDE the page, as
// ra_cloth/tools/ra_test.mjs wired it into HB's page: after the contact rule in the same frame (it reads restBuf + dispBuf, the
// drawn fibres after the hold pass and TB's rule), asleep until the hair first moves (the Worker's maxMove > 0), and nothing of it is
// written into a buffer of the chain, the light or the drawing; RD's tie-in-room pass (rd_part.mjs) follows it. In modes rec / flick
// / sleep / prof the page is TB's, the cloth beside it; mode sleep sleeps only when the hair AND the cloth are still (RA7's rule)
// and takes --param deg / speed (a sweep flick's finger in HB6's schedule). --param cloth=0 leaves the cloth out (TB's page as it
// was). RD's own modes (crest, csweep, cgeo) are in rd_cloth/tools/rd_modes.mjs. Nothing else changed.
// JOB L3e2b, unit TB: A COPY of fc_ramp/tools/fc_test.mjs (sha256 c6cdfebc..., tb_tie/copies.json). Changed, marked "TB", as
// ta_tie/tools/ta_test.mjs changed hb_test.mjs: a rule that says NEEDS_TDATA (tb_tie/rule_tb.mjs, by --param rulemod) gets T's data
// (tb_part.mjs loadTData) with useT (default 1); res.rule records T's data and constants; mode twice also hashes the drawn
// positions; modes tcount (C_T, C, the dumps for the CPU's count, TB4's selection, T's hold-back), tequiv (TB5: the adopted rule
// hb_cost/rule_hb.mjs and TB's on the same E, every frame) and tgeo (the geometry view) from tb_part.mjs, all with the page's Worker.
// TB's page = FC's page (set=fc hold=1 K=3 strandsmod=hb_cost/strands_hb.mjs M=1 indexed=1) with --param rulemod=tb_tie/rule_tb.mjs.
// JOB L3e2, unit FC: A COPY of fb_hold/tools/fb_test.mjs (fc_ramp/copies.json). Changed, marked "FC":
//   --param set=fc   every mode's solver Worker is FC's (fc_ramp/chain/sim_worker_fc.mjs: set a2 as it is, plus touchFrom: the
//                    finger kept off the strand points below it; solver fc_ramp/chain/hair_fb.mjs, an unchanged copy of FB's)
//   --param hold=1   the hold pass (fc_ramp/hold_fc.mjs) after the skin: the rule, the measures, the light and the drawing read
//                    its output E in place of the skin's D (skin.B.dU is E; skin.encode = skin then hold). Absent: no pass.
//                    FC's page = set=fc hold=1 with the adopted parameters; FA's page = neither (as fa_test.mjs).
//   mode move:       adds FC6's angle between neighbouring segments (both segments in 120..420 mm, and the prototype's reading)
//                    and, with hold=1, FC10's per-fibre offset |E - D| at the fibre's last point (median and largest per frame).
//   modes rec/flick: --param dref=list saves D, E and d after the rule at those frames (ref/); res.worker = the Worker's
//                    touch counters at the run's end. The sleep mode runs FC's Worker with set=fc.
// Nothing else changed: with neither set=fc nor hold=1 this module is fb_test.mjs (FA's page).
// JOB L3e, unit FB: A COPY of fa_frame/tools/fa_test.mjs (sha256 7508370b..., fb_hold/copies.json). Changed, marked "FB":
//   --param set=fb   every mode's solver Worker is FB's (fb_hold/chain/sim_worker_fb.mjs: the set fb_hold/set_fb, held raised,
//                    the finger kept off the strand points below touchFrom); without it (set=fa) the Workers are FA's
//                    (EB's sim_worker.mjs in rec / flick / measure / poses / prof / twice ..., HB's in sleep): FA's page as it was.
//   --param mode=move runs=sweep|<deg:speed,...> [hz=60|30] [dsave=list]   the chain only (skin, rule; no drawing): per
//                    frame on the GPU the count of drawn points with d != 0, in the held zone (<= 160 mm along the fibre)
//                    and the no-touch zone (<= 180 mm), the count over 0.05 mm and the largest |d| there; per point the
//                    largest |d| over the flick, read back at its end and tabulated against the distance along the fibre
//                    (fb_hold/set/arc_mm.npy, zones fb_hold/set/zone.npy). hz=30: the page takes every second 60 Hz frame of
//                    the Worker (RA's 30 Hz). dsave: the room displacements d (rest + d = the drawn positions) at those frames;
//                    dhash=list|all: their sha256 only. Per frame also the largest change from rest of the turn between
//                    neighbouring segments at an interior point (degrees), everywhere and in 160..300 mm (where the hold ends).
//   --param recjpg=1 in mode rec, frames not named in png= are saved as JPEG (the videos' frames), as mode flick does.
// The page is otherwise FA's: the drawing, the still scene, the light, the rule (--param rulemod etc.) unchanged.
// JOB L3e, unit FA: A COPY of hb_cost/tools/hb_test.mjs (sha256 1f65d478..., fa_frame/copies.json). Changed: GC's still-scene table is read from
// fa_frame/prep/tab0..6.npy (remade by FA's copy of gc_prep.py on the new FULL); the inputs are fa_frame/tools/inputs.json (full_* = the new FULL,
// still_depth and carried remade on it). Nothing else changed.
// JOB L3c4, unit HB: A CHANGED COPY of ha_mid/tools/ha_test.mjs (sha256 9b0097b1..., hb_cost/copies.json). Added: the rule module chosen by
// --param rulemod (default HA's rule, unchanged); mode prof (step 2's profile); mode diag (counters of a diagnostic rule copy).
// JOB L3c4, unit HA: A CHANGED COPY of gc_still/tools/gc_test.mjs (sha256 89f823a7..., ha_mid/copies.json). The page is GC's
// (drawing, still scene, stored look, GB's frozen light) UNCHANGED; the rule is HA's (ha_mid/rule_ha.mjs, K from --param K,
// the places' guard ha_mid/prep/guard_pl.f32). Added modes:
//   --param mode=measure runs=sweep|rec|<deg:speed,...> K=0|1|3 [tsel=0.0005] [lamsave=list] [positions=list]
//        the chain only (no drawing): per frame EB's measures and HA's (ha_mid/measure_ha.mjs); the field-selected points
//        and interior places for the exact test (sel/), the samples (samp/), per-frame rows (frames/<name>.json)
//   --param mode=ruletime K=0,1,3 runs=0:1,300:1.5 loops=3   the rule's passes timed (skin, point, sweep, ha_mid), frames
//        30..174 of each flick, no drawing
// Modes rec / flick / poses / timing / twice / zr are GC's, with HA's rule.
// (was) JOB L3c3, unit GC: the test module for tail_live/gpu2/run.mjs (a changed COPY of gb_light/tools/gb_test.mjs, listed in
// gc_still/copies.json). Inputs: gc_still/tools/inputs.json. The chain (Worker solver + rows -> GPU skin -> GPU rule) and
// GB's light model (gb_light/light_gpu.mjs, its frozen numbers and gb_light/carried.npy) are imported and used UNCHANGED;
// the drawing is GC's copy (gc_still/strands_gc.mjs) with GC's still scene (gc_still/still_gpu.mjs) and the stored look.
// Each frame: skin -> rule -> GB light (encodeLive) -> GC still (Tnow from GB's live density) -> points, order, draw.
// Once at the start (prepare): GB's M(rest) and carried light; GC's Trest; the rest frame with every group on -> accU_rest,
// cov_rest, H; then the rest frame drawn group by group with step 4 off -> D_g = FULL_g - that frame.
//   --param mode=rec   [render=list|clip] [png=list] [crops=list] [covs=list] [dbg=list] [off=list] [positions=list] [hashes=list] [rest=1]
//   --param mode=flick deg speed [render=all] [png=list] [dbg=list]
//   --param mode=poses poses=rest,u52,u63,...       per pose: per-group lin crops (one-hot), coverage, the 8-bit crop
//   --param mode=zr K=12                             the zero-tile test (gb_light/tools/zr_test.mjs's method) on GC's drawing
//   --param mode=timing loops warm                   per-pass GPU time, the recorded flick live
//   --param mode=twice                               frames 0, 57 drawn, then b@72: images and light hashes (reproduction)
// This module never reads a file of tail_contact/cb_clip, tail_clip/fb_clip or ga_bake/truth_* (guard below).
import { createLutTexture, GROUPS, WGSL_VIEW_TRANSFORM } from "/live/gpu/frame_pass.mjs";   // WA: WGSL_VIEW_TRANSFORM (the held pictures' remake)
import { rowAt, lampDefault, weights15, presetWeights, lerp15, toMin, WA_TOD_VERSION } from "/live/wa_weights/wa_tod.mjs";   // WA
import { cameraA1, cameraUniform } from "/live/gpu/camera.mjs";
import { createStillShadow, STILL_VERSION } from "/live/wa_weights/still_wa.mjs";   // WA: its copy; QB: the copy with the half-resolution switch (gh, off by default)
import { createMeasureGPU, NST, NHIST, SEL_CAP, SAMP_CAP, PSEL_CAP, PSAMP_CAP } from "/live/ha_mid/measure_ha.mjs";
import { okeyToF32 } from "/live/eb_motion/chain/skin_gpu.mjs";
import { createSkinGPU } from "/live/eb_motion/chain/skin_gpu.mjs";
import { startWorker as startWorkerEB, loadSkinPrep, linFromTailFrame, makeReader, SWEEP } from "/live/eb_motion/tools/eb_test.mjs";
// FB: the Worker of the run: FB's (set=fb) or FA's (EB's here, HB's in sleep mode)
let WSET = "fa";
// PB: the person's path (null: no touch; nothing of PB exists)
let PB_TOUCH = null;
function pbParse(prm) {   // PB
  if (prm.touch === undefined) return null;
  if (String(prm.touch).startsWith("vahair:")) {   // VB4: VA's run's samples and k0 (the worker reads them), with the rule
    if (prm.frule !== "l7b") throw new Error("VB: touch=vahair: needs frule=l7b");
    return { items: [], vahair: "/live/" + String(prm.touch).slice(7), k0: null, depth: prm.touchdepth !== undefined ? Number(prm.touchdepth) : null, frule: "l7b" };
  }
  const items = String(prm.touch).split(",").filter(Boolean).map((s) => { const m = /^((?:[a-z0-9]+\/)?[A-Za-z0-9_.]+)@(\d+)$/.exec(s); if (!m) throw new Error("PB: touch=" + s); return { path: m[1], frame: Number(m[2]) }; });   // UB: an optional <set>/
  if (!items.length) throw new Error("PB: touch empty");
  for (let i = 1; i < items.length; i++) if (items[i].frame <= items[i - 1].frame) throw new Error("PB: touch frames in order");
  if (items[0].frame < 1) throw new Error("PB: a path begins at page frame 1 or later");
  const T = { items, k0: 2 * (items[0].frame - 1), depth: prm.touchdepth !== undefined ? Number(prm.touchdepth) : null };
  if (prm.frule !== undefined) { if (prm.frule !== "l7b") throw new Error("UB: frule=" + prm.frule); T.frule = "l7b"; }   // UB (absent: PB's object exactly)
  return T;
}
function startWorkerFB(deg, speed) {
  const w = new Worker(PB_TOUCH ? "/live/vb_live/vb_worker.mjs" /* VB: was /live/ub_touch/ub_worker.mjs */ :   // UB: was /live/pb_touch/pb_worker.mjs
 WSET === "fc" ? "/live/fc_ramp/chain/sim_worker_fc.mjs" : "/live/fb_hold/chain/sim_worker_fb.mjs", { type: "module" });   // FC: set=fc runs FC's Worker; PB: with touch PB's
  let pending = null;
  w.onmessage = (ev) => { const p = pending; pending = null; if (ev.data.type === "error") p.rej(new Error(ev.data.error)); else p.res(ev.data); };
  w.onerror = (ev) => { if (pending) { const p = pending; pending = null; p.rej(new Error("worker error: " + ev.message)); } };
  const call = (msg, tr) => new Promise((res, rej) => { pending = { res, rej }; w.postMessage(msg, tr || []); });   // VI: tr (the reader's port)
  return {
    init: () => { const rp = window.runner.channel("vb_worker"); return call(PB_TOUCH ? { cmd: "init", deg, speed, touch: PB_TOUCH, reader: rp } : { cmd: "init", deg, speed, reader: rp }, [rp]); },   // PB: touch   // VI: reader (the worker's own port to the data worker, in its first message)
    frameX: (fingerBase, o) => call({ cmd: "frame", fingerBase, ...o }),   // PB: wantPos, stillReset
    samples: (o) => call({ cmd: "samples", ...o }),   // VB: the feed's hair samples (live)
    l2: (o) => call({ cmd: "l2", ...o }),   // VB: the second limb of the last stepped frame (live)
    atrest: () => call({ cmd: "atrest" }),   // PB
    caplog: () => call({ cmd: "caplog" }),   // PB
    frame: (fingerBase) => call({ cmd: "frame", fingerBase }),
    near: (k) => call({ cmd: "near", k }),
    touch: (k) => call({ cmd: "touch", k }),
    xsha: () => call({ cmd: "xsha" }),
    stats: () => call({ cmd: "stats" }),
    terminate: () => w.terminate(),
  };
}
const startWorker = (deg, speed) => (WSET !== "fa" ? startWorkerFB(deg, speed) : startWorkerEB(deg, speed));   // FC: fb or fc
import { loadField } from "/live/eb_motion/tools/eb_live.mjs";
import { parseNpy } from "/s2/engine/gpu/lib/npy.mjs";
import { createLightModel, LIGHT_VERSION } from "/live/lc_hair/light_perf.mjs";   // LC: the light copy   // RB: GB's model, its bake textures returned
import { makeRib, recHooks, runFit, runGivenPoses, applyShade } from "/live/wa_weights/part_wa.mjs";   // WA: its copy (rib_wa); RB; RC: rc_part.mjs; LB: lb_part.mjs; QB: its copy
import { createHoldFC, HOLD_VERSION, OFF_BINS, OFF_BIN_MM } from "/live/fc_ramp/hold_fc.mjs";   // FC
import { createHoldQA } from "/live/wa_weights/hold_wa.mjs";   // WA: its copy; QA-X1; QB: the unchanged copy
import { createClock, parseClock, CLOCK_VERSION } from "/live/wc_day/wc_clock_gpu.mjs";   // WB; WC: its copy (the time per frame)
import { wcDay, hhmmss, WC_TOD_VERSION } from "/live/wc_day/wc_tod.mjs";   // WC
import { createLeg, parseLeg, LEG_VERSION } from "/live/pb_touch/pb_leg_gpu.mjs";
import { createSCProps, SC_VERSION } from "/live/sd_look/sd_props_gpu.mjs";   // SC: the four things' drawing   // SD: the copy (was /live/sc_props/sc_props_gpu.mjs)
import { createFeed } from "/live/va_feed/va_feed.mjs";   // VB: VA's feed, where it is
import { pickThing } from "/live/va_feed/va_pick.mjs";   // APP (2026-12-19): the feed's own pick, asked for the pointer's shape (vbLive.hover)
import { createLiveMotion } from "/live/vc_window/vc_step.mjs";   // VB: the props stepped by the feed's ops   // VC: vc_window/vc_step.mjs (was /live/vb_live/vb_step.mjs; without vcwin the same code)
import { gripPixels } from "/live/zd_knit/zd_pointer.mjs";   // VB: the grips' pixels (the feed's world.grips), as va_run.mjs makes them
import { withNodeMath } from "/live/sc_props/sc_libm.mjs";   // VB
let VB_LIVE = null;   // VB: mode live's state (null in every other mode)
import { createSCMotion } from "/live/sc_props/sc_step.mjs";   // SC: SB's module stepped a page frame   // XC; ZC: the copy (was /live/xh_leg/xh_leg_gpu.mjs); PB: its copy
let XD_R = null; const R_OUT8 = () => XD_R.T.out8;   // XD: the renderer, for legstill's clock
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
// SC: a click of the chain's switch goes into the page's own lamp switch at frame p, as --param lampsw=<p>:<the other state> does
const scLampClick = (p, n) => {
  if (!WCD) throw new Error("SC: a click of the lamp's switch needs --param tod");
  for (let k = 0; k < n; k++) {
    let cur = null; for (const e of WCD.switches) if (p >= e.f) cur = e.to;
    if (cur === null) cur = WCD.lampMode === "on" ? 1 : WCD.lampMode === "off" ? 0 : (lampDefault(SC_TOD, WCD.daySec(p) / 60) ? 1 : 0);
    WCD.switches.push({ f: p, to: 1 - cur });
  }
};
import { VF } from "../vf_pack/vf_roots.mjs";   // VF (2026-12-14): the folders come from one module (were literal paths of the build PC)
const ZC_TL = VF.live;   // VF: the folder comes from vf_roots.mjs (was the literal path of tail_live on the build PC)
const ZC_BOX = [1174, 816, 1348, 996], ZC_REG = [1158, 800, 1364, 1012];   // ZC: the stocking's box (D_BOX) and the group buffer's region (the box grown 16 px, as ZH's)
const ZC_STILLS = { W1: [15, 60], W4: [12], W2: [60], W3: [60], W9: [60], W10: [40], W7: [60] };   // ZC: the stills, frames counted from the pointer going down
function zcParse(prm) {   // ZC
  if (!prm.pull) return null;
  const items = String(prm.pull).split(",").filter(Boolean).map((s) => { const m = /^([A-Za-z0-9_]+)@(\d+)$/.exec(s); if (!m) throw new Error("ZC: --param pull=<track>@<frame>[,...]: " + s); return { name: m[1], f: Number(m[2]) }; });
  for (let i = 1; i < items.length; i++) if (items[i].f <= items[i - 1].f) throw new Error("ZC: pulls in frame order");
  const mode = prm.pullmode || "step";
  if (mode !== "step" && mode !== "live") throw new Error("ZC: --param pullmode=step|live");
  return { items, mode, text: String(prm.pull) };
}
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
// WB: mode clk. The rest frame drawn once into out8; then frames 0..last of the clock's passes alone into out8 (the clock's crop),
// each frame's crop read back (clk8, the crop exactly as copied) and kept in chunks of 300 frames (clk/chunk_XX.bin, raw rgb, rows top
// to bottom); the positions of every frame in clk/frames.json.
async function runClk(ctx, { device, res, R, encDraw, submit }) {
  if (!CLK) throw new Error("WB: mode clk needs --param clock=HH:MM:SS");
  const last = Number(ctx.params.last || 4199);
  submit((enc) => encDraw(enc));
  const [x0, y0, x1, y1] = CLK.crop, cw = x1 - x0, ch = y1 - y0, bpr = Math.ceil((cw * 4) / 256) * 256;
  const CH = 300, frames = [], chunks = [];
  let buf = new Uint8Array(CH * cw * ch * 3), nIn = 0;
  const flush = async () => { if (!nIn) return; const k = chunks.length; const s = await VDW(`clk/chunk_${String(k).padStart(2, "0")}.bin`, buf.subarray(0, nIn * cw * ch * 3)); chunks.push({ k, frames: nIn, sha256: s.sha256 }); nIn = 0; };   // VD: VDW (the prefix)
  for (let f = 0; f <= last; f++) {
    const rb = device.createBuffer({ size: bpr * ch, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder({ label: "wb-clk" });
    const ps = CLK.encode(enc, f, WCUR, R.T.out8);
    enc.copyTextureToBuffer({ texture: CLK.T.clk8 }, { buffer: rb, bytesPerRow: bpr, rowsPerImage: ch }, [cw, ch, 1]);
    device.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(rb.getMappedRange()), base = nIn * cw * ch * 3;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const s = y * bpr + 4 * x, d = base + (y * cw + x) * 3; buf[d] = src[s]; buf[d + 1] = src[s + 1]; buf[d + 2] = src[s + 2]; }
    rb.unmap(); rb.destroy();
    frames.push([f, ps.m, ps.h, ps.p]);
    nIn++;
    if (nIn === CH) await flush();
    if (f % 600 === 0) ctx.log(`clk frame ${f}`);
  }
  await flush();
  buf = null;
  await ctx.writeJson("clk/frames.json", { cols: ["f", "minute", "hour", "pendulum"], frames });
  res.clk = { last, crop: CLK.crop, chunkFrames: CH, chunks, T0: CLK.T0 };
}
const WB_ROOT = VF.live + "/";   // VF: from vf_roots.mjs (was the literal path)   // WB   // WD: (was WBD = .../tail_live/wb_clock) the folder under it is WB_DIRS[clockdir].dir
const zeroCrop = (img, crop, W0) => { const o = img.slice(); const [x0, y0, x1, y1] = crop; for (let y = y0; y < y1; y++) o.fill(0, (y * W0 + x0) * 3, (y * W0 + x1) * 3); return o; };   // WB
// QA: the levers' runtime state (header); lit / drawn decide per frame
const QA = { qhold: 0, qkeys: 0, fstep: 1, fws: null, sres: 0, lrate: 1, grate: 1, dhz: 1, rct: 0, gh: 0, probe: 0, nofold: 0, pipe: 0 };   // QB: rct, gh (step 7), probe (step 6)
// QB: the levels (TAIL_QUALITY_PLAN.md QB step 8); B780X = step 7's pieces that held (qb_levels/levels.json says which)
const B780X = "+rct";   // QB step 7: rct held (START.json step7_rule; work/rct_pixdiff.json, runs/S7_low); gh did not
const LEVELS = {
  rtx: { A: "qhold+qkeys", B: "qhold+qkeys+l3+f2", C: "qhold+qkeys+l3+f2+s75", D: "qhold+qkeys+l3+f2+s75+z2" },
  "780m": { A: "qhold+qkeys", B: "qhold+qkeys+l3+f2+g3" + B780X, C: "qhold+qkeys+l3+f2+g3" + B780X + "+s50", D: "qhold+qkeys+l3+f2+g3" + B780X + "+s50+z2" },
};
let QB_AD = null;   // "rtx" | "780m", from the adapter
let QB_SETPROBE = null;   // QB step 6: the probe switch (set in the page)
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
  const o = { qhold: 0, qkeys: 0, fstep: 1, fws: null, sres: 0, lrate: 1, grate: 1, dhz: 1, rct: 0, gh: 0, probe: 0, nofold: 0, pipe: 0 };   // QB
  for (const t of qbExpand(s).split("+").filter(Boolean)) {   // QB: level tokens
    if (t === "L0") continue;
    else if (t === "rct") o.rct = 1;   // QB step 7
    else if (t === "gh") o.gh = 1;   // QB step 7
    else if (t === "probe") o.probe = 1;   // QB step 6
    else if (t === "nofold") o.nofold = 1;   // QB step 4: the original splat + copy (timing only)
    else if (t === "pipe") o.pipe = 1;   // QB step 4: pipelined frames in mode prof (timing only)
    else if (t === "qhold") o.qhold = 1;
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
import { loadTData, runTCount, runTEquiv, runTGeo, setWorker } from "/live/tb_tie/tools/tb_part.mjs";   // TB
import { createCloth, CLOTH_VERSION } from "/live/wa_weights/cloth_perf.mjs";   // WA: its copy; RD; QB step 4: the copy in ra_splat (cloth_qb.mjs header)
import { createRD } from "/live/re_cloth/tools/re_part.mjs";   // RD
import { runCRest, runCSweep, runCGeo, clothFromRest, clothFrame } from "/live/re_cloth/tools/re_modes.mjs";   // RD

const W = 2048, H = 1152, LO = -16, HI = 7;
// LC: GB5's stats pass, COPIED unchanged from gb_light/tools/gb_test.mjs (--param stats=1 in modes rec / flick)
// GB5 (ii)/(iii) on the GPU: per point, the move since the frame before and the light ratio of its largest group
// (the group with the most carried light, summed over RGB; fixed per point), its relative change since the frame
// before; histograms over points that moved < 0.1 mm since the frame before (ii), and of |light / carried - 1| (largest
// group, and the largest over groups and channels) over points within 0.1 mm of rest (iii, read at frame 720).
const NB = 2000, BW = 0.0005;   // bins of 0.05 %, up to 100 %; last bin = overflow
const WGSL_STATS = /* wgsl */ `
struct SU { n: u32, first: u32, a: u32, b: u32, }
@group(0) @binding(0) var<uniform> su: SU;
@group(0) @binding(1) var<storage, read> rest: array<f32>;
@group(0) @binding(2) var<storage, read> disp: array<f32>;
@group(0) @binding(3) var<storage, read> carried: array<f32>;
@group(0) @binding(4) var<storage, read> outL: array<f32>;
@group(0) @binding(5) var<storage, read_write> prevP: array<f32>;
@group(0) @binding(6) var<storage, read_write> prevR: array<f32>;
@group(0) @binding(7) var<storage, read_write> hist: array<atomic<u32>>;
fn bin(x: f32) -> u32 { return min(u32(x / ${BW}), ${NB - 1}u); }
@compute @workgroup_size(256) fn cs_stats(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= su.n) { return; }
  let i = 3u * k;
  let d = vec3f(disp[i], disp[i + 1u], disp[i + 2u]);
  let p = vec3f(rest[i] + d.x, rest[i + 1u] + d.y, rest[i + 2u] + d.z);
  var gl = 0u;
  var best = -1.0;
  var worst = 0.0;
  for (var g = 0u; g < 5u; g++) {
    let b = (k * 5u + g) * 3u;
    let s = carried[b] + carried[b + 1u] + carried[b + 2u];
    if (s > best) { best = s; gl = g; }
    for (var c = 0u; c < 3u; c++) { if (carried[b + c] > 0.0) { worst = max(worst, abs(outL[b + c] / carried[b + c] - 1.0)); } }
  }
  let b = (k * 5u + gl) * 3u;
  let cs = carried[b] + carried[b + 1u] + carried[b + 2u];
  var r = 1.0;
  if (cs > 0.0) { r = (outL[b] + outL[b + 1u] + outL[b + 2u]) / cs; }
  let pp = vec3f(prevP[i], prevP[i + 1u], prevP[i + 2u]);
  if (su.first == 0u && length(p - pp) < 1e-4) {
    let rel = abs(r / prevR[k] - 1.0);
    atomicAdd(&hist[bin(rel)], 1u);
    atomicAdd(&hist[3u * ${NB}u], 1u);
  }
  if (su.a == 1u && length(d) < 1e-4) {
    atomicAdd(&hist[${NB}u + bin(abs(r - 1.0))], 1u);
    atomicAdd(&hist[2u * ${NB}u + bin(worst)], 1u);
    atomicAdd(&hist[3u * ${NB}u + 1u], 1u);
  }
  prevP[i] = p.x; prevP[i + 1u] = p.y; prevP[i + 2u] = p.z;
  prevR[k] = r;
}`;

function quant(h, off, total, q) { let a = 0; const target = q * total; for (let i = 0; i < NB; i++) { a += h[off + i]; if (a >= target) return (i + 1) * BW; } return NB * BW; }

const CROP = [779, 389, 1243, 1144];
const H3 = VF.h3;   // VF: from vf_roots.mjs (was the literal path of her_3d on the build PC)
const GA = H3 + "/tail_live/ga_bake";
const GB = H3 + "/tail_live/gb_light";
const GC = H3 + "/tail_live/gc_still";
const HA = H3 + "/tail_live/ha_mid";
const RBD = H3 + "/tail_live/rb_draw";   // RB
const fstr = (f) => String(f).padStart(4, "0");
export const CLIP = (() => { const o = [0]; for (let f = 33; f <= 321; f += 2) o.push(f); return o; })();
export const POSES = {
  u52: { key: 52 }, u86: { key: 86 }, u63: { key: 63 }, u120: { key: 120 },
  b46: { deg: 300, speed: 1.5, frame: 46 }, c52: { deg: 270, speed: 1, frame: 52 },
  d51: { deg: 30, speed: 1, frame: 51 }, e60: { deg: 240, speed: 1.5, frame: 60 },
  rest: { rest: true },
};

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
  if (prm.lean !== undefined && prm.lean !== "1" && prm.lean !== "0") throw new Error("VD4: lean=1 or lean=0");   // VD4
  if (prm.lean === "1" && prm.mode !== "live") throw new Error("VD4: lean=1 is mode live's only (the measuring modes read the set-up data again)");   // VD4
  VD_LEAN = prm.lean === "1" ? { n: 0, bytes: 0, failed: [], items: {} } : null;   // VD4: set again at every build
  const mode = prm.mode === "live" ? "sleep" : prm.mode;   // VB: mode live is mode sleep's set-up and loop
  VB_LIVE = prm.mode === "live" ? { prm } : null;   // VB
  if (prm.vcwin !== undefined && !(prm.vcwin === "1" && VB_LIVE)) throw new Error("VC: --param vcwin=1 is mode live's only");   // VC
  WSET = prm.set === "fb" ? "fb" : prm.set === "fc" ? "fc" : "fa";   // FB, FC
  PB_TOUCH = pbParse(prm);   // PB: null without touch
  if (VB_LIVE) { if (PB_TOUCH) throw new Error("VB: mode live takes no touch="); PB_TOUCH = { items: [], k0: null, depth: null, frule: "l7b", live: true }; if (prm.tail === "hairs") PB_TOUCH.hairs = true;   // VW: the pushing finger meets real things only, not the invisible bowl round the chair's rim that kept the old tail in
  if (prm.vjlogcap) PB_TOUCH.logcap = Number(prm.vjlogcap); }   // VJ (VJ-EDIT-2): vjlogcap (the room under test=0): the worker's touch log a ring   // VB: the hair's pointer from the feed, with the rule
  if (PB_TOUCH && WSET !== "fc") throw new Error("PB: touch runs on set=fc");   // PB
  if (prm.earlyworker !== undefined && prm.earlyworker !== "1") throw new Error("VD2: --param earlyworker=1 (nothing else)");   // VD2
  if (prm.earlyworker === "1" && mode === "sleep") {   // VD2: the worker asked to initialise now, beside the GPU set-up; the loop awaits this promise (runSleep)
    const d0 = Number(prm.deg || 0), s0 = Number(prm.speed || 1);   // VD2: as runSleep reads them
    const w0 = WSET !== "fa" ? startWorkerFB(d0, s0) : startWorkerHB(d0, s0);   // VD2
    VDS.wk = w0; VDS.marks.push({ name: "early worker asked", t: +performance.now().toFixed(2), heap: null, total: null });   // VD2
    const ready = w0.init().then((r) => { VDS.marks.push({ name: "early worker ready", t: +performance.now().toFixed(2), heap: null, total: null }); return r; });   // VD2
    ready.catch(() => {});   // VD2: a failure is thrown where the loop awaits it
    VDS.early = { Wk: w0, ready, deg: d0, speed: s0 };   // VD2
  }   // VD2
  const RIB = prm.rib === "1";   // RB
  // HB: the rule module (default HA's, unchanged); --param rulemod=hb_cost/... picks a copy
  const RM = await import(prm.rulemod ? "/live/" + prm.rulemod : "/live/ha_mid/rule_ha.mjs");
  const { createRuleGPU, RULE_VERSION, RMAX, NBIS } = RM;

  if (ctx.vd && ctx.vd.buildDevice) ctx.vd.buildDevice(device);   // VV
  if (prm.tail === "hairs") (await import("/live/vw_hairs/tail_hairs.mjs")).warm(device, CROP);   // VW: its data and shaders beside the page's own preparation
  if(VB_LIVE&&prm.concurrent!=="0"&&prm.lean==="1")trackMove(device,ctx.vd?.afterMove?.());
  const earlyPipelines=RM.requestRule?.(device,Number(prm.gpw || 32),prm.coop!=="0",be.errors,s=>VDP(s));
  earlyPipelines?.catch(()=>{}); // rejection propagated at the join

  // HB: the drawing module (default GC's, unchanged); --param strandsmod=hb_cost/strands_hb.mjs with accu=r32float, M=n
  const SM = await import(prm.strandsmod ? "/live/" + prm.strandsmod : "/live/gc_still/strands_gc.mjs");
  await VDM("modules imported");   // VD
  const { createTailRendererGC, STRANDS_VERSION, TAU_PX, COV_LO } = SM;
  const res = { mode, params: prm, workerSet: WSET, adapter: be.info, versions: { LIGHT_VERSION, STRANDS_VERSION, STILL_VERSION, RULE_VERSION, TAU_PX, COV_LO }, started: new Date().toISOString() };
  const readBuffer = makeReader(device);
  const SB = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const mk = (data, label) => { const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: SB, label }); device.queue.writeBuffer(b, 0, data); return b; };
  const initial=stageBuffer(device,SB,4,mk);
  const mkEmpty = (size, label) => device.createBuffer({ size, usage: SB, label });
  // ---- the chain (as gb_test.mjs)
  
  const concurrent=!!VB_LIVE && prm.concurrent!=="0" && prm.lean==="1";
  const later=job=>onceReady(job,concurrent);
  // Only startup() and subsequent prop draws touch the plate textures.
  // Share the same object, and populate it before joining the setup.
  const still={};
  const nextProps=prm.props==="1" && mode==="sleep" && String(prm.level)==="A" ?
    later(()=>VDH("props start",device,()=>createSCProps(device,{prm,still,readBytes,parseNpy,sha256:b=>ctx.sha256(b),W,H,log:s=>ctx.log(s)}))) : null;

  const streams=concurrent && prm.fastprep!=="0" && prm.hold==="1" &&
    prm.rulemod==="vd_stage/vd_rule_async.mjs" && prm.fastfield!=="0" && prm.coop!=="0"
    ? openStreams(window.runner,prm.checkprep==="1") : null;
  VDS.preparing=streams;
  const readSkin=later(()=>streams?streams.take("skin"):loadSkinPrep(ctx));
  const geometry=streams?await streams.take("geometry"):null;
  const [rest,arcNpy]=geometry?[geometry.rest,geometry.arc]:await Promise.all([readNpyP(ctx,"rest_pos"),
    prm.hold==="1"?readNpyP(ctx,H3+"/tail_live/fb_hold/set/arc_mm.npy"):null]);

  const nextTie=later(()=>streams?streams.take("tie"):loadTData(ctx,arcNpy?.data));
  const N = rest.shape[0];
  const restBuf = await initial(rest.data, "gc-rest");
  res.restSha256 = geometry?.restHash ?? await ctx.sha256(rest.data);
  await VDM("rest read");   // VD
  const prep = await readSkin();
  await VDM("skin prep read");   // VD
  const skinRaw = await createSkinGPU(device, { prep, Lin: await linFromTailFrame(ctx), errors: be.errors });   // FC: the skin as it is; skin below
  await VDM("skin made");   // VD
  const fibreOff = geometry?.fibreOff ?? (await readNpyP(ctx, "fibre_off")).data;
  const F = fibreOff.length - 1;
  const off32 = new Uint32Array(fibreOff.buffer, fibreOff.byteOffset, fibreOff.length);
  const nextField=later(()=>loadField(n=>VDP("field "+n),
    prm.rulemod==="vd_stage/vd_rule_async.mjs" && prm.fastfield!=="0" && prm.coop!=="0"
      && !off32.some((v,i)=>i&&v-off32[i-1]-1>64) ? device : null,prm.verifyfield==="1",streams));
  const nextGuard=later(()=>streams?streams.take("guard"):readBytes(HA+"/prep/guard_pl.f32"));
  const offBuf = mk(off32, "gc-off");
  await VDM("fibre_off read");   // VD
  // FC: the hold pass (fc_ramp/hold_fc.mjs) after the skin; with --param hold=1 every reader of the skin's D (the rule, the
  // measures) reads the pass's output E instead: skin.B.dU is E and skin.encode runs the skin then the hold. hold absent: FA's page.
  const HOLDON = prm.hold === "1";
  let hold = null;
  if (HOLDON) {

    if (arcNpy.data.length !== N) throw new Error("arc length");
    res.arcSha256 = geometry?.arcHash ?? await ctx.sha256(arcNpy.data);
    hold = await createHoldFC(device, { dBuf: skinRaw.B.dU, restBuf, arcData: arcNpy.data, offBuf, nFibres: F, nPoints: N, errors: be.errors });
    res.hold = { HOLD_VERSION, hold: hold.hold, ramp: hold.ramp, bytes: hold.bytes };
    await VDM("hold made");   // VD
  }
  // QA: the levers from the page's params (all off: LF's page); X1's pass writes FC's own E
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
  for (const k of ["qhold", "qkeys", "fstep", "lrate", "grate", "dhz"]) if (prm[k] !== undefined) QA[k] = Number(prm[k]);
  // QB step 6, THE PROBE (in no level): the drawn fibres alone simulated. The skin's tau of every point of a fibre f % 2 != 0 (the
  // fibres f2 does not draw) is set to -1, so the skin writes d = 0 there and returns (its own early-out for a point it does not
  // move); every later per-point pass already returns for a point with d = 0 (cs_point, cs_pguard(_co), cs_hcheck, cs_tcheck,
  // fixSeg; cs_dout copies the 0), so those fibres are skipped from the skin on. The cloth then reads them at rest.
  let ptauProbe = null;
  QB_SETPROBE = (on) => {
    if (on && QA.fstep !== 2) throw new Error("QB: the probe runs with f2 only");
    if (on && !ptauProbe) { ptauProbe = Float32Array.from(prep.ptau); for (let f = 1; f < F; f += 2) for (let b = fibreOff[f]; b < fibreOff[f + 1]; b++) ptauProbe[b] = -1; }
    device.queue.writeBuffer(skinRaw.B.ptau, 0, on ? ptauProbe : prep.ptau);
  };
  if (QA.probe) { QB_SETPROBE(1); res.qb.probe = { undrawnPointsSkipped: ptauProbe.reduce((s, v, i) => s + (v === -1 && prep.ptau[i] !== -1 ? 1 : 0), 0) }; }
  if (prm.sres !== undefined) QA.sres = Number(prm.sres);
  if (prm.fws !== undefined) QA.fws = Number(prm.fws);
  const holdQ = HOLDON ? await createHoldQA(device, { dBuf: skinRaw.B.dU, restBuf, arcBuf: hold.B.arc, offBuf, eBuf: hold.B.E, nFibres: F, offData: off32, errors: be.errors, hold: hold.hold, ramp: hold.ramp }) : null;
  await VDM("holdQ made");   // VD
  // VW (2026-12-22): tail=hairs: the new ponytail (vw_hairs/) stands in for the skin, the hold and the worker's solver
  if (prm.tail !== undefined && prm.tail !== "hairs") throw new Error("VW: tail=hairs (nothing else)");
  if (prm.tail === "hairs" && !(HOLDON && VB_LIVE)) throw new Error("VW: tail=hairs runs in mode live with hold=1");
  const TAIL = VDS.tail = prm.tail === "hairs" ? await (await import("/live/vw_hairs/tail_hairs.mjs")).createTail(device, { prm, N, F, E: hold.B.E, arcBuf: hold.B.arc, prestBuf: skinRaw.B.prest, pfibBuf: skinRaw.B.pfib, Lin: await linFromTailFrame(ctx), camera: await readJson(H3 + "/CAMERA_A1.json"), frame: await readJson(H3 + "/tail_frame.json"), errors: be.errors, clock: () => (VB_LIVE ? VB_LIVE.lastMs : null), log: (s) => ctx.log(s) }) : null;
  if (TAIL) { res.tail = {}; await VDM("new tail made"); }
  const skin = TAIL ? { ...skinRaw, B: { ...skinRaw.B, dU: hold.B.E }, upload: TAIL.upload, encode: TAIL.encode } : HOLDON ? { ...skinRaw, B: { ...skinRaw.B, dU: hold.B.E }, encode(enc) { skinRaw.encode(enc); if (QA.qhold) holdQ.encode(enc); else hold.encode(enc); } } : skinRaw;   // QA-X1
  const dispBuf = mkEmpty(N * 12, "gc-disp");
  const zeroDispBuf = mkEmpty(N * 12, "gc-zero");
  const rd = rest.data;
  const restLen = geometry?.restLen ?? new Float32Array(N);
  if(!geometry)for (let f = 0; f < F; f++) {
    if(f && f%8192===0 && concurrent) {
      const pause=VDP("segment lengths"); if(pause)await pause;
      await (globalThis.scheduler?.yield?.()??new Promise(ok=>setTimeout(ok,0)));
    }
    for (let b = fibreOff[f]; b < fibreOff[f + 1] - 1; b++) restLen[b] = Math.hypot(rd[3 * b + 3] - rd[3 * b], rd[3 * b + 4] - rd[3 * b + 1], rd[3 * b + 5] - rd[3 * b + 2]);
  }
  const preparedGuard=await nextGuard();
  const pgRaw=streams?null:preparedGuard;
  const placeGuard=streams?preparedGuard.guard:new Float32Array(pgRaw.slice().buffer);
  res.placeGuardSha256 = streams?preparedGuard.hash:await ctx.sha256(placeGuard);
  await VDM("placeGuard read");   // VD
  const Kp = Number(prm.K ?? 1);
  setWorker(startWorker);   // TB: the measuring modes run the page's Worker
  
  const tdata=await nextTie();
  if (arcNpy) vdDrop("arc",arcNpy.data);   // TB: T's data (the measuring kernels use it with either rule)
  await VDM("tdata read");   // VD
  const field=await nextField();
  if(streams){res.prepared=await streams.end();VDS.preparing=null;}
  res.roomField={decoded:!!field.nodes.gpu,verified:!!field.nodes.verified,bytes:field.nodes.byteLength};   // app step 7: a hold point before each of its files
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

  let rule = await createRuleGPU(device, {
    shareField:concurrent && mode==="sleep" && prm.overlaprule!=="0",
    sliceUpload:concurrent && prm.sliceupload!=="0",earlyPipelines, pause: (s) => VDP(s),   /* app step 7 */ gpw: Number(prm.gpw || 32), ...(prm.coop !== undefined ? { coop: prm.coop !== "0" } : {}), field, restBuf, dUBuf: skin.B.dU, dOutBuf: dispBuf, offBuf, restLen, nPoints: N, nFibres: F, errors: be.errors, placeGuard, K: Kp, offBufData: off32,
    ...(RM.NEEDS_TDATA ? { tdata, useT: prm.useT === "0" ? 0 : 1 } : {}) });   // TB
  if (VD_LEAN) {   // VD4: the rule has written all of these into its GPU buffers (mk copies at the call) and reads none of them again; the rule's own closures keep `field` and `tdata` alive for the whole session otherwise
    for (const k of ["table", "core", "coarse", "nodes"]) vdDrop("field." + k, field[k]);   // VD4
    for (const k of ["off", "idx", "tris", "guard"]) vdDrop("field.blist." + k, field.blist[k]);   // VD4
    vdDrop("placeGuard", placeGuard); if(pgRaw)vdDrop("placeGuard file bytes",pgRaw);   // VD4
  }   // VD4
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
  const earlyPull=concurrent && prm.earlyfabric!=="0" && prm.prime==="1" && prm.stocking!=="0" ?
    zcMake(ctx,{device,res,spec:{items:[],mode:"step",text:"feed"},read8}) : null;
  if(earlyPull){ZCP=earlyPull;earlyPull.prepareEarly();}   // VD

  async function finishRule(){
    if(rule.bindRule)rule=await rule.bindRule();
    if(VD_LEAN)vdDrop("tdata.tdat",tdata.tdat);
    rule.set({variant:1,useW:1,K:Kp});
    if (VDS.tail) res.tail.rule = await VDS.tail.takeRule(rule, { restBuf, dOutBuf: dispBuf });   // VW
    await VDM("rule made");
    res.rule = { RULE_VERSION, K: Kp, RMAX, NBIS, ruleBytes: rule.bytes, haBytes: rule.haBytes, T: RM.NEEDS_TDATA ? { useT: rule.state.useT, params: rule.tParams, tBytes: rule.tBytes, tdataSha256: tdata.sha256, nT: tdata.nT, tlo: tdata.tlo, thi: tdata.thi, levelsUnderMHeld: tdata.levelsUnderMHeld, levelsUnderMFree: tdata.levelsUnderMFree } : null };   // TB
  if (VDS.tail && res.tail.rule !== "old") { res.tail.given = VDS.tail.dropRule(rule); await VDM("old rule's buffers given back"); return; }   // VW: nobody asks for the old rule's levels, and what only that rule reads is freed
  { const enc = device.createCommandEncoder(); rule.encodeLevel(enc); device.queue.submit([enc.finish()]); }
  await VDM("levels submitted");   // VD
  res.levSha256 = await ctx.sha256(new Uint8Array(await readBuffer(rule.F.lev, N * 4)));   // TB2: S u B's levels (unchanged)
  await VDM("levels read back");
  }
  if(!rule.bindRule)await finishRule();
  // RD: RA's cloth beside the page (its DEFAULTS; a c_* parameter would be recorded, none is used by RD) and RD's measures
  let cloth = null, rdm = null;
  if (prm.cloth !== "0") {
    const cparams = {};
    for (const [k, v] of Object.entries(prm)) if (k.startsWith("c_")) cparams[k.slice(2)] = Number(v);
    await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
    await VDM("drain 1225");   // VD
    const vdCloth = prm.clothmod ? await import("/live/" + prm.clothmod) : null;   // VD2: --param clothmod=vd_stage/vd_cloth_async.mjs picks a copy of the cloth module
    if (vdCloth && vdCloth.CLOTH_VERSION !== CLOTH_VERSION) throw new Error("VD2: clothmod is a copy of another cloth version");   // VD2
    cloth = await (vdCloth ? vdCloth.createCloth : createCloth)(device, { rule, restBuf, dispBuf, nPoints: N, off32, errors: be.errors, params:cparams,shareCloth:!!rule.bindRule && prm.overlapcloth!=="0"});   // VD2: was createCloth
    if (cloth.setQbFold) cloth.setQbFold(!QA.nofold);   // QB step 4
    await VDM("cloth made");   // VD
    await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
    await VDM("drain 1228");   // VD
    rdm = await createRD(device, { cloth, restBuf, dispBuf, restLenBuf: rule.F.restLen, nPoints: N, errors: be.errors });
    await VDM("rd made");   // VD
    res.cloth = { CLOTH_VERSION, params: cloth.params, overrides: cparams, bytes: cloth.bytes, rdBytes: rdm.bytes, prestress: cloth.prestress, meta: { nSoft: cloth.meta.nSoft, nTri: cloth.meta.nTri, nEdges: cloth.meta.nEdges, NN: cloth.meta.NN, origin: cloth.meta.origin, box: cloth.meta.box } };
    const rda = { device, res, cloth, rdm, rule, skin, readBuffer, prm, startWorker, tdata, N, restBuf, dispBuf, off32, errors: be.errors, rest };
    if (mode === "crest") { await runCRest(ctx, rda); res.errors = be.errors.slice(); return res; }
    if (mode === "csweep") { await runCSweep(ctx, rda); res.errors = be.errors.slice(); return res; }
    if (mode === "cgeo") { await runCGeo(ctx, rda); res.errors = be.errors.slice(); return res; }
  }
  if (mode === "tcount") {   // TB
    await runTCount(ctx, { device, res, readBuffer, N, skin, rule, restBuf, dispBuf, prm, tdata, errors: be.errors });
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "tgeo") {   // TB
    await runTGeo(ctx, { device, res, N, skin, rule, restBuf, dispBuf, off32, prm });
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "tequiv") {   // TB: the adopted rule and TB's on the same E
    const HBR = await import("/live/hb_cost/rule_hb.mjs");
    const dispRef = mkEmpty(N * 12, "tb-disp-ref");
    const ruleRef = await HBR.createRuleGPU(device, { field, restBuf, dUBuf: skin.B.dU, dOutBuf: dispRef, offBuf, restLen, nPoints: N, nFibres: F, errors: be.errors, placeGuard, K: Kp, offBufData: off32 });
    ruleRef.set({ variant: 1, useW: 1, K: Kp });
    { const enc = device.createCommandEncoder(); ruleRef.encodeLevel(enc); device.queue.submit([enc.finish()]); }
    res.levRefSha256 = await ctx.sha256(new Uint8Array(await readBuffer(ruleRef.F.lev, N * 4)));
    res.plevSha256 = await ctx.sha256(new Uint8Array(await readBuffer(rule.F.plevg, N * 24)));
    res.plevRefSha256 = await ctx.sha256(new Uint8Array(await readBuffer(ruleRef.F.plevg, N * 24)));
    await runTEquiv(ctx, { device, res, readBuffer, N, F, skin, rule, ruleRef, dispBuf, dispRef, prm });
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "move") {   // FB
    await runMove(ctx, { device, be, res, readBuffer, N, F, skin, rule, dispBuf, restBuf, off32, prm, mk, hold, skinRaw });   // FC: hold, skinRaw
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "measure") {
    await runMeasure(ctx, { device, be, res, readBuffer, N, F, skin, rule, restBuf, offBuf, dispBuf, prm });
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "equiv") {
    // HB1's wider check: HA's rule (ha_mid/rule_ha.mjs) and the chosen rule on the same skinned d, every frame; every float
    // of d', lambda and the flags compared on the GPU
    const HAR = await import("/live/ha_mid/rule_ha.mjs");
    const dispRef = mkEmpty(N * 12, "hb-disp-ref");
    const ruleRef = await HAR.createRuleGPU(device, { field: await loadField(), restBuf, dUBuf: skin.B.dU, dOutBuf: dispRef, offBuf, restLen, nPoints: N, nFibres: F, errors: be.errors, placeGuard, K: Kp, offBufData: off32 });
    ruleRef.set({ variant: 1, useW: 1, K: Number(prm.refK ?? Kp) });   // refK: a negative control (another K must differ)
    { const enc = device.createCommandEncoder(); ruleRef.encodeLevel(enc); device.queue.submit([enc.finish()]); }
    await runEquiv(ctx, { device, res, readBuffer, N, skin, rule, ruleRef, dispBuf, dispRef, prm });
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "diag") {
    await runDiag(ctx, { device, res, readBuffer, N, F, skin, rule, prm, off32 });
    res.errors = be.errors.slice();
    return res;
  }
  if (mode === "ruletime") {
    await runRuleTime(ctx, { device, be, res, skin, rule, prm });
    res.errors = be.errors.slice();
    return res;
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
    if (mode !== "sleep" || String(prm.level) !== "A") throw new Error("SC: props in mode sleep level A only");
    await device.queue.onSubmittedWorkDone();
    SCP=await nextProps();
    SCM = VB_LIVE ? createLiveMotion({ SB: SCP.SB, spec: SCP.spec, sha256: (b) => ctx.sha256(b), vcwin: prm.vcwin === "1", vjcap: prm.vjlogcap ? Number(prm.vjlogcap) : 0 }) : await createSCMotion({ SB: SCP.SB, POSE: SCP.POSE, spec: SCP.spec, prm, sha256: (b) => ctx.sha256(b), readJson });   // VB: live
    await VDM("props made");   // VD
    await SCP.startup(SCM.startMats);
    await VDM("props startup");   // VD
    res.sc = { version: SC_VERSION, boxes: SCP.st.boxes, materials: SCP.st.materials, gbuffer: SCP.st.gbuffer, bytesAtStart: SCP.st.bytes, P0: SCM.P0, paths: SCM.st.paths, proppose: SCM.st.proppose, mayClick: SCM.st.mayClick, crystals: SCP.st.crystals };   // SD: crystals
  } else if (prm.prop || prm.proppose) throw new Error("SC: prop / proppose need props=1");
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
  if (prm.tail === "hairs" && prm.t_law !== "0") stp.cap = SHADOW.cap;   // VW   // LC: the still scene's shadow numbers
  res.model = { frozenUtc: fz.frozen_utc, variant: lvar, params: LM.params, dD: LM.dD, lightFile: prm.light || null, still: stp };
  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  const rib = RIB ? await makeRib(ctx, { device, readNpyP, readJson, rdm, cloth, LM, meta, fp, still, CROP, camU, cam, W, H, errors: be.errors, res, prm, be }) : null;   // RB; RC: cloth, be
  await VDM("ribbons made");   // VD

  res.plate={...pack.plate,layout:pack.layout,uploadSectionMs:performance.now()-plateTime};

  if (res.rib.staticDepthSha256!==res.plate.ribbon.after)throw Error('ribbon depth was not uploaded')

  await device.queue.onSubmittedWorkDone();   // QB rework (exit 77 at start-up): the uploads so far drained first (exact: the GPU order is unchanged)
  await VDD();   // VD
  XCM("renderer");   // XC rework 1: a marker
  const R = await createTailRendererGC(device, { lut, lo: LO, hi: HI, geo, still, region: CROP, W, H, kernel: "tent", M: Number(prm.M || 3), errors: be.errors, ...(prm.accu ? { accUFormat: prm.accu } : {}), ...(prm.indexed ? { indexed: prm.indexed === "1" } : {}), ...(rib ? { rib } : {}), vw: prm.tail === "hairs" && prm.t_law !== "0", tiled: prm.t_tiles !== "0" });   // RB: rib   // VW: vw, tiled
  await VDM("renderer made");
  if (VDS.tail) { Object.assign(res.tail, await VDS.tail.ready()); await VDM("new tail ready"); }   // VW
  if(VB_LIVE && prm.wakeprime!=="0")res.primedDraw=R.primeIndirect();   // VD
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
  if (VDS.tail && prm.t_law !== "0") { res.tail.mend = await VDS.tail.takePicture(R, still); }   // VW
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
  const out8 = { kind: "tex", w: W, h: H, format: "rgba8unorm", family: "unorm8", channels: 4, logicalChannels: 4, npyShape: null, label: "gc-out8", gpu: R.T.out8 };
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
  async function drawWith(w) { R.setUniforms(camU, w, { fx: cam.fx, widthScale: 1 }); submit((enc) => encDraw(enc)); }
  const lightHash = async () => ctx.sha256(new Uint8Array(await readBuffer(outBuf, N * 60)));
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
    R.setFlags({ stepFour: 0, debug: 0, law: prm.tail === "hairs" && prm.t_law !== "0" ? 1 : 0 });   // VW: law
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
  async function saveDbg(dir, f) {
    R.setFlags({ debug: 1 });
    submit((enc) => encDraw(enc));
    const a = await readLin(CROP);
    R.setFlags({ debug: 0 });
    submit((enc) => encDraw(enc));
    return (await ctx.writeNpy(`${dir}/w_${fstr(f)}.npy`, { dtype: "float32", shape: [CROP[3] - CROP[1], CROP[2] - CROP[0], 4], data: a })).sha256;
  }
  async function saveGroups(dir) {
    const [x0, y0, x1, y1] = CROP, cw = x1 - x0, ch = y1 - y0;
    const out = {};
    for (let g = 0; g < 5; g++) {
      const w = [0, 0, 0, 0, 0]; w[g] = 1;
      await drawWith(w);
      const lin = await readLin(CROP);
      const rgb = new Float32Array(cw * ch * 3);
      for (let i = 0; i < cw * ch; i++) { rgb[3 * i] = lin[4 * i]; rgb[3 * i + 1] = lin[4 * i + 1]; rgb[3 * i + 2] = lin[4 * i + 2]; }
      out[GROUPS[g]] = (await ctx.writeNpy(`${dir}/lin_${GROUPS[g]}.npy`, { dtype: "float32", shape: [ch, cw, 3], data: rgb })).sha256;
    }
    await drawWith(ONES);
    const lin = await readLin(CROP);
    const cov = new Float32Array(cw * ch);
    for (let i = 0; i < cw * ch; i++) cov[i] = lin[4 * i + 3];
    out.cov = (await ctx.writeNpy(`${dir}/cov.npy`, { dtype: "float32", shape: [ch, cw], data: cov })).sha256;
    out.c8 = (await ctx.writeNpy(`${dir}/c8.npy`, { dtype: "uint8", shape: [ch, cw, 3], data: crop8(await read8()) })).sha256;
    return out;
  }
  async function setPose(name) {
    const p = POSES[name];
    if (!p) throw new Error("pose " + name);
    if (p.rest) { submit((enc) => enc.clearBuffer(dispBuf)); return { pose: name, rest: true }; }
    if (p.key !== undefined) {
      const path = `${H3}/tail_clip/fa_fibres/disp/d_${fstr(p.key)}.npy`;
      const d = await readNpyP(ctx, path);
      device.queue.writeBuffer(dispBuf, 0, d.data);
      return { pose: name, dispFile: path, dispSha256: await ctx.sha256(d.data) };
    }
    const Wk = startWorker(p.deg, p.speed);
    await Wk.init();
    let next = Wk.frame();
    for (let f = 0; f <= p.frame; f++) {
      const fr = await next;
      if (f < p.frame) next = Wk.frame();
      skin.upload(fr.rows, fr.lockT);
      submit((enc) => { skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc); });
      if (f % 30 === 0) await device.queue.onSubmittedWorkDone();
    }
    Wk.terminate();
    const d = new Float32Array((await readBuffer(dispBuf, N * 12)).buffer);
    return { pose: name, flick: p, dispSha256: await ctx.sha256(d) };
  }

  if (mode === "zr") {
    await prepare();
    await runZr(ctx, { device, res, R, camU, cam, submit, encDraw, readTex });
    res.errors = be.errors.slice();
    return res;
  }
  if ((mode === "rec" || mode === "flick" || mode === "sleep") && qaHoldOn() && R.setQa) {   // QB: level A's rest frame and the level's own, kept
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
  if (mode === "sleep" && !DISP) { DISP = await makeDisplay(device, R.T.out8, true);   /* VK: async (VK1) */ res.qaHold = { aMode: true, displayTexBytes: DISP.bytes };
    if (WAS.dynamic || (SCM && SCM.st.mayClick)) { const k = await keepGroups(device, { R, camU, cam, encDraw, region: CROP, label: "wa-keep-hold0" });   /* SC: || a prop path that may click the switch */ XC_KEPT = k; DISP.setRemake(await makeWRest(device, {   /* VK: async (VK1) */ lut, still, region: CROP, keep: { hold0: k, own: null }, errors: be.errors })); res.wa.kept = ["hold0"]; } }   // WA: level A's rest per group (prepare() left the hair at rest)   // QB REPAIR (QB3): level A's display in mode sleep (makeDisplay's aMode)
    await VDM("display and kept groups");   // VD
  if (SCP) await SCP.setHold({   /* VK: async (VK1) */ lut, LO, HI, region: CROP, regTex: R.T.reg, COV_LO, VT: WGSL_VIEW_TRANSFORM });   // SC: HOLD0's moved rectangles
  if (mode === "prof") DISP = await makeDisplay(device, R.T.out8);   // VK: async (VK1)   // QB: timing only (the textures' contents do not matter there)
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
    if (wdHit(C.crop, CROP) || wdHit(C.crop, ZC_REG)) throw new Error("WD: the clock's crop reaches into the hair's region or the stocking's");   // WD: the clock composes its crop from the still pictures alone
    if (SCP) for (const sb of SCP.st.boxes) if (sb.rect && wdHit(C.crop, sb.rect)) throw new Error("WD: the clock's crop reaches into the rectangle the props draw again (" + sb.name + ")");   // WD: a moved prop writes its rectangle again; the clock would not know
    if (VB_LIVE) VB_LIVE.clk = { Th: WCD.t0 * 60, Tp: WCD.t0 * 60 };   // VB
    const timeAt = VB_LIVE && wcClock ? (() => VB_LIVE.clk) : wcClock ? ((f) => ({ Th: Math.round(WCD.daySec(f) * 60), Tp: WCD.t0 * 60 + f })) : null;   // VB: live: the feed's time   // WC: the hands at the day's time, the pendulum on the page's time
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
  XD_R = R;   // XD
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
    const zcSpec = VB_LIVE ? (prm.stocking === "0" ? null : { items: [], mode: "step", text: "feed" }) : zcParse(prm);   // VB: live: the pulls are the feed's   // step 7 (2026-12-18): stocking=0 makes no pull
    if (zcSpec) {
      if (!LEG) throw new Error("ZC: a pull needs the leg (--param leg=...)");
      if (mode !== "sleep" && mode !== "flick" && mode !== "rec") throw new Error("ZC: a pull in mode sleep, flick or rec");
      ZCP=earlyPull??zcMake(ctx,{device,R,res,spec:zcSpec,read8});
      await VDM("fabric controller made");   // VD
    } else res.zc = { spec: null, made: false };
  }
  res.prepClamp = await readCnt();
  await VDM("prepClamp read");   // VD
  const diagnostics = ["lsave","twice","hashes","grp","rest","stats","dbg","off","cfgs","qacfg","sres"];
  res.weighted = Boolean(prm.weighted === "1" && R.prepareWeighted && prm.level === "A" &&
    ["rec","flick","prof","sleep"].includes(mode) && QA.lrate === 1 && QA.dhz === 1 &&
    !diagnostics.some(k => prm[k]));
  if (res.weighted) await LM.attachWeighted(R);
  await VDM("weighted attached");   // VD
  if (VB_LIVE && res.weighted && prm.history === "1") res.history = await R.prepareHistory();
  await VDM("history prepared");
  if(rule.bindRule)await finishRule();
  if(cloth?.bindCloth){
    await cloth.bindCloth();
    await VDM("cloth pipelines ready");
  }   // VD
  if (VDS.packSave) { if (!XC_KEPT) throw new Error("VD: pack=save needs the kept groups"); await vdSavePack(ctx, { device, res, still, kept: XC_KEPT, R }); await VDA("pack saved"); }   // VD
  if (mode === "poses") {
    const poses = (prm.poses || "rest,u52").split(",").filter(Boolean);
    res.poses = {};
    for (const p of poses) {
      const r = await setPose(p);
      liveLight();
      r.lightSha256 = await lightHash();
      if (prm.stepoff === "1") {
        R.setFlags({ stepFour: 0 });
        r.off = await saveGroups(`off/${p}`);
        R.setFlags({ stepFour: 1 });
      }
      r.files = await saveGroups(`gc/${p}`);
      if (prm.dbg === "1") r.dbg = await saveDbg(`gc/${p}`, 0);
      res.poses[p] = r;
      ctx.log(`pose ${p} ${JSON.stringify(r).slice(0, 160)}`);
    }
  } else if (mode === "fit") {   // RB
    await runFit(ctx, { device, res, R, rib, camU, cam, submit, encDraw, readTex, CROP });
  } else if (mode === "gpose") {   // RC
    await runGivenPoses(ctx, { device, res, R, rib, rdm, cloth, readTex, read8, submit, encDraw, prm, CROP, readBuffer, readNpyP, pngOf });
  } else if (mode === "rec" || mode === "flick") {
    await runRec(ctx, { device, res, readBuffer, N, skin, rule, LM, R, ST, prm, outBuf, lightHash, readCnt, read8, crop8, readLin, drawWith, saveDbg, encDraw, submit, dispBuf, hold, skinRaw, cloth, rdm, rib, readTex, restBuf });   // LC: restBuf (GB5 stats)   // FC: hold, skinRaw; RD: cloth, rdm; RB: rib, readTex
  } else if (mode === "timing") {
    await runTiming(ctx, { device, be, res, N, skin, rule, LM, R, ST, prm });
  } else if (mode === "sleep") {
    await runSleep(ctx, { device, be, res, N, skin, rule, LM, R, ST, prm, readBuffer, dispBuf, read8, crop8, cloth, rdm, readLin });   // RD: cloth, rdm   // VB r2: readLin (vbcov)
  } else if (mode === "prof") {
    await runProf(ctx, { device, be, res, N, F, skin, rule, LM, R, ST, prm, readBuffer, dispBuf, cloth, rdm, camU, cam });   // RD: cloth, rdm; QA: camU, cam
  } else if (mode === "legstill") {   // XC
    await runLegStill(ctx, { device, res, encDraw, submit, read8, tod });
  } else if (mode === "clk") {   // WB
    await runClk(ctx, { device, res, R, encDraw, submit });
  } else if (mode === "mchk") {   // QA8
    await runMchk(ctx, { device, res, skin, rule, LM, R, ST, prm, read8, cloth, rdm, dispBuf });
  } else if (mode === "twice") {
    // reproduction: frames 0 and 57 of the recorded flick, and b@72, each drawn and hashed
    res.repro = {};
    for (const [deg, speed, frames] of [[0, 1, [0, 57]], [300, 1.5, [72]]]) {
      const Wk = startWorker(deg, speed);
      await Wk.init();
      let next = Wk.frame();
      const last = Math.max(...frames);
      for (let f = 0; f <= last; f++) {
        const fr = await next;
        if (f < last) next = Wk.frame();
        skin.upload(fr.rows, fr.lockT);
        submit((enc) => { skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc); });
        if (frames.includes(f)) {
          liveLight();
          submit((enc) => encDraw(enc));
          const img = await read8();
          const key = `${deg}_${f}`;
          res.repro[key] = { img8Sha256: await ctx.sha256(img), lightSha256: await lightHash(), posSha256: await ctx.sha256(new Uint8Array(await readBuffer(R.B.pos, N * 12))), png: (await VDW(`img/${key}.png`, await pngOf(img))).sha256 };   // VD: VDW (the prefix)
        }
        if (f % 30 === 0) await device.queue.onSubmittedWorkDone();
      }
      Wk.terminate();
    }
  } else throw new Error("mode " + mode);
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
  globalThis.__vdRuleMarks = [];   // VD: filled only by vd_rule_marks.mjs (the measurement copy of the rule); empty with the accepted rule
  try { res = await vdMain(c2); failed = false; }   // VD
  finally {   // VD
    try { await VDA("end"); } catch { VDS.marks.push({ name: "end", t: +performance.now().toFixed(2), heap: null, total: null }); }   // VD
    if (res) res.vd = { version: VD_VERSION, timeOrigin: performance.timeOrigin, marksLevel: VDS.level, marks: VDS.marks, prefix: VDS.prefix || null, pack: VDS.pack, firstPicture: VDS.firstPicture, stopAt: VDS.stopAt, hooks: cv ? Object.keys(cv) : null, released: null, lean: VD_LEAN /* VD4 */, ruleMarks: globalThis.__vdRuleMarks.map((m) => ({ name: m.name, t: +m.t.toFixed(2) })) };   // VD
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
  VB_LIVE = null; XD_R = null; LEG = null; XC_KEPT = null; XC_COVLO = null; ZCP = null; SCP = null; SCM = null; SC_TOD = null; SC_BOXES = null;   // VD
  WCD = null; WC_DPREV = null; CLK = null; DISP = null; HOLD0 = null; WAS = null; WCUR = null; WA_SET = null; WA_CHANGES.length = 0;   // VD
  WC_DEV = null; PNG_CV = null; PNG_CX = null; PNG_ID = null; XC_CV = null; XC_CX = null; XC_ID = null;   // VD
  PB_TOUCH = null; QB_SETPROBE = null; qaTouched = false;   // VD
  out.cleared = ["VB_LIVE", "XD_R", "LEG", "XC_KEPT", "XC_COVLO", "ZCP", "SCP", "SCM", "SC_TOD", "SC_BOXES", "WCD", "WC_DPREV", "CLK", "DISP", "HOLD0", "WAS", "WCUR", "WA_SET", "WA_CHANGES",   // VD
    "WC_DEV", "loadPlate", "PNG_CV", "PNG_CX", "PNG_ID", "XC_CV", "XC_CX", "XC_ID", "PB_TOUCH", "QB_SETPROBE", "qaTouched"];   // VD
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

// QA8: M = 1 against M = 3 (two runs, --param M=1 / M=3): per flick (--param flicks=deg:speed,...), the page's frame loop as mode
// prof runs it (chain, cloth, light, still pass, the ribbons' weight state every frame), drawn from frame `first` to `last`, each
// drawn frame's 8-bit picture hashed (sha256); --param dump=deg:speed:f,... also writes those frames' PNGs (img/d<deg>_s<speed>_f<f>.png).
// One session runs every flick in turn: the cloth starts from rest for each flick (clothFromRest), as mode prof does.
async function runMchk(ctx, { device, res, skin, rule, LM, R, ST, prm, read8, cloth, rdm, dispBuf }) {
  const flicks = String(prm.flicks || "").split(",").filter(Boolean).map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const first = Number(prm.first || 30), last = Number(prm.last || 174);
  const dump = new Set(String(prm.dump || "").split(",").filter(Boolean));
  res.mchk = { M: prm.M, first, last, flicks: [] };
  for (const fl of flicks) {
    let clAwake = false;
    if (cloth) await clothFromRest(device, cloth, rdm, dispBuf);
    const Wk = startWorker(fl.deg, fl.speed);
    await Wk.init();
    let next = Wk.frame();
    const hashes = {};
    const mvMm = [];   // QA-R: the worker's maxMove per frame (mm), 0 .. last
    const t0 = performance.now();
    for (let f = 0; f <= last; f++) {
      const fr = await next;
      if (f < last) next = Wk.frame();
      mvMm.push(fr.maxMove * 1e3);   // QA-R
      if (cloth && !clAwake && fr.maxMove > 0) { clAwake = true; cloth.set({ awake: 1 }); }
      skin.upload(fr.rows, fr.lockT);
      const enc = device.createCommandEncoder({ label: "qa-mchk" });
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
      if (cloth) clothFrame(enc, cloth, rdm, clAwake);
      LM.clearCounters(enc); LM.encodeLive(enc); ST.encode(enc, "now");
      if (R.rib && R.rib.encodeStep) R.rib.encodeStep(enc);
      if (f >= first) { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu" }); }
      device.queue.submit([enc.finish()]);
      if (f >= first) {
        const img = await read8();
        hashes[f] = await ctx.sha256(img);
        if (dump.has(`${fl.deg}:${fl.speed}:${f}`)) await VDW(`img/d${fl.deg}_s${fl.speed}_f${fstr(f)}.png`, await pngOf(img));   // VD: VDW (the prefix)
      }
      if (f % 30 === 0) await device.queue.onSubmittedWorkDone();
    }
    Wk.terminate();
    const fm = mvMm.findIndex((v) => v > 0);   // QA-R
    res.mchk.flicks.push({ ...fl, frames: Object.keys(hashes).length, ms: performance.now() - t0, hashes, firstMoveFrame: fm, framesMoved: mvMm.filter((v) => v > 0).length, maxMoveMmLargest: Math.max(...mvMm), maxMoveMm: mvMm });
    ctx.log(`mchk ${fl.deg}:${fl.speed} done ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
}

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
// XC: the hair's live coverage inside B (the part of B in the page's region; outside the region there is no hair): per drawn frame the
// pixels with R.T.lin .w > COV_LO, those not covered at the first frame counted, and per pixel the number of frames covered (tailcov.npy)
function makeTailCov(ctx, { readLin, res }) {
  const box = [Math.max(CROP[0], LEG ? LEG.B[0] : 777), Math.max(CROP[1], LEG ? LEG.B[1] : 458), Math.min(CROP[2], LEG ? LEG.B[2] : 1891), Math.min(CROP[3], LEG ? LEG.B[3] : 1152)];
  const bw = box[2] - box[0], bh = box[3] - box[1], n = bw * bh;
  const cnt = new Uint32Array(n); let first = null; const rows = [];   // XC rework 2: uint32 (the runner writes no uint16)
  return {
    async frame(f, row) {
      const a = await readLin(box);
      let c = 0, cNew = 0;
      const m = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (a[4 * i + 3] > XC_COVLO) { m[i] = 1; c++; cnt[i]++; }
      if (!first) first = m;
      for (let i = 0; i < n; i++) if (m[i] && !first[i]) cNew++;
      row.tailcov = { covered: c, notAtFirst: cNew };
      rows.push([f, c, cNew]);
    },
    async end() {
      res.tailcov = { box, COV_LO: XC_COVLO, rows, file: (await ctx.writeNpy("tailcov.npy", { dtype: "uint32", shape: [bh, bw], data: cnt })).sha256,
        first: (await ctx.writeNpy("tailcov_first.npy", { dtype: "uint8", shape: [bh, bw], data: first || new Uint8Array(n) })).sha256 };
    },
  };
}
// XC: mode legstill (XC2): per item (preset:pose) the weights set, the rest frame drawn and the pose over it (live), the frame written
async function runLegStill(ctx, { device, res, encDraw, submit, read8, tod }) {
  if (!LEG) throw new Error("XC: mode legstill needs --param leg=rest");
  res.legstill = [];
  for (const it of String(ctx.params.legstill || "").split(",").filter(Boolean)) {
    const [pn, pose] = it.split(":");
    const w = pn === "ones" ? new Array(15).fill(1) : pn === "tod" ? (() => { if (!WCD) throw new Error("XD: legstill tod needs --param tod"); return Array.from(WCD.at(0)); })() : presetWeights(tod, pn).w;   // XD: tod
    WA_SET(w); WCUR = w.slice();
    const tag = /^\d+$/.test(pose) ? LEG.rows.order[Number(pose)] : pose;
    await device.queue.onSubmittedWorkDone(); XCM(`legstill ${pn} ${tag} read`);   // XC rework 1: the item before drained; a marker
    const ld = await LEG.loadT(tag, null);
    submit((enc) => { encDraw(enc); LEG.encodeLive(enc, 0, WCUR, tag); if (CLK) CLK.encode(enc, 0, WCUR, R_OUT8()); });   // XD: the clock after the leg
    const img = await read8(); XCM(`legstill ${pn} ${tag} drawn`);   // XC rework 1: a marker
    const wr = await VDW(`legstill/${pn}_${tag}.png`, await pngOf(img));   // VD: VDW (the prefix)
    res.legstill.push({ preset: pn, pose, tag, w: WCUR.map((x) => Math.fround(x)), png: wr.sha256, readMs: ld.ms, clockCrop: CLK ? CLK.crop : null, tod: WCD ? WCD.desc : null });   // XD: clockCrop, tod
    ctx.log(`legstill ${pn} ${tag}`);
  }
}
async function runRec(ctx, a) {
  const { device, res, readBuffer, N, skin, rule, LM, R, ST, prm, outBuf, lightHash, readCnt, read8, readLin, drawWith, saveDbg, encDraw, submit, dispBuf, hold, skinRaw, cloth, rdm, rib, readTex, crop8, restBuf } = a;   // LC: restBuf   // RD: cloth, rdm; RB: rib, readTex, crop8
  const flick = res.mode === "flick";
  const deg = flick ? Number(prm.deg) : 0, speed = flick ? Number(prm.speed) : 1;
  const parse = (s) => {
    const o = new Set();
    if (!s) return o;
    for (const part of s.split(",")) {
      if (part === "clip") CLIP.forEach((f) => o.add(f));
      else if (part === "all") for (let f = 0; f <= 720; f++) o.add(f);
      else if (part.includes("-")) { const [x, y] = part.split("-").map(Number); for (let f = x; f <= y; f++) o.add(f); }
      else o.add(Number(part));
    }
    return o;
  };
  const render = parse(prm.render), png = parse(prm.png), crops = parse(prm.crops), positions = parse(prm.positions), hashes = parse(prm.hashes), dbg = parse(prm.dbg), off = parse(prm.off), covs = parse(prm.covs);
  const dref = parse(prm.dref);   // FC: D (the skin's), E (the hold's) and d after the rule read back at these frames (ref/)
  const grp = parse(prm.grp);   // LA: the per-group frames at these frames
  const lsave = parse(prm.lsave);   // LC
  const GONES = [1, 1, 1, 1, 1];
  async function saveGrp(f, ownImgSha) {   // LA (header (1))
    const [x0, y0, x1, y1] = CROP, cw = x1 - x0, ch = y1 - y0, n = cw * ch, out = {};
    const dir = `grp/f_${fstr(f)}`;
    for (let g = 0; g < 5; g++) {
      const w = [0, 0, 0, 0, 0]; w[g] = 1;
      await drawWith(w);
      const lin = await readLin(CROP);
      const rgb = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { rgb[3 * i] = lin[4 * i]; rgb[3 * i + 1] = lin[4 * i + 1]; rgb[3 * i + 2] = lin[4 * i + 2]; }
      out[GROUPS[g]] = (await ctx.writeNpy(`${dir}/lin_${GROUPS[g]}.npy`, { dtype: "float32", shape: [ch, cw, 3], data: rgb })).sha256;
    }
    await drawWith(WCUR);   // WA: the weights in force (was GONES)
    const lin = await readLin(CROP);
    out.lin_all = (await ctx.writeNpy(`${dir}/lin_all.npy`, { dtype: "float32", shape: [ch, cw, 4], data: lin })).sha256;
    const img = await read8();
    out.img8Sha256 = await ctx.sha256(img);
    out.img8 = (await VDW(`${dir}/img8.png`, await pngOf(img))).sha256;   // VD: VDW (the prefix)
    out.redrawImgEqualsFramePng = ownImgSha ? ownImgSha === out.img8 : null;
    out.crop = CROP;
    return out;
  }
  let touchPushed = 0, touchCut = 0;
  res.frames = {};
  qaTouched = false; res.qaHoldUsed = !!DISP; if (DISP) DISP.reset();   // QA-R; QB
  const csave = parse(prm.csave);   // RD: the cloth's soft positions (sx) and the tie's soft vertices in room coordinates (spos) at these frames
  if (cloth) await clothFromRest(device, cloth, rdm, dispBuf);   // RD
  let clAwake = false;   // RD
  const Wk = startWorker(deg, speed);
  await Wk.init();
  let next = Wk.frame();
  const t0 = performance.now();
  const lastF = Number(prm.last || 720);
  const hk = recHooks(ctx, { device, R, rib, rdm, cloth, readTex, read8, crop8, submit, encDraw, prm, CROP, N, readBuffer, parse, res, name: prm.name || (flick ? `d${deg}_s${speed}` : "rec"), pngOf });   // RB; RC: pngOf
  hk.begin(lastF);   // RB
  let st = null;   // LC: GB5 (ii)/(iii)
  if (prm.stats === "1") {
    const SBs = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const mod = device.createShaderModule({ code: WGSL_STATS, label: "gb_stats" });
    const pipe = await device.createComputePipelineAsync({ label: "gb_stats", layout: "auto", compute: { module: mod, entryPoint: "cs_stats" } });   // VK: async (VK1)
    const su = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const prevP = device.createBuffer({ size: N * 12, usage: SBs }), prevR = device.createBuffer({ size: N * 4, usage: SBs }), hist = device.createBuffer({ size: (3 * NB + 4) * 4, usage: SBs });
    const bgs = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [su, restBuf, dispBuf, LM.B.carried, outBuf, prevP, prevR, hist].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    st = { su, hist, encode(enc) { const cp = enc.beginComputePass({ label: "gb_stats" }); cp.setPipeline(pipe); cp.setBindGroup(0, bgs); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end(); } };
  }
  const twice = parse(prm.twice);   // LC: GB5 (i): at these frames the light is computed again at the same positions and hashed
  const TC = prm.tailcov === "1" ? makeTailCov(ctx, { readLin, res }) : null;   // XC
  for (let f = 0; f <= lastF; f++) {
    const fr = await next;
    if (f < lastF) next = Wk.frame();
    skin.upload(fr.rows, fr.lockT);
    const wChanged = f > 0 && waApply(f);   // WA: this frame's weights (frame 0's are given at start-up)
    if (cloth && !clAwake && fr.maxMove > 0) { clAwake = true; cloth.set({ awake: 1 }); res.clothWokeAt = f; }   // RD
    if (!qaTouched && fr.maxMove > 0) { qaTouched = true; res.qaFirstMove = f; }   // QA-R
    const draw0 = render.has(f) || png.has(f) || crops.has(f) || positions.has(f) || dbg.has(f) || off.has(f) || covs.has(f) || hk.wantsDraw(f);   // RB: || hk
    const draw = QA.dhz > 1 ? qaDrawn(f) : draw0;   // QA-Z: drawn on its own frames only (a saved frame between shows the last drawn)
    if (ZCP) await ZCP.step(f, (lf) => LEG.tagAt(lf));   // ZC: the pull's frame
    const legF = ZCP ? ZCP.legF(f) : f;   // ZC: the leg's own frame
    const legLd = LEG ? await LEG.load(legF) : null;   // XC: the pose of this frame (read before the encoder); ZC: legF (was f)
    if (ZCP) ZCP.draw();   // ZC: the module's frame (its own command buffer, before the frame's)
    const enc = device.createCommandEncoder({ label: "gc-frame" });
    skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
    if (cloth) clothFrame(enc, cloth, rdm, clAwake);   // RD: beside the page, after the rule, before the light and the drawing
    hk.encode(enc, f);   // RB: the nodes of this frame (a copy)
    if (qaLit(f)) { LM.clearCounters(enc); LM.encodeLive(enc, qaDrawn(f)); }   // QA-L / QA-Z
    if (qaStill(f)) ST.encode(enc, "now");   // QA-L / QA-G / QA-Z (the schedule is f % n: res.qa records n)
    if (st) { device.queue.writeBuffer(st.su, 0, new Uint32Array([N, f === 0 ? 1 : 0, f === 720 ? 1 : 0, 0])); st.encode(enc); }   // LC
    if (R.rib && R.rib.encodeStep) R.rib.encodeStep(enc);   // LB: the ribbons' weight state, once per simulation frame
    if (draw) encDraw(enc);
    const legTag = LEG && draw ? LEG.encodeLive(enc, legF, WCUR) : null;   // XC: the pose over the compose (out8); ZC: legF
    let shown = null, dk = null;   // QB: the frame shown (null: out8)
    if (DISP && wChanged) DISP.remake(enc, WCUR);   // WA: the held pictures at the new weights
    if (DISP) { dk = DISP.awake(enc, f, fr.maxMove > 0, draw || render.has(f) || png.has(f)); shown = dk.tex; if (dk.kind === "fadeIn" && dk.k === 0) res.qbFadeFrom = f; }
    if (LEG && DISP && shown === DISP.T.hold0) shown = LEG.encodeHeld(enc, f, WCUR, shown, LEG.tagAt(legF));   // XC: a held picture with the pose; ZC: legF
    if (ZCP) { const s0 = shown || R.T.out8, t = ZCP.encode(enc, WCUR, s0, s0 === R.T.out8 ? "live" : "held"); if (t !== s0) shown = t; }   // ZC: the box layer (before the clock)
    const clkPs = CLK ? CLK.encode(enc, f, WCUR, shown || R.T.out8) : null;   // WB: the clock into the frame shown
    device.queue.submit([enc.finish()]);
    const row = { f };
    if (ZCP) { row.legF = legF; await ZCP.after(row, ZCP.wantsImg() ? await read8(shown) : null); }   // ZC
    if (fr.touchPushed !== undefined) { touchPushed = fr.touchPushed; touchCut = fr.touchCut; }   // FC: the Worker's counters (cumulative)
    if (dref.has(f)) {   // FC
      const dD = new Float32Array((await readBuffer(skinRaw.B.dU, N * 12)).buffer);
      row.refD = await ctx.writeNpy(`ref/D_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: dD });
      if (hold) { const dE = new Float32Array((await readBuffer(hold.B.E, N * 12)).buffer); row.refE = await ctx.writeNpy(`ref/E_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: dE }); }
      const dL = new Float32Array((await readBuffer(dispBuf, N * 12)).buffer);
      row.refAfterRule = await ctx.writeNpy(`ref/dRule_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: dL });
    }
    if (hashes.has(f)) row.lightSha256 = await lightHash();
    if (twice.has(f)) {   // LC: GB5 (i)
      row.lightSha256A = await lightHash();
      submit((e) => { LM.clearCounters(e); LM.encodeLive(e); });
      row.lightSha256B = await lightHash();
    }
    if (lsave.has(f)) {   // LC: the hair's light buffer (every point, 5 groups x RGB) at this frame
      const Lb = new Float32Array((await readBuffer(outBuf, N * 60)).buffer);
      row.light = await ctx.writeNpy(`light/L_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 5, 3], data: Lb });
    }
    if (cloth && csave.has(f)) {   // RD
      const sx = new Float32Array((await readBuffer(cloth.B.sx, cloth.meta.nSoft * 16)).buffer);
      row.clothSx = await ctx.writeNpy(`cloth/sx_${fstr(f)}.npy`, { dtype: "float32", shape: [cloth.meta.nSoft, 4], data: sx });
      const sp = new Float32Array((await readBuffer(rdm.B.spos, cloth.meta.nSoft * 16)).buffer);
      row.clothSpos = await ctx.writeNpy(`cloth/spos_${fstr(f)}.npy`, { dtype: "float32", shape: [cloth.meta.nSoft, 4], data: sp });
    }
    if (positions.has(f)) {
      if (!draw) { submit((e) => R.encodePoints(e)); }   // QA-Z: a frame not drawn: the per-point pass alone makes this frame's positions (rest + d) to read
      const got = new Float32Array((await readBuffer(R.B.pos, N * 12)).buffer);
      row.pos = await ctx.writeNpy(`pos/f_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: got });
    }
    if (render.has(f) || png.has(f)) {
      const img = await read8(shown);   // QB: the frame shown
      row.rawSha256 = await ctx.sha256(img); row.outDSha256 = await ctx.sha256(zeroCrop(img, ZC_BOX, W));   // ZC: the shown frame's pixels (and with the stocking's box zeroed), whatever file is written
      const asPng = png.has(f) || (!flick && prm.recjpg !== "1");   // FB: recjpg (was !flick || png.has(f))
      row.img = (await VDW(`img/f_${fstr(f)}.${asPng ? "png" : "jpg"}`, await pngOf(img, asPng ? "image/png" : "image/jpeg", 0.93))).sha256;   // VD: VDW (the prefix)
    }
    if (crops.has(f)) {
      const lin = await readLin(CROP);
      row.crop = (await ctx.writeNpy(`crop/c_${fstr(f)}.npy`, { dtype: "float32", shape: [CROP[3] - CROP[1], CROP[2] - CROP[0], 4], data: lin })).sha256;
    }
    if (covs.has(f)) {
      const lin = await readLin(CROP);
      const n = (CROP[3] - CROP[1]) * (CROP[2] - CROP[0]), cv = new Float32Array(n);
      for (let i = 0; i < n; i++) cv[i] = lin[4 * i + 3];
      row.cov = (await ctx.writeNpy(`cov/c_${fstr(f)}.npy`, { dtype: "float32", shape: [CROP[3] - CROP[1], CROP[2] - CROP[0]], data: cv })).sha256;
    }
    if (dbg.has(f)) row.dbg = await saveDbg("dbg", f);
    if (TC && draw) await TC.frame(f, row);   // XC: tailcov
    await hk.after(f, row);   // RB
    if (grp.has(f)) row.grp = await saveGrp(f, png.has(f) ? row.img : null);   // LA
    if (off.has(f)) {
      R.setFlags({ stepFour: 0 });
      submit((e) => encDraw(e));
      const img = await read8();
      row.imgOff = (await VDW(`img_off/f_${fstr(f)}.png`, await pngOf(img))).sha256;   // VD: VDW (the prefix)
      R.setFlags({ stepFour: 1 });
      submit((e) => encDraw(e));
    }
    if (f === 0 && prm.rest === "1") {
      const L = new Uint8Array(await readBuffer(outBuf, N * 60));
      const C = new Uint8Array(await readBuffer(LM.B.carried, N * 60));
      let diff = 0; for (let i = 0; i < L.length; i++) if (L[i] !== C[i]) diff++;
      const dd = new Float32Array((await readBuffer(dispBuf, N * 12)).buffer);
      let moved = 0; for (let i = 0; i < dd.length; i++) if (dd[i] !== 0) moved++;
      res.rest0 = { lightSha256: await ctx.sha256(L), carriedSha256: await ctx.sha256(C), bytesDiffer: diff, dispNonzeroFloats: moved };
      await drawWith([1, 1, 0, 1, 1]);
      res.lampOff = (await VDW(`img/f_0000_lampoff.png`, await pngOf(await read8()))).sha256;   // VD: VDW (the prefix)
      await drawWith(WCUR);   // WA: the weights in force again (was all ones)
    }
    if (Object.keys(row).length > 1) { row.w = waRow(); if (wChanged) row.wChanged = true; if (clkPs) row.clk = { m: clkPs.m, h: clkPs.h, p: clkPs.p }; }   // WA; WB: clk
    if (LEG && Object.keys(row).length > 1) { row.legTag = LEG.tagAt(legF); row.legDrawn = legTag; row.legMs = legLd.ms; }   // XC; ZC: legF
    if (LEG && LEG.swingEnd !== null && legF >= LEG.swingEnd && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); res.legFreedAt = f; }   // XC: the swing over
    if (dk && Object.keys(row).length > 1) { row.disp = dk.kind; if (dk.k !== undefined) row.dispK = dk.k; }   // QB
    if (Object.keys(row).length > 1) res.frames[f] = row;
    if (Object.keys(row).length > 1) await device.queue.onSubmittedWorkDone();   // HB: one saved frame's work at a time (memory)
    if (f % 120 === 0) ctx.log(`frame ${f} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    if (f % 30 === 0) await device.queue.onSubmittedWorkDone();
  }
  Wk.terminate();
  if (ZCP) await ZCP.finish();   // ZC
  await hk.end();   // RB
  if (TC) await TC.end();   // XC
  if (st) {   // LC: GB5's numbers as gb_test.mjs computed them
    const h = new Uint32Array((await readBuffer(st.hist, (3 * NB + 4) * 4)).buffer);
    const nI = h[3 * NB], nIII = h[3 * NB + 1];
    res.gb5 = { lastFrame: lastF, binWidth: BW, bins: NB, nPointsMovedLt01mm_allFrames: nI, ii_p999_rel_change_largest_group: quant(h, 0, nI, 0.999), ii_p99: quant(h, 0, nI, 0.99),
      iii_frame: 720, nWithin01mmOfRest_at720: nIII, iii_p99_rel_largest_group: quant(h, NB, nIII, 0.99), iii_p99_rel_worst_group_channel: quant(h, 2 * NB, nIII, 0.99) };
    await ctx.writeNpy("gb5_hist.npy", { dtype: "uint32", shape: [h.length], data: h });
  }
  res.clamp = await readCnt();
  res.worker = { set: res.workerSet, touchPushed, touchCut };   // FC
}

// the zero-tile test on GC's drawing (gb_light/tools/zr_test.mjs's method): the rest frame one-hot per group and all on,
// K times; each draw's FULL lin texture read once and compared with the first draw of the same weights: differing pixels,
// all-zero pixels and the 16 x 16 tiles where they sit
async function runZr(ctx, { device, res, R, camU, cam, submit, encDraw, readTex }) {
  const K = Number(ctx.params.zrK || 12);   // HB: its own parameter (K is the rule's K; HA's runs passed K for both)
  const first = {};
  const rows = [];
  const t0 = performance.now();
  for (let k = 0; k < K; k++) {
    for (let g = -1; g < 5; g++) {
      const w = [0, 0, 0, 0, 0]; if (g >= 0) w[g] = 1; else w.fill(1);
      R.setUniforms(camU, g < 0 ? WCUR : w, { fx: cam.fx, widthScale: 1 });   // WA: "all" = the weights in force
      submit((enc) => encDraw(enc));
      const a = new Uint32Array((await readTex(R.T.lin, [0, 0, W, H])).buffer);
      const key = g < 0 ? "all" : GROUPS[g];
      let zero = 0;
      const ztiles = new Map();
      for (let i = 0; i < W * H; i++) {
        const j = 4 * i;
        if (a[j] === 0 && a[j + 1] === 0 && a[j + 2] === 0 && a[j + 3] === 0) { zero++; const X = i % W, Y = Math.floor(i / W); const t = `${Y >> 4 << 4},${X >> 4 << 4}`; ztiles.set(t, (ztiles.get(t) || 0) + 1); }
      }
      // an all-zero 16 x 16 tile (256 pixels of exact zeros)
      const fullZeroTiles = [...ztiles.entries()].filter(([, n]) => n >= 256).map(([t]) => t);
      if (!first[key]) { first[key] = a; rows.push({ k, g: key, first: true, zero, fullZeroTiles }); continue; }
      let diff = 0;
      const b = first[key];
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
      rows.push({ k, g: key, diffFloats: diff, zero, fullZeroTiles });
    }
    if (k % 4 === 0) ctx.log(`zr k ${k} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
  WA_SET(WCUR);   // WA
  res.zr = { wAll: waRow(), K, draws: rows.length, drawsDifferingFromFirst: rows.filter((r) => r.diffFloats > 0).length, drawsWithZeroTile: rows.filter((r) => r.fullZeroTiles.length).length, rows };
}

// GC9: the recorded flick live, 721 frames per loop, per-pass GPU time (as gb_test.mjs runTiming), main-thread time
async function runTiming(ctx, { device, be, res, N, skin, rule, LM, R, ST, prm }) {
  const { createGpuTimer, INSTRUMENT_VERSION } = await import("/s2/engine/fast2/pace/instrument_pace2.mjs");
  const loops = Number(prm.loops || 1), warm = Number(prm.warm || 30);
  const timer = createGpuTimer(be, null, { ring: 8, maxPasses: 16 });
  const names = ["eb_skin", "eb_rule_point", "eb_rule_sweep", "gb_deposit", "gb_dtex", "gb_T", "gb_light", "gc_still", "ea_points", "ea_keys", "ea_sort", "ea_depth", "ea_strands", "ea_compose"];
  const per = Object.fromEntries([...names, "gpu_total", "gb_total", "gc_total"].map((n) => [n, []]));
  const wall = [], main = [], frameIds = [];
  let fi = 0;
  try {
    for (let L = 0; L < loops; L++) {
      const Wk = startWorker(0, 1);
      await Wk.init();
      let next = Wk.frame();
      for (let f = 0; f <= 720; f++) {
        const t0 = performance.now();
        const fr = await next;
        if (f < 720) next = Wk.frame();
        await timer.beginFrame(fi);
        const tm = performance.now();
        skin.upload(fr.rows, fr.lockT);
        const enc = device.createCommandEncoder({ label: "gc-frame" });
        skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
        LM.encodeLive(enc); ST.encode(enc, "now");
        R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu" });
        device.queue.submit([enc.finish()]);
        const tmEnd = performance.now();
        timer.endFrame();
        await device.queue.onSubmittedWorkDone();
        if (f >= warm) { wall.push(performance.now() - t0); main.push(tmEnd - tm); frameIds.push(fi); }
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
    let tot = 0, gb = 0, gc = 0;
    for (let k = 0; k < r.labels.length; k++) { const v = (r.d[2 * k + 1] - r.d[2 * k]) / 1e6; if (per[r.labels[k]]) { per[r.labels[k]].push(v); tot += v; if (r.labels[k].startsWith("gb_")) gb += v; if (r.labels[k] === "gc_still" || r.labels[k] === "ea_compose") gc += v; } }
    per.gpu_total.push(tot); per.gb_total.push(gb); per.gc_total.push(gc);
  }
  const stat = (a) => { const s = a.slice().sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; return s.length ? { n: s.length, median_ms: q(0.5), p99_ms: q(0.99), max_ms: s[s.length - 1], mean_ms: s.reduce((x, y) => x + y, 0) / s.length } : { n: 0 }; };
  res.timing = { INSTRUMENT_VERSION, loops, warm, missing, instrument: timer.mode, wall_frame_incl_wait: stat(wall), main_thread_upload_encode_submit: stat(main) };
  for (const n of [...names, "gpu_total", "gb_total", "gc_total"]) res.timing[n] = stat(per[n]);
  res.memory = { lightModelTexBytes: LM.texBytes, lightModelBufBytes: LM.bufBytes, rendererTexBytes: R.texBytes, rendererBufBytes: R.bufBytes, ruleBytes: rule.bytes, fieldBytes: rule.fieldBytes, skinBytes: skin.bytes, outLightBytes: N * 60,
    gcStillTablesBytes: (CROP[2] - CROP[0]) * (CROP[3] - CROP[1]) * 16 * 7 };
}

// ---------------- HA: the measuring run (no drawing). Per flick, per frame: skin -> rule (EB's lambdas copied to lamEB
// before the addition) -> measure. Records: points (frame, point, x, y, z) whose field margin < tSel (EB's selection);
// places (frame, b | j << 24, x, y, z) whose field margin < tSel; the samples of the others.
const HSTAT = 16;
async function runMeasure(ctx, { device, be, res, readBuffer, N, F, skin, rule, restBuf, offBuf, dispBuf, prm }) {
  const meas = await createMeasureGPU(device, rule, { restBuf, dUBuf: skin.B.dU, dLBuf: dispBuf, offBuf, nPoints: N, errors: be.errors });
  const tSel = Number(prm.tsel || 0.0005);
  const runs = prm.runs === "sweep" ? SWEEP : (!prm.runs || prm.runs === "rec") ? [{ deg: 0, speed: 1 }] : prm.runs.split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const parseL = (s) => new Set(s ? s.split(",").map(Number) : []);
  const lamsave = parseL(prm.lamsave), positions = parseL(prm.positions);
  const lastF = Number(prm.last || 720);
  const tag = prm.tag || `k${rule.state.K}`;
  res.levSha256 = await ctx.sha256(new Uint8Array(await readBuffer(rule.F.lev, N * 4)));
  res.plevSha256 = await ctx.sha256(new Uint8Array(await readBuffer(rule.F.plevg, N * 24)));
  res.runs = [];
  const pack = (raw, n, f) => { const recs = new Float32Array(n * 5), ru = new Uint32Array(recs.buffer); for (let i = 0; i < n; i++) { ru[i * 5] = f; ru[i * 5 + 1] = raw[i * 4]; ru[i * 5 + 2] = raw[i * 4 + 1]; ru[i * 5 + 3] = raw[i * 4 + 2]; ru[i * 5 + 4] = raw[i * 4 + 3]; } return recs; };
  for (const run of runs) {
    const name = `${tag}_d${run.deg}_s${run.speed}`;
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    const per = [];
    const bufs = { pt: [], pl: [] }, bytes = { pt: 0, pl: 0 }, parts = { pt: 0, pl: 0 }, tot = { pt: 0, pl: 0 }, samp = { pt: [], pl: [] };
    let overflowPt = 0, overflowPl = 0;
    const flush = async (k) => {
      if (!bufs[k].length) return;
      const n = bufs[k].reduce((a, b) => a + b.length, 0), all = new Float32Array(n);
      let o = 0; for (const b of bufs[k]) { all.set(b, o); o += b.length; }
      await ctx.writeNpy(`sel/${name}_${k}${parts[k]++}.npy`, { dtype: "float32", shape: [n / 5, 5], data: all });
      bufs[k] = []; bytes[k] = 0;
    };
    const t0 = performance.now();
    const TP = { pushed: null, cut: null };   // FC7
    let next = Wk.frame();
    for (let f = 0; f <= lastF; f++) {
      const fr = await next;
      const vbX = prm.xsha === "1" ? (await Wk.xsha()).sha256 : null;   // VB4: the solver's state of this frame, asked before the next frame is
      if (f < lastF) next = Wk.frame();
      if (fr.touchPushed !== undefined) { TP.pushed = fr.touchPushed; TP.cut = fr.touchCut; }   // FC7
      skin.upload(fr.rows, fr.lockT);
      meas.reset(f, tSel); meas.resetHist(); rule.clearStats(); rule.clearHaStats();
      const enc = device.createCommandEncoder({ label: "ha-measure-frame" });
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc, { keepEB: true });
      meas.encode(enc);
      device.queue.submit([enc.finish()]);
      const st = new Uint32Array((await readBuffer(meas.B.st, NST * 4)).buffer);
      const hs = new Uint32Array((await readBuffer(rule.F.hstat, HSTAT * 4)).buffer);
      const k = (i) => okeyToF32(st[i]);
      const row = { f, moved: st[0], held: st[1], below025: st[4], minMarginMm: st[0] ? k(5) * 1e3 : null, maxHoldMm: st[1] ? k(6) * 1e3 : 0, sel: st[7], selOverflow: st[8],
        segOver: st[10], segUnder: st[11], minRatio: k(12), maxRatio: k(13), bendMaxDeg: st[22] ? k(14) : 0, guardHeld: st[27],
        plSel: st[28], plOverflow: st[29], plSamp: st[30], lamUp: st[31], lowered: st[32], maxLowerMm: st[32] ? k(33) * 1e3 : 0,
        minMidMm: st[34] !== 0xffffffff ? k(34) * 1e3 : null, minQuarterMm: st[35] !== 0xffffffff ? k(35) * 1e3 : null, minAll7Mm: st[36] !== 0xffffffff ? k(36) * 1e3 : null,
        mid025: st[37], quarter025: st[38], all7025: st[39], movedSegs: st[40],
        haFibres: hs[0], haRoundsMax: hs[1], haFallback: hs[2], haFails: hs[3], haMultiRound: hs[4], haRoundsHist: Array.from(hs.subarray(5, 15)), haMarchCap: hs[15] };
      if (st[22]) {
        const hist = new Uint32Array((await readBuffer(meas.B.hist, NHIST * 4)).buffer);
        const NA = N - 2 * F, zeros = NA - st[22];
        const q = (p) => { const target = p * (NA - 1); let a = zeros; if (a > target) return 0; for (let i = 0; i < NHIST; i++) { a += hist[i]; if (a > target) return (i + 1) * 0.02; } return 90; };
        row.bendP999Deg = q(0.999);
      } else row.bendP999Deg = 0;
      const ns = Math.min(st[7], SEL_CAP);
      overflowPt += st[8];
      if (ns) { const recs = pack(new Uint32Array((await readBuffer(meas.B.sel, ns * 16)).buffer), ns, f); bufs.pt.push(recs); bytes.pt += recs.byteLength; tot.pt += ns; if (bytes.pt > 96 * 2 ** 20) await flush("pt"); }
      const nsamp = Math.min(st[9], SAMP_CAP);
      if (nsamp) samp.pt.push(pack(new Uint32Array((await readBuffer(meas.B.samp, nsamp * 16)).buffer), nsamp, f));
      const np = Math.min(st[28], PSEL_CAP);
      overflowPl += st[29];
      if (np) { const recs = pack(new Uint32Array((await readBuffer(meas.B.psel, np * 16)).buffer), np, f); bufs.pl.push(recs); bytes.pl += recs.byteLength; tot.pl += np; if (bytes.pl > 96 * 2 ** 20) await flush("pl"); }
      const nps = Math.min(st[30], PSAMP_CAP);
      if (nps) samp.pl.push(pack(new Uint32Array((await readBuffer(meas.B.psel, nps * 16, PSEL_CAP * 16)).buffer), nps, f));
      if (lamsave.has(f)) {
        const lam = new Float32Array((await readBuffer(rule.F.lam, N * 4)).buffer);
        const lamEB = new Float32Array((await readBuffer(rule.F.lamEB, N * 4)).buffer);
        row.lamFile = (await ctx.writeNpy(`lam/${name}_${fstr(f)}_ha.npy`, { dtype: "float32", shape: [N], data: lam })).sha256;
        row.lamEBFile = (await ctx.writeNpy(`lam/${name}_${fstr(f)}_eb.npy`, { dtype: "float32", shape: [N], data: lamEB })).sha256;
        let up = 0; for (let i = 0; i < N; i++) if (lam[i] > lamEB[i]) up++;
        row.lamUpReadBack = up;
      }
      if (positions.has(f)) {
        const d = new Float32Array((await readBuffer(dispBuf, N * 12)).buffer);
        row.dispFile = (await ctx.writeNpy(`disp/${name}_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: d })).sha256;
        const du = new Float32Array((await readBuffer(skin.B.dU, N * 12)).buffer);
        row.duFile = (await ctx.writeNpy(`disp/${name}_${fstr(f)}_du.npy`, { dtype: "float32", shape: [N, 3], data: du })).sha256;
        const pf = new Uint32Array((await readBuffer(rule.F.pflag, N * 4)).buffer);
        row.flagFile = (await ctx.writeNpy(`disp/${name}_${fstr(f)}_flags.npy`, { dtype: "uint32", shape: [N], data: pf })).sha256;
      }
      if (vbX) row.xsha = vbX;   // VB4
      per.push(row);
      if (f % 120 === 0) ctx.log(`${name} frame ${f} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    await flush("pt"); await flush("pl");
    for (const kk of ["pt", "pl"]) if (samp[kk].length) {
      const n = samp[kk].reduce((a, b) => a + b.length, 0), all = new Float32Array(n); let o = 0; for (const b of samp[kk]) { all.set(b, o); o += b.length; }
      await ctx.writeNpy(`samp/${name}_${kk}.npy`, { dtype: "float32", shape: [n / 5, 5], data: all });
    }
    Wk.terminate();
    await ctx.writeJson(`frames/${name}.json`, per);
    const mx = (key) => Math.max(...per.map((r) => r[key] ?? -Infinity));
    const mn = (key) => Math.min(...per.filter((r) => r[key] != null).map((r) => r[key]));
    const summ = { ...run, name, workerTouchPushed: TP.pushed, workerTouchCut: TP.cut, ms: performance.now() - t0, selPt: tot.pt, selPl: tot.pl, partsPt: parts.pt, partsPl: parts.pl, overflowPt, overflowPl,
      lamUpTotal: per.reduce((a, r) => a + r.lamUp, 0), loweredMax: mx("lowered"), maxLowerMm: mx("maxLowerMm"), haFallbackTotal: per.reduce((a, r) => a + r.haFallback, 0),
      haRoundsMax: mx("haRoundsMax"), haMarchCapTotal: per.reduce((a, r) => a + r.haMarchCap, 0), minMarginMm: mn("minMarginMm"), minMidMm: mn("minMidMm"), minQuarterMm: mn("minQuarterMm"), minAll7Mm: mn("minAll7Mm"),
      mid025Max: mx("mid025"), all7025Max: mx("all7025"), segOverMax: mx("segOver"), segUnderMax: mx("segUnder"), maxRatio: mx("maxRatio"), minRatio: mn("minRatio"), bendMaxDeg: mx("bendMaxDeg"), bendP999MaxDeg: mx("bendP999Deg") };
    res.runs.push(summ);
    ctx.log(`run ${name} done ${JSON.stringify(summ).slice(0, 500)}`);
  }
}

// ---------------- FB step 2 / FB2: how far each drawn point moves, against its distance along the fibre (the chain only)
const WGSL_MOVE = /* wgsl */ `
struct MU { n: u32, reset: u32, p0: u32, p1: u32, }
@group(0) @binding(0) var<uniform> mu: MU;
@group(0) @binding(1) var<storage, read> d: array<f32>;
@group(0) @binding(2) var<storage, read> zone: array<u32>;
@group(0) @binding(3) var<storage, read_write> mx: array<f32>;
@group(0) @binding(4) var<storage, read_write> st: array<atomic<u32>, 16>;
@group(0) @binding(5) var<storage, read> rest: array<f32>;
fn R(b: u32) -> vec3f { return vec3f(rest[3u * b], rest[3u * b + 1u], rest[3u * b + 2u]); }
fn D(b: u32) -> vec3f { return vec3f(d[3u * b], d[3u * b + 1u], d[3u * b + 2u]); }
fn turnDeg(a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let e0 = b - a; let e1 = c - b;
  let den = length(e0) * length(e1);
  if (!(den > 0.0)) { return 0.0; }
  return acos(clamp(dot(e0, e1) / den, -1.0, 1.0)) * 57.29577951;
}
@compute @workgroup_size(256) fn cs_move(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= mu.n) { return; }
  let x = d[3u * i]; let y = d[3u * i + 1u]; let z = d[3u * i + 2u];
  let l = sqrt(x * x + y * y + z * z);
  if (mu.reset == 1u) { mx[i] = l; } else { mx[i] = max(mx[i], l); }
  let zo = zone[i] & 3u;
  if (x != 0.0 || y != 0.0 || z != 0.0) {
    atomicAdd(&st[0], 1u); atomicMax(&st[1], bitcast<u32>(l));
    if (zo == 1u) { atomicAdd(&st[2], 1u); atomicMax(&st[3], bitcast<u32>(l)); if (l > 0.00005) { atomicAdd(&st[4], 1u); } }
    if (zo >= 1u) { atomicAdd(&st[5], 1u); atomicMax(&st[6], bitcast<u32>(l)); if (l > 0.00005) { atomicAdd(&st[7], 1u); } }
  }
  // the bend between neighbouring segments at an interior point (bit 4), its change from rest in degrees; bit 8 = the
  // band where the hold ends (160 to 300 mm along the fibre)
  if ((zone[i] & 4u) != 0u) {
    let a = R(i - 1u) + D(i - 1u); let b = R(i) + D(i); let c = R(i + 1u) + D(i + 1u);
    let dg = abs(turnDeg(a, b, c) - turnDeg(R(i - 1u), R(i), R(i + 1u)));
    atomicMax(&st[8], bitcast<u32>(dg));
    if ((zone[i] & 8u) != 0u) { atomicMax(&st[9], bitcast<u32>(dg)); if (dg > 10.0) { atomicAdd(&st[10], 1u); } }
  }
  // FC6: the angle itself between neighbouring segments (degrees), bit 16 = both segments between 120 and 420 mm along the
  // fibre (arc(i - 1) >= 120, arc(i + 1) <= 420: the plan's words), bit 32 = the prototype's reading (120 < arc(i) < 420)
  if ((zone[i] & 48u) != 0u) {
    let a = R(i - 1u) + D(i - 1u); let b = R(i) + D(i); let c = R(i + 1u) + D(i + 1u);
    let ang = turnDeg(a, b, c);
    if ((zone[i] & 16u) != 0u) { atomicMax(&st[11], bitcast<u32>(ang)); if (ang > 60.0) { atomicAdd(&st[12], 1u); } }
    if ((zone[i] & 32u) != 0u) { atomicMax(&st[13], bitcast<u32>(ang)); if (ang > 60.0) { atomicAdd(&st[14], 1u); } }
  }
}`;
async function runMove(ctx, { device, be, res, readBuffer, N, F, skin, rule, dispBuf, restBuf, off32, prm, mk, hold, skinRaw }) {   // FC: hold, skinRaw
  const zoneNpy = await readNpyP(ctx, H3 + "/tail_live/fb_hold/set/zone.npy");
  const arcNpy = await readNpyP(ctx, H3 + "/tail_live/fb_hold/set/arc_mm.npy");
  if (zoneNpy.data.length !== N || arcNpy.data.length !== N) throw new Error("zone / arc length");
  res.zoneSha256 = await ctx.sha256(zoneNpy.data); res.arcSha256 = await ctx.sha256(arcNpy.data);
  const zone32 = Uint32Array.from(zoneNpy.data), arc = arcNpy.data;
  // bit 4: an interior point of its fibre (not its first or last); bit 8: 160 <= arc < 300 mm (where the hold ends)
  for (let f = 0; f < F; f++) for (let b = off32[f] + 1; b < off32[f + 1] - 1; b++) zone32[b] |= 4;
  for (let i = 0; i < N; i++) if (arc[i] >= 160 && arc[i] < 300) zone32[i] |= 8;
  // FC6's two readings (bits 16 and 32), see WGSL_MOVE
  for (let f = 0; f < F; f++) for (let b = off32[f] + 1; b < off32[f + 1] - 1; b++) { if (arc[b - 1] >= 120 && arc[b + 1] <= 420) zone32[b] |= 16; if (arc[b] > 120 && arc[b] < 420) zone32[b] |= 32; }
  const zoneBuf = mk(zone32, "fb-zone");
  const mxBuf = device.createBuffer({ size: N * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, label: "fb-mx" });
  const stBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: "fb-st" });
  const uBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: "fb-mu" });
  const mod = device.createShaderModule({ code: WGSL_MOVE });
  const pipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "cs_move" } });   // VK: async (VK1)
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uBuf } }, ...[dispBuf, zoneBuf, mxBuf, stBuf, restBuf].map((b, i) => ({ binding: i + 1, resource: { buffer: b } }))] });
  const runs = prm.runs === "sweep" ? SWEEP : (prm.runs || "0:1").split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const hz = Number(prm.hz || 60), per = hz === 30 ? 2 : 1;
  const lastF = Math.round(Number(prm.last || 720) / per);
  const dsave = new Set(prm.dsave ? prm.dsave.split(",").map(Number) : []);
  const dhash = new Set(prm.dhash === "all" ? Array.from({ length: lastF + 1 }, (_, k) => k) : prm.dhash ? prm.dhash.split(",").map(Number) : []);
  const tag = prm.tag || `h${hz}`;
  const f32 = (u) => new Float32Array(new Uint32Array([u]).buffer)[0];
  // the table's bins (mm along the fibre): 10 mm to 600, then 50 mm
  const edges = []; for (let a = 0; a < 600; a += 10) edges.push(a); for (let a = 600; a <= 1200; a += 50) edges.push(a); edges.push(1e9);
  const binOf = (a) => { let lo = 0, hi = edges.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a >= edges[m]) lo = m; else hi = m; } return lo; };
  const bins = new Int32Array(N); for (let i = 0; i < N; i++) bins[i] = binOf(arc[i]);
  const bands = [[0, 80], [80, 120], [120, 160], [160, 180], [180, 200], [200, 300], [300, 400], [400, 1e9]];
  res.move = { hz, per, lastF, runs: [] };
  for (const run of runs) {
    const name = `${tag}_d${run.deg}_s${run.speed}`;
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    const rows = [];
    const t0 = performance.now();
    let fr = null, touchCut = 0, touchPushed = 0;
    for (let f = 0; f <= lastF; f++) {
      for (let q = 0; q < per; q++) { if (f === 0 && q > 0) break; fr = await Wk.frame(); }
      if (fr.touchCut !== undefined) { touchCut = fr.touchCut; touchPushed = fr.touchPushed; }
      skin.upload(fr.rows, fr.lockT);
      device.queue.writeBuffer(uBuf, 0, new Uint32Array([N, f === 0 ? 1 : 0, 0, 0]));
      const enc = device.createCommandEncoder({ label: "fb-move" });
      enc.clearBuffer(stBuf);
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
      const cp = enc.beginComputePass(); cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
      if (hold) hold.encodeOffset(enc);   // FC10 (after the rule; reads D and E only)
      device.queue.submit([enc.finish()]);
      const s = new Uint32Array((await readBuffer(stBuf, 64)).buffer);
      rows.push({ f, moved: s[0], maxMm: f32(s[1]) * 1e3, holdMoved: s[2], holdMaxMm: f32(s[3]) * 1e3, holdOver005: s[4], touchZoneMoved: s[5], touchZoneMaxMm: f32(s[6]) * 1e3, touchZoneOver005: s[7],
        bendMaxDeg: f32(s[8]), hingeBendMaxDeg: f32(s[9]), hingeBendOver10: s[10], absBendMaxDeg: f32(s[11]), absBendOver60: s[12], protoBendMaxDeg: f32(s[13]), protoBendOver60: s[14] });
      if (hold) {   // FC10: per fibre |E - D| at its last point: median over the fibres (upper edge of its 0.05 mm bin) and the largest
        const hh = new Uint32Array((await readBuffer(hold.B.hist, OFF_BINS * 4)).buffer), om = new Uint32Array((await readBuffer(hold.B.omx, 16)).buffer);
        let acc = 0, med = null; const target = (F - 1) / 2;
        for (let k = 0; k < OFF_BINS; k++) { acc += hh[k]; if (acc > target) { med = (k + 1) * OFF_BIN_MM; break; } }
        const r = rows[rows.length - 1]; r.offMedMm = med; r.offMaxMm = f32(om[0]) * 1e3; r.offNonZeroFibres = om[1];
      }
      if (dsave.has(f)) {
        const d = new Float32Array((await readBuffer(dispBuf, N * 12)).buffer);
        rows[rows.length - 1].dFile = await ctx.writeNpy(`d/${name}_${fstr(f)}.npy`, { dtype: "float32", shape: [N, 3], data: d });
      }
      if (dhash.has(f)) rows[rows.length - 1].dSha256 = await ctx.sha256(new Uint8Array(await readBuffer(dispBuf, N * 12)));
      if (f % 120 === 0) ctx.log(`${name} frame ${f} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    Wk.terminate();
    const mx = new Float32Array((await readBuffer(mxBuf, N * 4)).buffer);
    // the table: per bin and per band, n, max, mean, p50, p90, p99 of the largest move (mm)
    const groups = edges.slice(0, -1).map(() => []);
    for (let i = 0; i < N; i++) groups[bins[i]].push(mx[i]);
    const summ = (a) => { if (!a.length) return null; const s = Float32Array.from(a).sort(); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] * 1e3; let m = 0; for (const v of s) m += v; return { n: s.length, max: s[s.length - 1] * 1e3, mean: (m / s.length) * 1e3, p50: q(0.5), p90: q(0.9), p99: q(0.99), zero: s.filter((v) => v === 0).length }; };
    const table = groups.map((g, k) => ({ fromMm: edges[k], toMm: edges[k + 1] >= 1e9 ? null : edges[k + 1], ...summ(g) }));
    const bandRows = bands.map(([a, b]) => { const g = []; for (let i = 0; i < N; i++) if (arc[i] >= a && arc[i] < b) g.push(mx[i]); return { fromMm: a, toMm: b >= 1e9 ? null : b, ...summ(g) }; });
    const sum = { ...run, name, ms: performance.now() - t0, frames: rows.length, holdMovedFrames: rows.filter((r) => r.holdMoved).length, holdMovedMax: Math.max(...rows.map((r) => r.holdMoved)), holdMaxMm: Math.max(...rows.map((r) => r.holdMaxMm)),
      holdOver005Total: rows.reduce((a, r) => a + r.holdOver005, 0), touchZoneMovedFrames: rows.filter((r) => r.touchZoneMoved).length, touchZoneMaxMm: Math.max(...rows.map((r) => r.touchZoneMaxMm)), maxMm: Math.max(...rows.map((r) => r.maxMm)),
      touchCut, touchPushed, mxSha256: await ctx.sha256(mx), bendMaxDeg: Math.max(...rows.map((r) => r.bendMaxDeg)), hingeBendMaxDeg: Math.max(...rows.map((r) => r.hingeBendMaxDeg)),
      hingeBendMaxFrame: rows.reduce((a, r) => (r.hingeBendMaxDeg > a.v ? { v: r.hingeBendMaxDeg, f: r.f } : a), { v: -1, f: -1 }).f,
      // FC
      absBendRestDeg: rows[0].absBendMaxDeg, absBendMaxDeg: Math.max(...rows.map((r) => r.absBendMaxDeg)), absBendMaxFrame: rows.reduce((a, r) => (r.absBendMaxDeg > a.v ? { v: r.absBendMaxDeg, f: r.f } : a), { v: -1, f: -1 }).f,
      absBendOver60Total: rows.reduce((a, r) => a + r.absBendOver60, 0), protoBendRestDeg: rows[0].protoBendMaxDeg, protoBendMaxDeg: Math.max(...rows.map((r) => r.protoBendMaxDeg)), protoBendOver60Total: rows.reduce((a, r) => a + r.protoBendOver60, 0),
      offMedMaxMm: hold ? Math.max(...rows.map((r) => r.offMedMm ?? 0)) : null, offMaxMm: hold ? Math.max(...rows.map((r) => r.offMaxMm ?? 0)) : null, workerSet: WSET, hold: !!hold };
    await ctx.writeJson(`move/${name}.json`, { summary: sum, bands: bandRows, table, frames: rows });
    res.move.runs.push(sum);
    ctx.log(`move ${name}: ${JSON.stringify(sum)}`);
  }
}

// ---------------- HA8: the rule's passes timed, frames 30..174 of each flick (the moving frames), per K
async function runRuleTime(ctx, { device, be, res, skin, rule, prm }) {
  const { createGpuTimer, INSTRUMENT_VERSION } = await import("/s2/engine/fast2/pace/instrument_pace2.mjs");
  const Ks = (prm.Ks || "0,1,3").split(",").map(Number);
  const runs = (prm.runs || "0:1,300:1.5").split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const loops = Number(prm.loops || 3);
  const names = ["eb_skin", "eb_rule_point", "eb_rule_sweep", "ha_check", "ha_mid"];
  res.ruletime = { INSTRUMENT_VERSION, loops, frames: "30..174", rows: [] };
  const stat = (a) => { const s = a.slice().sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; return s.length ? { n: s.length, median_ms: q(0.5), p99_ms: q(0.99), max_ms: s[s.length - 1], mean_ms: s.reduce((x, y) => x + y, 0) / s.length } : { n: 0 }; };
  const raw = {};
  for (const K of Ks) {
    rule.set({ K });
    for (const run of runs) {
      const per = Object.fromEntries([...names, "rule_total"].map((n) => [n, []]));
      const timer = createGpuTimer(be, null, { ring: 8, maxPasses: 8 });
      const ids = [];
      let fi = 0;
      try {
        for (let L = 0; L < loops; L++) {
          const Wk = startWorker(run.deg, run.speed);
          await Wk.init();
          let next = Wk.frame();
          for (let f = 0; f <= 174; f++) {
            const fr = await next;
            if (f < 174) next = Wk.frame();
            const timed = f >= 30;
            if (timed) await timer.beginFrame(fi);
            skin.upload(fr.rows, fr.lockT);
            const enc = device.createCommandEncoder({ label: "ha-ruletime" });
            skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
            device.queue.submit([enc.finish()]);
            if (timed) { timer.endFrame(); ids.push(fi); fi++; }
            await device.queue.onSubmittedWorkDone();
          }
          Wk.terminate();
        }
        await timer.flush();
      } finally { timer.restore(); }
      let missing = 0;
      for (const i of ids) {
        const r = timer.take(i);
        if (!r || r.error) { missing++; continue; }
        let rt = 0;
        for (let k = 0; k < r.labels.length; k++) { const v = (r.d[2 * k + 1] - r.d[2 * k]) / 1e6; if (per[r.labels[k]]) { per[r.labels[k]].push(v); if (r.labels[k] !== "eb_skin") rt += v; } }
        per.rule_total.push(rt);
      }
      const row = { K, ...run, missing, instrument: timer.mode };
      for (const n of [...names, "rule_total"]) row[n] = stat(per[n]);
      res.ruletime.rows.push(row);
      raw[`K${K}_d${run.deg}_s${run.speed}`] = per;
      ctx.log(`ruletime K${K} ${run.deg}:${run.speed} ${JSON.stringify(row.rule_total)}`);
    }
  }
  await ctx.writeJson("ruletime_raw.json", raw);
}

// ---------------- HB step 2: the profile. Per run (deg:speed), `loops` times: frames 0..last run as the page runs them
// (skin -> rule (EB + HA) -> GB light -> GC still -> points, order, strands, compose), frames first..last timed: per pass
// (timestamp queries, every pass), the wall time per frame with the wait (from before awaiting the Worker's frame to after
// the GPU has finished it), the main thread's upload + encode + submit, the Worker's own solver / rows time. Then, with
// stats=1, one more untimed pass per run that reads back per frame what the rule did (no read inside a timed frame).
async function runProf(ctx, { device, be, res, N, F, skin, rule, LM, R, ST, prm, readBuffer, dispBuf, cloth, rdm, camU, cam }) {   // RD: cloth, rdm; QA: camU, cam
  const { createGpuTimer, INSTRUMENT_VERSION } = await import("/s2/engine/fast2/pace/instrument_pace2.mjs");
  const runs = (prm.runs || "0:1,300:1.5").split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const loops = Number(prm.loops || 3), first = Number(prm.first || 30), last = Number(prm.last || 174);
  const stat = (a) => { const s = a.slice().sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; return s.length ? { n: s.length, median_ms: q(0.5), p99_ms: q(0.99), max_ms: s[s.length - 1], mean_ms: s.reduce((x, y) => x + y, 0) / s.length } : { n: 0 }; };
  res.prof = { INSTRUMENT_VERSION, loops, first, last, runs: [] };
  const PTP = { pushed: null, cut: null };   // FC7
  res.memory = { ruleBytes: rule.bytes, ruleHaBytes: rule.haBytes, fieldBytes: rule.fieldBytes, guardBytes: rule.guardBytes, skinBytes: skin.bytes, lightModelTexBytes: LM.texBytes, lightModelBufBytes: LM.bufBytes,
    rendererTexBytes: R.texBytes, rendererBufBytes: R.bufBytes, outLightBytes: N * 60, chainBuffers: "rest, d, d' (dispBuf), zero d: 3 x N x 12", chainBufBytes: 3 * N * 12,
    stillPassesTexBytes: 10 * 2048 * 1152 * 16 + 2048 * 1152 * 4, gcTablesBytes: 464 * 755 * 16 * 7 };
  let clAwake = false;   // RD
  if (cloth) res.memory.clothBufBytes = cloth.bytes + rdm.bytes;   // RD
  const encFrame = (enc, f) => {   // QA: f decides lit / still / drawn
    skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
    if (cloth) clothFrame(enc, cloth, rdm, clAwake);   // RD (passes ra_splat, ra_step, ra_bind, rd_tiepos, rd_stiffchk)
    if (qaLit(f)) { LM.clearCounters(enc); LM.encodeLive(enc, qaDrawn(f)); }   // QA
    if (qaStill(f)) ST.encode(enc, "now");   // QA
    if (R.rib && R.rib.encodeStep) R.rib.encodeStep(enc);   // LB
    if (qaDrawn(f)) { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu" }); }   // QA
  };
  // QB: the timer's mode (full: every pass; light: t_mark only; none: no timer), pipelining, the empty-fence probe
  const tmode = prm.tmode || "full", pipe = prm.pipe === "1", fence = prm.fence === "1";
  res.prof.qb = { tmode, pipe, fence, dispTexBytes: DISP ? DISP.bytes : 0 };
  const shaBuf = async (b, n) => ctx.sha256(new Uint8Array(await readBuffer(b, n)));
  // QA: the configurations timed in this one session (--param cfgs; absent: the page as its params set it)
  const cfgs = prm.cfgs ? String(prm.cfgs).split(";").filter(Boolean) : [null];
  res.prof.cfgs = cfgs;
  res.prof.cfgsExpanded = cfgs.map((c) => (c === null ? null : qbExpand(c)));   // QB
  for (let ci = 0; ci < cfgs.length; ci++) { const cfg = cfgs[ci];   // QA: the position in the list (a cfg named twice, L0, is timed twice)
  if (cfg !== null) {
    Object.assign(QA, qaParse(cfg));
    const st = R.setQa ? await R.setQa({ keysco: QA.qkeys, step: QA.fstep, sres: QA.sres }) : null;
    if (R.rib && R.rib.setRct) R.rib.setRct(QA.rct);   // QB step 7
    if (ST.setHalf) ST.setHalf(QA.gh);   // QB step 7
    if (QB_SETPROBE) QB_SETPROBE(QA.probe);   // QB step 6
    if (cloth && cloth.setQbFold) cloth.setQbFold(!QA.nofold);   // QB step 4
    WA_SET(WCUR);   // WA: the weights in force (was all ones)
    await device.queue.onSubmittedWorkDone();
    ctx.log(`prof cfg ${cfg} ${JSON.stringify(QA)} ${JSON.stringify(st)}`);
  }
  // WA: wcfgs = the weights timed in this session, each over every run and loop: ones | <preset> | ramp:<preset> (every timed frame a
  // change: frame f has lerp(ones, preset, (f + 1) / (last + 1)), given before the frame is encoded, inside the main-thread time)
  const wcfgs = prm.wcfgs ? String(prm.wcfgs).split(";").filter(Boolean) : [null];
  const tod = await readJson(H3 + "/tail_live/wa_weights/tod.json");
  const ONES15 = new Array(15).fill(1);
  for (let wi = 0; wi < wcfgs.length; wi++) { const wcfg = wcfgs[wi];
  let wAt = null;
  if (wcfg === "ones") { WA_SET(ONES15); WCUR = ONES15.slice(); }
  else if (wcfg && wcfg.startsWith("ramp:")) { const P = presetWeights(tod, wcfg.slice(5)).w; wAt = (f) => lerp15(ONES15, P, Math.min(1, (f + 1) / (last + 1))); WA_SET(ONES15); WCUR = ONES15.slice(); }
  else if (wcfg) { const P = presetWeights(tod, wcfg).w; WA_SET(P); WCUR = P.slice(); }
  await device.queue.onSubmittedWorkDone();
  for (const run of runs) {
    for (let L = 0; L < loops; L++) {
      if (wAt) { WA_SET(ONES15); WCUR = ONES15.slice(); }   // WA: each loop's ramp from the start
      let wSets = 0;   // WA
      const timer = tmode === "none" ? null : createGpuTimer(be, null, { ring: 8, maxPasses: 64, ...(tmode === "light" ? { only: new Set(["t_mark"]) } : {}) });   // RD: 40 -> 48 (five more passes); RB: 64; QB: tmode
      const rows = [];
      if (cloth) { await clothFromRest(device, cloth, rdm, dispBuf); clAwake = false; }   // RD
      const pp = pipe || QA.pipe === 1;   // QB step 4: pipelined (the param for every cfg, or this cfg's token)
      const holdOn = qaHoldOn();   // QB: the display's pass (the blend on the fade's frames) as the level runs it
      if (DISP) DISP.reset();
      let prevDone = null, t1prev = null;
      try {
        const Wk = startWorker(run.deg, run.speed);
        await Wk.init();
        let next = Wk.frame();
        for (let f = 0; f <= last; f++) {
          const t0 = performance.now();
          const fr = await next;
          const tGot = performance.now();
          if (fr.touchPushed !== undefined) { PTP.pushed = fr.touchPushed; PTP.cut = fr.touchCut; }   // FC7
          if (cloth && !clAwake && fr.maxMove > 0) { clAwake = true; cloth.set({ awake: 1 }); }   // RD
          if (f < last) next = Wk.frame();
          const timed = f >= first;
          if (timed && timer) await timer.beginFrame(rows.length);
          const tm = performance.now();
          if (wAt) { const w = wAt(f); WA_SET(w); WCUR = w; wSets++; }   // WA: a change of weights in this frame
          skin.upload(fr.rows, fr.lockT);
          const enc = device.createCommandEncoder({ label: "hb-frame" });
          encFrame(enc, f);   // QA
          let dk = null;
          if (holdOn && DISP) dk = DISP.awake(enc, f, fr.maxMove > 0, true);   // QB
          device.queue.submit([enc.finish()]);
          const tmEnd = performance.now();
          if (timed && timer) timer.endFrame();
          let t1;
          if (!pp) { await device.queue.onSubmittedWorkDone(); t1 = performance.now(); }
          else { const pd = device.queue.onSubmittedWorkDone(); if (prevDone) await prevDone; t1 = performance.now(); prevDone = pd; }   // QB: frame f-1's completion
          let fenceMs;
          if (fence) { const tf = performance.now(); await device.queue.onSubmittedWorkDone(); fenceMs = performance.now() - tf; }   // QB: nothing pending
          if (timed) rows.push({ f, wall: pp ? (t1prev === null ? null : t1 - t1prev) : t1 - t0, waitWorker: tGot - t0, main: tmEnd - tm, gpuWait: t1 - tmEnd, solverMs: fr.solverMs, rowsMs: fr.rowsMs, workerMs: fr.workerMs, lit: qaLit(f), still: qaStill(f), drawn: qaDrawn(f), ...(fence ? { fenceMs } : {}), ...(dk ? { disp: dk.kind } : {}) });   // QA; QB
          t1prev = t1;
        }
        if (prevDone) await prevDone;
        Wk.terminate();
        if (timer) await timer.flush();
      } finally { if (timer) timer.restore(); }
      let missing = 0;
      const per = {};
      rows.forEach((row, i) => {
        const r = timer ? timer.take(i) : null;
        if (!r || r.error) { missing++; return; }
        row.pass = {};
        let tot = 0, lastEnd = 0;
        const gb = {};
        for (let k = 0; k < r.labels.length; k++) {
          const v = (r.d[2 * k + 1] - r.d[2 * k]) / 1e6; row.pass[r.labels[k]] = (row.pass[r.labels[k]] || 0) + v; tot += v;
          lastEnd = Math.max(lastEnd, r.d[2 * k + 1]);
          if (k >= 2) gb[r.labels[k]] = (gb[r.labels[k]] || 0) + (r.d[2 * k] - r.d[2 * k - 1]) / 1e6;   // QB: the GPU's gap before this pass
        }
        row.gpuSum = tot;
        if (r.labels.length >= 2) {   // QB: the timeline (t_mark is pass 0, submitted before the frame was encoded)
          row.span = lastEnd / 1e6;
          row.markToFirst = (r.d[2] - r.d[1]) / 1e6;
          row.gaps = row.span - tot - row.markToFirst;
          row.gapB = gb;
        }
        for (const [k, v] of Object.entries(row.pass)) (per[k] = per[k] || []).push(v);
      });
      const wl = rows.filter((r) => r.wall !== null);
      const summ = { ...run, wcfg, wcfgIndex: wi, wSets, wEnd: waRow(), cfg, cfgIndex: ci, pipe: pp, fold: cloth ? cloth.qbFold : null, levers: { ...QA }, loop: L, workerTouchPushed: PTP.pushed, workerTouchCut: PTP.cut, missing, instrument: timer ? timer.mode : "none", wall: stat(wl.map((r) => r.wall)), main: stat(rows.map((r) => r.main)), gpuSum: stat(rows.filter((r) => r.gpuSum).map((r) => r.gpuSum)),
        waitWorker: stat(rows.map((r) => r.waitWorker)), solver: stat(rows.map((r) => r.solverMs + r.rowsMs)), gpuWait: stat(rows.map((r) => r.gpuWait)), pass: {} };   // QA: cfg; QB: gpuWait
      if (rows.some((r) => r.span !== undefined)) { summ.span = stat(rows.filter((r) => r.span !== undefined).map((r) => r.span)); summ.gaps = stat(rows.filter((r) => r.gaps !== undefined).map((r) => r.gaps)); summ.markToFirst = stat(rows.filter((r) => r.markToFirst !== undefined).map((r) => r.markToFirst)); }
      if (fence) summ.fence = stat(rows.map((r) => r.fenceMs));
      summ.endSha = { disp: await shaBuf(dispBuf, N * 12), ...(cloth ? { sx: await shaBuf(cloth.B.sx, cloth.meta.nSoft * 16), spos: await shaBuf(rdm.B.spos, cloth.meta.nSoft * 16) } : {}) };   // QB
      for (const [k, v] of Object.entries(per)) summ.pass[k] = stat(v);
      if (QA.dhz > 1 || QA.lrate > 1 || QA.grate > 1) {   // QA: the frames of each kind apart
        const sub = (fn) => ({ wall: stat(rows.filter((r) => fn(r) && r.wall !== null).map((r) => r.wall)), gpuSum: stat(rows.filter((r) => fn(r) && r.gpuSum).map((r) => r.gpuSum)) });
        summ.drawnFrames = sub((r) => r.drawn); summ.undrawnFrames = sub((r) => !r.drawn); summ.litFrames = sub((r) => r.lit); summ.unlitFrames = sub((r) => !r.lit);
      }
      res.prof.runs.push(summ);
      await ctx.writeJson(`prof/c${ci}_w${wi}_d${run.deg}_s${run.speed}_L${L}.json`, rows);   // WA: w<wcfg index>   // QA: c<cfg index>
      ctx.log(`prof ${run.deg}:${run.speed} L${L} wall ${JSON.stringify(summ.wall)} gpu ${JSON.stringify(summ.gpuSum)}`);
    }
    if (prm.stats === "1") {
      // what the rule did per frame (untimed): points moved, moved since the frame before, held, guard-held, march cap,
      // HA's flagged fibres and rounds
      const Wk = startWorker(run.deg, run.speed);
      await Wk.init();
      let next = Wk.frame();
      let prevDU = null;
      const st = [];
      for (let f = 0; f <= last; f++) {
        const fr = await next;
        if (f < last) next = Wk.frame();
        skin.upload(fr.rows, fr.lockT);
        rule.clearHaStats();
        const enc = device.createCommandEncoder();
        skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
        device.queue.submit([enc.finish()]);
        if (f < first) { if (f === first - 1) prevDU = new Float32Array((await readBuffer(skin.B.dU, N * 12)).buffer); continue; }
        const dU = new Float32Array((await readBuffer(skin.B.dU, N * 12)).buffer);
        const pf = new Uint32Array((await readBuffer(rule.F.pflag, N * 4)).buffer);
        const lam = new Float32Array((await readBuffer(rule.F.lam, N * 4)).buffer);
        const hs = new Uint32Array((await readBuffer(rule.F.hstat, 64)).buffer);
        let moved = 0, changed = 0, held = 0, guardHeld = 0, cap = 0, hit = 0, bigMove = 0, sumLen = 0, maxLen = 0;
        for (let i = 0; i < N; i++) {
          const x = dU[3 * i], y = dU[3 * i + 1], z = dU[3 * i + 2];
          if (x !== 0 || y !== 0 || z !== 0) moved++;
          if (prevDU && (x !== prevDU[3 * i] || y !== prevDU[3 * i + 1] || z !== prevDU[3 * i + 2])) changed++;
          const l = Math.hypot(x, y, z); sumLen += l; if (l > maxLen) maxLen = l; if (l > 0.05) bigMove++;
          if (lam[i] < 1) held++;
          if (pf[i] & 128) guardHeld++;
          if (pf[i] & 16) cap++;
          if (pf[i] & 1) hit++;
        }
        prevDU = dU;
        st.push({ f, moved, changedSincePrev: changed, held, ownHit: hit, guardHeld, marchCap: cap, meanMoveMm: sumLen / N * 1e3, maxMoveMm: maxLen * 1e3, over50mm: bigMove,
          haFibresFixed: hs[0], haRoundsMax: hs[1], haFallback: hs[2], haPlacesFailed: hs[3], haMultiRound: hs[4] });
      }
      Wk.terminate();
      await ctx.writeJson(`prof/stats_d${run.deg}_s${run.speed}.json`, st);
    }
  }
  }   // WA: the wcfg loop
  }   // QA: the cfg loop
}

// ---------------- HB step 2: where the rule's time goes (a diagnostic copy of the rule with counters, hb_cost/diag/rule_diag.mjs;
// untimed). Per frame: the point pass's march steps, field lookups and triangle tests per point (sum, max, the warp-of-32
// view: sum over warps of the warp's largest count against the plain sum), and per fibre HA's field lookups, triangle
// tests, place tests and place marches.
async function runDiag(ctx, { device, res, readBuffer, N, F, skin, rule, prm, off32 }) {
  const runs = (prm.runs || "0:1,300:1.5").split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const first = Number(prm.first || 30), last = Number(prm.last || 174), every = Number(prm.every || 1);
  res.diag = [];
  for (const run of runs) {
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    let next = Wk.frame();
    const rows = [];
    for (let f = 0; f <= last; f++) {
      const fr = await next;
      if (f < last) next = Wk.frame();
      skin.upload(fr.rows, fr.lockT);
      const enc = device.createCommandEncoder();
      skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
      device.queue.submit([enc.finish()]);
      if (f < first || (f - first) % every) { if (f % 30 === 0) await device.queue.onSubmittedWorkDone(); continue; }
      const dg = new Uint32Array((await readBuffer(rule.F.dg, N * 16)).buffer);
      const dh = new Uint32Array((await readBuffer(rule.F.fneed, F * 16, F * 4)).buffer);
      const row = { f };
      for (const [name, c] of [["it", 0], ["field", 1], ["tri", 2]]) {
        let sum = 0, mx = 0, nz = 0, warpSum = 0, warp64 = 0;
        const hist = new Array(16).fill(0);
        for (let w = 0; w < N; w += 32) {
          let wm = 0;
          for (let i = w; i < Math.min(N, w + 32); i++) { const v = dg[4 * i + c]; sum += v; if (v > mx) mx = v; if (v) nz++; if (v > wm) wm = v; if (c === 0) hist[Math.min(15, v ? 1 + Math.floor(Math.log2(v)) : 0)]++; }
          warpSum += wm * 32;
        }
        for (let w = 0; w < N; w += 128) { let wm = 0; for (let i = w; i < Math.min(N, w + 128); i++) wm = Math.max(wm, dg[4 * i + c]); warp64 += wm * 128; }
        row[name] = { sum, max: mx, nonzero: nz, warp32MaxSum: warpSum, wg128MaxSum: warp64 };
        if (c === 0) row.itHistLog2 = hist;
      }
      // the points with the most march steps: where they are on their fibre
      let guardTri = 0; for (let i = 0; i < N; i++) if (dg[4 * i + 3] & 128) guardTri += dg[4 * i + 2];
      row.triOfGuardHeld = guardTri;
      const fib = [];
      let fsum = [0, 0, 0, 0], nWork = 0;
      for (let f2 = 0; f2 < F; f2++) { const v = [dh[4 * f2], dh[4 * f2 + 1], dh[4 * f2 + 2], dh[4 * f2 + 3]]; if (v[2] > 0) nWork++; for (let k = 0; k < 4; k++) fsum[k] += v[k]; if (v[2] > 0) fib.push([f2, ...v]); }
      fib.sort((x, y) => (y[1] + y[2]) - (x[1] + x[2]));
      row.ha = { fibresWithPlaceTests: nWork, sumField: fsum[0], sumTri: fsum[1], sumPlacePass: fsum[2], sumPlaceFirst: fsum[3], top: fib.slice(0, 8) };
      rows.push(row);
    }
    Wk.terminate();
    await ctx.writeJson(`diag/d${run.deg}_s${run.speed}.json`, rows);
    res.diag.push({ ...run, frames: rows.length });
    ctx.log(`diag ${run.deg}:${run.speed} done`);
  }
}

const WGSL_CMP = /* wgsl */ `
@group(0) @binding(0) var<storage, read> a0: array<u32>;
@group(0) @binding(1) var<storage, read> b0: array<u32>;
@group(0) @binding(2) var<storage, read> a1: array<u32>;
@group(0) @binding(3) var<storage, read> b1: array<u32>;
@group(0) @binding(4) var<storage, read> a2: array<u32>;
@group(0) @binding(5) var<storage, read> b2: array<u32>;
@group(0) @binding(6) var<storage, read_write> cnt: array<atomic<u32>, 4>;
@compute @workgroup_size(256) fn cs_cmp(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i < arrayLength(&a0) && a0[i] != b0[i]) { atomicAdd(&cnt[0], 1u); }
  if (i < arrayLength(&a1) && a1[i] != b1[i]) { atomicAdd(&cnt[1], 1u); }
  if (i < arrayLength(&a2) && a2[i] != b2[i]) { atomicAdd(&cnt[2], 1u); }
}`;
async function runEquiv(ctx, { device, res, readBuffer, N, skin, rule, ruleRef, dispBuf, dispRef, prm }) {
  const runs = prm.runs === "sweep" ? SWEEP : (prm.runs || "0:1,300:1.5").split(",").map((s) => { const [d, v] = s.split(":").map(Number); return { deg: d, speed: v }; });
  const last = Number(prm.last || 720);
  const mod = device.createShaderModule({ code: WGSL_CMP });
  const pipe = await device.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "cs_cmp" } });   // VK: async (VK1)
  const cnt = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const bgc = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [dispBuf, dispRef, rule.F.lam, ruleRef.F.lam, rule.F.pflag, ruleRef.F.pflag, cnt].map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  res.equiv = { rule: res.versions.RULE_VERSION, last, runs: [] };
  for (const run of runs) {
    const Wk = startWorker(run.deg, run.speed);
    await Wk.init();
    let next = Wk.frame();
    const tot = [0, 0, 0];
    let framesDiffer = 0;
    const firstDiff = [];
    for (let f = 0; f <= last; f++) {
      const fr = await next;
      if (f < last) next = Wk.frame();
      skin.upload(fr.rows, fr.lockT);
      const enc = device.createCommandEncoder();
      enc.clearBuffer(cnt);
      skin.encode(enc);
      ruleRef.encodePoint(enc); ruleRef.encodeSweep(enc);
      rule.encodePoint(enc); rule.encodeSweep(enc);
      const cp = enc.beginComputePass(); cp.setPipeline(pipe); cp.setBindGroup(0, bgc); cp.dispatchWorkgroups(Math.ceil((N * 3) / 256)); cp.end();
      device.queue.submit([enc.finish()]);
      const c = new Uint32Array((await readBuffer(cnt, 16)).buffer);
      for (let k = 0; k < 3; k++) tot[k] += c[k];
      if (c[0] || c[1] || c[2]) { framesDiffer++; if (firstDiff.length < 10) firstDiff.push([f, c[0], c[1], c[2]]); }
    }
    Wk.terminate();
    const row = { ...run, frames: last + 1, dispFloatsDiffer: tot[0], lamDiffer: tot[1], flagsDiffer: tot[2], framesDiffer, firstDiff };
    res.equiv.runs.push(row);
    ctx.log(`equiv ${JSON.stringify(row)}`);
  }
}

// ---------------- HB step 4 / HB6: nothing when nothing moves. The page's clock p (60 Hz): phase A p = 1..720 the recorded
// finger (fingerBase 2 (p - 1), EB's own clock), phase B p = 721..960 the finger away, phase C p = 961..last the recorded
// finger again (fingerBase 2 (p - 961)). THE RULE (sleep.json): the page falls asleep after SLEEP_N consecutive stepped
// frames whose largest solver point move is under SLEEP_V metres, if the finger is away (no capsule, or none within
// WAKE_D of the hair) for the next frame; asleep, the Worker is not asked for a frame (the solver sleeps), nothing is
// computed, and the page presents the frame it holds (the present pass only). Each asleep frame the page asks the Worker
// (no step) how far the finger of the next frame is from the hair; within WAKE_D it wakes: the chain runs once on the rows
// it slept on (its positions are read back and compared with the last awake frame's), then the solver steps on from the
// state it slept in.
export function startWorkerHB(deg, speed) {
  const w = new Worker("/live/hb_cost/chain/sim_worker_hb.mjs", { type: "module" });
  let pending = null;
  w.onmessage = (ev) => { const p = pending; pending = null; if (ev.data.type === "error") p.rej(new Error(ev.data.error)); else p.res(ev.data); };
  w.onerror = (ev) => { if (pending) { const p = pending; pending = null; p.rej(new Error("worker error: " + ev.message)); } };
  const call = (msg) => new Promise((res, rej) => { pending = { res, rej }; w.postMessage(msg); });
  return {
    init: () => call({ cmd: "init", deg, speed }),
    frame: (fingerBase) => call({ cmd: "frame", fingerBase }),
    near: (k) => call({ cmd: "near", k }),
    xsha: () => call({ cmd: "xsha" }),
    terminate: () => w.terminate(),
  };
}
export const SLEEP = { SLEEP_V: 1e-6, SLEEP_N: 30, WAKE_D: 0.1 };
async function runSleep(ctx, { device, be, res, N, skin, rule, LM, R, ST, prm, readBuffer, dispBuf, read8, crop8, cloth, rdm, readLin }) {   // RD: cloth, rdm   // VB r2: readLin (vbcov)
  const { createGpuTimer, INSTRUMENT_VERSION } = await import("/s2/engine/fast2/pace/instrument_pace2.mjs");
  const { createPresenter } = await import("/live/gpu2/present.mjs");
  const P = await createPresenter(device, { errors: be.errors });
  VDS.canvas = P.canvas; if (VDS.ctxvd && VDS.ctxvd.onCanvas) VDS.ctxvd.onCanvas(P.canvas); await VDM("presenter made");   // VD
  if (VB_LIVE && prm.last === undefined) throw new Error("VB: mode live needs --param last");   // VB
  const last = Number(prm.last || 1100);
  const VCW = !!(VB_LIVE && prm.vcwin === "1");   // VC
  const keep = VCW ? { has: (f) => (f >= 0 && f <= 140) || (f >= 961 && f <= last) } : new Set(); if (!VCW) for (const [a, b] of [[0, 140], [961, last]]) for (let f = a; f <= b; f++) keep.add(f);   // VC: with vcwin the same frames as a test, not a Set of last - 820 numbers (a week's last would not fit in a Set)
  const pngs = new Set((prm.png || "57,700,959,989,990,995,1017").split(",").map(Number));
  const timer = createGpuTimer(be, null, { ring: 8, maxPasses: 96 });   // VW: 64 -> 96   // RB: 40 -> 64
  const sDeg = Number(prm.deg || 0), sSpeed = Number(prm.speed || 1);   // RD: HB6's schedule with a sweep flick's finger (default the recorded flick)
  if (VDS.early && (VDS.early.deg !== sDeg || VDS.early.speed !== sSpeed)) throw new Error("VD2: the early worker was started with other arguments");   // VD2
  const Wk0 = VDS.early ? VDS.early.Wk : WSET !== "fa" ? startWorkerFB(sDeg, sSpeed) : startWorkerHB(sDeg, sSpeed);   // VD2: the early worker when there is one   // FB, FC; RD: deg, speed
  VDS.wk = Wk0;   // VD   // VW: Wk0
  const Wk = VDS.tail ? VDS.tail.worker(Wk0) : Wk0;   // VW
  const ubReady = VDS.early ? await VDS.early.ready : await Wk.init();   // VD2: the early worker's own init, asked once   // UB: the reply kept (it was awaited and dropped)
  await VDM("worker init");   // VD
  const restSched = prm.sched === "rest";   // WC: --param sched=rest: the finger never comes (every frame is phase B's: fingerBase null); the hair stays at rest, the page falls asleep by its own rule
  const PBT = !!PB_TOUCH;   // PB: the person's path is the finger (the schedule's finger is the pointer: step 2 (p - 1) every frame)
  let pbAway = false;   // PB: the test switch took the pointer away
  const baseOf = (p) => (PBT ? 2 * (p - 1) : restSched ? null : p <= 720 ? 2 * (p - 1) : p <= 960 ? null : 2 * (p - 961));   // WC: restSched; PB: PBT
  const nearOf = async (p) => { if (VDS.tail && VDS.tail.going()) return 0;   /* VW: hair on its way home wakes the page */   if (PBT && pbAway) return Infinity; const b = baseOf(p); if (b === null) return Infinity; return (await Wk.near(b)).d; };   // PB: pbAway
  // PB: the STILL state's own variables (used only with touch)
  const pbStillSw = PBT && prm.stillsw !== undefined ? Number(prm.stillsw) : null;
  const pbAlways = PBT && prm.stilldraw === "always";
  const pbPosOn = PBT && prm.touchpos !== "0";
  const UBF = PBT && PB_TOUCH.frule === "l7b";   // UB: the finger's rule and the second limb (ruling 5)
  let ubClAnc = null, ubClN = 0;   // UB: the cloth's own window for the second limb (0.5 mm over 60 frames, its own anchor)
  const ubL2 = { fires: [], tests: [] };   // UB: the second limb's block tests (k >= 2) and its firings
  let still = false, pbReset = false, clAnc = null, clN = 0, stillSx = null, pbSleepBlocked = 0, pbStillFrames = 0, pbStillDraws = 0;
  const pbLast = { legTag: null, clk: null };   // what the last drawn frame drew (the leg's pose tag, the clock's hands)
  const pbPos = { frames: [], buf: [], first: -1, files: [] };
  const pbFlushPos = async () => {   // PB: the positions of the stepped frames, in chunks
    if (!pbPos.buf.length) return;
    const n = pbPos.buf.reduce((a, b) => a + b.length, 0), all = new Float32Array(n);
    let o = 0; for (const b of pbPos.buf) { all.set(b, o); o += b.length; }
    const w = await VDW(`pos/c_${fstr(pbPos.first)}.f32`, all);   // VD: VDW (the prefix)
    pbPos.files.push({ file: `pos/c_${fstr(pbPos.first)}.f32`, sha256: w.sha256, frames: pbPos.buf.length });
    pbPos.buf = []; pbPos.first = -1;
  };
  // PB: the drawing passes alone from the kept buffers (the drawn positions, the light, the still pass's transmittance and the
  // ribbons' state are what the last awake frame left): nothing of the chain, the cloth or the ribbons' weight state runs
  // PB r2: the awake path from the kept state (frameEnc without the cloth's step and the ribbons' weight step): the kept rows into
  // the skin, the rule, the light, the still pass, the drawing. Round 1's pbStillEnc drew the points, the order and the drawing alone.
  const pbStillEnc = (enc, p) => {
    skin.upload(lastRows.rows, lastRows.lockT);   // PB r2 (a queue write: ordered before this frame's submit)
    skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);   // PB r2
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
  const vuStillCheck = prm.stillcheck === "1" || !(VB_LIVE && prm.vbread === "0");
  const pbNoPng = PBT && prm.pbpng === "0";   // PB r2
  const pbOut8 = PBT && prm.pbout8 === "1";   // PB r2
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
  const STP = { pushed: null, cut: null };   // FC7
  const out8 = R.T.out8;
  // RD: the cloth beside the page; the page sleeps only when the hair and the cloth are both still
  const nS = cloth ? cloth.meta.nSoft : 0;
  const flow = Boolean(VB_LIVE && PBT && UBF && cloth && prm.level === "A" && prm.stream === "1"
    && !prm.vbcov && pbStillSw === null);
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
  if (VB_LIVE && ZCP && prm.prime === "1") {
    const then = performance.now();
    await ZCP.prime();
    stats.primeMs = performance.now() - then;
    await VDM("fabric primed");   // VD
  }
  let clAwake = false, prevSx = null, prevStepMove = 0, sleptSx = null, justWoke = false;
  const readSx = async () => new Float32Array((await readBuffer(cloth.B.sx, nS * 16)).buffer);
  const maxMv = (a, b) => { let m = 0; for (let i = 0; i < a.length; i += 4) { const dx = a[i] - b[i], dy = a[i + 1] - b[i + 1], dz = a[i + 2] - b[i + 2]; const d = dx * dx + dy * dy + dz * dz; if (d > m) m = d; } return Math.sqrt(m); };
  if (cloth) await clothFromRest(device, cloth, rdm, dispBuf);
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
    skin.encode(enc); rule.encodePoint(enc); rule.encodeSweep(enc);
    if (cloth && withCloth) clothFrame(enc, cloth, rdm, clAwake);   // RD
    if (qaLit(p)) { LM.clearCounters(enc); LM.encodeLive(enc, qaDrawn(p)); }   // QA
    if (qaStill(p)) ST.encode(enc, "now");   // QA
    if (R.rib && R.rib.encodeStep) R.rib.encodeStep(enc);   // LB
    if (qaDrawn(p)) { R.encodePoints(enc); R.encodeOrder(enc); R.encodeDraw(enc, { order: "gpu", useBundles: moving, history: !!res.history && withCloth }); }   // QA
  };
  // VB: MODE LIVE (header). vbTag: the leg's pose drawn (the feed's row in live, the leg's own frame otherwise)
  const vbTag = (lf) => (VB_LIVE ? VB_LIVE.legTag : LEG.tagAt(lf));
  let vbTick = null, vbFinish = null;
  if (VB_LIVE) {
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
    window.vbLive = { ...(VDS.tail ? { hairAt: (x, y) => VDS.tail.over(x, y) } : {}), event: (e) => {   // VW: hairAt
      const r = L.feed.event(e); if (L.wakeFn) L.wakeFn(); return r; }, get frames() { return L.nLines + L.lines.length; }, get idleWaits() { return L.idleWaits; },
      // APP (2026-12-19, ADR 0090 question 39): what a press at this frame pixel would take NOW, by the feed's own pick over the props, the grips and
      // the leg of the moment ("props" | "stocking" | "hair"; "hair" is the pick's last case, wherever the pointer is). It takes nothing and sends nothing.
      hover: (x, y) => pickThing(x, y, { prop: SCM && SCM.hover ? SCM.hover(x, y) : null, grips: ZCP ? ZCP.grips : null, fabricAwake: ZCP ? !!ZCP.fabricAwake : false, legStill: L.legRow === null }).thing };   // events=dom: the window's shell   // app step 7: an event ends the idle wait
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
      return { p, ms: L.lastMs, page: { rows: rows.length, feedLines: L.lines.length, feedLinesOut: L.nLines, decideMs: L.decideMs.length, events: events.length, l2Tests: ubL2.tests.length, l2Fires: ubL2.fires.length,
        posFrames: pbPos.frames.length, qbWanted: qbWanted.size, qbRing: qbRing.length, qbPending: qbPending.length, legFrees: L.legFrees.length,
        propsStepMs: st ? st.stepMs.length : null, propsPickMs: st ? st.pickMs.length : null, propsClicks: st ? st.clicks.length : null, propsCatchUps: st ? st.catchUps.length : null, propsRows: st ? st.rows : null, propsSteps: st ? st.steps : null, propsOwed: st ? st.owed : null,
        pulls: res.zc && res.zc.pulls ? res.zc.pulls.length : null, pullErrors: res.zc && res.zc.errors ? res.zc.errors.length : null, feed: L.feed.stats, jsHeap: hp },
        worker: { capLogSteps: cl.n, capLogBytes: cl.log.byteLength, pointerMs: cl.ms.length, usedSteps: cl.used.length, hairSamples: sm.n }, askMs: performance.now() - a };
    };
    const vwCalm = () => { const home = !VDS.tail || VDS.tail.home(); return home && L.legRow === null; };   // VW: asked of a scene that is let go: is the hair home (it is sent there) and the leg at rest?
    vbTick = async (p) => {
      if (L.vc && L.vc.want) { L.vc.want = false; L.vc.counts = await vcCounts(p); }   // VC: between two frames
      if (VDS.ctxvd && VDS.ctxvd.stop && VDS.ctxvd.stop(vwCalm)) { VDS.stopAt = p; return null; }   // VD   // VW: vwCalm
      if (L.idleMs > 0 && L.rowInfo && (L.rowInfo.pageAsleep || (L.rowInfo.vwLies && still))) {   // app step 7: the idle wait   // VW: hair lying over something: nothing moves either (without the wait the same picture was shown 250 times a second until the hair went home)
        await new Promise((ok) => { let done = false; const fin = () => { if (done) return; done = true; clearTimeout(h); if (L.wakeFn === fin) L.wakeFn = null; ok(); }; const h = setTimeout(fin, L.idleMs); L.wakeFn = fin; });
        L.idleWaits++;
        if (VDS.ctxvd && VDS.ctxvd.stop && VDS.ctxvd.stop(vwCalm)) { VDS.stopAt = p; return null; }
      }
      if (prm.vjlogcap) { const c = Number(prm.vjlogcap); for (const a of [L.decideMs, events, L.legFrees, ubL2.tests, ubL2.fires, pbPos.frames]) if (Array.isArray(a) && a.length > 2 * c) a.splice(0, a.length - c); }   // VJ (VJ-EDIT-3): decision 10: the room under test=0: the per-frame lists cut back to vjlogcap
      let ms;
      if (L.ticks) { if (p >= L.ticks.length) return null; ms = L.ticks[p]; }
      else { if (p === 0) { L.tClock0 = performance.now(); L.wall0 = Date.now(); } ms = performance.now() - L.tClock0; if (prm.vbendms && ms > Number(prm.vbendms)) return null; }   // VB7: vbendms ends a clock run
      if (!(ms > L.lastMs)) throw new Error(`VB: tick ${p} at ${ms} ms is not after ${L.lastMs}`);
      L.lastMs = ms;
      const t0 = performance.now();
      const world = { propsPick: SCM ? (x, y) => SCM.pick(x, y) : null, grips: ZCP ? ZCP.grips : null, fabricAwake: ZCP ? ZCP.fabricAwake : false, propsClicks: L.clicksNext };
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
        const r = await Wk.l2({ wakeD: SLEEP.WAKE_D, away: pbAway });
        q.fr.l2 = r.l2;
        const fr = q.fr, row = q.row;
        if (fr.l2) { row.l2c = fr.l2.c; row.l2near = Number.isFinite(fr.l2.nearNextM) ? fr.l2.nearNextM * 1e3 : null; row.l2ms = fr.l2.ms; if (fr.l2.k !== undefined) { row.l2k = fr.l2.k; row.l2drift = fr.l2.drift; if (fr.l2.k >= 2) ubL2.tests.push({ p: q.p, c: fr.l2.c, k: fr.l2.k, driftMm: fr.l2.drift, fire: fr.l2.fire }); } }   // UB's line, one frame later
        if (q.finish) {
          // The prior motion rules out entering sleep on this tick. A second-limb
          // decision is the remaining possible barrier. It must observe the old
          // worker state, so never advance speculatively on that branch.
          if (!q.fr.l2?.fire) {
            L.lead = { p, frame: Wk.frameX(baseOf(p), { wantPos: pbPosOn, stillReset: pbReset }) };
            L.lead.frame.catch(() => {}); // rethrown at the matching consume
            stats.advanced++;
          }
          if (overlap && !q.fr.l2?.fire && !(L.chunk && rows.length >= L.chunk)) {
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
      L.rowInfo = { ms, tickMs: performance.now() - t0, propsSteps, propsDeferred, propsCaughtUp, pageAsleep: vbAsleep, ...(VDS.tail ? { vwLies: still && vwQuiet } : {}), hairSamples: o.hair.s.length, fabricMsgs: o.fabric.length, propsOps: o.props.ops.length, propsRest: SCM ? SCM.allRest : true, fabricAwake: ZCP ? ZCP.fabricAwake : false, leg: o.leg, sec: o.day.sec, lam: o.day.lam,   // VB r2: propsDeferred .. propsOps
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
      if (VB_LIVE && (late || flight)) await beforeSample();
      const a1TickStart = performance.now();
      let scD = null; if (VB_LIVE) {
        const t = await vbTick(p);
        if (p === 0) await VDM("frame 0 tick");   // VD
        if (heldDone) { await heldDone; heldDone = null; }
        if (!t) break;
        scD = t.scD;
      }   // VB: the feed's orders first   // SC: the props' module frame (sc_step.mjs): what moved, the switch's clicks (into the lamp switch at once)
      if (SCM && SCM.stepping) { scD = await SCM.frame(p); if (scD && scD.clicks.length) scLampClick(p, scD.clicks.length); }
      if (res.history && scD?.dirty.size) {
        for (const name of scD.dirty) R.invalidateHistory(SCP.rectOf(name));
      }
      if (ZCP && !VB_LIVE) await ZCP.step(p, (lf) => LEG.tagAt(lf));   /* VB: live: in vbTick */   // ZC: the pull's frame (the worker's state; a down made here)
      const legF = ZCP ? ZCP.legF(p) : p;   // ZC: the leg's own frame (it holds its pose while the fabric is held)
      const legLd = LEG ? (VB_LIVE ? VB_LIVE.legLd : await LEG.load(legF)) : null;   /* VB: live: loaded in vbTick */   // XC: the pose of this frame (read before the frame's timing); ZC: legF (was p)
      const t0 = performance.now();
      const row = { p, a1TickStart, a1RenderStart: t0 };
      if (VB_LIVE) row.vb = VB_LIVE.rowInfo;   // VB
      if (ZCP) row.legF = legF;   // ZC
      if (scD) row.sc = { moved: [...scD.dirty], ms: scD.ms, clicks: scD.clicks.length };   // SC
      if (LEG) { row.legTag = legLd.tag; row.legMs = legLd.ms; }   // XC
      if (asleep) {
        const d = await nearOf(p);
        row.nearMm = d * 1e3;
        if (d < SLEEP.WAKE_D) {
          // wake: the chain once on the rows it slept on; positions against the last awake frame's
          asleep = false;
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
          skin.upload(lastRows.rows, lastRows.lockT);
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
      if (VB_LIVE && row.vb.pageAsleep && !asleep) row.vb.pageAsleep = false;   // VB r2: the hair woke this frame
      if (PBT && still) {   // PB: STILL: the pointer asked every frame; within WAKE_D the solver goes on from the kept state
        const d = await nearOf(p);
        row.nearMm = d * 1e3;
        if (d < SLEEP.WAKE_D) { still = false; pbReset = true; stillRun = 0; events.push({ p, event: "wake from still", nearMm: d * 1e3 }); ctx.log(`wake from still at ${p}`); }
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
      } else if (PBT && still) {   // PB: a STILL frame (header)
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
        const lead = VB_LIVE?.lead;
        if (lead && lead.p !== p) throw Error("Stale A1 worker frame");
        if (lead) VB_LIVE.lead = null;
        const fr = lead ? await lead.frame : PBT ? await Wk.frameX(p === 0 ? undefined : baseOf(p), UBF && !VB_LIVE ? { wantPos: pbPosOn, stillReset: pbReset, ub2: { wakeD: SLEEP.WAKE_D, away: pbAway } } : { wantPos: pbPosOn, stillReset: pbReset }) : p === 0 ? await Wk.frame() : await Wk.frame(baseOf(p));   // PB: frameX with touch; UB: ub2 with frule   // VB: UB's line, carried by hand (SD's context differs); not in mode live (the second limb is fed one message later)
        if (p === 0) await VDM("frame 0 worker frame");   // VD
        if (PBT) { pbReset = false; row.stillN = fr.stillN; row.stillDmm = fr.stillDmm; if (fr.pos) { if (pbPos.first < 0) pbPos.first = p; pbPos.buf.push(fr.pos); pbPos.frames.push(p); } }   // PB (flushed at the frame's end, outside its wall time)
        if (UBF && fr.l2) { row.l2c = fr.l2.c; row.l2near = Number.isFinite(fr.l2.nearNextM) ? fr.l2.nearNextM * 1e3 : null; row.l2ms = fr.l2.ms; if (fr.l2.k !== undefined) { row.l2k = fr.l2.k; row.l2drift = fr.l2.drift; if (fr.l2.k >= 2) ubL2.tests.push({ p, c: fr.l2.c, k: fr.l2.k, driftMm: fr.l2.drift, fire: fr.l2.fire }); } }   // UB
        lastRows = fr;
        if (fr.tail) row.tail = fr.tail;   // VW
        if (VB_LIVE) row.xsha = fr.xsha;   // VB: the solver state's sha256 (VB2 against va_run.mjs's rows.json)
        if (!qaTouched && fr.maxMove > 0) { qaTouched = true; res.qaFirstMove = p; }   // QA-R
        if (!qbMoved && fr.maxMove > 0) { qbMoved = true; qbWant(p, QB_N + 4); events.push({ p, event: "hair moves (first since start or sleep)" }); }   // QB: pngs at every level
        if (fr.touchPushed !== undefined) { STP.pushed = fr.touchPushed; STP.cut = fr.touchCut; }   // FC7
        if (cloth && !clAwake && fr.maxMove > 0) { clAwake = true; cloth.set({ awake: 1 }); events.push({ p, event: "cloth wakes (the hair first moved)" }); }   // RD
        const wCh = p > 0 && waApply(p);   // WA
        if (wCh) row.wChanged = true;
        await timer.beginFrame(rows.length);
        if (ZCP) ZCP.draw();   // ZC
        if(p===0 && VB_LIVE && DISP?.aMode && prm.holdstart!=="0" && fr.xsha && fr.maxMove===0)
          anchor=fr.xsha;
        if(wCh || scD?.dirty.size || clAwake || fr.xsha!==anchor || fr.maxMove!==0 || qaTouched)
          anchor=null;
        const reuse=!!anchor && p>0;
        if(reuse){row.atAnchor=true;stats.anchorTicks++;}
        else skin.upload(fr.rows, fr.lockT);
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
            clothStill = !clAwake || st0 < SLEEP.SLEEP_V;
            row._sx = sx;
          }
          stillRun = p > 0 && fr.maxMove < SLEEP.SLEEP_V && clothStill ? stillRun + 1 : 0;   // RD: && clothStill
          if (PBT && cloth) {   // PB: the cloth's STILL window: its soft nodes (sx, room metres) against the window's first frame
            if (!clAnc || fr.stillN === 0) { clAnc = row._sx.slice(); clN = 0; }
            else { const dm = maxMv(row._sx, clAnc) * 1e3; row.clothStillDmm = dm; if (dm > 0.5) { clAnc = row._sx.slice(); clN = 0; } else clN++; }
            row.clothStillN = clN;
            if (UBF) { if (!ubClAnc) { ubClAnc = row._sx.slice(); ubClN = 0; } else { const dm2 = maxMv(row._sx, ubClAnc) * 1e3; if (dm2 > 0.5) { ubClAnc = row._sx.slice(); ubClN = 0; } else ubClN++; } row.ubClothN = ubClN; }   // UB: the cloth's own window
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
          const pbRest = PBT && dn >= SLEEP.WAKE_D ? (await Wk.atrest()).differ : 0;   // PB: ASLEEP only at the rest's bits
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
            if (PBT && posVsRest !== 0) throw new Error(`PB: asleep at ${p + 1} with the solver at the rest's bits but ${posVsRest} drawn position bytes off frame 0's`);   // PB
            let sxVsRest = null; if (cloth && sx0) { sxVsRest = 0; for (let i = 0; i < sx0.length; i++) if (!Object.is(sx0[i], sxv[i])) sxVsRest++; }   /* VB: sxv */
            const sxMaxMm = cloth && sx0 ? maxMv(sxv, sx0) * 1e3 : null;   /* VB: sxv */   // QB REPAIR: how far the slept cloth's nodes are from frame 0's (largest, mm)
            events.push({ p: p + 1, event: "asleep from", nearMmNext: dn * 1e3, lastAwakeFrame: p, solverXsha256: sleptXsha, posBytesDifferFromFrame0: posVsRest, clothSxFloatsDifferFromFrame0: sxVsRest, clothSxMaxFromFrame0Mm: sxMaxMm });
            qbMoved = false; qbWant(p, QB_N + 4);   // QB
            ctx.log(`asleep from ${p + 1}`);
          }
        }
        if (PBT && !pbSlept) {   // PB: STILL (header): the window held 60 frames, the cloth's too, the pointer away, not at the rest's bits
          let enter = false, why = null;
          if (pbStillSw !== null && p === pbStillSw) { enter = true; why = "test switch (stillsw)"; pbAway = true; }
          else if (fr.stillN >= 59 && (!cloth || clN >= 59)) {
            const dn = await nearOf(p + 1);
            if (dn >= SLEEP.WAKE_D) { const ar = (await Wk.atrest()).differ; if (ar > 0) { enter = true; why = "window"; row.stillNotAtRest = ar; } }
          }
          if (!enter && UBF && fr.l2 && fr.l2.fire) {   // UB: the second limb (ruling 5), tested after the first
            const clOk = !cloth || ubClN >= 59;
            const f = { p, c: fr.l2.c, k: fr.l2.k, driftMm: fr.l2.drift, clothOk: clOk, nearMm: null, notAtRest: null, entered: false };
            if (clOk) {
              const dn = await nearOf(p + 1); f.nearMm = Number.isFinite(dn) ? dn * 1e3 : null;
              if (dn >= SLEEP.WAKE_D) { const ar = (await Wk.atrest()).differ; f.notAtRest = ar; if (ar > 0) { enter = true; why = "second limb"; row.stillNotAtRest = ar; f.entered = true; } }
            }
            ubL2.fires.push(f);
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
        if (VB_LIVE) VB_LIVE.pending = { run: vbDecide, p, fr, row, sxv: row._sx, finish }; else await vbDecide(p, fr, row, row._sx);   // VB
        pbLast.legTag = LEG ? vbTag(legF) : null; pbLast.clk = CLK ? CLK.at(p) : null;   // PB: what this awake frame drew
      }
      // the picture: every frame's 8-bit image hashed; the crop kept for the frame-to-frame measure where needed
      if (VBCOV) row.vbcov = await VBCOV(p);   // VB r2: the hair's coverage at the rectangles (after the frame's timing)
      if (VB_LIVE && prm.vbread === "0") {   // VB: no picture read back (the clock runs): the frame's row and the leg's free only
        if (VB_LIVE.freeLeg && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); VB_LIVE.freeLeg = false; VB_LIVE.legFrees.push(p); }
        if (!VB_LIVE.pending?.finish) delete row._sx; row.w = waRow(); rows.push(row); if (PBT && pbPos.buf.length >= 60) await pbFlushPos(); continue;
      }
      const img = await read8(curTex);   // QB: the frame shown
      if (cloth && p === 0 && row._sx) sx0 = row._sx;   // QB
      row.imgSha256 = await ctx.sha256(img);
      if (SCP && prm.scdiag === "1") await SCP.diagImage(p, img, { zc: LEG ? ZC_BOX : null, clk: CLK ? CLK.crop : null });   // SC REPAIR: SC4 diagnosis only (--param scdiag=1)
      if (LEG) row.outBSha256 = await ctx.sha256(zeroCrop(img, LEG.B, W));   // XC: the frame outside B
      if (LEG && CLK) row.outBCSha256 = await ctx.sha256(zeroCrop(zeroCrop(img, LEG.B, W), CLK.crop, W));   // XD: outside B and the clock's crop
      if (LEG) row.outDSha256 = await ctx.sha256(zeroCrop(img, ZC_BOX, W));   // ZC: the frame with the stocking's box zeroed
      if (LEG && LCROP && LCROP.has(p)) row.legcrop = (await VDW(`legcrop/f_${fstr(p)}.png`, await pngBox(img, LEG.B))).sha256;   // XC   // VD: VDW (the prefix)
      if (VB_LIVE && VB_LIVE.freeLeg && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); VB_LIVE.freeLeg = false; VB_LIVE.legFrees.push(p); }   // VB: the feed's swing over
      if (LEG && LEG.swingEnd !== null && legF >= LEG.swingEnd && LEG.allocated) { await device.queue.onSubmittedWorkDone(); LEG.free(); res.legFreedAt = p; }   // XC: the swing over; ZC: legF (was p)
      if (ZCP) await ZCP.after(row, img);   // ZC
      if (prm.clock !== undefined || CLK) row.outSha256 = await ctx.sha256(zeroCrop(img, CLK ? CLK.crop : WB_CROP, W));   // WB: the frame outside the clock's crop; WC: also when the day's clock runs
      if (SC_BOXES) { let z = img; for (const b of SC_BOXES) z = zeroCrop(z, b, W); if (CLK) z = zeroCrop(z, CLK.crop, W); if (LEG) z = zeroCrop(z, ZC_BOX, W); row.outBoxSha256 = await ctx.sha256(z); }   // SC (SC2): the frame with SA's boxes, the clock's crop and the stocking's box zeroed
      if (pbOut8) { const o8 = curTex === out8 ? img : await read8(out8); row.out8OutCSha256 = await ctx.sha256(zeroCrop(zeroCrop(o8, CLK ? CLK.crop : WB_CROP, W), ZC_BOX, W)); }   // PB r2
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
      if (PBT && pbPos.buf.length >= 60) await pbFlushPos();   // PB
      if (p % 120 === 0) ctx.log(`sleep run p ${p} asleep ${asleep}`);
    }
    if (flight) { await flight; flight = null; }
    if (heldDone) await heldDone;
    if (VB_LIVE?.pending?.finish) {
      await VB_LIVE.pending.finish;
      delete VB_LIVE.pending.row._sx;
    }
    if (restBitsSha) await restBitsSha;
    if (VB_LIVE?.lead) throw Error("Unconsumed A1 worker frame");
    await timer.flush();
  } finally { timer.restore(); if (saved) { saved.anchor.destroy(); saved.counter.destroy(); } for (const packed of slots) if (packed) packed.destroy(); }
  if (PBT) {   // PB: the positions' last chunk, the worker's capsule log, the pointer's time a step
    await pbFlushPos();
    const cl = await Wk.caplog();
    const wc = await VDW("caps.f64", new Uint8Array(cl.log.buffer));   // VD: VDW (the prefix)
    const ms = Array.from(cl.ms).sort((a, b) => a - b);
    await ctx.writeJson("capsteps.json", { k0: cl.k0, steps: cl.n, used: Array.from(cl.used), pointerMs: { n: ms.length, median: ms.length ? ms[Math.floor(ms.length / 2)] : null, max: ms.length ? ms[ms.length - 1] : null } });
    await ctx.writeJson("pos/frames.json", { frames: pbPos.frames, files: pbPos.files, layout: "PA's pos.f32: solver points j < count, strand g then point j, xyz float32 (solver.x's own bits), one block a stepped frame in the order of frames" });
    res.pb = { touch: PB_TOUCH, capsSha256: wc.sha256, capSteps: cl.n, stillFrames: pbStillFrames, stillDraws: pbStillDraws, sleepBlockedNotAtRest: pbSleepBlocked, stillsw: pbStillSw, stilldraw: prm.stilldraw || null, pointerAway: pbAway, posFrames: pbPos.frames.length };
    if (UBF) res.ub = { frule: "l7b", l2: ubL2, readyTouch: ubReady.touch };   // UB
  }
  Wk.terminate();
  if (ZCP) await ZCP.finish();   // ZC
  rows.forEach((row, i) => {
    const r = timer.take(i);
    if (!r || r.error) { row.gpuMissing = true; return; }
    let tot = 0; for (let k = 0; k < r.labels.length; k++) tot += (r.d[2 * k + 1] - r.d[2 * k]) / 1e6;
    row.gpu = tot; row.passes = r.labels.length;
    if (prm.gpuby === "1") { row.gpuBy = {}; for (let k = 0; k < r.labels.length; k++) { const l = String(r.labels[k]); row.gpuBy[l] = (row.gpuBy[l] || 0) + (r.d[2 * k + 1] - r.d[2 * k]) / 1e6; } }   // WB: per pass label (diagnostic, --param gpuby=1)
  });
  if (VB_LIVE) await vbFinish();   // VB
  await ctx.writeJson("sleep_rows.json", rows);
  if (SCM) {   // SC: the module's rows (SC3), the pointer a frame (the clips), the drawing's numbers
    if (SCM.stepping) { const w = await VDW("sc/rows.jsonl", new TextEncoder().encode(SCM.rowsText())); await ctx.writeJson("sc/ptr.json", SCM.ptrRows()); res.sc.rowsSha256 = w.sha256; }   // VD: VDW (the prefix)
    if (SCM.st.mathlog) await ctx.writeJson("sc/mathlog.json", SCM.st.mathlog);   // SC3 diagnosis (--param scmathlog)
    const ms = SCM.st.stepMs.slice().sort((a, b) => a - b);
    res.sc.motion = { rows: SCM.st.rows, clicks: SCM.st.clicks, stepMsMedian: ms.length ? ms[Math.floor(ms.length / 2)] : null, stepMsMax: ms.length ? ms[ms.length - 1] : null };
    await SCP.readVotes();   // SC REPAIR (SC4): the majority's counter
    res.sc.drawing = { ...SCP.st, boxes: undefined, materials: undefined };
  }
  res.sleep = { waRemakes: DISP ? DISP.remakes : 0, SLEEP, INSTRUMENT_VERSION, last, events, frames: rows.length, workerTouchPushed: STP.pushed, workerTouchCut: STP.cut, deg: sDeg, speed: sSpeed };   // FC7; RD: deg, speed
  if (cloth) {   // RD
    const asl = rows.filter((r) => r.asleep);
    res.sleep.cloth = { asleepFrames: asl.length, everyAsleepFrameHoldsTheCloth: asl.every((r) => r.sxUnchanged === true), clothMaxNodeMoveMm: Math.max(0, ...rows.map((r) => r.clothNodeMaxMoveMm || 0)),
      wakes: events.filter((e) => e.event === "wake").map((e) => ({ p: e.p, firstAwakeSoftMoveMm: e.firstAwakeSoftMoveMm, lastStepBeforeSleepMm: e.lastStepBeforeSleepMm, bound: e.bound, noJump: e.noJump })) };
  }
}
