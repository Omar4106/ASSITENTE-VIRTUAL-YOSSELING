import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, getImageRateLimit, videoPromptSchema } from '@/lib/security';
import { getEnvVar } from '@/lib/env';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { createServerFalClient, parseImageDataUrl, validateFalMediaUrl } from '@/lib/fal-media';
import { boundedBytes, externalAllowed, gatewayError, isMp4, supportedGatewayVideo, VIDEO_MODEL } from '@/lib/media-creation-policy';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=300;
export async function POST(request:NextRequest){
 const limit=getImageRateLimit(`generate-video:${getClientIp(request)}`);if(!limit.allowed)return NextResponse.json({success:false,error:'Demasiadas solicitudes de video.'},{status:429});
 let body:Record<string,unknown>;try{body=JSON.parse(new TextDecoder().decode(await boundedBytes(request,4_200_000)));if(!body||typeof body!=='object')throw new Error();}catch{return NextResponse.json({success:false,error:'Solicitud inválida o imagen demasiado grande.'},{status:400});}
 const parsed=videoPromptSchema.safeParse(body);if(!parsed.success)return NextResponse.json({success:false,error:'Describe el video (3 a 1000 caracteres).'}, {status:400});
 const prompt=parsed.data.prompt, raw=parsed.data.imageDataUrl;const reference=raw?parseImageDataUrl(raw):null;
 if(raw&&!reference)return NextResponse.json({success:false,error:'Referencia inválida; usa PNG, JPEG o WebP.'},{status:400});
 const duration=body.duration??5,aspect=body.aspectRatio??'16:9';
 const gateway=getFreeLlmApiConfig();
 if(getEnvVar('FREELLMAPI_VIDEO_ENABLED')==='1' && gateway && supportedGatewayVideo(duration,aspect,!!reference,body.includeAudio===true)){
  // This gate must remain off until an actual upstream has been verified by the operator.
  try{
   const r=await fetch(`${gateway.baseUrl}/videos/generations`,{method:'POST',headers:{Authorization:`Bearer ${gateway.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:VIDEO_MODEL,prompt,duration,aspect_ratio:aspect,audio:false}),signal:AbortSignal.any([request.signal,AbortSignal.timeout(280_000)]),redirect:'error'});
   if(!r.ok){const e=gatewayError(r.status,'video');void r.body?.cancel().catch(()=>undefined);return NextResponse.json({success:false,code:e.code,error:e.error},{status:e.status});}
   const bytes=await boundedBytes(r,3_000_000);
   if(!isMp4(bytes))return NextResponse.json({success:false,error:'La pasarela no devolvió un MP4 reconocido.'},{status:502});
   return NextResponse.json({success:true,provider:'freellmapi',model:VIDEO_MODEL,videoUrl:`data:video/mp4;base64,${Buffer.from(bytes).toString('base64')}`});
  }catch(e){return NextResponse.json({success:false,error:e instanceof Error&&e.message==='MEDIA_TOO_LARGE'?'El clip llegó, pero supera el límite de almacenamiento. No se inició otro trabajo.':'No se completó el video de la pasarela. No se inició otro trabajo automáticamente.'},{status:503});}
 }
 if(!externalAllowed(getEnvVar('YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA'),body.allowExternalMedia))return NextResponse.json({success:false,code:'VIDEO_NOT_CONFIGURED',error:'No hay un proveedor de video activo en FreeLLMAPI. El adaptador instalado solo admite 5 s, texto a video, horizontal, sin audio. Para otras opciones configura y autoriza un proveedor externo compatible.'},{status:503});
 // Preserve the existing Fal WAN baseline, with its actual fixed resolution and time.
 if(duration!==5||aspect!=='16:9'||body.includeAudio===true)return NextResponse.json({success:false,error:'Este adaptador externo conserva el clip base de aproximadamente 5 s; no admite las opciones solicitadas.'},{status:400});
 const fal=createServerFalClient();if(!fal)return NextResponse.json({success:false,error:'Proveedor externo de video no configurado.'},{status:503});
 try {
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(285_000)]);
  const result=reference?await fal.subscribe('fal-ai/wan-i2v',{input:{prompt,image_url:reference,aspect_ratio:'auto',resolution:'480p',num_frames:81,frames_per_second:16,enable_safety_checker:true},abortSignal:signal}):await fal.subscribe('fal-ai/wan-t2v',{input:{prompt,resolution:'480p',num_frames:81,frames_per_second:16,enable_safety_checker:true},abortSignal:signal});
  const videoUrl=validateFalMediaUrl((result.data as {video?:{url?:string}}).video?.url);
  if(!videoUrl)return NextResponse.json({success:false,error:'No se devolvió un video válido.'},{status:502});
  return NextResponse.json({success:true,videoUrl,provider:reference?'fal-wan-i2v':'fal-wan-t2v',resolution:'480p'});
 }catch{return NextResponse.json({success:false,error:'No se pudo generar el video; no se inició otro trabajo.'},{status:502});}
}
