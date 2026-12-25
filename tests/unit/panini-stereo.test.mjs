import test from 'node:test';
import assert from 'node:assert/strict';
import {
  directionToLonLat,
  getCameraRay,
  getLocalViewRay,
  inverseOutputProjection,
  maxHfovForViewMode,
  normalizeView,
  verticalFovDegrees,
} from '../../js/camera.js';
import { computeSourceUv, computeViewportCoverage } from '../../js/projection.js';
import { DEG2RAD, RAD2DEG } from '../../js/config.js';

const close = (a, b, eps = 1e-6) => {
  assert.ok(Math.abs(a - b) <= eps, `expected ${a} within ${eps} of ${b}`);
};

function jacobianAnisotropy(fn, nx, ny, aspect) {
  const eps = 1e-4;
  const rxp = fn(nx + eps, ny);
  const rxm = fn(nx - eps, ny);
  const ryp = fn(nx, ny + eps);
  const rym = fn(nx, ny - eps);
  const dx = [0, 1, 2].map((i) => (rxp[i] - rxm[i]) / (2 * eps * aspect));
  const dy = [0, 1, 2].map((i) => (ryp[i] - rym[i]) / (2 * eps));
  const g11 = dx[0] * dx[0] + dx[1] * dx[1] + dx[2] * dx[2];
  const g22 = dy[0] * dy[0] + dy[1] * dy[1] + dy[2] * dy[2];
  const g12 = dx[0] * dy[0] + dx[1] * dy[1] + dx[2] * dy[2];
  const tr = g11 + g22;
  const det = Math.max(0, g11 * g22 - g12 * g12);
  const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = Math.sqrt(tr / 2 + disc);
  const l2 = Math.sqrt(Math.max(1e-12, tr / 2 - disc));
  return { aniso: l1 / l2, areaInv: Math.sqrt(det) };
}

test('General Panini with d=0 matches Rectilinear exactly across screen', () => {
  const aspect = 16 / 9;
  for (const [nx, ny] of [[0, 0], [0.5, 0], [0.9, 0.7], [-0.6, -0.4]]) {
    const r = getLocalViewRay(nx, ny, aspect, 110, 'rectilinear');
    const p = getLocalViewRay(nx, ny, aspect, 110, 'panini', { paniniD: 0, paniniSqueeze: 0 });
    for (let i = 0; i < 3; i += 1) close(p[i], r[i], 1e-10);
  }
  close(verticalFovDegrees(110, aspect, 'panini', { paniniD: 0 }), verticalFovDegrees(110, aspect, 'rectilinear'), 1e-9);
});

test('General Panini d=1 hits exact H/V FOV, keeps verticals straight, and eliminates horizon stretch', () => {
  const aspect = 16 / 9;
  const hfov = 120;
  // Right edge hits exact half-HFOV = 60 deg.
  const right = getLocalViewRay(1, 0, aspect, hfov, 'panini', { paniniD: 1, paniniSqueeze: 0 });
  close(directionToLonLat(right).lon * RAD2DEG, 60, 1e-8);
  // Top center hits exact half-VFOV.
  const vfov = verticalFovDegrees(hfov, aspect, 'panini', { paniniD: 1 });
  const top = getLocalViewRay(0, 1, aspect, hfov, 'panini', { paniniD: 1, paniniSqueeze: 0 });
  close(directionToLonLat(top).lat * RAD2DEG, vfov / 2, 1e-8);

  // Vertical straight lines: constant ndcX => constant azimuth lon for all ndcY.
  const lon0 = directionToLonLat(getLocalViewRay(0.75, 0, aspect, hfov, 'panini', { paniniD: 1 })).lon;
  const lonUp = directionToLonLat(getLocalViewRay(0.75, 0.8, aspect, hfov, 'panini', { paniniD: 1 })).lon;
  const lonDn = directionToLonLat(getLocalViewRay(0.75, -0.8, aspect, hfov, 'panini', { paniniD: 1 })).lon;
  close(lonUp, lon0, 1e-9);
  close(lonDn, lon0, 1e-9);

  // Conformal along horizon (anisotropy == 1.0) vs severe Rectilinear stretch (> 1.8 at 90%).
  const panFn = (x, y) => getLocalViewRay(x, y, aspect, hfov, 'panini', { paniniD: 1, paniniSqueeze: 0 });
  const rectFn = (x, y) => getLocalViewRay(x, y, aspect, hfov, 'rectilinear');
  for (const x of [0, 0.5, 0.75, 0.9]) {
    close(jacobianAnisotropy(panFn, x, 0, aspect).aniso, 1, 1e-4);
  }
  assert.ok(jacobianAnisotropy(rectFn, 0.9, 0, aspect).aniso > 1.8);
  // Panini vertical squeeze reduces corner anisotropy.
  const cornerPure = jacobianAnisotropy(panFn, 0.75, 0.6, aspect).aniso;
  const panSqFn = (x, y) => getLocalViewRay(x, y, aspect, hfov, 'panini', { paniniD: 1, paniniSqueeze: 0.35 });
  const cornerSq = jacobianAnisotropy(panSqFn, 0.75, 0.6, aspect).aniso;
  assert.ok(cornerSq < cornerPure, `vertical squeeze should reduce corner aniso: ${cornerSq} vs ${cornerPure}`);
});

