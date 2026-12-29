import type { Chat, WorkspaceFile } from '@/types';

export type ContextTheme = 'learning' | 'project' | 'organization' | 'general' | 'empty';
export type ContextTurn = { question: string; answer: string; key: string };
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function currentContextTurn(chat?: Chat | null): ContextTurn {
  const messages = chat?.messages || [];
  const index = messages.findLastIndex(message => message.role === 'user');
  const question = index >= 0 ? messages[index] : undefined;
  const answer = messages.slice(index + 1).filter(message => message.role === 'assistant' && !message.isStreaming).at(-1);
  return { question: question?.content.trim() || '', answer: answer?.content.trim() || '', key: (chat?.id || '') + ':' + (question?.id || '') };
}

function classify(value: string): ContextTheme | null {
  const text = normalize(value);
  if (/\b(organiza(?:r|me)?|agenda|calendario|horario|cronograma|recordatorio|pendientes|lista de tareas|plan (?:semanal|diario|de trabajo)|rutina|mi semana|mi dia|planifica(?:r|me)?|itinerario|plan de estudios)\b/.test(text)) return 'organization';
  if (/\b(pagina web|sitio web|web|html|css|javascript|typescript|python|programa(?:r|cion|me)?|codigo|repositorio|github|canvas|aplicacion|proyecto|debug|compilar|script|bug|frontend|backend)\b/.test(text)) return 'project';
  if (/\b(explic(?:a|ame|ar)|aprend(?:er|izaje|o)|estudi(?:ar|o|a)|que es|qu[e] son|como funciona|ensena(?:me)?|cuentame|hablame|concepto|definicion|historia de|sistema solar|biologia|matematicas|fisica|quimica|geografia|ejercicios|examen|quiz)\b/.test(text)) return 'learning';
  return null;
}

export function contextualTheme(turn: ContextTurn, hasProject: boolean): ContextTheme {
  if (!turn.question && !turn.answer) return 'empty';
  const question = classify(turn.question);
  if (question) return question;
  // Short references to an existing file belong to its project, but unrelated new questions do not.
  if (hasProject && /^(ahora|hazlo|mejora|revisa|descarga|corrige|continua|sigue|edita|modifica)\b/i.test(normalize(turn.question))) return 'project';
  const answer = classify(turn.answer.slice(0, 1500));
  return answer || 'general';
}

