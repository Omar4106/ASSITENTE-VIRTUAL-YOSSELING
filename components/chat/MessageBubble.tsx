'use client';

import { requestSceneVisual } from '@/components/avatar/scene-visual';
import { getRuntimeMode } from '@/lib/yosseling-engine';
import { splitIllustratedResponse } from '@/lib/illustrations';
import { memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useState, useCallback, useEffect } from 'react';
import Image from 'next/image';
import { AnimatePresence, motion } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { Copy, Check, RefreshCw, CreditCard as Edit2, Trash2, Volume2, ThumbsUp, ThumbsDown, MoveHorizontal as MoreHorizontal, User, Download, Brain, ChevronDown } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { useHydrated } from '@/components/ui/ClientOnly';
import type { Message } from '@/types';
import { cn } from '@/lib/utils';
import { openTaskPanel } from '@/lib/task-panel';
import { socialLinks } from '@/lib/social-links';
import { MediaDownloader } from './MediaDownloader';

interface Props {
  message: Message;
  chatId: string;
  onSpeak?: (text: string) => void;
}

function CodeBlock({ language, children }: { language: string; children: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(children);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const extMap: Record<string, string> = {
      powershell: 'ps1', bash: 'sh', python: 'py', javascript: 'js',
      typescript: 'ts', sql: 'sql', html: 'html', css: 'css', json: 'json',
      java: 'java', c: 'c', cpp: 'cpp', text: 'txt',
    };
    const ext = extMap[language] ?? 'txt';
    const blob = new Blob([children], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yosseling_script.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative group my-3 rounded-xl overflow-hidden border border-white/[0.08]">
      <div className="flex items-center justify-between px-4 py-2 bg-[#1A1B26] border-b border-white/[0.08]">
        <span className="text-xs text-[#B3B3B3] font-mono">{language || 'text'}</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleDownload}
            className="pressable-sm flex items-center gap-1.5 rounded px-1 text-xs text-[#B3B3B3] hover:text-purple-300"
          >
            <Download size={12} />
            Descargar
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="pressable-sm flex items-center gap-1.5 rounded px-1 text-xs text-[#B3B3B3] hover:text-white"
          >
            {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
      </div>
      <SyntaxHighlighter
        language={language || 'text'}
        style={oneDark}
        customStyle={{
          margin: 0,
          borderRadius: 0,
          background: '#0D0E14',
          fontSize: '13px',
          lineHeight: '1.6',
        }}
        PreTag="div"
      >
        {children}
      </SyntaxHighlighter>
    </div>
  );
}

const GENERAR_IMAGEN_REGEX = /\[GENERAR_IMAGEN:\s*([^\]]+)\]/i;
const GENERAR_DIAGRAMA_REGEX = /\[GENERAR_DIAGRAMA:\s*([^\]]+)\]/i;
const GENERAR_FICHA_REGEX = /\[GENERAR_FICHA:\s*([^]]+)\]/i;
const GENERAR_TABLA_REGEX = /\[GENERAR_TABLA:\s*([^\]]+)\]/i;

// Componentes para diagramas (SVG dinámico)
interface DiagramFlowProps {
  elements: Array<{ text: string; type: 'process' | 'decision' | 'data' }>;
}

