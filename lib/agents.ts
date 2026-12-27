import type { AgentRole } from '@/types';

export type AgentAccent = 'violet' | 'cyan' | 'emerald' | 'sky' | 'amber' | 'rose' | 'fuchsia' | 'indigo';

export interface AgentProfile {
  id: AgentRole;
  name: string;
  tagline: string;
  description: string;
  accent: AgentAccent;
  /** Texto de ejemplo del placeholder cuando este agente está activo. */
  example: string;
}

export const AGENT_ROLE_IDS: AgentRole[] = [
  'auto',
  'investigador',
  'redactor',
  'web',
  'presentaciones',
  'descargas',
  'multimedia',
  'programador',
];

export const AGENT_PROFILES: Record<AgentRole, AgentProfile> = {
  auto: {
    id: 'auto',
    name: 'Agente Autónomo',
    tagline: 'Planifica y elige la herramienta adecuada',
    description: 'Descompone el objetivo, investiga si hace falta y crea el artefacto o la respuesta final.',
    accent: 'violet',
    example: 'Investiga un tema y crea un documento o página web completa',
  },
  investigador: {
    id: 'investigador',
    name: 'Investigador',
    tagline: 'Busca, lee fuentes y contrasta',
    description: 'Busca en internet en tiempo real, abre las páginas relevantes y entrega una síntesis con enlaces.',
    accent: 'cyan',
    example: 'Investiga un tema de actualidad y resume las fuentes con enlaces',
  },
  redactor: {
    id: 'redactor',
    name: 'Redactor',
    tagline: 'Informes, guías y documentos PDF/Word',
    description: 'Redacta documentos completos en Markdown y los guarda en Workspace listos para exportar a PDF o Word.',
    accent: 'emerald',
    example: 'Redacta un informe completo sobre energías renovables en España',
  },
  web: {
    id: 'web',
    name: 'Diseñador Web',
    tagline: 'Páginas web completas y listas',
    description: 'Diseña una página HTML5 autocontenida, responsive y accesible, y la deja en Workspace para verla y editarla.',
    accent: 'sky',
    example: 'Crea una página web moderna para una cafetería artesanal',
  },
  presentaciones: {
    id: 'presentaciones',
    name: 'Presentaciones',
    tagline: 'Diapositivas listas para PowerPoint',
    description: 'Estructura una presentación en diapositivas con diseño y la guarda en Workspace para exportarla a PPTX.',
    accent: 'amber',
    example: 'Crea una presentación de 10 diapositivas sobre la historia de Roma',
  },
  descargas: {
    id: 'descargas',
    name: 'Descargas',
    tagline: 'Vídeos y audio de YouTube y redes',
    description: 'Extrae enlaces de descarga de YouTube, X/Twitter, TikTok, Instagram y más en MP4 o MP3.',
    accent: 'rose',
    example: 'Descarga este vídeo en MP4: https://…',
  },
  multimedia: {
    id: 'multimedia',
    name: 'Creativo Visual',
    tagline: 'Imágenes a partir de una idea',
    description: 'Genera imágenes originales con un prompt detallado y las integra en la respuesta final.',
    accent: 'fuchsia',
    example: 'Genera una imagen de un paisaje nocturno con auroras',
  },
  programador: {
    id: 'programador',
    name: 'Programador',
    tagline: 'Código y archivos en Workspace',
    description: 'Escribe componentes, scripts y archivos de código que quedan guardados y editables en el Workspace.',
    accent: 'indigo',
    example: 'Crea un componente React de tarjeta de precios en TypeScript',
  },
};

export function isAgentRole(value: unknown): value is AgentRole {
  return typeof value === 'string' && (AGENT_ROLE_IDS as string[]).includes(value);
}

export function getAgentProfile(role?: unknown): AgentProfile {
  return isAgentRole(role) ? AGENT_PROFILES[role] : AGENT_PROFILES.auto;
}
