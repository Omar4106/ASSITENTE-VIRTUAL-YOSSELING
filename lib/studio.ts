export const designs = {
  classic: { name:'Original', ink:'312E81', accent:'5532A2', tint:'EDE9FE', dark:'0B0A15', glow:'67E8F9' },
  tide: { name:'Marea · turquesa', ink:'10304A', accent:'006D77', tint:'CFF5EC', dark:'062934', glow:'61F2D9' },
  print: { name:'Revista · terracota', ink:'3B211E', accent:'AD3E26', tint:'FFE9D6', dark:'351C1D', glow:'FFB883' },
  garden: { name:'Botánico · oliva', ink:'183728', accent:'366432', tint:'E4F3CF', dark:'142C26', glow:'C6EB92' },
  signal: { name:'Estudio · cobalto', ink:'122C62', accent:'244FCC', tint:'DCE9FF', dark:'0A1D50', glow:'A6D6FF' },
};
export type Design = keyof typeof designs;
export type Transition = 'none' | 'fade' | 'push' | 'wipe';
export const transitions = { none:'Sin transición', fade:'Fundido', push:'Deslizar', wipe:'Barrido' };

export function styleWeb(html: string, design: Design, motion: Transition) {
  if (design === 'classic' && motion === 'none') return html;
  const p = designs[design];
  const styles = '<style>' + (design === 'classic' ? '' : `
    :root {--ink:#${p.ink};--accent:#${p.accent};--paper:#${p.tint};--brand:#${p.accent}}
    body {background-color:#${p.tint}!important;color:#${p.ink}!important}
    h1,h2,h3 {font-family:${design === 'print' ? 'Georgia,serif' : 'system-ui,sans-serif'};letter-spacing:-.035em}
    body :is(button,.cta,[role=button]) {background:#${p.accent}!important;color:white!important;border-radius:${design === 'signal' ? '3px' : '2em'}}
    ::selection{background:#${p.ink};color:white}
  `) + (motion === 'none' ? '' : `
    @media(prefers-reduced-motion:no-preference){
      @keyframes studioEntry {from{opacity:0;transform:${motion === 'push' ? 'translateY(14px)' : motion === 'wipe' ? 'translateX(-16px)' : 'none'}}}
      main>section,header,main>article {animation:studioEntry 250ms cubic-bezier(.23,1,.32,1) backwards}
      main>:nth-child(2){animation-delay:60ms}main>:nth-child(3){animation-delay:120ms}
    }
  `) + '</style>';
  return /<\/head\s*>/i.test(html) ? html.replace(/<\/head\s*>/i, styles + '</head>') : styles + html;
}

export function rowCells(line: string) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(value =>
    value.trim().replace(/&#124;/g, '|').replace(/<br\s*\/?>/gi, '\n'));
}
export function tableRow(values: string[]) {
  return '| ' + values.map(value => value.replace(/\|/g, '&#124;').replace(/\r?\n/g, '<br>')).join(' | ') + ' |';
}
export function editableTables(content: string) {
  const lines = content.split('\n');
  const tables: { name:string; positions:number[]; rows:string[][] }[] = [];
  let name = '';
  for (let i=0; i<lines.length; i++) {
    const line = lines[i].trim();
    const heading = line.match(/^#{1,3}\s*(?:Hoja|Sheet)\s*[:–-]\s*(.+)$/i);
    if (heading) name = heading[1];
    if (!line.startsWith('|') || !/^\|[\s:|-]*-[\s:|-]+$/.test(lines[i+1]?.trim() ?? '')) continue;
    const positions = [i];
    i++;
    while (lines[i+1]?.trim().startsWith('|')) positions.push(++i);
    tables.push({ name:name || 'Hoja ' + (tables.length + 1), positions, rows:positions.map(n => rowCells(lines[n])) });
    name = '';
  }
  return tables;
}

// Only allow bounded numeric aggregates, never arbitrary formulas from imported text.
export function aggregate(value:string, rows:string[][]) {
  const m = value.toUpperCase().match(/^=(SUM|AVERAGE|MIN|MAX|SUMA|PROMEDIO)\(([A-Z])([1-9]\d{0,4}):\2([1-9]\d{0,4})\)$/);
  if (!m || +m[4] > rows.length || +m[3] > +m[4]) return;
  const col = m[2].charCodeAt(0)-65;
  const cells = rows.slice(+m[3]-1,+m[4]).map(row => row[col]).filter(Boolean);
  if (!cells.length || cells.some(n => !isNumber(n))) return;
  const nums = cells.map(Number);
  const op = m[1] === 'SUMA' ? 'SUM' : m[1] === 'PROMEDIO' ? 'AVERAGE' : m[1];
  const total = nums.reduce((sum,n) => sum+n,0);
  return { formula:op + value.toUpperCase().slice(value.indexOf('(')), result:
    op === 'MIN' ? Math.min(...nums) : op === 'MAX' ? Math.max(...nums) : op === 'AVERAGE' ? total/nums.length : total };
}
export function isNumber(value:string) {
  return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) && value.replace(/\D/g,'').length <= 15;
}
