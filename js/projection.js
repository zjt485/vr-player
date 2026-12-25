import { DEG2RAD, RAD2DEG } from './config.js';
import {
  clamp,
  directionToLonLat,
  getCameraRay,
} from './camera.js';

const EPS = 1e-6;

export function wrap01(value) {
  const wrapped = value - Math.floor(value);
  return wrapped === 1 ? 0 : wrapped;
}

export function getEyeRect(layout, eye) {
  switch (layout) {
    case 'sbs-lr':
      return eye === 'right' ? { x: 0.5, y: 0, w: 0.5, h: 1 } : { x: 0, y: 0, w: 0.5, h: 1 };
    case 'sbs-rl':
      return eye === 'right' ? { x: 0, y: 0, w: 0.5, h: 1 } : { x: 0.5, y: 0, w: 0.5, h: 1 };
    case 'tb':
      return eye === 'right' ? { x: 0, y: 0.5, w: 1, h: 0.5 } : { x: 0, y: 0, w: 1, h: 0.5 };
    case 'bt':
      return eye === 'right' ? { x: 0, y: 0, w: 1, h: 0.5 } : { x: 0, y: 0.5, w: 1, h: 0.5 };
    case 'mono':
    default:
      return { x: 0, y: 0, w: 1, h: 1 };
  }
}

export function getEyeAspect(sourceWidth, sourceHeight, rect) {
  return (Math.max(sourceWidth, 1) * rect.w) / (Math.max(sourceHeight, 1) * rect.h);
}

/**
 * Content projection: a direction in the +X right, +Y up, -Z forward
 * world frame -> a position inside the selected eye rectangle.
 */
export function projectDirectionToEye(direction, config, eyeAspect) {
  const [dx, dy, dz] = direction;
  const projection = config.projection;

  if (projection === 'vr180') {
    const { lon, lat } = directionToLonLat(direction);
    if (Math.abs(lon) > Math.PI / 2 + EPS || Math.abs(lat) > Math.PI / 2 + EPS) {
      return { valid: false };
    }
    return {
      valid: true,
      u: 0.5 + lon / Math.PI,
      v: 0.5 - lat / Math.PI,
    };
  }

  if (projection === 'vr360') {
    const { lon, lat } = directionToLonLat(direction);
    return {
      valid: true,
      u: wrap01(0.5 + lon / (2 * Math.PI)),
      v: 0.5 - lat / Math.PI,
    };
  }

  if (projection === 'fisheye') {
    const model = config.lensModel || 'equidistant';
    const rawHalf = clamp(Number(config.lensFov) || 180, 60, 220) * DEG2RAD / 2;
    const halfFov = model === 'orthographic' ? Math.min(rawHalf, Math.PI / 2) : rawHalf;
    const theta = Math.acos(clamp(-dz, -1, 1));
    if (theta > halfFov + EPS) return { valid: false };
    const rawCx = Number(config.lensCenterX);
    const rawCy = Number(config.lensCenterY);
    const rawRadius = Number(config.lensRadius);
    const rawCrop = Number(config.lensCrop);
    const cx = Number.isFinite(rawCx) ? clamp(rawCx, 0, 1) : 0.5;
    const cy = Number.isFinite(rawCy) ? clamp(rawCy, 0, 1) : 0.5;
    const radius = Number.isFinite(rawRadius) ? Math.max(0.05, rawRadius) : 1;
    const crop = Number.isFinite(rawCrop) ? clamp(rawCrop, 0.2, 1) : 1;
    if (theta < 1e-5) return { valid: true, u: cx, v: cy, radial: 0 };
    const sinTheta = Math.sqrt(Math.max(0, 1 - dz * dz));
    let radial;
    if (model === 'equisolid') {
      radial = Math.sin(theta / 2) / Math.max(Math.sin(halfFov / 2), 1e-6);
    } else if (model === 'stereographic') {
      const clampedHalf = Math.min(halfFov, Math.PI * 0.95);
      if (theta > clampedHalf + EPS) return { valid: false };
      radial = Math.tan(theta / 2) / Math.max(Math.tan(clampedHalf / 2), 1e-6);
    } else if (model === 'orthographic') {
      radial = Math.sin(theta) / Math.max(Math.sin(halfFov), 1e-6);
    } else {
      // Equidistant fisheye: r = f * theta
      radial = theta / Math.max(halfFov, 1e-6);
    }
    if (radial > crop + EPS) return { valid: false };
    radial = clamp(radial, 0, 1);
    return {
      valid: true,
      u: cx + 0.5 * radius * radial * (dx / sinTheta) / Math.max(eyeAspect, 1e-6),
      v: cy - 0.5 * radius * radial * (dy / sinTheta),
      radial,
    };
  }

  // Flat content: project onto a fixed virtual plane at z = -1 sized by a
  // 90-degree horizontal reference FOV and contain-fitted to the eye image
  // aspect. The camera FOV (above) changes how much of that fixed plane is
  // visible, so narrowing the FOV really zooms in instead of cancelling out.
  if (dz >= -1e-5) return { valid: false };
  const displayAspect = Math.max(Number(config.aspect) || 1, 1e-6);
  const refTanH = 1; // tan(90 degrees / 2)
  const refTanV = refTanH / displayAspect;
  const planeHalfH = Math.min(refTanV, refTanH / Math.max(eyeAspect, 1e-6));
  const planeHalfW = planeHalfH * eyeAspect;
  const px = dx / -dz;
  const py = dy / -dz;
  return {
    valid: true,
    u: 0.5 + px / (2 * planeHalfW),
    v: 0.5 - py / (2 * planeHalfH),
  };
}

