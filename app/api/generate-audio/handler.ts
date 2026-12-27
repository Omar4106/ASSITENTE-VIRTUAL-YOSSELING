import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, getImageRateLimit, audioPromptSchema } from '@/lib/security';
import { getEnvVar } from '@/lib/env';
import { createServerFalClient, validateFalMediaUrl } from '@/lib/fal-media';
import { externalAllowed, boundedBytes } from '@/lib/media-creation-policy';
import { originalInstrumental, OriginalMood } from '@/lib/original-instrumental';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=180;
export async function POST(request:NextRequest){
 const limit=getImageRateLimit(`generate-audio:${getClientIp(request)}`);if(!limit.allowed)return NextResponse.json({success:false,error:'Demasiadas solicitudes.'},{status:429});
 let body:Record<string,unknown>;try{body=JSON.parse(new TextDecoder().decode(await boundedBytes(request,40_000)));if(!body||typeof body!=='object')throw new Error();}catch{return NextResponse.json({success:false,error:'Solicitud inválida.'},{status:400});}
 const parsed=audioPromptSchema.safeParse(body);if(!parsed.success)return NextResponse.json({success:false,error:'Describe el audio y usa una letra válida.'},{status:400});
 const {prompt,lyrics}=parsed.data;
 if(body.audioEngine==='local-instrumental'){
  const duration=body.duration??20,mood=body.mood??'energetic';
  if(lyrics||![10,20,30].includes(Number(duration))||!['energetic','calm','corporate'].includes(String(mood)))return NextResponse.json({success:false,error:'El compositor local crea música instrumental original de 10, 20 o 30 s; no sintetiza letras ni imita canciones.'},{status:400});
  // Variation derived only from text hash; never reconstruct a reference melody.
  let seed=2166136261;for(const c of prompt)seed=Math.imul(seed^c.charCodeAt(0),16777619);
  if(request.signal.aborted)return NextResponse.json({success:false,error:'Cancelado.'},{status:499});
  const audio=originalInstrumental(Number(duration) as 10|20|30,mood as OriginalMood,seed);
  return NextResponse.json({success:true,audioUrl:`data:audio/wav;base64,${audio.toString('base64')}`,provider:'local-original-instrumental',duration:Number(duration)});
 }
 // Installed FreeLLMAPI supports speech and transcription, not music generation.
 if(!externalAllowed(getEnvVar('YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA'),body.allowExternalMedia))return NextResponse.json({success:false,code:'NO_MUSIC_GATEWAY',error:'FreeLLMAPI no ofrece música generativa. Elige Instrumental original local (sin coste) o habilita y autoriza expresamente un proveedor creativo externo.'},{status:503});
 const fal=createServerFalClient();if(!fal)return NextResponse.json({success:false,error:'El proveedor creativo externo no está configurado.'},{status:503});
 // The external route remains the existing twenty-second contract, not model claims.
 try{const result=await fal.subscribe('fal-ai/ace-step',{input:{tags:`Original composition only. ${prompt}`,lyrics,duration:20,number_of_steps:27},abortSignal:AbortSignal.any([request.signal,AbortSignal.timeout(165_000)])});
 const data=result.data as {audio?:{url?:string}};const audioUrl=validateFalMediaUrl(data.audio?.url);
 if(!audioUrl)return NextResponse.json({success:false,error:'El proveedor no devolvió audio válido.'},{status:502});
 return NextResponse.json({success:true,audioUrl,provider:'fal-ace-step'});
 }catch{return NextResponse.json({success:false,error:'No se pudo generar audio; no se lanzó otro proveedor.'},{status:502});}
}
