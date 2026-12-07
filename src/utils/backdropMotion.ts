export type BackdropTheme = 'light' | 'dark';

export interface RibbonConfig {
  id: string;
  baseYRatio: number;
  amplitudeRatio: number;
  thicknessRatio: number;
  frequency: number;
  speed: number;
  phase: number;
  secondaryFreq: number;
  secondarySpeed: number;
  hueSlot: 'cyan' | 'pink' | 'aqua' | 'violet';
  depth: number;
}

export interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  phase: number;
  twinkleSpeed: number;
  swayAmp: number;
  swayFreq: number;
  depth: number;
  hueSlot: 'cyan' | 'pink' | 'white';
}

export interface RibbonPaletteStop {
  fillStart: string;
  fillMid: string;
  fillEnd: string;
  crestStroke: string;
}

export interface BackdropPalette {
  blendMode: GlobalCompositeOperation;
  ribbons: Record<RibbonConfig['hueSlot'], RibbonPaletteStop>;
  particles: Record<AmbientParticle['hueSlot'], string>;
}

export const DEFAULT_RIBBON_CONFIGS: readonly RibbonConfig[] = [
  {
    id: 'upper-cyan',
    baseYRatio: 0.18,
    amplitudeRatio: 0.085,
    thicknessRatio: 0.16,
    frequency: 1.35,
    speed: 1.15,
    phase: 0.2,
    secondaryFreq: 2.5,
    secondarySpeed: -0.72,
    hueSlot: 'cyan',
    depth: 0.55,
  },
  {
    id: 'mid-pink',
    baseYRatio: 0.45,
    amplitudeRatio: 0.1,
    thicknessRatio: 0.18,
    frequency: 1.1,
    speed: -0.95,
    phase: 1.7,
    secondaryFreq: 2.1,
    secondarySpeed: 0.85,
    hueSlot: 'pink',
    depth: 0.82,
  },
  {
    id: 'lower-aqua',
    baseYRatio: 0.72,
    amplitudeRatio: 0.095,
    thicknessRatio: 0.19,
    frequency: 1.25,
    speed: 1.28,
    phase: 3.1,
    secondaryFreq: 2.4,
    secondarySpeed: -0.78,
    hueSlot: 'aqua',
    depth: 1.0,
  },
  {
    id: 'horizon-violet',
    baseYRatio: 0.88,
    amplitudeRatio: 0.075,
    thicknessRatio: 0.15,
    frequency: 1.5,
    speed: -1.05,
    phase: 4.6,
    secondaryFreq: 2.9,
    secondarySpeed: 0.68,
    hueSlot: 'violet',
    depth: 0.7,
  },
];

export function getBackdropPalette(theme: BackdropTheme): BackdropPalette {
  if (theme === 'dark') {
    return {
      blendMode: 'lighter',
      ribbons: {
        cyan: {
          fillStart: 'rgba(14, 165, 233, 0.04)',
          fillMid: 'rgba(34, 211, 238, 0.28)',
          fillEnd: 'rgba(56, 189, 248, 0.02)',
          crestStroke: 'rgba(125, 211, 252, 0.78)',
        },
        pink: {
          fillStart: 'rgba(236, 72, 153, 0.04)',
          fillMid: 'rgba(244, 114, 182, 0.26)',
          fillEnd: 'rgba(168, 85, 247, 0.02)',
          crestStroke: 'rgba(249, 168, 212, 0.72)',
        },
        aqua: {
          fillStart: 'rgba(6, 182, 212, 0.03)',
          fillMid: 'rgba(45, 212, 191, 0.24)',
          fillEnd: 'rgba(14, 165, 233, 0.02)',
          crestStroke: 'rgba(103, 232, 249, 0.7)',
        },
        violet: {
          fillStart: 'rgba(168, 85, 247, 0.03)',
          fillMid: 'rgba(192, 132, 252, 0.22)',
          fillEnd: 'rgba(236, 72, 153, 0.02)',
          crestStroke: 'rgba(232, 121, 249, 0.62)',
        },
      },
      particles: {
        cyan: '103, 232, 249',
        pink: '249, 168, 212',
        white: '224, 242, 254',
      },
    };
  }

  return {
    blendMode: 'source-over',
    ribbons: {
      cyan: {
        fillStart: 'rgba(14, 165, 233, 0.04)',
        fillMid: 'rgba(14, 165, 233, 0.28)',
        fillEnd: 'rgba(56, 189, 248, 0.04)',
        crestStroke: 'rgba(2, 132, 199, 0.62)',
      },
      pink: {
        fillStart: 'rgba(236, 72, 153, 0.04)',
        fillMid: 'rgba(236, 72, 153, 0.24)',
        fillEnd: 'rgba(244, 114, 182, 0.04)',
        crestStroke: 'rgba(219, 39, 119, 0.54)',
      },
      aqua: {
        fillStart: 'rgba(6, 182, 212, 0.04)',
        fillMid: 'rgba(6, 182, 212, 0.26)',
        fillEnd: 'rgba(34, 211, 238, 0.03)',
        crestStroke: 'rgba(8, 145, 178, 0.58)',
      },
      violet: {
        fillStart: 'rgba(168, 85, 247, 0.03)',
        fillMid: 'rgba(168, 85, 247, 0.2)',
        fillEnd: 'rgba(236, 72, 153, 0.03)',
        crestStroke: 'rgba(147, 51, 234, 0.46)',
      },
    },
    particles: {
      cyan: '2, 132, 199',
      pink: '219, 39, 119',
      white: '14, 165, 233',
    },
  };
}