test('General Panini handles d > 1 domain boundary without NaN or folding', () => {
  // For d = 2, max half-FOV is acos(-0.5) = 120 deg -> hfov up to 165 deg stays strictly inside domain.
  for (const x of [-1, -0.5, 0, 0.5, 1]) {
    const res = inverseOutputProjection(x, 0.5, 16 / 9, 160, 'panini', { paniniD: 2, paniniSqueeze: 0.2 });
    assert.equal(res.valid, true);
    assert.ok(res.ray.every(Number.isFinite));
  }
  // Outside domain (e.g. ndcX = 5 with d = 2) cleanly reports invalid rather than NaN.
  const outside = inverseOutputProjection(5, 0, 16 / 9, 160, 'panini', { paniniD: 2, paniniSqueeze: 0 });
  assert.equal(outside.valid, false);
});

test('Stereographic projection is conformal everywhere (center, edges, and corners) with exact FOV', () => {
  const aspect = 4 / 3;
  const hfov = 110;
  const right = getLocalViewRay(1, 0, aspect, hfov, 'stereographic');
  close(directionToLonLat(right).lon * RAD2DEG, 55, 1e-8);
  const vfov = verticalFovDegrees(hfov, aspect, 'stereographic');
  const top = getLocalViewRay(0, 1, aspect, hfov, 'stereographic');
  close(directionToLonLat(top).lat * RAD2DEG, vfov / 2, 1e-8);

  const stereoFn = (x, y) => getLocalViewRay(x, y, aspect, hfov, 'stereographic');
  const c0 = jacobianAnisotropy(stereoFn, 0, 0, aspect);
  for (const [x, y] of [[0, 0], [0.5, 0], [0.75, 0], [0.9, 0], [0.75, 0.75], [-0.8, 0.6]]) {
    const m = jacobianAnisotropy(stereoFn, x, y, aspect);
    close(m.aniso, 1.0, 2e-4);
    assert.ok(c0.areaInv / m.areaInv >= 1.0 - 1e-4, 'edge area scale increases gently outward');
  }
});

test('Wide-angle viewing modes allow wider FOV up to 165 while rectilinear stays capped at 130', () => {
  assert.equal(maxHfovForViewMode('rectilinear'), 130);
  assert.equal(maxHfovForViewMode('raw'), 130);
  assert.equal(maxHfovForViewMode('panini'), 165);
  assert.equal(maxHfovForViewMode('stereographic'), 165);
  assert.equal(maxHfovForViewMode('cylindrical'), 165);

  const pView = normalizeView({ viewMode: 'panini', hfov: 145, projection: 'vr180', vr180Limit: false }, 16 / 9);
  assert.equal(pView.hfov, 145);
  const cView = normalizeView({ viewMode: 'cylindrical', hfov: 160, projection: 'vr180', vr180Limit: false }, 1);
  assert.equal(cView.hfov, 160);
  const rView = normalizeView({ viewMode: 'rectilinear', hfov: 160, projection: 'vr180', vr180Limit: false }, 16 / 9);
  assert.equal(rView.hfov, 130);
});

test('computeSourceUv produces distinct, valid VR180 mappings for Panini and Stereographic', () => {
  const base = { aspect: 4 / 3, sourceWidth: 1024, sourceHeight: 512, projection: 'vr180', layout: 'sbs-lr', eye: 'left', hfov: 120 };
  const uvRectMid = computeSourceUv(0.6, 0.0, { ...base, viewMode: 'rectilinear' });
  const uvPanMid = computeSourceUv(0.6, 0.0, { ...base, viewMode: 'panini', paniniD: 1, paniniSqueeze: 0 });
  const uvPanCorner = computeSourceUv(0.85, 0.85, { ...base, viewMode: 'panini', paniniD: 1, paniniSqueeze: 0 });
  const uvStereoCorner = computeSourceUv(0.85, 0.85, { ...base, viewMode: 'stereographic' });
  assert.ok(uvRectMid.valid && uvPanMid.valid && uvPanCorner.valid && uvStereoCorner.valid);
  assert.ok(Math.abs(uvPanMid.eyeU - uvRectMid.eyeU) > 0.025);
  // At corners, Stereographic curves verticals inward while Panini keeps them straight.
  assert.ok(Math.hypot(uvStereoCorner.eyeU - uvPanCorner.eyeU, uvStereoCorner.eyeV - uvPanCorner.eyeV) > 0.02);
});

test('computeViewportCoverage measures higher source coverage for wide Panini/Full-scene vs Rectilinear 90', () => {
  const base = { sourceWidth: 1024, sourceHeight: 512, projection: 'vr180', layout: 'sbs-lr', eye: 'left' };
  const rect90 = computeViewportCoverage({ ...base, aspect: 16 / 9, viewMode: 'rectilinear', hfov: 90 });
  const pan120 = computeViewportCoverage({ ...base, aspect: 16 / 9, viewMode: 'panini', paniniD: 1, hfov: 120 });
  const full155 = computeViewportCoverage({ ...base, aspect: 1, viewMode: 'cylindrical', hfov: 155 });
  assert.ok(pan120.sourceCoverage > rect90.sourceCoverage * 1.4, `Panini 120 coverage ${pan120.sourceCoverage} should exceed Rect90 ${rect90.sourceCoverage}`);
  assert.ok(full155.sourceCoverage > pan120.sourceCoverage, `Full-scene 155 1:1 ${full155.sourceCoverage} should exceed Panini 120 16:9 ${pan120.sourceCoverage}`);
  assert.ok(full155.perimeter.length === 56);
});
