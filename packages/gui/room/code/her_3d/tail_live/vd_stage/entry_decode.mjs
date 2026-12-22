// Installed only into the experimental live code root. All data enters via a
// dedicated port of the same verifying VT process after live-form approval.
import {makeReader} from "/live/vi_reader/reader.mjs";
import {makeLean} from "/live/vf_pack/vf_lean.mjs";
import {prepareBricks} from "/live/vd_stage/field_codec.mjs";
import {parseNpy} from "/s2/engine/gpu/lib/npy.mjs";
import {RECIPES as leg} from "/live/vf_pack/lean/leg/recipes.mjs";
import {RECIPES as hair} from "/live/vf_pack/lean/hairmo/recipes.mjs";
import {RECIPES as lists} from "/live/vf_pack/lean/lists/recipes.mjs";
import {RECIPES as field} from "/live/vf_pack/lean/field/recipes.mjs";

const live="her_3d/tail_live/", TPREP=live+"tb_tie/prep", EBP=live+"eb_motion/prep/";
const enabled=["db_tail/prep/rest_pos.npy","eb_motion/prep/blist_idx.u32","eb_motion/prep/blist_off.u32","eb_motion/prep/blist_tris.f32","eb_motion/prep/field_coarse.u16","eb_motion/prep/field_core.u8","eb_motion/prep/field_table.i32","eb_motion/prep/guard_pt.f32","eb_motion/prep/skin_fib_i32.bin","eb_motion/prep/skin_pt_fib.bin","eb_motion/prep/skin_pt_rest.bin","eb_motion/prep/skin_pt_tau.bin","fb_hold/set/arc_mm.npy","ha_mid/prep/guard_pl.f32","tb_tie/prep/tfield.u16","tb_tie/prep/tlev.f32","tb_tie/prep/tq_idx.u32","tb_tie/prep/tq_off.u32"];
const recipes=Object.fromEntries(enabled.map(k=>{
  const path=live+k, r=leg[path]??hair[path]??lists[path]??field[path];
  if(!r)throw Error("Unknown entry recipe "+path);
  return [path,r];
}));
const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
  v=>v.toString(16).padStart(2,"0")).join("");
function exactView(u,T){
  return new T((u.byteOffset===0 && u.buffer.byteLength===u.byteLength ? u : u.slice()).buffer);
}
const view=(p)=>({shape:p.shape,data:p.data});
function send(name,value){
  const transfers=new Set();
  function collect(o) {
    if(!o||typeof o!=="object")return;
    if(ArrayBuffer.isView(o))transfers.add(o.buffer);
    else if(o instanceof ArrayBuffer)transfers.add(o);
    else if(!Array.isArray(o))for(const v of Object.values(o))collect(v);
  }
  collect(value);
  postMessage({name,value},[...transfers]);
}