/**
 * Image calibration in eye pixel space. Positive offsetX shifts the image
 * right, positive offsetY shifts it up. Rotation follows the same positive
 * mathematical direction as the Rz roll convention in the shader.
 */
export function applyImageCalibration(u, v, config, eyeAspect) {
  const angle = (Number(config.imageRotation) || 0) * DEG2RAD;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x = (u - 0.5) * eyeAspect;
  const y = v - 0.5;
  const rx = c * x - s * y;
  const ry = s * x + c * y;
  return {
    u: rx / Math.max(eyeAspect, 1e-6) + 0.5 - (Number(config.offsetX) || 0),
    v: ry + 0.5 + (Number(config.offsetY) || 0),
  };
}

export function sourceUvFromEyeUv(eyeU, eyeV, rect, textureWidth, textureHeight) {
  const halfX = 0.5 / Math.max(textureWidth, 1);
  const halfY = 0.5 / Math.max(textureHeight, 1);
  const u = rect.x + clamp(eyeU, 0, 1) * rect.w;
  const v = rect.y + clamp(eyeV, 0, 1) * rect.h;
  return {
    u: clamp(u, rect.x + halfX, rect.x + rect.w - halfX),
    v: clamp(v, rect.y + halfY, rect.y + rect.h - halfY),
  };
}

/**
 * CPU mirror of the fragment shader mapping for cross-checks and tests.
 * ndcX/ndcY: screen NDC with +Y up. sourceWidth/sourceHeight: video pixels.
 */
