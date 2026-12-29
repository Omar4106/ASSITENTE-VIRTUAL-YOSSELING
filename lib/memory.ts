import type { MemoryItem, MemoryCategory, MemoryImportance, MemoryType, AdaptiveProfile } from '@/types';

export interface DetectedMemory {
  title: string;
  content: string;
  category: MemoryCategory;
  type: MemoryType;
  importance: MemoryImportance;
  tags: string[];
}

const CATEGORY_KEYWORDS: [MemoryCategory, string[]][] = [
  ['personal',     ['me llamo', 'mi nombre es', 'tengo ... años', 'soy de', 'vivo en', 'nací en', 'cumpleaños']],
  ['trabajo',      ['trabajo en', 'mi trabajo', 'mi empresa', 'mi jefe', 'mi cargo', 'soy ... en']],
  ['estudios',     ['estudio', 'universidad', 'carrera', 'examen', 'tarea', 'curso', 'escuela']],
  ['familia',      ['mi esposa', 'mi esposo', 'mi pareja', 'mi hijo', 'mi hija', 'mi madre', 'mi padre', 'mi hermano', 'mi hermana']],
  ['mascotas',     ['mi perro', 'mi gato', 'mi mascota', 'mi conejo', 'mi tortuga']],
  ['preferencias', ['me gusta', 'no me gusta', 'prefiero', 'odio', 'amo', 'mi favorito', 'mi favorita', 'detesto', 'disfruto']],
  ['proyectos',    ['estoy construyendo', 'estoy desarrollando', 'mi proyecto', 'estoy creando', 'estoy trabajando en']],
  ['objetivos',    ['mi meta', 'mi objetivo', 'quiero aprender', 'planeo', 'aspiración']],
  ['hobbies',      ['mi hobby', 'juego', 'toco', 'instrumento', 'pintar', 'leer', 'cocinar', 'viajar', 'fotografía']],
];

const MEMORY_PATTERNS: Array<[RegExp, string]> = [
  [/^(?:prefiero|mi horario es|mi rutina es|mi contacto es|mi proyecto es|recuerda que|mi documento es|tengo pendiente|llámame)\s+([^\n]{2,180})/i, 'preferencias'],
  [/(?:mi nombre es|me llamo)\s+([^\.,;!\?\n]{2,40})/i, 'nombre'],
  [/tengo\s+(\d{1,3})\s+años/i, 'edad'],
  [/(?:vivo en|soy de|nací en)\s+([^\.,;!\?\n]{2,40})/i, 'lugar'],
  [/trabajo en\s+([^\.,;!\?\n]{2,40})/i, 'trabajo'],
  [/(?:estudio|estudio en)\s+([^\.,;!\?\n]{2,40})/i, 'estudios'],
  [/(?:mi perro|mi gato|mi mascota)\s+(?:se llama|es)\s+([^\.,;!\?\n]{2,40})/i, 'mascota'],
  [/(?:me gusta(?:n)?|amo)\s+(?:el|la|los|las|mucho)?\s*([^\.,;!\?\n]{2,40})/i, 'gusto'],
  [/(?:no me gusta(?:n)?|odio|detesto)\s+([^\.,;!\?\n]{2,40})/i, 'disgusto'],
  [/(?:mi meta|mi objetivo)\s+(?:es|para)\s+([^\.,;!\?\n]{2,60})/i, 'objetivo'],
  [/(?:estoy trabajando en|estoy construyendo|estoy desarrollando)\s+([^\.,;!\?\n]{2,60})/i, 'proyecto'],
  [/(?:mi esposa|mi esposo|mi pareja|mi novio|mi novia)\s+(?:se llama|es)\s+([^\.,;!\?\n]{2,40})/i, 'pareja'],
  [/(?:mi hijo|mi hija|mi madre|mi padre|mi hermano|mi hermana)\s+(?:se llama|es)\s+([^\.,;!\?\n]{2,40})/i, 'familia'],
];

function inferCategory(text: string): MemoryCategory {
  const lower = text.toLowerCase();
  for (const [cat, kws] of CATEGORY_KEYWORDS) {
    if (kws.some(kw => lower.includes(kw.replace('...', '')))) return cat;
  }
  return 'otros';
}

