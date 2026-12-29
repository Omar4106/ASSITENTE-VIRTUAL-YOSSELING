import { create } from 'zustand';
import { localKey } from './local-profile';
import { socialLinks } from './social-links';
import type { AgentRole, AgentStep } from '@/types';

export type Phase = 'waiting' | 'running' | 'done' | 'failed' | 'approval' | 'queued';
type Part = { goal: string; phase: Phase; detail?: string };
export type Plan = { id: string; at: number; chat?: string; role: AgentRole; parts: Part[] };
export const usePlans = create<{ history: Plan[]; active?: string; warning?: string }>(() => ({ history: [] }));
const key = () => localKey('agent.plans.v1');

export function restorePlans() {
  try {
    const rows: Plan[] = JSON.parse(localStorage.getItem(key()) || '[]');
    for (const plan of rows) for (const step of plan.parts) {
      if (step.phase === 'running') step.phase = 'waiting';
      if (step.phase === 'approval') { step.phase = 'failed'; step.detail = 'Solicita otra revisión para confirmar.'; }
    }
    usePlans.setState({ history: rows });
  } catch { usePlans.setState({ warning: 'No pude recuperar el historial.' }); }
}

export function forgetPlans(chat?: string) {
  const { active, history } = usePlans.getState();
  const remaining = history.filter(p => p.id === active || (chat && p.chat !== chat));
  usePlans.setState({ history: remaining });
  try { localStorage.setItem(key(), JSON.stringify(remaining)); } catch { /* In-memory only */ }
}

export function updatePlan(plan?: Plan, running = false, removeId?: string) {
  const history = usePlans.getState().history.filter(p => p.id !== (removeId || plan?.id));
  if (plan) history.unshift({ ...plan, parts: plan.parts.map(s => ({ ...s })) });
  const active = removeId ? usePlans.getState().active : running ? plan?.id : undefined;
  usePlans.setState({ history: history.slice(0, 25), active });
  try { localStorage.setItem(key(), JSON.stringify(history.slice(0, 25))); }
  catch { usePlans.setState({ warning: 'Sin espacio para guardar este plan.' }); }
}

export function isBatchGoal(text: string, role?: AgentRole) {
  const urls = socialLinks(text);
  if (!urls.length || /\b(no descargues|sin descargar|analiza|resume|explica|por qu[eé]|investiga)\b/i.test(text)) return false;
  return role === 'descargas' || /^(?:[¿¡]?\s*)?(?:yosseling[, ]+)?(?:por favor[, ]+)?(?:(?:(?:me )?puedes|podr[ií]as|quiero|necesito|quiero que)\s+)?(?:desc[aá]rga(?:r|me|los|las|lo|la|melos|melas)?|baja(?:r|me|los|las|lo|la)?|descargues|descarguen|mp[34])\b/i.test(text.trim());
}

export function splitGoals(text: string) {
  const value = text.trim();
  // Preserve quoted content, source code and outgoing message bodies.
  if (/\x60\x60\x60|^(?:env[ií]a|manda|redacta y env[ií]a)\b/i.test(value)) return [value];
  const boundary = /(?:\s*(?:[,;.]|\n+)\s*(?:[-*•]|\d+[.)])?\s*(?:y\s+)?|\s+y\s+)(?:(?:luego|despu[eé]s|tambi[eé]n|por [uú]ltimo)\s*,?\s*)?(?=(?:busca|investiga|consulta|revisa|lee|lista|analiza|compara|resume|crea|prepara|genera|redacta|escribe|dibuja|haz|descarga|recu[eé]rdame|env[ií]a|muestra|organiza|guarda|edita)\b)/gi;
  const parts: string[] = [];
  let start = 0;
  for (const match of value.matchAll(boundary)) {
    const prefix = value.slice(0, match.index);
    if ((prefix.match(/["“”«»]/g)?.length ?? 0) % 2) continue;
    if (/^(?:env[ií]a|manda|redacta y env[ií]a)\b/i.test(value.slice(start))) break;
    if (match.index > start) parts.push(value.slice(start, match.index).trim());
    start = match.index + match[0].length;
  }
  parts.push(value.slice(start).trim());
  return parts.filter(Boolean);
}

export function checkChatClaims(text: string, tools: string) {
  const actions = new Set(tools.split(',').filter(v => v.endsWith(' (ok)')).map(v => v.split(' ')[0]));
  const mail = /\b(?:he enviado|ya envi[eé]|acabo de enviar|envi[eé]) (?:el |un |tu )?(?:correo|e-?mail)\b|\bcorreo (?:ha sido )?enviado\b/i;
  const event = /\b(?:he (?:creado|modificado|agendado)|ya (?:cre[eé]|agend[eé])) (?:el |un |la |una )?(?:evento|reuni[oó]n|cita)\b|\bevento (?:ha sido )?(?:creado|actualizado)\b/i;
  const transfer = /\b(?:he descargado|ya descargu[eé]|descarga completada|archivo descargado)\b/i;
  if (mail.test(text) && !actions.has('gmail:send_email')) return 'No tengo confirmación de envío de Gmail. Revisa Enviados antes de volver a intentarlo.';
  if (event.test(text) && !actions.has('calendar:create_event') && !actions.has('calendar:update_event')) return 'No tengo confirmación de Calendar. Revisa la agenda antes de volver a intentarlo.';
  if (transfer.test(text)) return 'No he verificado la transferencia. Revisa Tareas → Descargas.';
  return text;
}

export function verifiedAnswer(goal: string, proposed: string, steps: AgentStep[], expected?: AgentStep['tool']) {
  const failed = steps.filter(s => s.status === 'error');
  const complete = (tool: AgentStep['tool']) => steps.some(s => s.tool === tool && s.status === 'done');
  const missing = expected && !complete(expected);
  const missingEvidence = !steps.some(s => s.status === 'done' && s.tool !== 'final') &&
    /^(?:revisa|consulta|analiza|env[ií]a|manda|crea|edita|guarda|descarga|publica)\b.*\b(?:gmail|correos?|calendario|agenda|eventos?|archivos?|documentos?|im[aá]genes|imagen|v[ií]deo|audio|github|slack|discord)\b/i.test(goal);
  const unsupported = missingEvidence || /\b(?:he enviado|envi[eé] el correo|correo enviado|evento creado|he agendado|he programado|mensaje enviado|descargado|descargu[eé])\b/i.test(proposed)
    || (!complete('artifact') && !complete('workspace') && /(?:he guardado|guardad[oa] en (?:el )?workspace|archivo creado|he creado (?:un |el )?(?:pdf|documento))/i.test(proposed));
  if (proposed && !failed.length && !missing && !unsupported) return { text: proposed, incomplete: false };
  const reason = !proposed ? 'El plan terminó sin una respuesta final.' : missing || unsupported
    ? 'Falta una confirmación de la herramienta solicitada.' : 'Una o más operaciones fallaron.';
  const facts = steps.filter(s => s.tool !== 'final').map(s =>
    (s.status === 'done' ? '✓ ' : '⚠ ') + s.title + ' · ' + (s.observation || 'Sin confirmar'));
  return { text: ['**Resultado parcial**', reason, ...facts].join('\n\n'), incomplete: true };
}
