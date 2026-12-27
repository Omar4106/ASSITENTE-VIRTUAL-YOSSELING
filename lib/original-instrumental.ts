// Original procedural instrumental (no samples, named-artist emulation, or external provider).
// The prompt labels the idea; only generic moods and BPM are used. This is not a voice/song model.
export type OriginalMood='energetic'|'calm'|'corporate';
export function originalInstrumental(duration:10|20|30, mood:OriginalMood, seed=1):Buffer {
  const sr=24000,n=duration*sr,mix=new Float32Array(n*2),bpm=mood==='calm'?94:120,beat=60/bpm;
  let state=seed>>>0 || 1;
  const rnd=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296*2-1;};
  const hz=(m:number)=>440*Math.pow(2,(m-69)/12);
  const add=(t:number,seconds:number,amp:number,pan:number,fn:(s:number)=>number)=>{
    const start=Math.floor(t*sr),count=Math.min(Math.floor(seconds*sr),n-start);
    const l=Math.sqrt((1-pan)/2),r=Math.sqrt((1+pan)/2);
    for(let i=0;i<count;i++){const value=fn(i/sr)*amp,at=(start+i)*2;mix[at]+=value*l;mix[at+1]+=value*r;}
  };
  // Four-bar unquoted harmonic motif, entirely synthesized.
  const roots=mood==='calm'?[45,53,50,48]:mood==='corporate'?[48,43,45,41]:[45,48,50,43];
  for(let b=0;b*beat<duration;b++){
    const t=b*beat,phase=b%4,root=roots[Math.floor(b/4)%4];
    add(t,.26,mood==='calm'?.48:.8,0,s=>Math.sin(2*Math.PI*(48*s+48*.04*(1-Math.exp(-s/.04))))*Math.exp(-17*s));
    if(phase===1||phase===3)add(t,.15,.20,.05,s=>rnd()*Math.exp(-28*s)*(0.5+0.5*Math.sin(s*220)**2));
    add(t+.5*beat,.065,.09,phase%2?.4:-.4,s=>rnd()*Math.exp(-76*s));
    for(const [offset,interval] of (phase%2?[[0.23,7],[0.69,0]]:[[0,0],[0.54,12]])){
      const f=hz(root+interval);
      add(t+offset*beat,.20,.31,0,s=>(Math.sin(2*Math.PI*f*s)+.20*Math.sin(4*Math.PI*f*s))*Math.min(1,s/.012)*Math.exp(-7*s));
    }
    if(phase===0||phase===2){ const frequencies=[12,15,19,22].map(x=>hz(root+x));
      add(t+.11,.42,.13,phase===0?-.28:.28,s=>frequencies.reduce((sum,f)=>sum+Math.sin(2*Math.PI*f*s)+.12*Math.sin(4*Math.PI*f*s),0)/4*Math.min(1,s/.02)*Math.exp(-7*s));
    }
  }
  let peak=0;for(let i=0;i<mix.length;i++){const t=(i>>1)/sr;mix[i]=Math.tanh(mix[i])*Math.min(1,t/.08,(duration-t)/.5);peak=Math.max(peak,Math.abs(mix[i]));}
  const bytes=n*4, wav=Buffer.alloc(44+bytes);
  wav.write('RIFF');wav.writeUInt32LE(36+bytes,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(2,22);wav.writeUInt32LE(sr,24);wav.writeUInt32LE(sr*4,28);wav.writeUInt16LE(4,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(bytes,40);
  const gain=.79/Math.max(peak,.01);for(let i=0;i<mix.length;i++)wav.writeInt16LE(Math.round(mix[i]*gain*32767),44+i*2);
  return wav;
}
