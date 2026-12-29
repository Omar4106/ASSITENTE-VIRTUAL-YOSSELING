// Motion is deterministic and time-based: stable across frame rates, no random jitter.
const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,Number.isFinite(v)?v:0));
const smooth=v=>{const x=clamp(v);return x*x*(3-2*x);};
const sequence=[2.85,4.15,3.24,5.1,2.7,3.86,4.7,3.05,5.2];
const cycle=sequence.reduce((a,b)=>a+b,0);
const envelope=(t,onset,close=.075,hold=.035,open=.14)=>{
 const d=t-onset;if(d<0||d>close+hold+open)return 0;
 if(d<close)return smooth(d/close);
 if(d<close+hold)return 1;
 return 1-smooth((d-close-hold)/open);
};
export function blinkAt(time,still=false){
 if(still||!Number.isFinite(time)||time<0)return 0;
 const t=time%cycle;let onset=0;
 for(let i=0;i<sequence.length;i++){
  onset+=sequence[i];let first=envelope(t,onset-.31);
  // A rare quick double blink looks less mechanical than a fixed-period loop.
  if(i===2||i===6)first=Math.max(first,envelope(t,onset-.08,.06,.02,.10));
  if(first>0)return first;
 }
 return 0;
}
export function speechMouth(time,talk,level){
 const a=clamp(level),speaking=clamp(talk);
 if(a<.018||speaking<.01)return 0;
 const articulation=.84+.16*Math.sin(time*17.3);
 return clamp(speaking*Math.pow(a,.72)*articulation*1.12);
}
export function armGesture(time,side,talk,level,present=0,still=false){
 if(still)return 0;
 const t=Math.max(0,time),period=4.2,slot=Math.floor(t/period);
 const phase=t%period;const alternating=slot%2===side;
 const phrase=smooth(phase/.55)*smooth((3.2-phase)/.7);
 const speaking=alternating?clamp(talk)*phrase*(.26+.50*clamp(level)):0;
 const show=side===1?clamp(present)*.87:0;
 return clamp(Math.max(speaking,show));
}
export function smoothAudioLevel(previous,next,dt){
 const a=clamp(previous),b=clamp(next),rate=b>a?24:15;
 return clamp(a+(b-a)*(1-Math.exp(-Math.max(0,Math.min(.1,dt))*rate)));
}
