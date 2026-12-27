'use client';

import { useEffect, useRef } from 'react';
import { useMounted } from '@/hooks/useMounted';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  maxAlpha: number;
  color: string;
  type: 'dust' | 'sparkle' | 'crystal';
  life: number;
  maxLife: number;
  twinklePhase: number;
}

interface Props {
  isListening?: boolean;
  isStreaming?: boolean;
  getMousePos?: () => { x: number; y: number };
}

const COLORS = [
  'rgba(168,85,247,',
  'rgba(79,157,255,',
  'rgba(220,180,255,',
  'rgba(150,200,255,',
  'rgba(255,255,255,',
];

function spawnParticle(W: number, H: number, intensity: number): Particle {
  const type = Math.random() < 0.6 ? 'dust' : Math.random() < 0.7 ? 'sparkle' : 'crystal';
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  const maxLife = 5000 + Math.random() * 9000;
  return {
    x: Math.random() * W,
    y: H + 10,
    vx: (Math.random() - 0.5) * 0.3 * intensity,
    vy: -(0.1 + Math.random() * 0.4) * intensity,
    r: type === 'crystal' ? 1.5 + Math.random() * 2 : 0.5 + Math.random() * 1.5,
    alpha: 0,
    maxAlpha: (type === 'sparkle' ? 0.7 : 0.35) * (0.5 + Math.random() * 0.5),
    color,
    type,
    life: 0,
    maxLife,
    twinklePhase: Math.random() * Math.PI * 2,
  };
}

export function ParticleField({ isListening, isStreaming, getMousePos }: Props) {
  const isMounted = useMounted();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particlesRef = useRef<Particle[]>([]);
  const lastSpawnRef = useRef(0);
  const propsRef = useRef({ isListening: false, isStreaming: false, getMousePos });

  useEffect(() => {
    propsRef.current = { isListening: Boolean(isListening), isStreaming: Boolean(isStreaming), getMousePos };
  }, [isListening, isStreaming, getMousePos]);


  useEffect(() => {
    if (!isMounted) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    let raf = 0;
    let lastTime = 0;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const draw = (t: number) => {
      const dt = lastTime ? Math.min(48, t - lastTime) : 16;
      lastTime = t;
      const W = canvas.width;
      const H = canvas.height;
      const { isListening: listening, isStreaming: streaming, getMousePos: mouseGetter } = propsRef.current;
      const intensity = listening ? 1.5 : streaming ? 1.2 : 1.0;
      const MAX = listening ? 64 : streaming ? 48 : 32;
      const SPAWN_INTERVAL = listening ? 90 : streaming ? 110 : 160;

      ctx.clearRect(0, 0, W, H);

      if (t - lastSpawnRef.current > SPAWN_INTERVAL && particlesRef.current.length < MAX) {
        lastSpawnRef.current = t;
        particlesRef.current.push(spawnParticle(W, H, intensity));
      }

      const mouse = mouseGetter?.() ?? { x: 0.5, y: 0.5 };
      const mx = mouse.x * W;
      const my = mouse.y * H;

      const step = dt / 16;
      particlesRef.current = particlesRef.current.filter((p) => p.life < p.maxLife && p.y > -24);

      for (const p of particlesRef.current) {
        p.life += dt;
        const lifeRatio = p.life / p.maxLife;
        if (lifeRatio < 0.15) p.alpha = (lifeRatio / 0.15) * p.maxAlpha;
        else if (lifeRatio > 0.75) p.alpha = ((1 - lifeRatio) / 0.25) * p.maxAlpha;
        else p.alpha = p.maxAlpha;

        const dx = mx - p.x;
        const dy = my - p.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        if (dist < 200) {
          p.vx += (dx / dist) * 0.05 * step;
          p.vy += (dy / dist) * 0.05 * step;
        }

        p.vx *= Math.pow(0.985, step);
        p.vy *= Math.pow(0.985, step);
        p.x += p.vx * step;
        p.y += p.vy * step;

        const twinkle =
          p.type === 'sparkle' ? 0.5 + Math.sin(t * 0.005 + p.twinklePhase) * 0.5 : 1;

        ctx.save();
        ctx.globalAlpha = p.alpha * twinkle;

        if (p.type === 'crystal') {
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - p.r * 2);
          ctx.lineTo(p.x + p.r, p.y);
          ctx.lineTo(p.x, p.y + p.r * 2);
          ctx.lineTo(p.x - p.r, p.y);
          ctx.closePath();
          ctx.fillStyle = `${p.color}${p.alpha * twinkle})`;
          ctx.fill();
        } else if (p.type === 'sparkle') {
          const spikes = 4;
          const outerR = p.r * 1.6;
          const innerR = p.r * 0.4;
          ctx.beginPath();
          for (let i = 0; i < spikes * 2; i++) {
            const angle = (i * Math.PI) / spikes + t * 0.001;
            const r = i % 2 === 0 ? outerR : innerR;
            const px = p.x + r * Math.cos(angle);
            const py = p.y + r * Math.sin(angle);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = `${p.color}${p.alpha * twinkle})`;
          ctx.fill();
        } else {
          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
          grad.addColorStop(0, `${p.color}${p.alpha})`);
          grad.addColorStop(1, `${p.color}0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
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
