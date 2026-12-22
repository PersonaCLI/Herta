// Demo room plates. All indices select linear RGB triples. Each light keeps
// its own response, so day/lamp edits and moving shadows still work at run time.
const W = 2048, H = 1152, N = W*H, KW = 464, KH = 755;
const TABLE = 3 * 65536, PLANE = TABLE * 4 + 2 * N;
const groups = ["sun", "sky", "lamp", "screen", "ceiling"];

function check(ok, name) {
  if (!ok) throw new Error("Room plates: invalid " + name);
}
function bytes(src, size, name) {
  let a = ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : new Uint8Array(src);
  check(a.byteLength === size, name + " size");
  return a.byteOffset % 4 ? a.slice() : a;
}
function u16(a, start, count) {
  return new Uint16Array(a.buffer, a.byteOffset + start, count);
}
function f32(a, start, count) {
  return new Float32Array(a.buffer, a.byteOffset + start, count);
}

// CPU fallback. The kept colors are already in the view, including the small
// rest-hair patch. Return the legacy shape for the software compositing kernel.
export function flatPlates(src) {
  const a = bytes(src, 5*PLANE, "flat");
  const kept = new Float32Array(KW*KH*5*4);
  const full = groups.map((_, j) => {
    const t = f32(a, j*PLANE, TABLE);
    const ids = u16(a, j*PLANE+TABLE*4, N);
    const p = new Float32Array(N*4);
    for (let i=0; i<N; i++) {
      const k=3*ids[i], q=4*i;
      p[q]=t[k]; p[q+1]=t[k+1]; p[q+2]=t[k+2];
    }
    for (let y=0; y<KH; y++) {
      const start=4*((y+389)*W+779);
      kept.set(p.subarray(start,start+4*KW),4*(j*KH+y)*KW);
    }
    return p;
  });
  return {full, kept};
}

// The moving hands have signed light deltas plus their original f32 occlusion.
export function clockLayers(src, count) {
  const end = TABLE*20 + 4*Math.ceil(5*count/2);
  const a = bytes(src, end+count*4, "clock");
  const table = f32(a,0,5*TABLE), ids=u16(a,TABLE*20,count*5);
  const opacity = f32(a,end,count), out=new Float32Array(16*count);
  for (let i=0; i<count; i++) {
    for (let g=0; g<5; g++) {
      const k=TABLE*g+3*ids[i*5+g], q=16*i+3*g;
      out[q]=table[k]; out[q+1]=table[k+1]; out[q+2]=table[k+2];
    }
    out[16*i+15]=opacity[i];
  }
  return out;
}

function upload(device, data) {
  const buffer=device.createBuffer({label:"room indices", size:data.byteLength,
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(buffer,0,data);
  return buffer;
}
async function pipeline(device, code, label) {
  return device.createComputePipelineAsync({layout:"auto",label,
    compute:{module:device.createShaderModule({code,label}),entryPoint:"unpack"}});
}
function dispatch(device, enc, pipe, packed, dest, x, y=1) {
  const group=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[
    {binding:0, resource:{buffer:packed}}, {binding:1, resource:dest}
  ]});
  const pass=enc.beginComputePass();
  pass.setPipeline(pipe); pass.setBindGroup(0,group); pass.dispatchWorkgroups(x,y); pass.end();
}
const lookup = `
@group(0) @binding(0) var<storage,read> data:array<u32>;
fn triple(t:u32, labels:u32, i:u32) -> vec3f {
  let v = (data[labels + i / 2u] >> (16u * (i & 1u))) & 65535u;
  let k = t + 3u * v;
  return bitcast<vec3f>(vec3u(data[k],data[k+1u],data[k+2u]));
}`;

