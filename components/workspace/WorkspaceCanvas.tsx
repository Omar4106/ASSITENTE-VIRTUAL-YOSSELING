'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import * as Y from 'yjs';
import mammoth from 'mammoth';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Github,
  Maximize2,
  Minimize2,
  MonitorPlay,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Share2,
  Sparkles,
  Terminal,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { preparePrivateSpace } from '@/lib/supabase/guest';
import { createClient as createSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { FileExplorer } from '@/components/workspace/FileExplorer';
import { CodeEditor } from '@/components/workspace/CodeEditor';
import { WebContainerRunner } from '@/components/workspace/WebContainerRunner';
import { SlideDeckPreview, SpreadsheetPreview, parseSlideDeck, parseSpreadsheet } from '@/components/workspace/ArtifactPreview';
import { extractReadableTitle, projectKeyFromPath, uniqueArtifactPath } from '@/lib/artifacts';
import { fillTemplate, OFFICE_STARTERS, templateFields } from '@/lib/artifact-templates';
import { parseMarkdownBlocks } from '@/lib/artifact-markdown';
import { makeDocx } from '@/lib/artifact-docx';
import { buildPresentation } from '@/lib/artifact-presentation';
import type { WorkspaceFile, WorkspaceLanguage } from '@/types';

const TAB_ITEMS = [
  { key: 'preview', label: 'Vista previa' },
  { key: 'code', label: 'Código' },
  { key: 'exports', label: 'Exportar' },
] as const;

const PREVIEW_STYLES = [
  { key: 'academic', label: 'Académico' },
  { key: 'serif', label: 'Serif Minimal' },
  { key: 'neon', label: 'Neón Oscuro' },
  { key: 'executive', label: 'Ejecutivo' },
] as const;

const QUICK_STARTERS = [
  ...OFFICE_STARTERS,
  {
    id: 'article',
    name: 'Redactar artículo científico',
    type: 'document' as const,
    language: 'markdown',
    path: 'article.md',
    content: '# Artículo científico\n\n## Introducción\n\nEscribe aquí la hipótesis y el marco teórico.',
  },
  {
    id: 'landing',
    name: 'Crear landing page minimalista',
    type: 'web' as const,
    language: 'html',
    path: 'landing.html',
    content: `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0a0c; color: #f5f3ff; font-family: Inter, sans-serif; }
      .card { max-width: 880px; padding: 48px; border-radius: 22px; background: rgba(168,85,247,0.08); border: 1px solid rgba(168,85,247,0.2); }
      h1 { font-size: 56px; margin-bottom: 16px; }
      p { color: #d4d4d8; line-height: 1.7; }
      button { background: #8b5cf6; border: none; border-radius: 12px; color: white; padding: 12px 20px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Yosseling Studio</h1>
      <p>Un producto listo para presentar con una estética premium y minimalista.</p>
      <button>Comenzar</button>
    </div>
  </body>
</html>`,
  },
  {
    id: 'python',
    name: 'Script Python',
    type: 'document' as const,
    language: 'python',
    path: 'script.py',
    content: 'def main():\n    print("Hola desde Yosseling")\n\nif __name__ == "__main__":\n    main()',
  },
] as const;

type WorkspaceArtifact = {
  id: string;
  name: string;
  type: 'document' | 'web';
  content: string;
  language: WorkspaceLanguage;
  path: string;
  createdAt: number;
  updatedAt: number;
};

type CollaborationUpdate = { update_id: string; update_data: string };
type CollaborationWorkspace = {
  id: string;
  initialState: string;
  updates: CollaborationUpdate[];
  user: { id: string; name: string };
};

function decodeBase64Update(encoded: string) {
  const binary = atob(encoded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64Update(update: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < update.length; offset += 0x8000) {
    const end = Math.min(offset + 0x8000, update.length);
    for (let index = offset; index < end; index++) binary += String.fromCharCode(update[index]);
  }
  return btoa(binary);
}

function applyTextDiff(text: Y.Text, nextValue: string, origin?: unknown) {
  const previous = text.toString();
  if (previous === nextValue) return;

  let prefix = 0;
  while (prefix < previous.length && prefix < nextValue.length && previous[prefix] === nextValue[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < previous.length - prefix
    && suffix < nextValue.length - prefix
    && previous[previous.length - suffix - 1] === nextValue[nextValue.length - suffix - 1]
  ) suffix++;

  text.doc?.transact(() => {
    const deleteCount = previous.length - prefix - suffix;
    if (deleteCount) text.delete(prefix, deleteCount);
    const insertion = nextValue.slice(prefix, nextValue.length - suffix);
    if (insertion) text.insert(prefix, insertion);
  }, origin);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Devuelve el nombre base del artefacto (sin carpeta ni extensión) para las exportaciones. */
function artifactBaseName(path: string, fallback = 'yosseling-artifact') {
  const fileName = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const base = fileName.replace(/\.[^/.]+$/, '').trim();
  return base || fallback;
}

function sanitizeArtifactText(raw: string) {
  let cleaned = raw ?? '';

  cleaned = cleaned.replace(/<\/?tool_call\b[^>]*>/gi, '');
  cleaned = cleaned.replace(/<\s*function\s*=\s*['"][^'"]+['"][^>]*>/gi, '');
  cleaned = cleaned.replace(/<\/?function\b[^>]*>/gi, '');
  cleaned = cleaned.replace(/<\s*\/?\s*(tool_call|function)\s*>/gi, '');
  cleaned = cleaned.replace(/<\s*(tool_call|function)\s*[^>]*>/gi, '');
  cleaned = cleaned.replace(/\[\s*tool_call[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\{\s*"tool"\s*:[\s\S]*?\}/gi, '');
  cleaned = cleaned.replace(/\{\s*\w+\s*:\s*\{[\s\S]*?\}\s*\}/gi, '');
  cleaned = cleaned.replace(/(?:^|\s)(?:\/|\\)(?:Users|home|workspace|testbed|tmp|var|opt|root|private|mnt|Applications|Program Files)[^\s\n\r)\]]+/gi, ' ');
  cleaned = cleaned.replace(/```[\s\S]*?```/g, (match) => match.replace(/<[^>]+>/g, ''));
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n');
  cleaned = cleaned.replace(/^\s+|\s+$/g, '');

  return cleaned;
}

function renderInlineMarkdown(text: string) {
  let next = escapeHtml(text);
  next = next.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+|data:image\/[a-zA-Z0-9.+-]+;base64,[^\s)]+|\/[^\s)]+)\)/g, (_match, label, url) => {
    const safeUrl = String(url ?? '');
    const altText = label || 'Ilustración';
    const fallback = `
      <svg viewBox="0 0 320 180" width="100%" height="180" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${altText}">
        <defs>
          <linearGradient id="imgFill" x1="0" x2="1">
            <stop offset="0%" stop-color="#4c1d95" />
            <stop offset="100%" stop-color="#a78bfa" />
          </linearGradient>
        </defs>
        <rect width="320" height="180" rx="18" fill="#0f172a" stroke="rgba(168,85,247,0.45)"/>
        <rect x="28" y="22" width="264" height="136" rx="14" fill="rgba(124,58,237,0.08)" stroke="rgba(196,181,253,0.5)"/>
        <path d="M72 118 L124 84 L167 98 L208 62 L246 78 L252 118 Z" fill="url(#imgFill)" opacity="0.8"/>
        <circle cx="120" cy="78" r="12" fill="#e9d5ff" opacity="0.9"/>
        <circle cx="200" cy="64" r="10" fill="#ddd6fe" opacity="0.9"/>
        <path d="M52 126 H268" stroke="rgba(255,255,255,0.15)" stroke-width="2"/>
        <path d="M62 54 H112" stroke="rgba(255,255,255,0.15)" stroke-width="2"/>
      </svg>
      <span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2;color:#f5f3ff;font-size:12px;letter-spacing:0.18em;text-transform:uppercase;white-space:nowrap;">Ilustración</span>
    `;

    return `<figure class="embedded-figure"><div class="image-card"><img src="${safeUrl}" alt="${altText}" onerror="this.style.display='none'; this.parentNode.querySelector('.image-fallback').style.display='flex';" /><div class="image-fallback" style="display:none;position:absolute;inset:0;align-items:center;justify-content:center;">${fallback}</div></div><figcaption>${altText}</figcaption></figure>`;
  });
  next = next.replace(/\[(.*?)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  next = next.replace(/`([^`]+)`/g, '<code>$1</code>');
  next = next.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  next = next.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  next = next.replace(/__(.+?)__/g, '<strong>$1</strong>');
  next = next.replace(/_([^_]+)_/g, '<em>$1</em>');
  next = next.replace(/^>\s*(.+)$/gm, '<blockquote>$1</blockquote>');
  next = next.replace(/\s*#\s+(.+)$/gm, '<h2>$1</h2>');
  next = next.replace(/\s*\*\s+(.+)$/gm, '<li>$1</li>');
  next = next.replace(/\s*[-]\s+(.+)$/gm, '<li>$1</li>');
  next = next.replace(/<li>(.*)<\/li>\s*<li>(.*)<\/li>/g, '<ul><li>$1</li><li>$2</li></ul>');
  next = next.replace(/<li>(.*)<\/li>/g, '<ul><li>$1</li></ul>');
  next = next.replace(/<h2>(.*)<\/h2>/g, '<h2>$1</h2>');
  return next;
}

function parseArrayLiteral(raw: string) {
  const normalized = raw.replace(/'/g, '"').replace(/\bTrue\b/gi, 'true').replace(/\bFalse\b/gi, 'false').replace(/\bNone\b/gi, 'null');
  try {
    const parsed = JSON.parse(normalized);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildChartSvg(type: 'bar' | 'line' | 'donut', labels: string[], values: number[]) {
  const safeLabels = labels.length ? labels : ['A', 'B', 'C'];
  const safeValues = values.length ? values : [10, 20, 15];
  const maxValue = Math.max(...safeValues, 1);

  if (type === 'donut') {
    const total = safeValues.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0) || 1;
    const segments = safeValues.map((value, index) => {
      const startAngle = (safeValues.slice(0, index).reduce((sum, current) => sum + ((Number.isFinite(current) ? current : 0) / total) * 360, 0));
      const endAngle = startAngle + ((Number.isFinite(value) ? value : 0) / total) * 360;
      const x1 = 70 + 50 * Math.cos((startAngle - 90) * (Math.PI / 180));
      const y1 = 70 + 50 * Math.sin((startAngle - 90) * (Math.PI / 180));
      const x2 = 70 + 50 * Math.cos((endAngle - 90) * (Math.PI / 180));
      const y2 = 70 + 50 * Math.sin((endAngle - 90) * (Math.PI / 180));
      const largeArc = ((Number.isFinite(value) ? value : 0) / total) * 360 > 180 ? 1 : 0;
      const color = ['#8b5cf6', '#c084fc', '#a78bfa', '#7c3aed', '#d8b4fe'][index % 5];
      return `<path d="M 70 70 L ${x1} ${y1} A 50 50 0 ${largeArc} 1 ${x2} ${y2} Z" fill="${color}" opacity="0.9" />`;
    }).join('');

    return `
      <div style="display:flex;flex-direction:column;gap:12px;align-items:center;">
        <svg viewBox="0 0 180 140" width="100%" height="140" xmlns="http://www.w3.org/2000/svg" style="max-width:240px;">
          ${segments}
          <circle cx="70" cy="70" r="20" fill="#f4f1ea" />
          <text x="70" y="76" text-anchor="middle" font-size="12" fill="#1d2433" font-weight="700">${safeValues.reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0)}</text>
        </svg>
        <div style="display:flex;flex-wrap:wrap;gap:6px 10px;justify-content:center;font-size:11px;">
          ${safeLabels.map((label, index) => `<span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:8px;height:8px;border-radius:999px;background:${['#8b5cf6', '#c084fc', '#a78bfa', '#7c3aed', '#d8b4fe'][index % 5]};display:inline-block;"></span>${label}</span>`).join('')}
        </div>
      </div>
    `;
  }

  const chartHeight = 180;
  const chartWidth = 420;
  const padding = 28;
  const innerWidth = chartWidth - padding * 2;
  const innerHeight = chartHeight - padding * 2;
  const barWidth = innerWidth / Math.max(safeValues.length, 1);

  const bars = safeValues.map((value, index) => {
    const normalized = (Number(value) / maxValue) * innerHeight;
    const x = padding + index * barWidth + 10;
    const y = chartHeight - padding - normalized;
    const color = ['#8b5cf6', '#c084fc', '#a78bfa', '#7c3aed', '#d8b4fe'][index % 5];
    return `
      <g>
        <rect x="${x}" y="${y}" width="${Math.max(barWidth - 18, 12)}" height="${normalized}" rx="8" fill="${color}" opacity="0.88" />
        <text x="${x + (Math.max(barWidth - 18, 12) / 2)}" y="${chartHeight - padding + 16}" text-anchor="middle" font-size="10" fill="#cbd5e1">${escapeHtml(safeLabels[index] ?? `S${index + 1}`)}</text>
      </g>
    `;
  }).join('');

  const points = safeValues.map((value, index) => {
    const x = padding + index * (innerWidth / Math.max(safeValues.length - 1, 1));
    const y = chartHeight - padding - ((Number(value) / maxValue) * innerHeight);
    return `${x},${y}`;
  }).join(' ');

  const lineChart = type === 'line' ? `
    <polyline points="${points}" fill="none" stroke="#8b5cf6" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    ${safeValues.map((value, index) => {
      const x = padding + index * (innerWidth / Math.max(safeValues.length - 1, 1));
      const y = chartHeight - padding - ((Number(value) / maxValue) * innerHeight);
      return `<circle cx="${x}" cy="${y}" r="4" fill="#fdf4ff" stroke="#8b5cf6" stroke-width="2" />`;
    }).join('')}
  ` : '';

  return `
    <div style="margin:16px 0;border:1px solid rgba(168,85,247,0.2);background:rgba(15,23,42,0.45);border-radius:18px;padding:14px;">
      <svg viewBox="0 0 ${chartWidth} ${chartHeight}" width="100%" height="200" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">
        <g>
          ${type === 'line' ? lineChart : bars}
        </g>
      </svg>
    </div>
  `;
}

function parseChartBlock(block: string) {
  const cleaned = block.trim();
  if (!cleaned) return null;

  const pythonMatch = cleaned.match(/(?:labels|x|categories)\s*=\s*(\[[\s\S]*?\])[\s\S]*?(?:values|y|series)\s*=\s*(\[[\s\S]*?\])/i);
  if (pythonMatch) {
    const labels = parseArrayLiteral(pythonMatch[1]).map((item) => String(item ?? 'Item'));
    const values = parseArrayLiteral(pythonMatch[2]).map((item) => Number(item ?? 0));
    if (labels.length && values.length) {
      return buildChartSvg(values.length > 5 ? 'line' : 'bar', labels, values);
    }
  }

  const inlineMatch = cleaned.match(/(?:^|\n)(?:chart|grafica|gráfico)\s*[:=]\s*(\{[\s\S]*\}|\[[\s\S]*\])$/i);
  if (inlineMatch) {
    try {
      const parsed = JSON.parse(inlineMatch[1]);
      if (Array.isArray(parsed)) {
        const labels = parsed.map((item) => String(item.label ?? item.name ?? item.x ?? 'Item'));
        const values = parsed.map((item) => Number(item.value ?? item.y ?? 0));
        return buildChartSvg('bar', labels, values);
      }
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.data)) {
        const labels = parsed.data.map((item: any) => String(item.label ?? item.name ?? item.x ?? 'Item'));
        const values = parsed.data.map((item: any) => Number(item.value ?? item.y ?? 0));
        const type = parsed.type === 'line' ? 'line' : parsed.type === 'donut' ? 'donut' : 'bar';
        return buildChartSvg(type, labels, values);
      }
    } catch {
      // no-op
    }
  }

  const dataMapMatch = cleaned.match(/(?:labels|categories|x)\s*[:=]\s*(\[[\s\S]*?\])\s*,\s*(?:values|series|y)\s*[:=]\s*(\[[\s\S]*?\])/i);
  if (dataMapMatch) {
    const labels = parseArrayLiteral(dataMapMatch[1]).map((item) => String(item ?? 'Item'));
    const values = parseArrayLiteral(dataMapMatch[2]).map((item) => Number(item ?? 0));
    if (labels.length && values.length) {
      return buildChartSvg(values.length > 5 ? 'line' : 'bar', labels, values);
    }
  }

  const tableRows = cleaned.split('\n').map((row) => row.trim()).filter(Boolean).filter((row) => row.includes('|'));
  if (tableRows.length >= 2) {
    const rows = tableRows.map((row) => row.split('|').map((cell) => cell.trim()).filter(Boolean).slice(1, -1));
    const labels = rows.slice(1).map((cells) => cells[0] ?? 'Item');
    const values = rows.slice(1).map((cells) => Number(cells[cells.length - 1] ?? 0));
    if (labels.length && values.length) {
      return buildChartSvg('bar', labels, values);
    }
  }

  return null;
}

function markdownToHtml(md: string, mode: string) {
  const sanitized = sanitizeArtifactText(md).replace(/\r\n/g, '\n');
  const blocks = sanitized.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  const palette = {
    academic: { background: '#f4f1ea', text: '#1d2433', accent: '#7c3aed', font: 'Georgia, serif' },
    serif: { background: '#f8f6f2', text: '#1f2937', accent: '#7c3aed', font: 'Times New Roman, serif' },
    neon: { background: '#090b12', text: '#f4f4f5', accent: '#8b5cf6', font: 'Inter, sans-serif' },
    executive: { background: '#111827', text: '#e5e7eb', accent: '#a78bfa', font: 'Segoe UI, sans-serif' },
  }[mode] ?? {
    background: '#f4f1ea', text: '#1d2433', accent: '#7c3aed', font: 'Georgia, serif',
  };

  const body = blocks.map((block) => {
    const chartBlock = parseChartBlock(block);
    if (chartBlock) return chartBlock;

    const cardMatch = block.match(/^:::card(?:\s+title\s*[:=]\s*([\w\s-]+))?\n([\s\S]+?)\n:::/i);
    if (cardMatch) {
      const title = (cardMatch[1] ?? 'Nota').trim();
      const content = cardMatch[2].trim();
      return `<div class="content-card"><div class="card-title">${escapeHtml(title)}</div><div class="card-body">${renderInlineMarkdown(content)}</div></div>`;
    }

    const lines = block.split('\n');
    if (lines.length > 1 && lines[0].includes('|')) {
      const parsed = parseMarkdownBlocks(block);
      const table = parsed[0];
      if (parsed.length === 1 && table?.type === 'table') {
        const rows = table.rows.map((cells, index) => {
          const cell = index === 0 ? 'th' : 'td';
          return '<tr>' + cells.map((value) => '<' + cell + '>' + renderInlineMarkdown(value) + '</' + cell + '>').join('') + '</tr>';
        });
        return '<div class="table-scroll"><table>' + rows.join('') + '</table></div>';
      }
    }

    if (lines.every((line) => /^#{1,6}\s+/.test(line))) {
      return lines.map((line) => `<h2>${renderInlineMarkdown(line.replace(/^#{1,6}\s+/, ''))}</h2>`).join('');
    }

    if (lines.some((line) => /^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line))) {
      const items = lines.map((line) => line.replace(/^[-*]\s+/, '').replace(/^\d+\.\s+/, '')).filter(Boolean);
      return `<ul>${items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</ul>`;
    }

    return `<p>${renderInlineMarkdown(block)}</p>`;
  }).join('');

  return `
    <html>
      <head>
        <style>
          * { box-sizing: border-box; }
          .table-scroll { max-width: 100%; overflow-x: auto; margin: 1em 0; }
          table { width: 100%; border-collapse: collapse; text-align: left; font: inherit; }
          th, td { min-width: 8ch; padding: 8px; border: 1px solid #8886; }
          th { background: #8b5cf61c; }
          body { margin: 0; padding: clamp(12px, 4vw, 32px); overflow-wrap: anywhere; background: ${palette.background}; color: ${palette.text}; font-family: ${palette.font}; line-height: 1.7; }
          div.preview-shell { max-width: 980px; margin: 0 auto; border-left: 4px solid ${palette.accent}; padding-left: 24px; }
          h1, h2, h3 { color: ${palette.accent}; margin: 0.6em 0 0.35em; line-height: 1.2; }
          p { margin: 0 0 1em; }
          ul, ol { margin: 0 0 1em 1.25em; padding-left: 1rem; }
          li { margin-bottom: 0.35em; }
          blockquote { border-left: 3px solid ${palette.accent}; margin: 1em 0; padding-left: 1em; color: ${palette.text}; opacity: 0.9; }
          .content-card { background: rgba(255,255,255,0.05); border: 1px solid rgba(168,85,247,0.25); border-radius: 16px; padding: 14px 16px; margin: 1rem 0; box-shadow: 0 12px 28px rgba(15, 23, 42, 0.12); }
          .card-title { font-size: 11px; letter-spacing: 0.18em; text-transform: uppercase; color: ${palette.accent}; margin-bottom: 0.5rem; font-weight: 700; }
          .card-body { color: ${palette.text}; }
          .embedded-figure { margin: 1rem 0; display: block; }
          .image-card { position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center; min-height: 180px; border-radius: 16px; border: 1px solid rgba(168,85,247,0.25); background: rgba(15,23,42,0.6); }
          .image-card img { display: block; width: 100%; max-height: 260px; object-fit: cover; border-radius: 16px; }
          .image-fallback { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
          .embedded-figure figcaption { font-size: 12px; color: ${palette.text}; opacity: 0.75; margin-top: 0.4rem; }
          strong { color: ${palette.accent}; }
          code { background: rgba(124, 58, 237, 0.08); padding: 0.1em 0.35em; border-radius: 0.35em; }
        </style>
      </head>
      <body>
        <div class="preview-shell">${body || '<p>Sin contenido.</p>'}</div>
      </body>
    </html>
  `;
}

