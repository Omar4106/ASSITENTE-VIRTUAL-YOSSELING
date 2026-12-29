'use client';

import { useMemo, useRef, useState } from 'react';
import { aggregate, designs, editableTables, isNumber, tableRow, type Design } from '@/lib/studio';

const tool = 'shrink-0 rounded-lg border border-white/15 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-cyan-200';

type Props = { value: string; change: (value: string) => void };

export function SourceEditor({value, change, kind, index, navigate}: Props & {
  kind:'slide'|'web'|'document'; index?:number; navigate?:(n:number)=>void;
}) {
  const [raw, source] = useState(false);
  const slides = useMemo(() => kind === 'slide' ? [...value.matchAll(/^# (.*)$/gm)] : [],[value,kind]);
  const current = Math.min(index ?? 0,slides.length - 1);
  const slide = slides[current];
  const start = slide?.index ?? 0;
  const end = slides[current+1]?.index ?? value.length;
  const body = start + (slide?.[0].length ?? 0) + 1;
  const fields = useMemo(() => kind === 'web' ? [...value.matchAll(/<!--[^]*?-->|<(?:script|style|textarea)\b[^>]*>[^]*?<\/(?:script|style|textarea)>|<(h[1-6]|p|a|button|summary|small|strong|li|span)\b[^>]*>([^<>]*)<\/\1>/gi)]
    .filter(m => m[1]).slice(0,80) : [], [kind,value]);
  const simple = !!slide || !!fields.length;
  const appendSlide = () => {
    change(value.trimEnd() + '\n\n# Nueva diapositiva\n- Idea principal\n- Resultado');
    navigate?.(slides.length);
  };
  const input = useRef<HTMLTextAreaElement>(null);
  const insert = (prefix:string, fallback:string, end='') => {
    const el = input.current!;
    const start = el.selectionStart;
    const label = value.slice(start,el.selectionEnd) || fallback;
    change(value.slice(0,start) + prefix + label + end + value.slice(el.selectionEnd));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + label.length);
    });
  };
  return <div className="flex min-h-0 flex-col border-b border-white/10 bg-[#101520]">
    <div className="flex gap-1 overflow-x-auto p-2">
      {simple && <button className={tool} onClick={() => source(!raw)}>{raw?'Editar textos':'Ver fuente'}</button>}
      {simple && !raw ? slide ? <>
        <button className={tool} disabled={!current} onClick={()=>navigate?.(current-1)}>Anterior</button>
        <button className={tool} disabled={current>=slides.length-1} onClick={()=>navigate?.(current+1)}>Siguiente</button>
        <button className={tool} onClick={appendSlide}>+ Diapositiva</button>
      </> : <span className="self-center text-xs text-slate-300">Textos de la página</span> : kind === 'web' ? <>
        <button className={tool} onClick={() => insert('<section><h2>', 'Nueva sección', '</h2><p>Contenido</p></section>')}>Sección</button>
        <button className={tool} onClick={() => insert('<a class="cta" href="#contacto">','Contacto','</a>')}>Enlace</button>
        <button className={tool} onClick={() => insert('<strong>','Texto','</strong>')}>Negrita</button>
      </> : <>
        {kind === 'slide' && <button className={tool} onClick={() => change(value + '\n\n# Nueva diapositiva\n- Idea principal\n- Resultado')}>+ Diapositiva</button>}
        <button className={tool} onClick={() => insert('\n# ','Título')}>Título</button>
        <button className={tool} onClick={() => insert('**','Texto','**')}>Negrita</button>
        <button className={tool} onClick={() => insert('\n- ','Idea')}>Lista</button>
        {kind === 'slide' ? <button className={tool} onClick={() => insert('\n> Notas: ','Nota del presentador')}>Notas</button> :
          <button className={tool} onClick={() => insert('\n\n| Concepto | Valor |\n| --- | --- |\n| ', 'Dato',' | 0 |\n\n')}>Tabla</button>}
      </>}
    </div>
    {simple && !raw ? slide ? <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
      <input aria-label="Título de diapositiva" className="w-full rounded-md bg-white/10 p-2 text-lg text-white"
        value={slide[1]} onChange={e=>change(value.slice(0,start)+'# '+e.target.value+value.slice(body-1))}/>
      <textarea aria-label="Cuerpo de diapositiva" className="min-h-24 flex-1 rounded-md bg-white/5 p-3 text-sm text-white"
        value={value.slice(body,end).replace(/\n\n$/,'')} onChange={e=>change(value.slice(0,body-1)+'\n'+e.target.value+(end<value.length?'\n\n':'')+value.slice(end))}/>
      <small className="text-slate-300">Usa “- ” para viñetas y “&gt; Notas:” para tus notas.</small>
    </div> : <div className="space-y-3 overflow-auto p-3">{fields.map((m,i) => {
      const offset=m.index!+m[0].indexOf('>')+1;
      const label=m[2].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
      return <label key={i} className="block text-xs text-slate-300">{m[1].toUpperCase()} · {i+1}
        <textarea rows={label.length>65?3:1} className="mt-1 w-full rounded bg-white/10 p-2 text-sm text-white"
          value={label} onChange={e=>change(value.slice(0,offset)+e.target.value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+value.slice(offset+m[2].length))}/>
      </label>;
    })}</div> : <textarea aria-label="Edición en vivo" className="min-h-0 flex-1 resize-none bg-[#090c14] p-3 font-mono text-sm leading-relaxed text-slate-100 outline-none focus:ring-1 focus:ring-inset focus:ring-violet-400" ref={input}
      value={value} onChange={event => change(event.target.value)} spellCheck={kind !== 'web'}/>}
  </div>;
}