export function computeSourceUv(ndcX, ndcY, state) {
  const {
    aspect,
    sourceWidth,
    sourceHeight,
  } = state;
  const width = Math.max(sourceWidth || 1, 1);
  const height = Math.max(sourceHeight || 1, 1);
  const rect = getEyeRect(state.layout || 'mono', state.eye || 'left');
  const eyeAspect = getEyeAspect(width, height, rect);

  if (state.viewMode === 'raw') {
    const fitX = Math.min(1, eyeAspect / Math.max(aspect, 1e-6));
    const fitY = Math.min(1, Math.max(aspect, 1e-6) / eyeAspect);
    const eyeU = 0.5 + ndcX / (2 * Math.max(fitX, 1e-6));
    const eyeV = 0.5 - ndcY / (2 * Math.max(fitY, 1e-6));
    if (eyeU < 0 || eyeU > 1 || eyeV < 0 || eyeV > 1) return { valid: false };
    const source = sourceUvFromEyeUv(eyeU, eyeV, rect, width, height);
    return { valid: true, eyeU, eyeV, u: source.u, v: source.v };
  }

  const config = { ...state, aspect };
  // Pipeline: screen NDC -> output projection inverse -> camera pose rotation
  //           -> input lens projection -> calibration -> source texture UV.
  const direction = getCameraRay(ndcX, ndcY, {
    aspect,
    hfov: state.hfov,
    yaw: state.yaw || 0,
    pitch: state.pitch || 0,
    roll: state.roll || 0,
    viewMode: state.viewMode || 'rectilinear',
    paniniD: state.paniniD ?? 1,
    paniniSqueeze: state.paniniSqueeze ?? 0,
  });
  if (!direction) return { valid: false };
  const projected = projectDirectionToEye(direction, config, eyeAspect);
  if (!projected.valid) return { valid: false };
  const calibrated = applyImageCalibration(projected.u, projected.v, config, eyeAspect);
  let eyeU = calibrated.u;
  const eyeV = calibrated.v;
  if (state.projection === 'vr360') {
    eyeU = wrap01(eyeU);
    if (eyeV < 0 || eyeV > 1) return { valid: false };
  } else if (eyeU < 0 || eyeU > 1 || eyeV < 0 || eyeV > 1) {
    return { valid: false };
  }
  const source = sourceUvFromEyeUv(eyeU, eyeV, rect, width, height);
  return { valid: true, eyeU, eyeV, u: source.u, v: source.v };
}

export function projectionLabel(projection) {
  return {
    flat: '平面 Flat',
    vr180: 'VR180',
    vr360: 'VR360',
    fisheye: '等距鱼眼',
  }[projection] || projection;
}

export function layoutLabel(layout) {
  return {
    mono: '单目',
    'sbs-lr': 'SBS LR',
    'sbs-rl': 'SBS RL',
    tb: 'TB',
    bt: 'BT',
  }[layout] || layout;
}

export function fovDegreesToRadians(value) {
  return value * DEG2RAD;
}

export function radiansToFovDegrees(value) {
  return value * RAD2DEG;
}

/**
 * Sample the current viewport's mapped footprint inside the selected eye
 * rectangle (eyeU, eyeV in [0, 1]). Pure CPU math using computeSourceUv();
 * no GPU readback or video pixel traversal.
 */
export function computeViewportCoverage(state, gridSize = 24) {
  const n = Math.max(8, Math.floor(gridSize));
  let validCount = 0;
  const total = n * n;
  let minU = 1;
  let maxU = 0;
  let minV = 1;
  let maxV = 0;
  const cells = new Set();
  const bins = 16;
  for (let iy = 0; iy < n; iy += 1) {
    const ndcY = 1 - ((iy + 0.5) / n) * 2;
    for (let ix = 0; ix < n; ix += 1) {
      const ndcX = ((ix + 0.5) / n) * 2 - 1;
      const sample = computeSourceUv(ndcX, ndcY, state);
      if (!sample.valid) continue;
      validCount += 1;
      const u = clamp(sample.eyeU, 0, 1);
      const v = clamp(sample.eyeV, 0, 1);
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
      const bu = Math.min(bins - 1, Math.floor(u * bins));
      const bv = Math.min(bins - 1, Math.floor(v * bins));
      cells.add(bv * bins + bu);
    }
  }
  const perimeter = [];
  const edgeSteps = 14;
  const pushEdge = (x0, y0, x1, y1) => {
    for (let i = 0; i < edgeSteps; i += 1) {
      const t = i / edgeSteps;
      const sample = computeSourceUv(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, state);
      perimeter.push(sample.valid ? [clamp(sample.eyeU, 0, 1), clamp(sample.eyeV, 0, 1)] : null);
    }
  };
  pushEdge(-1, 1, 1, 1);
  pushEdge(1, 1, 1, -1);
  pushEdge(1, -1, -1, -1);
  pushEdge(-1, -1, -1, 1);
  const center = computeSourceUv(0, 0, state);
  return {
    validFraction: validCount / total,
    blackBorderFraction: 1 - validCount / total,
    sourceCoverage: cells.size / (bins * bins),
    bounds: validCount > 0 ? { minU, maxU, minV, maxV } : null,
    center: center.valid ? [clamp(center.eyeU, 0, 1), clamp(center.eyeV, 0, 1)] : null,
    perimeter,
  };
}
