import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');

function findFfmpeg() {
  const candidates = [
    process.env.FFMPEG_PATH,
    'ffmpeg',
  ].filter(Boolean);
  try {
    const query = spawnSync('python', ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], {
      encoding: 'utf8', windowsHide: true,
    });
    if (query.status === 0 && query.stdout.trim()) candidates.unshift(query.stdout.trim());
  } catch {
    // Python/imageio are optional development helpers.
  }
  for (const candidate of candidates) {
    try {
      const result = spawnSync(candidate, ['-version'], { stdio: 'ignore', windowsHide: true });
      if (result.status === 0) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function put(png, x, y, r, g, b, alpha = 1) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const index = (Math.round(y) * png.width + Math.round(x)) * 4;
  const oldR = png.data[index];
  const oldG = png.data[index + 1];
  const oldB = png.data[index + 2];
  png.data[index] = Math.round(oldR * (1 - alpha) + r * alpha);
  png.data[index + 1] = Math.round(oldG * (1 - alpha) + g * alpha);
  png.data[index + 2] = Math.round(oldB * (1 - alpha) + b * alpha);
  png.data[index + 3] = 255;
}

function fill(png, x, y, w, h, color, alpha = 1) {
  if (w < 5 && h < 5) {
    for (let yy = 0; yy < h; yy += 1) {
      for (let xx = 0; xx < w; xx += 1) put(png, x + xx, y + yy, color[0], color[1], color[2], alpha);
    }
    return;
  }
  for (let yy = y; yy < y + h; yy += 1) {
    for (let xx = x; xx < x + w; xx += 1) put(png, xx, yy, color[0], color[1], color[2], alpha);
  }
}

function ring(png, cx, cy, radius, thickness, color, alpha = 1) {
  const inner = Math.pow(radius - thickness / 2, 2);
  const outer = Math.pow(radius + thickness / 2, 2);
  for (let y = Math.floor(cy - radius - thickness); y <= cy + radius + thickness; y += 1) {
    for (let x = Math.floor(cx - radius - thickness); x <= cx + radius + thickness; x += 1) {
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      if (d2 >= inner && d2 <= outer) put(png, x, y, color[0], color[1], color[2], alpha);
    }
  }
}

function disc(png, cx, cy, radius, color, alpha = 1) {
  const rr = radius * radius;
  for (let y = Math.floor(cy - radius); y <= cy + radius; y += 1) {
    for (let x = Math.floor(cx - radius); x <= cx + radius; x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= rr) put(png, x, y, color[0], color[1], color[2], alpha);
    }
  }
}

function thickLine(png, x1, y1, x2, y2, thickness, color, alpha = 1) {
  const minX = Math.floor(Math.min(x1, x2) - thickness);
  const maxX = Math.ceil(Math.max(x1, x2) + thickness);
  const minY = Math.floor(Math.min(y1, y2) - thickness);
  const maxY = Math.ceil(Math.max(y1, y2) + thickness);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length2 = dx * dx + dy * dy || 1;
  const r2 = (thickness / 2) ** 2;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length2));
      const px = x1 + t * dx;
      const py = y1 + t * dy;
      if ((x - px) ** 2 + (y - py) ** 2 <= r2) put(png, x, y, color[0], color[1], color[2], alpha);
    }
  }
}

function arrow(png, startX, startY, endX, endY, color) {
  const angle = Math.atan2(endY - startY, endX - startX);
  const head = 42;
  const side = 24;
  thickLine(png, startX, startY, endX, endY, 11, color);
  const baseX = endX - head * Math.cos(angle);
  const baseY = endY - head * Math.sin(angle);
  const perpX = -Math.sin(angle) * side;
  const perpY = Math.cos(angle) * side;
  const a = [endX, endY];
  const b = [baseX + perpX, baseY + perpY];
  const c = [baseX - perpX, baseY - perpY];
  const minX = Math.floor(Math.min(a[0], b[0], c[0])) - 2;
  const maxX = Math.ceil(Math.max(a[0], b[0], c[0])) + 2;
  const minY = Math.floor(Math.min(a[1], b[1], c[1])) - 2;
  const maxY = Math.ceil(Math.max(a[1], b[1], c[1])) + 2;
  const sign = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const p = [x, y];
      const d1 = sign(p, a, b);
      const d2 = sign(p, b, c);
      const d3 = sign(p, c, a);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(hasNeg && hasPos)) put(png, x, y, color[0], color[1], color[2]);
    }
  }
}