// Decode the moving hair's reference lighting straight into the engine's
// existing buffer. No CPU float expansion and no extra per-frame shading.
export async function carriedLayers(device, dest, src, count) {
  const a=bytes(src,20*TABLE+4*Math.ceil(5*count/2),"carried");
  check(dest.size>=count*60, "carried destination");
  const pipe=await pipeline(device, lookup+`
    @group(0) @binding(1) var<storage,read_write> light:array<f32>;
    @compute @workgroup_size(128) fn unpack(@builtin(global_invocation_id) id:vec3u) {
      if (id.x >= ${count}u) {return;}
      for (var g=0u; g<5u; g++){
        let v=triple(g*${TABLE}u,${5*TABLE}u,5u*id.x+g);
        let q=15u*id.x+3u*g;
        light[q]=v.x; light[q+1u]=v.y; light[q+2u]=v.z;
      }
    }`, "room carried radiance");
  const source=upload(device,a);
  const enc=device.createCommandEncoder();
  dispatch(device,enc,pipe,source,{buffer:dest},Math.ceil(count/128));
  device.queue.submit([enc.finish()]);
  source.destroy();
}

export async function roomPlates(device, src, extra, layout) {
  const live = !!extra;
  const cropped = live && layout.cropped === true;
  const format = live ? "rgba32float" : "rgba16float";
  const main = bytes(src, 5*PLANE, "rest");
  const patch = layout.overrides;
  check(layout.version === 1 && layout.width===W && layout.height===H &&
    String(layout.groups)===String(groups) && String(layout.crop)==="779,389,1243,1144" &&
    Number.isInteger(patch) && patch>0 && patch<=N, "layout");
  if (!live && layout.cropped === true) return {full:{indexed:upload(device,main)}};
  const n = patch + KW*KH;
  const aux = live ? bytes(extra, patch*4+10*n, "overlays") : null;
  const pix = live ? new Uint32Array(aux.buffer,aux.byteOffset,patch) : null;
  if (live) for (let i=0; i<patch; i++) check(pix[i]<N && (!i||pix[i]>pix[i-1]),"patch index");
  const pipe = await pipeline(device, lookup+`
    @group(0) @binding(1) var dst:texture_storage_2d<${format},write>;
    @compute @workgroup_size(16,16) fn unpack(@builtin(global_invocation_id) id:vec3u) {
      let base = arrayLength(&data) != ${PLANE/4}u;
      let size = select(vec2u(${W},${H}),vec2u(${KW},${KH}),base);
      if(any(id.xy >= size)){ return; }
      let q=${cropped?"id.xy":"id.xy+select(vec2u(0),vec2u(779,389),base)"};
      textureStore(dst,vec2i(q),vec4f(triple(0u,${TABLE}u,id.y*size.x+id.x), 1.0));
    }`, "room plate decode");
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING |
                GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
  const still = {full:{}, base:{}, movers:layout.movers, crop:layout.crop};

  let enc=device.createCommandEncoder();
  const temp=[];
  function flush(){
    device.queue.submit([enc.finish()]);
    for(const b of temp)b.destroy();
    temp.length=0;
  }
  for (let j=0; j<5; j++){
    const name=groups[j];
    const emit=(view,packed,w,h)=>{
      const label="room "+view+" "+name;
      const tex=device.createTexture({label,size:cropped?[w,h]:[W,H],format,usage});
      still[view][name]=tex;
      const source=upload(device,packed);
      temp.push(source);
      dispatch(device,enc,pipe,source,tex.createView(),Math.ceil(w/16),Math.ceil(h/16));
    };
    const plane = main.subarray(j*PLANE,(j+1)*PLANE);
    if (live) {
      // The transferred bytes are owned by this load. Do not edit a cached map.
      const original=plane.slice();
      const ids = u16(original,TABLE*4,N);
      const overrides = u16(aux,4*patch+2*j*n,n);
      for(let i=0;i<patch;i++) ids[pix[i]]=overrides[i];
      const under = new Uint8Array(TABLE*4+KW*KH*2);
      under.set(plane.subarray(0,TABLE*4));
      u16(under,TABLE*4,KW*KH).set(overrides.subarray(patch));
      emit("base",under,KW,KH);
      emit("full",original,W,H);
    } else emit("full",plane,W,H);
    if(j<4 && transfers.has(device)){
      flush();
      await device.queue.onSubmittedWorkDone();
      enc=device.createCommandEncoder();
    }
  }
  flush();
  return still;
}

