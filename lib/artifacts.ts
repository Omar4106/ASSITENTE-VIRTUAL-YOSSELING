import type { WorkspaceFile } from '@/types';

/**
 * Utilidades compartidas (cliente y servidor) para crear artefactos reales:
 * PDF, DOCX, PPTX y páginas web. Sin dependencias de navegador.
 */

export type ArtifactKind = 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'web' | 'markdown';
export type ExportableArtifactKind = Exclude<ArtifactKind, 'markdown'>;
export type ArtifactSourceLanguage = 'markdown' | 'html';

/** Sección del Workspace donde vive cada tipo de proyecto. */
export const ARTIFACT_SECTION: Record<ArtifactKind, string> = {
  pdf: 'documentos',
  docx: 'documentos',
  markdown: 'documentos',
  pptx: 'presentaciones',
  xlsx: 'hojas-calculo',
  web: 'web',
};

export const PROJECT_SECTIONS = ['documentos', 'presentaciones', 'hojas-calculo', 'web'] as const;

export interface AgentArtifact {
  kind: ArtifactKind;
  title: string;
  content: string;
  language: ArtifactSourceLanguage;
  path: string;
  filename: string;
  extension: string;
  mime: string;
  summary: string;
}

export const ARTIFACT_KIND_LABELS: Record<ArtifactKind, string> = {
  pdf: 'PDF',
  docx: 'Documento de Word',
  pptx: 'Presentación de PowerPoint',
  xlsx: 'Hoja de cálculo Excel',
  web: 'Página web',
  markdown: 'Documento Markdown',
};

const EXTENSIONS: Record<ArtifactKind, string> = {
  pdf: 'pdf',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
  web: 'html',
  markdown: 'md',
};

const MIME_TYPES: Record<ArtifactKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  web: 'text/html; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
};

export function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function slugifyArtifactTitle(title: string, fallback = 'documento'): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug || fallback;
}

function artifactFallbackSlug(kind: ArtifactKind): string {
  if (kind === 'pptx') return 'presentacion';
  if (kind === 'web') return 'sitio-web';
  if (kind === 'xlsx') return 'hoja-de-calculo';
  return 'documento';
}

/** Ruta aislada por proyecto: cada artefacto vive en su propia carpeta `<sección>/<slug>/`. */
export function artifactPathFor(kind: ArtifactKind, title: string): string {
  const slug = slugifyArtifactTitle(title, artifactFallbackSlug(kind));
  if (kind === 'web') return `web/${slug}/index.html`;
  if (kind === 'pptx') return `presentaciones/${slug}/presentacion.md`;
  if (kind === 'xlsx') return `hojas-calculo/${slug}/datos.md`;
  return `documentos/${slug}/documento.md`;
}

export function artifactFilenameFor(kind: ArtifactKind, title: string): string {
  const slug = slugifyArtifactTitle(title, artifactFallbackSlug(kind));
  return `${slug}.${EXTENSIONS[kind]}`;
}

/** Devuelve la clave de proyecto (`seccion/slug`) de una ruta o cadena vacía si es un archivo suelto. */
export function projectKeyFromPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length >= 3 && (PROJECT_SECTIONS as readonly string[]).includes(parts[0])) {
    return `${parts[0]}/${parts[1]}`;
  }
  if (parts.length === 2 && (PROJECT_SECTIONS as readonly string[]).includes(parts[0])) {
    return `${parts[0]}/${parts[1].replace(/\.[^.]+$/, '')}`;
  }
  return '';
}

/** Genera una ruta única dentro del Workspace para no encimar proyectos nuevos. */
export function uniqueArtifactPath(path: string, existingPaths: Iterable<string>): string {
  const existing = new Set(Array.from(existingPaths, (item) => item.replace(/\\/g, '/').toLowerCase()));
  if (!existing.has(path.toLowerCase())) return path;
  const parts = path.split('/');
  let counter = 2;
  for (;;) {
    if (parts.length >= 3 && (PROJECT_SECTIONS as readonly string[]).includes(parts[0])) {
      const candidate = [parts[0], `${parts[1]}-${counter}`, ...parts.slice(2)].join('/');
      if (!existing.has(candidate.toLowerCase())) return candidate;
    } else {
      const file = parts[parts.length - 1];
      const dot = file.lastIndexOf('.');
      const renamed = dot > 0 ? `${file.slice(0, dot)}-${counter}${file.slice(dot)}` : `${file}-${counter}`;
      const candidate = [...parts.slice(0, -1), renamed].join('/');
      if (!existing.has(candidate.toLowerCase())) return candidate;
    }
    counter += 1;
  }
}

