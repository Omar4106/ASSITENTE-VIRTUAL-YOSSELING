'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  Clipboard,
  Download,
  ExternalLink,
  FileText,
  ListChecks,
  LoaderCircle,
  Mail,
  Phone,
  Search,
  Sparkles,
  Target,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import type { JobRadarResponse, JobSearchLink } from '@/lib/tools';

const MAX_CV_BYTES = 10 * 1024 * 1024;
const JOB_RADAR_CACHE_PREFIX = 'yosseling-job-radar-v2:';
const JOB_RADAR_CACHE_TTL_MS = 15 * 60 * 1000;

type LetterCopyStatus = 'idle' | 'ok' | 'error';

interface JobRadarCacheEntry {
  createdAt: number;
  result: JobRadarResponse;
}

interface CvContact {
  name: string;
  email: string;
  phone: string;
}

function isJobRadarResponse(value: unknown): value is JobRadarResponse {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<JobRadarResponse>;
  const searchLinksValid = candidate.searchLinks === undefined || (
    Array.isArray(candidate.searchLinks) &&
    candidate.searchLinks.every((link) =>
      Boolean(link) &&
      typeof link.label === 'string' &&
      typeof link.url === 'string' &&
      typeof link.hint === 'string',
    )
  );
  return Boolean(
    candidate.profile &&
    Array.isArray(candidate.profile.skills) &&
    typeof candidate.profile.experience === 'string' &&
    typeof candidate.profile.education === 'string' &&
    Array.isArray(candidate.skillGap) &&
    Array.isArray(candidate.interviewQuestions) &&
    Array.isArray(candidate.jobs) &&
    searchLinksValid,
  );
}

