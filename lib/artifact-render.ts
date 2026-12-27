/**
 * Renderizadores de servidor para exportar artefactos reales:
 * PDF con texto seleccionable (jsPDF), DOCX (OOXML) y PPTX (pptxgenjs).
 * Solo se importa desde rutas de API (runtime Node.js).
 */
import { jsPDF } from 'jspdf';
import { makeDocx } from '@/lib/artifact-docx';
import * as XLSX from 'xlsx';
import { exportSourceToMarkdown, formatSpanishDate, parseMarkdownBlocks, stripInlineMd, type ExportSource } from '@/lib/artifact-markdown';
import { buildPresentation } from '@/lib/artifact-presentation';

export { exportSourceToMarkdown, parseMarkdownBlocks, type ExportSource } from '@/lib/artifact-markdown';

// ─────────────────────────────────────────────────────────────────────────────
// DOCX editable. El navegador y la API producen el mismo documento.
export async function renderDocxBuffer(input: ExportSource): Promise<Buffer> {
  const document = await makeDocx(input);
  return Buffer.from(await document.arrayBuffer());
}

// ─────────────────────────────────────────────────────────────────────────────
// PDF (jsPDF, texto seleccionable con diseño editorial)
// ─────────────────────────────────────────────────────────────────────────────

function pdfSafe(value: string): string {
  return value
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2713|\u2714/g, '')
    .replace(/[^\u0000-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

type Rgb = [number, number, number];

export function renderPdfBuffer(input: ExportSource): Buffer {
  const title = (input.title || 'Documento').trim().slice(0, 140) || 'Documento';
  const markdown = exportSourceToMarkdown(input.content);
  const blocks = parseMarkdownBlocks(markdown);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
  doc.setProperties({ title, subject: title, author: 'Yosseling', creator: 'Yosseling' });

  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const marginX = 56;
  const topY = 74;
  const bottomY = H - 60;
  const maxW = W - marginX * 2;
  const dateLabel = formatSpanishDate();

  const C = {
    ink: [48, 45, 68] as Rgb,
    heading: [55, 25, 122] as Rgb,
    subheading: [30, 27, 75] as Rgb,
    muted: [122, 117, 145] as Rgb,
    accent: [124, 58, 237] as Rgb,
    cyan: [14, 165, 233] as Rgb,
    soft: [245, 243, 255] as Rgb,
    codeBg: [244, 243, 250] as Rgb,
    line: [226, 222, 240] as Rgb,
  };

  // ── Portada ────────────────────────────────────────────────────────────────
  doc.setFillColor(15, 10, 31);
  doc.rect(0, 0, W, H, 'F');
  doc.setFillColor(35, 19, 77);
  doc.circle(W - 20, H - 130, 200, 'F');
  doc.setFillColor(49, 46, 129);
  doc.circle(W - 110, H - 40, 130, 'F');
  doc.setFillColor(103, 232, 249);
  doc.rect(marginX, 172, 48, 3.5, 'F');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(103, 232, 249);
  doc.setCharSpace(2);
  doc.text(pdfSafe('YOSSELING · DOCUMENTO'), marginX, 248);
  doc.setCharSpace(0);

  const coverTitle = pdfSafe(title);
  const titleSize = coverTitle.length > 90 ? 25 : coverTitle.length > 55 ? 30 : 36;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleSize);
  doc.setTextColor(245, 243, 255);
  const titleLines = doc.splitTextToSize(coverTitle, W - marginX * 2) as string[];
  let coverY = 300;
  for (const line of titleLines.slice(0, 4)) {
    doc.text(line, marginX, coverY);
    coverY += titleSize * 1.2;
  }

  const firstParagraph = blocks.find((block) => block.type === 'paragraph');
  if (firstParagraph && firstParagraph.type === 'paragraph') {
    let lead = stripInlineMd(firstParagraph.text);
    if (lead.length > 190) lead = `${lead.slice(0, 187).trimEnd()}…`;
    if (lead) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12.5);
      doc.setTextColor(199, 195, 224);
      const leadLines = doc.splitTextToSize(pdfSafe(lead), W - marginX * 2 - 40) as string[];
      let leadY = Math.min(coverY + 22, H - 250);
      for (const line of leadLines.slice(0, 4)) {
        doc.text(line, marginX, leadY);
        leadY += 19;
      }
    }
  }

  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.4);
  doc.line(marginX, H - 96, W - marginX, H - 96);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(165, 163, 184);
  doc.text(pdfSafe(`Generado con Yosseling · ${dateLabel}`), marginX, H - 74);
  doc.text(pdfSafe('Tu Asistente Inteligente'), W - marginX, H - 74, { align: 'right' });

  // ── Páginas de contenido ───────────────────────────────────────────────────
  let y = topY;
  let pageNumber = 0;

  const drawChrome = () => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(128, 122, 150);
    doc.text(pdfSafe(title).slice(0, 74), marginX, 36);
    doc.text('Yosseling', W - marginX, 36, { align: 'right' });
    doc.setDrawColor(226, 222, 240);
    doc.setLineWidth(0.6);
    doc.line(marginX, 44, W - marginX, 44);
    doc.setTextColor(128, 122, 150);
    doc.setFontSize(8.5);
    doc.text(dateLabel, marginX, H - 34);
    doc.text(`Página ${pageNumber}`, W - marginX, H - 34, { align: 'right' });
  };

  const addContentPage = () => {
    doc.addPage();
    pageNumber += 1;
    y = topY;
    drawChrome();
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomY) addContentPage();
  };

  addContentPage();

  let skippedCoverTitle = false;

  for (const block of blocks) {
    if (block.type === 'heading') {
      const text = pdfSafe(stripInlineMd(block.text));
      if (!text) continue;
      if (!skippedCoverTitle && block.level === 1) {
        skippedCoverTitle = true;
        if (text.toLowerCase() === pdfSafe(title).toLowerCase()) continue;
      }
      skippedCoverTitle = true;

      if (block.level <= 2) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(17);
        const lines = doc.splitTextToSize(text, maxW) as string[];
        ensureSpace(lines.length * 22 + 42);
        y += 10;
        doc.setTextColor(C.heading[0], C.heading[1], C.heading[2]);
        for (const line of lines) {
          doc.text(line, marginX, y);
          y += 22;
        }
        doc.setFillColor(C.accent[0], C.accent[1], C.accent[2]);
        doc.rect(marginX, y - 8, 44, 2.6, 'F');
        y += 13;
      } else if (block.level === 3) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12.8);
        const lines = doc.splitTextToSize(text, maxW) as string[];
        ensureSpace(lines.length * 18 + 20);
        y += 6;
        doc.setTextColor(C.subheading[0], C.subheading[1], C.subheading[2]);
        for (const line of lines) {
          doc.text(line, marginX, y);
          y += 18;
        }
        y += 3;
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        const lines = doc.splitTextToSize(text, maxW) as string[];
        ensureSpace(lines.length * 16 + 12);
        doc.setTextColor(C.subheading[0], C.subheading[1], C.subheading[2]);
        for (const line of lines) {
          doc.text(line, marginX, y);
          y += 16;
        }
        y += 2;
      }
      continue;
    }
    skippedCoverTitle = true;

    if (block.type === 'paragraph') {
      const text = pdfSafe(stripInlineMd(block.text));
      if (!text) continue;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(C.ink[0], C.ink[1], C.ink[2]);
      const lines = doc.splitTextToSize(text, maxW) as string[];
      const lineH = 16.4;
      for (const line of lines) {
        ensureSpace(lineH);
        doc.text(line, marginX, y);
        y += lineH;
      }
      y += 7;
      continue;
    }

    if (block.type === 'list') {
      const font = 'helvetica';
      doc.setFont(font, 'normal');
      doc.setFontSize(10.5);
      const lineH = 15.8;
      block.items.forEach((rawItem, itemIndex) => {
        const item = pdfSafe(stripInlineMd(rawItem));
        if (!item) return;
        const indent = 18;
        const lines = doc.splitTextToSize(item, maxW - indent) as string[];
        ensureSpace(lines.length * lineH + 4);
        doc.setTextColor(C.accent[0], C.accent[1], C.accent[2]);
        doc.setFont('helvetica', 'bold');
        doc.text(block.ordered ? `${itemIndex + 1}.` : '•', marginX + 1, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(C.ink[0], C.ink[1], C.ink[2]);
        for (const line of lines) {
          ensureSpace(lineH);
          doc.text(line, marginX + indent, y);
          y += lineH;
        }
        y += 3.5;
      });
      y += 5;
      continue;
    }

    if (block.type === 'quote') {
      const text = pdfSafe(stripInlineMd(block.text));
      if (!text) continue;
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(10.2);
      const lines = doc.splitTextToSize(text, maxW - 28) as string[];
      const boxH = lines.length * 15.5 + 18;
      ensureSpace(boxH + 10);
      doc.setFillColor(C.soft[0], C.soft[1], C.soft[2]);
      doc.rect(marginX, y - 12, maxW, boxH, 'F');
      doc.setFillColor(C.accent[0], C.accent[1], C.accent[2]);
      doc.rect(marginX, y - 12, 3, boxH, 'F');
      doc.setTextColor(76, 70, 104);
      let lineY = y + 1;
      for (const line of lines) {
        doc.text(line, marginX + 14, lineY);
        lineY += 15.5;
      }
      y += boxH + 3;
      continue;
    }

    if (block.type === 'code') {
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.6);
      const wrapped: string[] = [];
      for (const rawLine of block.text.split('\n')) {
        const clean = pdfSafe(rawLine) || ' ';
        const pieces = doc.splitTextToSize(clean, maxW - 24) as string[];
        wrapped.push(...pieces);
      }
      const lineH = 13.2;
      for (const line of wrapped) {
        ensureSpace(lineH + 2);
        doc.setFillColor(C.codeBg[0], C.codeBg[1], C.codeBg[2]);
        doc.rect(marginX, y - 9.5, maxW, lineH + 1, 'F');
        doc.setTextColor(55, 48, 107);
        doc.text(line, marginX + 10, y);
        y += lineH;
      }
      y += 9;
      continue;
    }

    if (block.type === 'table') {
      const rows = block.rows.filter((row) => row.length > 0);
      if (!rows.length) continue;
      const columnCount = Math.min(4, Math.max(...rows.map((row) => row.length)));
      const colW = maxW / columnCount;
      const fontSize = columnCount >= 4 ? 8.2 : 8.8;
      const cellPad = 5;

      const prepareRow = (row: string[]) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(fontSize);
        const cells = Array.from({ length: columnCount }, (_, col) => {
          const raw = pdfSafe(stripInlineMd(row[col] ?? ''));
          return doc.splitTextToSize(raw || ' ', colW - cellPad * 2) as string[];
        });
        const lineCount = Math.max(1, ...cells.map((cell) => cell.length));
        return { cells, height: lineCount * 11.8 + cellPad * 2 };
      };

      const drawRow = (row: string[], header: boolean) => {
        const prepared = prepareRow(row);
        ensureSpace(prepared.height + 2);
        if (header) {
          doc.setFillColor(237, 233, 254);
          doc.rect(marginX, y, maxW, prepared.height, 'F');
        }
        doc.setDrawColor(216, 210, 236);
        doc.setLineWidth(0.5);
        doc.rect(marginX, y, maxW, prepared.height, 'S');
        doc.setFont('helvetica', header ? 'bold' : 'normal');
        doc.setFontSize(fontSize);
        doc.setTextColor(header ? 55 : 48, header ? 25 : 45, header ? 122 : 68);
        prepared.cells.forEach((cellLines, col) => {
          if (col > 0) {
            doc.line(marginX + col * colW, y, marginX + col * colW, y + prepared.height);
          }
          let cellY = y + cellPad + 8.4;
          for (const line of cellLines) {
            doc.text(line, marginX + col * colW + cellPad, cellY);
            cellY += 11.8;
          }
        });
        y += prepared.height;
      };

      const [headerRow, ...bodyRows] = rows;
      const headerNormalized = headerRow.slice(0, columnCount);
      drawRow(headerNormalized, true);
      for (const row of bodyRows) {
        const preparedHeight = prepareRow(row).height;
        if (y + preparedHeight > bottomY) {
          addContentPage();
          drawRow(headerNormalized, true);
        }
        drawRow(row, false);
      }
      y += 12;
      continue;
    }

    if (block.type === 'hr') {
      ensureSpace(16);
      doc.setDrawColor(C.line[0], C.line[1], C.line[2]);
      doc.setLineWidth(0.7);
      doc.line(marginX, y, W - marginX, y);
      y += 14;
    }
  }

  if (pageNumber === 1 && y === topY) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(C.muted[0], C.muted[1], C.muted[2]);
    doc.text('Este documento no tiene contenido adicional.', marginX, topY + 6);
  }

  return Buffer.from(doc.output('arraybuffer'));
}

