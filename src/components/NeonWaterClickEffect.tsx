import { useEffect, useRef } from 'react';
import {
  NeonSplashState,
  RgbTuple,
  rgbaString,
  spawnNeonWaterSplash,
  stepNeonWaterSplash,
} from '../utils/neonSplash';

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, a, label, input, select, textarea, [role="button"], [role="tab"]'),
  );
}

function drawFourPointGlint(
  ctx: CanvasRenderingContext2D,
  radius: number,
  rgb: RgbTuple,
) {
  // Soft feathered halo behind the glint
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.45);
  halo.addColorStop(0, 'rgba(255, 255, 255, 0.75)');
  halo.addColorStop(0.38, rgbaString(rgb, 0.42));
  halo.addColorStop(1, rgbaString(rgb, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Translucent 4-point star
  const inner = radius * 0.22;
  const starGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  starGrad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
  starGrad.addColorStop(0.45, rgbaString(rgb, 0.72));
  starGrad.addColorStop(1, rgbaString(rgb, 0.08));
  ctx.fillStyle = starGrad;

  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.quadraticCurveTo(inner, -inner, radius, 0);
  ctx.quadraticCurveTo(inner, inner, 0, radius);
  ctx.quadraticCurveTo(-inner, inner, -radius, 0);
  ctx.quadraticCurveTo(-inner, -inner, 0, -radius);
  ctx.closePath();
  ctx.fill();
}

export function NeonWaterClickEffect() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const state: NeonSplashState = { droplets: [], ripples: [], flashes: [] };
    let rafId: number | null = null;
    let lastTime = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const draw = (now: number) => {
      const dt = lastTime ? (now - lastTime) / 1000 : 0.016;
      lastTime = now;

      const hasMore = stepNeonWaterSplash(state, dt);
      ctx.clearRect(0, 0, width, height);

      // 1. Ultra-soft pearlescent liquid bloom at impact point
      for (const f of state.flashes) {
        ctx.save();
        ctx.globalAlpha = f.alpha;
        const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.78)');
        grad.addColorStop(0.28, rgbaString(f.rgbInner, 0.42));
        grad.addColorStop(0.62, rgbaString(f.rgbOuter, 0.2));
        grad.addColorStop(0.86, rgbaString(f.rgbOuter, 0.05));
        grad.addColorStop(1, rgbaString(f.rgbOuter, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 2. Staggered silky double-layer iridescent water ripples
      for (const r of state.ripples) {
        if (r.delay > 0) continue;
        const dx = Math.cos(r.angle) * r.radius;
        const dy = Math.sin(r.angle) * r.radius;

        ctx.save();
        const ringGrad = ctx.createLinearGradient(r.x - dx, r.y - dy, r.x + dx, r.y + dy);
        ringGrad.addColorStop(0, r.colorStart);
        ringGrad.addColorStop(0.5, r.colorMid);
        ringGrad.addColorStop(1, r.colorEnd);

        // Soft diffused outer water-glow aura
        ctx.globalAlpha = r.alpha * 0.28;
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = r.lineWidth * 3.4;
        ctx.shadowColor = r.colorStart;
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp translucent pearlescent water-crest ring
        ctx.globalAlpha = r.alpha * 0.78;
        ctx.lineWidth = r.lineWidth;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Flowing translucent liquid water jets, feathered mist, and pearlescent glints
      for (const d of state.droplets) {
        if (d.kind === 'jet') {
          // Draw silky smooth quadratic-curve liquid trail ribbon
          if (d.trail.length >= 2) {
            const first = d.trail[0];
            const last = d.trail[d.trail.length - 1];
            ctx.save();
            const tailGrad = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
            tailGrad.addColorStop(0, rgbaString(d.secondaryRgb, 0));
            tailGrad.addColorStop(0.45, rgbaString(d.secondaryRgb, 0.24));
            tailGrad.addColorStop(0.85, rgbaString(d.rgb, 0.52));
            tailGrad.addColorStop(1, 'rgba(255, 255, 255, 0.58)');

            ctx.globalAlpha = d.alpha * 0.72;
            ctx.strokeStyle = tailGrad;
            ctx.lineWidth = Math.max(1.1, d.radius * 1.15);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.shadowColor = d.glow;
            ctx.shadowBlur = 10;

            ctx.beginPath();
            ctx.moveTo(first.x, first.y);
            for (let t = 1; t < d.trail.length - 1; t++) {
              const midX = (d.trail[t].x + d.trail[t + 1].x) * 0.5;
              const midY = (d.trail[t].y + d.trail[t + 1].y) * 0.5;
              ctx.quadraticCurveTo(d.trail[t].x, d.trail[t].y, midX, midY);
            }
            ctx.lineTo(last.x, last.y);
            ctx.stroke();
            ctx.restore();
          }

          // Draw softly feathered translucent water droplet head (no hard edges)
          const speed = Math.hypot(d.vx, d.vy);
          const stretch = Math.min(2.2, 1.12 + speed * 0.2);
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.rotation);
          ctx.scale(stretch, 0.85);
          ctx.globalAlpha = d.alpha;

          const dropGrad = ctx.createRadialGradient(
            d.radius * 0.22,
            -d.radius * 0.12,
            d.radius * 0.08,
            0,
            0,
            d.radius * 1.35,
          );
          dropGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
          dropGrad.addColorStop(0.32, rgbaString(d.rgb, 0.74));
          dropGrad.addColorStop(0.72, rgbaString(d.secondaryRgb, 0.28));
          dropGrad.addColorStop(1, rgbaString(d.secondaryRgb, 0));

          ctx.fillStyle = dropGrad;
          ctx.beginPath();
          ctx.arc(0, 0, d.radius * 1.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (d.kind === 'sparkle') {
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.rotation);
          ctx.globalAlpha = d.alpha;
          drawFourPointGlint(ctx, d.radius, d.rgb);
          ctx.restore();
        } else {
          // Ultra-soft feathered dew/mist puff
          ctx.save();
          ctx.globalAlpha = d.alpha;
          const mistGrad = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.radius * 1.8);
          mistGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
          mistGrad.addColorStop(0.4, rgbaString(d.rgb, 0.48));
          mistGrad.addColorStop(0.78, rgbaString(d.secondaryRgb, 0.14));
          mistGrad.addColorStop(1, rgbaString(d.secondaryRgb, 0));
          ctx.fillStyle = mistGrad;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.radius * 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      if (hasMore) {
        rafId = window.requestAnimationFrame(draw);
      } else {
        rafId = null;
        lastTime = 0;
        ctx.clearRect(0, 0, width, height);
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (prefersReducedMotion.matches) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;

      const interactive = isInteractiveElement(e.target);
      spawnNeonWaterSplash(state, e.clientX, e.clientY, interactive);

      if (rafId === null) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(draw);
      }
    };

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerdown', handlePointerDown);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50"
    />
  );
}
