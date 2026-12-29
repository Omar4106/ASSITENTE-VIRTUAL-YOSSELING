'use client';
import { useCallback, useEffect, useState } from 'react';
import { useAppStore } from '@/lib/store';
import { localCalendarDay, normalizeProjectShortcuts, updateProjectShortcut, type ProjectShortcuts, type ShortcutAction } from '@/lib/project-shortcuts';
const EVENT = 'yosseling:project-shortcuts';
const empty = (): ProjectShortcuts => ({pinned:[],hidden:[]});
function load(key: string) {
  try { return normalizeProjectShortcuts(JSON.parse(localStorage.getItem(key) || 'null')); } catch { return empty(); }
}
export function useProjectShortcuts() {
  const userId = useAppStore(s => s.authUser?.id);
  const key = 'yosseling-project-shortcuts-v1-' + (userId || 'guest');
  const [snapshot,setSnapshot] = useState<{key:string;prefs:ProjectShortcuts}>(()=>({key,prefs:empty()}));
  const [day,setDay] = useState(()=>localCalendarDay(Date.now()));
  useEffect(()=>{
    const refresh=()=>setSnapshot({key,prefs:load(key)});
    refresh();
    const onStorage=(event: StorageEvent)=>{if(event.key===key || event.key===null)refresh();};
    const onLocal=(event: Event)=>{const detail=(event as CustomEvent<{key:string;prefs:ProjectShortcuts}>).detail;if(detail?.key===key)setSnapshot(detail);};
    window.addEventListener('storage',onStorage);window.addEventListener(EVENT,onLocal);
    return ()=>{window.removeEventListener('storage',onStorage);window.removeEventListener(EVENT,onLocal);};
  },[key]);
  useEffect(()=>{
    let timeout:number;
    const tick=()=>{
      window.clearTimeout(timeout);
      const now=new Date();setDay(localCalendarDay(now.getTime()));
      const next=new Date(now);next.setHours(24,0,0,0);
      timeout=window.setTimeout(tick,Math.min(60000,Math.max(20,next.getTime()-now.getTime()+20)));
    };
    tick();document.addEventListener('visibilitychange',tick);window.addEventListener('focus',tick);
    return ()=>{window.clearTimeout(timeout);document.removeEventListener('visibilitychange',tick);window.removeEventListener('focus',tick);};
  },[]);
  const change=useCallback((id:string,action:ShortcutAction)=>{
    const prefs=updateProjectShortcut(load(key),id,action);
    try {localStorage.setItem(key,JSON.stringify(prefs));} catch {/* Keep session preference if storage unavailable. */}
    setSnapshot({key,prefs});window.dispatchEvent(new CustomEvent(EVENT,{detail:{key,prefs}}));
  },[key]);
  return {prefs:snapshot.key===key?snapshot.prefs:empty(),day,change};
}
