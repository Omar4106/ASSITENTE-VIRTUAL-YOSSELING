/**
 * Strip Markdown / markup so TTS does not read symbols aloud (*, #, `, etc.).
 */
export function sanitizeForSpeech(raw: string): string {
  let text = raw;

  text = text.replace(/```[\s\S]*?```/g, ' bloque de código. ');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, ' imagen. ');
  text = text.replace(/\[([^\]]*)\]\([^)]+\)/g, '$1');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');
  text = text.replace(/^\s*>\s+/gm, '');
  text = text.replace(/\|/g, ' ');
  text = text.replace(/[*_~#`]/g, '');
  text = text.replace(/ GENERAR_IMAGEN:[^\]]+\]/gi, '');
  text = text.replace(/\[GENERAR_IMAGEN:[^\]]*\]/gi, '');
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.replace(/<\/?[^>]+>/g, ' ');
  text = text.replace(/(https?:\/\/[^\s]+)/g, 'enlace.');
  text = text.replace(/\n{3,}/g, '. ');
  text = text.replace(/\n/g, '. ');
  text = text.replace(/\.{2,}/g, '. ');
  text = text.replace(/,\s*,/g, ', ');
  text = text.replace(/\s+/g, ' ');
  text = text.replace(/\s+([.,;:!?])/g, '$1');
  text = text.trim();
  if (text && !/[.!?]$/.test(text)) text += '.';
  return text;
}
