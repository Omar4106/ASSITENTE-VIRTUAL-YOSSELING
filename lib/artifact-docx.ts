import { designs, type Design } from '@/lib/studio';
import JSZip from 'jszip';
import { escapeHtml } from '@/lib/artifacts';
import { exportSourceToMarkdown, parseMarkdownBlocks, stripInlineMd, type ExportSource } from '@/lib/artifact-markdown';

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function xmlText(text: string) {
  return escapeHtml(text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ''));
}

interface TextOptions {
  size?: number;
  bold?: boolean;
  color?: string;
  heading?: number;
  code?: boolean;
}

function run(text: string, options: TextOptions, underline = false) {
  const { size = 22, bold, color = '20263E', code } = options;
  return `<w:r><w:rPr>
    <w:rFonts w:ascii="${code ? 'Consolas' : 'Calibri'}" w:hAnsi="${code ? 'Consolas' : 'Calibri'}"/>
    ${bold ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/>
    ${underline ? '<w:u w:val="single"/>' : ''}
    </w:rPr><w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
}

// Solo relaciones HTTP(S) insertadas por el usuario. Sin HTML activo, macros o imágenes remotas.
export async function makeDocx(input: ExportSource, design: Design = 'classic'): Promise<Blob> {
  const palette = designs[design];
  const zip = new JSZip();
  const links: string[] = [];
  const paragraph = (text: string, options: TextOptions = {}) => {
    const heading = options.heading;
    const runs: string[] = [];
    let offset = 0;
    if (!options.code) {
      const pattern = /\*\*([^*\n]+)\*\*|__([^_\n]+)__|(!?)\[([^\]\n]{1,256})\]\((https?:\/\/[^)\s]{1,2048})\)|`([^`\n]+)`/gi;
      for (const match of Array.from(text.matchAll(pattern))) {
        const start = match.index ?? 0;
        if (start > offset) runs.push(run(text.slice(offset, start), options));
        if (match[5] && !match[3]) {
          const id = 'link' + links.length;
          links.push(`<Relationship Id="${id}" Type="${rel}/hyperlink" Target="${xmlText(match[5])}" TargetMode="External"/>`);
          runs.push(`<w:hyperlink r:id="${id}">${run(match[4], { ...options, color: palette.accent }, true)}</w:hyperlink>`);
        } else {
          runs.push(run(match[1] || match[2] || match[4] || match[6] || '', {
            ...options, bold: options.bold || Boolean(match[1] || match[2]), code: Boolean(match[6]),
          }));
        }
        offset = start + match[0].length;
      }
    }
    if (offset < text.length) runs.push(run(text.slice(offset), options));
    return `<w:p><w:pPr>${heading ? '<w:keepNext/>' : ''}
      ${heading === 1 && design !== 'classic' ? '<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="8" w:color="' + palette.accent + '"/></w:pBdr><w:shd w:fill="' + palette.tint + '"/>' : ''}
      <w:spacing w:before="${heading ? 220 : 0}" w:after="140" w:line="276" w:lineRule="auto"/>
      ${heading ? '<w:outlineLvl w:val="' + (heading - 1) + '"/>' : ''}
      </w:pPr>${runs.join('')}</w:p>`;
  };

  const blocks = parseMarkdownBlocks(exportSourceToMarkdown(input.content));
  const first = blocks[0];
  const title = first?.type === 'heading' && first.level === 1 ? stripInlineMd(first.text) : input.title;
  const body = [paragraph(title, { size: 44, bold: true, color: palette.ink, heading: 1 })];
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        if (block !== first || block.level !== 1) {
          body.push(paragraph(block.text, { size: block.level < 3 ? 32 : 26, bold: true, color: palette.accent, heading: block.level }));
        }
        break;
      case 'paragraph':
        body.push(paragraph(block.text));
        break;
      case 'list':
        block.items.forEach((item, i) => body.push(paragraph(`${block.ordered ? i + 1 + '.' : '•'}  ${item}`)));
        break;
      case 'quote':
        body.push(paragraph(block.text, { color: palette.accent }));
        break;
      case 'code':
        for (const line of block.text.split('\n')) body.push(paragraph(line, { size: 20, code: true }));
        break;
      case 'hr':
        body.push(paragraph('—', { color: palette.accent }));
        break;
      case 'table': {
        const columns = block.rows[0].length;
        const width = Math.floor(9300 / columns);
        if (!columns || columns > 64 || columns * block.rows.length > 12000) throw new RangeError('Tabla demasiado grande.');
        body.push('<w:tbl><w:tblGrid>', `<w:gridCol w:w="${width}"/>`.repeat(columns), '</w:tblGrid>');
        block.rows.forEach((row, index) => {
          body.push(index === 0 ? '<w:tr><w:trPr><w:tblHeader/></w:trPr>' : '<w:tr>');
          for (let col = 0; col < columns; col++) {
            body.push(`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:shd w:fill="${index === 0 ? palette.tint : index % 2 ? 'FAFAFE' : 'FFFFFF'}"/></w:tcPr>`,
              paragraph(row[col] || '', { size: 20, bold: index === 0 }), '</w:tc>');
          }
          body.push('</w:tr>');
        });
        body.push('</w:tbl>', '<w:p/>');
        break;
      }
    }
  }

  zip.file('[Content_Types].xml', xml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Override PartName="/word/document.xml" ContentType="${mime}.main+xml"/>
    <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
    </Types>`);
  zip.file('_rels/.rels', xml + `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/_rels/document.xml.rels', xml + `<Relationships xmlns="${relationships}">
    <Relationship Id="footer" Type="${rel}/footer" Target="footer1.xml"/>${links.join('')}</Relationships>`);
  zip.file('word/footer1.xml', xml + `<w:ftr xmlns:w="${word}"><w:p><w:pPr><w:jc w:val="right"/></w:pPr>
    ${run('Yosseling   ·   ', { size: 18, color: '584F79' })}<w:fldSimple w:instr="PAGE"/></w:p></w:ftr>`);
  zip.file('word/document.xml', xml + `<w:document xmlns:w="${word}" xmlns:r="${rel}"><w:body>${body.join('')}
    <w:sectPr><w:footerReference w:type="default" r:id="footer"/>
      <w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/>
    </w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: 'blob', mimeType: mime, compression: 'DEFLATE' });
}