export function cleanContextText(value: string): string {
  return value.replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60/g, '')
    .replace(/\[GENERAR_(?:IMAGEN|DIAGRAMA|FICHA|TABLA):[^\]]*\]/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_~`]/g, '').trim();
}
const shorten = (value: string, max: number) => value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value;
export function contextTopic(question: string) {
  return shorten(cleanContextText(question).replace(/^(?:por favor[, ]*)?(?:explicame|explícame|explica|hablame|háblame|cuentame|cuéntame|dime|que es|qué es|como funciona|cómo funciona)\s+(?:sobre\s+)?/i, '').replace(/[?¿!¡]+$/u, '').replace(/\s+/g, ' ').trim(), 85);
}

function sentences(value: string) {
  return cleanContextText(value).split(/\n+|(?<=[.!?])\s+/).map(line => line.replace(/^\s*(?:#{1,6}\s+|[-•]\s+|\d+[.)]\s+)/, '').trim())
    .filter(line => line.length >= 20 && line.length <= 550 && !/^https?:/.test(line) && !/^[|:-]+$/.test(line));
}
export type Concept = { label: string; detail: string };
export function extractConcepts(answer: string): Concept[] {
  const clean = cleanContextText(answer), lines = clean.split('\n');
  const concepts: Concept[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim(), heading = line.match(/^#{1,6}\s+(.+)/);
    const bullet = line.match(/^\s*(?:[-•]|\d+[.)])\s+(.+)/)?.[1] || line;
    const pair = bullet.match(/^([^:]{3,65}):\s+(.{8,})/);
    const label = heading?.[1]?.trim() || pair?.[1]?.trim();
    if (!label) continue;
    const detail = pair?.[2] || lines.slice(i+1).find(next => next.trim() && !/^#/.test(next.trim()))?.trim();
    if (detail && !concepts.some(c => normalize(c.label) === normalize(label))) concepts.push({ label: shorten(label, 65), detail: shorten(detail.replace(/^[-•]\s*/, ''), 180) });
    if (concepts.length >= 5) break;
  }
  if (concepts.length >= 2) return concepts;
  return sentences(answer).slice(0, 5).map(line => {
    const words = line.split(/\s+/); return { label: shorten(words.slice(0,4).join(' '), 45), detail: shorten(line, 180) };
  });
}

export type QuizQuestion = { prompt: string; choices: string[]; answer: string; source: string };
const skipWords = new Set(['tambien','porque','cuando','aunque','durante','mediante','existen','algunos','algunas','siempre','muchos','muchas','pueden','permite','debido','diferentes','general','importante','principales','proceso','ejemplo','significa','utiliza','utilizado','conjunto','manera','consiste','sobre','estos','estas','entre','parte']);
function keywords(value: string) {
  return [...new Map((value.match(/[\p{L}]{5,}/gu) || []).filter(word => !skipWords.has(normalize(word))).map(word => [normalize(word),word])).values()];
}
/** Source-based fill-in-the-blank questions. No invented factual answers. */
export function createSourceQuiz(answer: string): QuizQuestion[] {
  const source = sentences(answer);
  const options = keywords(source.join(' '));
  if (options.length < 4) return [];
  const used = new Set<string>();
  const result: QuizQuestion[] = [];
  for (const sentence of source) {
    const tokens = keywords(sentence).sort((a,b) => b.length-a.length);
    const word = tokens.find(token => !used.has(normalize(token)) && options.filter(other => normalize(other) !== normalize(token)).length >= 3);
    if (!word) continue;
    const position = sentence.indexOf(word);
    if (position < 0) continue;
    const other = options.filter(option => normalize(option) !== normalize(word) && !normalize(sentence).includes(normalize(option))).slice(0, 3);
    if (other.length < 3) continue;
    const choices = [...other]; choices.splice(result.length % 4,0,word);
    result.push({prompt: sentence.slice(0,position) + '________' + sentence.slice(position+word.length), choices, answer:word, source:sentence});
    used.add(normalize(word));
    if (result.length === 3) break;
  }
  return result;
}

type Task = { id: string; label: string; done: boolean };
export type Day = { tasks: Task[]; end: number; left: number };
export function extractPlanTasks(answer: string, question: string): string[] {
  const lines = cleanContextText(answer).split('\n').map(line => line.trim());
  const list = lines.filter(line => /^(?:[-•]\s+|\d+[.)]\s+)/.test(line))
    .map(line => line.replace(/^(?:[-•]\s+|\d+[.)]\s+)/,'').replace(/^\[[ xX]\]\s+/, '').trim())
    .filter(line=>line.length>=5);
  const scheduled = lines.filter(line => /^(?:#{1,6}\s+)?(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|\d{1,2}:\d{2})\b.*[:–-]/i.test(line)).map(line=>line.replace(/^#+\s+/, ''));
  const chosen = list.length ? list : scheduled.length ? scheduled : sentences(answer).slice(0,5);
  return [...new Set((chosen.length ? chosen : [question]).map(line=>shorten(line.replace(/^#+\s+/, ''),180).trim()).filter(Boolean))].slice(0,12);
}

export function mergePlanTasks(day: Day, labels: string[], createId: ()=>string): Day {
  const keys = new Set(day.tasks.map(task => normalize(task.label.trim())));
  const next = [...day.tasks];
  for (const label of labels) {
    const key = normalize(label.trim()); if (!key || keys.has(key)) continue;
    keys.add(key);next.push({ id:createId(), label:label.trim(), done:false });
  }
  return { ...day, tasks:next };
}

export function safeProjectPath(path: string) {
  const clean = path.replace(/\\/g,'/').replace(/^\.\//,'');
  if (!clean || clean.startsWith('/') || /^[A-Z]:/i.test(clean) || clean.split('/').some(part=>!part || part==='.' || part==='..' || part==='.git' || /^\.env(?:\.|$)/i.test(part))) return undefined;
  return clean;
}

/** Only a project linked to this conversation; never select the entire workspace. */
export function contextProject(chat: Chat | null | undefined, files: WorkspaceFile[]) {
  const linked = files.find(file=>file.id===chat?.workspaceFileId && !file.id.startsWith('collaboration-'));
  const direct = files.filter(file=>!!chat?.id && file.chatId===chat.id && !file.id.startsWith('collaboration-'));
  const chosen = linked || direct.find(file=>file.language==='html') || direct[0];
  if (!chosen) return [];
  const group = chosen.projectKey;
  return files.filter(file=>!file.id.startsWith('collaboration-') && !!safeProjectPath(file.path) && (file.id===chosen.id || (!!group && file.projectKey===group) || (!!chat?.id && file.chatId===chat.id && !group)));
}

export function reviewProject(files: WorkspaceFile[]) {
  const issues: string[] = [], seen = new Set<string>();
  for (const file of files) {
    const path = safeProjectPath(file.path); if (!path) continue;
    if (seen.has(path.toLowerCase())) issues.push(path + ': ruta repetida.');
    seen.add(path.toLowerCase());
    if (!file.content.trim()) issues.push(path + ': archivo vacío.');
    if (/^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(file.content)) issues.push(path + ': marcadores de conflicto por resolver.');
    if (/\.json$/i.test(path)) { try { JSON.parse(file.content); } catch { issues.push(path + ': JSON inválido.'); } }
    if (/\.html?$/i.test(path)) {
      if (/<!doctype|<html\b/i.test(file.content) && !/<title\b[^>]*>[^<]+<\/title>/i.test(file.content)) issues.push(path + ': falta el título de la página.');
      if (/<script\b/i.test(file.content) && (file.content.match(/<script\b/gi)?.length||0) !== (file.content.match(/<\/script>/gi)?.length||0)) issues.push(path + ': etiqueta script sin cerrar.');
      if (/<style\b/i.test(file.content) && (file.content.match(/<style\b/gi)?.length||0) !== (file.content.match(/<\/style>/gi)?.length||0)) issues.push(path + ': etiqueta style sin cerrar.');
    }
  }
  return issues.slice(0,30);
}

export type ActionId = 'map'|'quiz'|'sources'|'speak'|'preview'|'review'|'download'|'tasks'|'calendar'|'export'|'copy'|'note'|'pdf';
export type ToolbarPreferences = {mode:'auto'|'manual';ids:ActionId[]};
export const ACTION_LABELS:Record<ActionId,string> = {
  map:'Mapa conceptual',quiz:'Quiz interactivo',sources:'Consultar fuentes',speak:'Escuchar respuesta',
  preview:'Previsualizar web',review:'Revisar errores',download:'Descargar proyecto',
  tasks:'Crear lista de tareas',calendar:'Ver calendario',export:'Exportar plan',copy:'Copiar respuesta',note:'Guardar nota',pdf:'Exportar PDF',
};
export const TOOLBAR_PRESETS:Record<ContextTheme,readonly ActionId[]> = {
  learning:['map','quiz','sources','speak'],
  project:['preview','review','download','copy'],
  organization:['tasks','calendar','export','speak'],
  general:['speak','copy','note','pdf'],
  empty:['map','quiz','sources','speak'],
};
export function normalizeToolbarPreferences(value:unknown):ToolbarPreferences {
  if(!value||typeof value!=='object'||!('mode' in value)||value.mode!=='manual')return {mode:'auto',ids:[]};
  const source='ids' in value&&Array.isArray(value.ids)?value.ids:[];
  const ids=[...new Set(source.filter((id):id is ActionId=>typeof id==='string'&&Object.hasOwn(ACTION_LABELS,id)))].slice(0,4);
  return {mode:'manual',ids};
}
export function toolbarActions(theme:ContextTheme,prefs:ToolbarPreferences):ActionId[] {
  return prefs.mode==='manual'?[...normalizeToolbarPreferences(prefs).ids]:[...TOOLBAR_PRESETS[theme]];
}
