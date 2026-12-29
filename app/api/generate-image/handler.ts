import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getClientIp, getImageRateLimit, imagePromptSchema } from '@/lib/security';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { logImagePromptMetadata, optimizeImagePrompt } from '@/lib/image-prompt';
import { imagePlan, imageMediaType, pngDimensions, safeHttpsUrl, gatewayError, boundedBytes, externalAllowed } from '@/lib/media-creation-policy';
import { getEnvVar } from '@/lib/env';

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
  // Paid/external creative providers retain the existing double consent.
  const cloudKey=process.env.VERCEL_ENV==='production' && process.env.YOSSELING_ALLOW_CLOUD_FALLBACK==='1'
    && externalAllowed(getEnvVar('YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA'),body.allowExternalMedia)
    ? getEnvVar('OPENAI_API_KEY') : undefined;
  if(!config&&!cloudKey)return NextResponse.json({success:false,code:'GATEWAY_NOT_CONFIGURED',error:'Configura FreeLLMAPI en el servidor. No se enviaron datos a un proveedor externo.'},{status:503});
  const optimized=optimizeImagePrompt(prompt.data);
  logImagePromptMetadata('generate-image',randomUUID(),optimized,plan.model);
  const deadline=Date.now()+110_000;
  try {
    let response:Response|null=null;
    const localRelay = Boolean(config?.baseUrl.includes('/api/relay/gateway/v1')) &&
      process.env.VERCEL_ENV === 'production' && process.env.YOSSELING_ALLOW_CLOUD_FALLBACK === '1';
    let provider='freellmapi',modelId=localRelay && body.quality===undefined ? 'auto' : plan.model;
    if(config) {
      try {
        response=await fetch(`${config.baseUrl}/images/generations`,{method:'POST',headers:{Authorization:`Bearer ${config.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:modelId,prompt:optimized.prompt,n:1,size:plan.size}),redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(105_000)])});
      } catch (error) {
        // Only a definitely failed connection (not a timed-out response after submission) is safe to retry.
        const cause=error instanceof Error?error.cause as {code?:string}|undefined:undefined;
        if(!cloudKey || !cause || !['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','UND_ERR_CONNECT_TIMEOUT'].includes(cause.code||''))throw error;
      }
    }
    // A definitive model rate rejection means generation did not start. The owner
    // authorized automatic routing within FreeLLMAPI; retry once, never on ambiguous failures.
    if (config && localRelay && response?.status===429 && modelId!=='auto' && !request.signal.aborted && deadline-Date.now()>15_000) {
      void response.body?.cancel().catch(()=>undefined);
      modelId='auto';
      response=await fetch(`${config.baseUrl}/images/generations`,{method:'POST',headers:{Authorization:`Bearer ${config.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:modelId,prompt:optimized.prompt,n:1,size:plan.size,response_format:'b64_json'}),redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(Math.min(95_000,Math.max(1000,deadline-Date.now())))])});
    }
    // Only explicit upstream unavailability: never retry after an unknown/timeout, successful request, auth or rate-limit rejection.
    if ((!response || [404,502,503,530].includes(response.status)) && cloudKey && !request.signal.aborted && deadline-Date.now()>15_000) {
      void response?.body?.cancel().catch(()=>undefined);
      provider='openai'; modelId='gpt-image-1';
      response=await fetch('https://api.openai.com/v1/images/generations',{
        method:'POST', headers:{Authorization:`Bearer ${cloudKey}`,'Content-Type':'application/json'},
        body:JSON.stringify({model:modelId,prompt:optimized.prompt,n:1,size:plan.aspectRatio==='1:1'?'1024x1024':plan.aspectRatio==='9:16'?'1024x1536':'1536x1024',quality:plan.quality==='fast'?'low':'medium'}),
        redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(Math.min(95_000, Math.max(1000,deadline-Date.now())))]),
      });
    }
    if(!response)return NextResponse.json({success:false,code:'GATEWAY_NOT_CONFIGURED',error:'No hay proveedor de imágenes configurado.'},{status:503});
    if(!response.ok){void response.body?.cancel().catch(()=>undefined);if(provider==='openai')return NextResponse.json({success:false,code:'CLOUD_IMAGE_UNAVAILABLE',error:'El proveedor de imágenes de respaldo no está disponible.'},{status:response.status===429?429:503}); const e=gatewayError(response.status,'imagen');return NextResponse.json({success:false,code:e.code,error:e.error},{status:e.status});}
    const json=JSON.parse(new TextDecoder().decode(await boundedBytes(response,12_000_000))) as {data?:Array<{b64_json?:string;url?:string}>;model?:string;provider?:string};
    const item=json.data?.[0];
    let imageUrl:string|null=null, dimensions:{width:number;height:number}|undefined;
    if(typeof item?.b64_json==='string' && /^[A-Za-z0-9+/]+={0,2}$/.test(item.b64_json) && item.b64_json.length<=10_700_000){
      const data=Buffer.from(item.b64_json,'base64');const type=imageMediaType(data);
      if(type){imageUrl=`data:${type};base64,${data.toString('base64')}`;dimensions=pngDimensions(data);}
    }else if(item?.url)imageUrl=safeHttpsUrl(item.url);
    if(!imageUrl)return NextResponse.json({success:false,code:'INVALID_MEDIA',error:'La pasarela no devolvió una imagen válida.'},{status:502});
    const model=typeof json.model==='string'?json.model:modelId;
    return NextResponse.json({success:true,imageUrl,provider,model,upstream:typeof json.provider==='string'?json.provider:undefined,requestedWidth:plan.width,requestedHeight:plan.height,...dimensions,
      warning:dimensions&&(dimensions.width!==plan.width||dimensions.height!==plan.height)?'El proveedor devolvió otras dimensiones.':undefined});
  } catch {
    return NextResponse.json({success:false,code:request.signal.aborted?'CANCELLED':'GATEWAY_FAILURE',error:request.signal.aborted?'Solicitud cancelada.':'El servicio de imágenes no respondió a tiempo o devolvió un resultado inválido.'},{status:request.signal.aborted?499:503});
  }
}