function createConsoleDebugScript() {
  return `
    <script>
      (() => {
        const send = (level, args) => {
          const safeArgs = args.map((arg) => {
            if (typeof arg === 'string') return arg;
            try { return JSON.stringify(arg, null, 2); } catch { return String(arg); }
          });
          window.parent.postMessage({ source: 'yosseling-canvas-console', level, args: safeArgs, at: Date.now() }, '*');
        };

        const originalError = console.error.bind(console);
        const originalLog = console.log.bind(console);

        console.error = (...args) => {
          send('error', args);
          originalError(...args);
        };

        console.log = (...args) => {
          send('log', args);
          originalLog(...args);
        };

        window.addEventListener('error', (event) => {
          send('error', [event.message || 'Runtime error']);
        });
      })();
    </script>
  `;
}

/** Omite en la vista previa los scripts inline con errores de sintaxis para no romper la consola. */
function removeBrokenInlineScripts(html: string): string {
  if (typeof DOMParser === 'undefined' || !/<script\b/i.test(html)) return html;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const scripts = Array.from(doc.querySelectorAll('script'));
    let removed = 0;
    for (const script of scripts) {
      if (script.getAttribute('src')) continue;
      const type = (script.getAttribute('type') ?? '').toLowerCase();
      if (type && type !== 'text/javascript' && type !== 'application/javascript') continue;
      const code = script.textContent ?? '';
      if (!code.trim()) continue;
      try {
        // Solo compila; no ejecuta nada.
        new Function(code);
      } catch (error) {
        if (error instanceof SyntaxError) {
          script.remove();
          removed += 1;
        }
      }
    }
    if (!removed) return html;
    return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
  } catch {
    return html;
  }
}

