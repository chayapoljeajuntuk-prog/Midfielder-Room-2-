import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeParticleAlpha,
  createAmbientParticles,
  DEFAULT_RIBBON_CONFIGS,
  evaluateRibbonY,
  getBackdropPalette,
  stepAmbientParticles,
} from './backdropMotion';

test('evaluateRibbonY varies smoothly over time and responds to pointer parallax', () => {
  const cfg = DEFAULT_RIBBON_CONFIGS[0];
  const y0 = evaluateRibbonY(cfg, 0.35, 0, 900, 0);
  const y1 = evaluateRibbonY(cfg, 0.35, 2.5, 900, 0);
  const yShifted = evaluateRibbonY(cfg, 0.35, 0, 900, 1);

  assert.notEqual(y0, y1, 'ribbon y should animate over time');
  assert.ok(yShifted > y0, 'positive pointerY should nudge ribbon downward by depth parallax');
  assert.ok(y0 > 0 && y0 < 900, 'ribbon stays within viewport bounds');
});

test('createAmbientParticles and stepAmbientParticles drift upward and wrap seamlessly', () => {
  const particles = createAmbientParticles(24, 1280, 720, 42);
  assert.equal(particles.length, 24);

  // Force one particle near the top edge to verify wrap-around
  particles[0].y = -23;
  particles[0].vy = -30;

  stepAmbientParticles(particles, 0.05, 1.0, 1280, 720);
  assert.ok(
    particles[0].y > 700,
    `expected wrapped particle near bottom, got ${particles[0].y}`,
  );

  // Clamping large dt after background tab pause prevents wild jumps
  const beforeY = particles[1].y;
  stepAmbientParticles(particles, 10, 2.0, 1280, 720);
  assert.ok(
    Math.abs(beforeY - particles[1].y) < 10,
    'large dt should be clamped to <= 50ms per frame',
  );
});

test('getBackdropPalette and computeParticleAlpha return valid theme-aware values', () => {
  const light = getBackdropPalette('light');
  const dark = getBackdropPalette('dark');

  assert.equal(light.blendMode, 'source-over');
  assert.equal(dark.blendMode, 'lighter');
  assert.ok(dark.ribbons.cyan.crestStroke.includes('rgba('));

  const [sample] = createAmbientParticles(1, 800, 600, 7);
  const alpha = computeParticleAlpha(sample, 1.25);
  assert.ok(alpha >= 0.05 && alpha <= 1);
});