function inferImportance(text: string): MemoryImportance {
  const lower = text.toLowerCase();
  const highKw = ['alergia', 'alérgico', 'medicamento', 'condición médica', 'urgente', 'crítico'];
  const lowKw  = ['quizás', 'tal vez', 'a veces', 'ocasionalmente'];
  if (highKw.some(k => lower.includes(k))) return 'high';
  if (lowKw.some(k => lower.includes(k))) return 'low';
  return 'medium';
}

function inferType(text: string): MemoryType {
  const lower = text.toLowerCase();
  const temporalKw = ['hoy', 'mañana', 'esta semana', 'este mes', 'temporalmente', 'por ahora', 'próximo'];
  const prefKw = ['me gusta', 'no me gusta', 'prefiero', 'odio', 'favorito'];
  if (temporalKw.some(k => lower.includes(k))) return 'temporal';
  if (prefKw.some(k => lower.includes(k))) return 'preference';
  return 'persistent';
}

export function detectMemory(text: string, existing: MemoryItem[]): DetectedMemory[] {
  const results: DetectedMemory[] = [];
  if (text.length > 800 || /https?:|contrase[ñn]a|clave|password|token|api[_ -]?key|secreto|tarjeta|no (?:guardes|recuerdes)|\b\d{12,}\b/i.test(text)) return results;
  const seen = new Set<string>();

  for (const [pattern] of MEMORY_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    const fullMatch = match[0].trim();
    const key = fullMatch.toLowerCase().slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    // Skip if already stored
    if (existing.some(m =>
      m.content.toLowerCase().includes((match[1] ?? '').trim().toLowerCase()) &&
      (match[1] ?? '').trim().length > 3
    )) continue;

    const title = fullMatch.length > 55 ? fullMatch.slice(0, 52) + '...' : fullMatch;
    results.push({
      title,
      content: fullMatch,
      category: inferCategory(fullMatch),
      type: inferType(fullMatch),
      importance: inferImportance(fullMatch),
      tags: CATEGORY_KEYWORDS
        .filter(([, kws]) => kws.some(kw => fullMatch.toLowerCase().includes(kw.replace('...', ''))))
        .map(([cat]) => cat),
    });
  }
  return results;
}

export function isDuplicate(item: MemoryItem, existing: MemoryItem[]): boolean {
  return existing.some(m =>
    m.title.toLowerCase() === item.title.toLowerCase() ||
    (m.content.toLowerCase() === item.content.toLowerCase() && m.content.length > 3)
  );
}

export function createMemoryItem(d: DetectedMemory, source: 'auto' | 'manual' = 'auto'): MemoryItem {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    title: d.title,
    content: d.content,
    category: d.category,
    type: d.type,
    importance: d.importance,
    tags: d.tags,
    source,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function buildMemoryContext(memory: MemoryItem[], prompt = '', scope: {cloud?: boolean;workspaceId?: string} = {}): string {
  const tokens = (s: string) => new Set(s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]{4,}/g));
  const words = tokens(prompt);
  const now = Date.now();
  const scored = memory.flatMap(m => {
    if (m.localOnly && scope.cloud !== false) return [];
    if (m.workspaceId && m.workspaceId !== scope.workspaceId) return [];
    const age = Math.max(0, (now - m.updatedAt) / 86400000);
    if (m.type === 'temporal' && age > 7) return [];
    const hits = [...tokens([m.title, m.content, ...(Array.isArray(m.tags) ? m.tags : [])].join(' '))].filter(w => words.has(w)).length;
    if (!hits && !m.workspaceId && m.type !== 'preference' && m.importance !== 'high') return [];
    return [{ m, score: (m.workspaceId ? 6 : 0) + hits * 5 + (m.importance === 'high' ? 2 : 0) + 1 / (1 + age) }];
  }).sort((a,b) => b.score - a.score);
  const seen = new Set<string>();
  return scored.filter(({m}) => {
    const key = m.content.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12).map(({m}) => '- ' + m.title + ': ' + m.content.slice(0, 650)).join('\n').slice(0, 3500);
}

