import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { aggregate, designs, isNumber, type Design, type Transition } from './studio';

export async function animatePptx(buffer: Blob | ArrayBuffer, transition: Transition) {
  const zip = await JSZip.loadAsync(buffer);
  if (transition !== 'none') {
    const tag = transition === 'fade' ? '<p:fade/>' : transition === 'push' ? '<p:push dir="l"/>' : '<p:wipe dir="u"/>';
    for (const entry of zip.file(/^ppt\/slides\/slide\d+\.xml$/)) {
      const xml = await entry.async('string');
      zip.file(entry.name, xml.replace(/(<\/p:clrMapOvr>|<\/p:cSld>(?!\s*<p:clrMapOvr))/,
        '$1<p:transition spd="fast">' + tag + '</p:transition>'));
    }
  }
  return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
}

export async function styledWorkbook(sheets: {name:string;rows:string[][]}[], design:Design) {
  const palette = designs[design];
  const workbook = XLSX.utils.book_new();
  sheets.forEach(({name,rows}, i) => {
    const width = rows.reduce((n,row) => Math.max(n,row.length),0);
    if (width > 256 || rows.length * width > 150000) throw new Error('Hoja demasiado grande.');
    const sheet = XLSX.utils.aoa_to_sheet(rows.map((row,r) => row.map(value => {
      const calc = r && value.startsWith('=') ? aggregate(value, rows) : null;
      if (calc) return {t:'n',f:calc.formula,v:calc.result};
      return r && isNumber(value) ? Number(value) : value;
    })));
    sheet['!cols'] = Array.from({length:width}, (_,c) => ({
      wch: Math.min(54,rows.reduce((n,row) => Math.max(n,(row[c]?.length ?? 0)+4),14)),
    }));
    sheet['!autofilter'] = {ref:sheet['!ref']!};
    const base = name.replace(/[\\/:?*\[\]]/g,' ').replace(/^'+|'+$/g,'').trim().slice(0,31) || 'Hoja ' + (i+1);
    let label = base, suffix = 1;
    while (workbook.SheetNames.some(n => n.toLowerCase() === label.toLowerCase())) label = base.slice(0,24) + ' ' + (++suffix);
    XLSX.utils.book_append_sheet(workbook,sheet,label);
  });
  const zip = await JSZip.loadAsync(XLSX.write(workbook,{type:'array',bookType:'xlsx'}));
  let styles = await zip.file('xl/styles.xml')!.async('string');
  function append(tag:string, children:string[]) {
    let count = -1;
    styles = styles.replace(new RegExp('<'+tag+' count="([0-9]+)">'), (_,n) => {
      count = Number(n);
      return '<'+tag+' count="'+(count+children.length)+'">';
    }).replace('</'+tag+'>',children.join('')+'</'+tag+'>');
    if (count < 0) throw new Error('Estilos incompatibles');
    return count;
  }
  const font = append('fonts',['<font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>']);
  const fill = append('fills',[palette.accent,palette.tint].map(color =>
    '<fill><patternFill patternType="solid"><fgColor rgb="FF'+color+'"/><bgColor indexed="64"/></patternFill></fill>'));
  const xf = append('cellXfs',[0,1].map(i =>
    '<xf numFmtId="0" fontId="'+(i ? 0 : font)+'" fillId="'+(fill+i)+'" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'));
  zip.file('xl/styles.xml',styles);
  for (const entry of zip.file(/^xl\/worksheets\/sheet\d+\.xml$/)) {
    const xml = await entry.async('string');
    zip.file(entry.name,xml.replace(/<c r="[A-Z]+(\d+)"[^>]*>/g,(cell,row) =>
      Number(row) === 1 || Number(row)%2 === 0 ? cell.replace(/ s="\d+"/,'').replace('<c ','<c s="'+(Number(row) === 1 ? xf : xf+1)+'" ') : cell));
  }
  return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
