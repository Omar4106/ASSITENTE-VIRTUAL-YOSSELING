"use client";
import Image from "next/image";
import {
  useEffect,
  useRef,
  useState,
  useMemo,
  useCallback,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  GripHorizontal,
  Mic,
  Square,
  Plus,
  Minus,
  Hand,
  Minimize2,
  ScanFace,
  PersonStanding,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { VoiceModeStatus } from "@/components/tools/VoiceMode";
import { useAppStore, useActiveChat } from "@/lib/store";
import { localKey } from "@/lib/local-profile";
import styles from "./avatar.module.css";
import { getSceneVisual, getSceneVisualError, requestSceneVisual, subscribeSceneVisual, validSceneImage, turnSceneVisuals, type SavedSceneVisual } from "./scene-visual";
import type { SceneCaption } from "./scene-caption";
import { sceneCompanionPrompts } from "@/lib/illustrations";
import { getRuntimeMode } from "@/lib/yosseling-engine";

type View = "full" | "portrait" | "half";
interface Renderer {
  update(values: Record<string, number>): void;
  view(which: View): void;
  rotate(angle: number): void;
  gesture(name: string): void;
  dispose(): void;
}
interface Engine {
  mount(c: HTMLCanvasElement, v: View): Renderer;
}
declare global {
  interface Window {
    Yosseling3D?: Engine;
  }
}
let loading: Promise<Engine> | null = null;
function load() {
  if (window.Yosseling3D) return Promise.resolve(window.Yosseling3D);
  if (loading) return loading;
  loading = new Promise<Engine>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/yosseling-3d.js";
    script.onload = () =>
      window.Yosseling3D
        ? resolve(window.Yosseling3D)
        : reject(new Error("3D"));
    script.onerror = () => {
      loading = null;
      reject(new Error("3D"));
    };
    document.head.appendChild(script);
  });
  return loading;
}
type Props = {
  studioMode?: boolean;
  status: VoiceModeStatus;
  onVoice: () => void;
  dictating: boolean;
  dialogueOpen?: boolean;
  onDialogueOpenChange?: (open: boolean) => void;
  dockTarget?: HTMLDivElement | null;
  onToggleVolume?: () => void;
  isMuted?: boolean;
};
export function YosselingAvatar({ studioMode=false, status, onVoice, dictating, dialogueOpen, onDialogueOpenChange, dockTarget, onToggleVolume, isMuted = false }: Props) {
  const active = useActiveChat(),
    speaking = useAppStore((s) => s.isSpeaking),
    thinking = useAppStore((s) => s.isStreaming);
  const voiceLanguage = useAppStore(s=>s.settings.voice.language);
  const hasChat = Boolean(active?.messages.length);
  const [ready, setReady] = useState(false),
    [localOpen, setLocalOpen] = useState(false),
    [failed, setFailed] = useState(false);
  const open = dialogueOpen ?? localOpen;
  const docked = Boolean(dockTarget && dialogueOpen !== undefined);
  const setOpen = useCallback((next: boolean) => {
    if (onDialogueOpenChange) onDialogueOpenChange(next);
    else setLocalOpen(next);
  }, [onDialogueOpenChange]);
  const [size, setSize] = useState(1),
    [view, setView] = useState<View>("half");
  const [playing, setPlaying] = useState(false);
  const [xy, setXY] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const rig = useRef<Renderer | null>(null),
    angle = useRef(0),
    lastVoice = useRef(false);
  const action = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    angle: number;
    move: boolean;
  } | null>(null);
  const firstView = useRef<View>("half");
  const waveform = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [caption, setCaption] = useState<SceneCaption | null>(null);
  const [visualRevision, setVisualRevision] = useState(0);
  const [savedVisuals, setSavedVisuals] = useState<SavedSceneVisual[]>([]);
  const [enlarged,setEnlarged] = useState<{turn:string;index:number}|null>(null);
  const [retry,setRetry] = useState<{turn:string;indices:number[]}>({turn:"",indices:[]});
  const [requested, setRequested] = useState<{key:string;prompt:string} | null>(null);
  const lastMessage = active?.messages.at(-1);
  const lastUser = active?.messages.slice().reverse().find(m=>m.role==="user");
  const isAnswer = lastMessage?.role==="assistant" && !lastMessage.isStreaming;
  const visualKey = isAnswer && active ? active.id + ":" + lastMessage.id + ":" + lastMessage.content : "";
  const marker = isAnswer ? lastMessage.content.match(/\[GENERAR_IMAGEN:\s*([^\]]+)\]/i)?.[1]?.trim() : undefined;
  const savedForTurn=savedVisuals.filter(item=>item.chatId===active?.id && item.messageId===lastMessage?.id);
  const manualRequested=requested?.key===visualKey;
  const hasSavedScene=savedForTurn.some(item=>item.prompt.startsWith("Scene companion illustration "));
  const shouldIllustrate=Boolean(isAnswer && (marker || manualRequested || hasSavedScene));
  const topic=lastUser?.content||"";
  const answer=isAnswer?lastMessage.content:"";
  const scenePrompts=useMemo(()=>shouldIllustrate?sceneCompanionPrompts(topic,answer):[],[shouldIllustrate,topic,answer]);
  const visualAvailable=getRuntimeMode()!=="local";
  const retryIndices=retry.turn===visualKey?retry.indices:[];
  const variants=scenePrompts.map((prompt,index)=>retryIndices.includes(index)?prompt+" Alternate composition, a different focal subject, no resemblance to earlier images.":prompt);
  const usedUrls=new Set<string>([lastMessage?.imageUrl||"", ...savedForTurn.filter(item=>!item.prompt.startsWith("Scene companion illustration ")).map(item=>item.url)]);
  if(marker && active && lastMessage) {
    const chatImage=getSceneVisual(active.id,lastMessage.id,marker)?.url;
    if(chatImage)usedUrls.add(chatImage);
  }
  const tiles=variants.map((prompt,index)=>{
    const original=scenePrompts[index];
    const saved=savedForTurn.find(item=>item.prompt.startsWith(original+" Alternate composition")&&!usedUrls.has(item.url))||savedForTurn.find(item=>item.prompt===prompt);
    const cached=active&&lastMessage?getSceneVisual(active.id,lastMessage.id,prompt):undefined;
    const url=saved?.url||cached?.url;
    const duplicate=Boolean(url && usedUrls.has(url));
    if(url&&!duplicate)usedUrls.add(url);
    const error=active&&lastMessage?getSceneVisualError(active.id,lastMessage.id,prompt):undefined;
    return {prompt,index,url:duplicate?undefined:url,duplicate,error};
  });
  const visibleTiles=tiles.filter(item=>item.url);
  const imageUrl=visibleTiles[0]?.url;
  const visualPending=Boolean(visualAvailable && tiles.some(item=>!item.url&&!item.error&&!item.duplicate));
  const visualError=tiles.some(item=>item.error||item.duplicate);
  const captionText = playing && caption?.chatId === active?.id ? caption?.text : "";
  useEffect(()=>subscribeSceneVisual(()=>setVisualRevision(v=>v+1)),[]);
  useEffect(()=>{
    if(!open||!active?.id||!lastMessage?.id||!isAnswer)return;
    let cancelled=false;
    void turnSceneVisuals(active.id,lastMessage.id).then(values=>{if(!cancelled)setSavedVisuals(values)});
    return ()=>{cancelled=true};
  },[open,active?.id,lastMessage?.id,isAnswer,visualRevision]);
  useEffect(()=>{
    if(!open||!docked||!visualAvailable||!active?.id||!lastMessage?.id||!scenePrompts.length)return;
    // Parallel, independent perspectives; persisted results are reused without new requests.
    void Promise.allSettled(scenePrompts.map(prompt=>requestSceneVisual(active.id,lastMessage.id,prompt)));
  },[open,docked,visualAvailable,active?.id,lastMessage?.id,scenePrompts]);
  useEffect(()=>{
    if(!open||!visualAvailable||!active?.id||!lastMessage?.id)return;
    const duplicates=tiles.filter(item=>item.duplicate&&!retryIndices.includes(item.index));
    if(!duplicates.length)return;
    setRetry({turn:visualKey,indices:[...retryIndices,...duplicates.map(item=>item.index)]});
    for(const item of duplicates)void requestSceneVisual(active.id,lastMessage.id,item.prompt+" Alternate composition, a different focal subject, no resemblance to earlier images.").catch(()=>{});
  },[open,visualAvailable,active?.id,lastMessage?.id,visualKey,visualRevision,scenePrompts,savedVisuals,retry]);
  useEffect(()=>{
    const onCaption=(e:Event)=>{ const next=(e as CustomEvent<SceneCaption>).detail; setCaption(previous=>previous?.chatId===next.chatId && previous?.text===next.text ? previous : next); };
    window.addEventListener("yosseling:caption",onCaption);
    return ()=>window.removeEventListener("yosseling:caption",onCaption);
  },[]);
  useEffect(()=>{setCaption(null)},[active?.id]);
  useEffect(()=>{ rig.current?.update({sceneFit:Number(docked && (imageUrl || visualPending))}); },[docked,imageUrl,visualPending,loaded]);
  useEffect(()=>{
    if(open && docked && loaded && imageUrl && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      rig.current?.gesture("present");
  },[imageUrl,loaded,open,docked]);
  const showExample = () => {
    if(!active||!isAnswer||!lastUser||!visualKey||visualPending||!visualAvailable)return;
    setRequested({key:visualKey,prompt:"scene"});
    if(tiles.length)for(const tile of tiles)if(!tile.url&&!tile.duplicate)void requestSceneVisual(active.id,lastMessage.id,tile.prompt).catch(()=>{});
  };

  const adjust = useCallback((amount: number) => {
    const next = Math.max(0, Math.min(3, size + amount));
    setSize(next);
    if (docked) setView(next === 0 ? "full" : next === 1 ? "half" : "portrait");
  }, [size, docked]);
  useEffect(() => {
    const init = requestAnimationFrame(() => {
      try {
        const value = localStorage.getItem(localKey("yosseling-avatar-size"));
        if (value && /^[0-3]$/.test(value)) setSize(Number(value));
      } catch {}
      setReady(true);
    });
    const start = () => {
      setXY(null);
      setOpen(true);
      rig.current?.gesture("wave");
    };
    window.addEventListener("yosseling:show-avatar", start);
    return () => {
      cancelAnimationFrame(init);
      window.removeEventListener("yosseling:show-avatar", start);
    };
  }, [setOpen]);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(localKey("yosseling-avatar-size"), String(size));
    } catch {}
  }, [ready, size]);
  useEffect(() => {
    if (status.active && !lastVoice.current) setOpen(true);
    lastVoice.current = status.active;
  }, [status.active, setOpen]);
  useEffect(() => {
    if (!open || !canvas.current) return;
    let alive = true;
    setFailed(false);
    const node = canvas.current;
    const fail = () => {
      if (alive) setFailed(true);
    };
    node.addEventListener("webglcontextlost", fail);
    load()
      .then((engine) => {
        if (!alive) return;
        const r = engine.mount(node, firstView.current);
        rig.current = r;
        r.rotate(angle.current);
        setLoaded(true);
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
          r.gesture("wave");
      })
      .catch(fail);
    return () => {
      alive = false;
      node.removeEventListener("webglcontextlost", fail);
      rig.current?.dispose();
      rig.current = null;
      setLoaded(false);
    };
  }, [open, dockTarget, ready]);
  useEffect(() => {
    firstView.current = view;
    rig.current?.view(view);
  }, [loaded, view]);

  useEffect(() => {
    let talking = false;
    const voice = (event: Event) => {
      const level = (event as CustomEvent<number>).detail;
      if (talking !== (level >= 0)) {
        talking = level >= 0;
        setPlaying(talking);
      }
      waveform.current?.style.setProperty("--voice-level", String(Math.max(0, Math.min(1, level))));
      rig.current?.update({ level: Math.max(level, 0) });
    };
    window.addEventListener("yosseling:mouth", voice);
    return () => window.removeEventListener("yosseling:mouth", voice);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const hear = Number(status.listening || dictating);
    rig.current?.update({
      talk: Number(playing && speaking),
      listen: hear,
      think: Number(!playing && (thinking || speaking)),
    });
    if (hear && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      rig.current?.gesture("nod");
  }, [status.listening, dictating, thinking, speaking, playing, loaded]);
  // Reacciona una sola vez a un turno nuevo, sin repetir una orden al cambiar de chat.
  useEffect(
    () =>
      useAppStore.subscribe((current, prior) => {
        if (
          !open ||
          current.chats === prior.chats ||
          current.activeChatId !== prior.activeChatId
        )
          return;
        const messages = current.chats.find(
          (c) => c.id === current.activeChatId,
        )?.messages;
        const previous = prior.chats.find(
          (c) => c.id === current.activeChatId,
        )?.messages;
        if (!messages || messages.length <= (previous?.length ?? 0)) return;
        const latest = messages
          .slice(previous?.length ?? 0)
          .find((m) => m.role === "user");
        if (!latest) return;
        const text = latest.content
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z ]/g, "")
          .trim()
          .replace(/^yosseling\s+/, "");
        if (/^(hola|saluda|saludame|adios)\b/.test(text)) {
          if (!docked) setView("full");
          rig.current?.gesture("wave");
        }
        if (/^(sonrie|gracias|genial)\b/.test(text))
          rig.current?.gesture("smile");
        if (/^(asiente|de acuerdo|entiendes)\b/.test(text))
          rig.current?.gesture("nod");
        if (/^(agrandate|acercate|mas grande)$/.test(text)) {
          setView("portrait");
          adjust(1);
        }
        if (/^(achicate|alejate|mas pequena)$/.test(text)) {
          setView("full");
          adjust(-1);
        }
      }),
    [adjust, open, docked],
  );
  const fit = useCallback((x: number, y: number) => {
    const el = box.current;
    if (!el) return;
    setXY({
      x: Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 6)),
      y: Math.max(6, Math.min(y, window.innerHeight - el.offsetHeight - 6)),
    });
  }, []);
  const moved = xy !== null;
  useEffect(() => {
    if (!open) return;
    const bounds = () => {
      const rect = box.current?.getBoundingClientRect();
      if (rect && moved) fit(rect.left, rect.top);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const resize = new ResizeObserver(bounds);
    if (box.current) resize.observe(box.current);
    window.addEventListener("resize", bounds);
    window.addEventListener("keydown", esc);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", bounds);
      window.removeEventListener("keydown", esc);
    };
  }, [open, fit, moved, setOpen]);
  function down(e: PointerEvent<HTMLElement>, move: boolean) {
    const rect = box.current!.getBoundingClientRect();
    action.current = {
      x: e.clientX,
      y: e.clientY,
      left: rect.left,
      top: rect.top,
      angle: angle.current,
      move,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function drag(e: PointerEvent<HTMLElement>) {
    const d = action.current;
    if (!d) {
      if (e.pointerType === "mouse" && rig.current) {
        const rect = e.currentTarget.getBoundingClientRect();
        rig.current.update({
          lookX: (e.clientX - rect.left) / rect.width - 0.5,
          lookY: (e.clientY - rect.top) / rect.height - 0.5,
        });
      }
      return;
    }
    if (d.move) fit(d.left + e.clientX - d.x, d.top + e.clientY - d.y);
    else {
      angle.current = d.angle + (e.clientX - d.x) * 0.017;
      rig.current?.rotate(angle.current);
    }
  }
  function up(e: PointerEvent<HTMLElement>) {
    const d = action.current;
    if (d && !d.move && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6)
      rig.current?.gesture("smile");
    action.current = null;
  }
  if (!ready) return null;
  if (!open)
    return hasChat
      ? createPortal(
          <button
            type="button"
            className={styles.launch}
            title="Abrir Yosseling 3D"
            aria-label="Abrir Yosseling 3D"
            onClick={() => {
              setXY(null);
              setOpen(true);
            }}
          >
            <Image src="/yosseling-retrato.png" alt="" width={48} height={48} />
          </button>,
          document.body,
        )
      : null;
  const label =
    playing && speaking
      ? "Hablando"
      : thinking
        ? "Pensando…"
        : status.listening || dictating
          ? "Te escucho"
          : speaking
            ? "Preparando voz…"
            : status.active
              ? "Conectando…"
              : "Lista para conversar";
  return createPortal(
    <div
      ref={box}
      className={styles.box + (docked ? " " + styles.docked : "")}
      role="region"
      aria-label="Yosseling 3D"
      data-size={size}
      style={!docked && xy ? { top: xy.y, left: xy.x, right: "auto" } : undefined}
    >
      <div className={styles.top}>
        <div
          className={styles.handle}
          title={docked ? "Escena inteligente" : "Arrastra para mover"}
          onPointerDown={(e) => { if (!docked) down(e, true); }}
          onPointerMove={drag}
          onPointerUp={up}
          onPointerCancel={() => {
            action.current = null;
          }}
        >
          {docked ? <span className={styles.presenceDot} data-active={status.active || speaking}/> : <GripHorizontal size={16} />}
          <span>{docked ? "Yosseling" : label}</span>
        </div>
        {docked && <span className={styles.voiceLanguage}>{voiceLanguage==="en"?"ENGLISH":"ESPAÑOL"}</span>}
        <button
          type="button"
          title="Minimizar avatar"
          aria-label="Minimizar avatar"
          onClick={() => setOpen(false)}
        >
          <Minimize2 size={16} />
        </button>
      </div>
      <div className={docked ? styles.sceneBody : undefined} data-visual={Boolean(docked && tiles.length>0)}>
      <div className={styles.stage}>
        {(!loaded || failed) && (
          <Image
            alt="Yosseling"
            src="/yosseling-retrato.png"
            fill
            style={{ objectFit: "cover" }}
          />
        )}
        <canvas
          ref={canvas}
          aria-label="Arrastra para girar a Yosseling o toca para que sonría"
          onPointerDown={(e) => down(e, false)}
          onPointerMove={drag}
          onPointerUp={up}
          onPointerCancel={() => {
            action.current = null;
          }}
          onPointerLeave={() => rig.current?.update({ lookX: 0, lookY: 0 })}
        />
        {loaded && !failed && (
          <div className={styles.side}>
            <button
              type="button"
              title="Saludar"
              aria-label="Saludar"
              onClick={() => {
                if (!docked) setView("full");
                rig.current?.gesture("wave");
              }}
            >
              <Hand size={15} />
            </button>
            <button
              type="button"
              title="Volver al frente"
              aria-label="Volver al frente"
              onClick={() => {
                angle.current = 0;
                rig.current?.rotate(0);
              }}
            >
              <RotateCcw size={15} />
            </button>
          </div>
        )}
      {docked && (
        <div ref={waveform} className={styles.waveform} data-active={status.listening || playing} aria-hidden="true">
          {[4,7,11,16,9,21,15,29,19,13,24,10,16,8,5].map((h,i) => (
            <i key={i} style={{ height: h, animationDelay: (i * 68) + "ms" }}/>
          ))}
        </div>
      )}
      </div>
      {docked && tiles.length>0 && (
        <div className={styles.floatingVisuals} role="group" aria-label="Imágenes flotantes de la escena" data-count={tiles.length}>
          {tiles.map(tile=>{
            const selected=enlarged?.turn===visualKey&&enlarged.index===tile.index;
            return <div key={tile.index} className={styles.floatingTile} data-index={tile.index} data-enlarged={selected}>
              {tile.url ? <button type="button" className={styles.floatImage} aria-label={"Ampliar imagen "+(tile.index+1)} aria-pressed={selected}
                onClick={()=>setEnlarged(selected?null:{turn:visualKey,index:tile.index})}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={tile.url} alt={"Ejemplo visual "+(tile.index+1)} referrerPolicy="no-referrer" />
              </button> : <button type="button" className={styles.floatPlaceholder} disabled={tile.duplicate||!tile.error}
                onClick={()=>{if(active&&lastMessage&&visualAvailable)void requestSceneVisual(active.id,lastMessage.id,tile.prompt).catch(()=>{})}}>
                {tile.duplicate?"No disponible":tile.error?"Reintentar":"Preparando…"}
              </button>}
              {tile.url&&selected&&<a className={styles.floatDownload} href={tile.url} download={tile.url.startsWith("data:image/")?"ejemplo-"+(tile.index+1)+(tile.url.startsWith("data:image/webp")?".webp":tile.url.startsWith("data:image/jpeg")?".jpg":".png"):undefined} target="_blank" rel="noopener noreferrer">Descargar</a>}
            </div>;
          })}
        </div>
      )}
      </div>
      {docked && <div className={styles.sceneCaption} aria-live="off">
        <span>{captionText || (status.listening ? "Te escucho…" : thinking ? "Preparando respuesta…" : "Conversa con Yosseling")}</span>
        <small>{playing ? "Subtítulos durante la voz" : "Escena inteligente"}</small>
      </div>}
      {docked && isAnswer && visualAvailable && !tiles.length && !visualPending && <button type="button" className={styles.exampleButton} onClick={showExample}>{visualError ? "Reintentar ejemplo" : "Mostrar ejemplo visual"}</button>}
      {docked && !studioMode && <div className={styles.voiceToolbar}>
        <button type="button" onClick={onToggleVolume} aria-label={isMuted ? "Activar sonido" : "Silenciar sonido"} title={isMuted ? "Activar sonido" : "Silenciar sonido"} className={styles.secondary}>
          {isMuted ? <VolumeX size={20}/> : <Volume2 size={20}/>}
        </button>
        <button type="button" aria-label={status.active ? "Detener micrófono" : "Hablar con Yosseling"} aria-pressed={status.active} title={status.active ? "Detener micrófono" : "Hablar con Yosseling"} onClick={onVoice} disabled={dictating || (!status.active && thinking)} className={styles.voiceMic}>
          <Mic size={25}/>
        </button>
        <button type="button" aria-label="Terminar conversación" title="Terminar conversación" disabled={!status.active} onClick={onVoice} className={styles.secondary}><Square size={17} fill="currentColor"/></button>
        <div role="status" className={styles.voiceLabel}><span data-active={status.active || speaking}/>{label}</div>
      </div>}
      <div className={styles.bottom}>
        <button
          type="button"
          title="Achicar"
          aria-label="Achicar avatar"
          disabled={!size}
          onClick={() => adjust(-1)}
        >
          <Minus size={17} />
        </button>
        <button
          type="button"
          title="Agrandar"
          aria-label="Agrandar avatar"
          disabled={size === 3}
          onClick={() => adjust(1)}
        >
          <Plus size={17} />
        </button>
        {!docked && <button
          type="button"
          className={styles.mic}
          title={
            status.active ? "Terminar conversación" : "Hablar con Yosseling"
          }
          aria-label={
            status.active ? "Terminar conversación" : "Hablar con Yosseling"
          }
          aria-pressed={status.active}
          onClick={onVoice}
          disabled={dictating || (!status.active && thinking)}
        >
          {status.active ? (
            <Square size={14} fill="currentColor" />
          ) : (
            <Mic size={17} />
          )}
        </button>}
        <button
          type="button"
          title="Cambiar encuadre"
          aria-label="Cambiar encuadre"
          disabled={failed}
          onClick={() =>
            setView(
              view === "full"
                ? "portrait"
                : view === "portrait"
                  ? "half"
                  : "full",
            )
          }
        >
          {view === "full" ? (
            <ScanFace size={18} />
          ) : (
            <PersonStanding size={19} />
          )}
        </button>
      </div>
      {(status.error || failed) && (
        <div role="alert" className={styles.error}>
          {status.error || "Vista fija. El 3D necesita WebGL 2."}
        </div>
      )}
    </div>,
    dockTarget ?? document.body,
  );
}
