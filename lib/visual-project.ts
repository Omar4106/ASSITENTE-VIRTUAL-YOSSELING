import type { AttachedFile } from '@/types';

export const originals = new WeakMap<AttachedFile,File>();
export function openStudio(file?: File) {
  window.dispatchEvent(new CustomEvent('yosseling:studio',{detail:file}));
}
export type Point = {x:number; y:number};
export type Mark = {
  page:number; kind:'text'|'pen'|'highlight'|'cover'; points:Point[]; color:string; size:number; text:string;
};
export type Project = {
  id:string; file:File; marks:Mark[]; turns:number; brightness:number; contrast:number; saturation:number; crop:number;
};
export function newProject(file:File):Project {
  return {id:crypto.randomUUID(),file,marks:[],turns:0,brightness:100,contrast:100,saturation:100,crop:0};
}
export function paint(canvas:HTMLCanvasElement, marks: Mark[]) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  for (const mark of marks) {
    const pts = mark.points.map(({x,y}) => ({x:x*canvas.width,y:y*canvas.height}));
    if (!pts.length) continue;
    const a = pts[0], b = pts[pts.length-1];
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillStyle = ctx.strokeStyle = mark.color;
    const size = mark.size*canvas.width/1000;
    if (mark.kind === 'text') {
      ctx.font = '600 '+size+'px system-ui';
      ctx.textBaseline = 'top';
      mark.text.split('\n').forEach((line,i) => ctx.fillText(line,a.x,a.y+i*size*1.2));
    } else if (mark.kind === 'pen') {
      ctx.lineWidth = size/6;
      ctx.beginPath(); ctx.moveTo(a.x,a.y);
      pts.forEach(p => ctx.lineTo(p.x,p.y));
      ctx.stroke();
    } else {
      if (mark.kind === 'highlight') ctx.globalAlpha=.34;
      ctx.fillRect(a.x,a.y,b.x-a.x,b.y-a.y);
    }
    ctx.restore();
  }
}
export function composePhoto(image:HTMLImageElement,p:Project) {
  const result = document.createElement('canvas');
  const scale = Math.min(1,4096/Math.max(image.naturalWidth,image.naturalHeight));
  const w = image.naturalWidth*scale, h = image.naturalHeight*scale;
  const factor = 1-p.crop/50;
  result.width = Math.max(1,(p.turns%2?h:w)*factor);
  result.height = Math.max(1,(p.turns%2?w:h)*factor);
  const ctx = result.getContext('2d')!;
  ctx.translate(result.width/2,result.height/2);
  ctx.rotate(p.turns*Math.PI/2);
  ctx.filter = 'brightness('+p.brightness+'%) contrast('+p.contrast+'%) saturate('+p.saturation+'%)';
  ctx.drawImage(image,-w/2,-h/2,w,h);
  return result;
}