/** Tipo de artefacto inferido a partir de la ruta del proyecto. */
export function artifactKindFromPath(path: string): ArtifactKind | null {
  const clean = path.replace(/\\/g, '/').toLowerCase();
  if (clean.startsWith('presentaciones/')) return 'pptx';
  if (clean.startsWith('hojas-calculo/')) return 'xlsx';
  if (clean.startsWith('web/') || clean.endsWith('.html') || clean.endsWith('.htm')) return 'web';
  if (clean.startsWith('documentos/')) return null; // puede ser pdf, docx o markdown
  return null;
}

/**
 * Detecta si el usuario pide CREAR un artefacto (no pregunta cómo hacerlo).
 * Devuelve el tipo más específico o null si es una conversación normal.
 */
export function detectArtifactIntent(prompt: string): ArtifactKind | null {
  const text = normalizeText(prompt || '').replace(/\s+/g, ' ').replace(/^[¿¡]\s*/, '').trim();
  if (!text || text.length > 5000) return null;
  if (/^(?:como|how to|que es|what is|cual es|explicame|explica|dime como|muestrame como|me gustaria saber)\b/.test(text)) {
    return null;
  }
  // Un enlace suelto de descarga no es una petición de documento.
  if (/^https?:\/\/\S+$/.test(text)) return null;

  const createVerb = /\b(crea|crear|crees|creame|genera|generar|generame|haz|hazme|hacer|prepara|preparame|redacta|redactar|redactame|escribe|escribir|escribeme|elabora|elaborar|elaborame|desarrolla|desarrollar|construye|construir|disena|disenar|disename|arma|armar|armame|monta|montar|exporta|exportar|convierte|convertir|saca|sacar|quiero un|quiero una|necesito un|necesito una|dame un|dame una)\b/.test(text);
  const isTemplate = /\b(?:plantillas?|template|formato editable)\b/.test(text);
  if (!createVerb && !(isTemplate && /^(?:una? |la |por favor,? )?(?:plantilla|template|formato editable)\b/.test(text))) return null;
  // Un formato de destino explícito prevalece sobre el tema (p. ej. «Word sobre PowerPoint»).
  const target = text.match(/\b(?:en|para|a|como|formato)\s+(?:microsoft\s+)?(word|docx|power ?point|pptx|excel|xlsx|pdf)\b/);
  if (target) {
    if (/^(word|docx)$/.test(target[1])) return 'docx';
    if (/^(excel|xlsx)$/.test(target[1])) return 'xlsx';
    return target[1] === 'pdf' ? 'pdf' : 'pptx';
  }

  const web = /\b(pagina web|sitio web|website|web page|landing|landing page|pagina de aterrizaje|portal web|pagina html|sitio de internet|portafolio web|web personal)\b/.test(text);
  if (web) return 'web';
  // "página" a secas junto a "crear" y "web" no siempre aparece; cubrimos "crea una pagina sobre".
  if (/\b(crea|crear|crees|creame|genera|generar|generame|haz|hazme|disena|disenar|arma|armar)\b/.test(text)
    && /\b(pagina|sitio)\b/.test(text)
    && /\b(web|html|online|internet)\b/.test(text)) return 'web';

  if (/\b(presentacion|presentaciones|powerpoint|power point|pptx|diapositivas|slides|deck)\b/.test(text)) return 'pptx';
  if (/\b(xlsx|excel|hoja de calculo|hojas de calculo|planilla|planillas|spreadsheet|libro de excel|tabla de calculo|presupuesto en excel|control de gastos|inventario en excel)\b/.test(text)) return 'xlsx';
  if (/\b(pdf)\b/.test(text)) return 'pdf';
  if (/\b(word|docx|documento editable)\b/.test(text)) return 'docx';

  if (isTemplate) return 'docx';
  if (/\b(informe|reporte|libro|ebook|manual|guia|revista|dossier|expediente|monografia|tesis)\b/.test(text)) return 'pdf';
  if (/\b(documento|carta|curriculum|cv|ensayo|articulo|propuesta|contrato|acta|memorandum|memorando|oficio|solicitud)\b/.test(text)) return 'docx';
  return null;
}

