import type { AttachedFile } from '@/types';
import { originals } from './visual-project';

export function canvasPhotoIntent(content: string, hasImages: boolean): 1|2|null {
  if(!hasImages) return null;
  const text=content.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
  // Require a concrete action, not an informational question or a negated request.
  if(/\b(no (?:quiero|hagas|generes|crees|conviertas)|como funciona|que es|explicame|que diferencia)\b/.test(text)) return null;
  if(!/\b(?:gener\w*|crea\w*|convert\w*|conviert\w*|transform\w*|haz\w*|hac\w*|model\w*|pas\w*|quiero)\b/.test(text)) return null;
  if(/\b(?:3\s*d|tridimensional|glb|gltf|obj|tres dimensiones)\b/.test(text))return 2;
  if(/\b(?:2\s*d|bidimensional|vectorial|svg|dos dimensiones)\b/.test(text))return 1;
  return null;
}
export async function canvasFiles(files: AttachedFile[]):Promise<File[]> {
  const images=files.filter(f=>/^image\/(png|jpeg|webp)$/i.test(f.type));
  if(images.length>4)throw Error('Adjunta hasta cuatro vistas del mismo sujeto para el modelado.');
  return Promise.all(images.map(async f=>{
    const original=originals.get(f);
    if(original && /^image\/(png|jpeg|webp)$/i.test(original.type))return original;
    if(!f.dataUrl || !/^data:image\/(png|jpeg|webp);base64,/i.test(f.dataUrl))throw Error('No se pudo leer la foto. Vuelve a adjuntarla.');
    const blob=await (await fetch(f.dataUrl)).blob();
    return new File([blob],f.name,{type:blob.type});
  }));
}


export type CanvasTextIntent = { view: 1|2; description: string|null };
type Turn = { role: string; content: string };
const normalized=(value:string)=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
const modelWord=/\b(?:avatar|modelo|personaje|figura|escultura|objeto|malla|modelado)\b/;
const actionWord=/\b(?:crea\w*|gener\w*|haz\w*|hac\w*|disen\w*|quiero|ayud\w*|necesito|constru\w*)\b/;
const modeOf=(text:string):1|2|null=>/\b(?:3\s*d|tridimensional|glb|gltf|obj|tres dimensiones)\b/.test(text)?2:/\b(?:2\s*d|bidimensional|vectorial|svg|dos dimensiones)\b/.test(text)?1:null;
const blocked=/\b(?:no (?:quiero|hagas|generes|crees|conviertas)|no (?:generar|crear)|como (?:funciona|crear|hacer|generar)|que es|explicame|que diferencia|documento|presentacion|pdf|excel|word|codigo|api|tutorial)\b/;
const detailed=/\b(?:soy|tengo|cabello|pelo|ojos|ropa|vestido|traje|color|estilo|piel|alto|alta|rubio|moreno|morena|lleva|con|de un|de una|de mi|de cuerpo|de color|robot|zorro|animal|gato|perro)\b/;
export function canvasTextIntent(content:string, history:Turn[]=[]):CanvasTextIntent|null {
 const text=normalized(content);
 if(!text || blocked.test(text) || /^\s*(?:como|que|cual|por que|explica|dime como)\b/.test(text))return null;
 const mode=modeOf(text);
 const direct=Boolean(mode&&modelWord.test(text)&&actionWord.test(text));
 if(direct)return {view:mode!,description:detailed.test(text)||/\b(?:de|con|estilo)\s+\w{3,}/.test(text)?content.trim():null};
 const previous=[...history].reverse().find(t=>t.role==='user');
 const lastAssistant=[...history].reverse().find(t=>t.role==='assistant');
 const pending=Boolean(previous && modeOf(normalized(previous.content)) && modelWord.test(normalized(previous.content))&&actionWord.test(normalized(previous.content))&&lastAssistant&&/\b(?:describe|cuentame|descripcion|rasgos|estilo|caracteristicas|foto de referencia)\b/.test(normalized(lastAssistant.content)));
 if(mode&&/^\s*(?:en\s+)?[23]\s*d\b/.test(text)&&detailed.test(text))return {view:mode,description:content.trim()};
 if(pending && (!actionWord.test(text)||modelWord.test(text)||/^quiero que (?:sea|tenga)\b/.test(text)) && (detailed.test(text)||mode) && text.length>=2 && !/\b(?:cambia de tema|otra cosa|recordatorio|correo|gmail|calendario)\b/.test(text)){
  const chosen=mode??modeOf(normalized(previous!.content))!;
  return {view:chosen,description:detailed.test(text)?content.trim():null};
 }
 return null;
}
export function canvasReferencePrompt(description:string):string {
 return 'Crea una sola imagen de referencia frontal para modelado. Sujeto completo, centrado, sin recortes, pose neutra, fondo liso uniforme, sin texto ni objetos adicionales. Conserva los rasgos y el estilo solicitados. Descripcion: '+description.slice(0,1500);
}
export async function generatedCanvasFile(url:string,signal:AbortSignal):Promise<File>{
 if(!/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(url)){
  const parsed=new URL(url);
  if(parsed.protocol!=='https:'||parsed.username||parsed.password)throw Error('Referencia no disponible.');
 }
 const response=await fetch(url,{signal,credentials:'omit',redirect:'error'});
 if(!response.ok)throw Error('No se pudo descargar la referencia.');
 const blob=await response.blob();
 if(!/^image\/(png|jpeg|webp)$/i.test(blob.type)||!blob.size||blob.size>12*1024*1024)throw Error('La referencia no tiene un formato compatible.');
 return new File([blob],'referencia-modelado.'+(blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1]),{type:blob.type});
}
