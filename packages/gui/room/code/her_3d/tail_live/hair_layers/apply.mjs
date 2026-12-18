// A1 still-lighting experiment. No file IO, uploads, timers, global state or in-place edits.
// Call once before uploading the full-frame lighting textures in an isolated renderer.
const W=2048,H=1152,box=[880,420,264,304]
const [X,Y,w,h]=box
export const lights=Object.freeze(['sun','sky','lamp','screen','ceiling'])
const names=['full','under'].flatMap(layer=>lights.map(g=>layer+'.'+g)).concat(['under.depth'])
function check(ok,why){if(!ok)throw new Error('A1: '+why)}
async function hash(view){
  const h=await globalThis.crypto.subtle.digest('SHA-256',view)
  return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,'0')).join('')
}
function readRect(source,c){
  let crop=new Float32Array(w*h*c)
  for(let y=0;y<h;y++){
    const a=((Y+y)*W+X)*c
    crop.set(source.subarray(a,a+w*c),y*w*c)
  }
  return crop
}
export async function openA1(layout,bytes){
  check(new Uint8Array(new Uint16Array([1]).buffer)[0]===1,'requires little endian')
  check(Array.isArray(layout.room)&&layout.room.join()===W+','+H&&layout.boxXYWH.join()===box.join(),'camera or resolution mismatch')
  check(layout.groupOrder.join()===lights.join()&&layout.passes.length===names.length,'unexpected order')
  const packed=bytes instanceof ArrayBuffer?new Uint8Array(bytes):new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  check(packed.byteLength===w*h*31*4&&packed.byteLength===layout.bytes,'truncated tile')
  const copy=new Uint8Array(packed)
  check(await hash(copy)===layout.sha256,'A1.f32 checksum mismatch')
  const active=new Map()
  let p=0
  for(const [index,name] of names.entries()){
    const spec=layout.passes[index],c=name==='under.depth'?1:3
    check(spec.name===name&&spec.channels===c&&spec.byteOffset===p&&spec.bytes===w*h*c*4,'invalid field '+name)
    const layer=new Float32Array(copy.buffer,p,w*h*c)
    check(await hash(layer)===spec.outputCropSHA256,'bad field '+name)
    active.set(name,{layer,c,sourceDigest:spec.sourceCropSHA256,outputDigest:spec.outputCropSHA256})
    p+=spec.bytes
  }
  // One source plane goes in. A new full-size array comes back. Callers can release each copy after upload.
  return async function apply(name,original){
    const rec=active.get(name)
    check(rec,'unknown pass '+name)
    let {layer,c,sourceDigest,outputDigest}=rec
    check(original instanceof Float32Array&&original.length===W*H*c,'expected the A1 float32 HWC plane for '+name)
    const output=new Float32Array(original)
    const id=await hash(readRect(output,c))
    check(id===sourceDigest||id===outputDigest,'source rectangle changed for '+name+'. Recheck its camera and lighting before rebaking.')
    for(let y=0;y<h;y++){
      output.set(layer.subarray(y*w*c,(y+1)*w*c),((Y+y)*W+X)*c)
    }
    return output
  }
}

