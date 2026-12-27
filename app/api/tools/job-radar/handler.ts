import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/security';

export const runtime = 'nodejs';

const requestSchema = z.object({
  cvText: z.string().trim().min(30).max(100_000),
  country: z.string().trim().min(2).max(80),
  profession: z.string().trim().min(2).max(100),
});

const SKILLS = [
  'JavaScript', 'TypeScript', 'React', 'Next.js', 'Node.js', 'Python', 'SQL',
  'AWS', 'Azure', 'Docker', 'Git', 'Linux', 'Soporte técnico', 'Redes',
  'Ciberseguridad', 'Excel', 'Atención al cliente', 'Ventas', 'Comunicación',
  'Gestión de proyectos', 'Análisis de datos', 'Investigación', 'Laboratorio',
  'Biología', 'Microbiología', 'Bioinformática', 'Control de calidad',
  'Documentación', 'Resolución de problemas', 'Inglés',
];

const ROLE_REQUIREMENTS: Array<{ title: string; keywords: string[] }> = [
  { title: 'Desarrollador/a Frontend', keywords: ['JavaScript', 'TypeScript', 'React', 'Next.js', 'Git'] },
  { title: 'Desarrollador/a Backend', keywords: ['Node.js', 'Python', 'SQL', 'Docker', 'Git'] },
  { title: 'Analista de datos', keywords: ['Python', 'SQL', 'Excel', 'Análisis de datos', 'Comunicación'] },
  { title: 'Especialista de soporte IT', keywords: ['Soporte técnico', 'Redes', 'Linux', 'Resolución de problemas', 'Documentación'] },
  { title: 'Técnico/a de laboratorio', keywords: ['Laboratorio', 'Biología', 'Microbiología', 'Control de calidad', 'Documentación'] },
  { title: 'Asistente de investigación biológica', keywords: ['Biología', 'Investigación', 'Laboratorio', 'Análisis de datos', 'Inglés'] },
  { title: 'Representante de servicio al cliente', keywords: ['Atención al cliente', 'Comunicación', 'Resolución de problemas', 'Excel', 'Inglés'] },
  { title: 'Coordinador/a de proyectos', keywords: ['Gestión de proyectos', 'Comunicación', 'Excel', 'Documentación', 'Inglés'] },
];

const COMPUTRABAJO_DOMAINS: Record<string, string> = {
  'panama': 'com.pa',
  'colombia': 'com.co',
  'mexico': 'com.mx',
  'argentina': 'com.ar',
  'chile': 'cl',
  'costa rica': 'co.cr',
  'peru': 'com.pe',
  'ecuador': 'com.ec',
  'guatemala': 'com.gt',
  'el salvador': 'com.sv',
  'honduras': 'com.hn',
  'nicaragua': 'com.ni',
  'republica dominicana': 'com.do',
  'uruguay': 'com.uy',
  'paraguay': 'com.py',
  'bolivia': 'com.bo',
  'venezuela': 'co.ve',
};

const EDUCATION_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(?:doctorado|phd|doctor|doctora)\b/, label: 'Doctorado' },
  { pattern: /\b(?:maestria|master|magister)\b/, label: 'Maestría' },
  { pattern: /\b(?:ingenieria|ingeniero|ingeniera)\b/, label: 'Ingeniería' },
  { pattern: /\b(?:licenciatura|licenciado|licenciada)\b/, label: 'Licenciatura' },
  { pattern: /\b(?:grado|graduado|graduada)\b/, label: 'Grado' },
  { pattern: /\b(?:tecnicatura|tecnico superior|tecnica superior)\b/, label: 'Tecnicatura' },
  { pattern: /\b(?:posgrado|postgrado|diplomado|diplomada|especializacion)\b/, label: 'Posgrado o especialización' },
  { pattern: /\b(?:bachillerato|bachiller)\b/, label: 'Bachillerato' },
  { pattern: /\b(?:universidad|universitario|universitaria)\b/, label: 'Formación universitaria' },
];

