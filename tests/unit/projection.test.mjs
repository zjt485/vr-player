import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyImageCalibration,
  computeSourceUv,
  getEyeRect,
  projectDirectionToEye,
  sourceUvFromEyeUv,
  wrap01,
} from '../../js/projection.js';
import { getCameraRay } from '../../js/camera.js';

const close = (actual, expected, epsilon = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`);
};

function baseState(overrides = {}) {
  return {
    aspect: 16 / 9,
    sourceWidth: 1024,
    sourceHeight: 512,
    projection: 'vr180',
    layout: 'sbs-lr',
    eye: 'left',
    viewMode: 'rectilinear',
    hfov: 90,
    yaw: 0,
    pitch: 0,
    roll: 0,
    lensFov: 180,
    lensCenterX: 0.5,
    lensCenterY: 0.5,
    lensRadius: 1,
    offsetX: 0,
    offsetY: 0,
    imageRotation: 0,
    vr180Limit: false,
    ...overrides,
  };
}

test('unrotated center hits eye (0.5, 0.5); LR eyes hit whole-image (0.25, 0.5) and (0.75, 0.5)', () => {
  const left = computeSourceUv(0, 0, baseState());
  assert.equal(left.valid, true);
  close(left.eyeU, 0.5);
  close(left.eyeV, 0.5);
  close(left.u, 0.25);
  close(left.v, 0.5);
  const right = computeSourceUv(0, 0, baseState({ eye: 'right' }));
  assert.equal(right.valid, true);
  close(right.eyeU, 0.5);
  close(right.u, 0.75);
  close(right.v, 0.5);
});

test('VR180: +yaw 45 maps center eye-u to 0.75; +pitch 30 maps eye-v to 1/3', () => {
  const yaw = computeSourceUv(0, 0, baseState({ yaw: 45 }));
  close(yaw.eyeU, 0.75);
  close(yaw.eyeV, 0.5);
  close(yaw.u, 0.375);
  const yawRight = computeSourceUv(0, 0, baseState({ yaw: 45, eye: 'right' }));
  close(yawRight.u, 0.875);
  const pitch = computeSourceUv(0, 0, baseState({ pitch: 30 }));
  close(pitch.eyeU, 0.5);
  close(pitch.eyeV, 1 / 3);
  close(pitch.v, 1 / 3);
});

test('VR360: +yaw 45 maps to u=0.625 and the seam wraps inside the eye', () => {
  const state = baseState({ projection: 'vr360', layout: 'mono', eye: 'left', aspect: 2, sourceWidth: 1024, sourceHeight: 512 });
  const yaw = computeSourceUv(0, 0, { ...state, yaw: 45 });
  assert.equal(yaw.valid, true);
  close(yaw.eyeU, 0.625);
  close(yaw.u, 0.625);
  const seam = computeSourceUv(0, 0, { ...state, yaw: 180 });
  assert.equal(seam.valid, true);
  assert.ok(Number.isFinite(seam.u) && seam.u >= 0 && seam.u <= 1);
  close(seam.eyeU, 0, 1e-5);
  const leftSeam = computeSourceUv(0, 0, { ...state, yaw: 179.5 });
  const rightSeam = computeSourceUv(0, 0, { ...state, yaw: -179.5 });
  assert.equal(leftSeam.valid, true);
  assert.equal(rightSeam.valid, true);
  assert.ok(leftSeam.u > 0.99 && rightSeam.u < 0.01);
});

test('VR360 seam with SBS layout never samples the other eye', () => {
  const state = baseState({
    projection: 'vr360', layout: 'sbs-lr', eye: 'left', aspect: 2, sourceWidth: 1024, sourceHeight: 512,
  });
  for (const yaw of [179.9, -179.9, 180, 0, 90]) {
    for (const eyeLeft of [true, false]) {
      const result = computeSourceUv(0, 0, { ...state, yaw, eye: eyeLeft ? 'left' : 'right' });
      assert.equal(result.valid, true);
      if (eyeLeft) assert.ok(result.u >= 0 && result.u < 0.5);
      else assert.ok(result.u > 0.5 && result.u <= 1);
    }
  }
});

test('layout rects and reversed eye layouts map correctly', () => {
  assert.deepEqual(getEyeRect('mono', 'left'), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(getEyeRect('sbs-lr', 'left'), { x: 0, y: 0, w: 0.5, h: 1 });
  assert.deepEqual(getEyeRect('sbs-rl', 'left'), { x: 0.5, y: 0, w: 0.5, h: 1 });
  assert.deepEqual(getEyeRect('tb', 'left'), { x: 0, y: 0, w: 1, h: 0.5 });
  assert.deepEqual(getEyeRect('bt', 'right'), { x: 0, y: 0, w: 1, h: 0.5 });
  close(computeSourceUv(0, 0, baseState({ layout: 'sbs-rl', eye: 'left' })).u, 0.75);
  close(computeSourceUv(0, 0, baseState({ layout: 'sbs-rl', eye: 'right' })).u, 0.25);
  close(computeSourceUv(0, 0, baseState({ layout: 'mono', eye: 'left', sourceWidth: 512 })).u, 0.5);
  const tb = baseState({ layout: 'tb', sourceHeight: 1024, sourceWidth: 512, eye: 'left' });
  assert.equal(computeSourceUv(0, 0, tb).v, 0.25);
  assert.equal(computeSourceUv(0, 0, { ...tb, eye: 'right' }).v, 0.75);
  assert.equal(computeSourceUv(0, 0, { ...tb, layout: 'bt', eye: 'left' }).v, 0.75);
  assert.equal(computeSourceUv(0, 0, { ...tb, layout: 'bt', eye: 'right' }).v, 0.25);
});

test('VR180 rejects directions outside the valid hemisphere', () => {
  assert.equal(computeSourceUv(0, 0, baseState({ yaw: 100 })).valid, false);
  assert.equal(computeSourceUv(0, 0, baseState({ yaw: -100 })).valid, false);
  const boundary = computeSourceUv(0, 0, baseState({ yaw: 90 }));
  assert.equal(boundary.valid, true);
  assert.ok(boundary.u <= 0.5);
  assert.ok(boundary.u > 0.49);
  const outsideEdge = computeSourceUv(1, 0, baseState({ yaw: 60 }));
  assert.equal(outsideEdge.valid, false);
});

test('VR180 bilinear sampling stays inside the selected eye for many views', () => {
  const halfTexel = 0.5 / 1024;
  for (const yaw of [-89, -60, -30, 0, 30, 60, 89]) {
    for (const ndcX of [-1, -0.5, 0, 0.5, 1]) {
      for (const eye of ['left', 'right']) {
        const result = computeSourceUv(ndcX, 0.35, baseState({ yaw, eye }));
        if (!result.valid) continue;
        assert.ok(Number.isFinite(result.u) && Number.isFinite(result.v));
        if (eye === 'left') {
          assert.ok(result.u >= 0 && result.u <= 0.5 - halfTexel + 1e-9, `left eye polluted at yaw=${yaw} x=${ndcX}`);
        } else {
          assert.ok(result.u >= 0.5 + halfTexel - 1e-9 && result.u <= 1, `right eye polluted at yaw=${yaw} x=${ndcX}`);
        }
        assert.ok(result.v >= 0.5 / 512 - 1e-9 && result.v <= 1 - 0.5 / 512 + 1e-9);
      }
    }
  }
});

test('half-texel boundaries prevent bilinear taps from crossing eye rectangles', () => {
  const edgeLeft = sourceUvFromEyeUv(1, 1, { x: 0, y: 0, w: 0.5, h: 1 }, 1024, 512);
  assert.ok(edgeLeft.u < 0.5 && edgeLeft.u > 0.5 - 0.001);
  close(edgeLeft.v, 1 - 0.5 / 512, 1e-12);
  const edgeRight = sourceUvFromEyeUv(0, 0, { x: 0.5, y: 0, w: 0.5, h: 1 }, 1024, 512);
  assert.ok(edgeRight.u > 0.5 && edgeRight.u < 0.501);
  close(edgeRight.v, 0.5 / 512, 1e-12);
  assert.ok(wrap01(-0.1) >= 0.9 - 1e-12);
  assert.equal(wrap01(1), 0);
});

test('vertical FOV is derived from horizontal FOV and display aspect', () => {
  const top = computeSourceUv(0, 1, baseState());
  assert.equal(top.valid, true);
  close(top.eyeV, 0.5 - 58.715507 / 360, 2e-5);
});

test('equidistant fisheye: center singularity, half-FOV, eye aspect, radius and calibration', () => {
  const square = baseState({
    projection: 'fisheye', layout: 'mono', eye: 'left', aspect: 1, sourceWidth: 512, sourceHeight: 512,
  });
  const center = computeSourceUv(0, 0, square);
  assert.equal(center.valid, true);
  close(center.u, 0.5);
  close(center.v, 0.5);
  const fortyFive = computeSourceUv(0, 0, { ...square, yaw: 45 });
  assert.equal(fortyFive.valid, true);
  close(fortyFive.eyeU, 0.75);
  close(fortyFive.eyeV, 0.5);
  assert.equal(computeSourceUv(0, 0, { ...square, yaw: 100 }).valid, false);
  assert.equal(computeSourceUv(0, 0, { ...square, lensFov: 120, yaw: 70 }).valid, false);
  assert.equal(computeSourceUv(0, 0, { ...square, lensFov: 120, yaw: 50 }).valid, true);

  const wide = baseState({
    projection: 'fisheye', layout: 'mono', eye: 'left', aspect: 2, sourceWidth: 1024, sourceHeight: 512,
  });
  const wideYaw = computeSourceUv(0, 0, { ...wide, yaw: 45 });
  close(wideYaw.eyeU, 0.625, 1e-7);
  close(wideYaw.eyeV, 0.5, 1e-7);

  const calibrated = computeSourceUv(0, 0, {
    ...square, lensCenterX: 0.4, lensCenterY: 0.45, lensRadius: 0.8, yaw: 45,
  });
  close(calibrated.eyeU, 0.6, 1e-7);
  close(calibrated.eyeV, 0.45, 1e-7);
  assert.equal(computeSourceUv(0, 0, { ...square, lensCenterX: 0.05, yaw: -45 }).valid, false);

  // Center direction explicitly, including the atan-ish singular case.
  const centerDir = projectDirectionToEye([0, 0, -1], { ...square, projection: 'fisheye' }, 1);
  assert.deepEqual(centerDir, { valid: true, u: 0.5, v: 0.5, radial: 0 });

  // Zero is a legal lens-centre coordinate and must not fall back to 0.5.
  const zeroCenterDir = projectDirectionToEye([0, 0, -1], {
    ...square, projection: 'fisheye', lensCenterX: 0, lensCenterY: 0,
  }, 1);
  assert.equal(zeroCenterDir.valid, true);
  assert.equal(zeroCenterDir.u, 0);
  assert.equal(zeroCenterDir.v, 0);
  assert.deepEqual(
    [zeroCenterDir.u, zeroCenterDir.v],
    [0, 0],
  );
});

test('flat projection preserves eye aspect at 1:1 display and letterboxes instead of stretching', () => {
  const state = baseState({ projection: 'flat', layout: 'mono', eye: 'left', sourceWidth: 640, sourceHeight: 360, aspect: 16 / 9 });
  const center = computeSourceUv(0, 0, state);
  close(center.u, 0.5);
  close(center.v, 0.5);
  assert.equal(computeSourceUv(0, 1, state).valid, true);
  assert.equal(computeSourceUv(1, 0, state).valid, true);
  const squished = { ...state, aspect: 1 };
  assert.equal(computeSourceUv(0, 1, squished).valid, false);
  assert.equal(computeSourceUv(0, 0.5, squished).valid, true);
  assert.equal(computeSourceUv(1, 0, squished).valid, true);
});

test('raw comparison preserves eye aspect, ignores camera, and differs from optical views', () => {
  const raw0 = computeSourceUv(0.3, 0.2, baseState({ viewMode: 'raw', yaw: 0 }));
  const raw30 = computeSourceUv(0.3, 0.2, baseState({ viewMode: 'raw', yaw: 30, pitch: 25, hfov: 112 }));
  assert.equal(raw0.valid, true);
  assert.deepEqual(raw30, raw0);
  assert.equal(computeSourceUv(0.95, 0.95, baseState({ viewMode: 'raw' })).valid, false);
  const rect = computeSourceUv(0.3, 0.2, baseState({ yaw: 20 }));
  const cyl = computeSourceUv(0.3, 0.2, baseState({ yaw: 20, viewMode: 'cylindrical' }));
  const raw = computeSourceUv(0.3, 0.2, baseState({ yaw: 20, viewMode: 'raw' }));
  assert.equal(rect.valid && cyl.valid && raw.valid, true);
  assert.ok(Math.hypot(rect.u - cyl.u, rect.v - cyl.v) > 1e-3);
  assert.ok(Math.hypot(rect.u - raw.u, rect.v - raw.v) > 1e-3);
});

test('offset and image rotation apply to calibration without NaN', () => {
  const base = computeSourceUv(0, 0, baseState({ yaw: 20 }));
  const shifted = computeSourceUv(0, 0, baseState({ yaw: 20, offsetX: 0.05, offsetY: 0.05 }));
  close(shifted.u, base.u - 0.025, 1e-7);
  close(shifted.v, base.v + 0.05, 1e-7);
  const rotated = computeSourceUv(0.25, -0.15, baseState({ yaw: 20, imageRotation: 30 }));
  const unrotated = computeSourceUv(0.25, -0.15, baseState({ yaw: 20 }));
  assert.equal(rotated.valid, true);
  assert.ok(Math.hypot(rotated.u - unrotated.u, rotated.v - unrotated.v) > 1e-3);
  const calibrated = applyImageCalibration(0.5, 0.5, baseState(), 1);
  close(calibrated.u, 0.5);
  close(calibrated.v, 0.5);
});

test('projection of explicit directions: poles and full 360 remain finite', () => {
  const lonlat = getCameraRay(0, 0, { aspect: 16 / 9, hfov: 90, pitch: 90 });
  assert.ok(lonlat.every(Number.isFinite));
  const state = baseState({ projection: 'vr360', layout: 'mono', aspect: 2, sourceWidth: 1024, sourceHeight: 512, pitch: 89 });
  const top = computeSourceUv(0, 1, state);
  assert.equal(top.valid, true);
  assert.ok(Number.isFinite(top.u) && Number.isFinite(top.v));
});
