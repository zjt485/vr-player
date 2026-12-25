import { DEG2RAD, RAD2DEG } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function normalizeYaw(deg) {
  let yaw = ((deg + 180) % 360 + 360) % 360 - 180;
  if (yaw === -180) yaw = 180;
  return yaw;
}

/**
 * View rotation is R = Ry(-yaw) * Rx(pitch) * Rz(roll), applied to a
 * view-space column vector. The angles passed here are in radians.
 * With +X right, +Y up, and forward = (0, 0, -1), positive yaw looks right
 * and positive pitch looks up.
 */
export function rotateViewDirection(direction, { yaw = 0, pitch = 0, roll = 0 } = {}) {
  const [x, y, z] = direction;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  // Rz(roll)
  const x1 = cr * x - sr * y;
  const y1 = sr * x + cr * y;
  const z1 = z;
  // Rx(pitch)
  const y2 = cp * y1 - sp * z1;
  const z2 = sp * y1 + cp * z1;
  // Ry(-yaw)
  return [cy * x1 - sy * z2, y2, sy * x1 + cy * z2];
}

export function normalizeDirection(direction) {
  const [x, y, z] = direction;
  const length = Math.hypot(x, y, z);
  if (length < 1e-12) return [0, 0, -1];
  return [x / length, y / length, z / length];
}

export function maxHfovForViewMode(viewMode = 'rectilinear') {
  if (viewMode === 'panini' || viewMode === 'stereographic' || viewMode === 'cylindrical') {
    return 165;
  }
  return 130;
}

function safePaniniHalfFov(halfHfov, d) {
  const maxHalf = d > 1 ? Math.acos(-1 / d) - 0.01 : Math.PI - 0.02;
  return clamp(halfHfov, 0.001, Math.min(Math.PI - 0.02, maxHalf));
}

/**
 * Output viewing projection inverse transform:
 *   screen NDC (x right, y up) -> camera-space unit ray (or invalid outside domain).
 *
 * Supported output projections (all independent of input lens model):
 * - rectilinear:   u = x * tan(h), v = y * tan(h) / aspect, ray = normalize(u, v, -1)
 * - cylindrical:   angle = x * h, ray = normalize(sin(angle), y * h / aspect, -cos(angle))
 * - panini:        General Panini (Sharpless/Postle) with compression d in [0, 2]
 *                  and optional vertical correction squeeze in [0, 1].
 *                  d=0 equals rectilinear; d=1 is classic conformal-horizon Panini.
 * - stereographic: Conformal spherical stereographic projection,
 *                  u = x * 2*tan(h/2), v = y * 2*tan(h/2) / aspect.
 */
export function inverseOutputProjection(
  ndcX, ndcY, aspect, hfovDeg, viewMode = 'rectilinear',
  { paniniD = 1, paniniSqueeze = 0 } = {},
) {
  const safeAspect = Math.max(Number(aspect) || 1, 1e-6);
  const halfHfov = clamp(Number(hfovDeg) || 90, 0.1, 179.8) * DEG2RAD / 2;

  if (viewMode === 'cylindrical') {
    const angle = ndcX * halfHfov;
    return {
      valid: true,
      ray: normalizeDirection([
        Math.sin(angle), ndcY * halfHfov / safeAspect, -Math.cos(angle),
      ]),
    };
  }

  if (viewMode === 'panini') {
    const d = clamp(Number.isFinite(Number(paniniD)) ? Number(paniniD) : 1, 0, 2);
    const squeeze = clamp(Number.isFinite(Number(paniniSqueeze)) ? Number(paniniSqueeze) : 0, 0, 1);
    const h = safePaniniHalfFov(halfHfov, d);
    const uEdge = (d + 1) * Math.sin(h) / (d + Math.cos(h));
    const u = ndcX * uEdge;
    const v = ndcY * uEdge / safeAspect;
    const k = u / (d + 1);
    const k2 = k * k;
    const disc = 1 + k2 * (1 - d * d);
    if (!(disc >= 0)) return { valid: false, ray: null };
    const sqrtDisc = Math.sqrt(disc);
    const cosLon = (-k2 * d + sqrtDisc) / (k2 + 1);
    const sinLon = k * (d + cosLon);
    const denom = Math.max(d + cosLon, 1e-6);
    const S = (d + 1) / denom;
    const vScale = S * (1 - squeeze) + squeeze;
    const tanLat = v / Math.max(vScale, 1e-6);
    return {
      valid: true,
      ray: normalizeDirection([sinLon, tanLat, -cosLon]),
    };
  }

  if (viewMode === 'stereographic') {
    const h = clamp(halfHfov, 0.001, Math.PI * 0.495);
    const tanQuarter = Math.tan(h / 2);
    const p = ndcX * tanQuarter;
    const q = ndcY * tanQuarter / safeAspect;
    const s2 = p * p + q * q;
    const inv = 1 / (1 + s2);
    return {
      valid: true,
      ray: normalizeDirection([2 * p * inv, 2 * q * inv, -(1 - s2) * inv]),
    };
  }

  const tanH = Math.tan(halfHfov);
  const tanV = tanH / safeAspect;
  return {
    valid: true,
    ray: normalizeDirection([ndcX * tanH, ndcY * tanV, -1]),
  };
}

