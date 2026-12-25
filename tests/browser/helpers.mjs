import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
export const FIXTURES = path.join(ROOT, 'tests', 'fixtures');

export function fixturePath(name) {
  return path.join(FIXTURES, name);
}

export function fixtureBuffer(name) {
  return fs.readFileSync(fixturePath(name));
}

export function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('未找到 Chrome/Edge。请设置 CHROME_PATH 后重试。');
}

export async function launchTestBrowser(extraArgs = []) {
  return chromium.launch({
    headless: true,
    executablePath: findBrowserExecutable(),
    args: [
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      ...extraArgs,
    ],
  });
}

export async function createTestPage(browser, baseUrl, {
  viewport = { width: 1280, height: 720 },
  deviceScaleFactor = 1,
  hasTouch = false,
  isMobile = false,
  initScripts = [],
} = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor,
    hasTouch,
    isMobile,
    locale: 'zh-CN',
  });
  for (const script of initScripts) await context.addInitScript(script);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const requests = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('request', (request) => {
    requests.push({
      url: request.url(),
      method: request.method(),
      resourceType: request.resourceType(),
      postData: request.postData(),
    });
  });
  await page.goto(`${baseUrl}?test=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__vrflowTest), null, { timeout: 15000 });
  return { context, page, pageErrors, consoleErrors, requests };
}

export async function ensureControls(page) {
  const hidden = await page.evaluate(() => {
    const stage = document.querySelector('#stage');
    return stage.classList.contains('controls-hidden') && !stage.classList.contains('is-touch-locked');
  });
  if (!hidden) return;
  const box = await page.locator('#viewport').boundingBox();
  if (!box) throw new Error('viewport has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => !document.querySelector('#stage').classList.contains('controls-hidden'));
}

export async function waitForPlayback(page, { timeout = 25000 } = {}) {
  await page.waitForFunction(() => {
    const state = window.__vrflowTest?.getState();
    if (!state || !state.pipelineReady || !state.pipelineActive || state.loading || state.errorActive) return false;
    return !state.video.paused || !document.querySelector('#playPrompt').hidden;
  }, null, { timeout });
  if (await page.locator('#playPrompt').isVisible()) {
    await page.locator('#playPrompt').click();
  }
  await page.waitForFunction(() => {
    const state = window.__vrflowTest?.getState();
    return Boolean(state && state.pipelineActive && !state.errorActive
      && state.metrics.frameUploads > 0 && !state.video.paused);
  }, null, { timeout });
}

export async function openFixture(page, fileArg, { trigger = '#openVideoHome', wait = true } = {}) {
  if (trigger !== '#openVideoHome') await ensureControls(page);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator(trigger).click(),
  ]);
  await chooser.setFiles(fileArg);
  if (wait) await waitForPlayback(page);
}

export async function switchFixture(page, fileArg, { wait = true } = {}) {
  return openFixture(page, fileArg, { trigger: '#switchBtn', wait });
}

export async function pausePlayback(page) {
  const paused = await page.evaluate(() => window.__vrflowTest.getState().video.paused);
  if (paused) return;
  await ensureControls(page);
  await page.locator('#playBtn').click();
  await page.waitForFunction(() => window.__vrflowTest.getState().video.paused);
}

export async function playPlayback(page) {
  const paused = await page.evaluate(() => window.__vrflowTest.getState().video.paused);
  if (!paused) return;
  await ensureControls(page);
  await page.locator('#playBtn').click();
  await page.waitForFunction(() => !window.__vrflowTest.getState().video.paused || window.__vrflowTest.getState().video.ended);
}

export async function seekViaUi(page, seconds) {
  return page.evaluate((target) => {
    const bar = document.querySelector('#seekBar');
    bar.value = String(target);
    bar.dispatchEvent(new Event('input', { bubbles: true }));
    bar.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, seconds);
}

export async function waitForTime(page, seconds, tolerance = 0.15, timeout = 7500) {
  await page.waitForFunction(({ target, tol }) => {
    const state = window.__vrflowTest?.getState();
    const video = document.querySelector('#video');
    return Boolean(state && Math.abs(state.video.currentTime - target) <= tol && !video.seeking);
  }, { target: seconds, tol: tolerance }, { timeout });
}

export async function seekToPaused(page, seconds) {
  await pausePlayback(page);
  await seekViaUi(page, seconds);
  await waitForTime(page, seconds);
  await page.waitForTimeout(60);
}

export async function openSettings(page, { focus = 'close' } = {}) {
  if (focus === 'format') {
    await ensureControls(page);
    await page.locator('#formatBadge').click();
  } else {
    await ensureControls(page);
    await page.locator('#settingsBtn').click();
  }
  await page.waitForFunction(() => window.__vrflowTest.getState().drawerOpen);
  await page.waitForTimeout(330);
}

export async function closeSettings(page) {
  const open = await page.evaluate(() => window.__vrflowTest.getState().drawerOpen);
  if (!open) return;
  await page.locator('#closeSettingsBtn').click();
  await page.waitForFunction(() => !window.__vrflowTest.getState().drawerOpen);
  await page.waitForTimeout(340);
}

export async function setDrawerRange(page, id, value, { keepOpen = true } = {}) {
  await openSettings(page);
  await page.locator(`#${id}`).evaluate((element, next) => {
    element.value = String(next);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await page.waitForTimeout(20);
  if (!keepOpen) await closeSettings(page);
}

