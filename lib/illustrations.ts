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
  return `${content.trimEnd()}\n\n[GENERAR_IMAGEN: ${prompt}]`;
}