export function SheetEditor({value, change, design}: Props & {design: Design}) {
  const [selection, choose] = useState(0);
  const [page, go] = useState(0);
  const [chart, show] = useState(false);
  const sheets = editableTables(value);
  const index = Math.min(selection, sheets.length-1);
  const sheet = sheets[index];
  if (!sheet) return <SourceEditor kind="document" value={value} change={change}/>;
  const { rows, positions } = sheet;
  const width = rows.reduce((n,row) => Math.max(n,row.length),1);
  const columns = Array.from({length:width}, (_,i) => i);
  const last = Math.max(0,Math.ceil((rows.length-1)/50)-1);
  const first = Math.min(last,page)*50 + 1;
  const edit = (r:number,c:number,text:string) => {
    const lines = value.split('\n');
    lines[positions[r]] = tableRow(columns.map(i => i === c ? text : rows[r][i] ?? ''));
    change(lines.join('\n'));
  };
  const add = (column:boolean) => {
    const lines = value.split('\n');
    if (column) {
      positions.forEach((line,r) => { lines[line] = tableRow([...columns.map(i => rows[r][i] ?? ''),r ? '' : 'Columna ' + (width+1)]); });
      lines[positions[0]+1] = tableRow(Array(width+1).fill('---'));
    } else {
      lines.splice((positions.at(-1) ?? 0) + (positions.length === 1 ? 2 : 1),0,tableRow(Array(width).fill('')));
      go(Math.floor((rows.length-1)/50));
    }
    change(lines.join('\n'));
  };
  const palette = designs[design];
  const visible = rows.slice(first,first+50);
  const amounts = visible.map(row => row.slice(1).find(isNumber)).map(n => Number(n) || 0);
  const scale = Math.max(1,...amounts.map(Math.abs));
  return <div className="flex h-full flex-col bg-white text-slate-900">
    <div className="flex gap-1 overflow-x-auto bg-slate-950 p-2">
      {sheets.map((item,i) => <button key={i} className={tool} style={{background:i===index?'#'+palette.accent:undefined}} onClick={() => {choose(i);go(0);}}>{item.name}</button>)}
      <button className={tool} onClick={() => { change(value+'\n\n## Hoja: Hoja '+(sheets.length+1)+'\n| Concepto | Valor |\n| --- | --- |\n| Dato | 0 |');choose(sheets.length);go(0); }}>+ Hoja</button>
      <button className={tool} onClick={() => add(false)}>+ Fila</button>
      <button className={tool} onClick={() => add(true)}>+ Columna</button>
      <button className={tool} aria-pressed={chart} onClick={() => show(!chart)}>Gráfico</button>
    </div>
    {chart && <div className="max-h-[35%] overflow-auto p-3 text-xs" aria-label="Primer importe por fila">
      {visible.map((row,i) => <div key={i} className="grid grid-cols-[25%_1fr_20%] items-center gap-2 py-1"><span className="truncate">{row[0]}</span>
        <div style={{background:'#'+palette.accent,width:Math.abs(amounts[i])*100/scale+'%'}} className="h-3 rounded-r"/>{amounts[i]}</div>)}
    </div>}
    <div className="min-h-0 flex-1 overflow-auto"><table className="w-full text-left text-sm"><tbody>
      {[0,...visible.map((_,i) => first+i)].map(r => <tr key={r} className={r===0?'sticky top-0 z-10 font-semibold text-white':''}
        style={{background:r===0?'#'+palette.accent:r%2?'white':'#'+palette.tint}}>
        <th className="px-2 opacity-75">{r+1}</th>
        {columns.map(c => {
          const raw = rows[r][c] ?? '';
          const calc = raw.startsWith('=') && aggregate(raw, rows);
          return <td className="border border-slate-400/20" key={c}>
            <input className="w-full min-w-32 bg-transparent px-3 py-2 outline-none focus:ring-2 focus:ring-inset focus:ring-cyan-500" value={raw} aria-label={'Fila '+(r+1)+' columna '+(c+1)} onChange={e => edit(r,c,e.target.value)}/>
            {calc && <output className="px-3 font-semibold">{calc.result.toLocaleString('es')}</output>}
          </td>;
        })}</tr>)}
    </tbody></table></div>
    <div className="flex items-center gap-3 bg-slate-100 px-3 py-2 text-xs">
      {last>0 && <><button disabled={page===0} onClick={() => go(page-1)}>Anterior</button>{Math.min(last,page)+1}/{last+1}<button disabled={page>=last} onClick={() => go(page+1)}>Siguiente</button></>}
      <span>{rows.length-1} filas · SUMA, PROMEDIO, MIN, MAX · Ej. =SUMA(B2:B4)</span>
    </div>
  </div>;
}
