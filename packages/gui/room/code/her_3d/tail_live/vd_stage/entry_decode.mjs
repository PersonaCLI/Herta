// The hair's points and the still shapes' field, rebuilt from their stored parts in two workers beside the page's own set-up (openStreams in
// vd_hair.mjs). All data enters via a dedicated port of the same verifying VT process after live-form approval.
//   groom      geometry {rest, arc, fibreOff, pfib, restHash}: the drawn hairs' points at rest, the length along each hair (mm), where each hair
//              begins and which hair a point is of; then bricks: the field's grid, packed for the graphics card (field_codec.mjs)
//   collision  prest: the points in the tail's own frame; then collision {meta, table, core, coarse}: the rest of the field
import {makeReader} from "/live/vi_reader/reader.mjs";
import {makeLean} from "/live/vf_pack/vf_lean.mjs";
import {prepareBricks} from "/live/vd_stage/field_codec.mjs";
import {parseNpy} from "/s2/engine/gpu/lib/npy.mjs";
import {RECIPES as leg} from "/live/vf_pack/lean/leg/recipes.mjs";
import {RECIPES as hair} from "/live/vf_pack/lean/hairmo/recipes.mjs";
import {RECIPES as field} from "/live/vf_pack/lean/field/recipes.mjs";

const live="her_3d/tail_live/", EBP=live+"eb_motion/prep/";
const enabled=["db_tail/prep/rest_pos.npy","eb_motion/prep/field_coarse.u16","eb_motion/prep/field_core.u8","eb_motion/prep/field_table.i32","eb_motion/prep/skin_pt_rest.bin","fb_hold/set/arc_mm.npy"];
const recipes=Object.fromEntries(enabled.map(k=>{
  const path=live+k, r=leg[path]??hair[path]??field[path];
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
    else if(!Array.isArray(o))for(const v of Object.values(o))collect(v);
  }
  collect(value);
  postMessage({name,value},[...transfers]);
}

let files;
const readBytes=async p=>files.read(p);
async function groom(proof){
  const [arcRaw,restRaw,offRaw]=await Promise.all([
    readBytes(live+"fb_hold/set/arc_mm.npy"),readBytes(live+"db_tail/prep/rest_pos.npy"),readBytes(live+"db_tail/prep/fibre_off.npy")
  ]);
  const arc=view(parseNpy(arcRaw)),rest=view(parseNpy(restRaw)),fibreOff=parseNpy(offRaw).data;
  if(fibreOff[0]!==0||fibreOff.at(-1)!==rest.shape[0]||arc.data.length!==rest.shape[0])throw Error("Groom shape");
  const pfib=new Uint32Array(rest.shape[0]);
  for(let f=0;f<fibreOff.length-1;f++){
    const a=fibreOff[f],b=fibreOff[f+1];
    if(b<=a||b-a>65)throw Error("Groom offset");
    pfib.fill(f,a,b);
  }
  send("geometry",{rest,arc,fibreOff,pfib,restHash:proof?await sha256(rest.data):null});
  files.drop();
  send("bricks",await prepareBricks(live.slice(0,-1),readBytes));
}
async function collision(){
  send("prest",exactView(await readBytes(EBP+"skin_pt_rest.bin"),Float32Array));
  files.drop();
  const meta=JSON.parse(new TextDecoder().decode(await readBytes(EBP+"field.json")));
  const bytes=async (name,T)=>exactView(await readBytes(EBP+name),T);
  const table=await bytes("field_table.i32",Int32Array);
  const core=await bytes("field_core.u8",Uint8Array);
  const coarse=await bytes("field_coarse.u16",Uint16Array);
  send("collision",{meta,table,core,coarse});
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
    if(group==="groom")await groom(proof);
    else if(group==="collision")await collision();
    else throw Error("Unexpected entry group");
    files.drop();
    self.postMessage({done:true,stats:{built,proof,ms:performance.now()-start}});
  }catch(e){self.postMessage({error:String(e.stack||e)});}
  finally{port.close();self.close();}
};