// ─────────────────────────────────────────────────────────────────────────────
// PPTX (pptxgenjs, diseño oscuro moderno)
// ─────────────────────────────────────────────────────────────────────────────

export async function renderPptxBuffer(input: ExportSource): Promise<Buffer> {
  const pptx = buildPresentation(input);
  const output = await pptx.write({ outputType: 'nodebuffer' });
  if (Buffer.isBuffer(output)) return output;
  if (output instanceof Uint8Array) return Buffer.from(output);
  if (output instanceof ArrayBuffer) return Buffer.from(output);
  throw new Error('pptxgenjs no devolvió un buffer válido.');
}

// ─────────────────────────────────────────────────────────────────────────────
// XLSX (xlsx / SheetJS): convierte tablas Markdown en hojas reales
// ─────────────────────────────────────────────────────────────────────────────

function parseCellValue(raw: string): string | number {
  let text = stripInlineMd(raw).trim();
  if (!text) return '';
  const isCurrency = /^[$€£]\s?/.test(text);
  if (isCurrency) text = text.replace(/^[$€£]\s?/, '');
  const percent = /%$/.test(text);
  if (percent) text = text.replace(/%$/, '');
  const normalized = text.replace(/\./g, '').replace(',', '.');
  if (/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    const value = Number(normalized);
    if (Number.isFinite(value)) return percent ? value / 100 : value;
  }
  return stripInlineMd(raw).trim();
}

