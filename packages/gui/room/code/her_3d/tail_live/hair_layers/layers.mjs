// Startup only. Read all inputs through the page's existing guards.
// The unmodified application and benchmark pages never import this module.
import {openA1,lights} from './apply.mjs'

function cropHash(a,c,layout){
 const [x,y,w,h]=layout.boxXYWH
 const part=new Float32Array(w*h*c)
 for(let j=0;j<h;j++){
  const start=((j+y)*2048+x)*c
  part.set(a.subarray(start,start+w*c),j*w*c)
 }
 return digest(part)
}
async function digest(a){
 const bytes=await globalThis.crypto.subtle.digest('SHA-256',a)
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
}
function guard(ok,msg){if(!ok)throw Error('A1 plate trial: '+msg)}

export async function prepareLayers(layout,packed){
 const apply=await openA1(layout,packed)
 const spec=new Map(layout.passes.map(t=>[t.name,t]))
 const mapping=new Map(lights.flatMap(g=>[['full_'+g,'full.'+g],['s0_'+g,'under.'+g]]))
 mapping.set('still_depth','under.depth')
 const records=[]
 const changed=[]
 let ribbon=null
 async function load(nameOrPath,np){
  const name=nameOrPath.replaceAll('\\','/').split('/').pop().replace(/\.npy$/,'')
  const key=mapping.get(name)
  if(!key&&name!=='static_depth')return np
  if(name==='static_depth'&&!String(nameOrPath).replaceAll('\\','/').endsWith('/rc_draw/prep/static_depth.npy'))return np
  const input=np.data
  const c=key?spec.get(key).channels:1
  guard(input instanceof Float32Array&&input.length===2048*1152*c&&np.shape[0]===1152&&np.shape[1]===2048,'input shape '+name)
  if(!key){
    guard(!ribbon&&changed.length>0,'ribbon depth out of order')
    const data=new Float32Array(input)
    for(const [i,old,z] of changed){
      guard(input[i]===old,'the new hair would overwrite a special tie sample at '+i)
      data[i]=z
    }
    ribbon={count:changed.length,before:await digest(input),after:await digest(data)}
    return {...np,data}
  }
  guard(!records.some(p=>p.name===key),'duplicate input '+key)
  const rec=spec.get(key)
  const source=await cropHash(input,c,layout)
  guard(source===rec.sourceCropSHA256,'unexpected original '+key)
  const data=await apply(key,input)
  const output=await cropHash(data,c,layout)
  guard(output===rec.outputCropSHA256,'output '+key)
  if(key==='under.depth'){
    const [x,y,w,h]=layout.boxXYWH
    for(let j=y;j<y+h;j++)for(let i=j*2048+x;i<j*2048+x+w;i++){
      if(data[i]!==input[i])changed.push([i,input[i],data[i]])
    }
  }
  records.push({name:key,source,output})
  return {...np,data}
 }
 function finish(){
  guard(records.length===11&&ribbon&&ribbon.count===17887,'missing input or depth disagreement')
  return {kit:layout.sha256,rect:layout.boxXYWH,records,ribbon}
 }
 return {load,finish}
}
