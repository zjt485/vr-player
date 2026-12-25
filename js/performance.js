import { AUTO_QUALITY_STEPS } from './config.js';

export const QUALITY_PROFILES = Object.freeze({
  smooth: Object.freeze({ maxDpr: 1, maxHeight: 720, maxPixels: 1280 * 720 }),
  standard: Object.freeze({ maxDpr: 1.25, maxHeight: 1080, maxPixels: 1920 * 1080 }),
  hd: Object.freeze({ maxDpr: 2, maxHeight: 1440, maxPixels: 2560 * 1440 }),
  ultra: Object.freeze({ maxDpr: 3, maxHeight: 2160, maxPixels: 3840 * 2160 }),
});

/**
 * Canvas backing resolution is intentionally independent of source texture
 * resolution. This function only chooses the output pixel budget; it never
 * shrinks the uploaded video texture.
 */
export function computeOutputSize(cssWidth, cssHeight, devicePixelRatio, quality = 'auto', autoStep = 2) {
  const safeW = Math.max(1, Number(cssWidth) || 1);
  const safeH = Math.max(1, Number(cssHeight) || 1);
  const dpr = Math.max(1, Math.min(Number(devicePixelRatio) || 1, 4));
  const clampedAutoStep = Math.max(0, Math.min(AUTO_QUALITY_STEPS.length - 1, Math.round(Number(autoStep) || 0)));
  const effectiveQuality = quality === 'auto' ? AUTO_QUALITY_STEPS[clampedAutoStep] : quality;
  const profile = QUALITY_PROFILES[effectiveQuality] || QUALITY_PROFILES.hd;
  const targetDpr = Math.min(dpr, profile.maxDpr);
  const rawW = safeW * targetDpr;
  const rawH = safeH * targetDpr;
  const scale = Math.min(1, profile.maxHeight / rawH, Math.sqrt(profile.maxPixels / (rawW * rawH)));
  const width = Math.max(2, Math.round(rawW * scale));
  const height = Math.max(2, Math.round(rawH * scale));
  return {
    width,
    height,
    targetDpr,
    scale,
    effectiveQuality,
    profile,
  };
}

export function fitAspect(availableWidth, availableHeight, aspectRatio) {
  const aw = Math.max(1, Number(availableWidth) || 1);
  const ah = Math.max(1, Number(availableHeight) || 1);
  const ratio = Math.max(0.01, Number(aspectRatio) || 1);
  if (aw / ah > ratio) return { width: Math.max(1, Math.round(ah * ratio)), height: Math.round(ah) };
  return { width: Math.round(aw), height: Math.max(1, Math.round(aw / ratio)) };
}

/**
 * Expected rendered frame rate for auto-quality accounting. Playback rate
 * scales how many source frames per wall-clock second should be presented;
 * the cap avoids penalising 2x/120fps sources on a 60Hz-class display.
 */
export function expectedRenderFps(sourceFps, playbackRate = 1, refreshCap = 60) {
  const fps = Number(sourceFps);
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  const rate = Number(playbackRate);
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const cap = Number.isFinite(Number(refreshCap)) && Number(refreshCap) > 0
    ? Number(refreshCap) : 60;
  return Math.min(fps * safeRate, cap);
}

/**
 * Runtime auto-quality governor. It only acts on observed frame delivery
 * and CPU submit cost; it makes no claim about GPU duration.
 */
export class AutoQualityGovernor {
  constructor(initialStep = 2, options = {}) {
    this.minStep = options.minStep ?? 0;
    this.maxStep = options.maxStep ?? AUTO_QUALITY_STEPS.length - 1;
    this.downAfter = options.downAfter ?? 2;
    this.upAfter = options.upAfter ?? 5;
    this.cooldownWindows = options.cooldownWindows ?? 4;
    this.lowRatio = options.lowRatio ?? 0.78;
    this.highRatio = options.highRatio ?? 0.94;
    this.highCpuMs = options.highCpuMs ?? 14;
    this.lowCpuMs = options.lowCpuMs ?? 9;
    this.highUploadMs = options.highUploadMs ?? 8;
    this.step = Math.max(this.minStep, Math.min(this.maxStep, initialStep));
    this.cooldown = 0;
    this.badStreak = 0;
    this.goodStreak = 0;
  }

  observe({ fps, expectedFps, cpuMs = 0, droppedDelta = 0, uploadMs = 0 }) {
    if (this.cooldown > 0) {
      this.cooldown -= 1;
      this.badStreak = 0;
      this.goodStreak = 0;
      return { step: this.step, changed: false, direction: null };
    }
    if (!Number.isFinite(fps) || !Number.isFinite(expectedFps) || fps <= 0 || expectedFps <= 0) {
      return { step: this.step, changed: false, direction: null };
    }
    // A decode or source-upload bottleneck is not fixed by shrinking the
    // output Canvas: the source texture upload and video decode work stay the
    // same size. Treat those windows as neutral instead of blindly lowering
    // the output quality. A high output submit cost can still lower.
    const decodeBound = droppedDelta > 1 && cpuMs <= this.highCpuMs;
    const uploadBound = uploadMs > this.highUploadMs && cpuMs <= this.highCpuMs;
    if (decodeBound || uploadBound) {
      this.badStreak = 0;
      this.goodStreak = 0;
      return { step: this.step, changed: false, direction: null };
    }
    const ratio = fps / expectedFps;
    const unsafe = ratio < this.lowRatio || cpuMs > this.highCpuMs;
    const healthy = ratio >= this.highRatio && cpuMs < this.lowCpuMs && droppedDelta <= 0;
    if (!unsafe && !healthy) {
      this.badStreak = 0;
      this.goodStreak = 0;
      return { step: this.step, changed: false, direction: null };
    }
    if (unsafe) {
      this.badStreak += 1;
      this.goodStreak = 0;
      if (this.badStreak >= this.downAfter && this.step > this.minStep) {
        this.step -= 1;
        this.badStreak = 0;
        this.goodStreak = 0;
        this.cooldown = this.cooldownWindows;
        return { step: this.step, changed: true, direction: 'down' };
      }
      return { step: this.step, changed: false, direction: null };
    }
    this.goodStreak += 1;
    this.badStreak = 0;
    if (this.goodStreak >= this.upAfter && this.step < this.maxStep) {
      this.step += 1;
      this.badStreak = 0;
      this.goodStreak = 0;
      this.cooldown = this.cooldownWindows;
      return { step: this.step, changed: true, direction: 'up' };
    }
    return { step: this.step, changed: false, direction: null };
  }
}
