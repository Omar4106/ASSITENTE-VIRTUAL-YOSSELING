export type Retouch = { brightness:number; contrast:number; saturation:number; detail:number; depth:number; colors:number; sharpen:number; explanation:string }
const bound=(x:unknown,low:number,high:number,base:number)=>typeof x==='number'&&Number.isFinite(x)?Math.max(low,Math.min(high,x)):base
export function parseRetouch(analysis:string):Retouch {
 const raw=analysis.match(/\{[\s\S]*?\}/)?.[0]
 if(!raw)throw Error('El asistente no devolvió parámetros válidos. Prueba una instrucción más concreta.')
 const r=JSON.parse(raw) as Record<string,unknown>
 if(!['brightness','contrast','saturation','detail','depth','colors','sharpen'].every(k=>typeof r[k]==='number'&&Number.isFinite(r[k])))throw Error('La IA no devolvió todos los ajustes necesarios.')
 return {brightness:bound(r.brightness,80,125,100),contrast:bound(r.contrast,85,130,100),saturation:bound(r.saturation,70,130,100),detail:Math.round(bound(r.detail,36,96,64)),depth:Math.round(bound(r.depth,30,100,74)),colors:Math.round(bound(r.colors,6,16,12)),sharpen:bound(r.sharpen,0,.35,0),explanation:typeof r.explanation==='string'?r.explanation.slice(0,300):'Ajustes de iluminación y detalle sugeridos por el modelo de visión.'}
}
export async function visionPhoto(src:string):Promise<string>{
 const img=new Image();img.src=src;await img.decode()
 const canvas=document.createElement('canvas'),scale=Math.min(1,960/Math.max(img.width,img.height))
 canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale))
 canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height)
 return canvas.toDataURL('image/jpeg',.86)
}
export async function applyRetouch(src:string,r:Retouch):Promise<string>{
 const img=new Image();img.src=src;await img.decode()
 const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height
 const ctx=canvas.getContext('2d')!;ctx.filter='brightness('+r.brightness+'%) contrast('+r.contrast+'%) saturate('+r.saturation+'%)'
 ctx.drawImage(img,0,0);ctx.filter='none'
 if(r.sharpen>0){
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height), out=pixels.data, base=out.slice(),w=canvas.width,h=canvas.height
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)for(let c=0;c<3;c++){
   const i=4*(y*w+x)+c;out[i]=base[i]+r.sharpen*(base[i]-(base[i-4]+base[i+4]+base[i-w*4]+base[i+w*4])/4)
  }
  ctx.putImageData(pixels,0,0)
 }
 return canvas.toDataURL('image/png')
}
export async function requestRetouch(src:string,instruction:string,signal:AbortSignal){
 const image=await visionPhoto(src)
 const question='Analiza únicamente esta foto para modelado 2D/3D. No inventes geometría detrás del objeto. Recomienda ajustes fotográficos y densidad que conserven sus rasgos. Preferencia: '+instruction.slice(0,300)+'. Devuelve SOLO JSON con números: {"brightness":100,"contrast":100,"saturation":100,"detail":64,"depth":74,"colors":12,"sharpen":0.1,"explanation":"justificación breve en español"}. Brillo 80-125, contraste 85-130, saturación 70-130, detail 36-96, depth 30-100, colors 6-16, sharpen 0-0.35.'
 const response=await fetch('/api/tools/live-vision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image,question}),signal})
 const data=await response.json()
 if(!response.ok)throw Error(typeof data.error==='string'?data.error:'El proveedor de visión no respondió.')
 if(typeof data.analysis!=='string')throw Error('La IA no devolvió recomendaciones.')
 const settings=parseRetouch(data.analysis)
 return {settings,src:await applyRetouch(src,settings),provider:typeof data.provider==='string'?data.provider:'visión'}
}
