import { useEffect, useRef, useState } from 'react';
import lightBackdropImg from '../assets/images/bg_light_ethereal_silk_1796645311119.jpg';
import darkBackdropImg from '../assets/images/bg_dark_aurora_silk_1796645311941.jpg';
import {
  AmbientParticle,
  BackdropTheme,
  computeParticleAlpha,
  createAmbientParticles,
  DEFAULT_RIBBON_CONFIGS,
  evaluateRibbonY,
  getBackdropPalette,
  stepAmbientParticles,
} from '../utils/backdropMotion';

export function NeonWaterBackground() {
  const [lightImgFailed, setLightImgFailed] = useState(false);
  const [darkImgFailed, setDarkImgFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let particles: AmbientParticle[] = [];

    const readTheme = (): BackdropTheme =>
      document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    let currentTheme: BackdropTheme = readTheme();

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = width < 640 ? 24 : 40;
      particles = createAmbientParticles(targetCount, width, height);
    };

    resize();

    // Watch <html class="dark"> changes so Light/Dark canvas palette switches immediately
    const themeObserver = new MutationObserver(() => {
      currentTheme = readTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    // Subtle pointer parallax (smoothed via lerp inside render loop)
    let targetPtrX = 0;
    let targetPtrY = 0;
    let smoothPtrX = 0;
    let smoothPtrY = 0;

    const handlePointerMove = (e: PointerEvent) => {
      if (width <= 0 || height <= 0) return;
      targetPtrX = (e.clientX / width) * 2 - 1;
      targetPtrY = (e.clientY / height) * 2 - 1;
    };

    const drawFrame = (timeSec: number, dtSec: number) => {
      ctx.clearRect(0, 0, width, height);
      const palette = getBackdropPalette(currentTheme);

      smoothPtrX += (targetPtrX - smoothPtrX) * 0.06;
      smoothPtrY += (targetPtrY - smoothPtrY) * 0.06;

      // 1. Flowing Silky Aurora Ribbons
      ctx.save();
      ctx.globalCompositeOperation = palette.blendMode;
      const segments = width < 640 ? 18 : 28;

      for (let r = 0; r < DEFAULT_RIBBON_CONFIGS.length; r += 1) {
        const cfg = DEFAULT_RIBBON_CONFIGS[r];
        const stops = palette.ribbons[cfg.hueSlot];
        const bandH = height * cfg.thicknessRatio;
        const topPoints: Array<{ x: number; y: number }> = [];

        for (let s = 0; s <= segments; s += 1) {
          const xNorm = s / segments;
          const x = xNorm * width + smoothPtrX * 14 * cfg.depth;
          const y = evaluateRibbonY(cfg, xNorm, timeSec, height, smoothPtrY);
          topPoints.push({ x, y });
        }

        // Fill silky gradient body of the ribbon
        const avgY = height * cfg.baseYRatio;
        const grad = ctx.createLinearGradient(0, avgY - bandH * 0.6, 0, avgY + bandH * 1.4);
        grad.addColorStop(0, stops.fillStart);
        grad.addColorStop(0.42, stops.fillMid);
        grad.addColorStop(1, stops.fillEnd);

        ctx.beginPath();
        ctx.moveTo(topPoints[0].x, topPoints[0].y);
        for (let i = 1; i < topPoints.length; i += 1) {
          const prev = topPoints[i - 1];
          const curr = topPoints[i];
          const midX = (prev.x + curr.x) * 0.5;
          const midY = (prev.y + curr.y) * 0.5;
          ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
        }
        const lastTop = topPoints[topPoints.length - 1];
        ctx.lineTo(lastTop.x, lastTop.y);

        // Return along the lower flowing edge with slight harmonic thickness modulation
        for (let i = topPoints.length - 1; i >= 0; i -= 1) {
          const xNorm = i / segments;
          const thicknessMod = 0.72 + 0.35 * Math.sin(xNorm * Math.PI * 2 + timeSec * 0.6 + cfg.phase);
          const pt = topPoints[i];
          ctx.lineTo(pt.x, pt.y + bandH * thicknessMod);
        }
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Luminous specular silk crest highlight
        ctx.beginPath();
        ctx.moveTo(topPoints[0].x, topPoints[0].y);
        for (let i = 1; i < topPoints.length; i += 1) {
          const prev = topPoints[i - 1];
          const curr = topPoints[i];
          const midX = (prev.x + curr.x) * 0.5;
          const midY = (prev.y + curr.y) * 0.5;
          ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
        }
        ctx.lineTo(lastTop.x, lastTop.y);
        ctx.strokeStyle = stops.crestStroke;
        ctx.lineWidth = currentTheme === 'dark' ? 2.2 : 2.1;
        ctx.stroke();
      }
      ctx.restore();

      // 2. Drifting Ambient Light Orbs / Starlight Motes
      if (dtSec > 0) {
        stepAmbientParticles(particles, dtSec, timeSec, width, height);
      }

      ctx.save();
      ctx.globalCompositeOperation = currentTheme === 'dark' ? 'lighter' : 'source-over';
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const rgb = palette.particles[p.hueSlot];
        const alpha = computeParticleAlpha(p, timeSec);
        const px = p.x + smoothPtrX * 26 * p.depth;
        const py = p.y + smoothPtrY * 20 * p.depth;

        // Soft outer luminous halo
        const glowRadius = p.radius * (currentTheme === 'dark' ? 3.8 : 2.9);
        const halo = ctx.createRadialGradient(px, py, 0, px, py, glowRadius);
        halo.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.92).toFixed(3)})`);
        halo.addColorStop(0.42, `rgba(${rgb}, ${(alpha * 0.36).toFixed(3)})`);
        halo.addColorStop(1, `rgba(${rgb}, 0)`);

        ctx.beginPath();
        ctx.arc(px, py, glowRadius, 0, Math.PI * 2);
        ctx.fillStyle = halo;
        ctx.fill();

        // Delicate luminous bubble rim for larger bokeh orbs
        if (p.radius >= 5.5) {
          ctx.beginPath();
          ctx.arc(px, py, p.radius * 1.15, 0, Math.PI * 2);
          ctx.strokeStyle =
            currentTheme === 'dark'
              ? `rgba(255, 255, 255, ${(alpha * 0.38).toFixed(3)})`
              : `rgba(${rgb}, ${(alpha * 0.45).toFixed(3)})`;
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }

        // Crisp luminous core
        ctx.beginPath();
        ctx.arc(px, py, p.radius * 0.52, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, alpha * 1.15).toFixed(3)})`;
        ctx.fill();
      }
      ctx.restore();
    };

    if (prefersReducedMotion) {
      drawFrame(1.4, 0);
      window.addEventListener('resize', resize);
      return () => {
        themeObserver.disconnect();
        window.removeEventListener('resize', resize);
      };
    }

    let rafId = 0;
    let lastTs = performance.now();
    let elapsedSec = 0;
    let running = !document.hidden;

    const tick = (now: number) => {
      if (!running) return;
      const dtSec = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      elapsedSec += dtSec;
      drawFrame(elapsedSec, dtSec);
      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        running = false;
        if (rafId) window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (!running) {
        running = true;
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    if (running) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      running = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      themeObserver.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="neon-water-stage pointer-events-none select-none fixed inset-0 -z-10 overflow-hidden"
    >
      {/* Bespoke Sculptural Silk & Frosted Glass Artwork with Graceful Orbital Drift */}
      {!lightImgFailed && (
        <img
          src={lightBackdropImg}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setLightImgFailed(true)}
          className="backdrop-artwork-breathe absolute inset-0 w-full h-full object-cover object-center opacity-100 dark:opacity-0 transition-opacity duration-500"
        />
      )}

      {!darkImgFailed && (
        <img
          src={darkBackdropImg}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setDarkImgFailed(true)}
          className="backdrop-artwork-breathe absolute inset-0 w-full h-full object-cover object-center opacity-0 dark:opacity-100 transition-opacity duration-500"
        />
      )}

      {/* Living Atmospheric Aurora Glow Layers */}
      <div className="neon-water-blob neon-blob-cyan" />
      <div className="neon-water-blob neon-blob-pink" />
      <div className="neon-water-blob neon-blob-aqua" />
      <div className="neon-water-blob neon-blob-magenta" />

      {/* Subtle Shimmering Prism Caustic Sweep */}
      <div className="neon-water-caustic" />

      {/* Measured Readability Veil & Edge Depth Vignette */}
      <div className="backdrop-readability-veil absolute inset-0" />

      {/* Real-Time 60fps Flowing Silk Aurora Ribbons & Floating Light Orbs */}
      <canvas
        ref={canvasRef}
        data-testid="animated-backdrop-canvas"
        className="absolute inset-0 w-full h-full pointer-events-none"
      />
    </div>
  );
}
