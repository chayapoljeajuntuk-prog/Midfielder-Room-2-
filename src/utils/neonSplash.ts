export interface TrailPoint {
  x: number;
  y: number;
}

export type RgbTuple = [number, number, number];

export interface SplashDroplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  secondaryColor: string;
  rgb: RgbTuple;
  secondaryRgb: RgbTuple;
  glow: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
  kind: 'jet' | 'mist' | 'sparkle';
  rotation: number;
  spin: number;
  trail: TrailPoint[];
}

export interface SplashRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  colorStart: string;
  colorMid: string;
  colorEnd: string;
  angle: number;
  lineWidth: number;
  alpha: number;
  life: number;
  delay: number;
  maxLife: number;
}

export interface SplashCoreFlash {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  rgbInner: RgbTuple;
  rgbOuter: RgbTuple;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface NeonSplashState {
  droplets: SplashDroplet[];
  ripples: SplashRipple[];
  flashes: SplashCoreFlash[];
}

// Seamless pastel-neon sky-blue -> pearlescent lavender -> sakura-pink -> aqua loop
const SILKY_GRADIENT_STOPS: RgbTuple[] = [
  [103, 232, 249], // silky neon aqua (#67e8f9)
  [125, 211, 252], // soft sky blue (#7dd3fc)
  [186, 198, 253], // pearlescent periwinkle bridge
  [244, 166, 224], // silky pastel orchid-pink
  [249, 168, 212], // soft sakura neon pink (#f9a8d4)
  [165, 224, 252], // ice-aqua return bridge
];

export function rgbaString(rgb: RgbTuple, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a.toFixed(3)})`;
}

export function sampleSilkyNeonWaterColor(t: number): {
  rgb: RgbTuple;
  color: string;
  glow: string;
} {
  const wrapped = ((t % 1) + 1) % 1;
  const scaled = wrapped * SILKY_GRADIENT_STOPS.length;
  const idxA = Math.floor(scaled) % SILKY_GRADIENT_STOPS.length;
  const idxB = (idxA + 1) % SILKY_GRADIENT_STOPS.length;
  const localT = scaled - Math.floor(scaled);
  // Smoothstep easing for ultra-smooth gradient blending
  const smooth = localT * localT * (3 - 2 * localT);

  const a = SILKY_GRADIENT_STOPS[idxA];
  const b = SILKY_GRADIENT_STOPS[idxB];
  const rgb: RgbTuple = [
    Math.round(a[0] + (b[0] - a[0]) * smooth),
    Math.round(a[1] + (b[1] - a[1]) * smooth),
    Math.round(a[2] + (b[2] - a[2]) * smooth),
  ];

  return {
    rgb,
    color: rgbaString(rgb, 0.85),
    glow: rgbaString(rgb, 0.45),
  };
}

export const MAX_ACTIVE_DROPLETS = 220;
export const MAX_ACTIVE_RIPPLES = 30;
export const MAX_ACTIVE_FLASHES = 12;
const MAX_TRAIL_POINTS = 7;

export function spawnNeonWaterSplash(
  state: NeonSplashState,
  x: number,
  y: number,
  isInteractiveTarget: boolean,
  rng: () => number = Math.random,
): void {
  const jetCount = isInteractiveTarget ? 16 : 10;
  const mistCount = isInteractiveTarget ? 8 : 4;
  const sparkleCount = isInteractiveTarget ? 6 : 3;
  const phaseOffset = rng();
  const baseRingAngle = phaseOffset * Math.PI * 2;

  const flashInner = sampleSilkyNeonWaterColor(phaseOffset);
  const flashOuter = sampleSilkyNeonWaterColor(phaseOffset + 0.52);

  // 1. Soft pearlescent water sheen at impact point
  state.flashes.push({
    x,
    y,
    radius: 6,
    maxRadius: isInteractiveTarget ? 64 : 46,
    rgbInner: flashInner.rgb,
    rgbOuter: flashOuter.rgb,
    alpha: 0.72,
    life: 0,
    maxLife: 0.38,
  });

  // 2. Triple staggered feathered iridescent water ripples
  const c0 = sampleSilkyNeonWaterColor(phaseOffset);
  const c1 = sampleSilkyNeonWaterColor(phaseOffset + 0.33);
  const c2 = sampleSilkyNeonWaterColor(phaseOffset + 0.66);

  state.ripples.push(
    {
      x,
      y,
      radius: 4,
      maxRadius: isInteractiveTarget ? 58 : 42,
      colorStart: rgbaString(c0.rgb, 0.72),
      colorMid: 'rgba(255, 255, 255, 0.78)',
      colorEnd: rgbaString(c1.rgb, 0.68),
      angle: baseRingAngle,
      lineWidth: 2.2,
      alpha: 0.7,
      life: 0,
      delay: 0,
      maxLife: 0.52,
    },
    {
      x,
      y,
      radius: 4,
      maxRadius: isInteractiveTarget ? 92 : 66,
      colorStart: rgbaString(c1.rgb, 0.64),
      colorMid: rgbaString(c2.rgb, 0.56),
      colorEnd: rgbaString(c0.rgb, 0.6),
      angle: baseRingAngle + 1.1,
      lineWidth: 1.8,
      alpha: 0.56,
      life: 0,
      delay: 0.055,
      maxLife: 0.68,
    },
    {
      x,
      y,
      radius: 4,
      maxRadius: isInteractiveTarget ? 122 : 88,
      colorStart: rgbaString(c2.rgb, 0.48),
      colorMid: 'rgba(255, 255, 255, 0.52)',
      colorEnd: rgbaString(c1.rgb, 0.45),
      angle: baseRingAngle + 2.2,
      lineWidth: 1.3,
      alpha: 0.42,
      life: 0,
      delay: 0.115,
      maxLife: 0.82,
    },
  );

  // 3. Sweeping silky liquid water jets with angularly harmonized gradient colors
  for (let i = 0; i < jetCount; i++) {
    const baseAngle = (Math.PI * 2 * i) / jetCount;
    const jitter = (rng() - 0.5) * 0.32;
    const angle = baseAngle + jitter;
    const speed = (isInteractiveTarget ? 4.0 : 2.9) + rng() * (isInteractiveTarget ? 4.8 : 3.4);

    // Sample color smoothly based on angle around the circle so neighbors blend seamlessly
    const hueT = phaseOffset + i / jetCount;
    const primary = sampleSilkyNeonWaterColor(hueT);
    const secondary = sampleSilkyNeonWaterColor(hueT + 0.15);

    state.droplets.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (isInteractiveTarget ? 1.5 : 0.9),
      radius: 2.6 + rng() * 2.8,
      color: primary.color,
      secondaryColor: secondary.color,
      rgb: primary.rgb,
      secondaryRgb: secondary.rgb,
      glow: primary.glow,
      alpha: 0.8,
      life: 0,
      maxLife: 0.62 + rng() * 0.3,
      gravity: 0.12 + rng() * 0.06,
      drag: 0.946,
      kind: 'jet',
      rotation: angle,
      spin: 0,
      trail: [{ x, y }],
    });
  }

  // 4. Soft feathered neon aqua/pink mist beads
  for (let i = 0; i < mistCount; i++) {
    const angle = rng() * Math.PI * 2;
    const speed = 1.4 + rng() * 3.2;
    const hueT = phaseOffset + angle / (Math.PI * 2);
    const primary = sampleSilkyNeonWaterColor(hueT);
    const secondary = sampleSilkyNeonWaterColor(hueT + 0.12);

    state.droplets.push({
      x: x + (rng() - 0.5) * 12,
      y: y + (rng() - 0.5) * 12,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.6,
      radius: 2.2 + rng() * 2.4,
      color: primary.color,
      secondaryColor: secondary.color,
      rgb: primary.rgb,
      secondaryRgb: secondary.rgb,
      glow: primary.glow,
      alpha: 0.68,
      life: 0,
      maxLife: 0.52 + rng() * 0.26,
      gravity: 0.045,
      drag: 0.932,
      kind: 'mist',
      rotation: 0,
      spin: 0,
      trail: [],
    });
  }

  // 5. Delicate pearlescent 4-point water glints
  for (let i = 0; i < sparkleCount; i++) {
    const angle = rng() * Math.PI * 2;
    const speed = 2.0 + rng() * 3.6;
    const hueT = phaseOffset + angle / (Math.PI * 2);
    const primary = sampleSilkyNeonWaterColor(hueT);

    state.droplets.push({
      x: x + (rng() - 0.5) * 14,
      y: y + (rng() - 0.5) * 14,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 1.0,
      radius: 4.2 + rng() * 3.2,
      color: primary.color,
      secondaryColor: 'rgba(255, 255, 255, 0.9)',
      rgb: primary.rgb,
      secondaryRgb: [255, 255, 255],
      glow: primary.glow,
      alpha: 0.78,
      life: 0,
      maxLife: 0.58 + rng() * 0.28,
      gravity: 0.025,
      drag: 0.935,
      kind: 'sparkle',
      rotation: rng() * Math.PI,
      spin: (rng() - 0.5) * 0.11,
      trail: [],
    });
  }

  if (state.droplets.length > MAX_ACTIVE_DROPLETS) {
    state.droplets.splice(0, state.droplets.length - MAX_ACTIVE_DROPLETS);
  }
  if (state.ripples.length > MAX_ACTIVE_RIPPLES) {
    state.ripples.splice(0, state.ripples.length - MAX_ACTIVE_RIPPLES);
  }
  if (state.flashes.length > MAX_ACTIVE_FLASHES) {
    state.flashes.splice(0, state.flashes.length - MAX_ACTIVE_FLASHES);
  }
}

export function stepNeonWaterSplash(state: NeonSplashState, dtSeconds: number): boolean {
  const dt = Math.min(0.05, Math.max(0.001, dtSeconds));
  const frameScale = dt * 60;

  // Step soft central water sheen
  for (let i = state.flashes.length - 1; i >= 0; i--) {
    const f = state.flashes[i];
    f.life += dt;
    const progress = f.life / f.maxLife;
    if (progress >= 1) {
      state.flashes.splice(i, 1);
      continue;
    }
    const eased = 1 - Math.pow(1 - progress, 3);
    f.radius = 6 + (f.maxRadius - 6) * eased;
    // Soft bloom fade-in and velvety quadratic fade-out
    const fadeIn = Math.min(1, progress / 0.12);
    f.alpha = fadeIn * Math.pow(1 - progress, 2.2) * 0.72;
  }

  // Step staggered feathered neon water ripples
  for (let i = state.ripples.length - 1; i >= 0; i--) {
    const r = state.ripples[i];
    if (r.delay > 0) {
      r.delay = Math.max(0, r.delay - dt);
      continue;
    }
    r.life += dt;
    const progress = r.life / r.maxLife;
    if (progress >= 1) {
      state.ripples.splice(i, 1);
      continue;
    }
    const eased = 1 - Math.pow(1 - progress, 3);
    r.radius = 4 + (r.maxRadius - 4) * eased;
    const fadeIn = Math.min(1, progress / 0.1);
    r.alpha = fadeIn * Math.pow(1 - progress, 1.85) * 0.7;
    r.lineWidth = Math.max(0.6, (1 - progress * 0.72) * 2.3);
  }

  // Step jets, mist, and sparkles
  for (let i = state.droplets.length - 1; i >= 0; i--) {
    const d = state.droplets[i];
    d.life += dt;
    const progress = d.life / d.maxLife;
    if (progress >= 1) {
      state.droplets.splice(i, 1);
      continue;
    }

    const dragFactor = Math.pow(d.drag, frameScale);
    d.vx *= dragFactor;
    d.vy = d.vy * dragFactor + d.gravity * frameScale;
    d.x += d.vx * frameScale;
    d.y += d.vy * frameScale;

    if (d.kind === 'jet') {
      d.trail.push({ x: d.x, y: d.y });
      if (d.trail.length > MAX_TRAIL_POINTS) {
        d.trail.shift();
      }
      d.rotation = Math.atan2(d.vy, d.vx);
      const fadeIn = Math.min(1, progress / 0.08);
      d.alpha = Math.max(0, fadeIn * Math.pow(1 - progress, 1.85) * 0.82);
    } else if (d.kind === 'sparkle') {
      d.rotation += d.spin * frameScale;
      // Smooth silky twinkle curve
      const pulse = Math.sin(progress * Math.PI);
      d.alpha = Math.max(0, pulse * pulse * 0.78);
    } else {
      const fadeIn = Math.min(1, progress / 0.12);
      d.alpha = Math.max(0, fadeIn * Math.pow(1 - progress, 1.75) * 0.65);
    }
  }

  return state.droplets.length > 0 || state.ripples.length > 0 || state.flashes.length > 0;
}