export async function standbyClock(device,src,count,proof){
  const end=TABLE*20+4*Math.ceil(5*count/2);
  const data=bytes(src,end+4*count,"clock");
  const code=`
    @group(0) @binding(0) var<storage,read> packed:array<u32>;
    @group(0) @binding(1) var<storage,read_write> expanded:array<u32>;
    @compute @workgroup_size(128) fn unpack(@builtin(global_invocation_id) gid:vec3u) {
      let i=gid.x;
      let n=arrayLength(&expanded)/16u;
      if(i>=n){return;}
      let base=${TABLE*5}u;
      for(var k=0u;k<5u;k++){
        let j=i*5u+k;
        let id=(packed[base+(j>>1u)]>>(16u*(j&1u)))&65535u;
        let p=k*${TABLE}u+3u*id;
        let q=i*16u+k*3u;
        expanded[q]=packed[p];
        expanded[q+1u]=packed[p+1u];
        expanded[q+2u]=packed[p+2u];
      }
      expanded[i*16u+15u]=packed[base+(5u*n+1u)/2u+i];
    }`;
  const pipe=await pipeline(device,code,"standby clock decode");
  const size=64*count;
  const out=device.createBuffer({label:"wb-eval",size,
    usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|(proof?GPUBufferUsage.COPY_SRC:0)});
  let packed,checkBuf;
  try{
    packed=upload(device,data);
    const enc=device.createCommandEncoder();
    dispatch(device,enc,pipe,packed,{buffer:out},Math.ceil(count/128));
    if(proof){
      checkBuf=device.createBuffer({label:"clock verification",size,
        usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      enc.copyBufferToBuffer(out,0,checkBuf,0,size);
    }
    device.queue.submit([enc.finish()]);
    if(proof){
      await checkBuf.mapAsync(GPUMapMode.READ);
      const cpu=new Uint32Array((await clockLayers(src,count)).buffer);
      const gpu=new Uint32Array(checkBuf.getMappedRange());
      for(let i=0;i<cpu.length;i++)if(cpu[i]!==gpu[i])throw Error("Clock word "+i);
      checkBuf.unmap();
    }
    return {length:16*count,byteLength:size,clockBuffer:out};
  }catch(error){
    out.destroy();throw error;
  }finally{packed?.destroy();checkBuf?.destroy();}
}

// Transient state belongs to the live device. Once the move finishes,
// a later visit or a replay cannot inherit this budget.
const transfers=new WeakMap();
export function trackMove(device,done){
  if(!done)return;
  transfers.set(device,done);
  function end(){if(transfers.get(device)===done)transfers.delete(device);}
  done.then(end,end);
}
export function moving(device){return transfers.has(device);}
export function stageBuffer(device,usage,alignment,original,pause){
  return async(data,label)=>{
    const length=data.byteLength;
    if(!moving(device)||length<1048576)return original(data,label);
    if(length%4)throw Error("Unaligned "+label);
    const size=Math.ceil(length/alignment)*alignment;
    const buffer=device.createBuffer({size,usage,label});
    try{
      for(let at=0;at<length;){
        if(pause)await pause("contact upload");
        const n=Math.min(length-at,(moving(device)?12:8)*1048576);
        device.queue.writeBuffer(buffer,at,data.buffer,data.byteOffset+at,n);
        at+=n;
        // One bounded transfer outstanding from this producer. Once the
        // move ends, resume normal setup throughput without extra fences.
        if(moving(device))await device.queue.onSubmittedWorkDone();
      }
      return buffer;
    }catch(e){buffer.destroy();throw e;}
  };
}
export function ruleSlots(device){
  let next=3;
  return label=>{
    const done=transfers.get(device);
    if(!done)return null;
    const i=label==="ta_tfix"?0:label==="ha_mid"?1:label==="hb_pguard_co"?2:next++;
    if(!i)return null;
    return new Promise(resolve=>{
      const timer=setTimeout(resolve,i*17);
      const unblock=()=>{clearTimeout(timer);resolve();};
      done.then(unblock,unblock);
    });
  };
}
