import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AutoQualityGovernor,
  QUALITY_PROFILES,
  computeOutputSize,
  expectedRenderFps,
  fitAspect,
} from '../../js/performance.js';

test('canvas budget is independent and bounded by mode, DPR, height and pixels', () => {
  const out = computeOutputSize(1920, 1080, 3, 'auto', 2);
  assert.equal(out.effectiveQuality, 'hd');
  assert.ok(out.width <= 2560 && out.height <= 1440);
  assert.ok(out.width * out.height <= QUALITY_PROFILES.hd.maxPixels);
  assert.ok(out.targetDpr <= QUALITY_PROFILES.hd.maxDpr);
  assert.ok(Math.abs(out.width / out.height - 16 / 9) < 0.002);
  const smooth = computeOutputSize(393, 852, 3, 'smooth');
  assert.ok(smooth.height <= 720);
  assert.equal(smooth.targetDpr, 1);
  const ultra = computeOutputSize(1280, 720, 4, 'ultra');
  assert.ok(ultra.targetDpr <= 3);
  assert.ok(ultra.height <= 2160);
  const tiny = computeOutputSize(100, 100, 1, 'hd');
  assert.equal(tiny.width, 100);
  assert.equal(tiny.height, 100);
});

test('fitAspect contains the requested ratio without overflow', () => {
  const wide = fitAspect(1920, 1080, 21 / 9);
  assert.ok(wide.width <= 1920 && wide.height <= 1080);
  assert.ok(Math.abs(wide.width / wide.height - 21 / 9) < 0.003);
  const tall = fitAspect(1280, 720, 9 / 16);
  assert.ok(tall.width <= 1280 && tall.height <= 720);
  assert.ok(tall.height > tall.width);
  const same = fitAspect(1280, 720, 16 / 9);
  assert.equal(same.width, 1280);
  assert.equal(same.height, 720);
});

test('expected render FPS accounts for playback rate and caps at the 60Hz baseline', () => {
  assert.equal(expectedRenderFps(30, 0.5, 60), 15);
  assert.equal(expectedRenderFps(30, 0.75, 60), 22.5);
  assert.equal(expectedRenderFps(30, 1, 60), 30);
  assert.equal(expectedRenderFps(30, 2, 60), 60);
  assert.equal(expectedRenderFps(60, 2, 60), 60);
  assert.equal(expectedRenderFps(0, 2, 60), 0);
  assert.equal(expectedRenderFps(30, Number.NaN, 60), 30);
  assert.equal(expectedRenderFps(24, 0.5, 60), 12);
});

test('auto governor lowers only after two bad windows and then cools down', () => {
  const governor = new AutoQualityGovernor(2);
  const bad = { fps: 20, expectedFps: 30, cpuMs: 3, droppedDelta: 0 };
  assert.deepEqual(governor.observe(bad), { step: 2, changed: false, direction: null });
  assert.deepEqual(governor.observe(bad), { step: 1, changed: true, direction: 'down' });
  for (let i = 0; i < 4; i += 1) {
    assert.deepEqual(governor.observe(bad), { step: 1, changed: false, direction: null });
  }
  assert.equal(governor.observe(bad).changed, false);
  assert.equal(governor.observe(bad).step, 0);
});

test('auto governor raises only after five healthy windows and cooldown', () => {
  const governor = new AutoQualityGovernor(1, { upAfter: 5, cooldownWindows: 2 });
  const good = { fps: 30, expectedFps: 30, cpuMs: 3, droppedDelta: 0 };
  for (let i = 0; i < 4; i += 1) assert.equal(governor.observe(good).changed, false);
  assert.deepEqual(governor.observe(good), { step: 2, changed: true, direction: 'up' });
  assert.equal(governor.observe(good).changed, false);
  assert.equal(governor.observe(good).changed, false);
  for (let i = 0; i < 5; i += 1) governor.observe(good);
  assert.equal(governor.step, 3);
});

test('hysteresis ignores neutral windows, unavailable fps and dropped frames', () => {
  const governor = new AutoQualityGovernor(1, { upAfter: 3, downAfter: 2 });
  const good = { fps: 30, expectedFps: 30, cpuMs: 2, droppedDelta: 0 };
  const neutral = { fps: 27, expectedFps: 30, cpuMs: 2, droppedDelta: 0 };
  governor.observe(good);
  governor.observe(good);
  governor.observe(neutral);
  assert.equal(governor.goodStreak, 0);
  assert.equal(governor.observe({ ...good, expectedFps: 0 }).changed, false);
  assert.equal(governor.observe({ ...good, droppedDelta: 2 }).changed, false);
  assert.equal(governor.observe(good).step, 1);
  // Step cannot move below min.
  for (let i = 0; i < 8; i += 1) governor.observe({ fps: 12, expectedFps: 30, cpuMs: 1, droppedDelta: 0 });
  assert.equal(governor.step, 0);
});

test('CPU submit spikes participate in lowering, but large CPU cost never counts as healthy', () => {
  const governor = new AutoQualityGovernor(2, { downAfter: 2, upAfter: 2, cooldownWindows: 0 });
  const spike = { fps: 30, expectedFps: 30, cpuMs: 20, droppedDelta: 0 };
  governor.observe(spike);
  const result = governor.observe(spike);
  assert.equal(result.changed, true);
  assert.equal(result.direction, 'down');
  assert.equal(governor.step, 1);
  governor.observe(spike);
  governor.observe(spike);
  assert.equal(governor.step, 0);
});

test('auto governor treats decode and source-upload limits as neutral, not output-quality signals', () => {
  const governor = new AutoQualityGovernor(2, { downAfter: 2, upAfter: 2, cooldownWindows: 0 });
  const decodeLimited = { fps: 10, expectedFps: 30, cpuMs: 1, droppedDelta: 3 };
  governor.observe(decodeLimited);
  governor.observe(decodeLimited);
  assert.equal(governor.step, 2);
  assert.equal(governor.badStreak, 0);
  const uploadLimited = { fps: 30, expectedFps: 30, cpuMs: 1, droppedDelta: 0, uploadMs: 20 };
  governor.observe(uploadLimited);
  governor.observe(uploadLimited);
  assert.equal(governor.step, 2);
  assert.equal(governor.goodStreak, 0);
  const outputLimited = { fps: 10, expectedFps: 30, cpuMs: 1, droppedDelta: 0, uploadMs: 0.5 };
  governor.observe(outputLimited);
  assert.equal(governor.observe(outputLimited).direction, 'down');
});
