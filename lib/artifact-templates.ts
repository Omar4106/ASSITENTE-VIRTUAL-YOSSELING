/**
 * Plantillas ("skills") de creación de artefactos: añaden estructura, extensión y
 * enfoque profesional a las instrucciones antes de llamar a /api/artifacts.
 */
import type { ArtifactKind } from '@/lib/artifacts';

export interface ArtifactTemplate {
  id: string;
  kind: ArtifactKind;
  name: string;
  description: string;
  /** Instrucciones extra que se anexan a la petición del usuario. */
  instructions: string;
  /** Texto sugerido para el composer. */
  promptHint: string;
}

export const ARTIFACT_TEMPLATES: ArtifactTemplate[] = [
  {
    id: 'docx-acta',
    kind: 'docx',
    name: 'Acta de reunión',
    description: 'Acuerdos, responsables y fechas de seguimiento.',
    promptHint: 'Crea una plantilla de acta de reunión en Word para ',
    instructions: 'Incluye fecha, asistentes, objetivo, decisiones, tabla de tareas con responsable, fecha y estado, y próxima reunión. Usa [Campos editables] si falta algún dato.',
  },
  {
    id: 'docx-cv',
    kind: 'docx',
    name: 'Currículum',
    description: 'Una página editable con logros y experiencia.',
    promptHint: 'Crea una plantilla de currículum en Word para ',
    instructions: 'Una sola columna de una página. Incluye nombre, contacto, perfil, experiencia reciente, logros, educación, idiomas y habilidades. Deja [Campos editables] en lugar de inventar datos.',
  },
  {
    id: 'pptx-avance',
    kind: 'pptx',
    name: 'Avance semanal',
    description: '5 diapositivas con notas del presentador.',
    promptHint: 'Crea una presentación de 5 diapositivas con notas del presentador sobre ',
    instructions: 'Portada, logros, métricas, obstáculos, próximos pasos. Añade una nota de exposición por diapositiva. No inventes cifras. Usa marcadores [Indicador], [Valor], [Responsable] cuando falten.',
  },
  {
    id: 'pptx-pitch',
    kind: 'pptx',
    name: 'Pitch de negocio',
    description: '10 diapositivas para presentar un producto o startup.',
    promptHint: 'Crea un pitch de negocio de 10 diapositivas sobre ',
    instructions: 'Estructura obligatoria (10 diapositivas): 1) Portada; 2) El problema; 3) La solución; 4) Producto y cómo funciona; 5) Mercado objetivo; 6) Modelo de negocio; 7) Competencia y diferenciación; 8) Tracción o validación; 9) Equipo; 10) Hoja de ruta y petición. Cada diapositiva de contenido con 3-5 viñetas breves.',
  },
  {
    id: 'pptx-clase',
    kind: 'pptx',
    name: 'Clase educativa',
    description: '8 diapositivas didácticas con objetivo, conceptos y repaso.',
    promptHint: 'Crea una presentación educativa de 8 diapositivas sobre ',
    instructions: 'Estructura obligatoria (8 diapositivas): 1) Portada con título y subtítulo; 2) Objetivos de aprendizaje; 3) Introducción y contexto; 4) Concepto clave 1; 5) Concepto clave 2; 6) Ejemplo práctico; 7) Errores comunes; 8) Resumen y actividad de repaso. Lenguaje claro y didáctico.',
  },
  {
    id: 'pptx-informe',
    kind: 'pptx',
    name: 'Informe ejecutivo',
    description: '6 diapositivas para decisiones de dirección.',
    promptHint: 'Crea un informe ejecutivo de 6 diapositivas sobre ',
    instructions: 'Estructura obligatoria (6 diapositivas): 1) Portada; 2) Mensaje principal; 3) Hallazgos clave; 4) Datos y evidencia; 5) Riesgos y recomendaciones; 6) Decisiones y próximos pasos. Tono ejecutivo, orientado a acción.',
  },
  {
    id: 'pdf-informe',
    kind: 'pdf',
    name: 'Informe profesional',
    description: 'Documento extenso con resumen, análisis y conclusiones.',
    promptHint: 'Crea un informe profesional en PDF sobre ',
    instructions: 'Incluye: portada con título, resumen ejecutivo, introducción, contexto, análisis detallado con subtítulos y datos, tabla comparativa si aporta claridad, riesgos, conclusiones y recomendaciones. Extensión 1400-2000 palabras.',
  },
  {
    id: 'pdf-guia',
    kind: 'pdf',
    name: 'Guía práctica',
    description: 'Manual paso a paso con ejemplos y checklist final.',
    promptHint: 'Crea una guía práctica en PDF sobre ',
    instructions: 'Estructura: título, introducción breve, qué necesitas, pasos numerados y detallados con ejemplos, errores frecuentes, checklist final y recursos recomendados.',
  },
  {
    id: 'docx-propuesta',
    kind: 'docx',
    name: 'Propuesta comercial',
    description: 'Propuesta formal con alcance, plan, precios y cierre.',
    promptHint: 'Crea una propuesta comercial en Word sobre ',
    instructions: 'Estructura: encabezado con título y fecha, resumen ejecutivo, entendimiento de la necesidad, alcance del servicio, metodología y fases, cronograma, inversión (tabla orientativa sin inventar cifras cerradas), por qué elegirnos, próximos pasos y aceptación.',
  },
  {
    id: 'docx-carta',
    kind: 'docx',
    name: 'Carta formal',
    description: 'Carta editable con encabezado, cuerpo y despedida.',
    promptHint: 'Redacta una carta formal en Word para ',
    instructions: 'Formato de carta formal: lugar y fecha, destinatario, asunto, saludo, cuerpo claro y cortés en 3-5 párrafos, despedida y firma. Deja marcadores [Nombre] solo si falta el dato.',
  },
  {
    id: 'xlsx-presupuesto',
    kind: 'xlsx',
    name: 'Presupuesto mensual',
    description: 'Hojas de ingresos, gastos, resumen y seguimiento.',
    promptHint: 'Crea un presupuesto mensual en Excel para ',
    instructions: 'Incluye hojas: "Resumen" (tabla de totales por categoría), "Ingresos" (columnas Fecha, Concepto, Categoría, Importe), "Gastos" (Fecha, Concepto, Categoría, Importe, Método de pago) y "Ahorro" (Objetivo, Meta, Aportación mensual, Progreso). Usa tablas Markdown con importes de ejemplo realistas.',
  },
  {
    id: 'xlsx-inventario',
    kind: 'xlsx',
    name: 'Control de inventario',
    description: 'Productos, entradas/salidas y alertas de stock.',
    promptHint: 'Crea un control de inventario en Excel para ',
    instructions: 'Incluye hojas: "Inventario" (Código, Producto, Categoría, Stock inicial, Stock mínimo, Stock actual, Precio unitario, Valor total), "Movimientos" (Fecha, Tipo, Producto, Cantidad) y "Alertas" (Productos por reponer). Rellena con datos de ejemplo coherentes.',
  },
  {
    id: 'xlsx-proyecto',
    kind: 'xlsx',
    name: 'Plan de proyecto',
    description: 'Tareas, cronograma, responsables y presupuesto.',
    promptHint: 'Crea un plan de proyecto en Excel para ',
    instructions: 'Incluye hojas: "Tareas" (ID, Tarea, Fase, Responsable, Inicio, Fin, Estado, Prioridad), "Cronograma" (fases por semana), "Presupuesto" (Concepto, Cantidad, Coste unitario, Total) y "Riesgos" (Riesgo, Impacto, Probabilidad, Mitigación).',
  },
  {
    id: 'web-landing',
    kind: 'web',
    name: 'Landing page',
    description: 'Página de aterrizaje con héroe, beneficios, prueba social y CTA.',
    promptHint: 'Crea una landing page para ',
    instructions: 'Estructura: héroe con propuesta de valor y CTA, beneficios en tarjetas, cómo funciona en 3 pasos, prueba social o casos, preguntas frecuentes y CTA final. Diseño responsive, accesible y autocontenido.',
  },
];