/**
 * Evaluates the vertical Y coordinate of a flowing silk ribbon at normalized x in [0, 1]
 * and time `timeSec` (seconds), with optional normalized pointer parallax offset in [-1, 1].
 */
export function evaluateRibbonY(
  config: RibbonConfig,
  xNorm: number,
  timeSec: number,
  height: number,
  pointerY = 0,
): number {
  const twoPi = Math.PI * 2;
  const primary = Math.sin(xNorm * twoPi * config.frequency + timeSec * config.speed + config.phase);
  const secondary = Math.cos(
    xNorm * twoPi * config.secondaryFreq + timeSec * config.secondarySpeed - config.phase * 0.7,
  );
  const wave = primary * 0.68 + secondary * 0.32;
  const parallaxOffset = pointerY * height * 0.042 * config.depth;
  return height * (config.baseYRatio + wave * config.amplitudeRatio) + parallaxOffset;
}

/**
 * Deterministic PRNG (Mulberry32) so particle layouts are evenly balanced and testable.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createAmbientParticles(
  count: number,
  width: number,
  height: number,
  seed = 202602,
): AmbientParticle[] {
  const rand = mulberry32(seed);
  const safeCount = Math.max(0, Math.min(80, Math.floor(count)));
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const hues: AmbientParticle['hueSlot'][] = ['cyan', 'pink', 'white'];
  const list: AmbientParticle[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const depth = 0.4 + rand() * 0.6;
    const isBokeh = rand() > 0.62;
    list.push({
      x: rand() * safeW,
      y: rand() * safeH,
      vx: (rand() - 0.5) * 26 * depth,
      vy: -(24 + rand() * 44) * depth,
      radius: isBokeh ? 5.5 + rand() * 9.5 : 2.0 + rand() * 3.2,
      baseAlpha: isBokeh ? 0.36 + rand() * 0.26 : 0.52 + rand() * 0.38,
      phase: rand() * Math.PI * 2,
      twinkleSpeed: 1.6 + rand() * 2.6,
      swayAmp: 16 + rand() * 28,
      swayFreq: 0.65 + rand() * 1.1,
      depth,
      hueSlot: hues[i % hues.length],
    });
  }
  return list;
}

/**
 * Advances ambient particles by `dtSec` seconds (clamped to avoid huge jumps after tab switch)
 * and wraps them seamlessly across viewport margins.
 */
export function stepAmbientParticles(
  particles: AmbientParticle[],
  dtSec: number,
  timeSec: number,
  width: number,
  height: number,
): void {
  const dt = Math.min(0.05, Math.max(0, dtSec));
  if (dt === 0) return;

  const margin = 24;
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    const swayVx = Math.cos(timeSec * p.swayFreq + p.phase) * p.swayAmp;
    p.x += (p.vx + swayVx) * dt;
    p.y += p.vy * dt;

    if (p.y < -margin) {
      p.y = safeH + margin;
    } else if (p.y > safeH + margin) {
      p.y = -margin;
    }

    if (p.x < -margin) {
      p.x = safeW + margin;
    } else if (p.x > safeW + margin) {
      p.x = -margin;
    }
  }
}

export function computeParticleAlpha(particle: AmbientParticle, timeSec: number): number {
  const pulse = 0.55 + 0.45 * Math.sin(timeSec * particle.twinkleSpeed + particle.phase);
  return Math.max(0.05, Math.min(1, particle.baseAlpha * pulse));
}
