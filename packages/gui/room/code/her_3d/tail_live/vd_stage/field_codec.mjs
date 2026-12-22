import {stageBuffer} from "/live/vd_stage/scene_codec.mjs";
// Rebuild the solver's exact 4x4x4 bricks on the device. Each brick is one
// occupancy mask. In a channel bitset 0 means the channel's default value,
// 1 means read the next uint16. Prefix counts give O(1) parallel lookup.
const KERNEL = `
@group(0) @binding(0) var<storage,read> brick:array<u32>;
@group(0) @binding(1) var<storage,read> packed:array<u32>;
@group(0) @binding(2) var<storage,read_write> out:array<vec2u>;
fn sample(g:u32,r:u32)->u32 {
  let j=packed[g]+2u*(r/32u);
  let m=packed[j];
  let b=1u<<(r%32u);
  if ((m&b)==0u) { return packed[g+3u]; }
  let i=packed[j+1u]+countOneBits(m&(b-1u));
  return (packed[packed[6u+g]+i/2u] >> ((i&1u)*16u))&65535u;
}
@compute @workgroup_size(128)
fn unpack(@builtin(global_invocation_id) id:vec3u){
  let q=id.x+id.y*131072u;
  if(q>=arrayLength(&out)){ return; }
  let j=2u*(q/32u);
  let mask=brick[j];
  let bit=1u<<(q%32u);
  if((mask & bit)==0u){out[q]=vec2u(0u);return;}
  let r=brick[j+1u]+countOneBits(mask&(bit-1u));
  out[q]=vec2u(sample(0u,r)|(sample(1u,r)<<16u),sample(2u,r));
}`;

const pop=x=>{
  x=x-((x>>>1)&0x55555555);
  x=(x&0x33333333)+((x>>>2)&0x33333333);
  return (((x+(x>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
};
function requireLayout(ok){ if(!ok) throw Error("Inconsistent room collision bake"); }

function occupancy(meta,u) {
  const {masks,bricks,samples}=meta;
  requireLayout(u.byteLength===8*masks+bricks && masks<=256);
  const lut=new Uint32Array(u.buffer,u.byteOffset,2*masks);
  const result=new Uint32Array(bricks*4);
  let count=0;
  for(let i=0;i<bricks;i++){
    const k=u[8*masks+i]*2;
    requireLayout(k<lut.length);
    result[4*i]=lut[k]; result[4*i+1]=count; count+=pop(lut[k]);
    result[4*i+2]=lut[k+1]; result[4*i+3]=count; count+=pop(lut[k+1]);
  }
  requireLayout(count===samples);
  return result;
}

function pack(meta,channels) {
  const n=Math.ceil(meta.samples/32);
  const size=9+6*n+channels.reduce((sum,u)=>sum+Math.ceil(new DataView(u.buffer,u.byteOffset).getUint32(4,true)/2),0);
  const a=new Uint32Array(size);
  let base=9+6*n;
  channels.forEach((u,g)=>{
    const dv=new DataView(u.buffer,u.byteOffset,u.byteLength);
    const count=dv.getUint32(0,true), exceptions=dv.getUint32(4,true), offset=12+2*Math.ceil(count/16);
    requireLayout(count===meta.samples && u.byteLength===offset+exceptions*2);
    const begin=9+g*n*2;
    a[g]=begin; a[3+g]=dv.getUint16(8,true); a[6+g]=base;
    let rank=0;
    for(let j=0;j<n;j++){
      const word=dv.getUint32(12+4*j,true);
      const mask=j===n-1 && count%32 ? word & (0xffffffff >>> (32-count%32)) : word;
      a[begin+2*j]=mask; a[begin+2*j+1]=rank;
      rank+=pop(mask);
    }
    requireLayout(rank===exceptions);
    new Uint8Array(a.buffer,4*base,exceptions*2).set(u.subarray(offset));
    base+=Math.ceil(exceptions/2);
  });
  requireLayout(base===size);
  return a;
}

// Verify every byte in bounded readbacks in verification runs only.
async function verifyNodes(device,nodes,meta){
  const size=meta.chunkSize;
  const copy=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  try {
    requireLayout(Math.ceil(nodes.size/size)===meta.expected.length);
    for(let off=0;off<nodes.size;off+=size){
      const enc=device.createCommandEncoder();
      const length=Math.min(nodes.size-off,size);
      enc.copyBufferToBuffer(nodes,off,copy,0,length);
      device.queue.submit([enc.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      const bytes=copy.getMappedRange(0,length);
      const digest=await crypto.subtle.digest("SHA-256",bytes);
      copy.unmap();
      const hex=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
      if(hex!==meta.expected[off/size]) throw Error("Collision field mismatch at byte "+off);
    }
  }finally{copy.destroy();}
}

export async function prepareBricks(root,read){
  const dir=root+"/eb_motion/prep/",parts=root+"/vf_pack/lean/field/parts/";
  const [header,lookup,...channels]=await Promise.all([
    read(dir+"nodes.json"), read(dir+"nodes.mask"),
    ...[0,1,2].map(g=>read(parts+"nodes_c"+g+".bin"))
  ]);
  const meta=JSON.parse(new TextDecoder().decode(header));
  return {meta,occupied:occupancy(meta,lookup),packed:pack(meta,channels)};
}
export async function fieldNodes(device,root,read,verify,prepared){
  const [pipe,{meta,occupied,packed}]=await Promise.all([
    device.createComputePipelineAsync({label:"decode collision field",layout:"auto",
      compute:{module:device.createShaderModule({code:KERNEL}),entryPoint:"unpack"}}),
    prepared??prepareBricks(root,read)
  ]);
  const write=a=>{
    const buf=device.createBuffer({size:a.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(buf,0,a);
    return buf;
  };

  const copy=stageBuffer(device,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,4,write);
  const b=await copy(occupied,"collision occupancy");
  const layers=await copy(packed,"collision layers");
  const gpu=device.createBuffer({label:"eb-fnodes",size:meta.bricks*512,
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
  try{
    const bg=device.createBindGroup({layout:pipe.getBindGroupLayout(0),
      entries:[b,layers,gpu].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const enc=device.createCommandEncoder(), cp=enc.beginComputePass();
    cp.setPipeline(pipe); cp.setBindGroup(0,bg);
    cp.dispatchWorkgroups(1024,Math.ceil(meta.bricks*64/131072));
    cp.end();
    device.queue.submit([enc.finish()]);
    if(verify)await verifyNodes(device,gpu,meta);
    return {gpu,byteLength:gpu.size,verified:!!verify};
  }catch(error){
    gpu.destroy();
    throw error;
  }finally{b.destroy();layers.destroy();}
}