interface JobSearchLink {
  label: string;
  url: string;
  hint: string;
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsNormalizedTerm(normalizedText: string, term: string): boolean {
  const normalizedTerm = normalize(term).trim();
  if (!normalizedTerm) return false;
  const pattern = normalizedTerm
    .split(/[\s.-]+/)
    .filter(Boolean)
    .map(escapeRegExp)
    .join('[\\s.-]*');
  return new RegExp(`(?:^|[^a-z0-9])${pattern}(?=$|[^a-z0-9])`).test(normalizedText);
}

function slugify(value: string): string {
  const slug = normalize(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'empleo';
}

function buildSearchLinks(profession: string, country: string): JobSearchLink[] {
  const normalizedCountry = normalize(country).trim();
  const links: JobSearchLink[] = [
    {
      label: 'LinkedIn Jobs',
      hint: 'Red profesional y vacantes',
      url: `https://www.linkedin.com/jobs/search/?${new URLSearchParams({ keywords: profession, location: country }).toString()}`,
    },
    {
      label: 'Indeed',
      hint: 'Agregador internacional de empleo',
      url: `https://www.indeed.com/jobs?${new URLSearchParams({ q: profession, l: country }).toString()}`,
    },
    {
      label: 'Google Jobs',
      hint: 'Ofertas indexadas en Google',
      url: `https://www.google.com/search?${new URLSearchParams({ q: `${profession} ${country} empleo`, ibp: 'htl;jobs' }).toString()}`,
    },
  ];

  const computrabajoDomain = COMPUTRABAJO_DOMAINS[normalizedCountry];
  if (computrabajoDomain) {
    links.push({
      label: 'Computrabajo',
      hint: `Portal de empleo en ${country}`,
      url: `https://www.computrabajo.${computrabajoDomain}/empleos-de-${slugify(profession)}`,
    });
  }

  if (normalizedCountry === 'espana' || normalizedCountry === 'spain') {
    links.push({
      label: 'InfoJobs',
      hint: 'Portal de empleo en España',
      url: `https://www.infojobs.net/ofertas-trabajo?${new URLSearchParams({ palabra: profession }).toString()}`,
    });
  }

  return links;
}

function getRelevantRole(profession: string) {
  const normalizedProfession = normalize(profession);
  const professionMatches: Array<{ keywords: string[]; title: string }> = [
    { keywords: ['backend', 'back end', 'servidor'], title: 'Desarrollador/a Backend' },
    { keywords: ['frontend', 'front end'], title: 'Desarrollador/a Frontend' },
    { keywords: ['desarrollador', 'software', 'web'], title: 'Desarrollador/a Frontend' },
    { keywords: ['datos', 'data', 'analista'], title: 'Analista de datos' },
    { keywords: ['soporte', 'sistemas', 'redes', 'it'], title: 'Especialista de soporte IT' },
    { keywords: ['laboratorio', 'microbiologia', 'tecnico de laboratorio'], title: 'Técnico/a de laboratorio' },
    { keywords: ['biologia', 'biologo', 'investigacion', 'biotecnologia'], title: 'Asistente de investigación biológica' },
    { keywords: ['cliente', 'ventas', 'servicio'], title: 'Representante de servicio al cliente' },
    { keywords: ['proyecto', 'administracion', 'coordinador'], title: 'Coordinador/a de proyectos' },
  ];
  const explicitMatch = professionMatches.find(({ keywords }) =>
    keywords.some((keyword) => containsNormalizedTerm(normalizedProfession, keyword)),
  );
  if (explicitMatch) {
    return ROLE_REQUIREMENTS.find((role) => role.title === explicitMatch.title) ?? ROLE_REQUIREMENTS[0];
  }

  return ROLE_REQUIREMENTS
    .map((role) => ({
      role,
      score: normalize(role.title).split(/\W+/).filter((word) =>
        word.length > 3 && containsNormalizedTerm(normalizedProfession, word),
      ).length,
    }))
    .sort((a, b) => b.score - a.score)[0]?.role ?? ROLE_REQUIREMENTS[0];
}

function detectEducation(normalizedCv: string): string {
  const found = EDUCATION_RULES.find((rule) => rule.pattern.test(normalizedCv));
  return found ? `${found.label} (según el CV)` : 'No se detectó formación; revisar CV';
}

export async function POST(request: NextRequest) {
  const rateLimit = checkRateLimit(`job-radar:${getClientIp(request)}`, 12);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Has enviado demasiados análisis de CV. Espera un minuto.' },
      { status: 429, headers: { 'Retry-After': String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'El cuerpo de la solicitud debe ser JSON válido.' }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Adjunta un CV legible y proporciona país y profesión válidos.' },
      { status: 400 },
    );
  }

  const { cvText, country, profession } = parsed.data;
  const normalizedCv = normalize(cvText);
  const skills = SKILLS.filter((skill) => containsNormalizedTerm(normalizedCv, skill));

  const years = normalizedCv.match(/\b(?:mas\s+de\s+)?(\d{1,2})\s*\+?\s*(?:anos?|years?)\b/);
  let experience = 'No se detectó duración; revisar CV';
  if (years) {
    const count = Number(years[1]);
    if (Number.isFinite(count) && count > 0 && count <= 60) {
      experience = `${count} ${count === 1 ? 'año' : 'años'} (según el CV)`;
    }
  }

  const profile = {
    skills,
    experience,
    education: detectEducation(normalizedCv),
  };
  const relevantRole = getRelevantRole(profession);
  const skillGap = relevantRole.keywords.filter((skill) =>
    !containsNormalizedTerm(normalizedCv, skill),
  );
  const interviewQuestions = [
    `¿Cómo has aplicado ${relevantRole.keywords[0]} en un proyecto o experiencia real?`,
    `Para el puesto de ${relevantRole.title}, ¿cómo resolverías un problema técnico que aún no hayas enfrentado?`,
    'Cuéntame sobre una ocasión en la que colaboraste con otras personas para resolver un reto y qué aprendiste.',
    skillGap.length > 0
      ? `Tu CV aún no evidencia ${skillGap[0]}. ¿Qué experiencia, formación o proyecto demuestra esa competencia?`
      : `¿Qué resultado concreto obtuviste en tu experiencia más reciente vinculada a ${profession}?`,
  ];

  const query = new URLSearchParams({ keywords: profession, location: country });
  const jobs = ROLE_REQUIREMENTS.map((role, index) => {
    const matchedRequirements = role.keywords.filter((skill) =>
      containsNormalizedTerm(normalizedCv, skill),
    );
    const missingRequirements = role.keywords.filter((skill) =>
      !matchedRequirements.includes(skill),
    );
    const score = Math.round((matchedRequirements.length / role.keywords.length) * 100);
    const search = new URLSearchParams({
      keywords: `${profession} ${role.title}`,
      location: country,
    });

    return {
      id: `sample-${index}`,
      title: role.title,
      company: 'Resultados de LinkedIn Jobs (por verificar)',
      matchScore: score,
      matchedRequirements,
      missingRequirements,
      applyUrl: `https://www.linkedin.com/jobs/search/?${search.toString()}`,
      sourceLabel: 'Búsqueda orientativa · vacantes y requisitos por verificar en el portal',
    };
  })
    .filter((job) => job.matchScore > 0)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 6);

  return NextResponse.json({
    profile,
    skillGap,
    interviewQuestions,
    jobs: jobs.length > 0 ? jobs : [{
      id: 'search',
      title: `Vacantes de ${profession}`,
      company: 'Búsqueda en LinkedIn Jobs (por verificar)',
      matchScore: 0,
      matchedRequirements: [],
      missingRequirements: skills.length ? [] : ['Añade habilidades explícitas al CV para calcular coincidencias'],
      applyUrl: `https://www.linkedin.com/jobs/search/?${query.toString()}`,
      sourceLabel: 'Búsqueda orientativa · no se encontraron habilidades coincidentes en el CV',
    }],
    searchLinks: buildSearchLinks(profession, country),
  });
}
