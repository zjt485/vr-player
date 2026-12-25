import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createStaticServer } from '../serve.mjs';
import {
  ROOT,
  assertChecksClose,
  createTestPage,
  ensureControls,
  fixturePath,
  getReferenceChecks,
  launchTestBrowser,
  openFixture,
  pausePlayback,
  seekToPaused,
  setDrawerSelect,
  waitForPlayback,
} from './helpers.mjs';

let server;
let browser;
let origin;
let baseUrl;

async function readCacheSnapshot(page) {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const snapshot = {};
    for (const name of names) {
      const cache = await caches.open(name);
      snapshot[name] = (await cache.keys()).map((request) => request.url);
    }
    return snapshot;
  });
}

async function waitForCacheSnapshot(page, predicate, timeout = 20000) {
  const started = Date.now();
  let snapshot;
  while (Date.now() - started < timeout) {
    snapshot = await readCacheSnapshot(page);
    if (predicate(snapshot)) return snapshot;
    await page.waitForTimeout(150);
  }
  throw new Error(`cache condition not reached: ${JSON.stringify(Object.keys(snapshot || {}))}`);
}

before(async () => {
  server = createStaticServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  baseUrl = `${origin}/vr-player/`;
  browser = await launchTestBrowser();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('PWA assets use /vr-player/ relative URLs, standalone manifest, real icon dimensions and safe cache list', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#05070c');
  assert.ok(manifest.name.includes('VRFlow'));
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  const icons = [];
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('./assets/icons/'), `manifest icon should be relative: ${icon.src}`);
    const file = path.join(ROOT, icon.src.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(file), `missing icon ${file}`);
    const png = PNG.sync.read(fs.readFileSync(file));
    const [expectedWidth, expectedHeight] = icon.sizes.split('x').map(Number);
    assert.equal(png.width, expectedWidth);
    assert.equal(png.height, expectedHeight);
    icons.push({ sizes: icon.sizes, purpose: icon.purpose });
  }
  assert.ok(icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any'));
  assert.ok(icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'));
  assert.ok(icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));
  const touch = PNG.sync.read(fs.readFileSync(path.join(ROOT, 'assets/icons/apple-touch-icon.png')));
  assert.deepEqual([touch.width, touch.height], [180, 180]);
  assert.ok(fs.existsSync(path.join(ROOT, '.nojekyll')), '.nojekyll must exist for GitHub Pages');

  const swSource = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(swSource, /const CACHE_PREFIX = 'vrflow-static-'/);
  assert.match(swSource, /const CACHE_VERSION = '1\.0\.0'/);
  const assetBlock = swSource.match(/const ASSET_PATHS = \[([\s\S]*?)\];/);
  assert.ok(assetBlock, 'sw.js should enumerate its app-shell asset list');
  const assetPaths = [...assetBlock[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  for (const asset of assetPaths) {
    assert.ok(asset.startsWith('./'), `service worker asset must be relative: ${asset}`);
    const relative = asset === './' ? 'index.html' : asset.slice(2);
    assert.ok(fs.existsSync(path.join(ROOT, relative)), `service worker caches a missing file: ${asset}`);
  }
  for (const needed of ['./', './index.html', './css/style.css', './js/main.js', './js/renderer.js',
    './js/shaders/vertex.glsl', './js/shaders/fragment.glsl', './manifest.webmanifest', './assets/icons/icon-192.png']) {
    assert.ok(assetPaths.includes(needed), `service worker asset list is missing ${needed}`);
  }
  assert.equal(assetPaths.some((asset) => /\.(mp4|webm|mov|mkv|m4v)$/i.test(asset) || /tests\//i.test(asset)), false);
  assert.ok(fs.existsSync(path.join(ROOT, 'js/shaders/fragment.glsl')));
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
  assert.match(html, /href="\.\/css\/style\.css"/);
  assert.match(html, /src="\.\/js\/main\.js"/);
  assert.doesNotMatch(html, /(?:src|href)="https?:\/\//, 'app HTML must not reference external HTTP assets');
});

test('Sub-path service worker: versioned cache, old-cache cleanup, offline reopen/playback, no external or uploaded data', { timeout: 120000 }, async () => {
  const runtime = await createTestPage(browser, baseUrl, {});
  const { context, page, requests, pageErrors, consoleErrors } = runtime;
  let upgradedSource = null;
  try {
    await page.evaluate(async () => {
      const ready = await Promise.race([
        navigator.serviceWorker.ready.then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
      ]);
      return ready;
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 15000 });
    const registration = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return {
        scope: reg?.scope || null,
        controller: navigator.serviceWorker.controller?.scriptURL || null,
        state: reg?.active?.state || null,
      };
    });
    assert.equal(registration.scope, baseUrl);
    assert.equal(registration.controller, `${baseUrl}sw.js`);
    assert.ok(['activated', 'activating'].includes(registration.state));

    const snapshot = await waitForCacheSnapshot(page,
      (state) => Boolean(state['vrflow-static-1.0.0'] && state['vrflow-static-1.0.0'].length >= 20), 15000);
    assert.deepEqual(Object.keys(snapshot), ['vrflow-static-1.0.0']);
    const cached = snapshot['vrflow-static-1.0.0'];
    assert.ok(cached.length >= 20);
    for (const url of cached) {
      assert.ok(url.startsWith(baseUrl), `cache contains a URL outside the /vr-player/ scope: ${url}`);
      assert.equal(/[?#]/.test(url), false, `static cache key should not carry query/hash: ${url}`);
      assert.equal(/\.(mp4|webm|mov|mkv|m4v)$/i.test(url), false, `cache must never include video media: ${url}`);
      assert.equal(url.includes('/tests/'), false, `cache must not include test fixtures: ${url}`);
    }
    for (const must of [`${baseUrl}`, `${baseUrl}index.html`, `${baseUrl}css/style.css`,
      `${baseUrl}js/main.js`, `${baseUrl}js/shaders/fragment.glsl`, `${baseUrl}manifest.webmanifest`,
      `${baseUrl}assets/icons/icon-192.png`]) {
      assert.ok(cached.includes(must), `app shell cache is missing ${must}`);
    }

    // Icons and manifest remain reachable over the same /vr-player/ base.
    const manifestResponse = await fetch(new URL('manifest.webmanifest', baseUrl));
    assert.equal(manifestResponse.status, 200);
    const fetchedManifest = await manifestResponse.json();
    assert.equal(fetchedManifest.start_url, './');
    for (const icon of fetchedManifest.icons) {
      const response = await fetch(new URL(icon.src, baseUrl));
      assert.equal(response.status, 200, `icon fetch failed: ${icon.src}`);
      assert.equal(response.headers.get('content-type'), 'image/png');
    }

    // Simulate publishing a new service worker version: old vrflow-static-* caches must be removed.
    const swSource = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    upgradedSource = swSource.replace("const CACHE_VERSION = '1.0.0';", "const CACHE_VERSION = '1.0.1';");
    assert.notEqual(upgradedSource, swSource);
    server.swOverride = upgradedSource;
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
    });
    const upgradedSnapshot = await waitForCacheSnapshot(page,
      (state) => Boolean(state['vrflow-static-1.0.1'] && !state['vrflow-static-1.0.0']), 20000);
    assert.deepEqual(Object.keys(upgradedSnapshot), ['vrflow-static-1.0.1']);
    assert.ok(upgradedSnapshot['vrflow-static-1.0.1'].some((url) => url.endsWith('/js/main.js')));
    assert.ok(upgradedSnapshot['vrflow-static-1.0.1'].some((url) => url.endsWith('/js/shaders/fragment.glsl')));

    // Offline navigation/reopen from cache, choose a local file, real WebGL pixels still work.
    await context.setOffline(true);
    await page.reload({ waitUntil: 'load', timeout: 20000 });
    await page.waitForFunction(() => Boolean(window.__vrflowTest), null, { timeout: 15000 });
    await page.locator('#openVideoHome').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    const offlineCacheBefore = await readCacheSnapshot(page);
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    const checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(checks[0].actual.every((value) => value >= 235));
    const offlineState = await page.evaluate(() => window.__vrflowTest.getState());
    assert.equal(offlineState.playerActive, true);
    assert.equal(offlineState.pipelineActive, true);
    assert.equal(offlineState.swControlled, true);
    assert.ok((await page.evaluate(() => document.querySelector('#video').currentSrc)).startsWith('blob:'));
    const offlineCacheAfter = await readCacheSnapshot(page);
    assert.deepEqual(Object.keys(offlineCacheAfter), ['vrflow-static-1.0.1']);
    assert.equal(offlineCacheAfter['vrflow-static-1.0.1'].length, offlineCacheBefore['vrflow-static-1.0.1'].length);
    for (const url of offlineCacheAfter['vrflow-static-1.0.1']) {
      assert.equal(/\.(mp4|webm|mov|mkv|m4v)$/i.test(url) || url.includes('/tests/'), false);
    }

    // Privacy: only same-origin app assets and local blob playback URLs; no POST or user media requests.
    for (const request of requests) {
      assert.equal(request.method, 'GET', `unexpected HTTP method ${request.method} for ${request.url}`);
      assert.equal(request.postData, null, `unexpected request body for ${request.url}`);
      if (request.url.startsWith('blob:')) continue;
      assert.ok(request.url.startsWith(baseUrl), `unexpected external request: ${request.url}`);
      assert.equal(request.url.includes('vr180-sbs.mp4') || request.url.includes('/tests/fixtures/'), false,
        `local media must not be uploaded/fetched over HTTP: ${request.url}`);
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(consoleErrors, []);
  } finally {
    server.swOverride = null;
    await context.setOffline(false).catch(() => {});
    await context.close();
  }
});
