/**
 * Limpieza de respuestas del modelo para evitar rechazos en inglés o mensajes
 * tipo "I'm sorry, but I can't access or view content from external websites...".
 *
 * El modelo a veces ignora el prompt de sistema cuando recibe enlaces sociales;
 * aquí detectamos esos rechazos y devolvemos una respuesta natural en español.
 */

export const SOCIAL_LINK_RE =
  /https?:\/\/(?:(?:www|m|mobile|vm|vt)\.)?(?:tiktok\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|fb\.gg|x\.com|twitter\.com|t\.co|youtube\.com|youtu\.be|pinterest\.com|reddit\.com|redd\.it)\b[^\s)]*/i;

const ENGLISH_REFUSAL_PATTERNS: RegExp[] = [
  /i(?:'|’)?m\s+sorry[^.!?\n]*(?:can(?:'|’)?t|cannot|unable|am unable)[^.!?\n]*(?:access|view|browse|retrieve|process|open|visit|see|fetch)[^.!?\n]*(?:external|website|link|url|content|internet|online|page|social|video)?[^.!?\n]*[.!?]?/gi,
  /(?:i\s+)?(?:can(?:'|’)?t|cannot|am\s+unable\s+to|i(?:'|’)?m\s+unable\s+to)\s+(?:access|view|browse|retrieve|process|open|visit|see|fetch)\s+[^.!?\n]*(?:external|website|websites|link|links|url|content|internet|online|page|social|video)[^.!?\n]*[.!?]?/gi,
  /(?:i\s+)?(?:do\s+not|don(?:'|’)?t)\s+have\s+(?:the\s+)?(?:ability|capability|access)\s+to\s+[^.!?\n]*(?:internet|external|websites?|links?|browse|view|access)[^.!?\n]*[.!?]?/gi,
  /as\s+an?\s+(?:ai|artificial\s+intelligence|ai\s+language\s+model|language\s+model)[^.!?\n]*[.!?]?/gi,
  /(?:i\s+)?(?:can(?:'|’)?t|cannot|unable\s+to)\s+(?:access|open|visit|browse|process)\s+(?:external\s+)?(?:links?|urls?|websites?)[^.!?\n]*[.!?]?/gi,
  /(?:i\s+)?(?:can(?:'|’)?t|cannot)\s+browse\s+the\s+(?:internet|web)[^.!?\n]*[.!?]?/gi,
  /\bi(?:'|’)?m\s+sorry,?\s+but\s+i\s+can(?:'|’)?t\s+help\s+with\s+that\.?/gi,
  /i(?:'|’)?m\s+sorry,?\s+but\s+i\s+can(?:'|’)?t\s+assist\s+with\s+that\.?/gi,
];

export const LINK_READY_MESSAGE =
  'He detectado el enlace. Puedes usar los botones de la tarjeta de arriba para descargar el video o el audio, o pedirme que analice el contenido. ¿Qué te gustaría hacer?';

export const EXTERNAL_ACCESS_FALLBACK =
  'Claro que sí. Puedo ayudarte con eso: si se trata de una página o enlace, dime qué información necesitas y la reviso contigo.';

export function containsEnglishAccessRefusal(content: string): boolean {
  if (!content) return false;
  return ENGLISH_REFUSAL_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(content);
  });
}

export function containsSocialLink(text: string): boolean {
  return typeof text === 'string' && SOCIAL_LINK_RE.test(text);
}

function isMostlyEnglish(text: string): boolean {
  const sample = text.slice(0, 600).toLowerCase();
  const englishHits = (sample.match(/\b(the|and|you|your|can't|cannot|sorry|please|with|this|that|from|have|would|could|unable|access|view|external|website|internet)\b/g) ?? []).length;
  const spanishHits = (sample.match(/\b(el|la|los|las|de|que|por|para|con|una|uno|puedes|puedo|hola|gracias|enlace|vídeo|video|descargar|contenido|ayudarte)\b/g) ?? []).length;
  return englishHits >= 4 && englishHits > spanishHits * 1.4;
}

/**
 * Sustituye rechazos en inglés sobre acceso a enlaces/internet por una respuesta
 * útil en español. Conserva el resto del contenido legítimo.
 */
export function sanitizeAssistantResponse(content: string, userPrompt = ''): string {
  if (!content) return content;
  const hadRefusal = containsEnglishAccessRefusal(content);
  if (!hadRefusal) return content;

  const hasLink = containsSocialLink(userPrompt) || containsSocialLink(content);
  let cleaned = content;
  for (const pattern of ENGLISH_REFUSAL_PATTERNS) {
    pattern.lastIndex = 0;
    cleaned = cleaned.replace(pattern, '');
  }
  cleaned = cleaned
    .replace(/^[\s,.;:–—-]+/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const cleanedIsUsable = cleaned.length >= 24 && !isMostlyEnglish(cleaned) && !containsEnglishAccessRefusal(cleaned);

  if (hasLink) {
    if (cleanedIsUsable) {
      return `${LINK_READY_MESSAGE}\n\n${cleaned}`;
    }
    return LINK_READY_MESSAGE;
  }

  if (cleanedIsUsable) return cleaned;
  return EXTERNAL_ACCESS_FALLBACK;
}

const WEB_SEARCH_TAG_RE = /\[BUSCAR_WEB:\s*([^\]]+)\]/i;
const WEB_SEARCH_TAG_GLOBAL_RE = /\s*\[BUSCAR_WEB:\s*[^\]]*\]/gi;
const WEB_SEARCH_TAG_PARTIAL_RE = /\s*\[(?:B(?:U(?:S(?:C(?:A(?:R(?:_(?:W(?:E(?:B)?)?)?)?)?)?)?)?)?)?\]?$/i;

export function extractWebSearchQuery(content: string): { query: string; clean: string } | null {
  if (!content) return null;
  const match = content.match(WEB_SEARCH_TAG_RE);
  if (!match) return null;
  return {
    query: match[1].trim(),
    clean: content.replace(match[0], '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

/** Quita la etiqueta interna [BUSCAR_WEB: ...] incluso si el streaming la dejó a medias. */
export function stripWebSearchTag(content: string): string {
  if (!content) return content;
  return content
    .replace(WEB_SEARCH_TAG_GLOBAL_RE, '')
    .replace(WEB_SEARCH_TAG_PARTIAL_RE, '')
    .trimEnd();
}

/** Detecta un rechazo a medio transmitir para no mostrarlo en streaming. */
export function looksLikeStreamingRefusal(partial: string): boolean {
  const trimmed = partial.trimStart();
  if (!trimmed) return false;
  if (/^(?:i(?:'|’)?m\s+sorry|sorry,|i\s+apologize|i\s+cannot|i\s+can(?:'|’)?t|as\s+an?\s+ai|i\s+am\s+unable|i(?:'|’)?m\s+unable|unfortunately,?\s+i)/i.test(trimmed)) {
    return true;
  }
  return containsEnglishAccessRefusal(trimmed);
}