async function getJobRadarCacheKey(cvText: string, country: string, profession: string): Promise<string | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const input = JSON.stringify([cvText.trim(), country.trim(), profession.trim()]);
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${JOB_RADAR_CACHE_PREFIX}${hash}`;
  } catch (cacheError) {
    console.warn('[JobRadar] Session cache key could not be generated:', cacheError);
    return null;
  }
}

async function readJobRadarCache(key: string | null): Promise<JobRadarResponse | null> {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Partial<JobRadarCacheEntry>;
    if (
      typeof entry.createdAt !== 'number' ||
      Date.now() - entry.createdAt > JOB_RADAR_CACHE_TTL_MS ||
      !isJobRadarResponse(entry.result)
    ) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return entry.result;
  } catch (cacheError) {
    console.warn('[JobRadar] Session cache could not be read:', cacheError);
    return null;
  }
}

function writeJobRadarCache(key: string | null, result: JobRadarResponse): void {
  if (!key || typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ createdAt: Date.now(), result } satisfies JobRadarCacheEntry));
  } catch (cacheError) {
    console.warn('[JobRadar] Session cache could not be saved:', cacheError);
  }
}

const COUNTRIES = [
  'Panamá', 'Colombia', 'México', 'España', 'Estados Unidos', 'Argentina',
  'Chile', 'Costa Rica', 'Perú', 'Ecuador', 'Guatemala', 'El Salvador',
  'Honduras', 'Nicaragua', 'República Dominicana', 'Uruguay', 'Paraguay',
  'Bolivia', 'Venezuela', 'Canadá', 'Reino Unido', 'Alemania', 'Otro',
];

const PROFESSIONS = [
  'Desarrollador de software', 'Desarrollador frontend', 'Desarrollador backend',
  'Analista de datos', 'Soporte IT', 'Administrador de sistemas',
  'Ciberseguridad', 'Biólogo', 'Biotecnología', 'Microbiología',
  'Asistente de laboratorio', 'Investigación científica', 'Administración',
  'Recursos humanos', 'Contabilidad', 'Atención al cliente', 'Ventas',
  'Marketing digital', 'Diseño gráfico', 'Gestión de proyectos',
  'Servicios generales', 'Otro',
];

async function extractPdfText(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const localWorkerSrc = '/pdf.worker.min.mjs';
  const remoteWorkerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  const buffer = await file.arrayBuffer();

  const openDocument = async (workerSrc: string) => {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    return pdfjs.getDocument({ data: new Uint8Array(buffer.slice(0)) }).promise;
  };

  let pdf: Awaited<ReturnType<typeof openDocument>>;
  try {
    pdf = await openDocument(localWorkerSrc);
  } catch (localError) {
    console.warn('[JobRadar] Local PDF worker failed; trying remote fallback:', localError);
    try {
      pdf = await openDocument(remoteWorkerSrc);
    } catch (remoteError) {
      console.error('[JobRadar] Remote PDF worker failed too:', remoteError);
      throw new Error('No se pudo procesar el PDF. Vuelve a intentarlo o sube un archivo TXT con el texto del CV.');
    }
  }

  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  const text = pages
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length < 30) {
    throw new Error('El PDF no contiene texto seleccionable suficiente. Si es una imagen escaneada, conviértelo a TXT.');
  }
  return text;
}

function extractCandidateName(cvText: string): string {
  const lines = cvText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const candidates = lines
    .slice(0, 18)
    .flatMap((line) => line.split(/\s*[|•·–—]\s*|\s+-\s+|\s*:\s*/))
    .map((part) => part.trim())
    .filter(Boolean);
  const ignorePattern = /(?:curriculum|curriculum vitae|hoja de vida|resume|perfil profesional|datos personales|informaci[oó]n personal|experiencia|formaci[oó]n|educaci[oó]n|estudios|habilidades|competencias|resumen|objetivo|contacto|referencias|idiomas|proyectos|@|https?:\/\/|www\.|\d|ingenier[oa]|licenciad[oa]|desarrollador(?:a)?|analista|especialista|t[eé]nico|gerente|administrador(?:a)?|estudiante|profesor(?:a)?|doctor(?:a)?)/i;
  const nameWordPattern = /^(?:[A-ZÁÉÍÓÚÜÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ'.-]+|de|del|la|las|los|y|e|da|das|do|dos)$/;
  const particlePattern = /^(?:de|del|la|las|los|y|e|da|das|do|dos)$/i;

  for (const segment of candidates) {
    if (ignorePattern.test(segment) || segment.length > 60) continue;
    const words = segment.split(' ');
    if (words.length < 2 || words.length > 5) continue;
    if (!words.every((word) => nameWordPattern.test(word))) continue;
    const meaningfulWords = words.filter((word) => !particlePattern.test(word));
    if (meaningfulWords.length < 2) continue;
    return segment;
  }
  return '';
}

function extractEmail(cvText: string): string {
  const match = cvText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match?.[0] ?? '';
}

function extractPhone(cvText: string): string {
  const labeled = cvText.match(
    /(?:tel[eé]fono|tel|cel(?:ular)?|m[oó]vil|whatsapp|phone)\s*[:\-]?\s*(\+?[\d(][\d\s().-]{6,22}\d)/i,
  );
  if (labeled) return labeled[1].replace(/\s+/g, ' ').trim();

  const candidates = cvText.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}/g) ?? [];
  for (const raw of candidates) {
    const value = raw.trim();
    const digits = value.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) continue;
    if (/^(?:19|20)\d{2}[\s./-]+(?:19|20)\d{2}$/.test(value)) continue;
    if (/^\d{1,4}[\s./-]\d{1,2}[\s./-]\d{2,4}$/.test(value)) continue;
    if (!/[+\s().-]/.test(value)) continue;
    return value;
  }
  return '';
}

function extractCvContact(cvText: string): CvContact {
  return {
    name: extractCandidateName(cvText),
    email: extractEmail(cvText),
    phone: extractPhone(cvText),
  };
}

function toFileSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function JobRadar() {
  const [cvName, setCvName] = useState('');
  const [cvText, setCvText] = useState('');
  const [country, setCountry] = useState('');
  const [profession, setProfession] = useState('');
  const [result, setResult] = useState<JobRadarResponse | null>(null);
  const [error, setError] = useState('');
  const [isReading, setIsReading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [coverLetter, setCoverLetter] = useState('');
  const [letterCopyStatus, setLetterCopyStatus] = useState<LetterCopyStatus>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const contact = useMemo(() => extractCvContact(cvText), [cvText]);
  const sortedJobs = useMemo(
    () => (result ? [...result.jobs].sort((a, b) => b.matchScore - a.matchScore) : []),
    [result],
  );
  const searchLinks: JobSearchLink[] = result?.searchLinks ?? [];
  const hasContactInfo = Boolean(contact.name || contact.email || contact.phone);

  const clearCopyTimer = () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  };

  const handleFile = async (file?: File) => {
    if (!file || isReading || isSearching) return;
    setError('');
    setResult(null);
    setCoverLetter('');
    setLetterCopyStatus('idle');
    clearCopyTimer();

    if (file.size > MAX_CV_BYTES) {
      setError('El CV supera el límite de 10 MB.');
      return;
    }

    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const isPdf = extension === 'pdf' || file.type === 'application/pdf';
    const isTxt = extension === 'txt' || file.type.startsWith('text/');
    if (!isPdf && !isTxt) {
      setError('Formato no compatible. Sube un archivo PDF o TXT.');
      return;
    }

    setIsReading(true);
    try {
      const text = isPdf ? await extractPdfText(file) : await file.text();
      const cleanedText = text.trim();
      if (cleanedText.length < 30) {
        throw new Error('El CV no contiene texto suficiente (mínimo 30 caracteres).');
      }
      setCvText(cleanedText);
      setCvName(file.name);
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : 'No pude leer el CV.');
      setCvText('');
      setCvName('');
    } finally {
      setIsReading(false);
    }
  };

  const removeCv = () => {
    if (isReading || isSearching) return;
    setCvName('');
    setCvText('');
    setResult(null);
    setCoverLetter('');
    setLetterCopyStatus('idle');
    setError('');
    clearCopyTimer();
  };

  const analyze = async (event: React.FormEvent<HTMLFormElement>) => {
    if (typeof window === 'undefined') return;
    event.preventDefault();
    if (isSearching || isReading) return;

    const trimmedCv = cvText.trim();
    const trimmedCountry = country.trim();
    const trimmedProfession = profession.trim();

    if (!trimmedCv) {
      setError('Sube un CV en PDF o TXT antes de analizar.');
      return;
    }
    if (trimmedCv.length < 30) {
      setError('El texto del CV es demasiado corto (mínimo 30 caracteres). Revisa el archivo o usa un TXT legible.');
      return;
    }
    if (trimmedCountry.length < 2) {
      setError('Indica el país o región donde buscas empleo (mínimo 2 caracteres).');
      return;
    }
    if (trimmedProfession.length < 2) {
      setError('Indica la profesión o área objetivo (mínimo 2 caracteres).');
      return;
    }

    setError('');
    setResult(null);
    setCoverLetter('');
    setLetterCopyStatus('idle');
    clearCopyTimer();
    setIsSearching(true);
    try {
      const cacheKey = await getJobRadarCacheKey(trimmedCv, trimmedCountry, trimmedProfession);
      const cachedResult = await readJobRadarCache(cacheKey);
      if (cachedResult) {
        setResult(cachedResult);
        return;
      }

      const response = await fetch('/api/tools/job-radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cvText: trimmedCv,
          country: trimmedCountry,
          profession: trimmedProfession,
        }),
      });
      const data = (await response.json().catch(() => null)) as (JobRadarResponse & { error?: string }) | null;
      if (!response.ok) {
        throw new Error(data?.error ?? `No se pudo analizar el perfil (HTTP ${response.status}).`);
      }
      if (!isJobRadarResponse(data)) {
        throw new Error('El servicio devolvió un análisis con formato inválido.');
      }
      writeJobRadarCache(cacheKey, data);
      setResult(data);
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Error al buscar coincidencias.');
    } finally {
      setIsSearching(false);
    }
  };

  const generateCoverLetter = () => {
    if (!result) return;
    const targetProfession = profession.trim() || 'el área seleccionada';
    const targetCountry = country.trim() || 'la ubicación indicada';
    const topSkills = result.profile.skills.slice(0, 4);
    const topJob = result.jobs.find((job) => job.matchScore > 0);
    const roleText = topJob && topJob.title.toLowerCase() !== targetProfession.toLowerCase()
      ? `${targetProfession} (${topJob.title})`
      : targetProfession;
    const contactLine = [contact.email, contact.phone].filter(Boolean).join(' · ');
    const today = new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
    const skillsParagraph = topSkills.length > 0
      ? `Entre mis competencias destacadas se encuentran ${topSkills.join(', ')}. Me interesa especialmente seguir creciendo en ${targetProfession} y aportar compromiso, capacidad de aprendizaje y atención a la calidad del trabajo.`
      : `Me interesa especialmente seguir creciendo en ${targetProfession} y aportar compromiso, capacidad de aprendizaje y atención a la calidad del trabajo.`;

    setCoverLetter([
      'Estimado equipo de selección:',
      `Me dirijo a ustedes para expresar mi interés en oportunidades de ${roleText} en ${targetCountry}. Mi experiencia y formación, resumidas en mi currículum, me han permitido desarrollar una base profesional que deseo aportar a su equipo.`,
      skillsParagraph,
      'Quedo a su disposición para ampliar la información o conversar sobre cómo puedo contribuir a la posición.',
      ['Atentamente,', contact.name || 'Candidato/a', contactLine, today].filter(Boolean).join('\n'),
    ].join('\n\n'));
    setLetterCopyStatus('idle');
    clearCopyTimer();
  };

  const copyCoverLetter = async () => {
    if (!coverLetter) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setLetterCopyStatus('error');
      return;
    }
    try {
      await navigator.clipboard.writeText(coverLetter);
      setLetterCopyStatus('ok');
      clearCopyTimer();
      copyTimerRef.current = setTimeout(() => setLetterCopyStatus('idle'), 1800);
    } catch (copyError) {
      console.warn('[JobRadar] Could not copy cover letter:', copyError);
      setLetterCopyStatus('error');
    }
  };

  const downloadCoverLetter = () => {
    if (!coverLetter || typeof document === 'undefined') return;
    const blob = new Blob([coverLetter], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `carta-presentacion-${toFileSlug(contact.name || profession.trim() || 'yosseling')}.txt`;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="space-y-5" aria-busy={isSearching}>
      <div className="tools-hero">
        <div className="flex flex-wrap items-start gap-4">
          <span className="tools-hero-icon" aria-hidden="true">
            <BriefcaseBusiness size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="tools-eyebrow">Herramientas · Empleo</p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight text-white">Radar de empleo</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/55">
              Analiza tu CV, detecta habilidades y brechas, prepara una carta editable y encuentra búsquedas orientativas en portales externos. No son ofertas verificadas.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="tools-chip" data-tone="cyan"><FileText size={12} /> PDF o TXT hasta 10 MB</span>
              <span className="tools-chip" data-tone="green"><CheckCircle2 size={12} /> Procesado en tu navegador</span>
              <span className="tools-chip" data-tone="purple"><Sparkles size={12} /> Carta editable</span>
            </div>
          </div>
          {result && (
            <span className="tools-chip" data-tone="green">
              <CheckCircle2 size={12} /> Análisis listo
            </span>
          )}
        </div>
      </div>

      <form
        onSubmit={(event) => void analyze(event)}
        className="tools-card space-y-4 p-4 sm:p-5"
        data-accent="cyan"
        aria-label="Analizar currículum"
      >
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="job-radar-cv" className="text-xs font-semibold text-white/80">1 · Sube tu CV</label>
            <span className="text-[11px] text-white/35">PDF con texto seleccionable o TXT</span>
          </div>
          <label
            htmlFor="job-radar-cv"
            onDragOver={(event) => {
              if (isReading || isSearching) return;
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setIsDragging(false);
              if (isReading || isSearching) return;
              void handleFile(event.dataTransfer.files?.[0]);
            }}
            className={`mt-2 flex cursor-pointer flex-wrap items-center gap-3 rounded-2xl border border-dashed px-4 py-4 transition-colors ${
              isDragging
                ? 'border-cyan-300/70 bg-cyan-400/[0.08]'
                : 'border-white/15 bg-black/15 hover:border-cyan-300/45 hover:bg-cyan-400/[0.04]'
            } ${isReading || isSearching ? 'cursor-wait opacity-70' : ''}`}
          >
            <span
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-300/20 bg-cyan-400/10 text-cyan-100"
              aria-hidden="true"
            >
              {isReading ? <LoaderCircle size={18} className="animate-spin" /> : <Upload size={18} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-white/85">
                {isReading ? 'Leyendo CV...' : cvName || 'Arrastra tu CV aquí o haz clic para seleccionarlo'}
              </span>
              <span className="mt-0.5 block text-[11px] text-white/40">
                {cvText
                  ? `Texto extraído: ${cvText.length.toLocaleString('es-ES')} caracteres`
                  : 'Formatos admitidos: .pdf y .txt (máx. 10 MB)'}
              </span>
            </span>
            {cvName && !isReading && (
              <span className="tools-chip" data-tone="cyan">
                <FileText size={12} /> Listo para analizar
              </span>
            )}
            <input
              id="job-radar-cv"
              type="file"
              accept=".pdf,.txt,application/pdf,text/plain"
              className="sr-only"
              disabled={isReading || isSearching}
              onChange={(event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = '';
                void handleFile(file);
              }}
            />
          </label>

          {(cvText || cvName) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {hasContactInfo && <span className="text-[11px] text-white/35">Datos detectados:</span>}
              {contact.name && (
                <span className="tools-chip" data-tone="purple">
                  <User size={12} /> {contact.name}
                </span>
              )}
              {contact.email && (
                <span className="tools-chip" data-tone="cyan">
                  <Mail size={12} /> {contact.email}
                </span>
              )}
              {contact.phone && (
                <span className="tools-chip" data-tone="green">
                  <Phone size={12} /> {contact.phone}
                </span>
              )}
              <button
                type="button"
                onClick={removeCv}
                disabled={isReading || isSearching}
                className="tools-chip pressable ml-auto transition-colors hover:border-red-300/30 hover:bg-red-400/10 hover:text-red-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={12} /> Quitar CV
              </button>
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label htmlFor="job-radar-country" className="space-y-1.5 text-xs font-medium text-white/65">
            <span>2 · País o región</span>
            <input
              id="job-radar-country"
              list="job-radar-countries"
              required
              maxLength={80}
              value={country}
              onChange={(event) => {
                setCountry(event.target.value);
                if (error) setError('');
              }}
              placeholder="Ej.: Panamá, Colombia, España"
              className="tools-input px-3 py-2 text-sm"
            />
            <datalist id="job-radar-countries">
              {COUNTRIES.map((item) => <option key={item} value={item} />)}
            </datalist>
          </label>
          <label htmlFor="job-radar-profession" className="space-y-1.5 text-xs font-medium text-white/65">
            <span>3 · Profesión objetivo</span>
            <input
              id="job-radar-profession"
              list="job-radar-professions"
              required
              maxLength={100}
              value={profession}
              onChange={(event) => {
                setProfession(event.target.value);
                if (error) setError('');
              }}
              placeholder="Ej.: Desarrollador frontend"
              className="tools-input px-3 py-2 text-sm"
            />
            <datalist id="job-radar-professions">
              {PROFESSIONS.map((item) => <option key={item} value={item} />)}
            </datalist>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-[11px] leading-relaxed text-white/35">
            El resultado se guarda en esta sesión hasta 15 minutos. El texto original del CV no se almacena en la caché.
          </p>
          <button
            type="submit"
            disabled={!cvText || isReading || isSearching}
            className="pressable inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-500 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_16px_34px_-18px_rgba(6,182,212,0.95)] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isSearching ? <LoaderCircle size={15} className="animate-spin" /> : <Search size={15} />}
            {isSearching ? 'Analizando CV...' : 'Analizar compatibilidad'}
          </button>
        </div>

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-300/20 bg-red-400/[0.07] px-3 py-2 text-xs leading-relaxed text-red-100">
            <AlertCircle size={14} className="mt-px shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </form>

      {isSearching && (
        <div className="tools-card space-y-2 p-4 sm:p-5" data-accent="blue" role="status" aria-live="polite">
          <p className="flex items-center gap-2 text-sm font-medium text-white/80">
            <LoaderCircle size={15} className="animate-spin text-cyan-200" /> Analizando tu CV...
          </p>
          <p className="text-xs text-white/45">
            Extrayendo habilidades, calculando brechas y ordenando las coincidencias por compatibilidad.
          </p>
          <div className="space-y-2 pt-1" aria-hidden="true">
            <div className="h-2.5 w-2/3 animate-pulse rounded-full bg-white/[0.06]" />
            <div className="h-2.5 w-full animate-pulse rounded-full bg-white/[0.05]" />
            <div className="h-2.5 w-4/5 animate-pulse rounded-full bg-white/[0.04]" />
          </div>
        </div>
      )}

      {!result && !isSearching && (
        <div className="tools-empty">
          <span className="tools-empty-icon" aria-hidden="true">
            <Target size={20} />
          </span>
          <p className="text-sm font-medium text-white/75">Tu análisis aparecerá aquí</p>
          <p className="max-w-md text-xs leading-relaxed text-white/45">
            Sube tu CV, elige país y profesión y pulsa «Analizar compatibilidad». Obtendrás perfil, brechas de habilidades, preguntas de entrevista, carta editable y búsquedas por portal.
          </p>
          <div className="mt-1 flex flex-wrap justify-center gap-1.5 text-[11px]">
            <span className="tools-chip"><CheckCircle2 size={12} /> Perfil y habilidades</span>
            <span className="tools-chip"><Sparkles size={12} /> Preguntas de entrevista</span>
            <span className="tools-chip"><Mail size={12} /> Carta de presentación</span>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <section className="tools-card p-4 sm:p-5" data-accent="blue" aria-labelledby="job-radar-profile-title">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="job-radar-profile-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                  <User size={15} className="text-blue-200" /> Perfil detectado
                </h3>
                <span className="tools-chip" data-tone="blue">
                  {result.profile.skills.length} {result.profile.skills.length === 1 ? 'habilidad' : 'habilidades'}
                </span>
              </div>
              <dl className="mt-3 space-y-1.5 text-xs">
                <div className="flex gap-2">
                  <dt className="shrink-0 text-white/40">Experiencia:</dt>
                  <dd className="text-white/70">{result.profile.experience}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="shrink-0 text-white/40">Formación:</dt>
                  <dd className="text-white/70">{result.profile.education}</dd>
                </div>
              </dl>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {result.profile.skills.length ? result.profile.skills.map((skill) => (
                  <span key={skill} className="tools-chip" data-tone="cyan">{skill}</span>
                )) : (
                  <span className="text-xs leading-relaxed text-white/45">
                    No se detectaron habilidades del catálogo. Añádelas con su nombre exacto en el CV.
                  </span>
                )}
              </div>
            </section>

            <section className="tools-card p-4 sm:p-5" data-accent="amber" aria-labelledby="job-radar-gap-title">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="job-radar-gap-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Sparkles size={15} className="text-amber-200" /> Habilidades por reforzar
                </h3>
                <span className="tools-chip" data-tone="amber">
                  {result.skillGap.length} {result.skillGap.length === 1 ? 'pendiente' : 'pendientes'}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-white/45">
                Sugerencias orientativas para fortalecer tu perfil y su relevancia en filtros ATS.
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {result.skillGap.length ? result.skillGap.map((skill) => (
                  <span key={skill} className="tools-chip" data-tone="amber">{skill}</span>
                )) : (
                  <p className="text-xs text-green-200">No se detectaron brechas en las habilidades clave de este perfil.</p>
                )}
              </div>
            </section>
          </div>

          <section className="tools-card p-4 sm:p-5" data-accent="purple" aria-labelledby="job-radar-interview-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="job-radar-interview-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                <ListChecks size={15} className="text-purple-200" /> Simulador de entrevista
              </h3>
              <span className="tools-chip" data-tone="purple">
                {result.interviewQuestions.length} {result.interviewQuestions.length === 1 ? 'pregunta' : 'preguntas'}
              </span>
            </div>
            <ol className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {result.interviewQuestions.map((question, index) => (
                <li
                  key={question}
                  className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2.5 text-xs leading-relaxed text-white/70"
                >
                  <span className="mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-purple-300/20 bg-purple-400/10 text-[10px] font-semibold text-purple-100">
                    {index + 1}
                  </span>
                  <span>{question}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="tools-card p-4 sm:p-5" data-accent="cyan" aria-labelledby="job-radar-letter-title">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 id="job-radar-letter-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Mail size={15} className="text-cyan-200" /> Carta de presentación
                </h3>
                <p className="mt-1 text-[11px] leading-relaxed text-white/45">
                  Borrador editable con los datos detectados en tu CV.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={generateCoverLetter}
                  className="pressable inline-flex items-center gap-1.5 rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-3 py-2 text-xs font-medium text-cyan-100 transition-colors hover:bg-cyan-400/20"
                >
                  <Mail size={14} /> {coverLetter ? 'Regenerar carta' : 'Generar carta de presentación'}
                </button>
                {coverLetter && (
                  <button
                    type="button"
                    onClick={downloadCoverLetter}
                    className="pressable inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white"
                  >
                    <Download size={13} /> Descargar .txt
                  </button>
                )}
              </div>
            </div>

            {coverLetter ? (
              <div className="mt-3 space-y-2">
                <textarea
                  aria-label="Borrador de carta de presentación"
                  value={coverLetter}
                  onChange={(event) => {
                    setCoverLetter(event.target.value);
                    if (letterCopyStatus !== 'idle') setLetterCopyStatus('idle');
                  }}
                  rows={11}
                  className="tools-input resize-y px-3 py-2.5 text-xs leading-relaxed"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyCoverLetter()}
                    className="pressable inline-flex items-center gap-1.5 rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-3 py-2 text-xs font-medium text-cyan-100 transition-colors hover:bg-cyan-400/20"
                  >
                    {letterCopyStatus === 'ok' ? <Check size={13} /> : <Clipboard size={13} />}
                    {letterCopyStatus === 'ok' ? 'Carta copiada' : 'Copiar carta'}
                  </button>
                  {letterCopyStatus === 'error' && (
                    <p role="alert" className="text-[11px] text-amber-200">
                      No se pudo copiar al portapapeles. Selecciona el texto y cópialo manualmente.
                    </p>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-white/35">
                  Revisa nombre, teléfono y correo antes de enviarla. Puedes editar cualquier frase directamente arriba.
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-white/45">
                Genera un borrador con tu nombre, datos de contacto detectados, habilidades principales y rol objetivo. Podrás editarlo, copiarlo o descargarlo.
              </p>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="job-radar-jobs-title">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div>
                <h3 id="job-radar-jobs-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                  <BriefcaseBusiness size={15} className="text-cyan-200" /> Coincidencias y búsquedas
                </h3>
                <p className="mt-0.5 text-[11px] leading-relaxed text-white/40">
                  Ordenadas por compatibilidad estimada. Los enlaces abren búsquedas externas, no ofertas verificadas.
                </p>
              </div>
              <span className="tools-chip" data-tone="cyan">
                {sortedJobs.length} {sortedJobs.length === 1 ? 'resultado' : 'resultados'}
              </span>
            </div>

            <ul className="space-y-3">
              {sortedJobs.map((job) => {
                const badgeClass = job.matchScore >= 70
                  ? 'border-green-300/25 bg-green-400/10 text-green-100'
                  : job.matchScore >= 40
                    ? 'border-cyan-300/25 bg-cyan-400/10 text-cyan-100'
                    : 'border-amber-300/25 bg-amber-400/10 text-amber-100';
                return (
                  <li key={job.id} className="tools-card tools-card-interactive p-4 sm:p-5" data-accent="cyan">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-white">{job.title}</h4>
                        <p className="mt-1 text-xs text-white/50">{job.company}</p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${badgeClass}`}>
                        {job.matchScore}% compatibilidad
                      </span>
                    </div>

                    <div
                      className="tools-progress mt-3"
                      role="progressbar"
                      aria-label={`Compatibilidad con ${job.title}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={job.matchScore}
                    >
                      <span style={{ width: `${job.matchScore}%` }} />
                    </div>

                    <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-green-200/70">Coincide</p>
                        {job.matchedRequirements.length ? job.matchedRequirements.map((requirement) => (
                          <p key={requirement} className="flex items-start gap-1.5 text-xs text-green-100/80">
                            <Check size={12} className="mt-0.5 shrink-0" />{requirement}
                          </p>
                        )) : <p className="text-xs text-white/45">Sin requisitos coincidentes aún.</p>}
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-amber-200/70">Por cubrir</p>
                        {job.missingRequirements.length ? job.missingRequirements.map((requirement) => (
                          <p key={requirement} className="flex items-start gap-1.5 text-xs text-amber-100/75">
                            <X size={12} className="mt-0.5 shrink-0" />{requirement}
                          </p>
                        )) : <p className="text-xs text-white/45">Cumples todos los requisitos de esta referencia.</p>}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                      <span className="text-[10px] leading-relaxed text-white/40">{job.sourceLabel}</span>
                      <a
                        href={job.applyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="pressable inline-flex items-center gap-1.5 rounded-lg border border-cyan-300/25 bg-cyan-400/10 px-2.5 py-1.5 text-[11px] font-medium text-cyan-100 transition-colors hover:bg-cyan-400/20"
                      >
                        Buscar vacantes <ExternalLink size={12} />
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {searchLinks.length > 0 && (
            <section className="tools-card p-4 sm:p-5" data-accent="blue" aria-labelledby="job-radar-links-title">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="job-radar-links-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Search size={15} className="text-blue-200" /> Continuar la búsqueda en portales
                </h3>
                <span className="tools-chip" data-tone="blue">Búsquedas orientativas</span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-white/45">
                Cada enlace abre una búsqueda con tu profesión y país. Revisa siempre la oferta y la reputación del anunciante antes de compartir datos.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {searchLinks.map((link) => (
                  <a
                    key={`${link.label}-${link.url}`}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="pressable inline-flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.035] px-3 py-2 text-xs font-medium text-white/75 transition-colors hover:border-blue-300/30 hover:bg-blue-400/10 hover:text-white"
                  >
                    <span className="flex flex-col text-left">
                      <span>{link.label}</span>
                      <span className="text-[10px] font-normal leading-snug text-white/40">{link.hint}</span>
                    </span>
                    <ExternalLink size={12} className="mt-0.5 shrink-0 opacity-60" />
                  </a>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </section>
  );
}