function crosshair(png, cx, cy, color, size = 34) {
  fill(png, Math.round(cx - size), Math.round(cy - 2), size * 2, 4, color, 0.95);
  fill(png, Math.round(cx - 2), Math.round(cy - size), 4, size * 2, color, 0.95);
  ring(png, cx, cy, 21, 4, color, 0.95);
  disc(png, cx, cy, 7, [255, 255, 255], 1);
}

function makeVr180Sbs() {
  const png = new PNG({ width: 1024, height: 512 });
  const eyes = [
    { x: 0, bg: [10, 45, 72], grid: [160, 215, 255], accent: [89, 180, 255], dir: 1 },
    { x: 512, bg: [80, 35, 20], grid: [255, 218, 170], accent: [255, 161, 82], dir: -1 },
  ];
  for (const eye of eyes) {
    fill(png, eye.x, 0, 512, 512, eye.bg);
    for (let i = 1; i < 8; i += 1) {
      fill(png, eye.x + i * 64 - 1, 0, 2, 512, eye.grid, 0.26);
      fill(png, eye.x, i * 64 - 1, 512, 2, eye.grid, 0.26);
    }
    const centerX = eye.x + 256;
    const centerY = 256;
    crosshair(png, centerX, centerY, [238, 247, 255]);
    fill(png, eye.x + 12, 12, 32, 32, eye.accent);
    fill(png, eye.x + 468, 468, 32, 32, [238, 247, 255], 0.9);
    const startX = eye.dir > 0 ? eye.x + 78 : eye.x + 434;
    const endX = eye.dir > 0 ? eye.x + 202 : eye.x + 310;
    arrow(png, startX, 104, endX, 104, [255, 199, 92]);
    arrow(png, eye.x + 256, 422, eye.x + 256, 338 + 2, [255, 199, 92]);
  }
  return png;
}

function makeFlat() {
  const png = new PNG({ width: 640, height: 360 });
  fill(png, 0, 0, 640, 360, [17, 28, 46]);
  for (let x = 0; x <= 640; x += 40) fill(png, x - 1, 0, 2, 360, [118, 166, 226], 0.2);
  for (let y = 0; y <= 360; y += 40) fill(png, 0, y - 1, 640, 2, [118, 166, 226], 0.2);
  fill(png, 0, 0, 640, 36, [35, 105, 185], 0.7);
  fill(png, 24, 24, 28, 28, [255, 190, 86]);
  fill(png, 588, 308, 28, 28, [117, 204, 255]);
  crosshair(png, 320, 180, [242, 248, 255], 38);
  arrow(png, 90, 262, 230, 132, [255, 198, 91]);
  arrow(png, 550, 98, 410, 228, [117, 205, 255]);
  return png;
}

