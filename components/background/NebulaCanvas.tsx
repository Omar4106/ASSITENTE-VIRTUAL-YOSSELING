"use client";

import { useEffect, useRef } from 'react';
import { useMounted } from '@/hooks/useMounted';

interface Props {
  isListening?: boolean;
  isStreaming?: boolean;
}

type Orb = {
  x: number;
  y: number;
  r: number;
  color: string;
  dx: number;
  dy: number;
  phase: number;
};

const ORBS: Orb[] = [
  { x: 0.15, y: 0.3, r: 0.46, color: 'rgba(96,20,220,0.20)', dx: 0.08, dy: 0.05, phase: 0 },
  { x: 0.85, y: 0.7, r: 0.42, color: 'rgba(30,90,230,0.16)', dx: -0.06, dy: 0.04, phase: 1.2 },
  { x: 0.5, y: 0.9, r: 0.36, color: 'rgba(130,10,210,0.13)', dx: 0.04, dy: -0.07, phase: 2.4 },
  { x: 0.7, y: 0.1, r: 0.3, color: 'rgba(0,130,255,0.11)', dx: -0.05, dy: 0.06, phase: 0.8 },
  { x: 0.3, y: 0.8, r: 0.26, color: 'rgba(205,90,255,0.11)', dx: 0.07, dy: -0.04, phase: 1.8 },
];

export function NebulaCanvas({ isListening, isStreaming }: Props) {
  const isMounted = useMounted();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({ isListening: false, isStreaming: false });

  useEffect(() => {
    stateRef.current = { isListening: Boolean(isListening), isStreaming: Boolean(isStreaming) };
  }, [isListening, isStreaming]);


  useEffect(() => {
    if (!isMounted) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let raf = 0;
    let lastPaint = 0;
    let baseCanvas: HTMLCanvasElement | null = null;
    const FRAME_MS = 1000 / 30; // 30fps is plenty for slow nebula drift

    const buildBase = (W: number, H: number) => {
      const base = document.createElement('canvas');
      base.width = W;
      base.height = H;
      const bctx = base.getContext('2d');
      if (!bctx) return null;
      const grad = bctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#050508');
      grad.addColorStop(0.4, '#070512');
      grad.addColorStop(0.7, '#060410');
      grad.addColorStop(1, '#040308');
      bctx.fillStyle = grad;
      bctx.fillRect(0, 0, W, H);
      return base;
    };

    const resize = () => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      canvas.width = W;
      canvas.height = H;
      baseCanvas = buildBase(W, H);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const paint = (t: number) => {
      const W = canvas.width;
      const H = canvas.height;
      if (!W || !H) return;
      const { isListening: listening, isStreaming: streaming } = stateRef.current;
      const intensity = listening ? 1.35 : streaming ? 1.2 : 1.0;

      if (baseCanvas && baseCanvas.width === W && baseCanvas.height === H) {
        ctx.drawImage(baseCanvas, 0, 0);
      } else {
        ctx.fillStyle = '#05040c';
        ctx.fillRect(0, 0, W, H);
      }

      // Animated nebula orbs — drawn as circular radial gradients (cheaper than full-screen fills)
      const sec = t * 0.001;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const orb of ORBS) {
        const x = (orb.x + Math.sin(sec * orb.dx * 2 + orb.phase) * 0.07) * W;
        const y = (orb.y + Math.cos(sec * orb.dy * 2 + orb.phase) * 0.05) * H;
        const r = orb.r * Math.min(W, H) * intensity;
        const pulse = 1 + Math.sin(sec * 0.4 + orb.phase) * 0.05;

        const grad = ctx.createRadialGradient(x, y, 0, x, y, r * pulse);
        grad.addColorStop(0, orb.color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
        ctx.fill();
      }

      // Aurora streaks
      const auroraT = sec * 0.18;
      for (let i = 0; i < 3; i++) {
        const aX = W * (0.2 + i * 0.3 + Math.sin(auroraT + i * 1.2) * 0.09);
        const aurora = ctx.createLinearGradient(aX, 0, aX + 40, H * 0.6);
        aurora.addColorStop(0, 'rgba(100,20,220,0)');
        aurora.addColorStop(
          0.3,
          `rgba(${90 + i * 30},${14 + i * 15},${205 + i * 20},${
            (0.045 + Math.sin(auroraT + i) * 0.02) * intensity
          })`,
        );
        aurora.addColorStop(0.6, `rgba(30,60,200,${(0.03 + Math.sin(auroraT * 1.3 + i) * 0.015) * intensity})`);
        aurora.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = aurora;
        ctx.beginPath();
        const w = 77 + Math.sin(auroraT * 0.7 + i) * 30;
        ctx.ellipse(aX, H * 0.3, Math.abs(w), H * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Center glow — where Yosseling stands
      const centerGlow = ctx.createRadialGradient(W * 0.5, H * 0.55, 0, W * 0.5, H * 0.55, W * 0.3);
      const glowAlpha = (0.06 + Math.sin(sec * 0.5) * 0.02) * intensity;
      centerGlow.addColorStop(0, `rgba(140,60,255,${glowAlpha})`);
      centerGlow.addColorStop(0.5, `rgba(80,30,180,${glowAlpha * 0.5})`);
      centerGlow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = centerGlow;
      ctx.beginPath();
      ctx.arc(W * 0.5, H * 0.55, W * 0.3, 0, Math.PI * 2);
      ctx.fill();

      // Response pulse — light burst when Yosseling is answering
      if (streaming) {
        const pAlpha = 0.07 + Math.sin(sec * 2.2) * 0.045;
        const pulse = ctx.createRadialGradient(W * 0.5, H * 0.4, 0, W * 0.5, H * 0.4, W * 0.25);
        pulse.addColorStop(0, `rgba(180,100,255,${pAlpha})`);
        pulse.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = pulse;
        ctx.beginPath();
        ctx.arc(W * 0.5, H * 0.4, W * 0.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const loop = (t: number) => {
      if (!document.hidden && t - lastPaint >= FRAME_MS) {
        lastPaint = t;
        paint(t);
      }
      raf = requestAnimationFrame(loop);
    };

    if (reduceMotion) {
      paint(0);
    } else {
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [isMounted]);

  if (!isMounted) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 h-full w-full"
      style={{ pointerEvents: 'none' }}
    />
  );
}