/**
 * Detecta órdenes de edición sobre un artefacto ya creado ("añade...", "cambia...").
 * Devuelve el tipo explícito, `'previous'` si se refiere al artefacto anterior sin
 * nombrar el tipo, o null si no parece una edición de artefacto.
 */
export function detectArtifactFollowUpIntent(prompt: string): ArtifactKind | 'previous' | null {
  const text = normalizeText(prompt || '').replace(/\s+/g, ' ').replace(/^[¿¡]\s*/, '').trim();
  if (!text || text.length > 5000) return null;
  if (/^(?:como|que es|what is|cual es|explicame|explica|dime como|muestrame como)\b/.test(text)) return null;
  if (/^https?:\/\/\S+$/.test(text)) return null;
  // Distinguish "otra presentación" from "otra diapositiva" inside the current deck.
  if (/\b(?:otr[oa]|nuev[oa]|segund[oa])\s+(?:presentacion|documento|pagina web|web|sitio|archivo|informe|hoja de calculo|pdf|word|excel|proyecto)\b|\b(?:desde cero|por separado|en una copia)\b/.test(text)) return null;
  const command = text
    .replace(/^(?:(?:ahora|y|tambien|por favor|oye|mira|ok|bien|perfecto|entonces|pero|si)[,\s]+)*/, '')
    .replace(/^(?:quiero que|necesito que|me gustaria que|quiero|necesito|(?:me )?puedes|(?:me )?podrias|podemos|por favor)\s+/, '')
    .replace(/^(?:(?:ahora|le|lo|la|me|que|se|tambien|por favor|porfa)\s+)*/, '');
  const verb = /^(?:anad(?:e|a|ir)|agreg(?:a|ue|ar|o)|inclu(?:ye|ya|ir)|pon(?:ga|er)?|edita|cambi(?:a|e|ar)|modific(?:a|ar)|modifique|mejor(?:a|e|ar)|ampli(?:a|e|ar)|expand(?:e|ir)|extend(?:er|e)|extiende|actualiz(?:a|ar)|actualice|corrige|corregir|quita|quitar|elimina|eliminar|rehaz|completa|complementa|reescribe|reemplaza|sustituye|arregla|ajusta|reduce|acorta|alarga|rediseña|redisena|desarrolla|profundiza|detalla|incorpora|inserta|personaliza|traduce|haz|hacerla|hacerlo|dale|continua|sigue)(?:le|la|lo|les|s|me|mos)?\b/.test(command);
  const reference = /\b(?:anterior|mism[oa]|que (?:creaste|hiciste|preparaste|generaste)|en (?:esta|este|esa|ese)|actual|a la presentacion|al documento|a la web)\b/.test(text);
  const fragment = /^(?:con )?(?:mucho |un poco )?(?:mas|menos)\s+(?:texto|contenido|informacion|detalle|ejemplos|color|imagenes|animaciones|diapositivas|filas|columnas)|^(?:que tenga|que sea|falta|faltan|haz(?:lo|la) (?:mas|menos)|otra diapositiva)\b/.test(command);
  if (!verb && !fragment && !(reference && /\b(?:crea|genera|escribe|redacta|haz)\b/.test(text))) return null;
  if (/^(?:haz|desarrolla)(?:me)?\s+(?:un|una)\b/.test(command) && !reference && detectArtifactIntent(text)) return null;
  if (/^(?:haz|desarrolla)(?:me)?\s+(?:un|una)\s+(?:texto|informe|documento|archivo|proyecto)\b/.test(command) && !reference) return null;
  if (/\b(?:recordatorio|calendario|gmail|correo|alarma|contacto de google|mi nombre|mi perfil|mi contrasena|mi memoria|mi cuenta|modo de voz)\b/.test(text) && !reference) return null;
  if (/\b(?:presentaciones?|presentacion|power ?point|pptx|diapositivas?|slides?|deck)\b/.test(text)) return 'pptx';
  if (/\b(?:xlsx|excel|hoja de calculo|planilla|spreadsheet)\b/.test(text)) return 'xlsx';
  if (/\b(?:pagina web|sitio web|website|landing|web|html)\b/.test(text)) return 'web';
  if (/\bpdf\b/.test(text)) return 'pdf';
  if (/\b(?:word|docx)\b/.test(text)) return 'docx';
  if (reference || fragment || /^(?:hazlo|hazla|hacerla|hacerlo|amplia|continua|sigue|rehaz|reescribe|acorta|alarga|mejora|corrige|completa|edita|traduce|modifica|expande|extiende|desarrolla|profundiza|redisen|ajusta|ponle|agregale|anadele)/.test(command)
    || /\b(?:textos?|contenido|detalles?|informacion|parrafos?|secciones|seccion|titulos?|subtitulos?|portada|indice|conclusion|introduccion|ejemplos?|referencias|fuentes?|imagen|imagenes|foto|logotipo|logo|fondo|color|colores|diseno|estilo|animacion|animaciones|transicion|transiciones|boton|menu|encabezado|pie de pagina|paginas?|formato|tabla|filas?|columnas?|celdas?|datos|grafico|formula|documento|archivo|informe|plantilla|proyecto|codigo|apartado|precios|productos|contacto)\b/.test(text)
    || /^(?:cambia|reemplaza|sustituye|quita|elimina)\b.*(?:\bpor\b|["“«])/.test(command)) return 'previous';
  return null;
}

export function editableKind(file: WorkspaceFile): ArtifactKind | null {
  if (file.artifactKind) return file.artifactKind;
  if (/\.pptx?$/i.test(file.path)) return 'pptx';
  if (/\.(?:xlsx?|csv)$/i.test(file.path)) return 'xlsx';
  if (/\.pdf$/i.test(file.path)) return 'pdf';
  if (/\.docx?$/i.test(file.path)) return 'docx';
  if (file.language === 'html' || /\.html?$/i.test(file.path)) return 'web';
  if (file.language === 'markdown' || /\.(?:md|markdown|txt)$/i.test(file.path)) return artifactKindFromPath(file.path) ?? 'markdown';
  return null;
}

/** Limpia cercas de código o preámbulos conversacionales que el modelo añada. */
export function cleanArtifactContent(kind: ArtifactKind, raw: string): string {
  let text = (raw ?? '').trim();
  if (!text) return text;

  if (kind === 'web') {
    text = text.replace(/^```(?:html|htm)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
    const start = text.search(/<!doctype\s+html|<html\b/i);
    if (start > 0) text = text.slice(start);
    const close = text.match(/<\/html>/i);
    if (close && typeof close.index === 'number') text = text.slice(0, close.index + close[0].length);
    return text.trim();
  }

  const outerFence = text.match(/^```(?:markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  if (outerFence) text = outerFence[1].trim();

  const firstHeading = text.search(/^#{1,3}\s+\S/m);
  if (firstHeading > 0) {
    const preamble = text.slice(0, firstHeading).trim();
    if (/^(?:aqui|aquí|claro|por supuesto|con gusto|enseguida)/i.test(preamble) && preamble.length < 280) {
      text = text.slice(firstHeading).trim();
    }
  }
  return text.trim();
}

export function extractReadableTitle(kind: ArtifactKind, content: string, fallback: string): string {
  if (kind === 'web') {
    const titleTag = content.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const h1 = content.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    const candidate = (titleTag || h1 || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    return (candidate || fallback).slice(0, 100);
  }
  const heading = content.match(/^#\s+(.+)$/m)?.[1]
    ?.replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (heading || fallback).slice(0, 100);
}

export function buildAgentArtifact(
  kind: ArtifactKind,
  title: string,
  content: string,
): AgentArtifact {
  const safeKind: ArtifactKind = ['pdf', 'docx', 'pptx', 'xlsx', 'web', 'markdown'].includes(kind) ? kind : 'pdf';
  const normalizedKind = safeKind;
  const label = ARTIFACT_KIND_LABELS[normalizedKind];
  const fallbackTitle = normalizedKind === 'web' ? 'Página web'
    : normalizedKind === 'pptx' ? 'Presentación'
      : normalizedKind === 'xlsx' ? 'Hoja de cálculo'
        : 'Documento';
  const finalTitle = (title || '').trim().slice(0, 100) || extractReadableTitle(normalizedKind, content, fallbackTitle);
  const language: ArtifactSourceLanguage = normalizedKind === 'web' ? 'html' : 'markdown';
  return {
    kind: normalizedKind,
    title: finalTitle,
    content: content.trim(),
    language,
    path: artifactPathFor(normalizedKind, finalTitle),
    filename: artifactFilenameFor(normalizedKind, finalTitle),
    extension: EXTENSIONS[normalizedKind],
    mime: MIME_TYPES[normalizedKind],
    summary: `${label} «${finalTitle}» lista en Workspace.`,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Convierte HTML sencillo en texto plano legible (para PDF/DOCX de páginas web). */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/section|\/article|\/h[1-6]|\/li|\/tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<h[1-3][^>]*>/gi, '\n# ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Contenido de respaldo (sin LLM) para que el artefacto nunca quede vacío. */
export function buildFallbackArtifactContent(
  kind: ArtifactKind,
  title: string,
  instructions: string,
  context: string,
): string {
  const cleanTitle = title || 'Documento de Yosseling';
  const topic = instructions.replace(/^(?:crea(?:me)?|genera(?:me)?|haz(?:me)?|prepara(?:me)?|redacta(?:me)?|escribe(?:me)?|elabora(?:me)?)\s+/i, '').trim().slice(0, 220) || cleanTitle;
  if (/\b(?:plantillas?|template|formato editable)\b/i.test(instructions)) {
    if (kind === 'docx') {
      const fields = /\b(?:curr[ií]culum|cv)\b/i.test(instructions)
        ? ['[Nombre]', '[Correo] · [Ciudad]', '## Perfil', '[Perfil profesional]', '## Experiencia', '**[Puesto]** · [Empresa] · [Periodo]', '- [Logro]', '## Formación', '[Titulación] · [Centro]', '## Habilidades', '[Habilidades]']
        : ['[Título]', '**Fecha** [Fecha] · **Responsable** [Responsable]', '## Objetivo', '[Objetivo]', '## Detalles', '[Detalles]', '## Seguimiento', '| Tarea | Responsable | Fecha |\n| --- | --- | --- |\n| [Tarea] | [Responsable] | [Fecha límite] |', '## Observaciones', '[Observaciones]'];
      return '# ' + fields.join('\n\n');
    }
    if (kind === 'pptx') {
      const count = Math.min(20, Number(topic.match(/\b(\d{1,2})\s*(?:diapositivas?|slides?)/i)?.[1]) || 5);
      return Array.from({ length: count }, (_, index) => index === 0 ? '# [Título]\n\n[Subtítulo]' :
        '# [Sección ' + index + ']\n\n- [Idea ' + index + ']\n- [Ejemplo ' + index + ']\n\n> Notas: [Nota ' + index + ']').join('\n\n');
    }
  }
  const contextLines = context
    .split('\n')
    .map((line) => line.replace(/^\[[^\]]+\]\s*/g, '').trim())
    .filter((line) => line.length > 24)
    .slice(0, 10);
  const facts = contextLines.length > 0
    ? contextLines
    : [
        `El tema central es: ${topic}.`,
        'Conviene presentar los antecedentes, los puntos clave y las conclusiones prácticas.',
        'Esta versión recoge la estructura base; puedo ampliarla con datos concretos si los facilitas.',
      ];

  if (kind === 'web') {
    const cards = facts.slice(0, 4).map((fact, index) => `          <article class="card">
            <span class="num">0${index + 1}</span>
            <h3>${escapeHtml(index === 0 ? 'Contexto' : index === 1 ? 'Ideas clave' : index === 2 ? 'Propuesta' : 'Siguientes pasos')}</h3>
            <p>${escapeHtml(fact.slice(0, 260))}</p>
          </article>`).join('\n');
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(cleanTitle)}</title>
  <style>
    :root { color-scheme: dark; --bg:#0b0a15; --card:#141326; --line:rgba(255,255,255,.1); --text:#f5f3ff; --muted:#a5a3b8; --accent:#a78bfa; --cyan:#67e8f9; }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    @media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } *, *::before, *::after { animation: none !important; transition-duration: .01ms !important; } }
    body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: radial-gradient(1100px 600px at 85% -10%, rgba(139,92,246,.28), transparent 60%), radial-gradient(800px 500px at -10% 20%, rgba(34,211,238,.16), transparent 55%), var(--bg); color:var(--text); line-height:1.6; }
    .wrap { width:min(1080px, calc(100% - 40px)); margin:0 auto; }
    header { display:flex; justify-content:space-between; align-items:center; padding:24px 0; }
    .brand { font-weight:700; letter-spacing:-.02em; }
    .brand span { color:var(--cyan); }
    nav a { color:var(--muted); text-decoration:none; margin-left:20px; font-size:14px; }
    nav a:hover, nav a:focus-visible { color:#fff; }
    .hero { padding:72px 0 56px; }
    .eyebrow { display:inline-flex; padding:6px 12px; border:1px solid var(--line); border-radius:999px; color:var(--cyan); font-size:12px; letter-spacing:.08em; text-transform:uppercase; }
    h1 { font-size:clamp(2.4rem, 6vw, 4.4rem); line-height:1.03; letter-spacing:-.04em; margin:22px 0 18px; max-width:15ch; }
    .lead { max-width:62ch; color:var(--muted); font-size:clamp(1rem, 2vw, 1.18rem); }
    .actions { display:flex; gap:12px; flex-wrap:wrap; margin-top:28px; }
    .btn { display:inline-flex; align-items:center; gap:8px; padding:12px 20px; border-radius:12px; text-decoration:none; font-weight:600; font-size:14px; transition:transform .18s cubic-bezier(.23,1,.32,1), box-shadow .18s ease, background-color .18s ease; }
    .btn-primary { color:#10091f; background:linear-gradient(135deg, #c4b5fd, #67e8f9); box-shadow:0 12px 30px rgba(103,232,249,.18); }
    .btn-primary:hover { transform:translateY(-2px); }
    .btn-ghost { color:var(--text); border:1px solid var(--line); background:rgba(255,255,255,.04); }
    .btn-ghost:hover { background:rgba(255,255,255,.09); }
    section { padding:34px 0; }
    h2 { font-size:clamp(1.5rem, 3vw, 2.1rem); letter-spacing:-.03em; margin:0 0 14px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:16px; margin-top:22px; }
    .card { background:linear-gradient(180deg, rgba(255,255,255,.055), rgba(255,255,255,.02)); border:1px solid var(--line); border-radius:18px; padding:22px; }
    .num { color:var(--cyan); font-size:12px; letter-spacing:.12em; }
    .card h3 { margin:10px 0 8px; font-size:1.05rem; }
    .card p { margin:0; color:var(--muted); font-size:.94rem; }
    footer { border-top:1px solid var(--line); margin-top:40px; padding:28px 0 40px; color:var(--muted); font-size:12px; display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
    @media (max-width:640px) { nav { display:none; } .hero { padding-top:44px; } }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="brand">Yosseling<span>.</span></div>
      <nav aria-label="Navegación principal"><a href="#contenido">Contenido</a><a href="#contacto">Contacto</a></nav>
    </header>
    <main>
      <section class="hero">
        <span class="eyebrow">Creado con Yosseling</span>
        <h1>${escapeHtml(cleanTitle)}</h1>
        <p class="lead">${escapeHtml(facts[0].slice(0, 260))}</p>
        <div class="actions">
          <a class="btn btn-primary" href="#contenido">Explorar contenido</a>
          <a class="btn btn-ghost" href="#contacto">Hablemos</a>
        </div>
      </section>
      <section id="contenido" aria-labelledby="contenido-titulo">
        <h2 id="contenido-titulo">Ideas principales</h2>
        <div class="grid">
${cards}
        </div>
      </section>
    </main>
    <footer id="contacto">
      <span>© ${new Date().getFullYear()} ${escapeHtml(cleanTitle)}</span>
      <span>Diseñado y desarrollado con Yosseling</span>
    </footer>
  </div>
</body>
</html>`;
  }

  if (kind === 'pptx') {
    const requested = Number(topic.match(/(\d{1,2})\s*(?:diapositivas?|slides?|p[aá]ginas?)/i)?.[1] ?? 0);
    const target = Math.min(20, Math.max(1, requested || 6));
    const topics = ['Contexto y objetivo', 'Ideas clave', 'Datos relevantes', 'Puntos clave', 'Propuesta de valor', 'Aplicación práctica', 'Riesgos y oportunidades', 'Plan de acción', 'Conclusiones', 'Próximos pasos'];
    const slides: string[] = [`# ${cleanTitle}\n\n> Presentación creada con Yosseling`];
    for (let index = 0; index < target - 1; index += 1) {
      const heading = topics[index % topics.length];
      const base = facts[index % facts.length] || topic;
      const bullets = [
        base.replace(/^[-*]\s*/, '').slice(0, 170),
        `Idea ${index + 1}: ${topic.slice(0, 120)}`,
        `Aplicación práctica y siguiente paso para ${heading.toLowerCase()}`,
      ].map((line) => `- ${line}`).join('\n');
      slides.push(`# ${index === target - 2 ? 'Conclusiones y próximos pasos' : heading}\n\n${bullets}`);
    }
    return slides.join('\n\n');
  }

  if (kind === 'xlsx') {
    const rows = facts.slice(0, 8).map((fact, index) => `| ${index + 1} | ${(fact.replace(/^[-*]\s*/, '').replace(/\|/g, '/').slice(0, 110))} | ${index % 2 === 0 ? 'Alta' : 'Media'} | Pendiente |`);
    return `# ${cleanTitle}

## Hoja: Resumen

| Concepto | Valor |
| --- | --- |
| Tema | ${topic.replace(/\|/g, '/').slice(0, 120)} |
| Generado por | Yosseling |
| Fecha | ${new Date().toLocaleDateString('es-ES')} |

## Hoja: Datos

| # | Descripción | Prioridad | Estado |
| --- | --- | --- | --- |
${rows.join('\n')}

## Hoja: Plan

| Paso | Acción | Responsable | Fecha |
| --- | --- | --- | --- |
| 1 | Revisar los datos de la hoja Datos | Tú | Esta semana |
| 2 | Ajustar prioridades y responsables | Tú | Esta semana |
| 3 | Exportar a Excel y compartir | Tú | Próxima semana |`;
  }

  return `# ${cleanTitle}\n\n## Introducción\n\n${topic}.\n\n## Contexto y puntos clave\n\n${facts.map((fact) => `- ${fact.replace(/^[-*]\s*/, '').slice(0, 260)}`).join('\n')}\n\n## Desarrollo\n\nA partir de la información disponible, conviene ordenar el contenido en tres bloques: antecedentes, análisis de los puntos clave y aplicación práctica. Este documento sirve como base editable para profundizar en cada apartado.\n\n## Conclusiones\n\n- El tema requiere una visión estructurada y verificable.\n- Los puntos anteriores resumen la información disponible.\n- Puedo ampliar cualquier sección o ajustar el enfoque si lo necesitas.\n\n## Próximos pasos\n\n1. Revisar el contenido y priorizar secciones.\n2. Añadir datos o fuentes adicionales.\n3. Exportar el documento al formato final deseado.`;
}
