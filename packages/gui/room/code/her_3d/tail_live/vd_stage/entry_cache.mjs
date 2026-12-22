// Stage verified CPU input during the real screen transition. Only the room
// controller can request the live iframe. No device or input is created here.
export function entryCache(){
  const key = p=>String(p).replaceAll("\\","/").toLowerCase();
  let cache=null;
  function discard() {
    if(cache) {
      clearTimeout(cache.timer);
      cache.map.clear();
      cache=null;
    }
  }
  function begin(cfg,runner) {
    if (cfg.params.stage!=="rest" || cfg.params.platecache==="0" || !runner.form || cache) return;
    const root=cfg.roots.live+"/";
    const state={map:new Map(),bytes:0,hits:0,error:null,started:performance.now(),timer:null};
    cache=state;
    state.timer=setTimeout(()=>{ if(cache===state)discard(); },16000);
    state.done=(async()=>{
      // form() shares the worker's manifest check with the later live request.
      const checked=await runner.form("live");
      if(!checked.ok || cache!==state)return;
      state.verified=performance.now();
      const input=cfg.inputs;
      const groups=[
        [input.rest_pos,root+"fb_hold/set/arc_mm.npy"],
        [input.skin_pt_tau, input.skin_pt_rest, input.skin_pt_fib],
        [root+"ha_mid/prep/guard_pl.f32"],
        [root+"tb_tie/prep/tfield.u16",root+"tb_tie/prep/tq_idx.u32"],
      ];
      for(const files of groups){
        if(cache!==state || state.consuming)return;
        await Promise.all(files.map(p=>{
          const job=runner.read(p).then(a=>{state.bytes+=a.byteLength; return a;});
          state.map.set(key(p),job);
          return job;
        }));
      }
    })().catch(e=>{
      // An actual build still verifies its form and uses the ordinary reader.
      state.error=String(e.message||e);
      state.map.clear();
    }).finally(()=>{state.end=performance.now();});
  }
  function take(p){
    const c=cache;
    if(!c)return null;
    c.consuming=true;
    const k=key(p), job=c.map.get(k);
    if(!job)return null;
    c.map.delete(k);
    c.hits++;
    return job;
  }
  function stats(){
    if(!cache)return null;
    const {started,verified,end,bytes,hits,error}=cache;
    return {started,verified,end,bytes,hits,error};
  }
  return {begin,take,stats,discard};
}
