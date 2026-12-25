import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDirectionToEye } from '../../js/projection.js';
import { analyzeEyeBorder } from '../../js/calibration.js';
import { DEG2RAD } from '../../js/config.js';

const close = (a, b, eps = 1e-6) => {
  assert.ok(Math.abs(a - b) <= eps, `expected ${a} within ${eps} of ${b}`);
};

test('Four fisheye lens models follow distinct optical r(theta) curves and match at center/rim', () => {
  const theta = 45 * DEG2RAD; // half of 90 deg half-FOV (lensFov = 180)
  const dir = [Math.sin(theta), 0, -Math.cos(theta)];
  const base = { projection: 'fisheye', lensFov: 180, lensCenterX: 0.5, lensCenterY: 0.5, lensRadius: 1, lensCrop: 1 };

  const eq = projectDirectionToEye(dir, { ...base, lensModel: 'equidistant' }, 1);
  const solid = projectDirectionToEye(dir, { ...base, lensModel: 'equisolid' }, 1);
  const stereo = projectDirectionToEye(dir, { ...base, lensModel: 'stereographic' }, 1);
  const ortho = projectDirectionToEye(dir, { ...base, lensModel: 'orthographic' }, 1);

  close(eq.radial, 0.5, 1e-6);
  close(solid.radial, Math.sin(theta / 2) / Math.sin(Math.PI / 4), 1e-6);
  close(stereo.radial, Math.tan(theta / 2) / Math.tan(Math.PI / 4), 1e-6);
  close(ortho.radial, Math.sin(theta) / Math.sin(Math.PI / 2), 1e-6);

  // Ordering at theta = 45 deg for 180 deg fisheye: stereo < equidistant < equisolid < orthographic.
  assert.ok(stereo.radial < eq.radial && eq.radial < solid.radial && solid.radial < ortho.radial);

  // Orthographic rejects angles > 90 deg even if lensFov > 180.
  const behind = [Math.sin(100 * DEG2RAD), 0, -Math.cos(100 * DEG2RAD)];
  assert.equal(projectDirectionToEye(behind, { ...base, lensFov: 210, lensModel: 'orthographic' }, 1).valid, false);
  assert.equal(projectDirectionToEye(behind, { ...base, lensFov: 210, lensModel: 'equidistant' }, 1).valid, true);

  // Effective crop mask rejects rays outside lensCrop.
  assert.equal(projectDirectionToEye(dir, { ...base, lensModel: 'equidistant', lensCrop: 0.4 }, 1).valid, false);
  assert.equal(projectDirectionToEye(dir, { ...base, lensModel: 'equidistant', lensCrop: 0.6 }, 1).valid, true);
});

test('analyzeEyeBorder estimates off-center circular fisheye region and warns dark borders do not prove lens model', () => {
  const w = 160;
  const h = 80;
  const rgba = new Uint8Array(w * h * 4);
  // Left eye (x in 0..80, y in 0..80): bright circle centered at (0.45, 0.55), radius = 0.78 * (h/2)
  const cxPx = 0.45 * 80;
  const cyPx = 0.55 * 80;
  const radPx = 0.78 * 40;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < 80; x += 1) {
      const dist = Math.hypot(x + 0.5 - cxPx, y + 0.5 - cyPx);
      const val = dist <= radPx ? 200 : 4;
      const idx = (y * w + x) * 4;
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  const est = analyzeEyeBorder(rgba, w, h, { x: 0, y: 0, w: 0.5, h: 1 });
  assert.equal(est.ok, true);
  assert.equal(est.hasDarkBorder, true);
  assert.ok(Math.abs(est.lensCenterX - 0.45) < 0.04, `cx=${est.lensCenterX}`);
  assert.ok(Math.abs(est.lensCenterY - 0.55) < 0.04, `cy=${est.lensCenterY}`);
  assert.ok(Math.abs(est.lensRadius - 0.78) < 0.06, `radius=${est.lensRadius}`);
  assert.ok(est.confidence >= 0.65, `confidence=${est.confidence}`);
  assert.match(est.note, /不能单独证明镜头光学模型/);
});
