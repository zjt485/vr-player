import { clamp } from './camera.js';

/**
 * Low-resolution semi-automatic lens circle / black-border analyzer.
 * Runs ONLY when explicitly invoked by the user (never inside the per-frame
 * render loop). Dark borders provide geometric clues for center/radius only
 * and never prove the optical lens model (equidistant / equisolid / etc.).
 */
export function analyzeEyeBorder(rgba, width, height, eyeRect = { x: 0, y: 0, w: 1, h: 1 }) {
  if (!rgba || !(width >= 8) || !(height >= 8)) {
    return { ok: false, confidence: 0, reason: '画面分辨率不足，无法分析黑边' };
  }
  const x0 = Math.max(0, Math.floor(eyeRect.x * width));
  const y0 = Math.max(0, Math.floor(eyeRect.y * height));
  const ew = Math.max(4, Math.floor(eyeRect.w * width));
  const eh = Math.max(4, Math.floor(eyeRect.h * height));
  const x1 = Math.min(width, x0 + ew);
  const y1 = Math.min(height, y0 + eh);
  const actualW = x1 - x0;
  const actualH = y1 - y0;
  if (actualW < 4 || actualH < 4) {
    return { ok: false, confidence: 0, reason: '单眼采样区域过小' };
  }

  let maxLuma = 0;
  const lumas = new Float32Array(actualW * actualH);
  for (let y = 0; y < actualH; y += 1) {
    for (let x = 0; x < actualW; x += 1) {
      const idx = ((y0 + y) * width + (x0 + x)) * 4;
      const luma = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
      lumas[y * actualW + x] = luma;
      if (luma > maxLuma) maxLuma = luma;
    }
  }
  if (maxLuma < 14) {
    return { ok: false, confidence: 0, reason: '当前帧过暗，请跳转到较亮画面再分析' };
  }

  const threshold = Math.max(12, Math.min(28, maxLuma * 0.1));
  let minX = actualW;
  let maxX = -1;
  let minY = actualH;
  let maxY = -1;
  let brightCount = 0;

  // Use row/column bright-pixel counts (>= 3% of span) to reject single noisy pixels.
  const rowCounts = new Int32Array(actualH);
  const colCounts = new Int32Array(actualW);
  for (let y = 0; y < actualH; y += 1) {
    for (let x = 0; x < actualW; x += 1) {
      if (lumas[y * actualW + x] >= threshold) {
        rowCounts[y] += 1;
        colCounts[x] += 1;
        brightCount += 1;
      }
    }
  }
  const minRowBright = Math.max(2, Math.floor(actualW * 0.03));
  const minColBright = Math.max(2, Math.floor(actualH * 0.03));
  for (let y = 0; y < actualH; y += 1) {
    if (rowCounts[y] >= minRowBright) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  for (let x = 0; x < actualW; x += 1) {
    if (colCounts[x] >= minColBright) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return { ok: false, confidence: 0, reason: '未能检测到有效画面边界' };
  }

  const spanX = (maxX - minX + 1) / actualW;
  const spanY = (maxY - minY + 1) / actualH;
  const cx = clamp((minX + maxX + 1) / (2 * actualW), 0.1, 0.9);
  const cy = clamp((minY + maxY + 1) / (2 * actualH), 0.1, 0.9);

  // Measure corner darkness vs interior brightness to tell circular fisheye borders
  // apart from full-frame rectangular content.
  const cornerChecks = [
    [0, 0], [actualW - 1, 0], [0, actualH - 1], [actualW - 1, actualH - 1],
    [1, 1], [actualW - 2, 1], [1, actualH - 2], [actualW - 2, actualH - 2],
  ];
  let darkCorners = 0;
  for (const [qx, qy] of cornerChecks) {
    if (lumas[qy * actualW + qx] < threshold) darkCorners += 1;
  }
  const cornerDarkRatio = darkCorners / cornerChecks.length;
  const brightRatio = brightCount / (actualW * actualH);
  // Circular area inside bounding box is ~pi/4 = 0.785; rectangle is ~1.0.
  const boxArea = Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
  const fillInBox = brightCount / boxArea;

  // Estimate radius in units of half eye height (matching fragment.glsl uLens.z).
  const eyeAspect = actualW / actualH;
  const radiusFromY = spanY;
  const radiusFromX = spanX * eyeAspect;
  const estimatedRadius = clamp(Math.min(radiusFromX, radiusFromY), 0.25, 1.45);
  const roundness = 1 - Math.min(1, Math.abs(radiusFromX - radiusFromY) / Math.max(radiusFromX, radiusFromY, 1e-4));

  const hasDarkBorder = cornerDarkRatio >= 0.75 || spanX < 0.96 || spanY < 0.96;
  const circleScore = clamp(
    0.45 * cornerDarkRatio + 0.35 * roundness + 0.2 * (1 - Math.min(1, Math.abs(fillInBox - Math.PI / 4) * 2.5)),
    0, 1,
  );
  const confidence = hasDarkBorder
    ? clamp(Number((0.35 + 0.6 * circleScore).toFixed(2)), 0.1, 0.95)
    : 0.2;

  return {
    ok: true,
    lensCenterX: Number(cx.toFixed(3)),
    lensCenterY: Number(cy.toFixed(3)),
    lensRadius: Number(estimatedRadius.toFixed(3)),
    confidence,
    hasDarkBorder,
    brightRatio: Number(brightRatio.toFixed(3)),
    fillInBox: Number(fillInBox.toFixed(3)),
    note: hasDarkBorder
      ? `检测到暗角/黑边边界（圆度 ${Math.round(roundness * 100)}%，置信度 ${Math.round(confidence * 100)}%）。黑边仅提供圆心与半径几何线索，不能单独证明镜头光学模型，请按需手动微调。`
      : '未检测到明显圆形黑边（画面接近满幅），已返回居中估计；黑边不能单独证明镜头模型。',
  };
}

/**
 * Sample the current decoded video frame at low resolution (max 240px wide)
 * and estimate the single-eye lens circle parameters.
 */
export function estimateLensCalibrationFromVideo(video, eyeRect) {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return { ok: false, confidence: 0, reason: '视频帧尚未就绪' };
  }
  const scale = Math.min(1, 240 / Math.max(video.videoWidth, 1));
  const w = Math.max(16, Math.round(video.videoWidth * scale));
  const h = Math.max(16, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { ok: false, confidence: 0, reason: '无法创建 2D 分析画布' };
  ctx.drawImage(video, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  return analyzeEyeBorder(data, w, h, eyeRect);
}
