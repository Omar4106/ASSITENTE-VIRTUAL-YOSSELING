// Legacy Puter route is kept for explicitly authorized external creative requests only.
// Its API token must remain server-side; never use NEXT_PUBLIC variables.
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getClientIp, getImageRateLimit, imagePromptSchema } from '@/lib/security';
import { getEnvVar } from '@/lib/env';
import { logImagePromptMetadata, optimizeImagePrompt } from '@/lib/image-prompt';
import { externalAllowed, safeHttpsUrl, boundedBytes, imageMediaType } from '@/lib/media-creation-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const PUTER_API_URL = 'https://api.puter.com/drivers/call';

export async function POST(request: NextRequest) {
  const limit = getImageRateLimit(`puter-image:${getClientIp(request)}`);
  if (!limit.allowed) return NextResponse.json({success:false,error:'Demasiadas solicitudes.'},{status:429});
  let body:Record<string,unknown>;
  try {
    body=JSON.parse(new TextDecoder().decode(await boundedBytes(request,32_000)));
    if(!body||typeof body!=='object'||Array.isArray(body))throw new Error();
  } catch { return NextResponse.json({success:false,error:'Solicitud inválida.'},{status:400}); }
  const parsed=imagePromptSchema.safeParse(body.prompt);
  if(!parsed.success)return NextResponse.json({success:false,error:'Describe la imagen solicitada.'},{status:400});
  if(!externalAllowed(getEnvVar('YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA'),body.allowExternalMedia))
    return NextResponse.json({success:false,code:'DIRECT_MEDIA_DISABLED',error:'Puter es un proveedor externo. Debe estar habilitado en el servidor y autorizado para esta solicitud.'},{status:503});
  const authToken=getEnvVar('PUTER_AUTH_TOKEN');
  if(!authToken)return NextResponse.json({success:false,error:'El proveedor externo no está configurado.'},{status:503});
  const optimized=optimizeImagePrompt(parsed.data);
  logImagePromptMetadata('puter-image',randomUUID(),optimized,'puter-api');
  try{
    const response=await fetch(PUTER_API_URL,{method:'POST',headers:{Authorization:`Bearer ${authToken}`,'Content-Type':'application/json'},body:JSON.stringify({driver:'ai',cmd:'txt2img',params:{prompt:optimized.prompt,model:'google/nano-banana-2.1',quality:'medium',width:1024,height:1024}}),redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(105_000)])});
    if(!response.ok){void response.body?.cancel().catch(()=>undefined);return NextResponse.json({success:false,error:'El proveedor externo no respondió.'},{status:502});}
    const data=JSON.parse(new TextDecoder().decode(await boundedBytes(response,12_000_000))) as {result?:{data_url?:string;url?:string;src?:string}};
    const raw=data.result?.data_url??data.result?.url??data.result?.src;
    let imageUrl=safeHttpsUrl(raw);
    const match=typeof raw==='string'?raw.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/):null;
    if(match&&match[2].length<=10_700_000){const bytes=Buffer.from(match[2],'base64');const type=imageMediaType(bytes);if(type)imageUrl=`data:${type};base64,${bytes.toString('base64')}`;}
    if(!imageUrl)return NextResponse.json({success:false,error:'El proveedor no devolvió imagen válida.'},{status:502});
    // Do not dereference provider-controlled URLs on the server.
    return NextResponse.json({success:true,imageUrl,provider:'puter-api-rest'});
  }catch{return NextResponse.json({success:false,error:'No se pudo generar la imagen externa.'},{status:503});}
}
