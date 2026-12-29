import { designs, type Design } from './studio';
import type { WorkspaceFile } from '@/types';
import { parseMarkdownBlocks } from './artifact-markdown';

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Devuelve el nombre base del artefacto (sin carpeta ni extensión) para las exportaciones. */
export function artifactBaseName(path: string, fallback = 'yosseling-artifact') {
  const fileName = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const base = fileName.replace(/\.[^/.]+$/, '').trim();
  return base || fallback;
}

export function sanitizeArtifactText(raw: string) {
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

export function markdownToHtml(md: string, mode: string, design: Design = 'classic') {
  const p = designs[design];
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

  if (design !== 'classic') Object.assign(palette, {
    background: '#fff', text: '#' + p.ink, accent: '#' + p.accent,
    font: design === 'print' ? 'Georgia, serif' : 'system-ui, sans-serif',
  });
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
          table {width:100%; border-collapse:collapse} th,td {padding:.5rem;text-align:left;border:1px solid #8885}
          ${design !== 'classic' ? `
          th{background:#${p.accent};color:white} tr:nth-child(even){background:#${p.tint}}
          div.preview-shell {border:0;padding:0;max-width:760px}
          h1{font-size:clamp(28px,5vw,54px);letter-spacing:-.035em;padding:1em .65em;background:#${p.tint};border-top:6px solid #${p.accent}}
          h2{margin-top:1.6em;border-bottom:1px solid #${p.accent};padding-bottom:.35em}
          ${design === 'print' ? 'h1{background:none;font-style:italic;border-bottom:1px solid;padding-left:0}p:first-of-type::first-letter{font-size:2em}' : ''}
          ${design === 'garden' ? 'h1{border-radius:0 48px;border:none}h2{border:0}' : ''}
          ` : ''}
        </style>
      </head>
      <body>
        <div class="preview-shell">${body || '<p>Sin contenido.</p>'}</div>
      </body>
    </html>
  `;
}

export function createConsoleDebugScript() {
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
export function removeBrokenInlineScripts(html: string): string {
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

export function injectIntoHead(html: string, markup: string) {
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

export function inlineWorkspaceAssets(html: string, entryPath: string, files: WorkspaceFile[]) {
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