function DiagramFlow({ elements }: DiagramFlowProps): JSX.Element {
  const width = Math.max(300, elements.length * 150);
  const y = 55;

  const svgElements = elements.map((el, i) => {
    const x = i * 150 + 75;
    let shape;
    if (el.type === 'decision') {
      shape = (
        <polygon points={`${x},${y + 30} ${x + 40},${y + 55} ${x},${y + 80} ${x - 40},${y + 55}`} />
      );
    } else if (el.type === 'data') {
      shape = (
        <rect x={x - 35} y={y + 30} width={70} height={50} rx={4} />
      );
    } else {
      shape = (
        <rect x={x - 50} y={y + 25} width={100} height={60} rx={4} />
      );
    }
    return (
      <g key={i}>
        {shape}
        <text x={x} y={y + 50} textAnchor="middle" fill="white" fontSize="9" fontWeight="bold">
          {el.text}
        </text>
      </g>
    );
  });

  return (
    <svg width={width} height={110} viewBox={`0 0 ${width} 110`} className="mx-auto">
      <defs>
        <marker id="arrowhead" markerWidth="6" markerHeight="6" refX="0" refY="3" orient="auto">
          <path d="M0,0 L0,6 L6,3 z" fill="#8b5cf6" />
        </marker>
      </defs>
      {svgElements}
      {[...Array(elements.length - 1)].map((_, i) => {
        const x1 = i * 150 + 125;
        const y1 = 55;
        const x2 = (i + 1) * 150 + 25;
        const y2 = 55;
        if (elements[i].type === 'decision') {
          return (
            <path
              key={`arrow-${i}`}
              d={`M${x1 + 40},${y1} L${x2 - 10},${y1 - 20} L${x2 - 10},${y2 + 20} L${x2 - 10},${y2}`}
              fill="none"
              stroke="#8b5cf6"
              strokeWidth={2}
              markerEnd="url(#arrowhead)"
            />
          );
        } else if (elements[i + 1].type === 'decision') {
          return (
            <path
              key={`arrow-${i}`}
              d={`M${x1},${y1} L${x2 - 10},${y1} L${x2 - 10},${y2 - 20} L${x2 - 10},${y2}`}
              fill="none"
              stroke="#8b5cf6"
              strokeWidth={2}
              markerEnd="url(#arrowhead)"
            />
          );
        } else {
          return (
            <line
              key={`arrow-${i}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#8b5cf6"
              strokeWidth={2}
              markerEnd="url(#arrowhead)"
            />
          );
        }
      })}
    </svg>
  );
}

// Componente para fichas educativas (símbolos patrios)
interface FichaPatrioticaProps {
  titulo: string;
  contenido: string;
  tema: 'argentina' | 'mexico' | 'colombia' | 'espana';
}

function FichaPatriotica({ titulo, contenido, tema }: FichaPatrioticaProps): JSX.Element {
  const colores = {
    argentina: { bg: 'bg-gradient-to-br from-blue-900/10 to-red-900/10', border: 'border-blue-500/30' },
    mexico: { bg: 'bg-gradient-to-br from-red-900/10 to-green-900/10', border: 'border-red-500/30' },
    colombia: { bg: 'bg-gradient-to-br from-yellow-600/10 to-blue-900/10', border: 'border-yellow-600/30' },
    espana: { bg: 'bg-gradient-to-br from-red-100/10 to-yellow-200/10', border: 'border-red-500/30' },
  };

  const config = colores[tema] || colores.argentina;

  return (
    <div className={`mt-3 rounded-xl border ${config.border} ${config.bg} p-3`}>
      <h4 className="text-xs font-bold text-white mb-1.5">{titulo}</h4>
      <p className="text-[12px] leading-relaxed text-slate-200 whitespace-pre-wrap">{contenido}</p>
    </div>
  );
}

// Componente para tablas
interface RegisteredTableProps {
  cabeceras: string[];
  filas: string[][];
  clase: string;
}

function RegisteredTable({ cabeceras, filas, clase }: RegisteredTableProps): JSX.Element {
  const anchoCabecera = Math.max(...cabeceras.map(c => c.length)) * 12;

  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-[#0D0E14]">
      <table className={`min-w-full text-sm table-auto ${clase}`}>
        <thead>
          <tr className="border-b border-white/10">
            {cabeceras.map((c, i) => (
              <th
                key={i}
                className="border-r border-white/5 px-3 py-2 text-left bg-white/5 text-white font-medium whitespace-nowrap"
                style={{ minWidth: i === 0 ? anchoCabecera + 'px' : undefined }}
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i} className={i % 2 === 0 ? 'bg-white/[0.01]' : ''}>
              {f.map((c, j) => (
                <td
                  key={j}
                  className="border-r border-white/5 px-3 py-2 text-[#B3B3B3] whitespace-nowrap"
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AutoIllustration({ prompt, chatId, messageId }: { prompt: string; chatId: string; messageId: string }) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const visual = await requestSceneVisual(chatId,messageId,prompt);
        if (!cancelled) setImageUrl(visual.url);
      } catch {
        if (!cancelled) {
          setError('Error de red al generar la imagen.');
          setImageUrl(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [prompt, retryToken, chatId, messageId]);

  if (loading) {
    return (
      <div className="mt-3 relative overflow-hidden rounded-2xl bg-gradient-to-br from-cyan-500/5 via-purple-500/10 to-transparent aspect-square max-h-[400px] w-full flex flex-col items-center justify-center gap-3">
        <div className="relative h-14 w-14">
          <span className="absolute inset-0 rounded-full border-2 border-cyan-400/30 border-t-cyan-300 animate-spin" />
          <span className="absolute inset-2 rounded-full border-2 border-purple-400/20 border-b-purple-300 animate-spin" style={{ animationDirection: 'reverse', animationDuration: '1.2s' }} />
        </div>
        <p className="text-xs text-cyan-100/80 font-medium">Generando imagen HD 1024×1024…</p>
        <p className="text-[10px] text-[#B3B3B3]/70">Sin marcas de agua · SDXL</p>
      </div>
    );
  }

  if (error || !imageUrl) {
    return (
      <div className="mt-3 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-3 text-xs text-red-200/90 flex items-center justify-between gap-2">
        <span>{error ?? 'No se pudo generar la imagen.'}</span>
        <button
          type="button"
          onClick={() => setRetryToken(t => t + 1)}
          className="shrink-0 rounded-lg border border-white/10 px-2 py-1 text-[11px] hover:bg-white/5"
        >
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <a data-scene-illustration="true" href={imageUrl} target="_blank" rel="noopener noreferrer" download={imageUrl.startsWith("data:image/")?"ilustracion."+ (imageUrl.startsWith("data:image/webp")?"webp":imageUrl.startsWith("data:image/jpeg")?"jpg":"png"):undefined} className="mt-3 block overflow-hidden rounded-2xl bg-white/[0.03]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageUrl}
        alt="Ilustración de Yosseling"
        className="max-h-[400px] w-full object-cover"
      />
    </a>
  );
}

export const MessageBubble = memo(function MessageBubble({ message, chatId, onSpeak }: Props) {
  const { deleteMessage, regenerateResponse, editMessage, settings } = useAppStore(useShallow(state => ({
    deleteMessage: state.deleteMessage,
    regenerateResponse: state.regenerateResponse,
    editMessage: state.editMessage,
    settings: state.settings,
  })));
  const isMounted = useHydrated();
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState(message.content);

  const isUser = message.role === 'user';
  const [reasoningOpen, setReasoningOpen] = useState(false);

  // Detectar y extraer tipos especiales de prompts
  const generarDiagramaMatch = !isUser && message.content ? message.content.match(GENERAR_DIAGRAMA_REGEX) : null;
  const generarDiagramaPrompt = generarDiagramaMatch?.[1]?.trim() ?? null;

  const generarFichaMatch = !isUser && message.content ? message.content.match(GENERAR_FICHA_REGEX) : null;
  const generarFichaPrompt = generarFichaMatch?.[1]?.trim() ?? null;

  const generarTablaMatch = !isUser && message.content ? message.content.match(GENERAR_TABLA_REGEX) : null;
  const generarTablaPrompt = generarTablaMatch?.[1]?.trim() ?? null;

  const generarImagenMatch = !isUser && message.content ? message.content.match(GENERAR_IMAGEN_REGEX) : null;
  const generarImagenPrompt = generarImagenMatch?.[1]?.trim() ?? null;

  const displayContent = !isUser &&
    (generarDiagramaPrompt ||
     generarFichaPrompt ||
     generarTablaPrompt ||
     generarImagenPrompt ||
     message.imageUrl ||
     message.videoUrl ||
     message.audioUrl)
    ? message.content.replace(GENERAR_DIAGRAMA_REGEX, '').replace(GENERAR_FICHA_REGEX, '').replace(GENERAR_TABLA_REGEX, '').replace(/\[GENERAR_IMAGEN:\s*[^\]]+\]/gi, '').trim()
    : message.content;

  const illustratedParts = !isUser && !message.isStreaming && generarImagenPrompt && getRuntimeMode() !== "local"
    ? splitIllustratedResponse(message.content.replace(GENERAR_DIAGRAMA_REGEX, "").replace(GENERAR_FICHA_REGEX, "").replace(GENERAR_TABLA_REGEX, ""))
    : [{type:"text" as const,text:displayContent}];

  const isEmptyStreaming = !isUser && message.isStreaming && !message.content && !message.reasoning && !message.imageUrl && !message.isMediaGenerating;

  const urls = isUser && message.content ? socialLinks(message.content) : [];

  const userAvatar = settings.userAvatar;

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [message.content]);

  const handleSaveEdit = () => {
    editMessage(chatId, message.id, editContent);
    setIsEditing(false);
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
      className={cn('group flex gap-3 px-4 py-3', isUser ? 'justify-end' : 'justify-start')}
      style={isEmptyStreaming ? { display: 'none' } : undefined}
    >
      {!isUser && (
        <div className="shrink-0 w-8 h-8 rounded-full overflow-hidden border border-purple-500/30 glow-purple">
          <Image
            src="/assets/images/logo_de_yosseling_sin_fondo_.png"
            alt="Yosseling"
            width={32}
            height={32}
            className="object-cover"
          />
        </div>
      )}

      <div className={cn('flex flex-col gap-1 min-w-0', isUser ? 'max-w-[80%] items-end' : 'max-w-[92%] flex-1')}>
        {!isUser && (
          <span className="text-[10px] font-medium text-purple-300/80 mb-1 select-none">Yosseling{message.model === 'motor-local' ? ' · Motor local' : ''}</span>
        )}

        <div
          className={cn(
            'relative text-sm leading-relaxed',
            isUser
              ? 'rounded-2xl rounded-tr-sm px-4 py-3 text-white'
              : 'text-[15px] leading-7 text-white/95'
          )}
          data-chat-message={isUser ? 'user' : 'assistant'}
          style={isUser ? {
            background: 'linear-gradient(135deg, rgba(124,58,237,0.75) 0%, rgba(79,70,229,0.7) 100%)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            border: '1px solid rgba(168,85,247,0.3)',
            boxShadow: '0 4px 20px rgba(124,58,237,0.2), inset 0 1px 0 rgba(255,255,255,0.1)',
          } : undefined}
        >
          {isEditing ? (
            <div className="flex flex-col gap-2">
              <textarea
                autoFocus
                className="w-full bg-transparent text-sm outline-none resize-none text-white min-h-[60px]"
                value={editContent}
                onChange={e => setEditContent(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && e.ctrlKey) handleSaveEdit();
                  if (e.key === 'Escape') { setIsEditing(false); setEditContent(message.content); }
                }}
              />
              <div className="flex gap-2 justify-end">
                <button onClick={() => { setIsEditing(false); setEditContent(message.content); }} className="text-xs text-[#B3B3B3] hover:text-white px-2 py-1 rounded">Cancelar</button>
                <button onClick={handleSaveEdit} className="text-xs text-white bg-purple-500 hover:bg-purple-400 px-2 py-1 rounded">Guardar</button>
              </div>
            </div>
          ) : (
            <>
              {!isUser && message.reasoning && (
                <div className="mb-2 rounded-xl border border-purple-500/15 bg-black/30 overflow-hidden">
                  <button
                    onClick={() => setReasoningOpen(o => !o)}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-purple-300/70 hover:text-purple-200 transition-colors"
                  >
                    <Brain size={13} className="shrink-0" />
                    <span className="font-medium">
                      {message.isStreaming ? 'Pensando...' : 'Pensamiento de Yosseling'}
                    </span>
                    <motion.span
                    animate={{ rotate: reasoningOpen ? 180 : 0 }}
                    transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                    className="ml-auto flex"
                  >
                    <ChevronDown size={13} />
                  </motion.span>
                  </button>
                  <AnimatePresence initial={false}>
                    {reasoningOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                        className="px-3 pb-3 pt-1 text-[12px] leading-relaxed text-slate-400 whitespace-pre-wrap"
                      >
                        {message.reasoning}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
              {message.isMediaGenerating && message.mediaType !== 'image' && (
                <div className="my-2 flex w-full max-w-sm items-center gap-3 rounded-xl border border-cyan-400/20 bg-cyan-400/[0.06] px-4 py-3 text-cyan-100">
                  <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-cyan-200/30 border-t-cyan-200" />
                  <span className="text-xs">
                    {message.mediaType === 'audio' ? 'Componiendo tu audio…' : 'Renderizando tu video…'}
                  </span>
                </div>
              )}
              {message.isImageGenerating && (
                <div className="mt-1 mb-2 relative overflow-hidden rounded-xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/5 via-purple-500/10 to-black/40 aspect-square max-h-[320px] w-full flex flex-col items-center justify-center gap-3">
                  <div className="relative h-14 w-14">
                    <span className="absolute inset-0 rounded-full border-2 border-cyan-400/30 border-t-cyan-300 animate-spin" />
                    <span className="absolute inset-2 rounded-full border-2 border-purple-400/20 border-b-purple-300 animate-spin" style={{ animationDirection: 'reverse', animationDuration: '1.2s' }} />
                  </div>
                  <p className="text-xs text-cyan-100/90 font-medium">Generando tu imagen…</p>
                </div>
              )}
              {message.imageUrl && !message.videoUrl && (
                <a href={message.imageUrl} download={message.imageUrl.startsWith('data:image/png;') ? 'paisaje.png' : undefined} target="_blank" rel="noopener noreferrer" className="media-frame mt-2 block overflow-hidden rounded-xl border border-white/10">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={message.imageUrl} alt="Imagen generada por Yosseling" className="max-h-[520px] w-full object-contain" />
                </a>
              )}
              {message.audioUrl && (
                <div className="mt-3 w-full max-w-xl rounded-xl border border-cyan-300/15 bg-black/25 p-3">
                  <audio controls preload="none" className="w-full" src={message.audioUrl}>
                    Tu navegador no puede reproducir este audio.
                  </audio>
                  <a href={message.audioUrl} download={message.audioUrl.startsWith('data:audio/wav;') ? 'ambiente.wav' : true} className="mt-2 inline-flex text-xs text-cyan-200 hover:text-cyan-100">
                    Descargar audio
                  </a>
                </div>
              )}
              {message.videoUrl && (
                <div className="media-frame mt-3 w-full max-w-2xl overflow-hidden rounded-xl border border-cyan-300/15 bg-black/25">
                  <video controls playsInline preload="metadata" className="max-h-[520px] w-full" src={message.videoUrl}>
                    Tu navegador no puede reproducir este video.
                  </video>
                  <a href={message.videoUrl} download={message.videoUrl.startsWith('data:video/webm;') ? 'paisaje.webm' : 'paisaje.mp4'} className="m-3 inline-flex text-xs text-cyan-200 hover:text-cyan-100">
                    Descargar video
                  </a>
                </div>
              )}
              {(!isUser ? illustratedParts.map((part,index) => part.type==="image" ? (
                <AutoIllustration key={index+":"+part.prompt} prompt={part.prompt} chatId={chatId} messageId={message.id} />
              ) : part.text ? (
                <ReactMarkdown key={index}
                  remarkPlugins={[remarkGfm]}
                  components={{
                    code({ className, children, ...props }) {
                      const match = /language-(\w+)/.exec(className || '');
                      const isInline = !match;
                      if (isInline) {
                        return (
                          <code className="bg-white/10 rounded px-1 py-0.5 text-purple-300 font-mono text-[0.85em]" {...props}>
                            {children}
                          </code>
                        );
                      }
                      return (
                        <CodeBlock language={match[1]}>
                          {String(children).replace(/\n$/, '')}
                        </CodeBlock>
                      );
                    },
                    p({ children }) { return <p className="mb-2 last:mb-0">{children}</p>; },
                    ul({ children }) { return <ul className="list-disc list-inside mb-2 space-y-1">{children}</ul>; },
                    ol({ children }) { return <ol className="list-decimal list-inside mb-2 space-y-1">{children}</ol>; },
                    h1({ children }) { return <h1 className="text-xl font-bold mb-3 text-white">{children}</h1>; },
                    h2({ children }) { return <h2 className="text-lg font-semibold mb-2 text-white">{children}</h2>; },
                    h3({ children }) { return <h3 className="text-base font-semibold mb-2 text-white/90">{children}</h3>; },
                    blockquote({ children }) { return <blockquote className="border-l-2 border-purple-500 pl-3 text-[#B3B3B3] italic my-2">{children}</blockquote>; },
                    table({ children }) { return <div className="overflow-x-auto my-3"><table className="w-full text-sm border-collapse">{children}</table></div>; },
                    th({ children }) { return <th className="border border-white/10 px-3 py-2 text-left bg-white/5 text-white font-medium">{children}</th>; },
                    td({ children }) { return <td className="border border-white/10 px-3 py-2 text-[#B3B3B3]">{children}</td>; },
                    a({ href, children }) { return <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-400 underline hover:text-blue-300">{children}</a>; },
                  }}
                >
                  {part.text}
                </ReactMarkdown>
              ) : null) : displayContent ? (
                <p className="whitespace-pre-wrap">{displayContent}</p>
              ) : null)}

              {/* Auto diagrama (SVG dinámico) */}
              {!isUser && !message.isStreaming && generarDiagramaPrompt && (
                <DiagramFlow elements={JSON.parse(generarDiagramaPrompt)} />
              )}

              {/* Auto ficha educativa */}
              {!isUser && !message.isStreaming && generarFichaPrompt && (
                <FichaPatriotica {...JSON.parse(generarFichaPrompt)} />
              )}

              {/* Auto tabla */}
              {!isUser && !message.isStreaming && generarTablaPrompt && (
                <RegisteredTable {...JSON.parse(generarTablaPrompt)} />
              )}

              {message.isStreaming && (
                <span className="typing-cursor" />
              )}

              {urls.length > 3 && <button className="my-2 rounded-xl border border-cyan-300/30 px-3 py-2 text-xs text-cyan-200" onClick={() => openTaskPanel('batch', message.content)}>Gestionar los {urls.length} enlaces</button>}
              {urls.slice(0, 3).map(url => <MediaDownloader key={url} url={url} />)}
              {urls.length > 3 && <details className="text-xs"><summary className="cursor-pointer">Ver otros {urls.length - 3} enlaces</summary>
                {urls.slice(3).map(url => <a key={url} className="block break-all py-1 underline" href={url} target="_blank" rel="noopener noreferrer">{url}</a>)}
              </details>}
            </>
          )}

          {message.attachments && message.attachments.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {message.attachments.map(file => (
                <div key={file.id} className="flex items-center gap-1.5 bg-white/10 rounded-lg px-2 py-1.5 text-xs">
                  <span className="text-purple-300">📎</span>
                  <span className="text-white/80 truncate max-w-[120px]">{file.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={cn(
          'flex items-center gap-1 transition-opacity duration-150 max-md:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100',
          isUser ? 'flex-row-reverse' : 'flex-row'
        )}>
          <span className="text-[10px] text-[#B3B3B3]/50">{isMounted ? formatTime(message.timestamp) : ''}</span>

          {!isUser && message.responseTime && (
            <span className="text-[10px] text-[#B3B3B3]/50">· {(message.responseTime / 1000).toFixed(1)}s</span>
          )}

          <div className="flex items-center gap-0.5 ml-1">
            <ActionBtn icon={copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />} label="Copiar" onClick={handleCopy} />
            {!isUser && onSpeak && <ActionBtn icon={<Volume2 size={12} />} label="Leer" onClick={() => onSpeak(message.content)} />}
            {!isUser && <ActionBtn icon={<RefreshCw size={12} />} label="Regenerar" onClick={() => regenerateResponse(chatId, message.id)} />}
            <ActionBtn icon={<Edit2 size={12} />} label="Editar" onClick={() => setIsEditing(true)} />
            <ActionBtn icon={<Trash2 size={12} />} label="Eliminar" onClick={() => deleteMessage(chatId, message.id)} danger />
          </div>
        </div>
      </div>

      {isUser && (
        <div className="shrink-0 w-8 h-8 rounded-full overflow-hidden border border-white/10 flex items-center justify-center" style={{ background: 'linear-gradient(135deg, rgb(124,58,237), rgb(79,70,229))' }}>
          {userAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={userAvatar} alt="Tu avatar" className="w-full h-full object-cover" />
          ) : (
            <User size={14} className="text-white" />
          )}
        </div>
      )}
    </motion.div>
  );
});

function ActionBtn({
  icon, label, onClick, danger
}: {
  icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'pressable-sm rounded-md p-1',
        danger ? 'text-[#B3B3B3] hover:bg-red-500/10 hover:text-red-400' : 'text-[#B3B3B3] hover:bg-white/10 hover:text-white'
      )}
    >
      {icon}
    </button>
  );
}
