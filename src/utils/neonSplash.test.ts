import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ACTIVE_DROPLETS,
  MAX_ACTIVE_FLASHES,
  MAX_ACTIVE_RIPPLES,
  NeonSplashState,
  sampleSilkyNeonWaterColor,
  spawnNeonWaterSplash,
  stepNeonWaterSplash,
} from './neonSplash';

test('sampleSilkyNeonWaterColor interpolates smoothly in a closed aqua-to-pink loop', () => {
  const start = sampleSilkyNeonWaterColor(0);
  const nearStart = sampleSilkyNeonWaterColor(0.02);
  const wrapEnd = sampleSilkyNeonWaterColor(1);

  assert.deepEqual(start.rgb, wrapEnd.rgb);
  for (let ch = 0; ch < 3; ch++) {
    assert.ok(
      Math.abs(start.rgb[ch] - nearStart.rgb[ch]) <= 15,
      'Adjacent samples should transition smoothly without harsh jumps',
    );
  }
});

test('spawnNeonWaterSplash spawns flash, staggered ripples, liquid trails, and sparkles then settles cleanly', () => {
  const state: NeonSplashState = { droplets: [], ripples: [], flashes: [] };
  spawnNeonWaterSplash(state, 200, 150, true, () => 0.5);

  assert.equal(state.flashes.length, 1);
  assert.equal(state.ripples.length, 3);
  assert.equal(state.droplets.length, 30);

  const jets = state.droplets.filter((d) => d.kind === 'jet');
  assert.equal(jets.length, 16);

  // Step a few frames and confirm jet trails grow
  stepNeonWaterSplash(state, 0.016);
  stepNeonWaterSplash(state, 0.016);
  assert.ok(jets[0].trail.length >= 2);
  assert.ok(state.ripples[0].radius > 4);

  // Step until fully settled
  let running = true;
  for (let i = 0; i < 90; i++) {
    running = stepNeonWaterSplash(state, 0.02);
  }
  assert.equal(running, false);
  assert.equal(state.droplets.length, 0);
  assert.equal(state.ripples.length, 0);
  assert.equal(state.flashes.length, 0);
});

test('spawnNeonWaterSplash enforces hard caps during rapid repeated taps', () => {
  const state: NeonSplashState = { droplets: [], ripples: [], flashes: [] };
  for (let i = 0; i < 30; i++) {
    spawnNeonWaterSplash(state, 100 + i, 100 + i, true, () => 0.4);
  }
  assert.ok(state.droplets.length <= MAX_ACTIVE_DROPLETS);
  assert.ok(state.ripples.length <= MAX_ACTIVE_RIPPLES);
  assert.ok(state.flashes.length <= MAX_ACTIVE_FLASHES);
});
