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

/**
 * Convert screen NDC (x right, y up) to a view-space ray. hFov is degrees
 * and aspect is display width / display height.
 * Rectilinear: vFov = 2 * atan(tan(hFov / 2) / aspect).
 * Cylindrical: horizontal angle is linear in NDC and the vertical component
 * is ndc.y * (hFov / 2) / aspect, so vFov = 2 * atan((hFov / 2) / aspect).
 */
export function getLocalViewRay(ndcX, ndcY, aspect, hfovDeg, viewMode = 'rectilinear') {
  const halfHfov = Math.max(0.001, Math.min(179.8, hfovDeg)) * DEG2RAD / 2;
  const tanH = Math.tan(halfHfov);
  const safeAspect = Math.max(aspect, 1e-6);
  const tanV = tanH / safeAspect;
  if (viewMode === 'cylindrical') {
    const angle = ndcX * halfHfov;
    // Use the same half-FOV angular scale vertically instead of tan(hFov/2).
    // That keeps a near-axis object's width and height equal (no tan(h)/h
    // horizontal stretch) while the horizontal angle stays linear.
    return normalizeDirection([
      Math.sin(angle), ndcY * halfHfov / safeAspect, -Math.cos(angle),
    ]);
  }
  return normalizeDirection([ndcX * tanH, ndcY * tanV, -1]);
}

export function getCameraRay(ndcX, ndcY, options) {
  const {
    aspect,
    hfov = 90,
    yaw = 0,
    pitch = 0,
    roll = 0,
    viewMode = 'rectilinear',
  } = options;
  const local = getLocalViewRay(ndcX, ndcY, aspect, hfov, viewMode);
  return normalizeDirection(rotateViewDirection(local, {
    yaw: yaw * DEG2RAD,
    pitch: pitch * DEG2RAD,
    roll: roll * DEG2RAD,
  }));
}

export function verticalFovDegrees(hfovDeg, aspect, viewMode = 'rectilinear') {
  const safeAspect = Math.max(aspect, 1e-6);
  const halfH = hfovDeg * DEG2RAD / 2;
  const half = Math.atan((viewMode === 'cylindrical' ? halfH : Math.tan(halfH)) / safeAspect);
  return 2 * half * RAD2DEG;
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
  const hfov = clamp(Number(view.hfov) || 90, 1, 179);
  const safeAspect = Math.max(Number(aspect) || 1, 1e-6);
  const halfH = hfov * DEG2RAD / 2;
  const halfV = Math.atan((view.viewMode === 'cylindrical' ? halfH : Math.tan(halfH)) / safeAspect);
  const maxYaw = Math.max(0, Math.PI / 2 - halfH) * RAD2DEG;
  const maxPitch = Math.max(0, Math.PI / 2 - halfV) * RAD2DEG;
  next.yaw = clamp(normalizeYaw(Number(view.yaw) || 0), -maxYaw, maxYaw);
  next.pitch = clamp(Number(view.pitch) || 0, -maxPitch, maxPitch);
  return next;
}

export function normalizeView(view, aspect) {
  const hfov = clamp(Number(view.hfov) || 90, 40, 130);
  const normalized = {
    ...view,
    hfov,
    yaw: normalizeYaw(Number(view.yaw) || 0),
    pitch: clamp(Number(view.pitch) || 0, -90, 90),
    roll: normalizeYaw(Number(view.roll) || 0),
  };
  return applyVr180Limit(normalized, aspect);
}
