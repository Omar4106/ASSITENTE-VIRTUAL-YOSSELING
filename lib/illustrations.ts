/**
 * Ilustraciones automáticas para respuestas explicativas de Yosseling.
 * Decide de forma determinista cuándo una respuesta merece una imagen y
 * construye un prompt visual limpio; MessageBubble renderiza el marcador
 * [GENERAR_IMAGEN: ...] con AutoIllustration.
 */

const VISUAL_TOPIC = /\b(?:explica|explicame|como funciona|que es|cual es la diferencia|por que ocurre|historia de|proceso|partes de|tipos de|ciclo|sistema|anatomia|planeta|animal|planta|celula|energia|clima|universo|oceano|volcan|ecosistema|fotosintesis|molecula|algoritmo|red neuronal|circuito|arquitectura|paisaje|receta|naturaleza|evolucion|gravedad|electricidad|magnetismo|ecologia|reciclaje|sistema solar|agujero negro|adn|genetica|volcan|terremoto|tsunami|huracan|fases de la luna|eclipse)\b/i;

const NOISE_PREFIX = /^(?:por favor[, ]*)?(?:puedes\s+|podrias\s+|me\s+|quiero que\s+)?(?:explicar(?:me)?|explica(?:me)?|decir(?:me)?|dime|contar(?:me)?|cuentame|hablar(?:me)?|hablame)\s+(?:sobre\s+|de\s+|acerca de\s+)?/i;

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function cleanTopic(prompt: string): string {
  return prompt
    .replace(/[¿?¡!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(NOISE_PREFIX, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

export function buildIllustrationPrompt(userPrompt: string, response: string): string {
  const topic = cleanTopic(userPrompt) || 'el tema de la conversación';
  const summary = response
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return `Clean educational illustration for a friendly Spanish-speaking assistant, about: ${topic}. ${summary}. Flat modern vector style, soft violet and cyan palette, clear composition, simple shapes, no text, no letters, no watermark, no logo.`;
}

export function maybeAppendIllustration(content: string, userPrompt: string, enabled: boolean): string {
  if (!enabled || !content || !userPrompt) return content;
  if (content.length < 300 || content.length > 6000) return content;
  if (/\[GENERAR_IMAGEN:/i.test(content)) return content;
  if (/```/.test(content) || /!\[[^\]]*\]\([^)]+\)/.test(content)) return content;
  if (/https?:\/\//i.test(content)) return content;
  if (!VISUAL_TOPIC.test(normalize(userPrompt))) return content;

  const prompt = buildIllustrationPrompt(userPrompt, content);
  const parts=content.trim().split(/\n\s*\n/);
  if(parts.length<2)return `${content.trimEnd()}\n\n[GENERAR_IMAGEN: ${prompt}]`;
  const index=parts.length>4?Math.ceil(parts.length/2):1;
  parts.splice(index,0,`[GENERAR_IMAGEN: ${prompt}]`);
  return parts.join("\n\n");
}
export type IllustratedPart = {type:"text";text:string} | {type:"image";prompt:string};
export function splitIllustratedResponse(content:string): IllustratedPart[] {
  const regex=/\[GENERAR_IMAGEN:\s*([^\]]+)\]/gi;
  const parts:IllustratedPart[]=[];
  let cursor=0,count=0;
  for(const match of content.matchAll(regex)) {
    const index=match.index??0;
    const text=content.slice(cursor,index).trim();
    if(text)parts.push({type:"text",text});
    const prompt=match[1]?.trim();
    if(prompt && count<2){parts.push({type:"image",prompt});count++;}
    cursor=index+match[0].length;
  }
  const tail=content.slice(cursor).trim();if(tail)parts.push({type:"text",text:tail});
  if(parts.length===2 && parts[0].type==="text" && parts[1].type==="image" && !/\x60\x60\x60/.test(parts[0].text)){
    const blocks=parts[0].text.split(/\n\s*\n/);
    if(blocks.length>=2){
      const index=blocks.length>4?Math.ceil(blocks.length/2):1;
      return [{type:"text",text:blocks.slice(0,index).join("\n\n")},parts[1],{type:"text",text:blocks.slice(index).join("\n\n")}];
    }
  }
  return parts;
}
export function sceneCompanionPrompts(topic:string,response:string): string[] {
  const marker=response.match(/\[GENERAR_IMAGEN:\s*([^\]]+)\]/i)?.[1]?.trim();
  const plain=response.replace(/\[GENERAR_IMAGEN:[^\]]+\]/gi,"").replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60/g,"").replace(/[#>*_]/g," ").replace(/\s+/g," ").trim();
  const base=(marker||cleanTopic(topic)||"the current subject").slice(0,220);
  const context=plain.slice(0,200);
  const styles=[
    "Wide establishing view, show the surrounding environment or overall structure, panoramic viewpoint, clear spatial relationships, cinematic natural lighting.",
    "Detailed close-up of a specific component, texture, organism or mechanism from the same topic, macro perspective, vivid contrast and entirely different composition.",
    "A complementary educational cutaway or sequence diagram showing another aspect or process, clean visual organization, alternate viewpoint, distinct colors and shapes."
  ];
  return styles.slice(0,plain.length>=1100?3:2).map((style,i)=>"Scene companion illustration "+(i+1)+": "+base+". Subject context: "+context+". "+style+" Make this a separate original illustration, not a copy of another image or the main chat illustration. No text, logos or watermarks.");
}