/** Modelos editables en Canvas sin conexión ni llamadas al proveedor. */
export const OFFICE_STARTERS = [
  {
    id: 'acta', name: 'Acta de reunión', type: 'document' as const, language: 'markdown' as const,
    path: 'documentos/acta-reunion.md',
    content: `# Acta de reunión

**Fecha** [Fecha] · **Equipo** [Equipo]

## Asistentes y objetivo

[Participantes]

[Objetivo de la reunión]

## Decisiones

- [Acuerdo principal]
- [Asuntos pendientes]

## Seguimiento

| Tarea | Responsable | Fecha límite | Estado |
| --- | --- | --- | --- |
| [Tarea] | [Responsable] | [Fecha límite] | Pendiente |

Próxima reunión · [Próxima fecha]`,
  },
  {
    id: 'avance', name: 'Avance semanal', type: 'document' as const, language: 'markdown' as const,
    path: 'presentaciones/avance-semanal.md',
    content: `# [Proyecto]

[Semana] · [Equipo]

> Notas: Presenta el objetivo de esta semana.

# Resultados
- [Primer logro]
- [Segundo logro]
- [Indicador y valor]

# Obstáculos
- [Dificultad principal]
- [Apoyo necesario]

# Próximos pasos
- [Acción y responsable]
- [Fecha de entrega]

> Notas: Confirma los acuerdos antes de cerrar.`,
  },
];

export function getTemplatesForKind(kind: ArtifactKind): ArtifactTemplate[] {
  return ARTIFACT_TEMPLATES.filter((template) => template.kind === kind);
}

// Evitar los enlaces de Markdown, las casillas de tarea y los marcadores numéricos de cita.
const placeholder = /\[([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 ._/-]{1,59})\](?![\[(])/g;

export function templateFields(content: string): string[] {
  return Array.from(new Set(Array.from(content.matchAll(placeholder), (match) => match[1]))).slice(0, 40);
}

export function fillTemplate(content: string, values: ReadonlyMap<string, string>) {
  return content.replace(placeholder, (match, key: string) => {
    const value = values.get(key)?.trim().replace(/[\r\n]+/g, ' ').replace(/\|/g, '·').replace(/</g, '‹').replace(/>/g, '›');
    return value || match;
  });
}

export function getArtifactTemplate(id: string | null | undefined): ArtifactTemplate | undefined {
  if (!id) return undefined;
  return ARTIFACT_TEMPLATES.find((template) => template.id === id);
}

/** Combina la petición del usuario con las instrucciones de la plantilla elegida. */
export function withTemplateInstructions(prompt: string, templateId: string | null | undefined): string {
  const template = getArtifactTemplate(templateId);
  if (!template) return prompt;
  return `${prompt.trim()}\n\n[PLANTILLA: ${template.name}] ${template.instructions}`;
}
