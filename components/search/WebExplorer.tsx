'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Clock,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

function looksLikeUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /^https?:\/\//i.test(trimmed) || /^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(trimmed);
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function formatTime(timestamp: number | null): string {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export function WebExplorer() {
  const {
    isWebExplorerOpen,
    closeWebExplorer,
    searchEngine,
    runWebSearch,
    browseWebPage,
    webPage,
    webPageLoading,
    webPageError,
    isStreaming,
    sendMessage,
  } = useAppStore();
  const lastQuery = searchEngine.query ?? '';
  const [draft, setDraft] = useState<{ text: string; source: string } | null>(null);
  // Un campo borrado sigue vacío hasta que otra búsqueda aporta una consulta nueva.
  const query = draft && (draft.text || draft.source === lastQuery) ? draft.text : lastQuery;
  const editQuery = (text: string) => setDraft({ text, source: lastQuery });
  const [readerOpen, setReaderOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!isWebExplorerOpen) return;
    const previousActive = document.activeElement as HTMLElement | null;
    inputRef.current?.focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (readerOpen && !webPageLoading) setReaderOpen(false);
        else closeWebExplorer();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      previousActive?.focus?.();
    };
  }, [isWebExplorerOpen, readerOpen, webPageLoading, closeWebExplorer]);

  const handleSubmit = useCallback((event?: React.FormEvent) => {
    event?.preventDefault();
    const value = query.trim();
    if (!value) return;
    if (looksLikeUrl(value)) {
      setReaderOpen(true);
      void browseWebPage(value);
    } else {
      setDraft(null);
      void runWebSearch(value);
      setReaderOpen(false);
    }
  }, [query, browseWebPage, runWebSearch]);

  const openResult = useCallback((url: string) => {
    setReaderOpen(true);
    void browseWebPage(url);
  }, [browseWebPage]);

  const askYosselingAboutPage = useCallback(() => {
    if (!webPage || !webPage.text || isStreaming) return;
    const snippet = webPage.text.slice(0, 7000);
    const prompt = `Lee y analiza esta página web para mí:\n\nTítulo: ${webPage.title}\nURL: ${webPage.url}\n${webPage.description ? `Descripción: ${webPage.description}\n` : ''}\nContenido:\n${snippet}\n\nDime lo más importante en español y responde cualquier duda que pueda surgir de este contenido.`;
    closeWebExplorer();
    void sendMessage(prompt);
  }, [webPage, isStreaming, closeWebExplorer, sendMessage]);

  const results = searchEngine.results;
  const hasResults = results.length > 0;
  const loading = searchEngine.loading;
  const showReader = readerOpen || Boolean(webPageLoading);
  const currentPage = webPage;
  const pageLoading = webPageLoading || Boolean(currentPage?.loading);

  const motionProps = useMemo(() => (
    reduceMotion
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.12 } }
      : {
          initial: { opacity: 0, y: 18, scale: 0.985 },
          animate: { opacity: 1, y: 0, scale: 1 },
          exit: { opacity: 0, y: 12, scale: 0.985 },
          transition: { duration: 0.22, ease: EASE_OUT },
        }
  ), [reduceMotion]);

  return (
    <AnimatePresence>
      {isWebExplorerOpen && (
        <motion.div
          key="web-explorer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[85] flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeWebExplorer();
          }}
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby="web-explorer-title"
            {...motionProps}
            className="relative flex h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl border border-cyan-300/15 bg-[#0b0d16]/97 shadow-2xl shadow-black/60 sm:h-[86dvh] sm:rounded-2xl"
          >
            {/* Header */}
            <header className="flex shrink-0 items-center gap-3 border-b border-white/[0.07] px-4 py-3 sm:px-5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/25 to-blue-500/15 text-cyan-200">
                <Globe size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="web-explorer-title" className="text-sm font-semibold text-white">
                  Buscador y navegador web
                </h2>
                <p className="hidden text-[11px] text-[#B3B3B3]/60 sm:block">
                  Búsqueda real en internet en tiempo real y lectura de páginas para Yosseling
                </p>
              </div>
              <button
                type="button"
                onClick={closeWebExplorer}
                aria-label="Cerrar buscador web"
                className="icon-btn rounded-lg p-2 text-[#B3B3B3] hover:bg-white/5 hover:text-white"
              >
                <X size={17} />
              </button>
            </header>

            {/* Search bar */}
            <form onSubmit={handleSubmit} className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 py-3 sm:px-5">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 focus-within:border-cyan-300/40">
                <Search size={15} className="shrink-0 text-cyan-200/80" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => editQuery(event.target.value)}
                  placeholder="Busca en internet o pega una URL para leerla…"
                  aria-label="Consulta o URL"
                  className="h-10 w-full min-w-0 bg-transparent text-sm text-white outline-none placeholder:text-[#B3B3B3]/40"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => { editQuery(''); inputRef.current?.focus(); }}
                    className="icon-btn rounded p-1 text-[#B3B3B3] hover:bg-white/10 hover:text-white"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={!query.trim() || loading}
                className="pressable inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 px-3.5 text-xs font-medium text-white shadow-lg shadow-cyan-950/40 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 sm:px-4"
              >
                {loading ? <Loader2 size={14} className="animate-spin" /> : looksLikeUrl(query) ? <BookOpen size={14} /> : <Search size={14} />}
                <span className="hidden sm:inline">{looksLikeUrl(query) ? 'Abrir página' : 'Buscar'}</span>
              </button>
            </form>

            {/* Body */}
            <div className="flex min-h-0 flex-1">
              {/* Results column */}
              <div className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col border-r border-white/[0.06]',
                showReader ? 'hidden md:flex md:max-w-[44%]' : 'flex',
              )}>
                <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-2.5 text-[11px] text-[#B3B3B3]/70 sm:px-5">
                  <span className="truncate">
                    {searchEngine.query
                      ? <>Resultados para <span className="text-white/85">“{searchEngine.query}”</span></>
                      : 'Escribe una consulta para buscar en la web'}
                  </span>
                  {searchEngine.timestamp && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[#B3B3B3]/45">
                      <Clock size={10} /> {formatTime(searchEngine.timestamp)}
                    </span>
                  )}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 sm:px-3">
                  {loading && (
                    <div className="space-y-2 p-2" aria-live="polite" aria-busy="true">
                      {[0, 1, 2, 3].map(index => (
                        <div key={index} className="rounded-xl border border-white/[0.05] bg-white/[0.02] p-3">
                          <div className="mb-2 h-3 w-2/3 animate-pulse rounded bg-white/[0.07]" />
                          <div className="mb-1.5 h-2.5 w-full animate-pulse rounded bg-white/[0.05]" />
                          <div className="h-2.5 w-4/5 animate-pulse rounded bg-white/[0.05]" />
                        </div>
                      ))}
                    </div>
                  )}

                  {!loading && searchEngine.error && (
                    <div role="alert" className="m-2 flex items-start gap-2 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] p-3 text-xs text-amber-100/90">
                      <AlertCircle size={14} className="mt-0.5 shrink-0" />
                      <span>{searchEngine.error}</span>
                    </div>
                  )}

                  {!loading && !hasResults && !searchEngine.error && (
                    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-300/15 bg-cyan-400/[0.06] text-cyan-200/80">
                        <Globe size={22} />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-white/85">
                          {searchEngine.query ? 'Sin resultados directos' : 'Explora internet desde aquí'}
                        </p>
                        <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-[#B3B3B3]/60">
                          {searchEngine.query
                            ? 'Prueba con otras palabras clave o abre la búsqueda directamente en DuckDuckGo.'
                            : 'Busca noticias, datos actuales o abre cualquier página web para leerla y preguntarle a Yosseling sobre ella.'}
                        </p>
                      </div>
                      {searchEngine.query && (
                        <button
                          type="button"
                          onClick={() => openResult(`https://duckduckgo.com/?q=${encodeURIComponent(searchEngine.query ?? '')}`)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300/25 bg-cyan-400/10 px-3 py-1.5 text-xs text-cyan-100 hover:bg-cyan-400/20"
                        >
                          Abrir búsqueda en DuckDuckGo <ExternalLink size={12} />
                        </button>
                      )}
                    </div>
                  )}

                  {!loading && hasResults && (
                    <ul className="space-y-1.5">
                      {results.map((result, index) => (
                        <motion.li
                          key={`${result.url}-${index}`}
                          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.18, delay: Math.min(index * 0.025, 0.16), ease: EASE_OUT }}
                        >
                          <div className="group rounded-xl border border-transparent p-2.5 transition-colors hover:border-cyan-300/15 hover:bg-cyan-300/[0.04] sm:p-3">
                            <button
                              type="button"
                              onClick={() => openResult(result.url)}
                              className="block w-full text-left"
                            >
                              <span className="flex items-center gap-2">
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-cyan-400/10 text-[10px] font-semibold text-cyan-200/80">
                                  {index + 1}
                                </span>
                                <span className="line-clamp-2 text-[13px] font-medium leading-snug text-cyan-100 group-hover:text-white">
                                  {result.title}
                                </span>
                              </span>
                              <span className="mt-1 flex min-w-0 items-center gap-1.5 pl-7 text-[10px] text-emerald-200/60">
                                <Link2 size={10} className="shrink-0" />
                                <span className="truncate">{hostnameOf(result.url)}</span>
                                {result.source && (
                                  <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-px text-[9px] text-white/45">{result.source}</span>
                                )}
                              </span>
                              {result.snippet && (
                                <span className="mt-1.5 line-clamp-3 block pl-7 text-[11px] leading-relaxed text-[#B3B3B3]/75">
                                  {result.snippet}
                                </span>
                              )}
                            </button>
                            <div className="mt-1.5 flex items-center gap-2 pl-7">
                              <button
                                type="button"
                                onClick={() => openResult(result.url)}
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-cyan-200/75 hover:bg-cyan-400/10 hover:text-cyan-100"
                              >
                                <BookOpen size={11} /> Leer aquí
                              </button>
                              <a
                                href={result.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-[#B3B3B3]/60 hover:bg-white/5 hover:text-white"
                              >
                                <ExternalLink size={11} /> Abrir en pestaña
                              </a>
                            </div>
                          </div>
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Reader column */}
              {showReader && (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#080a12]">
                  <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.05] px-3 py-2.5 sm:px-4">
                    <button
                      type="button"
                      onClick={() => setReaderOpen(false)}
                      className="icon-btn inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] text-[#B3B3B3] hover:bg-white/5 hover:text-white md:hidden"
                    >
                      <ArrowLeft size={13} /> Resultados
                    </button>
                    <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#B3B3B3]/60">
                      <BookOpen size={12} className="shrink-0 text-cyan-200/70" />
                      <span className="truncate">Lector de páginas</span>
                    </span>
                    {currentPage?.url && !pageLoading && (
                      <a
                        href={currentPage.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10px] text-cyan-200/70 hover:bg-cyan-400/10 hover:text-cyan-100"
                      >
                        <ExternalLink size={11} /> <span className="hidden sm:inline">Original</span>
                      </a>
                    )}
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                    {pageLoading && (
                      <div className="space-y-3" aria-live="polite" aria-busy="true">
                        <div className="flex items-center gap-2 text-xs text-cyan-200/80">
                          <Loader2 size={14} className="animate-spin" /> Abriendo la página…
                        </div>
                        <div className="h-5 w-3/4 animate-pulse rounded bg-white/[0.08]" />
                        <div className="h-3 w-1/3 animate-pulse rounded bg-white/[0.05]" />
                        <div className="space-y-2 pt-3">
                          {[0, 1, 2, 3, 4, 5].map(index => (
                            <div key={index} className="h-3 animate-pulse rounded bg-white/[0.05]" style={{ width: `${92 - (index % 3) * 12}%` }} />
                          ))}
                        </div>
                      </div>
                    )}

                    {!pageLoading && webPageError && (
                      <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-red-300/20 bg-red-400/[0.06] p-4">
                        <div className="flex items-start gap-2 text-xs text-red-200/90">
                          <AlertCircle size={15} className="mt-0.5 shrink-0" />
                          <span>{webPageError}</span>
                        </div>
                        <p className="text-[11px] text-[#B3B3B3]/55">
                          Algunas páginas bloquean la lectura automática. Puedes abrirla en una pestaña nueva o probar con otra fuente.
                        </p>
                      </div>
                    )}

                    {!pageLoading && !webPageError && currentPage && (
                      <article>
                        <p className="mb-1 flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-emerald-200/60">
                          <Globe size={11} /> {currentPage.siteName || hostnameOf(currentPage.url)}
                        </p>
                        <h3 className="text-balance text-lg font-semibold leading-snug text-white">
                          {currentPage.title}
                        </h3>
                        <p className="mt-1 truncate text-[11px] text-cyan-200/50">{currentPage.url}</p>
                        {currentPage.description && (
                          <p className="mt-3 rounded-xl border border-white/[0.06] bg-white/[0.03] p-3 text-xs leading-relaxed text-[#D6D6E0]/80">
                            {currentPage.description}
                          </p>
                        )}
                        <div className="mt-4 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#D9D9E3]/85">
                          {currentPage.text || 'La página no contiene texto legible.'}
                        </div>
                        {currentPage.truncated && (
                          <p className="mt-3 text-[10px] text-amber-200/60">
                            El texto se recortó por longitud; abre la página original para leer el resto.
                          </p>
                        )}

                        {currentPage.links?.length > 0 && (
                          <div className="mt-6 border-t border-white/[0.06] pt-4">
                            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[#B3B3B3]/50">
                              Enlaces de esta página
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {currentPage.links.slice(0, 10).map((link) => (
                                <button
                                  key={link.url}
                                  type="button"
                                  onClick={() => openResult(link.url)}
                                  className="max-w-full truncate rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 text-left text-[11px] text-[#B3B3B3] transition-colors hover:border-cyan-300/25 hover:bg-cyan-300/[0.06] hover:text-cyan-100"
                                  title={link.title}
                                >
                                  {link.title}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-2 border-t border-white/[0.06] bg-[#080a12]/95 py-3 backdrop-blur">
                          <button
                            type="button"
                            disabled={!currentPage.text || isStreaming}
                            onClick={askYosselingAboutPage}
                            className="pressable inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg shadow-purple-950/40 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Sparkles size={14} /> Preguntar a Yosseling sobre esta página
                          </button>
                          <span className="text-[10px] text-[#B3B3B3]/45">
                            Se enviará el contenido al chat como contexto.
                          </span>
                        </div>
                      </article>
                    )}

                    {!pageLoading && !webPageError && !currentPage && (
                      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                        <BookOpen size={22} className="text-cyan-200/50" />
                        <p className="text-sm text-white/75">Abre un resultado para leerlo aquí</p>
                        <p className="max-w-xs text-xs text-[#B3B3B3]/55">
                          Verás el título, la descripción, el contenido principal y los enlaces de la página.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer hint */}
            <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-2 text-[10px] text-[#B3B3B3]/45 sm:px-5">
              <span className="inline-flex items-center gap-1.5">
                <Send size={10} /> Preguntas con datos actuales usan búsqueda real en internet.
              </span>
              <span className="hidden sm:inline">Esc para cerrar</span>
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
