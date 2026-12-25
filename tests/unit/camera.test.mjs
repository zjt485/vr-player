import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVr180Limit,
  directionToLonLat,
  getCameraRay,
  getLocalViewRay,
  normalizeView,
  normalizeYaw,
  rotateViewDirection,
  verticalFovDegrees,
} from '../../js/camera.js';
import { DEG2RAD, RAD2DEG } from '../../js/config.js';

const close = (actual, expected, epsilon = 1e-7) => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`);
};

test('forward convention: +X right, +Y up, forward -Z', () => {
  const center = getCameraRay(0, 0, { aspect: 16 / 9, hfov: 90 });
  assert.deepEqual(center.map((n) => Math.round(n)), [0, 0, -1]);
  const right = getCameraRay(1, 0, { aspect: 16 / 9, hfov: 90 });
  assert.ok(right[0] > 0);
  const up = getCameraRay(0, 1, { aspect: 16 / 9, hfov: 90 });
  assert.ok(up[1] > 0);
});

test('positive yaw looks right and positive pitch looks up', () => {
  const yawed = getCameraRay(0, 0, { aspect: 16 / 9, hfov: 90, yaw: 45 });
  close(yawed[0], Math.SQRT1_2, 1e-9);
  close(yawed[2], -Math.SQRT1_2, 1e-9);
  close(directionToLonLat(yawed).lon * RAD2DEG, 45, 1e-8);
  const pitched = getCameraRay(0, 0, { aspect: 16 / 9, hfov: 90, pitch: 30 });
  close(pitched[1], 0.5, 1e-9);
  close(directionToLonLat(pitched).lat * RAD2DEG, 30, 1e-8);
});

test('rotation composition is Ry(-yaw) * Rx(pitch) * Rz(roll)', () => {
  const angles = { yaw: 0.4, pitch: 0.25, roll: -0.3 };
  const local = [0.3, -0.6, -0.8];
  const actual = rotateViewDirection(local, angles);
  // Explicit application: roll first, then pitch, then yaw (all column vectors).
  const cr = Math.cos(angles.roll);
  const sr = Math.sin(angles.roll);
  const cp = Math.cos(angles.pitch);
  const sp = Math.sin(angles.pitch);
  const cy = Math.cos(angles.yaw);
  const sy = Math.sin(angles.yaw);
  const rolled = [cr * local[0] - sr * local[1], sr * local[0] + cr * local[1], local[2]];
  const pitched = [rolled[0], cp * rolled[1] - sp * rolled[2], sp * rolled[1] + cp * rolled[2]];
  const expected = [cy * pitched[0] - sy * pitched[2], pitched[1], sy * pitched[0] + cy * pitched[2]];
  actual.forEach((value, index) => close(value, expected[index], 1e-12));
  const rolledUp = rotateViewDirection([0, 1, 0], { roll: Math.PI / 2 });
  close(rolledUp[0], -1, 1e-12);
  close(rolledUp[1], 0, 1e-12);
});

test('16:9 with 90 degree horizontal FOV has 58.72 degree vertical FOV', () => {
  const vertical = verticalFovDegrees(90, 16 / 9);
  close(vertical, 58.715507, 1e-5);
  const top = getCameraRay(0, 1, { aspect: 16 / 9, hfov: 90 });
  close(directionToLonLat(top).lat * RAD2DEG, vertical / 2, 1e-9);
});

test('cylindrical vertical FOV and VR180 pitch limit use the linear-angle height', () => {
  const expected = 2 * Math.atan((45 * DEG2RAD) / (16 / 9)) * RAD2DEG;
  close(verticalFovDegrees(90, 16 / 9, 'cylindrical'), expected, 1e-9);
  const top = getCameraRay(0, 1, { aspect: 16 / 9, hfov: 90, viewMode: 'cylindrical' });
  close(directionToLonLat(top).lat * RAD2DEG, expected / 2, 1e-9);
  const limited = applyVr180Limit({
    projection: 'vr180', vr180Limit: true, hfov: 130, viewMode: 'cylindrical',
    yaw: 25, pitch: 90, roll: 0,
  }, 16 / 9);
  const maxPitch = 90 - Math.atan((65 * DEG2RAD) / (16 / 9)) * RAD2DEG;
  close(limited.pitch, maxPitch, 1e-9);
});

test('cylindrical low-distortion view differs from rectilinear at off-center pixels', () => {
  const rect = getLocalViewRay(0.5, 0.3, 16 / 9, 90, 'rectilinear');
  const cyl = getLocalViewRay(0.5, 0.3, 16 / 9, 90, 'cylindrical');
  const rectLon = Math.atan2(rect[0], -rect[2]) * RAD2DEG;
  const cylLon = Math.atan2(cyl[0], -cyl[2]) * RAD2DEG;
  close(cylLon, 22.5, 1e-9);
  assert.notEqual(rectLon, cylLon);
  close(rectLon, Math.atan(0.5) * RAD2DEG, 1e-7);
});

test('direction lon/lat is finite at the poles and behind directions', () => {
  const north = directionToLonLat([0, 1, 0]);
  assert.equal(Number.isFinite(north.lon), true);
  close(north.lat, Math.PI / 2);
  const south = directionToLonLat([0, -1, 0]);
  close(south.lat, -Math.PI / 2);
  const behind = directionToLonLat([0, 0, 1]);
  close(Math.abs(behind.lon), Math.PI);
});

test('normalizeYaw and normalizeView enforce documented ranges', () => {
  close(normalizeYaw(190), -170, 1e-12);
  close(normalizeYaw(-190), 170, 1e-12);
  assert.equal(normalizeYaw(180), 180);
  const view = normalizeView({ hfov: 500, yaw: 540, pitch: -120, roll: 725, projection: 'vr180', vr180Limit: false }, 16 / 9);
  assert.equal(view.hfov, 130);
  assert.equal(view.pitch, -90);
  close(view.yaw, 180, 1e-12);
  close(view.roll, 5, 1e-12);
});

test('VR180 boundary limit clamps the principal half-FOV fan, not roll', () => {
  const view = {
    projection: 'vr180',
    vr180Limit: true,
    hfov: 90,
    yaw: 120,
    pitch: 85,
    roll: 17,
  };
  const limited = applyVr180Limit(view, 16 / 9);
  close(limited.yaw, 45, 1e-9);
  const maxPitch = 90 - Math.atan(Math.tan(Math.PI / 4) / (16 / 9)) * RAD2DEG;
  close(limited.pitch, maxPitch, 1e-9);
  assert.equal(limited.roll, 17);
  assert.equal(applyVr180Limit({ ...view, vr180Limit: false }, 16 / 9).yaw, 120);
  assert.equal(applyVr180Limit({ ...view, projection: 'vr360' }, 16 / 9).yaw, 120);
});

test('60 degree limit with portrait aspect remains finite', () => {
  const limited = applyVr180Limit({
    projection: 'vr180', vr180Limit: true, hfov: 130, yaw: -179, pitch: 90, roll: 0,
  }, 9 / 16);
  assert.ok(Number.isFinite(limited.yaw) && Number.isFinite(limited.pitch));
  assert.ok(Math.abs(limited.yaw) <= 25);
});