function makeVr360Mono() {
  const width = 1024;
  const height = 512;
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    const lat = (0.5 - y / height) * Math.PI;
    for (let x = 0; x < width; x += 1) {
      const lon = (x / width) * Math.PI * 2 - Math.PI;
      const r = 70 + 58 * Math.sin(lon * 2 + 0.8) + 22 * Math.cos(lat * 2);
      const g = 100 + 46 * Math.sin(lon * 3 + 1.9) + 30 * Math.cos(lat);
      const b = 150 + 62 * Math.cos(lon * 2 + 0.2) - 22 * Math.sin(lat * 2);
      put(png, x, y, Math.max(0, Math.min(255, r)), Math.max(0, Math.min(255, g)), Math.max(0, Math.min(255, b)));
    }
  }
  for (let y = 64; y < height; y += 64) fill(png, 0, y - 1, width, 2, [230, 244, 255], 0.32);
  for (let x = 128; x < width; x += 128) fill(png, x - 1, 0, 2, height, [230, 244, 255], 0.3);
  crosshair(png, 512, 256, [250, 253, 255], 34);
  arrow(png, 320, 256, 432, 256, [255, 205, 112]);
  arrow(png, 704, 256, 592, 256, [255, 205, 112]);
  fill(png, 28, 28, 32, 32, [255, 196, 90]);
  fill(png, 964, 28, 32, 32, [255, 196, 90]);
  fill(png, 28, 452, 32, 32, [121, 211, 255]);
  fill(png, 964, 452, 32, 32, [121, 211, 255]);
  return png;
}

function makeVr360Seam() {
  const png = new PNG({ width: 1024, height: 512 });
  for (let y = 0; y < 512; y += 1) {
    for (let x = 0; x < 1024; x += 1) {
      if (x < 512) put(png, x, y, 228, 58, 42);
      else put(png, x, y, 44, 88, 232);
    }
  }
  // A small non-periodic vertical marker distinguishes vertical flips while
  // leaving the first/last columns solid for the seam blend check.
  fill(png, 496, 24, 32, 32, [248, 229, 112]);
  return png;
}

function makeFisheye() {
  const png = new PNG({ width: 512, height: 512 });
  const cx = 256;
  const cy = 256;
  const radius = 250;
  fill(png, 0, 0, 512, 512, [4, 7, 12]);
  for (let y = 0; y < 512; y += 1) {
    for (let x = 0; x < 512; x += 1) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= radius) {
        const t = d / radius;
        const r = 22 + 30 * (1 - t);
        const g = 84 + 70 * (1 - t) + 25 * Math.sin(t * 14);
        const b = 135 + 92 * (1 - t) + 28 * Math.cos(t * 10);
        put(png, x, y, r, g, b);
      }
    }
  }
  for (const rr of [64, 128, 192, 244]) ring(png, cx, cy, rr, 4, [214, 237, 255], 0.8);
  for (let i = 0; i < 8; i += 1) {
    const angle = i * Math.PI / 4 + Math.PI / 8;
    thickLine(png, cx + Math.cos(angle) * 26, cy + Math.sin(angle) * 26,
      cx + Math.cos(angle) * 242, cy + Math.sin(angle) * 242, 3, [235, 247, 255], 0.75);
  }
  for (let i = 0; i < 4; i += 1) {
    const angle = i * Math.PI / 2 + 0.35;
    arrow(png, cx + Math.cos(angle) * 84, cy + Math.sin(angle) * 84,
      cx + Math.cos(angle) * 158, cy + Math.sin(angle) * 158, [255, 196, 90]);
  }
  disc(png, cx, cy, 12, [255, 255, 255]);
  ring(png, cx, cy, 24, 4, [255, 255, 255], 0.95);
  return png;
}

const fixtures = [
  { name: 'vr180-sbs-pattern.png', generator: makeVr180Sbs },
  { name: 'flat-16x9-pattern.png', generator: makeFlat },
  { name: 'vr360-mono-pattern.png', generator: makeVr360Mono },
  { name: 'vr360-seam-pattern.png', generator: makeVr360Seam },
  { name: 'fisheye180-pattern.png', generator: makeFisheye },
];

