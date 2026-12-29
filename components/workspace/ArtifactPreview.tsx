'use client';

import { designs, aggregate, editableTables, type Design } from '@/lib/studio';
import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Table2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { parsePresentation, type ParsedSlide } from '@/lib/artifact-markdown';

const SLIDE_EASE = [0.23, 1, 0.32, 1] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Presentaciones: parser + visor de diapositivas 16:9
// ─────────────────────────────────────────────────────────────────────────────

export type { ParsedSlide } from '@/lib/artifact-markdown';

function cleanInline(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*>\s?/, '')
    .trim();
}

/** Extrae título, viñetas y párrafos de cada diapositiva (tolerante a # o ##). */
export function parseSlideDeck(markdown: string, fallbackTitle = 'Presentación'): { title: string; slides: ParsedSlide[] } {
  const slides = markdown.trim() ? parsePresentation(markdown, fallbackTitle) : [];
  return { title: slides[0]?.title || fallbackTitle, slides };
}

interface SlideDeckPreviewProps {
  page?: number;
  navigate?: (page: number) => void;
  dark?: string;
  accent?: string;
  effect?: 'fade' | 'push' | 'wipe' | 'none';
  content: string;
  title?: string;
  className?: string;
}

export function SlideDeckPreview({ content, title, className, page, navigate, dark, accent, effect = 'push' }: SlideDeckPreviewProps) {
  const deck = useMemo(() => parseSlideDeck(content, title || 'Presentación'), [content, title]);
  const [selectedIndex, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const reduceMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const slideCount = deck.slides.length;

  const index = Math.min(page ?? selectedIndex, Math.max(0, slideCount - 1));

  const goTo = (next: number) => {
    if (slideCount === 0) return;
    const clamped = Math.max(0, Math.min(slideCount - 1, next));
    if (clamped === index) return;
    setDirection(clamped > index ? 1 : -1);
    setIndex(clamped);
    navigate?.(clamped);
  };

  if (slideCount === 0) return null;
  const slide = deck.slides[index];
  const isCover = index === 0;
  const useCards = !isCover && slide.bullets.length >= 2 && slide.bullets.length <= 4 && slide.paragraphs.length === 0;
  const totalLabel = `${String(index + 1).padStart(2, '0')} / ${String(slideCount).padStart(2, '0')}`;
  const transition = reduceMotion ? { duration: 0.01 } : { duration: 0.24, ease: SLIDE_EASE };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); goTo(index + 1); }
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); goTo(index - 1); }
        if (event.key === 'Home') { event.preventDefault(); goTo(0); }
        if (event.key === 'End') { event.preventDefault(); goTo(slideCount - 1); }
      }}
      aria-label={`Presentación ${deck.title}: diapositiva ${index + 1} de ${slideCount}`}
      className={cn('flex h-full flex-col overflow-hidden bg-[#07070c] outline-none', className)}
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0b0b13] px-4 py-2">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-semibold text-slate-200">{deck.title}</p>
          <p className="text-[10px] text-slate-500">{slideCount} diapositivas · 16:9</p>
        </div>
        <span className="rounded-full border border-violet-400/25 bg-violet-500/10 px-2.5 py-1 font-mono text-[10px] text-violet-200">
          {totalLabel}
        </span>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-5">
        <div className="relative h-full sm:h-auto sm:aspect-video w-full max-w-[1100px] max-h-full overflow-hidden rounded-2xl border border-white/10 shadow-[0_24px_80px_-24px_rgba(124,58,237,0.45)]">
          <div aria-hidden style={dark ? {background:'radial-gradient(ellipse at 95% 100%,#'+accent+'44,transparent 55%),#'+dark} : undefined} className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_12%_8%,rgba(139,92,246,0.28),transparent_46%),radial-gradient(circle_at_92%_96%,rgba(34,211,238,0.18),transparent_42%),linear-gradient(135deg,#0f0b20_0%,#0a0a14_58%,#0b1220_100%)]" />
          <div aria-hidden style={{background:accent ? '#'+accent : undefined}} className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-violet-500 via-fuchsia-400 to-cyan-300" />

          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={index}
              custom={direction}
              initial={effect === 'none' ? false : reduceMotion || effect === 'fade' ? {opacity:0} : {opacity:0, transform:effect === 'wipe' ? 'translateY(20px)' : 'translateX(' + direction*28 + 'px)'}}
              animate={{ opacity: 1, transform:'translate(0px,0px)' }}
              exit={{opacity:0}}
              transition={effect === 'none' ? {duration:0} : transition}
              className="relative flex h-full w-full flex-col overflow-y-auto break-words px-[6%] py-[5.5%] text-white"
            >
              {isCover ? (
                <div className="flex min-h-full flex-col justify-center">
                  <span className="mb-auto inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[10px] font-medium uppercase tracking-[0.22em] text-violet-200">
                    Presentación
                  </span>
                  <h1 className="max-w-[92%] text-[clamp(1.35rem,3.4vw,2.9rem)] font-bold leading-[1.08] tracking-[-0.02em] text-white">
                    {slide.title}
                  </h1>
                  {slide.paragraphs.length > 0 && (
                    <p className="mt-4 max-w-[78%] text-[clamp(0.72rem,1.35vw,1.05rem)] leading-relaxed text-slate-300">
                      {slide.paragraphs.join(' ')}
                    </p>
                  )}
                  {slide.bullets.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {slide.bullets.map((bullet, bulletIndex) => (
                        <span key={bulletIndex} className="rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[clamp(0.64rem,1vw,0.82rem)] text-slate-200">
                          {bullet}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-auto flex items-center gap-3 pt-6 text-[10px] uppercase tracking-[0.18em] text-slate-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
                    Creado con Yosseling
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-3">
                    <span className="mt-[0.35em] flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-violet-300/30 bg-violet-500/15 font-mono text-[11px] font-semibold text-violet-200">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <h2 className="min-w-0 text-[clamp(1.05rem,2.35vw,2rem)] font-bold leading-[1.14] tracking-[-0.015em] text-white">
                      {slide.title}
                    </h2>
                  </div>

                  <div className="mt-[4.5%] min-h-0 flex-1 overflow-y-auto">
                    {useCards ? (
                      <div className={cn('grid min-h-full gap-2', slide.bullets.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
                        {slide.bullets.map((bullet, bulletIndex) => (
                          <div
                            key={bulletIndex}
                            className="flex min-h-0 flex-col justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.045] p-[4%] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                          >
                            <span className="h-1 w-7 rounded-full bg-gradient-to-r from-violet-400 to-cyan-300" />
                            <p className="text-[clamp(0.7rem,1.25vw,1rem)] font-medium leading-snug text-slate-100">{bullet}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="flex min-h-full flex-col justify-center gap-3">
                        {slide.paragraphs.length > 0 && (
                          <p className="text-[clamp(0.72rem,1.3vw,1rem)] leading-relaxed text-slate-300">
                            {slide.paragraphs.join(' ')}
                          </p>
                        )}
                        {slide.bullets.length > 0 && (
                          <ul className="space-y-[1.7%]">
                            {slide.bullets.map((bullet, bulletIndex) => (
                              <li key={bulletIndex} className="flex items-start gap-2.5 text-[clamp(0.7rem,1.22vw,0.98rem)] leading-snug text-slate-100">
                                <span className="mt-[0.5em] h-1.5 w-1.5 shrink-0 rounded-full bg-gradient-to-br from-violet-300 to-cyan-300" />
                                <span>{bullet}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {slide.notes.length > 0 && (
        <details key={index} className="max-h-[35%] overflow-y-auto border-t border-white/10 px-4 text-sm text-slate-300">
          <summary className="cursor-pointer py-3 text-violet-200">Notas del presentador</summary>
          <p className="whitespace-pre-wrap break-words pb-3">{slide.notes.join('\n')}</p>
        </details>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] bg-[#0b0b13] px-4 py-2.5">
        <button
          type="button"
          onClick={() => goTo(index - 1)}
          disabled={index === 0}
          aria-label="Diapositiva anterior"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronLeft size={16} />
        </button>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-x-auto">
          {deck.slides.length <= 16 ? deck.slides.map((item, dotIndex) => (
            <button
              key={dotIndex}
              type="button"
              onClick={() => goTo(dotIndex)}
              aria-label={`Ir a la diapositiva ${dotIndex + 1}: ${item.title}`}
              aria-current={dotIndex === index ? 'true' : undefined}
              className={cn(
                'h-1.5 rounded-full transition-all duration-200',
                dotIndex === index ? 'w-5 bg-violet-300' : 'w-1.5 bg-white/20 hover:bg-white/40',
              )}
            />
          )) : (
            <span className="truncate text-[10px] text-slate-500">{slide.title}</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => goTo(index + 1)}
          disabled={index >= slideCount - 1}
          aria-label="Siguiente diapositiva"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Hojas de cálculo: parser de tablas Markdown por hoja + visor tabular
// ─────────────────────────────────────────────────────────────────────────────

export interface ParsedSheet {
  name: string;
  rows: string[][];
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cleanInline(cell));
}

export function parseSpreadsheet(markdown: string): ParsedSheet[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sheets: ParsedSheet[] = [];
  let current: ParsedSheet | null = null;

  const ensureSheet = (name = 'Datos') => {
    if (!current) {
      current = { name, rows: [] };
      sheets.push(current);
    }
    return current;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) { current = current && current.rows.length > 0 ? current : current; continue; }
    const sheetHeading = line.match(/^#{1,3}\s*(?:Hoja|Sheet)\s*[:\-–]\s*(.+)$/i);
    if (sheetHeading) {
      current = { name: cleanInline(sheetHeading[1]) || `Hoja ${sheets.length + 1}`, rows: [] };
      sheets.push(current);
      continue;
    }
    if (/^#{2,3}\s+/.test(line) && sheets.length === 0) {
      current = { name: cleanInline(line.replace(/^#{2,3}\s+/, '')), rows: [] };
      sheets.push(current);
      continue;
    }
    if (line.startsWith('|')) {
      if (/^\|?[\s:|-]+\|?$/.test(line)) continue;
      const cells = splitTableRow(line);
      if (cells.some((cell) => cell.length > 0)) ensureSheet().rows.push(cells);
    }
  }
  return sheets.filter((sheet) => sheet.rows.length >= 2);
}

interface SpreadsheetPreviewProps {
  design?: Design;
  content: string;
  title?: string;
  className?: string;
}

export function SpreadsheetPreview({ content, title, className, design='classic' }: SpreadsheetPreviewProps) {
  const sheets = useMemo(() => {
    const tables = editableTables(content);
    return tables.length ? tables : parseSpreadsheet(content);
  }, [content]);
  const theme = designs[design];
  const [selectedSheet, setActive] = useState(0);
  const active = Math.min(selectedSheet, Math.max(0, sheets.length - 1));
  if (sheets.length === 0) return null;
  const sheet = sheets[active];
  const header = sheet.rows[0] ?? [];
  const body = sheet.rows.slice(1);
  const columnCount = body.reduce((n,row) => Math.max(n,row.length),Math.max(header.length,1));

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-[#0a0b10]', className)}>
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0d0e15] px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Table2 size={14} className="shrink-0 text-emerald-300" />
          <p className="truncate text-[11px] font-semibold text-slate-200">{title || 'Hoja de cálculo'}</p>
        </div>
        <span className="text-[10px] text-slate-500">{sheets.length} hoja(s) · {body.length} fila(s)</span>
      </div>
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.06] bg-[#0c0d13] px-3 py-1.5">
        {sheets.map((item, itemIndex) => (
          <button
            key={`${item.name}-${itemIndex}`}
            type="button"
            onClick={() => setActive(itemIndex)}
            aria-pressed={itemIndex === active}
            className={cn(
              'shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
              itemIndex === active ? 'bg-emerald-500/15 text-emerald-200' : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
            )}
          >
            {item.name}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="min-w-full border-collapse text-left text-[11px]">
          <thead style={{background:'#'+theme.accent}} className="sticky top-0 z-10 bg-[#141722]">
            <tr>
              <th className="w-9 border-b border-r border-white/[0.08] bg-[#11131c] px-2 py-2 text-center font-mono text-[10px] font-normal text-slate-500">#</th>
              {Array.from({ length: columnCount }, (_, columnIndex) => (
                <th key={columnIndex} className="whitespace-nowrap border-b border-r border-white/[0.08] px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                  {header[columnIndex] ?? ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, rowIndex) => (
              <tr key={rowIndex} style={{background:rowIndex % 2 ? '#'+theme.dark : '#'+theme.ink}} className={rowIndex % 2 === 0 ? 'bg-[#0d0e15]' : 'bg-[#0b0c12]'}>
                <td className="border-b border-r border-white/[0.05] bg-[#10121a] px-2 py-1.5 text-center font-mono text-[10px] text-slate-600">{rowIndex + 1}</td>
                {Array.from({ length: columnCount }, (_, columnIndex) => {
                  const raw = row[columnIndex] ?? '';
                  const value = raw.startsWith('=') ? aggregate(raw,sheet.rows)?.result.toLocaleString('es') ?? raw : raw;
                  const numeric = /^[-+]?[$€£]?\s?\d[\d.,]*\s?%?$/.test(value.trim());
                  return (
                    <td key={columnIndex} className={cn('max-w-[340px] truncate border-b border-r border-white/[0.05] px-3 py-1.5 text-slate-200', numeric && 'text-right font-mono text-emerald-100')} title={value}>
                      {value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
