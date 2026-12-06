import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSavingsPercent,
  computeTargetDimensions,
  estimateDataUrlBytes,
  formatFileSizeLabel,
  SLIP_COMPRESS_PRESET,
} from './imageCompress';

test('computeTargetDimensions shrinks tall portrait bank slips while preserving aspect ratio and never upscales', () => {
  // Typical iPhone screenshot bank slip (1170 x 2532)
  const tall = computeTargetDimensions(
    1170,
    2532,
    SLIP_COMPRESS_PRESET.maxWidth,
    SLIP_COMPRESS_PRESET.maxHeight,
  );
  assert.ok(tall.width <= SLIP_COMPRESS_PRESET.maxWidth);
  assert.ok(tall.height <= SLIP_COMPRESS_PRESET.maxHeight);
  assert.equal(tall.height, SLIP_COMPRESS_PRESET.maxHeight);
  assert.equal(tall.width, Math.round(1170 * (SLIP_COMPRESS_PRESET.maxHeight / 2532)));

  // Standard 4:3 portrait photo (1500 x 2000)
  const standard = computeTargetDimensions(
    1500,
    2000,
    SLIP_COMPRESS_PRESET.maxWidth,
    SLIP_COMPRESS_PRESET.maxHeight,
  );
  assert.equal(standard.width, SLIP_COMPRESS_PRESET.maxWidth);
  assert.equal(standard.height, 960);

  // Small image should NOT be upscaled
  const small = computeTargetDimensions(
    420,
    600,
    SLIP_COMPRESS_PRESET.maxWidth,
    SLIP_COMPRESS_PRESET.maxHeight,
  );
  assert.deepEqual(small, { width: 420, height: 600 });
});

test('estimateDataUrlBytes and computeSavingsPercent accurately calculate compressed payload size', () => {
  // "Hello!" in base64 is "SGVsbG8h" (8 chars = 6 bytes)
  assert.equal(estimateDataUrlBytes('data:image/webp;base64,SGVsbG8h'), 6);
  // "Hi" in base64 is "SGk=" (4 chars with 1 pad = 2 bytes)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,SGk='), 2);
  assert.equal(estimateDataUrlBytes('invalid'), 0);

  assert.equal(computeSavingsPercent(500_000, 50_000), 90);
  assert.equal(computeSavingsPercent(50_000, 60_000), 0);
  assert.equal(formatFileSizeLabel(48 * 1024), '48 KB');
  assert.equal(formatFileSizeLabel(1.5 * 1024 * 1024), '1.5 MB');
});
