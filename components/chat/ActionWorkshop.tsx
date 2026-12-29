'use client';
import { useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { GripVertical, Plus, X, Sparkles, Check, RotateCcw, type LucideIcon } from 'lucide-react';
import { ACTION_LABELS, TOOLBAR_PRESETS, type ActionId, type ToolbarPreferences, toolbarActions } from '@/lib/context-actions';
import styles from './dialogue.module.css';

const groups = [
  {key:'learning', label:'Aprendizaje', description:'Comprende y explora', ids:['map','quiz','sources']},
  {key:'project', label:'Proyectos', description:'Crea y revisa', ids:['preview','review','download']},
  {key:'organization', label:'Organización', description:'Planifica tu día', ids:['tasks','calendar','export']},
  {key:'general', label:'Conversación', description:'Conserva y comparte', ids:['speak','copy','note','pdf']},
] as const;
type Props = {preferences:ToolbarPreferences; theme:Parameters<typeof toolbarActions>[0]; icons:Record<ActionId,{icon:LucideIcon}>; onSave:(value:ToolbarPreferences)=>void; onCancel:()=>void};
type Slot = ActionId|null;
const four = (ids:ActionId[]):Slot[] => Array.from({length:4},(_,i)=>ids[i]??null);
export function ActionWorkshop({preferences,theme,icons,onSave,onCancel}:Props) {
  const [mode,setMode]=useState(preferences.mode);
  const [slots,setSlots]=useState<Slot[]>(()=>four(toolbarActions(theme,preferences)));
  const [selected,setSelected]=useState<ActionId|null>(null);
  const [over,setOver]=useState<number|null>(null);
  const [dragged,setDragged]=useState<ActionId|null>(null);
  const touch=useRef<{id:ActionId;x:number;y:number;moved:boolean}|null>(null);
  const suppressClick=useRef(false);
  const count=slots.filter(Boolean).length;
  function place(id:ActionId,target:number) {
    setSlots(prev=>{
      const next=[...prev],source=next.indexOf(id);
      if(source===target)return prev;
      if(source>=0)next[source]=next[target];
      next[target]=id;
      return next;
    });
    setMode('manual');setSelected(null);setOver(null);setDragged(null);
  }
  function choose(id:ActionId) {
    if(suppressClick.current){suppressClick.current=false;return;}
    setSelected(prev=>prev===id?null:id);
  }
  function applyPreset(key:'auto'|keyof typeof TOOLBAR_PRESETS) {
    setMode(key==='auto'?'auto':'manual');
    setSlots(four(key==='auto'?toolbarActions(theme,{mode:'auto',ids:[]}):[...TOOLBAR_PRESETS[key]]));
    setSelected(null);setOver(null);
  }
  function dragStart(e:DragEvent,id:ActionId) {
    e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='move';setDragged(id);setSelected(id);
  }
  function drop(e:DragEvent,index:number) {
    e.preventDefault();
    const id=e.dataTransfer.getData('text/plain');
    if(Object.hasOwn(ACTION_LABELS,id))place(id as ActionId,index);
    else {setDragged(null);setOver(null);}
  }
  function hit(x:number,y:number) {
    const target=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-workshop-slot]');
    return target?Number(target.dataset.workshopSlot):null;
  }
  function pointerDown(e:PointerEvent<HTMLButtonElement>,id:ActionId) {
    if(e.pointerType==='mouse')return;
    touch.current={id,x:e.clientX,y:e.clientY,moved:false};suppressClick.current=false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function pointerMove(e:PointerEvent<HTMLButtonElement>) {
    const d=touch.current;if(!d)return;
    if(!d.moved&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<8)return;
    d.moved=true;setDragged(d.id);setSelected(d.id);setOver(hit(e.clientX,e.clientY));
  }
  function pointerUp(e:PointerEvent<HTMLButtonElement>) {
    const d=touch.current;touch.current=null;
    if(!d?.moved)return;
    suppressClick.current=true;
    const index=hit(e.clientX,e.clientY);
    if(index!==null)place(d.id,index);
    setDragged(null);setOver(null);
    window.setTimeout(()=>{suppressClick.current=false;},300);
  }
  function grip(id:ActionId) {
    return {draggable:true,onDragStart:(e:DragEvent)=>dragStart(e,id),onDragEnd:()=>{setDragged(null);setOver(null);},onPointerDown:(e:PointerEvent<HTMLButtonElement>)=>pointerDown(e,id),onPointerMove:pointerMove,onPointerUp:pointerUp,onPointerCancel:()=>{touch.current=null;setDragged(null);setOver(null);}};
  }
  return <div className={styles.workshop}>
    <div className={styles.workshopIntro}><span><Sparkles size={18}/> Personaliza tu espacio</span><p>Arrastra las acciones a los cuatro espacios o toca una tarjeta y después su destino.</p></div>
    <div className={styles.workshopPresets} aria-label="Preajustes de barra">
      <button type="button" aria-pressed={mode==='auto'} onClick={()=>applyPreset('auto')}><Sparkles size={14}/> Automático</button>
      {groups.map(g=><button key={g.key} type="button" onClick={()=>applyPreset(g.key)} aria-pressed={mode==='manual'&&slots.join(',')===TOOLBAR_PRESETS[g.key].join(',')}>{g.label}</button>)}
    </div>
    <section className={styles.workshopTray} aria-label="Barra de acciones">
      <div className={styles.workshopTitle}><div><strong>Tu barra de acciones</strong><small>Orden de izquierda a derecha</small></div><span>{count}/4</span></div>
      <div className={styles.workshopSlots}>{slots.map((id,i)=>{
        const Icon=id?icons[id].icon:Plus;
        return <div key={i} data-workshop-slot={i} className={styles.workshopSlot} data-empty={!id} data-over={over===i} data-selected={selected===id&&!!id}
          onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='move';setOver(i);}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setOver(null);}} onDrop={e=>drop(e,i)}>
          <span className={styles.workshopNumber}>{i+1}</span>
          <button type="button" className={styles.workshopSlotButton} aria-label={'Espacio '+(i+1)+': '+(id?ACTION_LABELS[id]:'Vacío')}
            {...(id?grip(id):{})} onClick={()=>{if(suppressClick.current){suppressClick.current=false;return;}if(selected)place(selected,i);else if(id)choose(id);}}>
            <Icon size={22}/><span>{id?ACTION_LABELS[id]:'Soltar aquí'}</span>
          </button>
          {id&&<button type="button" className={styles.workshopRemove} aria-label={'Quitar '+ACTION_LABELS[id]} onClick={()=>{setSlots(prev=>prev.map((item,j)=>i===j?null:item));setMode('manual');setSelected(null);}}><X size={14}/></button>}
        </div>;
      })}</div>
      <p aria-live="polite" className={styles.workshopHint}>{selected?'Seleccionado: '+ACTION_LABELS[selected]+'. Elige un espacio.':'Arrastra también los botones para cambiar de posición.'}</p>
    </section>
    <div className={styles.workshopTitle}><div><strong>Biblioteca de acciones</strong><small>Todas disponibles para personalizar</small></div><span>13 funciones</span></div>
    <div className={styles.workshopLibrary}>{groups.map(g=><section className={styles.workshopGroup} data-category={g.key} key={g.key}>
      <header className={styles.workshopCategory}><strong>{g.label}</strong><small>{g.description}</small></header>
      <div className={styles.workshopCards}>{g.ids.map(id=>{
        const Icon=icons[id].icon;const used=slots.includes(id);
        return <div key={id} className={styles.workshopCard} data-selected={selected===id} data-used={used}>
          <button type="button" className={styles.workshopPick} aria-label={ACTION_LABELS[id]} aria-pressed={selected===id} draggable onDragStart={e=>dragStart(e,id)} onDragEnd={()=>{setDragged(null);setOver(null);}} onClick={()=>choose(id)}><Icon size={18}/><span>{ACTION_LABELS[id]}</span>{used&&<Check size={13} className={styles.workshopUsed}/>}</button>
          <button type="button" className={styles.workshopGrip} aria-label={'Arrastrar '+ACTION_LABELS[id]} {...grip(id)} onClick={()=>choose(id)}><GripVertical size={17}/></button>
        </div>;
      })}</div>
    </section>)}</div>
    <footer className={styles.workshopFooter}>
      <button type="button" onClick={()=>{setMode(preferences.mode);setSlots(four(toolbarActions(theme,preferences)));setSelected(null);}}><RotateCcw size={15}/> Restablecer</button>
      <div><button type="button" onClick={onCancel}>Cancelar</button><button type="button" className={styles.workshopSave} onClick={()=>onSave({mode,ids:mode==='auto'?[]:slots.filter((id):id is ActionId=>id!==null)})}><Check size={16}/> Guardar barra</button></div>
    </footer>
    {dragged&&<span className={styles.workshopDragBadge} aria-hidden="true"><GripVertical size={15}/> {ACTION_LABELS[dragged]}</span>}
  </div>;
}