export function getLocalViewRay(ndcX, ndcY, aspect, hfovDeg, viewMode = 'rectilinear', extra = {}) {
  const result = inverseOutputProjection(ndcX, ndcY, aspect, hfovDeg, viewMode, extra);
  return result.valid ? result.ray : null;
}

export function getCameraRay(ndcX, ndcY, options) {
  const {
    aspect,
    hfov = 90,
    yaw = 0,
    pitch = 0,
    roll = 0,
    viewMode = 'rectilinear',
    paniniD = 1,
    paniniSqueeze = 0,
  } = options;
  const local = getLocalViewRay(ndcX, ndcY, aspect, hfov, viewMode, { paniniD, paniniSqueeze });
  if (!local) return null;
  return normalizeDirection(rotateViewDirection(local, {
    yaw: yaw * DEG2RAD,
    pitch: pitch * DEG2RAD,
    roll: roll * DEG2RAD,
  }));
}

export function verticalFovDegrees(
  hfovDeg, aspect, viewMode = 'rectilinear',
  { paniniD = 1 } = {},
) {
  const safeAspect = Math.max(Number(aspect) || 1, 1e-6);
  const halfH = clamp(Number(hfovDeg) || 90, 0.1, 179.8) * DEG2RAD / 2;
  if (viewMode === 'cylindrical') {
    return 2 * Math.atan(halfH / safeAspect) * RAD2DEG;
  }
  if (viewMode === 'panini') {
    const d = clamp(Number.isFinite(Number(paniniD)) ? Number(paniniD) : 1, 0, 2);
    const h = safePaniniHalfFov(halfH, d);
    const uEdge = (d + 1) * Math.sin(h) / (d + Math.cos(h));
    return 2 * Math.atan(uEdge / safeAspect) * RAD2DEG;
  }
  if (viewMode === 'stereographic') {
    const h = clamp(halfH, 0.001, Math.PI * 0.495);
    return 4 * Math.atan(Math.tan(h / 2) / safeAspect) * RAD2DEG;
  }
  return 2 * Math.atan(Math.tan(halfH) / safeAspect) * RAD2DEG;
}

export function directionToLonLat(direction) {
  const [x, y, z] = normalizeDirection(direction);
  const horizontal = Math.hypot(x, z);
  const lat = Math.atan2(y, horizontal);
  const lon = horizontal > 1e-8 ? Math.atan2(x, -z) : 0;
  return { lon, lat };
}

/**
 * Clamp the center view so the principal half-FOV fan stays inside the
 * VR180 hemisphere. Roll is not clamped; corner rays are still discarded
 * by the shader when they fall outside the valid hemisphere.
 */
export function applyVr180Limit(view, aspect) {
  const next = { ...view };
  if (!view.vr180Limit || view.projection !== 'vr180') return next;
  const maxHfov = maxHfovForViewMode(view.viewMode);
  const hfov = clamp(Number(view.hfov) || 90, 1, Math.min(179, maxHfov));
  const safeAspect = Math.max(Number(aspect) || 1, 1e-6);
  const halfH = hfov * DEG2RAD / 2;
  const halfV = verticalFovDegrees(hfov, safeAspect, view.viewMode, { paniniD: view.paniniD }) * DEG2RAD / 2;
  const maxYaw = Math.max(0, Math.PI / 2 - halfH) * RAD2DEG;
  const maxPitch = Math.max(0, Math.PI / 2 - halfV) * RAD2DEG;
  next.yaw = clamp(normalizeYaw(Number(view.yaw) || 0), -maxYaw, maxYaw);
  next.pitch = clamp(Number(view.pitch) || 0, -maxPitch, maxPitch);
  return next;
}

export function normalizeView(view, aspect) {
  const maxHfov = maxHfovForViewMode(view.viewMode);
  const hfov = clamp(Number(view.hfov) || 90, 40, maxHfov);
  const normalized = {
    ...view,
    hfov,
    yaw: normalizeYaw(Number(view.yaw) || 0),
    pitch: clamp(Number(view.pitch) || 0, -90, 90),
    roll: normalizeYaw(Number(view.roll) || 0),
  };
  return applyVr180Limit(normalized, aspect);
}