export async function setDrawerRanges(page, entries, { keepOpen = false } = {}) {
  await openSettings(page);
  for (const [id, value] of Object.entries(entries)) {
    await page.locator(`#${id}`).evaluate((element, next) => {
      element.value = String(next);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  }
  await page.waitForTimeout(30);
  if (!keepOpen) await closeSettings(page);
}

export async function setDrawerSelect(page, id, value, { keepOpen = false } = {}) {
  await openSettings(page);
  await page.selectOption(`#${id}`, value);
  await page.waitForTimeout(30);
  if (!keepOpen) await closeSettings(page);
}

export async function setDrawerSwitch(page, id, checked, { keepOpen = false } = {}) {
  await openSettings(page);
  await page.locator(`#${id}`).evaluate((element, next) => {
    if (element.checked !== next) element.click();
  }, Boolean(checked));
  await page.waitForTimeout(20);
  if (!keepOpen) await closeSettings(page);
}

export async function setEye(page, eye, { keepOpen = false } = {}) {
  await openSettings(page);
  await page.locator(`input[name="eye"][value="${eye}"]`).evaluate((element, next) => {
    if (element.checked !== next) element.click();
  }, true);
  await page.waitForTimeout(20);
  if (!keepOpen) await closeSettings(page);
}

export async function getReferenceChecks(page, points) {
  return page.evaluate(async (normalizedPoints) => {
    const { computeSourceUv, getEyeRect } = await import(new URL('js/projection.js', document.baseURI).href);
    const state = window.__vrflowTest.getState();
    const video = document.querySelector('#video');
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const sampleReference = (u, v) => {
      const x = u * canvas.width - 0.5;
      const y = v * canvas.height - 0.5;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const result = [0, 0, 0];
      const taps = [
        [0, 0, (1 - fx) * (1 - fy)],
        [1, 0, fx * (1 - fy)],
        [0, 1, (1 - fx) * fy],
        [1, 1, fx * fy],
      ];
      for (const [dx, dy, weight] of taps) {
        const px = Math.max(0, Math.min(canvas.width - 1, x0 + dx));
        const py = Math.max(0, Math.min(canvas.height - 1, y0 + dy));
        const index = (py * canvas.width + px) * 4;
        result[0] += image.data[index] * weight;
        result[1] += image.data[index + 1] * weight;
        result[2] += image.data[index + 2] * weight;
      }
      return result.map((value) => Math.round(value));
    };
    const actual = window.__vrflowTest.sample(normalizedPoints);
    const aspect = state.canvas.width / state.canvas.height;
    const checks = [];
    for (let i = 0; i < normalizedPoints.length; i += 1) {
      const [px, py] = normalizedPoints[i];
      // readPixel floors the normalized point to an actual output pixel. Match
      // the reference to that pixel centre instead of the mathematical point.
      const pixelX = Math.max(0, Math.min(state.canvas.width - 1, Math.floor(px * state.canvas.width)));
      const pixelY = Math.max(0, Math.min(state.canvas.height - 1, Math.floor(py * state.canvas.height)));
      const ndcX = ((pixelX + 0.5) / state.canvas.width) * 2 - 1;
      const ndcY = 1 - ((pixelY + 0.5) / state.canvas.height) * 2;
      const uv = computeSourceUv(ndcX, ndcY, { ...state, aspect });
      let expected = [5, 8, 14];
      if (uv.valid) {
        const rect = getEyeRect(state.layout, state.eye);
        const eyeWidth = rect.w * canvas.width;
        const periodic = state.projection === 'vr360' && state.viewMode !== 'raw'
          && eyeWidth >= 2 && Math.abs(eyeWidth - Math.round(eyeWidth)) < 1e-6;
        if (periodic) {
          // Mirror GLSL sampleEyeTexture(): periodic horizontal texel taps
          // across the first/last columns within the selected eye rectangle.
          const widthPx = Math.round(eyeWidth);
          const basePx = Math.round(rect.x * canvas.width);
          const wrapped = ((uv.eyeU % 1) + 1) % 1;
          const x = wrapped * widthPx - 0.5;
          const x0 = Math.floor(x);
          const fx = x - x0;
          const i0 = ((x0 % widthPx) + widthPx) % widthPx;
          const i1 = (i0 + 1) % widthPx;
          const v = Math.min(
            rect.y + rect.h - 0.5 / canvas.height,
            Math.max(rect.y + 0.5 / canvas.height, rect.y + Math.max(0, Math.min(1, uv.eyeV)) * rect.h),
          );
          const c0 = sampleReference((basePx + i0 + 0.5) / canvas.width, v);
          const c1 = sampleReference((basePx + i1 + 0.5) / canvas.width, v);
          expected = c0.map((value, channel) => Math.round(value * (1 - fx) + c1[channel] * fx));
        } else {
          expected = sampleReference(uv.u, uv.v);
        }
      }
      const got = actual[i].slice(0, 3);
      checks.push({
        point: [px, py],
        pixel: [pixelX, pixelY],
        ndc: [ndcX, ndcY],
        uv,
        expected,
        actual: got,
        diff: got.map((value, index) => value - expected[index]),
      });
    }
    return checks;
  }, points);
}

export function maxAbsDiff(checks) {
  let max = 0;
  for (const check of checks) {
    for (const value of check.diff) max = Math.max(max, Math.abs(value));
  }
  return max;
}

export function assertChecksClose(assert, checks, tolerance = 8) {
  for (const check of checks) {
    if (!check.uv.valid) {
      assert.ok(check.actual.every((value, index) => Math.abs(value - [5, 8, 14][index]) <= 1),
        `invalid direction should be background at ${check.ndc}: ${JSON.stringify(check)}`);
      continue;
    }
    assert.ok(check.diff.every((value) => Math.abs(value) <= tolerance),
      `pixel mismatch at ndc=${JSON.stringify(check.ndc)} uv=${JSON.stringify(check.uv)} expected=${check.expected} got=${check.actual} diff=${check.diff}`);
  }
}

export function rgbDistance(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

export async function waitForRecord(page, predicate = null) {
  const start = Date.now();
  while (Date.now() - start < 8000) {
    const record = await page.evaluate(() => window.__vrflowTest.getLatestRecord());
    if (record && (!predicate || predicate(record))) return record;
    await page.waitForTimeout(120);
  }
  throw new Error('record was not saved in time');
}
