import * as ort from './ort.wasm.min.mjs';
ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
ort.env.wasm.wasmPaths=new URL('./',import.meta.url).href;
let session;
self.onmessage=async({data})=>{
 try {
  if(!session)session=await ort.InferenceSession.create(new URL('./u2netp.onnx',import.meta.url).href,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
  const rgba=data.rgba;
  if(!(rgba instanceof Uint8ClampedArray)||rgba.length!==320*320*4) throw Error('Entrada inválida');
  const size=320*320;const x=new Float32Array(size*3);let max=1;
  for(let i=0;i<size;i++)for(let c=0;c<3;c++)max=Math.max(max,rgba[i*4+c]);
  const mean=[.485,.456,.406],sd=[.229,.224,.225];
  for(let c=0;c<3;c++)for(let i=0;i<size;i++)x[c*size+i]=(rgba[4*i+c]/max-mean[c])/sd[c];
  const out=await session.run({[session.inputNames[0]]:new ort.Tensor('float32',x,[1,3,320,320])});
  const a=out[session.outputNames[0]].data;let lo=Infinity,hi=-Infinity;
  for(const v of a){lo=Math.min(lo,v);hi=Math.max(hi,v)}
  if(!Number.isFinite(lo)||hi-lo<.00001)throw Error('Máscara neuronal vacía');
  const alpha=new Uint8ClampedArray(size);
  let foreground=0;
  for(let i=0;i<size;i++){alpha[i]=Math.round(255*(a[i]-lo)/(hi-lo));if(alpha[i]>=128)foreground++}
  if(foreground<size*.015||foreground>size*.985)throw Error('Máscara neuronal no concluyente');
  self.postMessage({alpha},[alpha.buffer]);
 }catch(e){self.postMessage({error:e instanceof Error?e.message:String(e)})}
};