const videos = [
  { pattern: 'vr180-sbs-pattern.png', output: 'vr180-sbs.mp4', duration: 4 },
  { pattern: 'vr180-sbs-pattern.png', output: 'vr180-sbs-long.mp4', duration: 30 },
  { pattern: 'flat-16x9-pattern.png', output: 'flat-16x9.mp4', duration: 4 },
  { pattern: 'vr360-mono-pattern.png', output: 'vr360-mono.mp4', duration: 3 },
  { pattern: 'vr360-seam-pattern.png', output: 'vr360-seam.mp4', duration: 2 },
  { pattern: 'fisheye180-pattern.png', output: 'fisheye180.mp4', duration: 3 },
  {
    pattern: 'vr180-sbs-pattern.png',
    output: 'vr180-sbs-timecode.mp4',
    duration: 4,
    filters: [
      "drawbox=x=232:y=232:w=48:h=48:color=red:t=fill:enable='between(t,0,1)'",
      "drawbox=x=232:y=232:w=48:h=48:color=lime:t=fill:enable='between(t,1,2)'",
      "drawbox=x=232:y=232:w=48:h=48:color=blue:t=fill:enable='between(t,2,3)'",
      "drawbox=x=232:y=232:w=48:h=48:color=yellow:t=fill:enable='between(t,3,4)'",
      "drawbox=x=744:y=232:w=48:h=48:color=red:t=fill:enable='between(t,0,1)'",
      "drawbox=x=744:y=232:w=48:h=48:color=lime:t=fill:enable='between(t,1,2)'",
      "drawbox=x=744:y=232:w=48:h=48:color=blue:t=fill:enable='between(t,2,3)'",
      "drawbox=x=744:y=232:w=48:h=48:color=yellow:t=fill:enable='between(t,3,4)'",
    ].join(','),
  },
];

function encode(ffmpeg, input, output, duration, filters) {
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-loop', '1', '-framerate', '30', '-i', input,
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=44100:duration=${duration}`,
    '-t', String(duration), '-r', '30',
    ...(filters ? ['-vf', filters] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-profile:v', 'main', '-g', '15',
    '-c:a', 'aac', '-b:a', '64k', '-shortest',
    '-movflags', '+faststart', output,
  ];
  const result = spawnSync(ffmpeg, args, { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error(`FFmpeg 生成失败：${path.basename(output)}`);
}

function encodeAudioOnly(ffmpeg, output, duration) {
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=44100:duration=${duration}`,
    '-t', String(duration), '-c:a', 'aac', '-b:a', '64k', '-vn',
    '-movflags', '+faststart', output,
  ];
  const result = spawnSync(ffmpeg, args, { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error(`FFmpeg 生成失败：${path.basename(output)}`);
}

async function main() {
  const force = process.argv.includes('--force');
  fs.mkdirSync(FIXTURES, { recursive: true });
  for (const fixture of fixtures) {
    const output = path.join(FIXTURES, fixture.name);
    if (force || !fs.existsSync(output)) {
      const png = fixture.generator();
      fs.writeFileSync(output, PNG.sync.write(png));
      console.log(`合成测试图案：${fixture.name}`);
    }
  }
  const patternsOnly = process.argv.includes('--patterns-only');
  const audioOutput = path.join(FIXTURES, 'audio-only.mp4');
  const outputs = [...videos.map((video) => path.join(FIXTURES, video.output)), audioOutput];
  if (!force && !patternsOnly && outputs.every((output) => fs.existsSync(output))) {
    console.log('合成测试视频已存在，跳过编码（使用 --force 重新生成）。');
    return;
  }
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    throw new Error('未找到 FFmpeg。请安装 FFmpeg 并设置 FFMPEG_PATH，或使用仓库中已生成的合成测试视频。');
  }
  if (patternsOnly) return;
  for (const video of videos) {
    encode(ffmpeg, path.join(FIXTURES, video.pattern), path.join(FIXTURES, video.output), video.duration, video.filters);
    const stat = fs.statSync(path.join(FIXTURES, video.output));
    console.log(`合成测试视频：${video.output}（${Math.round(stat.size / 1024)} KiB）`);
  }
  encodeAudioOnly(ffmpeg, audioOutput, 1.5);
  console.log(`合成测试视频：audio-only.mp4（${Math.round(fs.statSync(audioOutput).size / 1024)} KiB）`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