function markdownToSheets(markdown: string, fallbackTitle: string): Array<{ name: string; rows: Array<Array<string | number>> }> {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sheets: Array<{ name: string; rows: Array<Array<string | number>> }> = [];
  let current: { name: string; rows: Array<Array<string | number>> } | null = null;

  const ensureSheet = (name?: string) => {
    if (!current) {
      current = { name: (name || 'Datos').slice(0, 31), rows: [] };
      sheets.push(current);
    }
    return current;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const sheetHeading = line.match(/^#{1,3}\s*(?:Hoja|Sheet)\s*[:\-–]\s*(.+)$/i);
    if (sheetHeading) {
      const name = stripInlineMd(sheetHeading[1]).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Hoja${sheets.length + 1}`;
      current = { name, rows: [] };
      sheets.push(current);
      continue;
    }
    if (line.startsWith('|')) {
      if (/^\|?[\s:|-]+\|?$/.test(line)) continue;
      const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => parseCellValue(cell));
      if (cells.length >= 1) ensureSheet().rows.push(cells);
      continue;
    }
    if (/^#\s+/.test(line) && sheets.length === 0) {
      // El título del libro no es una hoja; se omite.
      continue;
    }
  }

  const valid = sheets.filter((sheet) => sheet.rows.length > 0);
  if (valid.length === 0) {
    const rows: Array<Array<string | number>> = [['Título', 'Contenido']];
    markdown.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).filter(Boolean).slice(0, 60)
      .forEach((line, index) => rows.push([index + 1, line.slice(0, 220)]));
    valid.push({ name: 'Datos', rows });
  }
  // Nombres únicos y válidos para Excel.
  const used = new Set<string>();
  return valid.map((sheet, index) => {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Hoja${index + 1}`;
    const base = name;
    let counter = 2;
    while (used.has(name.toLowerCase())) { name = `${base.slice(0, 28)}-${counter}`; counter += 1; }
    used.add(name.toLowerCase());
    return { name, rows: sheet.rows };
  });
}

export function renderXlsxBuffer(input: ExportSource): Buffer {
  const title = (input.title || 'Hoja de cálculo').trim().slice(0, 120) || 'Hoja de cálculo';
  const sheets = markdownToSheets(input.content, title);
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const worksheet = XLSX.utils.aoa_to_sheet(sheet.rows);
    const columnCount = sheet.rows.reduce((max, row) => Math.max(max, row.length), 1);
    const widths = Array.from({ length: columnCount }, (_, columnIndex) => {
      const maxLength = sheet.rows.reduce((max, row) => {
        const value = row[columnIndex];
        return Math.max(max, String(value ?? '').length);
      }, 8);
      return { wch: Math.min(48, Math.max(10, maxLength + 2)) };
    });
    worksheet['!cols'] = widths;
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
  }
  const output = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer | ArrayBuffer | Uint8Array;
  if (Buffer.isBuffer(output)) return output;
  if (output instanceof Uint8Array) return Buffer.from(output);
  return Buffer.from(output);
}
