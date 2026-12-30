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
