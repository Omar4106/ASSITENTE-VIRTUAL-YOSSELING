import { mask, trim, bleed } from './pixels'
import { png } from './files'
import { trace } from './vector'
import { hull } from './hull'
import type { Raster, Reference, Settings } from './types'

const encode = async (canvas: OffscreenCanvas) =>
  new Promise<string>(async (resolve, reject) => {
    try {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(r.error)
      r.readAsDataURL(await canvas.convertToBlob({ type: 'image/png' }))
    } catch (e) {
      reject(e)
    }
  })
function draw(img: Raster) {
  const c = new OffscreenCanvas(img.width, img.height)
  c.getContext('2d')!.putImageData(
    new ImageData(new Uint8ClampedArray(img.data), img.width, img.height),
    0,
    0,
  )
  return c
}
function resize(c: OffscreenCanvas, size: number) {
  const k = size / Math.max(c.width, c.height)
  const out = new OffscreenCanvas(
    Math.max(1, Math.round(c.width * k)),
    Math.max(1, Math.round(c.height * k)),
  )
  const ctx = out.getContext('2d')!
  ctx.drawImage(c, 0, 0, out.width, out.height)
  return ctx.getImageData(0, 0, out.width, out.height)
}
let segmentationWorker: Worker | undefined
let usedNeural = 0, usedColor = 0
async function neuralMask(c: OffscreenCanvas, image: ImageData): Promise<Uint8ClampedArray | undefined> {
  // Already transparent input is not altered by segmentation.
  let transparent=0
  for(let i=3;i<image.data.length;i+=4)if(image.data[i]<64)transparent++
  if(transparent>image.width*image.height*.02)return undefined
  const ctx=new OffscreenCanvas(320,320),x=ctx.getContext('2d')!
  x.drawImage(c,0,0,320,320)
  const small=x.getImageData(0,0,320,320).data
  try{
    segmentationWorker ||= new Worker('/canvas-ai/segment.worker.mjs',{type:'module'})
    const alpha=await new Promise<Uint8ClampedArray>((resolve,reject)=>{
      const worker=segmentationWorker!
      const timer=setTimeout(()=>reject(Error('Tiempo de segmentación agotado')),25000)
      worker.onmessage=({data})=>{clearTimeout(timer); data.alpha?resolve(data.alpha):reject(Error(data.error||'No se obtuvo máscara'))}
      worker.onerror=()=>{clearTimeout(timer);reject(Error('Segmentación no disponible'))}
      worker.postMessage({rgba:small},[small.buffer])
    })
    const pixels=x.createImageData(320,320)
    for(let i=0;i<alpha.length;i++){pixels.data[i*4]=alpha[i];pixels.data[i*4+3]=255}
    x.putImageData(pixels,0,0)
    const out=new OffscreenCanvas(c.width,c.height),o=out.getContext('2d')!
    o.drawImage(ctx,0,0,c.width,c.height)
    const d=o.getImageData(0,0,c.width,c.height).data
    const mask=new Uint8ClampedArray(c.width*c.height)
    for(let i=0;i<mask.length;i++)mask[i]=d[4*i]
    usedNeural++
    return mask
  }catch{
    segmentationWorker?.terminate();segmentationWorker=undefined
    usedColor++
    return undefined
  }
}
async function prepare(ref: Reference) {
  const bmp = await createImageBitmap(await (await fetch(png(ref.src))).blob())
  const [x, y, w, h] = ref.crop
  const out = new OffscreenCanvas(
    Math.max(1, Math.round(w * bmp.width)),
    Math.max(1, Math.round(h * bmp.height)),
  )
  const ctx = out.getContext('2d')!
  ctx.drawImage(
    bmp,
    x * bmp.width,
    y * bmp.height,
    w * bmp.width,
    h * bmp.height,
    0,
    0,
    out.width,
    out.height,
  )
  bmp.close()
  const img=ctx.getImageData(0,0,out.width,out.height)
  const alpha=ref.cut?await neuralMask(out,img):undefined
  return mask(img,ref,alpha)
}
async function run(refs: Reference[], settings: Settings, kind: string) {
  const report = (p: number, status: string) => self.postMessage({ p, status })
  const views: Raster[] = [],
    prepared: string[] = []
  let art
  const n = settings.resolution
  const atlas = new OffscreenCanvas(n * (refs.length+1), n),
    ctx = atlas.getContext('2d')!
  for (const [i, ref] of refs.entries()) {
    if(ref.cut) report(8+Math.round(i*5/refs.length), 'Separando sujeto del fondo')
    const img = await prepare(ref)
    if (kind === 'art')
      return trace(resize(draw(trim(img)), Math.round(128 + settings.detail * 1.5)), settings.colors)
    if (kind === 'preview') return await encode(draw(img))
    if (kind === 'prepare') {
      prepared.push(await encode(draw(img)))
      continue
    }
    const tight = trim(img)
    if (!i) {
      report(24, 'Trazando contornos')
      art = trace(resize(draw(tight), Math.round(128 + settings.detail * 1.5)), settings.colors)
    }
    views.push(tight)
    const tex = resize(draw(tight), n)
    bleed(tex)
    ctx.drawImage(draw(tex), n * i, 0, n, n)
    report(37 + Math.round((23 * (i + 1)) / refs.length), 'Proyectando texturas')
  }
  if (kind === 'prepare') return prepared
  // Unknown rear/side colors use silhouette edges only, without invented eyes or faces.
  const front=views[0], rows = new Float32Array(front.height*3)
  for(let y=0;y<front.height;y++){
    const valid:number[]=[]
    for(let x=0;x<front.width;x++)if(front.data[4*(y*front.width+x)+3]>=160)valid.push(x)
    if(!valid.length){for(let c=0;c<3;c++)rows[y*3+c]=y?rows[(y-1)*3+c]:100;continue}
    const edge = Math.max(1,Math.floor(valid.length*.075)), points=[...valid.slice(0,edge),...valid.slice(-edge)]
    for(let c=0;c<3;c++)rows[y*3+c]=points.reduce((sum,x)=>sum+front.data[4*(y*front.width+x)+c],0)/points.length
  }
  const unknown=ctx.createImageData(n,n)
  for(let y=0;y<n;y++){
    const row=Math.min(front.height-1,Math.floor(y*front.height/n))
    const color=[0,0,0,255]
    for(let c=0;c<3;c++){for(let k=-3;k<=3;k++){const r=Math.max(0,Math.min(front.height-1,row+k));color[c]+=rows[r*3+c]}color[c]=color[c]/7*.86+12}
    for(let x=0;x<n;x++)unknown.data.set(color,(y*n+x)*4)
  }
  ctx.putImageData(unknown,n*refs.length,0)
  const texture = await encode(atlas)
  report(66, 'Calculando volumen')
  const geometry = hull(views, settings)
  report(94, 'Comprobando geometría')
  return { art, mesh: { ...geometry, atlas: texture }, method: usedNeural ? (usedColor ? 'Recorte neuronal y por color · volumen por siluetas' : 'Recorte neuronal U²-NetP · volumen por siluetas') : 'Recorte por color o transparencia · volumen por siluetas' }
}
self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ result: await run(data.refs, data.settings, data.kind) })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Error de reconstrucción.' })
  } finally { segmentationWorker?.terminate(); segmentationWorker=undefined }
}
