"use client";

import { useEffect, useRef, useCallback, useSyncExternalStore, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useAppStore } from '@/lib/store';
import { NebulaCanvas } from './NebulaCanvas';
import { ParticleField } from './ParticleField';

const compatibilityQuery = '(max-width: 900px), (pointer: coarse)';
function subscribeCompatibility(onChange:()=>void) {
  const query=window.matchMedia(compatibilityQuery);
  if(query.addEventListener){
    query.addEventListener('change',onChange);
    return ()=>query.removeEventListener('change',onChange);
  }
  query.addListener(onChange);
  return ()=>query.removeListener(onChange);
}
const mobileCompatible = ()=>window.matchMedia(compatibilityQuery).matches;
// Start static on the server: never allocate additional full-screen canvases while hydrating on phones.
const serverCompatible = ()=>true;
export function CinematicBackground() {
  const isStreaming = useAppStore((s) => s.isStreaming);
  const isListening = useAppStore((s) => s.isListening);
  const animatedBackground = useAppStore((s) => s.settings.animatedBackground);
  const reduceMotion = useReducedMotion();
  const compatible = useSyncExternalStore(subscribeCompatibility,mobileCompatible,serverCompatible);
  const [canvasActive,setCanvasActive]=useState(false);
  useEffect(()=>{const change=(e:Event)=>setCanvasActive(Boolean((e as CustomEvent<boolean>).detail));window.addEventListener('yosseling:canvas-active',change);return ()=>window.removeEventListener('yosseling:canvas-active',change);},[]);
  const animate = animatedBackground && !reduceMotion && !compatible && !canvasActive;
  const light = useAppStore((s) => s.settings.theme === 'light');

  const mouseRef = useRef({ x: 0.5, y: 0.5 });
  const getMousePos = useCallback(() => mouseRef.current, []);

  // Track mouse position normalized 0-1
  useEffect(() => {
    if (light || !animate) return;
    const handler = (e: MouseEvent) => {
      mouseRef.current = {
        x: e.clientX / window.innerWidth,
        y: e.clientY / window.innerHeight,
      };
    };
    window.addEventListener('mousemove', handler, { passive: true });
    return () => window.removeEventListener('mousemove', handler);
  }, [animate, light]);

  if (light) return null;

  return (
    <div className="fixed inset-0 overflow-hidden" style={{ zIndex: 0, pointerEvents: 'none' }} aria-hidden="true" data-background-mode={animate ? "animated" : "compatible"}>
      {animate && (
        <>
          {/* Layer 1 — Nebula / deep space */}
          <NebulaCanvas isListening={isListening} isStreaming={isStreaming} />

          {/* Layer 2 — Particles */}
          <ParticleField
            isListening={isListening}
            isStreaming={isStreaming}
            getMousePos={getMousePos}
          />
        </>
      )}

      {/* Layer 3 — Illustrated jungle portrait (always present; static when animations are off) */}
      <div className="absolute inset-0 overflow-hidden">
        <div
          className={`absolute inset-0 bg-cover bg-center bg-no-repeat ${animate ? 'bg-drift' : ''}`}
          style={{
            backgroundImage: "url('/yosseling-bg.png')",
            imageRendering: 'auto',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(90deg, rgba(5,4,12,0.86) 0%, rgba(5,4,12,0.56) 32%, rgba(5,4,12,0.16) 64%, rgba(5,4,12,0.08) 100%), linear-gradient(180deg, rgba(7,5,16,0.10) 0%, rgba(7,5,16,0.04) 55%, rgba(7,5,16,0.42) 100%)',
          }}
        />
      </div>

      {/* Layer 4 — Crystal glass overlay */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(5,3,15,0.10) 0%, rgba(5,3,15,0.08) 42%, rgba(5,3,15,0.38) 72%, rgba(5,3,15,0.74) 100%)',
        }}
      />

      {/* Bottom vignette to blend character into interface */}
      <div
        className="absolute bottom-0 left-0 right-0 h-44"
        style={{
          background:
            'linear-gradient(0deg, rgba(7,6,15,0.97) 0%, rgba(7,6,15,0.65) 58%, transparent 100%)',
        }}
      />

      {/* Listening pulse ring */}
      {isListening && animate && (
        <div className="absolute bottom-[8%] left-1/2 -translate-x-1/2">
          <motion.div
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: [0.9, 1.35, 0.9], opacity: [0.45, 0, 0.45] }}
            transition={{ duration: 1.9, repeat: Infinity, ease: 'easeInOut' }}
          >
            <div className="h-40 w-40 rounded-full border border-cyan-300/45" />
          </motion.div>
        </div>
      )}

      {/* Response light pulse */}
      {isStreaming && animate && (
        <motion.div
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 0.05, 0] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          style={{
            background: 'radial-gradient(ellipse at 50% 40%, rgba(168,85,247,1) 0%, transparent 60%)',
          }}
        />
      )}
    </div>
  );
}
