import { htmlToPlainText } from '@/lib/artifacts';

export interface ExportSource {
  title: string;
  content: string;
}

type MdBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'code'; text: string }
  | { type: 'table'; rows: string[][] }
  | { type: 'hr' };

function looksLikeHtmlDocument(content: string): boolean {
  return /<(?:!doctype\s+html|html|body|head)\b/i.test(content);
}

/** Si el artefacto es una página web, extrae texto legible para PDF/DOCX/PPTX. */
export function exportSourceToMarkdown(content: string): string {
  if (!looksLikeHtmlDocument(content)) return content;
  return htmlToPlainText(content).replace(/\n{3,}/g, '\n\n').trim();
}

export function stripInlineMd(input: string): string {
  return input
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_match, text: string, url: string) => {
      const cleanUrl = String(url).trim();
      if (!cleanUrl || cleanUrl.startsWith('#') || cleanUrl === String(text).trim()) return String(text);
      return `${text} (${cleanUrl})`;
    })
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[^_])_([^_\n]+)_/g, '$1$2')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function parseMarkdownBlocks(markdown: string): MdBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  const tableSeparator = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (/^\s*```/.test(line)) {
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: 'code', text: codeLines.join('\n') });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      index += 1;
      continue;
    }

    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      index += 1;
      continue;
    }

    if (
      line.includes('|')
      && index + 1 < lines.length
      && tableSeparator.test(lines[index + 1])
    ) {
      const rows: string[][] = [splitTableRow(line)];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: 'table', rows });
      continue;
    }

    if (/^\s*[-*+]\s+\S/.test(line)) {
      const items: string[] = [];
      const startIndex = index;
      while (index < lines.length) {
        const itemMatch = lines[index].match(/^\s*[-*+]\s+(.+)$/);
        if (itemMatch) {
          items.push(itemMatch[1].trim());
          index += 1;
          continue;
        }
        if (
          items.length > 0
          && /^\s{2,}\S/.test(lines[index])
          && !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[index])
        ) {
          items[items.length - 1] = `${items[items.length - 1]} ${lines[index].trim()}`;
          index += 1;
          continue;
        }
        break;
      }
      if (index === startIndex) index += 1;
      if (items.length) blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    if (/^\s*\d+[.)]\s+\S/.test(line)) {
      const items: string[] = [];
      const startIndex = index;
      while (index < lines.length) {
        const itemMatch = lines[index].match(/^\s*\d+[.)]\s+(.+)$/);
        if (itemMatch) {
          items.push(itemMatch[1].trim());
          index += 1;
          continue;
        }
        if (
          items.length > 0
          && /^\s{2,}\S/.test(lines[index])
          && !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[index])
        ) {
          items[items.length - 1] = `${items[items.length - 1]} ${lines[index].trim()}`;
          index += 1;
          continue;
        }
        break;
      }
      if (index === startIndex) index += 1;
      if (items.length) blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }
      const quoteText = quoteLines.join(' ').trim();
      if (quoteText) blocks.push({ type: 'quote', text: quoteText });
      continue;
    }

    const paragraphLines: string[] = [line.trim()];
    index += 1;
    while (
      index < lines.length
      && lines[index].trim()
      && !/^#{1,6}\s+/.test(lines[index])
      && !/^\s*```/.test(lines[index])
      && !/^\s*[-*+]\s+/.test(lines[index])
      && !/^\s*\d+[.)]\s+/.test(lines[index])
      && !/^\s*>\s?/.test(lines[index])
      && !/^\s*(?:---|\*\*\*|___)\s*$/.test(lines[index])
      && !(
        lines[index].includes('|')
        && index + 1 < lines.length
        && tableSeparator.test(lines[index + 1])
      )
    ) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraphLines.join(' ') });
  }

  return blocks;
}

export function formatSpanishDate(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

// Conserva los alfabetos y símbolos que admite Office. XML no acepta ciertos controles.
function forSlide(text: string) {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').trim();
}

export interface ParsedSlide {
  title: string;
  bullets: string[];
  paragraphs: string[];
  notes: string[];
}

export function parsePresentation(markdown: string, fallbackTitle: string): ParsedSlide[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const slides: ParsedSlide[] = [];
  let current: ParsedSlide | null = null;
  // Si el markdown tiene varios "# " (formato de presentación), cada uno abre diapositiva.
  // Si solo hay un "# " (documento normal), los "## " se convierten en diapositivas.
  const h1Count = lines.filter((raw) => /^#\s+\S/.test(raw.trim())).length;
  const h2StartsSlides = h1Count < 2;

  const startSlide = (title: string): ParsedSlide => {
    const created: ParsedSlide = { title: forSlide(title) || fallbackTitle, bullets: [], paragraphs: [], notes: [] };
    slides.push(created);
    return created;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^```/.test(line)) continue;

    const h1 = line.match(/^#\s+(.+?)\s*#*$/);
    if (h1) {
      current = startSlide(stripInlineMd(h1[1]));
      continue;
    }
    const h2 = line.match(/^#{2,6}\s+(.+?)\s*#*$/);
    if (h2) {
      const headingText = forSlide(stripInlineMd(h2[1]));
      if (h2StartsSlides && /^##\s/.test(line)) {
        current = startSlide(headingText);
        continue;
      }
      const active: ParsedSlide = current ?? startSlide(fallbackTitle);
      current = active;
      if (headingText) active.paragraphs.push(headingText);
      continue;
    }
    const note = line.match(/^>\s*(?:notas?(?: del (?:ponente|orador|presentador))?|speaker notes?)\s*:\s*(.+)$/i);
    if (note) {
      current ??= startSlide(fallbackTitle);
      current.notes.push(forSlide(stripInlineMd(note[1])));
      continue;
    }
    const bullet = line.match(/^(?:[-*+•]|\d+[.)])\s+(.+)$/);
    if (bullet) {
      const active: ParsedSlide = current ?? startSlide(fallbackTitle);
      current = active;
      const text = forSlide(stripInlineMd(bullet[1]));
      if (text) active.bullets.push(text);
      continue;
    }
    if (line.includes('|')) {
      if (/^\|?[\s:|-]+\|?$/.test(line) && line.includes('-')) continue;
      const cells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => forSlide(stripInlineMd(cell.trim())))
        .filter(Boolean);
      if (cells.length >= 2) {
        const active: ParsedSlide = current ?? startSlide(fallbackTitle);
        current = active;
        active.bullets.push(cells.join(' · '));
        continue;
      }
    }
    if (/^(?:---|\*\*\*|___)$/.test(line)) continue;

    const text = forSlide(stripInlineMd(line.replace(/^>\s?/, '')));
    if (!text) continue;
    const active: ParsedSlide = current ?? startSlide(fallbackTitle);
    current = active;
    active.paragraphs.push(text);
  }

  const result = slides.filter((slide) => slide.title || slide.bullets.length || slide.paragraphs.length);
  if (result.length === 0) {
    return [{ title: fallbackTitle, bullets: [], paragraphs: [], notes: [] }];
  }
  return result;
}
