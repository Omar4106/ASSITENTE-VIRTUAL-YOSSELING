import { designs, type Design } from '@/lib/studio';
import PptxGenJS from 'pptxgenjs';
import { exportSourceToMarkdown, formatSpanishDate, parsePresentation, type ExportSource } from '@/lib/artifact-markdown';

// Mismo archivo editable en el navegador y en el servidor.
function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function buildPresentation(input: ExportSource, design: Design = 'classic') {
  const theme = designs[design];
  const font = design === 'print' ? 'Georgia' : 'Segoe UI';
  const deckTitle = (input.title || 'Presentación').trim().slice(0, 140) || 'Presentación';
  const markdown = exportSourceToMarkdown(input.content);
  const slides = parsePresentation(markdown, deckTitle);
  if (slides.length > 120) throw new RangeError('Divide la presentación en bloques de hasta 120 diapositivas.');
  const dateLabel = formatSpanishDate();

  const PptxGenCtor = (typeof PptxGenJS === 'function'
    ? PptxGenJS
    : (PptxGenJS as unknown as { default?: typeof PptxGenJS }).default) as typeof PptxGenJS;
  const pptx = new PptxGenCtor();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Yosseling';
  pptx.company = 'Yosseling';
  pptx.subject = deckTitle;
  pptx.title = deckTitle;

  const PALETTE = {
    bg: theme.dark,
    card: theme.ink,
    cardLine: theme.accent,
    violet: theme.glow,
    violetDeep: theme.accent,
    cyan: theme.glow,
    text: 'F5F3FF',
    body: 'E4E0F5',
    muted: '9A96B8',
  };

  const totalSlides = slides.length;

  const addBrandFooter = (slide: PptxGenJS.Slide, index: number) => {
    slide.addText('Yosseling', {
      x: 0.66, y: 7.06, w: 2.4, h: 0.28,
      fontSize: 9, color: PALETTE.muted, fontFace: font, margin: 0,
    });
    slide.addText(`${String(index + 1).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}`, {
      x: 10.4, y: 7.06, w: 2.28, h: 0.28,
      fontSize: 9, color: PALETTE.muted, fontFace: font, align: 'right', margin: 0,
    });
  };

  slides.forEach((item, index) => {
    const slide = pptx.addSlide();
    if (item.notes.length) slide.addNotes(item.notes.join('\n'));
    slide.background = { color: PALETTE.bg };

    if (index === 0) {
      // ── Portada ──────────────────────────────────────────────────────────
      slide.addShape(design === 'signal' || design === 'print' ? pptx.ShapeType.rect : pptx.ShapeType.ellipse, {
        x: 9.1, y: -1.5, w: 5.6, h: 5.6,
        fill: { color: PALETTE.violetDeep, transparency: 35 }, line: { color: PALETTE.violetDeep, transparency: 100 },
      });
      slide.addShape(design === 'signal' || design === 'print' ? pptx.ShapeType.rect : pptx.ShapeType.ellipse, {
        x: 10.6, y: 4.4, w: 4.2, h: 4.2,
        fill: { color: theme.ink, transparency: 20 }, line: { color: theme.ink, transparency: 100 },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.72, y: 1.62, w: 0.62, h: 0.07,
        fill: { color: PALETTE.cyan }, line: { color: PALETTE.cyan, transparency: 100 },
      });
      slide.addText('PRESENTACIÓN · YOSSELING', {
        x: 0.72, y: 1.86, w: 7.5, h: 0.34,
        fontSize: 11, bold: true, color: PALETTE.cyan, charSpacing: 2.4, fontFace: font, margin: 0,
      });
      const coverTitle = item.title || deckTitle;
      slide.addText(coverTitle, {
        x: 0.72, y: 2.3, w: 9.6, h: 1.9,
        fontSize: coverTitle.length > 60 ? 34 : 42, bold: true, color: PALETTE.text,
        fontFace: font, valign: 'top', fit: 'shrink', lineSpacingMultiple: 0.95, margin: 0,
      });
      const subtitle = item.paragraphs[0] ? item.paragraphs.join(' ') : `Creado con Yosseling · ${dateLabel}`;
      slide.addText(subtitle, {
        x: 0.72, y: 4.5, w: 8.9, h: 1.05,
        fontSize: 15, color: PALETTE.body, fontFace: font, valign: 'top', fit: 'shrink', margin: 0,
      });
      if (item.bullets.length > 0) {
        slide.addText(item.bullets.join('   ·   '), {
          x: 0.72, y: 5.72, w: 9.6, h: 0.5,
          fontSize: 12, fit: 'shrink', color: PALETTE.muted, fontFace: font, margin: 0,
        });
      }
      addBrandFooter(slide, index);
      return;
    }

    // ── Diapositiva de contenido ────────────────────────────────────────────
    slide.addText(truncateText(deckTitle.toUpperCase(), 64), {
      x: 0.7, y: 0.36, w: 9.4, h: 0.28,
      fontSize: 9, bold: true, color: PALETTE.muted, charSpacing: 1.8, fontFace: font, margin: 0,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.7, y: 1.74, w: 0.52, h: 0.06,
      fill: { color: PALETTE.cyan }, line: { color: PALETTE.cyan, transparency: 100 },
    });
    slide.addText(item.title, {
      x: 0.7, y: 0.74, w: 11.9, h: 0.92,
      fontSize: item.title.length > 58 ? 24 : 28, bold: true, color: PALETTE.text,
      fontFace: font, valign: 'top', fit: 'shrink', margin: 0,
    });

    const hasCards = design !== 'print' && item.bullets.length >= 2
      && item.bullets.length <= 4
      && item.paragraphs.length === 0
      && item.bullets.every((bullet) => bullet.length <= 120);

    if (hasCards) {
      const count = item.bullets.length;
      const cols = design === 'tide' && count <= 3 ? 1 : count === 4 ? 2 : count;
      const rows = Math.ceil(count / cols);
      const gap = 0.24;
      const areaX = 0.7;
      const areaY = 2.02;
      const areaW = 11.93;
      const areaH = 4.72;
      const cardW = (areaW - gap * (cols - 1)) / cols;
      const cardH = (areaH - gap * (rows - 1)) / rows;

      item.bullets.forEach((bullet, bulletIndex) => {
        const col = bulletIndex % cols;
        const row = Math.floor(bulletIndex / cols);
        const x = areaX + col * (cardW + gap);
        const cardY = areaY + row * (cardH + gap);
        slide.addShape(pptx.ShapeType.roundRect, {
          x, y: cardY, w: cardW, h: cardH,
          rectRadius: 0.14,
          fill: { color: PALETTE.card }, line: { color: PALETTE.cardLine, width: 1 },
        });
        slide.addShape(pptx.ShapeType.roundRect, {
          x: x + 0.28, y: cardY + 0.26, w: 0.56, h: 0.4,
          rectRadius: 0.08,
          fill: { color: PALETTE.violetDeep }, line: { color: PALETTE.violet, width: 1 },
        });
        slide.addText(String(bulletIndex + 1).padStart(2, '0'), {
          x: x + 0.28, y: cardY + 0.28, w: 0.56, h: 0.36,
          fontSize: 11, bold: true, color: PALETTE.cyan, align: 'center', valign: 'middle', fontFace: font, margin: 0,
        });
        slide.addText(bullet, {
          x: x + (cols === 1 ? 1.1 : 0.28), y: cardY + (cols === 1 ? 0.28 : 0.82), w: cardW - (cols === 1 ? 1.4 : 0.56), h: cardH - (cols === 1 ? 0.5 : 1.08),
          fontSize: count <= 2 ? 18 : 15, color: PALETTE.body, fontFace: font,
          valign: 'top', fit: 'shrink', lineSpacingMultiple: 1.08, margin: 0,
        });
      });
    } else if (item.bullets.length > 0) {
      let bodyTop = 2.08;
      if (item.paragraphs.length > 0) {
        slide.addText(item.paragraphs.join(' '), {
          x: 0.74, y: bodyTop, w: 11.85, h: 0.62,
          fontSize: 13.5, color: PALETTE.muted, italic: true, fontFace: font, valign: 'top', fit: 'shrink', margin: 0,
        });
        bodyTop += 0.78;
      }
      const bullets = item.bullets.map((bullet) => ({
        text: bullet,
        options: {
          bullet: { code: '25CF' },
          breakLine: true,
          paraSpaceAfter: 10,
        },
      }));
      slide.addText(bullets, {
        x: 0.82, y: bodyTop, w: 11.7, h: 6.9 - bodyTop,
        fontSize: item.bullets.length > 6 ? 14.5 : item.bullets.length > 4 ? 16 : 18,
        color: PALETTE.body, fontFace: font, valign: 'top',
        fit: 'shrink', lineSpacingMultiple: 1.08, margin: 0,
      });
    } else {
      // Diapositiva de declaración / sección
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.7, y: 2.1, w: 11.93, h: 4.25,
        rectRadius: 0.16,
        fill: { color: PALETTE.card }, line: { color: PALETTE.cardLine, width: 1 },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 1.05, y: 2.52, w: 0.06, h: 1.1,
        fill: { color: PALETTE.cyan }, line: { color: PALETTE.cyan, transparency: 100 },
      });
      slide.addText(item.paragraphs.join('\n\n') || item.title, {
        x: 1.35, y: 2.45, w: 10.8, h: 3.55,
        fontSize: item.paragraphs.join(' ').length > 240 ? 19 : 24,
        color: PALETTE.text, fontFace: font, valign: 'middle',
        fit: 'shrink', lineSpacingMultiple: 1.12, margin: 0,
      });
    }

    addBrandFooter(slide, index);
  });

  return pptx;
}