// The original checked loadTData and loadSkinPrep functions are included by
// the build, changing only the source of input bytes. Arithmetic is shared.
let files;
const readBytes=async p=>files.read(p);
const readJson=async p=>JSON.parse(new TextDecoder().decode(await readBytes(p)));
const copyAs=exactView;
async function loadTData(ctx,loadedArc) {
  const rd = async (n) => readBytes(`${TPREP}/${n}`);
  const meta = JSON.parse(new TextDecoder().decode(await rd("tdata.json")));
  const f16 = new Uint8Array((await rd("tfield.u16")).slice().buffer);
  const qoff = new Uint32Array((await rd("tq_off.u32")).slice().buffer);
  const qidx = new Uint32Array((await rd("tq_idx.u32")).slice().buffer);
  const tri = new Float32Array((await rd("ttri.f32")).slice().buffer);
  const lev = new Float32Array((await rd("tlev.f32")).slice().buffer);
  const NN = meta.n[0] * meta.n[1] * meta.n[2];
  if (f16.byteLength !== NN * 2) throw new Error("TA: field size");
  const m = Math.fround(meta.m);
  let notM = 0; for (let i = 0; i < lev.length; i++) if (lev[i] !== m) notM++;
  // TB: a level under m is allowed only where FC's hold keeps both ends of the segment at rest (arc <= 160 mm); lev is per point x 5
  //     (point, segment b -> b+1, its three places), so entry i belongs to point b = floor(i / 5) and the segment b -> b + 1
  const arc = loadedArc;
  let notMHeld = 0, notMFree = 0; for (let i = 0; i < lev.length; i++) if (lev[i] !== m) { const b = Math.floor(i / 5), a1 = (i % 5 === 0) ? arc[b] : Math.max(arc[b], arc[b + 1]); if (a1 <= 160) notMHeld++; else notMFree++; }
  if (notMFree) throw new Error(`TB: ${notMFree} levels against T under m lie beyond the hold (the rule is built for one level there)`);
  const fw = Math.ceil(NN / 2);
  const oOff = fw, oIdx = oOff + qoff.length, oTri = oIdx + qidx.length;
  const tdat = new Uint32Array(oTri + tri.length);
  new Uint8Array(tdat.buffer, 0, f16.byteLength).set(f16);
  tdat.set(qoff, oOff); tdat.set(qidx, oIdx); tdat.set(new Uint32Array(tri.buffer), oTri);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i++) { const d = i % 3; if (tri[i] < lo[d]) lo[d] = tri[i]; if (tri[i] > hi[d]) hi[d] = tri[i]; }
  const tlo = lo.map((v) => Math.fround(v - 1e-6)), thi = hi.map((v) => Math.fround(v + 1e-6));
  const out = { meta, tdat, oOff, oIdx, oTri, tlo, thi, m, nT: tri.length / 9, levelsUnderMHeld: notMHeld, levelsUnderMFree: notMFree, levelsUnderM: notM };   // TB
  out.sha256 = { tdat: await ctx.sha256(tdat), meta: meta.sha256 };
  return out;
}
async function loadSkinPrep(ctx) {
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

async function groom(){
  const off=live+"db_tail/prep/fibre_off.npy";
  const [arcRaw,restRaw,offRaw]=await Promise.all([
    readBytes(live+"fb_hold/set/arc_mm.npy"),readBytes(live+"db_tail/prep/rest_pos.npy"),readBytes(off)
  ]);
  const arc=view(parseNpy(arcRaw)),rest=view(parseNpy(restRaw)),fibreOff=parseNpy(offRaw).data;
  if(fibreOff.at(-1)!==rest.shape[0]||arc.data.length!==rest.shape[0])throw Error("Groom shape");
  const restLen=new Float32Array(rest.shape[0]),rd=rest.data;
  for(let f=0;f<fibreOff.length-1;f++){
    const a=fibreOff[f],b=fibreOff[f+1];
    if(a<0||b<=a||b-a>65)throw Error("Groom offset");
    for(let i=a;i<b-1;i++)
      restLen[i]=Math.hypot(rd[3*i+3]-rd[3*i],rd[3*i+4]-rd[3*i+1],rd[3*i+5]-rd[3*i+2]);
  }
  const retained=arc.data.slice();
  const [restHash,arcHash]=await Promise.all([sha256(rest.data),sha256(arc.data)]);
  send("geometry",{rest,arc,fibreOff,restLen,restHash,arcHash});
  files.drop();
  send("bricks",await prepareBricks(live.slice(0,-1),readBytes));
  send("tie",await loadTData({sha256},retained));
}

async function skinData(){
  const prep=await loadSkinPrep({inputs:Object.fromEntries(["pt_tau","pt_rest","pt_fib","fib_i32","fib_f32"]
    .map(key=>["skin_"+key,EBP+"skin_"+key+".bin"]))});
  send("skin",prep);
  const guard=exactView(await readBytes(live+"ha_mid/prep/guard_pl.f32"),Float32Array);
  send("guard",{guard,hash:await sha256(guard)});
}

async function collision(){
  await skinData();
  files.drop();
  const bytes=async (name,T)=>exactView(await readBytes(EBP+name),T);
  const [meta,header]=await Promise.all([readJson(EBP+"field.json"),readJson(EBP+"blists.json")]);
  const table=await bytes("field_table.i32",Int32Array);
  const core=await bytes("field_core.u8",Uint8Array);
  const coarse=await bytes("field_coarse.u16",Uint16Array);
  const off=await bytes("blist_off.u32",Uint32Array);
  const idx=await bytes("blist_idx.u32",Uint32Array);
  const guard=await bytes("guard_pt.f32",Float32Array);
  const tris=await bytes("blist_tris.f32",Float32Array);
  send("collision",{meta,table,core,coarse,blist:{meta:header,off,idx,tris,guard}});
}

self.onmessage=async ({data:{group,port,proof}})=>{
  const start=performance.now();
  try{
    const reader=makeReader(port,"entry_"+group);
    const built=[];
    files=makeLean(recipes,p=>reader.read(p),{
      ...(proof?{sha256}:{}),
      note:e=>{if(e.ev==="built")built.push([e.path,e.bytes,Math.round(e.ms)]);}
    });
    if(group==="groom")await groom();
    else if(group==="collision")await collision();
    else throw Error("Unexpected entry group");
    files.drop();
    self.postMessage({done:true,stats:{built,proof,ms:performance.now()-start}});
  }catch(e){self.postMessage({error:String(e.stack||e)});}
  finally{port.close();self.close();}
};
