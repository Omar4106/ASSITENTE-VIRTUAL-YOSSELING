import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getClientIp, getImageRateLimit, imagePromptSchema } from '@/lib/security';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { logImagePromptMetadata, optimizeImagePrompt } from '@/lib/image-prompt';
import { imagePlan, imageMediaType, pngDimensions, safeHttpsUrl, gatewayError, boundedBytes } from '@/lib/media-creation-policy';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;
export async function POST(request:NextRequest) {
  const limit=getImageRateLimit(`image:${getClientIp(request)}`);
  if(!limit.allowed) return NextResponse.json({success:false,error:'Demasiadas imágenes; espera un momento.'},{status:429,headers:{'Retry-After':String(Math.max(1,Math.ceil((limit.resetAt-Date.now())/1000)))}});
  let body:Record<string,unknown>;
  try { const v=JSON.parse(new TextDecoder().decode(await boundedBytes(request,32_000))); if(!v||typeof v!=='object'||Array.isArray(v))throw new Error();body=v; }
  catch {return NextResponse.json({success:false,error:'Solicitud inválida o demasiado grande.'},{status:400});}
  const prompt=imagePromptSchema.safeParse(body.prompt);
  const plan=imagePlan(body.quality,body.aspectRatio);
  if(!prompt.success||!plan)return NextResponse.json({success:false,error:'Describe la imagen y elige un formato/calidad válidos.'},{status:400});
  const config=getFreeLlmApiConfig();
  if(!config)return NextResponse.json({success:false,code:'GATEWAY_NOT_CONFIGURED',error:'Configura FreeLLMAPI en el servidor. No se enviaron datos a un proveedor externo.'},{status:503});
  const optimized=optimizeImagePrompt(prompt.data);
  logImagePromptMetadata('generate-image',randomUUID(),optimized,plan.model);
  try {
    const response=await fetch(`${config.baseUrl}/images/generations`,{method:'POST',headers:{Authorization:`Bearer ${config.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:plan.model,prompt:optimized.prompt,n:1,size:plan.size}),redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(105_000)])});
    if(!response.ok){const e=gatewayError(response.status,'imagen');void response.body?.cancel().catch(()=>undefined);return NextResponse.json({success:false,code:e.code,error:e.error},{status:e.status});}
    const json=JSON.parse(new TextDecoder().decode(await boundedBytes(response,12_000_000))) as {data?:Array<{b64_json?:string;url?:string}>;model?:string;provider?:string};
    const item=json.data?.[0];
    let imageUrl:string|null=null, dimensions:{width:number;height:number}|undefined;
    if(typeof item?.b64_json==='string' && /^[A-Za-z0-9+/]+={0,2}$/.test(item.b64_json) && item.b64_json.length<=10_700_000){
      const data=Buffer.from(item.b64_json,'base64');const type=imageMediaType(data);
      if(type){imageUrl=`data:${type};base64,${data.toString('base64')}`;dimensions=pngDimensions(data);}
    }else if(item?.url)imageUrl=safeHttpsUrl(item.url);
    if(!imageUrl)return NextResponse.json({success:false,code:'INVALID_MEDIA',error:'La pasarela no devolvió una imagen válida.'},{status:502});
    const model=typeof json.model==='string'?json.model:plan.model;
    return NextResponse.json({success:true,imageUrl,provider:'freellmapi',model,upstream:typeof json.provider==='string'?json.provider:undefined,requestedWidth:plan.width,requestedHeight:plan.height,...dimensions,
      warning:dimensions&&(dimensions.width!==plan.width||dimensions.height!==plan.height)?'El proveedor devolvió otras dimensiones.':undefined});
  } catch {
    return NextResponse.json({success:false,code:request.signal.aborted?'CANCELLED':'GATEWAY_FAILURE',error:request.signal.aborted?'Solicitud cancelada.':'FreeLLMAPI no respondió a tiempo o devolvió una imagen inválida. No se lanzó otro proveedor.'},{status:request.signal.aborted?499:503});
  }
}