export function exportMemory(memory: MemoryItem[], format: 'json' | 'txt' | 'md'): string {
  if (format === 'json') return JSON.stringify(memory, null, 2);
  if (format === 'md') {
    return `# Memorias de Yosseling\n\n` + memory.map(m =>
      `### ${m.title}\n- **Categoría:** ${m.category}\n- **Importancia:** ${m.importance}\n- **Tipo:** ${m.type}\n- **Contenido:** ${m.content}\n`
    ).join('\n');
  }
  return memory.map(m => `[${m.category}] ${m.title}: ${m.content}`).join('\n');
}

export function parseMemoryImport(json: string): Partial<MemoryItem>[] {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((i: unknown): i is Partial<MemoryItem> =>
      typeof i === 'object' && i !== null && ('title' in i || 'content' in i)
    );
  } catch { return []; }
}

const TOPIC_KEYWORDS: [string, string[]][] = [
  ['programación',    ['código', 'programar', 'python', 'javascript', 'typescript', 'react', 'bug', 'debug', 'api', 'función', 'clase']],
  ['diseño',          ['diseño', 'ui', 'ux', 'css', 'figma', 'layout', 'color', 'tipografía']],
  ['negocios',        ['empresa', 'marketing', 'ventas', 'cliente', 'estrategia', 'negocio', 'startu']],
  ['educación',       ['estudiar', 'examen', 'tarea', 'universidad', 'curso', 'aprender', 'investigaci']],
  ['salud',           ['salud', 'ejercicio', 'dieta', 'nutrici', 'médico', 'doctor']],
  ['tecnología',      ['ia', 'tecnolog', 'software', 'hardware', 'data', 'cloud', 'server']],
  ['creatividad',     ['música', 'arte', 'escribir', 'historia', 'poema', 'canción', 'dibujo']],
  ['finanzas',        ['dinero', 'inversi', 'finanza', 'banco', 'presupuesto', 'ahorro']],
];

export function detectTopics(text: string): string[] {
  const lower = text.toLowerCase();
  return TOPIC_KEYWORDS
    .filter(([, kws]) => kws.some(kw => lower.includes(kw)))
    .map(([topic]) => topic);
}

export function detectFormality(text: string): 'casual' | 'formal' | 'mixed' {
  const lower = text.toLowerCase();
  const formalMarkers = ['estimado', 'le agradezco', 'podría', 'gustaría', 'agradecería'];
  const casualMarkers = ['dale', 'che', 'bro', 'tío', 'oye', 'jaja', 'jaja', 'qué tal', 'va'];
  const hasFormal = formalMarkers.some(m => lower.includes(m));
  const hasCasual = casualMarkers.some(m => lower.includes(m));
  if (hasFormal && hasCasual) return 'mixed';
  if (hasFormal) return 'formal';
  return 'casual';
}

export function detectResponseStyle(text: string): 'concise' | 'detailed' | 'balanced' {
  const words = text.trim().split(/\s+/).length;
  if (words < 8) return 'concise';
  if (words > 50) return 'detailed';
  return 'balanced';
}

export function updateAdaptiveProfile(
  profile: AdaptiveProfile,
  userText: string,
): AdaptiveProfile {
  const newTopics = detectTopics(userText);
  const topicSet = new Set([...profile.frequentTopics, ...newTopics]);
  const frequentTopics = Array.from(topicSet).slice(0, 10);

  const formality = detectFormality(userText);
  const style = detectResponseStyle(userText);

  const formalityScores: Record<string, number> = { casual: 0, formal: 0, mixed: 0 };
  formalityScores[profile.languageFormality]++;
  formalityScores[formality]++;
  const bestFormality = (Object.entries(formalityScores).sort((a, b) => b[1] - a[1])[0][0]) as AdaptiveProfile['languageFormality'];

  return {
    ...profile,
    frequentTopics,
    languageFormality: bestFormality,
    responseStyle: profile.interactionCount < 5 ? style : profile.responseStyle,
    interactionCount: profile.interactionCount + 1,
    lastUpdated: Date.now(),
  };
}