function findWorkspaceAsset(reference: string, entryPath: string, files: WorkspaceFile[]) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference)) return null;

  let pathname = reference.split(/[?#]/, 1)[0].replace(/\\/g, '/');
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const segments = pathname.startsWith('/')
    ? []
    : entryPath.replace(/\\/g, '/').split('/').slice(0, -1);
  for (const segment of pathname.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }

  const normalizedPath = segments.join('/');
  const normalizedFiles = files.map((file) => ({
    file,
    path: file.path.replace(/\\/g, '/').replace(/^\/+/, ''),
  }));
  const exactMatch = normalizedFiles.find((entry) => entry.path === normalizedPath);
  if (exactMatch) return exactMatch.file;

  const basename = normalizedPath.split('/').pop();
  const basenameMatches = normalizedFiles.filter((entry) => entry.path.split('/').pop() === basename);
  return basenameMatches.length === 1 ? basenameMatches[0].file : null;
}

function injectIntoHead(html: string, markup: string) {
  if (/<\/head\s*>/i.test(html)) return html.replace(/<\/head\s*>/i, `${markup}</head>`);
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (head) => `${head}${markup}`);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${markup}</head>`);
  return `<head>${markup}</head>${html}`;
}

function injectBeforeBodyEnd(html: string, markup: string) {
  if (/<\/body\s*>/i.test(html)) return html.replace(/<\/body\s*>/i, `${markup}</body>`);
  if (/<\/html\s*>/i.test(html)) return html.replace(/<\/html\s*>/i, `${markup}</html>`);
  return `${html}${markup}`;
}

function inlineWorkspaceAssets(html: string, entryPath: string, files: WorkspaceFile[]) {
  const usedStyles = new Set<string>();
  const usedScripts = new Set<string>();
  const hasScriptElement = /<script\b/i.test(html);
  let preview = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel\s*=\s*(["'])?stylesheet\1?(?:\s|\/?>)/i.test(tag)) return tag;
    const href = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (!href) return tag;
    const stylesheet = findWorkspaceAsset(href, entryPath, files);
    if (!stylesheet || !/\.css$/i.test(stylesheet.path)) return tag;

    usedStyles.add(stylesheet.path);
    const media = tag.match(/\bmedia\s*=\s*(["'])(.*?)\1/i)?.[2];
    return `<style${media ? ` media="${escapeHtml(media)}"` : ''}>${stylesheet.content.replace(/<\/style/gi, '<\\/style')}</style>`;
  });

  preview = preview.replace(/<script\b([^>]*?)\bsrc\s*=\s*(["'])(.*?)\2([^>]*)>\s*<\/script\s*>/gi, (tag, before, _quote, src, after) => {
    const script = findWorkspaceAsset(src, entryPath, files);
    if (!script || !/\.(?:m?js|cjs)$/i.test(script.path)) return tag;
    if (/\btype\s*=\s*(["'])module\1/i.test(`${before} ${after}`) && /\b(?:import|export)\b/.test(script.content)) return tag;

    usedScripts.add(script.path);
    const attributes = `${before} ${after}`.replace(/\s(?:src|integrity|crossorigin|async|defer)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
    return `<script${attributes}>${script.content.replace(/<\/script/gi, '<\\/script')}</script>`;
  });

  const additionalStyles = files
    .filter((file) => /\.css$/i.test(file.path) && !usedStyles.has(file.path))
    .map((file) => `<style>${file.content.replace(/<\/style/gi, '<\\/style')}</style>`)
    .join('\n');
  if (additionalStyles) preview = injectIntoHead(preview, additionalStyles);

  if (!usedScripts.size && !hasScriptElement) {
    const fallbackScript = ['script', 'main', 'app']
      .map((name) => files.find((file) => new RegExp(`(?:^|/)${name}\\.m?js$`, 'i').test(file.path.replace(/\\/g, '/'))))
      .find(Boolean);
    if (fallbackScript) {
      const script = `<script>${fallbackScript.content.replace(/<\/script/gi, '<\\/script')}</script>`;
      preview = injectBeforeBodyEnd(preview, script);
    }
  }

  return preview;
}

function toMarkdownTable(rows: unknown[][]) {
  if (!rows.length) return '## Datos importados\n\nSin contenido.';
  const normalized = rows
    .map((row) => row.map((cell) => (cell == null ? '' : String(cell))))
    .filter((row) => row.some((cell) => cell.trim().length > 0));

  if (!normalized.length) return '## Datos importados\n\nSin contenido.';

  const [header, ...body] = normalized;
  const safeHeader = header.length ? header : ['Dato'];
  const top = `| ${safeHeader.join(' | ')} |`;
  const separator = `| ${safeHeader.map(() => '---').join(' | ')} |`;
  const items = body.slice(0, 20).map((row) => {
    const values = Array.from({ length: safeHeader.length }, (_, index) => row[index] ?? '');
    return `| ${values.join(' | ')} |`;
  });

  return [top, separator, ...items].join('\n');
}

async function parseImportedFile(file: File): Promise<WorkspaceArtifact> {
  if (file.size > 16 * 1024 * 1024) throw new Error('El límite por archivo es de 16 MB.');
  const fileName = file.name || 'documento-importado';
  const lowerName = fileName.toLowerCase();
  const now = Date.now();

  if (lowerName.endsWith('.pdf')) {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await (pdfjsLib as any).getDocument({ data: arrayBuffer }).promise;
    const pages: string[] = [];
    for (let index = 1; index <= pdf.numPages; index += 1) {
      const page = await pdf.getPage(index);
      const text = await page.getTextContent();
      const pageText = text.items.map((item: any) => (typeof item.str === 'string' ? item.str : '')).join(' ');
      pages.push(pageText.trim());
    }

    return {
      id: `import-pdf-${now}`,
      name: fileName,
      type: 'document',
      content: pages.filter(Boolean).join('\n\n') || `# Documento PDF importado\n\n${fileName}`,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  if (lowerName.endsWith('.docx')) {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    const content = (result.value || '').trim() || `# Documento DOCX importado\n\n${fileName}`;

    return {
      id: `import-docx-${now}`,
      name: fileName,
      type: 'document',
      content,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  if (lowerName.endsWith('.pptx')) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const slideEntries = Object.keys(zip.files)
      .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (slideEntries.length > 120) throw new Error('Importa un máximo de 120 diapositivas a la vez.');

    const textBlocks: string[] = [];
    for (const entry of slideEntries) {
      const xml = await zip.file(entry)?.async('string');
      if (!xml) continue;
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const text = Array.from(doc.getElementsByTagNameNS('*', 'p'))
        .map((node) => Array.from(node.getElementsByTagNameNS('*', 't'), (run) => run.textContent).join('').trim())
        .filter(Boolean);
      const ownDeck = text.includes('Yosseling') && text.some((line) => /^\d+ \/ \d+$/.test(line));
      const lines = ownDeck
        ? text.slice(1, -2).filter((line) => !/^\d{2}$/.test(line))
        : text;
      const heading = lines.shift() || 'Diapositiva ' + (textBlocks.length + 1);
      const notesXml = await zip.file(entry.replace('slides/slide', 'notesSlides/notesSlide'))?.async('string');
      if (notesXml) {
        const notes = new DOMParser().parseFromString(notesXml, 'application/xml');
        for (const shape of Array.from(notes.getElementsByTagNameNS('*', 'sp'))) {
          if (shape.getElementsByTagNameNS('*', 'ph')[0]?.getAttribute('type') !== 'body') continue;
          for (const run of Array.from(shape.getElementsByTagNameNS('*', 't'))) {
            if (run.textContent?.trim()) lines.push('> Notas: ' + run.textContent.trim());
          }
        }
      }
      textBlocks.push(['# ' + heading, ...lines].join('\n'));
    }

    return {
      id: `import-pptx-${now}`,
      name: fileName,
      type: 'document',
      content: textBlocks.length ? textBlocks.map((text) => text.trim()).join('\n\n') : `# Presentación importada\n\n${fileName}`,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.csv')) {
    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    const firstSheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: false }) as unknown[][];
    const tableContent = toMarkdownTable(rows);

    return {
      id: `import-sheet-${now}`,
      name: fileName,
      type: 'document',
      content: tableContent,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  const text = await file.text();
  return {
    id: `import-text-${now}`,
    name: fileName,
    type: lowerName.endsWith('.html') ? 'web' : 'document',
    content: text || `# Documento importado\n\n${fileName}`,
    language: lowerName.endsWith('.html') ? 'html' : 'markdown',
    path: fileName,
    createdAt: now,
    updatedAt: now,
  };
}

type CanvasTemplate = Pick<WorkspaceArtifact, 'name' | 'path' | 'type' | 'content' | 'language'>;

function createTemplateCopy(template: CanvasTemplate, existing: WorkspaceFile[]): WorkspaceArtifact {
  const now = Date.now();
  return {
    ...template,
    id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'template-' + now,
    path: uniqueArtifactPath(template.path, existing.map((file) => file.path)),
    createdAt: now,
    updatedAt: now,
  };
}

function editedArtifact(artifact: WorkspaceArtifact, content: string): WorkspaceArtifact {
  return { ...artifact, content, updatedAt: Date.now() };
}

export function WorkspaceCanvas({
  currentArtifact,
  onArtifactChange,
  collaboration,
  isChatCollapsed = false,
  isFullIdeMode = false,
  onToggleChat,
  onToggleFullIde,
  onCloseWorkspace,
}: {
  currentArtifact?: WorkspaceArtifact | null;
  onArtifactChange?: (artifact: WorkspaceArtifact) => void;
  collaboration?: CollaborationWorkspace;
  isChatCollapsed?: boolean;
  isFullIdeMode?: boolean;
  onToggleChat?: () => void;
  onToggleFullIde?: () => void;
  onCloseWorkspace?: () => void;
}) {
  const {
    workspaceFiles,
    activeWorkspaceFile,
    workspacePanelTab,
    setWorkspacePanelTab,
    setWorkspaceFiles,
    setActiveWorkspaceFile,
    setIsWorkspaceOpen,
  } = useAppStore();

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewFrame = useRef<HTMLIFrameElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const collaborationDocRef = useRef<Y.Doc | null>(null);
  const selectedWorkspaceFile = workspaceFiles.find((file) => file.id === activeWorkspaceFile) ?? workspaceFiles[0];
  const defaultArtifact = useMemo<WorkspaceArtifact | null>(() => currentArtifact ?? (selectedWorkspaceFile ? {
    id: selectedWorkspaceFile.id,
    name: selectedWorkspaceFile.path.split('/').pop() ?? 'artifact',
    type: selectedWorkspaceFile.path.endsWith('.html') || selectedWorkspaceFile.content.includes('<html') ? 'web' : 'document',
    content: selectedWorkspaceFile.content,
    language: selectedWorkspaceFile.language,
    path: selectedWorkspaceFile.path,
    createdAt: selectedWorkspaceFile.createdAt,
    updatedAt: selectedWorkspaceFile.updatedAt,
  } : null), [currentArtifact, selectedWorkspaceFile]);
  const collaborationId = collaboration?.id;
  const collaborationInitialState = collaboration?.initialState;
  const collaborationUpdates = collaboration?.updates;
  const collaborationUserId = collaboration?.user.id;
  const collaborationUserName = collaboration?.user.name;

  // Solo se conserva el historial de la pestaña activa. Nunca se arrastran versiones entre proyectos.
  const [history, setHistory] = useState<{ versions: WorkspaceArtifact[]; index: number }>({ versions: [], index: 0 });
  const previous = history.versions[history.index];
  if (defaultArtifact?.id !== previous?.id || defaultArtifact?.content !== previous?.content) {
    const versions = !defaultArtifact ? [] : previous?.id === defaultArtifact.id
      ? [...history.versions.slice(0, history.index + 1), defaultArtifact].slice(-8)
      : [defaultArtifact];
    setHistory({ versions, index: Math.max(0, versions.length - 1) });
  }
  const [copied, setCopied] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [previewStyle, setPreviewStyle] = useState<'academic' | 'serif' | 'neon' | 'executive'>('academic');
  const [consoleLogs, setConsoleLogs] = useState<Array<{ id: number; level: 'log' | 'error'; message: string }>>([]);
  const [ghostMenu, setGhostMenu] = useState<{ visible: boolean; x: number; y: number; text: string }>({ visible: false, x: 0, y: 0, text: '' });
  const [imageModal, setImageModal] = useState<{ open: boolean; paragraph: string; prompt: string; style: 'Academic' | 'Photography' | 'Illustration' | 'Editorial' }>({ open: false, paragraph: '', prompt: '', style: 'Academic' });
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const [githubRepositoryUrl, setGithubRepositoryUrl] = useState('');
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubStatus, setGithubStatus] = useState('');
  const [githubRepo, setGithubRepo] = useState<{ owner: string; repository: string; branch: string; headSha: string } | null>(null);
  const [collaborationStatus, setCollaborationStatus] = useState('');
  const [collaboratorCount, setCollaboratorCount] = useState(1);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  const [exportNotice, setExportNotice] = useState('');
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    }
  }, []);

  useEffect(() => {
    if (!activeWorkspaceFile || !onArtifactChange) return;
    const file = workspaceFiles.find((entry) => entry.id === activeWorkspaceFile);
    if (!file || (currentArtifact?.id === file.id && currentArtifact.content === file.content)) return;
    onArtifactChange({
      id: file.id,
      name: file.path.split('/').pop() ?? 'artifact',
      type: file.path.endsWith('.html') || file.content.includes('<html') ? 'web' : 'document',
      content: file.content,
      language: file.language,
      path: file.path,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
    });
  }, [activeWorkspaceFile, currentArtifact?.content, currentArtifact?.id, onArtifactChange, workspaceFiles]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!previewFrame.current || event.source !== previewFrame.current.contentWindow) return;
      if (event.data?.source !== 'yosseling-canvas-console') return;
      const nextLog: { id: number; level: 'log' | 'error'; message: string } = {
        id: Date.now() + Math.random(),
        level: event.data.level === 'error' ? 'error' : 'log',
        message: Array.isArray(event.data.args) ? event.data.args.slice(0, 12).filter((arg: unknown) => typeof arg === 'string').join(' ').slice(0, 3000) : '',
      };
      setConsoleLogs((previous) => [...previous.slice(-20), nextLog]);
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    if (!collaborationId || !collaborationInitialState || !collaborationUpdates || !collaborationUserId || !collaborationUserName || !defaultArtifact) return;

    let active = true;
    let channel: ReturnType<ReturnType<typeof createSupabaseClient>['channel']> | null = null;
    let persistTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingUpdates: Uint8Array[] = [];
    const doc = new Y.Doc();
    const text = doc.getText('content');
    collaborationDocRef.current = doc;

    try {
      Y.applyUpdate(doc, decodeBase64Update(collaborationInitialState), 'initial');
      collaborationUpdates.forEach((entry) => {
        Y.applyUpdate(doc, decodeBase64Update(entry.update_data), 'initial');
      });
    } catch (error) {
      console.error('[Workspace collaboration] Failed to load the Yjs state:', error);
      queueMicrotask(() => { if (active) setCollaborationStatus('No se pudo leer el estado compartido del documento.'); });
      return () => {
        active = false;
        doc.destroy();
        collaborationDocRef.current = null;
      };
    }

    if (text.length === 0 && defaultArtifact.content) {
      text.insert(0, defaultArtifact.content, 'initial');
    }

    const persistPendingUpdates = async () => {
      if (!pendingUpdates.length) return;
      const mergedUpdate = Y.mergeUpdates(pendingUpdates);
      pendingUpdates = [];
      try {
        const response = await fetch('/api/workspace/collaborate/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            collaborationId,
            updateId: crypto.randomUUID(),
            updateData: encodeBase64Update(mergedUpdate),
          }),
          keepalive: true,
        });
        if (!response.ok) {
          const result = await response.json() as { error?: string };
          throw new Error(result.error ?? 'No se pudo guardar el cambio remoto.');
        }
        if (active) setCollaborationStatus('Sincronizado');
      } catch (error) {
        console.error('[Workspace collaboration] Failed to persist a CRDT update:', error);
        if (active) setCollaborationStatus(error instanceof Error ? error.message : 'Error al guardar el cambio colaborativo.');
      }
    };

    const handleDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote' || origin === 'initial') return;
      const encodedUpdate = encodeBase64Update(update);
      if (channel) {
        void channel.send({
          type: 'broadcast',
          event: 'yjs-update',
          payload: { update: encodedUpdate },
        }).then((status: string) => {
          if (status !== 'ok' && active) setCollaborationStatus(`Realtime: ${status}`);
        }).catch((error: unknown) => {
          console.error('[Workspace collaboration] Broadcast failed:', error);
          if (active) setCollaborationStatus('No se pudo transmitir el cambio en tiempo real.');
        });
      }
      pendingUpdates.push(update);
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = setTimeout(() => void persistPendingUpdates(), 500);
    };

    const handleTextChange = (_event: Y.YTextEvent, transaction: Y.Transaction) => {
      if (transaction.origin !== 'remote') return;
      const content = text.toString();
      const updatedArtifact = editedArtifact(defaultArtifact, content);
      onArtifactChange?.(updatedArtifact);
      setWorkspaceFiles(useAppStore.getState().workspaceFiles.map((file) => file.path === defaultArtifact.path
        ? { ...file, content, isModified: true, updatedAt: updatedArtifact.updatedAt }
        : file));
    };

    doc.on('update', handleDocUpdate);
    text.observe(handleTextChange);

    const connect = async () => {
      const supabase = createSupabaseClient();
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error || !user) throw new Error('No se pudo verificar tu acceso al proyecto. Vuelve a abrir la invitación.');

      channel = supabase.channel(`workspace:${collaborationId}`, {
        config: { private: true, presence: { key: user.id } },
      });
      channel
        .on('broadcast', { event: 'yjs-update' }, ({ payload }: { payload: { update?: unknown } }) => {
          if (typeof payload?.update !== 'string') return;
          try {
            Y.applyUpdate(doc, decodeBase64Update(payload.update), 'remote');
          } catch (error) {
            console.error('[Workspace collaboration] Ignored invalid realtime update:', error);
            if (active) setCollaborationStatus('Se recibió una actualización colaborativa inválida.');
          }
        })
        .on('presence', { event: 'sync' }, () => {
          const participants = Object.values(channel?.presenceState() ?? {}).flat();
          if (active) setCollaboratorCount(Math.max(1, participants.length));
        })
        .subscribe(async (status: string) => {
          if (!active) return;
          setCollaborationStatus(status === 'SUBSCRIBED' ? 'Sincronizado' : `Realtime: ${status}`);
          if (status === 'SUBSCRIBED') {
            const presence = await channel?.track({ userId: user.id, name: collaborationUserName });
            if (presence && presence !== 'ok') setCollaborationStatus(`No se pudo publicar la presencia: ${presence}`);
          }
        });
    };

    void connect().catch((error: unknown) => {
      console.error('[Workspace collaboration] Connection failed:', error);
      if (active) setCollaborationStatus(error instanceof Error ? error.message : 'No se pudo conectar al canal colaborativo.');
    });

    return () => {
      active = false;
      if (persistTimer) clearTimeout(persistTimer);
      if (pendingUpdates.length) void persistPendingUpdates();
      text.unobserve(handleTextChange);
      doc.off('update', handleDocUpdate);
      if (channel) void createSupabaseClient().removeChannel(channel);
      doc.destroy();
      if (collaborationDocRef.current === doc) collaborationDocRef.current = null;
    };
  }, [
    collaborationId,
    collaborationInitialState,
    collaborationUpdates,
    collaborationUserId,
    collaborationUserName,
    defaultArtifact,
    onArtifactChange,
    setWorkspaceFiles,
  ]);

  const liveArtifact = defaultArtifact;

  const fields = useMemo(() => liveArtifact?.type === 'document' && liveArtifact.language === 'markdown'
    ? templateFields(liveArtifact.content)
    : [], [liveArtifact]);

  const previewDoc = useMemo(() => {
    if (!liveArtifact) return '<html><body style="padding:24px;color:#e5e7eb;background:#0a0a0c;">Sin contenido</body></html>';

    const rawContent = liveArtifact.content.trim();
    if (!rawContent) return '<html><body style="padding:24px;color:#e5e7eb;background:#0a0a0c;">Sin contenido</body></html>';

    const lower = liveArtifact.path.toLowerCase();
    const rawLower = rawContent.slice(0, 2000).toLowerCase();
    const isWebArtifact = liveArtifact.type === 'web'
      || lower.endsWith('.html')
      || lower.endsWith('.htm')
      || /<!doctype\s+html|<html\b|<body\b|<script\b|<main\b|<section\b/.test(rawLower);

    if (isWebArtifact) {
      const content = rawContent;
      const html = /^<!doctype\s+html|^<html\b|^<body\b/i.test(content) ? content : `
        <html>
          <body style="margin:0;background:#0a0a0c;color:#e5e7eb;font-family:Inter,Segoe UI,sans-serif;padding:24px;">
            ${content}
          </body>
        </html>
      `;
      const withAssets = inlineWorkspaceAssets(html, liveArtifact.path, workspaceFiles);
      return injectIntoHead(removeBrokenInlineScripts(withAssets), createConsoleDebugScript());
    }

    const content = sanitizeArtifactText(rawContent).trim();
    if (!content) return '<html><body style="padding:24px;color:#e5e7eb;background:#0a0a0c;">Sin contenido</body></html>';

    if (lower.endsWith('.md') || /^(#\s|[-*]\s|\d+\.\s)/m.test(content) || content.includes('```')) {
      return markdownToHtml(content, previewStyle);
    }

    return `
      <html>
        <body style="margin:0;background:#0a0a0c;color:#e5e7eb;font-family:ui-monospace,monospace;padding:24px;">
          <pre style="white-space:pre-wrap;word-break:break-word;">${escapeHtml(content)}</pre>
        </body>
      </html>
    `;
  }, [liveArtifact, previewStyle, workspaceFiles]);

  const activeFileMeta = useMemo(
    () => (liveArtifact ? workspaceFiles.find((file) => file.path === liveArtifact.path) : undefined),
    [liveArtifact, workspaceFiles],
  );
  const liveProjectKey = liveArtifact ? projectKeyFromPath(liveArtifact.path) : '';
  const isDeckArtifact = Boolean(liveArtifact && (
    activeFileMeta?.artifactKind === 'pptx'
    || liveArtifact.path.toLowerCase().startsWith('presentaciones/')
    || /\.pptx$/i.test(liveArtifact.path)
  ));
  const isSheetArtifact = Boolean(liveArtifact && (
    activeFileMeta?.artifactKind === 'xlsx'
    || liveArtifact.path.toLowerCase().startsWith('hojas-calculo/')
    || /\.xlsx?$/i.test(liveArtifact.path)
  ));
  const deckPreview = useMemo(
    () => (isDeckArtifact && liveArtifact ? parseSlideDeck(liveArtifact.content, liveArtifact.name) : null),
    [isDeckArtifact, liveArtifact],
  );
  const sheetPreview = useMemo(
    () => (isSheetArtifact && liveArtifact ? parseSpreadsheet(liveArtifact.content) : []),
    [isSheetArtifact, liveArtifact],
  );
  const projectHasRunnableApp = useMemo(() => {
    if (!liveArtifact) return false;
    const projectPrefix = liveProjectKey ? `${liveProjectKey}/` : '';
    return workspaceFiles.some((file) => {
      const normalized = file.path.replace(/\\/g, '/');
      if (normalized !== `${projectPrefix}package.json` && normalized !== 'package.json') return false;
      if (projectPrefix && !normalized.startsWith(projectPrefix)) return false;
      return workspaceFiles.some((candidate) => {
        const candidatePath = candidate.path.replace(/\\/g, '/');
        return candidatePath.startsWith(projectPrefix) && /\.(?:tsx?|jsx?)$/i.test(candidatePath);
      });
    });
  }, [liveArtifact, liveProjectKey, workspaceFiles]);

  const previewSupportsStyles = useMemo(() => {
    if (!liveArtifact) return false;
    if (isDeckArtifact || isSheetArtifact) return false;
    const rawContent = liveArtifact.content.trim();
    if (!rawContent) return false;
    const lower = liveArtifact.path.toLowerCase();
    const rawLower = rawContent.slice(0, 2000).toLowerCase();
    const isWebArtifact = liveArtifact.type === 'web'
      || lower.endsWith('.html')
      || lower.endsWith('.htm')
      || /<!doctype\s+html|<html\b|<body\b|<script\b|<main\b|<section\b/.test(rawLower);
    if (isWebArtifact) return false;
    const content = sanitizeArtifactText(rawContent);
    return lower.endsWith('.md') || /^(#\s|[-*]\s|\d+\.\s)/m.test(content) || content.includes('```');
  }, [liveArtifact, isDeckArtifact, isSheetArtifact]);

  const updateActiveFile = (nextContent: string) => {
    if (!liveArtifact) return;
    const updatedArtifact = editedArtifact(liveArtifact, nextContent);
    const collaborativeText = collaborationDocRef.current?.getText('content');
    if (collaborativeText) applyTextDiff(collaborativeText, nextContent);
    if (onArtifactChange) onArtifactChange(updatedArtifact);
    const currentFiles = useAppStore.getState().workspaceFiles;
    setWorkspaceFiles(currentFiles.map((file) => file.path === liveArtifact.path
      ? { ...file, content: nextContent, isModified: true, updatedAt: updatedArtifact.updatedAt }
      : file));
  };

  const applyImportedArtifact = (artifact: WorkspaceArtifact) => {
    const language = artifact.language;
    const fileType: WorkspaceFile['type'] = language === 'css' ? 'style'
      : language === 'json' ? 'config'
        : language === 'tsx' || language === 'jsx' ? 'component'
          : language === 'html' ? 'page'
            : 'other';
    const importedFile: WorkspaceFile = {
      id: artifact.id,
      path: artifact.path,
      content: artifact.content,
      language,
      type: fileType,
      artifactKind: /^(presentaciones\/)|\.pptx$/i.test(artifact.path) ? 'pptx'
        : /^(documentos\/)|\.docx$/i.test(artifact.path) ? 'docx' : undefined,
      isModified: true,
      createdAt: artifact.createdAt,
      updatedAt: artifact.updatedAt,
    };
    const currentFiles = useAppStore.getState().workspaceFiles;
    setWorkspaceFiles([
      ...currentFiles.filter((file) => file.path !== artifact.path && file.id !== artifact.id),
      importedFile,
    ]);
    setActiveWorkspaceFile(importedFile.id);
    if (onArtifactChange) onArtifactChange(artifact);
    setWorkspacePanelTab('preview');
    setIsWorkspaceOpen(true);
  };

  const handleGithubImport = async () => {
    setGithubBusy(true);
    setGithubStatus('');
    try {
      const supabase = createSupabaseClient();
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/github/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: githubRepositoryUrl, token: session?.provider_token }),
      });
      const result = await response.json() as {
        error?: string;
        repository?: string;
        branch?: string;
        headSha?: string;
        manifests?: string[];
        files?: Array<{ path: string; content: string; sha: string }>;
      };
      if (!response.ok || !result.files?.length || !result.repository || !result.branch || !result.headSha) {
        throw new Error(result.error ?? 'GitHub no devolvió un árbol de archivos válido.');
      }

      const now = Date.now();
      const importedFiles = result.files.map((file) => {
        const extension = file.path.split('.').pop()?.toLowerCase() ?? '';
        const language: WorkspaceArtifact['language'] =
          extension === 'html' ? 'html'
            : extension === 'json' ? 'json'
              : extension === 'css' ? 'css'
                : extension === 'md' ? 'markdown'
                  : extension === 'py' ? 'python'
                    : extension === 'jsx' ? 'jsx'
                      : extension === 'tsx' ? 'tsx'
                        : extension === 'js' || extension === 'mjs' ? 'javascript'
                          : 'typescript';
        return {
          id: `github-${result.repository}-${file.path}`,
          path: file.path,
          content: file.content,
          language,
          type: extension === 'css' ? 'style' as const
            : extension === 'json' ? 'config' as const
              : extension === 'html' || /(^|\/)(page|index)\.(tsx?|jsx?)$/i.test(file.path) ? 'page' as const
                : /(^|\/)(component|components)(\/|$)/i.test(file.path) ? 'component' as const
                  : 'other' as const,
          isModified: false,
          createdAt: now,
          updatedAt: now,
        };
      });

      const preferredFile = importedFiles.find((file) => /(^|\/)index\.html$/i.test(file.path))
        ?? importedFiles.find((file) => /(^|\/)(App|page)\.(tsx|jsx|html)$/i.test(file.path))
        ?? importedFiles.find((file) => /^README\.md$/i.test(file.path))
        ?? importedFiles[0];
      if (!preferredFile) throw new Error('El repositorio no contiene archivos compatibles.');
      setWorkspaceFiles([preferredFile, ...importedFiles.filter((file) => file.id !== preferredFile.id)]);

      const [owner, repository] = result.repository.split('/');
      setGithubRepo({ owner, repository, branch: result.branch, headSha: result.headSha });
      const isWeb = preferredFile.language === 'html';
      applyImportedArtifact({
        id: preferredFile.id,
        name: result.repository,
        type: isWeb ? 'web' : 'document',
        content: preferredFile.content,
        language: preferredFile.language,
        path: preferredFile.path,
        createdAt: now,
        updatedAt: now,
      });
      setActiveWorkspaceFile(preferredFile.id);
      setGithubStatus(`Importados ${importedFiles.length} archivos de ${result.repository}. Las dependencias no se ejecutan ni instalan automáticamente.`);
      if (result.manifests?.length) {
        setGithubStatus((status) => `${status} Manifiestos detectados: ${result.manifests?.join(', ')}.`);
      }
      setGithubDialogOpen(false);
    } catch (error) {
      console.error('[Workspace] GitHub import failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo importar el repositorio.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleConnectGithub = async () => {
    try {
      await preparePrivateSpace();
      const supabase = createSupabaseClient();
      const { data, error } = await supabase.auth.linkIdentity({
        provider: 'github',
        options: {
          scopes: 'repo',
          redirectTo: `${window.location.origin}/auth/callback?next=/`,
        },
      });
      if (error) throw error;
      if (!data.url) throw new Error('Supabase no devolvió una URL de autorización de GitHub.');
      window.location.assign(data.url);
    } catch (error) {
      console.error('[Workspace] GitHub OAuth failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo conectar GitHub. Verifica que el proveedor esté habilitado en Supabase.');
    }
  };

  const handleGithubCommit = async () => {
    if (!githubRepo) return;
    const message = window.prompt('Confirma el mensaje del commit:', `Update ${liveArtifact?.path ?? 'workspace'} with Yosseling`);
    if (!message?.trim()) return;

    setGithubBusy(true);
    setGithubStatus('');
    try {
      const { data: { session } } = await createSupabaseClient().auth.getSession();
      if (!session?.provider_token) {
        setGithubStatus('GitHub no está conectado. Conecta tu identidad de GitHub y vuelve a importar el repositorio.');
        return;
      }
      const files = workspaceFiles.map(({ path, content }) => ({ path, content }));
      const response = await fetch('/api/github/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...githubRepo, token: session.provider_token, message, files }),
      });
      const result = await response.json() as { error?: string; sha?: string; url?: string };
      if (!response.ok || !result.sha) throw new Error(result.error ?? 'No se pudo publicar el commit.');
      setGithubRepo({ ...githubRepo, headSha: result.sha });
      setGithubStatus(result.url ? `Push completado: ${result.url}` : `Push completado (${result.sha.slice(0, 7)}).`);
    } catch (error) {
      console.error('[Workspace] GitHub push failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo hacer el push.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleShareArtifact = async () => {
    if (!liveArtifact) return;
    setGithubBusy(true);
    setGithubStatus('');
    try {
      await preparePrivateSpace();
      const response = await fetch('/api/workspace/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artifactId: liveArtifact.id,
          name: liveArtifact.name,
          type: liveArtifact.type,
          path: liveArtifact.path,
          content: liveArtifact.content,
        }),
      });
      const result = await response.json() as { error?: string; publicId?: string };
      if (!response.ok || !result.publicId) throw new Error(result.error ?? 'No se pudo publicar el artefacto.');
      const publicUrl = `${window.location.origin}/preview/${result.publicId}`;
      try {
        await navigator.clipboard.writeText(publicUrl);
        setGithubStatus('Enlace público copiado al portapapeles.');
      } catch {
        setGithubStatus(`Enlace público: ${publicUrl}`);
      }
    } catch (error) {
      console.error('[Workspace] Publishing artifact failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo generar el enlace público.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleCreateCollaborationInvite = async () => {
    if (!liveArtifact) return;
    setGithubBusy(true);
    setCollaborationStatus('');
    try {
      await preparePrivateSpace();
      const doc = new Y.Doc();
      doc.getText('content').insert(0, liveArtifact.content);
      const documentState = encodeBase64Update(Y.encodeStateAsUpdate(doc));
      doc.destroy();

      const response = await fetch('/api/workspace/collaborate/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artifactId: liveArtifact.id,
          name: liveArtifact.name,
          type: liveArtifact.type,
          path: liveArtifact.path,
          content: liveArtifact.content,
          documentState,
        }),
      });
      const result = await response.json() as { error?: string; collaborationInviteId?: string };
      if (!response.ok || !result.collaborationInviteId) {
        throw new Error(result.error ?? 'No se pudo crear el enlace de coedición.');
      }
      const inviteUrl = `${window.location.origin}/collab/${result.collaborationInviteId}`;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        setCollaborationStatus('Enlace secreto copiado. Solo usuarios autenticados podrán unirse.');
      } catch {
        setCollaborationStatus(`Enlace secreto (compártelo con cuidado): ${inviteUrl}`);
      }
    } catch (error) {
      console.error('[Workspace collaboration] Could not create invite:', error);
      setCollaborationStatus(error instanceof Error ? error.message : 'No se pudo crear la invitación.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleImportFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const [file] = Array.from(files);
    if (!file) return;

    setIsImporting(true);
    try {
      const imported = await parseImportedFile(file);
      imported.path = uniqueArtifactPath(imported.path, useAppStore.getState().workspaceFiles.map((file) => file.path));
      applyImportedArtifact(imported);
    } catch (error) {
      console.error('[Workspace import] Could not parse the selected file:', error);
      setGithubStatus(error instanceof Error ? `No se pudo importar ${file.name}: ${error.message}` : `No se pudo importar ${file.name}.`);
    } finally {
      setIsImporting(false);
      setIsDraggingFile(false);
      if (importInputRef.current) {
        importInputRef.current.value = '';
      }
    }
  };

  const handleOpenImageModal = () => {
    const paragraph = getSelectedParagraph();
    if (!paragraph) return;
    setImageModal({
      open: true,
      paragraph,
      prompt: paragraph.slice(0, 180),
      style: 'Academic',
    });
  };

  const handleCreateIllustration = async () => {
    if (!imageModal.paragraph) return;
    setIsGeneratingImage(true);
    try {
      const prompt = `${imageModal.prompt || imageModal.paragraph}, ${imageModal.style.toLowerCase()} style, editorial illustration, detailed, high quality`;
      const res = await fetch('/api/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json() as { success?: boolean; imageUrl?: string; error?: string };
      if (!res.ok || !data.success || !data.imageUrl) {
        throw new Error(data.error ?? 'No se pudo generar la ilustración.');
      }
      const markdown = `\n\n![${imageModal.paragraph.slice(0, 36) || 'Ilustración'}](${data.imageUrl})\n`;
      const textarea = textareaRef.current;
      if (textarea) {
        const currentValue = textarea.value;
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const nextValue = `${currentValue.slice(0, start)}${currentValue.slice(start, end)}${markdown}${currentValue.slice(end)}`;
        textarea.value = nextValue;
        updateActiveFile(nextValue);
      }
      setImageModal({ open: false, paragraph: '', prompt: '', style: 'Academic' });
    } catch {
      setImageModal((current) => ({ ...current, open: false }));
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const applyTemplate = (template: CanvasTemplate) => {
    applyImportedArtifact(createTemplateCopy(template, useAppStore.getState().workspaceFiles));
  };

  const handleCopy = async () => {
    if (!liveArtifact) return;
    try {
      await navigator.clipboard.writeText(liveArtifact.content);
      setCopied(true);
      setExportNotice('Contenido copiado al portapapeles.');
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setExportNotice('No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.');
    }
  };

  const handleDownload = () => {
    if (!liveArtifact) return;
    const blob = new Blob([liveArtifact.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = liveArtifact.path.replace(/\\/g, '/').split('/').pop() || 'yosseling-artifact.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setExportNotice('Archivo descargado.');
  };

  const handleVersionStep = (offset: -1 | 1) => {
    const index = history.index + offset;
    const snapshot = history.versions[index];
    if (!snapshot || snapshot.id !== liveArtifact?.id || collaboration) return;
    setHistory({ ...history, index });
    updateActiveFile(snapshot.content);
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const getSelectedParagraph = () => {
    const textarea = textareaRef.current;
    if (!textarea) return '';
    const value = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end).trim();
    if (selected) return selected;

    const before = value.slice(0, start);
    const after = value.slice(end);
    const beforeLine = before.split(/\n/).pop() ?? '';
    const afterLine = after.split(/\n/).find(Boolean) ?? '';
    return (beforeLine + afterLine).trim();
  };

  /**
   * Pide al servidor un archivo real (PDF con texto seleccionable, DOCX nativo o PPTX).
   * Devuelve el nombre descargado o null si falla (para usar el respaldo local).
   */
  const requestServerExport = async (kind: 'pdf' | 'docx' | 'pptx' | 'xlsx'): Promise<string | null> => {
    if (!liveArtifact || navigator.onLine === false) return null;
    const profile = useAppStore.getState();
    if (!profile.authUser || profile.settings.runtimeMode === 'local') return null;
    try {
      const res = await fetch('/api/artifacts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          title: extractReadableTitle(kind, liveArtifact.content, artifactBaseName(liveArtifact.path)),
          content: liveArtifact.content,
        }),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error || `HTTP ${res.status}`);
      }
      if (res.redirected || res.headers.get('content-type')?.includes('text/html')) throw new Error('Sesión caducada.');
      const blob = await res.blob();
      if (!blob.size) throw new Error('El archivo exportado llegó vacío.');
      const headerName = res.headers.get('X-Artifact-Filename');
      let filename = `${artifactBaseName(liveArtifact.path)}.${kind}`;
      if (headerName) {
        try {
          filename = decodeURIComponent(headerName);
        } catch {
          /* conserva el nombre por defecto */
        }
      }
      downloadBlob(blob, filename);
      return filename;
    } catch (error) {
      console.warn(`[Export ${kind.toUpperCase()}] Respaldo local:`, error);
      return null;
    }
  };

  const handleExportPdf = async () => {
    if (!liveArtifact || isExportingPdf) return;
    setIsExportingPdf(true);
    setExportNotice('Preparando el PDF…');

    const serverFile = await requestServerExport('pdf');
    if (serverFile) {
      setExportNotice('PDF descargado.');
      setIsExportingPdf(false);
      return;
    }

    // La vista previa visible está aislada en un iframe sin `allow-same-origin` (y en la pestaña
    // Exportar ni siquiera está montada). Generamos una copia estática sin scripts en un iframe
    // oculto accesible para capturarla con html2canvas sin romper el aislamiento del preview.
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText =
      'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;pointer-events:none;background:#0a0a0c;';
    const cleanupFrame = () => frame.remove();

    try {
      const loaded = new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(
          () => reject(new Error('La vista previa tardó demasiado en cargar.')),
          12_000,
        );
        frame.addEventListener('load', () => {
          window.clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      frame.srcdoc = previewDoc;
      document.body.appendChild(frame);
      await loaded;

      const doc = frame.contentDocument;
      if (!doc?.body) throw new Error('No se pudo preparar la vista previa.');
      const pageWidthPx = 794;
      const contentHeight = Math.max(
        doc.documentElement.scrollHeight,
        doc.body.scrollHeight,
        1123,
      );
      frame.style.height = `${contentHeight}px`;
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

      const canvas = await html2canvas(doc.body, {
        backgroundColor: '#0a0a0c',
        scale: 2,
        width: pageWidthPx,
        height: contentHeight,
        windowWidth: pageWidthPx,
        windowHeight: contentHeight,
        logging: false,
      });
      if (!canvas.width || !canvas.height) throw new Error('La captura del documento quedó vacía.');

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 20;
      const imageWidth = pageWidth - margin * 2;
      const usableHeight = pageHeight - margin * 2;
      const pxPerPt = canvas.width / imageWidth;
      const sliceHeightPx = Math.max(1, Math.floor(usableHeight * pxPerPt));
      const totalPages = Math.max(1, Math.ceil(canvas.height / sliceHeightPx));

      for (let page = 0; page < totalPages; page += 1) {
        if (page > 0) pdf.addPage();
        const sourceY = page * sliceHeightPx;
        const sliceHeight = Math.min(sliceHeightPx, canvas.height - sourceY);
        if (sliceHeight <= 0) break;

        const slice = document.createElement('canvas');
        slice.width = canvas.width;
        slice.height = sliceHeight;
        const context2d = slice.getContext('2d');
        if (!context2d) throw new Error('No se pudo crear la página del PDF.');
        context2d.fillStyle = '#0a0a0c';
        context2d.fillRect(0, 0, slice.width, slice.height);
        context2d.drawImage(canvas, 0, sourceY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
        pdf.addImage(
          slice.toDataURL('image/png'),
          'PNG',
          margin,
          margin,
          imageWidth,
          sliceHeight / pxPerPt,
        );
      }

      pdf.save(`${artifactBaseName(liveArtifact.path)}.pdf`);
      setExportNotice('PDF descargado.');
    } catch (error) {
      console.error('[Export PDF] Error:', error);
      setExportNotice(
        error instanceof Error
          ? `No se pudo exportar el PDF: ${error.message}`
          : 'No se pudo exportar el PDF.',
      );
    } finally {
      cleanupFrame();
      setIsExportingPdf(false);
    }
  };

  const handleExportDocx = async () => {
    if (!liveArtifact) return;
    setExportNotice('Preparando el documento de Word…');

    const serverFile = await requestServerExport('docx');
    if (serverFile) {
      setExportNotice('Documento de Word (.docx) descargado.');
      return;
    }

    try {
      const base = artifactBaseName(liveArtifact.path);
      const blob = await makeDocx({ title: base, content: liveArtifact.content });
      downloadBlob(blob, base + '.docx');
      setExportNotice('Word descargado desde este dispositivo.');
    } catch {
      setExportNotice('No se pudo crear el archivo Word. Prueba con un documento más pequeño.');
    }
  };

  const handleExportHtml = () => {
    if (!liveArtifact) return;
    const lower = liveArtifact.path.toLowerCase();
    const isHtmlArtifact = lower.endsWith('.html') || lower.endsWith('.htm')
      || liveArtifact.type === 'web'
      || /<!doctype html|<html\b/i.test(liveArtifact.content);
    const htmlContent = isHtmlArtifact ? liveArtifact.content : previewDoc;
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    downloadBlob(blob, `${artifactBaseName(liveArtifact.path)}.html`);
    setExportNotice('Documento HTML descargado.');
  };

  const handleExportXlsx = async () => {
    if (!liveArtifact) return;
    setExportNotice('Preparando la hoja de cálculo…');
    const serverFile = await requestServerExport('xlsx');
    if (serverFile) {
      setExportNotice('Hoja de cálculo Excel (.xlsx) descargada.');
      return;
    }
    try {
      const sheets = parseSpreadsheet(liveArtifact.content);
      const workbook = XLSX.utils.book_new();
      if (sheets.length > 0) {
        sheets.forEach((sheet, index) => {
          const worksheet = XLSX.utils.aoa_to_sheet(sheet.rows);
          XLSX.utils.book_append_sheet(workbook, worksheet, (sheet.name || `Hoja${index + 1}`).slice(0, 31));
        });
      } else {
        const lines = liveArtifact.content.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).filter(Boolean);
        const worksheet = XLSX.utils.aoa_to_sheet([['Contenido'], ...lines.map((line) => [line])]);
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Datos');
      }
      const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      downloadBlob(blob, `${artifactBaseName(liveArtifact.path)}.xlsx`);
      setExportNotice('Hoja de cálculo Excel (.xlsx) descargada.');
    } catch (error) {
      console.error('[Export XLSX] Error:', error);
      setExportNotice('No se pudo exportar la hoja de cálculo.');
    }
  };

  const handleExportPptx = async () => {
    if (!liveArtifact) return;
    setExportNotice('Preparando la presentación…');

    const serverFile = await requestServerExport('pptx');
    if (serverFile) {
      setExportNotice('Presentación PowerPoint (.pptx) descargada.');
      return;
    }

    try {
      const base = artifactBaseName(liveArtifact.path, 'presentacion');
      const pptx = buildPresentation({
        title: extractReadableTitle('pptx', liveArtifact.content, base),
        content: liveArtifact.content,
      });
      await pptx.writeFile({ fileName: base + '.pptx' });
      setExportNotice('Presentación PowerPoint descargada.');
    } catch (err) {
      console.error('[Export PPTX] Error:', err);
      setExportNotice('No se pudo exportar la presentación PowerPoint.');
    }
  };

  const handleSelection = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const selection = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (!selection.trim()) {
      setGhostMenu({ visible: false, x: 0, y: 0, text: '' });
      return;
    }

    const rect = textarea.getBoundingClientRect();
    const containerRect = textarea.parentElement?.getBoundingClientRect() ?? rect;
    const caretOffset = textarea.value.slice(0, textarea.selectionStart).split('\n').length;
    const top = rect.top - containerRect.top + (caretOffset - 1) * 22 - textarea.scrollTop;
    setGhostMenu({
      visible: true,
      x: Math.max(8, Math.min(containerRect.width - 210, rect.left - containerRect.left + 120)),
      y: Math.max(8, Math.min(containerRect.height - 44, top)),
      text: selection,
    });
  };

  const runGhostAction = (action: 'rewrite' | 'translate' | 'expand' | 'fix') => {
    const textarea = textareaRef.current;
    if (!textarea || !ghostMenu.text) return;
    const before = textarea.value.slice(0, textarea.selectionStart);
    const after = textarea.value.slice(textarea.selectionEnd);
    const selected = ghostMenu.text.trim();

    let finalText = selected;
    if (action === 'rewrite') finalText = `Reescrito: ${selected.trim()}`;
    if (action === 'translate') finalText = `[Traducción] ${selected.trim()}`;
    if (action === 'expand') finalText = `${selected.trim()}\n\nMás detalle: El contenido se amplía con contexto adicional y una estructura más clara.`;
    if (action === 'fix') finalText = selected.replace(/teh/gi, 'the').replace(/recieve/gi, 'receive').replace(/occured/gi, 'occurred');

    const nextValue = `${before}${finalText}${after}`;
    textarea.value = nextValue;
    updateActiveFile(nextValue);
    setGhostMenu({ visible: false, x: 0, y: 0, text: '' });
  };

  if (!liveArtifact) {
    return (
      <div className="flex h-full flex-col bg-[#090b12] text-slate-300">
        <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between py-1.5 [&_button]:min-h-9 [&_button]:min-w-9 gap-2 border-b border-white/[0.07] bg-[#17171e] px-3 sm:gap-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-sm font-bold text-violet-300">Y</div>
            <div className="hidden min-w-0 lg:block">
              <p className="text-[9px] leading-3 text-slate-500">Proyecto</p>
              <p className="truncate text-[11px] font-medium text-slate-200">{githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : 'Nuevo proyecto'}</p>
            </div>
            <button
              type="button"
              onClick={onToggleChat}
              disabled={!onToggleChat}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
              aria-label={isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}
            >
              {isChatCollapsed ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
              <span className="hidden xl:inline">{isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}</span>
            </button>
          </div>
          <nav className="order-last flex w-full items-center justify-center rounded-md md:order-none md:w-auto border border-white/[0.07] bg-[#101116] p-0.5" aria-label="Vistas del área de trabajo">
            {TAB_ITEMS.slice(0, 2).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setWorkspacePanelTab(tab.key)}
                aria-current={workspacePanelTab === tab.key ? 'page' : undefined}
                className={cn(
                  'whitespace-nowrap rounded px-2.5 py-1.5 text-[10px] transition sm:px-3',
                  workspacePanelTab === tab.key ? 'bg-[#292a34] text-white' : 'text-slate-400 hover:text-white',
                )}
              >
                {tab.key === 'code' ? 'Editar' : tab.label}
              </button>
            ))}
          </nav>
          <div className="flex min-w-0 items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => githubRepo ? void handleGithubCommit() : setGithubDialogOpen(true)}
              disabled={githubBusy}
              className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06] lg:inline-flex"
            >
              <RefreshCw size={12} className={githubBusy ? 'animate-spin' : ''} /> Sincronizar
            </button>
            <button
              type="button"
              onClick={() => setGithubDialogOpen(true)}
              disabled={githubBusy}
              className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06] xl:inline-flex"
            >
              <Github size={12} /> Repositorio Git
            </button>
            <button
              type="button"
              onClick={() => void handleShareArtifact()}
              disabled={githubBusy}
              aria-label="Compartir proyecto"
              title="Compartir proyecto"
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06] disabled:opacity-50"
            >
              <Share2 size={12} /><span className="hidden 2xl:inline">Compartir</span>
            </button>
            {!collaboration && (
              <button
                type="button"
                onClick={() => void handleCreateCollaborationInvite()}
                disabled={githubBusy}
                className="hidden rounded-md border border-white/[0.08] p-1.5 text-slate-300 hover:bg-white/[0.06] lg:inline-flex"
                title="Invitar colaboradores"
              >
                <Users size={12} />
              </button>
            )}
            <button type="button" aria-label="Exportar" title="Exportar" onClick={() => setWorkspacePanelTab('exports')} className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06]">
              <Download size={12} /><span className="hidden sm:inline">Exportar</span>
            </button>
            <button
              type="button"
              onClick={onToggleFullIde}
              disabled={!onToggleFullIde}
              className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-violet-400/25 bg-violet-400/10 px-2 py-1.5 text-[10px] text-violet-100 hover:bg-violet-400/20 lg:inline-flex disabled:opacity-50"
            >
              {isFullIdeMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              {isFullIdeMode ? 'Salir del IDE' : 'Modo IDE completo'}
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              disabled={isImporting}
              aria-label="Importar archivos"
              className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
              title={isImporting ? 'Importando…' : 'Importar archivos'}
            >
              <FolderOpen size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsWorkspaceOpen(false);
                onCloseWorkspace?.();
              }}
              aria-label="Cerrar Workspace"
              className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X size={14} />
            </button>
          </div>
        </header>

        <input
          ref={importInputRef}
          type="file"
          accept=".pdf,.docx,.pptx,.xlsx,.csv,.html,.md,.txt"
          className="hidden"
          onChange={(event) => void handleImportFiles(event.target.files)}
        />

        {githubStatus && <p role="status" className="px-4 py-2 text-[10px] text-slate-300">{githubStatus}</p>}
        {collaborationStatus && <p role="status" className="px-4 py-2 text-[10px] text-emerald-100/80">{collaborationStatus}</p>}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="hidden w-[190px] shrink-0 lg:block border-r border-white/[0.07] bg-[#101117]">
            <FileExplorer />
          </aside>
          <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-5">
          <div
            onDragOver={(event) => { event.preventDefault(); setIsDraggingFile(true); }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(event) => {
              event.preventDefault();
              void handleImportFiles(event.dataTransfer.files);
            }}
            className={`rounded-2xl border border-dashed p-4 transition ${isDraggingFile ? 'border-purple-400 bg-purple-500/10' : 'border-white/10 bg-white/5'}`}
          >
            <div className="mb-2 flex items-center gap-2 text-purple-200">
              <Sparkles className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-[0.2em]">Importar documento</span>
            </div>
            <p className="text-sm text-slate-300">Arrastra un PDF, DOCX, PPTX, XLSX o CSV para editarlo.</p>
            <button type="button" onClick={() => importInputRef.current?.click()} disabled={isImporting}
              className="mt-3 rounded-xl border border-violet-400/25 bg-violet-500/15 px-4 py-3 text-sm text-violet-100">
              {isImporting ? 'Importando…' : 'Elegir archivo'}
            </button>
          </div>

          <div className="rounded-2xl border border-purple-500/20 bg-purple-500/10 p-4">
            <div className="mb-2 flex items-center gap-2 text-purple-200">
              <Sparkles className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-[0.2em]">Plantillas rápidas</span>
            </div>
            <p className="text-sm text-slate-300">Inicia un proyecto con una plantilla lista para editar.</p>
          </div>

          <div className="grid gap-3">
            {QUICK_STARTERS.map((starter) => (
              <button
                key={starter.id}
                type="button"
                onClick={() => applyTemplate(starter)}
                className="rounded-2xl border border-white/10 bg-white/5 p-4 text-left transition hover:border-purple-500/30 hover:bg-purple-500/10"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-white">{starter.name}</span>
                  <span className="rounded-full border border-purple-500/20 bg-purple-500/10 px-2 py-0.5 text-[9px] uppercase tracking-[0.12em] text-purple-200">
                    {starter.type === 'web' ? 'Web' : starter.path.startsWith('presentaciones/') ? 'PPTX' : 'Word'}
                  </span>
                </div>
                <p className="text-xs text-slate-400">{starter.path}</p>
              </button>
            ))}
          </div>
          </section>
        </div>
        {githubDialogOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="github-import-title">
            <div className="w-full max-w-lg rounded-2xl border border-purple-500/20 bg-[#0c0d13] p-5 shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 id="github-import-title" className="text-sm font-semibold text-white">Importar desde GitHub</h2>
                  <p className="mt-1 text-[11px] text-slate-400">Repositorio público o privado con autorización GitHub vinculada.</p>
                </div>
                <button type="button" onClick={() => setGithubDialogOpen(false)} className="text-lg text-slate-400 hover:text-white" aria-label="Cerrar">×</button>
              </div>
              <label htmlFor="github-repository-url" className="mb-1.5 block text-[11px] text-slate-300">URL del repositorio</label>
              <input
                id="github-repository-url"
                type="url"
                value={githubRepositoryUrl}
                onChange={(event) => setGithubRepositoryUrl(event.target.value)}
                placeholder="https://github.com/owner/repository"
                autoComplete="url"
                className="w-full rounded-xl border border-white/10 bg-[#0a0a0c] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-purple-500/50"
              />
              <p className="mt-2 text-[10px] leading-5 text-slate-500">
                Se importan hasta 120 archivos de texto (2.5 MB en total). Los archivos de entorno/secretos se excluyen y no se ejecuta ni instala ningún paquete automáticamente.
              </p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => void handleConnectGithub()} disabled={githubBusy} className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50">
                  <Github className="h-3.5 w-3.5" /> Conectar GitHub
                </button>
                <button type="button" onClick={() => void handleGithubImport()} disabled={githubBusy || !githubRepositoryUrl.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-50">
                  {githubBusy ? 'Importando...' : 'Importar repositorio'}
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#090b12] text-white">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between py-1.5 [&_button]:min-h-9 [&_button]:min-w-9 gap-2 border-b border-white/[0.07] bg-[#17171e] px-3 sm:gap-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-sm font-bold text-violet-300">Y</div>
          <div className="hidden min-w-0 lg:block">
            <p className="text-[9px] leading-3 text-slate-500">Proyecto</p>
            <p className="max-w-48 truncate text-[11px] font-medium text-slate-200">
              {githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : liveArtifact.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleChat}
            disabled={!onToggleChat}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            aria-label={isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}
            title={isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}
          >
            {isChatCollapsed ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
            <span className="hidden xl:inline">{isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}</span>
          </button>
        </div>

        <nav className="order-last flex w-full items-center justify-center rounded-md md:order-none md:w-auto border border-white/[0.07] bg-[#101116] p-0.5" aria-label="Vistas del área de trabajo">
          {TAB_ITEMS.slice(0, 2).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setWorkspacePanelTab(tab.key)}
              aria-current={workspacePanelTab === tab.key ? 'page' : undefined}
              className={cn(
                'whitespace-nowrap rounded px-2.5 py-1.5 text-[10px] transition sm:px-3',
                workspacePanelTab === tab.key
                  ? 'bg-[#292a34] text-white'
                  : 'text-slate-400 hover:text-white',
              )}
            >
              {tab.key === 'code' ? 'Editar' : tab.label}
            </button>
          ))}
        </nav>

        <div className="flex min-w-0 items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => githubRepo ? void handleGithubCommit() : setGithubDialogOpen(true)}
            disabled={githubBusy}
            className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50 lg:inline-flex"
            title={githubRepo ? `Sincronizar ${githubRepo.owner}/${githubRepo.repository}` : 'Sincronizar con GitHub'}
          >
            <RefreshCw size={12} className={githubBusy ? 'animate-spin' : ''} />
            {githubBusy ? 'Sincronizando…' : 'Sincronizar'}
          </button>
          <button
            type="button"
            onClick={() => setGithubDialogOpen(true)}
            disabled={githubBusy}
            className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50 xl:inline-flex"
          >
            <Github size={12} /> Repositorio Git
          </button>
          <button
            type="button"
            onClick={() => void handleShareArtifact()}
            disabled={githubBusy}
            aria-label="Compartir proyecto"
            title="Compartir proyecto"
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
          >
            <Share2 size={12} /><span className="hidden 2xl:inline">Compartir</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspacePanelTab('exports')}
            aria-label="Exportar proyecto"
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
          >
            <Download size={12} /><span className="hidden sm:inline">Exportar</span>
          </button>
          <button
            type="button"
            onClick={onToggleFullIde}
            disabled={!onToggleFullIde}
            className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-violet-400/25 bg-violet-400/10 px-2 py-1.5 text-[10px] text-violet-100 transition hover:bg-violet-400/20 lg:inline-flex disabled:opacity-50"
            aria-pressed={isFullIdeMode}
          >
            {isFullIdeMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {isFullIdeMode ? 'Salir del IDE' : 'Modo IDE completo'}
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            disabled={isImporting}
            title={isImporting ? 'Importando…' : 'Importar archivos'}
            aria-label="Importar archivos"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
          >
            <FolderOpen size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsWorkspaceOpen(false);
              onCloseWorkspace?.();
            }}
            aria-label="Cerrar Workspace"
            title="Cerrar Workspace"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
          >
            <X size={14} />
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".pdf,.docx,.pptx,.xlsx,.csv,.html,.md,.txt"
            className="hidden"
            onChange={(event) => void handleImportFiles(event.target.files)}
          />
        </div>
      </header>

      <div
        onDragOver={(event) => { event.preventDefault(); setIsDraggingFile(true); }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(event) => {
          event.preventDefault();
          void handleImportFiles(event.dataTransfer.files);
        }}
        className="border-b border-white/5 bg-[#0d0d12]"
      >
        {isDraggingFile && (
          <div className="border-b border-purple-500/30 bg-purple-500/10 px-3 py-2 text-center text-[10px] uppercase tracking-[0.22em] text-purple-100">
            Suelta el archivo para importarlo al Workspace
          </div>
        )}
        {githubStatus && (
          <div className="border-b border-white/5 px-3 py-2 text-[10px] text-slate-300" role="status">
            {githubStatus}
          </div>
        )}
        {collaborationStatus && (
          <div className="border-b border-white/5 px-3 py-2 text-[10px] text-emerald-100/80" role="status">
            {collaborationStatus}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden bg-[#101116]">
        {workspacePanelTab === 'code' && drawerOpen && (
          <aside className="hidden w-[190px] shrink-0 border-r border-white/[0.07] bg-[#101117] xl:block">
            <FileExplorer />
          </aside>
        )}
        {workspacePanelTab === 'preview' && drawerOpen && (
          <aside className="hidden w-[210px] shrink-0 border-r border-white/[0.07] bg-[#101117] xl:block">
            <div className="h-full overflow-hidden">
              <FileExplorer />
            </div>
          </aside>
        )}
        {workspacePanelTab === 'exports' && drawerOpen && (
          <aside className="hidden w-[190px] shrink-0 border-r border-white/[0.07] bg-[#101117] lg:block">
            <FileExplorer />
          </aside>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          {workspacePanelTab === 'preview' && (
            <div className="flex h-full flex-col overflow-hidden bg-[#0a0a0c]">
              <div className="flex items-center justify-between border-b border-white/5 bg-[#0d0d12] px-3 py-2">
                <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-slate-400">
                  <MonitorPlay className="h-3.5 w-3.5 text-purple-300" />
                  Vista previa
                </div>
                {previewSupportsStyles && (
                  <select
                    value={previewStyle}
                    onChange={(event) => setPreviewStyle(event.target.value as typeof previewStyle)}
                    aria-label="Estilo de vista previa"
                    className="rounded-lg border border-white/10 bg-[#0a0a0c] px-2 py-1 text-[10px] text-slate-200 outline-none"
                  >
                    {PREVIEW_STYLES.map((style) => (
                      <option key={style.key} value={style.key}>{style.label}</option>
                    ))}
                  </select>
                )}
              </div>

              {fields.length > 0 && !collaboration && (
                <details key={liveArtifact.id} className="max-h-[65%] shrink-0 overflow-y-auto border-b border-violet-400/20 bg-violet-400/[0.07] text-violet-100">
                  <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Rellenar plantilla · {fields.length} campos</summary>
                  <form
                    className="grid gap-3 px-4 pb-4 sm:grid-cols-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      const values = new Map(fields.map((field, index) => [field, String(data.get('field_' + index) ?? '')]));
                      const content = fillTemplate(liveArtifact.content, values);
                      if (content === liveArtifact.content) return;
                      applyTemplate({
                        name: liveArtifact.name + ' · Copia', type: 'document', language: 'markdown',
                        path: liveArtifact.path, content,
                      });
                    }}
                  >
                    {fields.map((field, index) => (
                      <label key={field} className="min-w-0 text-xs">
                        {field}
                        <input type="text" name={'field_' + index} maxLength={280} autoComplete="off"
                          className="mt-1 block min-h-11 w-full rounded-xl border border-violet-300/20 bg-black/20 px-3 text-base text-white outline-none focus:border-violet-300" />
                      </label>
                    ))}
                    <button type="submit" className="min-h-11 rounded-xl bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-500 sm:col-span-2">
                      Crear una copia con los datos
                    </button>
                  </form>
                </details>
              )}
              <div className="min-h-0 flex-1 overflow-hidden">
                {projectHasRunnableApp ? (
                  <WebContainerRunner
                    files={workspaceFiles}
                    projectName={githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : liveArtifact.name}
                  />
                ) : deckPreview && deckPreview.slides.length > 0 ? (
                  <SlideDeckPreview key={liveArtifact.id} content={liveArtifact.content} title={liveArtifact.name} />
                ) : sheetPreview.length > 0 ? (
                  <SpreadsheetPreview key={liveArtifact.id} content={liveArtifact.content} title={liveArtifact.name} />
                ) : (
                  <iframe
                    title="Workspace preview"
                    key={previewReloadKey}
                    srcDoc={previewDoc}
                    className="h-full w-full border-0 bg-[#0a0a0c]"
                    ref={previewFrame}
                    referrerPolicy="no-referrer"
                    sandbox={liveArtifact.type === 'web' ? 'allow-scripts' : ''}
                  />
                )}
              </div>

              {liveArtifact.type === 'web' && (
                <div className="border-t border-white/5 bg-[#090b12] p-2">
                  <div className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-purple-300">
                    <Terminal className="h-3.5 w-3.5" />
                    Consola / Registros
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-[#0a0a0c] p-2 text-[11px] text-slate-200">
                    {consoleLogs.length === 0 ? (
                      <p className="text-slate-500">Sin errores capturados.</p>
                    ) : (
                      consoleLogs.map((log) => (
                        <div key={log.id} className={cn('rounded-md px-2 py-1', log.level === 'error' ? 'bg-red-500/10 text-red-200' : 'bg-white/5 text-slate-200')}>
                          {log.level === 'error' ? '[ERROR]' : '[LOG]'} {log.message}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {workspacePanelTab === 'code' && (
            <div className="flex h-full min-w-0 overflow-hidden bg-[#0d0d12]">
              <section className="flex min-w-0 flex-1 flex-col overflow-hidden border-r border-white/[0.07]">
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#17171e] px-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Code2 className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                    <span className="text-[10px] font-medium text-slate-300">Editor</span>
                    <button
                      type="button"
                      onClick={() => setDrawerOpen((open) => !open)}
                      title={drawerOpen ? 'Ocultar explorador' : 'Mostrar explorador'}
                      aria-label={drawerOpen ? 'Ocultar explorador' : 'Mostrar explorador'}
                      className="hidden rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-white xl:inline-flex"
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-500">{liveArtifact.language}</span>
                    <button
                      type="button"
                      onClick={handleOpenImageModal}
                      className="rounded p-1 text-slate-500 transition hover:bg-white/[0.06] hover:text-violet-200"
                      aria-label="Generar imagen para el texto seleccionado"
                      title="Generar imagen para el texto seleccionado"
                    >
                      <Sparkles size={12} />
                    </button>
                  </div>
                </div>
                <div className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-white/[0.06] bg-[#14151b]">
                  {workspaceFiles.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => setActiveWorkspaceFile(file.id)}
                      className={cn(
                        'flex max-w-48 shrink-0 items-center gap-2 border-r border-white/[0.05] px-3 text-[10px] transition',
                        file.id === activeWorkspaceFile
                          ? 'border-t-2 border-t-violet-400 bg-[#1e1f27] text-white'
                          : 'border-t-2 border-t-transparent text-slate-500 hover:bg-white/[0.03] hover:text-slate-300',
                      )}
                      title={file.path}
                    >
                      <span className="truncate">{file.path}</span>
                      {file.isModified && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-300" />}
                    </button>
                  ))}
                </div>
                <div className="relative min-h-0 flex-1 overflow-hidden">
                  <CodeEditor readOnly={false} inputRef={textareaRef} onSelection={handleSelection} />
                  {ghostMenu.visible && (
                    <div
                      className="absolute z-20 flex gap-1 rounded-lg border border-white/10 bg-[#17171e] p-1 shadow-xl"
                      style={{ left: ghostMenu.x, top: ghostMenu.y }}
                    >
                      {[
                        { label: 'Reescribir', action: 'rewrite' },
                        { label: 'Traducir', action: 'translate' },
                        { label: 'Expandir', action: 'expand' },
                        { label: 'Corregir', action: 'fix' },
                      ].map((option) => (
                        <button
                          key={option.action}
                          type="button"
                          onClick={() => runGhostAction(option.action as 'rewrite' | 'translate' | 'expand' | 'fix')}
                          className="rounded px-2 py-1 text-[9px] text-slate-300 transition hover:bg-violet-500/15 hover:text-white"
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="hidden min-w-[260px] flex-1 flex-col overflow-hidden bg-[#0b0c11] lg:flex">
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#17171e] px-3">
                  <div className="flex items-center gap-2 text-[10px] font-medium text-slate-300">
                    <MonitorPlay className="h-3.5 w-3.5 text-violet-300" />
                    Vista previa en vivo
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="hidden items-center gap-1 text-[9px] text-emerald-300 sm:inline-flex">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> En vivo
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewReloadKey((key) => key + 1)}
                      title="Actualizar vista previa"
                      aria-label="Actualizar vista previa"
                      className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-white"
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden bg-white">
                  {workspaceFiles.some((file) => file.path.replace(/\\/g, '/') === 'package.json') ? (
                    <WebContainerRunner
                      files={workspaceFiles}
                      projectName={githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : liveArtifact.name}
                    />
                  ) : (
                    <iframe
                      title="Workspace live preview"
                      key={previewReloadKey}
                      srcDoc={previewDoc}
                      className="h-full w-full border-0"
                      ref={previewFrame}
                    referrerPolicy="no-referrer"
                    sandbox={liveArtifact.type === 'web' ? 'allow-scripts' : ''}
                    />
                  )}
                </div>
                <div className="max-h-28 shrink-0 overflow-auto border-t border-white/[0.07] bg-[#101116] px-3 py-2 font-mono text-[10px]">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[9px] uppercase tracking-[0.14em] text-slate-500">
                    <Terminal size={12} /> Terminal / Consola
                  </div>
                  {consoleLogs.length === 0 ? (
                    <p className="text-slate-600">Vista previa lista. Aún no hay registros.</p>
                  ) : (
                    <div className="space-y-1">
                      {consoleLogs.slice(-8).map((log) => (
                        <div key={log.id} className={log.level === 'error' ? 'text-red-300' : 'text-slate-400'}>
                          {log.level === 'error' ? '[ERROR]' : '[LOG]'} {log.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {workspacePanelTab === 'exports' && (
            <div className="h-full overflow-y-auto bg-[#0a0a0c] px-5 py-5 text-slate-200">
              <div className="mx-auto my-auto flex w-full max-w-2xl flex-col gap-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-purple-300">
                  <FileText className="h-3.5 w-3.5" />
                  Exportar
                </div>
                <p className="mb-4 text-sm text-slate-400">
                  {liveArtifact.content.trim().split(/\s+/).filter(Boolean).length} palabras · {liveArtifact.content.length} caracteres
                </p>
                <details className="mb-4 rounded-xl border border-white/10 text-sm text-violet-100">
                  <summary className="cursor-pointer p-3">Crear desde una plantilla</summary>
                  <div className="grid gap-2 p-2 pt-0 sm:grid-cols-2">
                    {OFFICE_STARTERS.map((starter) => (
                      <button type="button" key={starter.id} className="rounded-lg bg-violet-500/15 p-3 text-left hover:bg-violet-500/25"
                        onClick={() => applyTemplate(starter)}>
                        {starter.name}
                      </button>
                    ))}
                  </div>
                </details>
                {exportNotice && (
                  <p
                    role="status"
                    className="mb-4 rounded-lg border border-purple-400/20 bg-purple-500/10 px-3 py-2 text-xs leading-5 text-purple-100"
                  >
                    {exportNotice}
                  </p>
                )}

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-purple-500/30 bg-purple-500/10 px-4 py-2.5 text-sm font-medium text-purple-100 transition hover:bg-purple-500/20"
                  >
                    <Copy className="h-4 w-4" />
                    {copied ? 'Copiado' : 'Copiar contenido'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPdf()}
                    disabled={isExportingPdf}
                    aria-busy={isExportingPdf}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 disabled:cursor-wait disabled:opacity-60"
                  >
                    <Download className="h-4 w-4" />
                    {isExportingPdf ? 'Generando PDF…' : 'Exportar PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportDocx()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar Word (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportHtml}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar HTML
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPptx()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar PowerPoint
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportXlsx()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Descargar archivo
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0d0d12] p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  <span>Contenido</span>
                  {!collaboration && history.versions.length > 1 && (
                    <div className="flex items-center gap-2" aria-label="Historial de esta sesión">
                      <button type="button" disabled={history.index === 0} onClick={() => handleVersionStep(-1)}
                        className="rounded-lg border border-white/10 p-2.5 disabled:opacity-40" aria-label="Restaurar versión anterior">
                        <ChevronLeft size={16} />
                      </button>
                      <span aria-live="polite">Versión {history.index + 1} de {history.versions.length}</span>
                      <button type="button" disabled={history.index + 1 === history.versions.length} onClick={() => handleVersionStep(1)}
                        className="rounded-lg border border-white/10 p-2.5 disabled:opacity-40" aria-label="Restaurar versión siguiente">
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  aria-label="Contenido que se exportará"
                  value={liveArtifact.content}
                  onChange={(event) => updateActiveFile(event.target.value)}
                  spellCheck={false}
                  className="h-44 w-full resize-none rounded-xl border border-white/10 bg-[#0a0a0c] p-3 text-base sm:text-[12px] leading-6 text-slate-200 outline-none focus:border-purple-500/50"
                />
              </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {githubDialogOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="github-import-title">
          <div className="w-full max-w-lg rounded-2xl border border-purple-500/20 bg-[#0c0d13] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 id="github-import-title" className="text-sm font-semibold text-white">Importar desde GitHub</h2>
                <p className="mt-1 text-[11px] text-slate-400">Repositorio público o privado con autorización GitHub vinculada.</p>
              </div>
              <button type="button" onClick={() => setGithubDialogOpen(false)} className="text-lg text-slate-400 hover:text-white" aria-label="Cerrar">×</button>
            </div>
            <label htmlFor="github-repository-url" className="mb-1.5 block text-[11px] text-slate-300">URL del repositorio</label>
            <input
              id="github-repository-url"
              type="url"
              value={githubRepositoryUrl}
              onChange={(event) => setGithubRepositoryUrl(event.target.value)}
              placeholder="https://github.com/owner/repository"
              autoComplete="url"
              className="w-full rounded-xl border border-white/10 bg-[#0a0a0c] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-purple-500/50"
            />
            <p className="mt-2 text-[10px] leading-5 text-slate-500">
              Se importan hasta 120 archivos de texto (2.5 MB en total). Los archivos de entorno/secretos se excluyen y no se ejecuta ni instala ningún paquete automáticamente.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleConnectGithub()}
                disabled={githubBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
              >
                <Github className="h-3.5 w-3.5" />
                Conectar GitHub
              </button>
              <button
                type="button"
                onClick={() => void handleGithubImport()}
                disabled={githubBusy || !githubRepositoryUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-50"
              >
                {githubBusy ? 'Importando...' : 'Importar repositorio'}
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {imageModal.open && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-purple-500/20 bg-[#0c0d13] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-[0.18em] text-purple-300">Generar ilustración</p>
              <button type="button" onClick={() => setImageModal((current) => ({ ...current, open: false }))} className="text-sm text-slate-400 hover:text-white">×</button>
            </div>
            <p className="mb-3 text-sm text-slate-300">Se insertará una imagen markdown justo debajo del párrafo seleccionado.</p>
            <textarea
              value={imageModal.prompt}
              onChange={(event) => setImageModal((current) => ({ ...current, prompt: event.target.value }))}
              className="h-24 w-full resize-none rounded-xl border border-white/10 bg-[#0a0a0c] p-3 text-sm text-slate-200 outline-none focus:border-purple-500/40"
            />
            <div className="mt-3 flex items-center gap-2">
              <label className="text-[10px] uppercase tracking-[0.18em] text-slate-400">Estilo</label>
              <select
                value={imageModal.style}
                onChange={(event) => setImageModal((current) => ({ ...current, style: event.target.value as 'Academic' | 'Photography' | 'Illustration' | 'Editorial' }))}
                className="rounded-lg border border-white/10 bg-[#0a0a0c] px-2 py-1 text-[11px] text-slate-200 outline-none"
              >
                <option value="Academic">Académico</option>
                <option value="Photography">Fotografía</option>
                <option value="Illustration">Ilustración</option>
                <option value="Editorial">Editorial</option>
              </select>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setImageModal((current) => ({ ...current, open: false }))} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-200">Cancelar</button>
              <button type="button" disabled={isGeneratingImage} onClick={handleCreateIllustration} className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-sm text-purple-100 disabled:opacity-60">
                {isGeneratingImage ? 'Generando...' : 'Crear imagen'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
