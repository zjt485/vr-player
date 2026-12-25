import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import {
  assertChecksClose,
  closeSettings,
  createTestPage,
  ensureControls,
  fixtureBuffer,
  fixturePath,
  getReferenceChecks,
  launchTestBrowser,
  maxAbsDiff,
  openFixture,
  openSettings,
  pausePlayback,
  playPlayback,
  rgbDistance,
  seekToPaused,
  seekViaUi,
  setDrawerRange,
  setDrawerRanges,
  setDrawerSelect,
  setDrawerSwitch,
  setEye,
  switchFixture,
  waitForPlayback,
  waitForRecord,
  waitForTime,
} from './helpers.mjs';

let server;
let browser;
let baseUrl;

const stateOf = (page) => page.evaluate(() => window.__vrflowTest.getState());

async function withPage(options, fn, { allowConsoleErrors = false } = {}) {
  const runtime = await createTestPage(browser, baseUrl, options);
  try {
    await fn(runtime);
    assert.deepEqual(runtime.pageErrors, [], `unexpected page errors: ${runtime.pageErrors.join('\n')}`);
    if (!allowConsoleErrors) {
      assert.deepEqual(runtime.consoleErrors, [], `unexpected console errors: ${runtime.consoleErrors.join('\n')}`);
    }
  } finally {
    await runtime.context.close();
  }
}

before(async () => {
  server = createStaticServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/vr-player/`;
  browser = await launchTestBrowser();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('VR180 SBS real pixels: center, yaw, pitch, edges, eyes, reverse layout and boundary limit', { timeout: 150000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    let state = await stateOf(page);
    assert.equal(state.projection, 'vr180');
    assert.equal(state.layout, 'sbs-lr');
    assert.equal(state.eye, 'left');
    assert.equal(state.detection.confidence, 'strong');
    assert.match(await page.locator('#formatBadge').textContent(), /VR180.*SBS LR/);

    await pausePlayback(page);
    await seekViaUi(page, 0.5);
    await waitForTime(page, 0.5, 0.12);
    await page.waitForTimeout(80);
    await page.evaluate(() => window.__vrflowTest.captureNow());

    let checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(checks[0].actual.every((value) => value >= 235), `center marker should be white, got ${checks[0].actual}`);
    assert.ok(Math.abs(checks[0].uv.eyeU - 0.5) < 1e-3 && Math.abs(checks[0].uv.eyeV - 0.5) < 1e-3);
    assert.ok(Math.abs(checks[0].uv.u - 0.25) < 1e-3 && Math.abs(checks[0].uv.v - 0.5) < 1e-3);

    // Four edges and corners must be finite, visible, and match the decoded frame.
    const edgePoints = [
      [0.02, 0.5], [0.98, 0.5], [0.5, 0.02], [0.5, 0.98],
      [0.02, 0.02], [0.98, 0.98],
    ];
    const edgeChecks = await getReferenceChecks(page, edgePoints);
    assertChecksClose(assert, edgeChecks, 8);
    for (const check of edgeChecks) {
      assert.equal(check.uv.valid, true);
      assert.ok(Number.isFinite(check.actual[0]) && Number.isFinite(check.actual[1]) && Number.isFinite(check.actual[2]));
      assert.ok(rgbDistance(check.actual, [5, 8, 14]) > 20, 'edge/corner should not be background');
    }

    // +yaw 45 center -> eye-u 0.75 -> whole SBS LR left u=0.375.
    await setDrawerRanges(page, { yawRange: 45, pitchRange: 0, rollRange: 0 });
    state = await stateOf(page);
    assert.equal(Math.round(state.yaw), 45);
    checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(Math.abs(checks[0].uv.eyeU - 0.75) < 1e-3);
    assert.ok(Math.abs(checks[0].uv.u - 0.375) < 1e-3);
    assert.ok(rgbDistance(checks[0].actual, [255, 255, 255]) > 40, 'yaw 45 should no longer hit the white center marker');

    // +pitch 30 center -> eye-v 1/3.
    await setDrawerRanges(page, { yawRange: 0, pitchRange: 30, rollRange: 0 });
    checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(Math.abs(checks[0].uv.eyeV - 1 / 3) < 1e-3);
    assert.ok(Math.abs(checks[0].uv.v - 1 / 3) < 1e-3);

    // A warm arrow near the top-left of the left eye proves the texture is not vertically
    // flipped or mirrored: the inverse ray must land on source pixel (140, 104).
    await setDrawerRanges(page, { yawRange: -41, pitchRange: 53, rollRange: 0 });
    const arrowCheck = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, arrowCheck, 16);
    assert.equal(arrowCheck[0].uv.valid, true);
    assert.ok(Math.abs(arrowCheck[0].uv.eyeU - (0.5 - 41 / 180)) < 1e-3);
    assert.ok(Math.abs(arrowCheck[0].uv.eyeV - (0.5 - 53 / 180)) < 1e-3);
    assert.ok(arrowCheck[0].actual[0] > 160 && arrowCheck[0].actual[1] > 110,
      `top arrow should be warm yellow, got ${arrowCheck[0].actual}`);

    // Roll plus yaw/pitch at an off-axis pixel catches mirror/order mistakes.
    await setDrawerRanges(page, { yawRange: 20, pitchRange: -10, rollRange: 12 });
    const tilted = await getReferenceChecks(page, [[0.27, 0.31], [0.74, 0.68], [0.43, 0.22]]);
    assertChecksClose(assert, tilted, 8);
    assert.ok(tilted.every((check) => check.uv.valid));
    await ensureControls(page);
    await page.locator('#resetBtn').click();
    state = await stateOf(page);
    assert.deepEqual([state.yaw, state.pitch, state.roll, state.hfov], [0, 0, 0, 90]);

    // Right eye uses the other half of the SBS source.
    await setEye(page, 'right');
    checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(Math.abs(checks[0].uv.u - 0.75) < 1e-3);

    // Reverse layout and eye isolation on a colored, non-center region.
    await setDrawerRanges(page, { yawRange: -20, pitchRange: 15, rollRange: 0 });
    const region = [[0.25, 0.25], [0.4, 0.7], [0.75, 0.35], [0.8, 0.8]];
    const lrChecks = await getReferenceChecks(page, region);
    assertChecksClose(assert, lrChecks, 8);
    await setDrawerSelect(page, 'layoutSelect', 'sbs-rl');
    const rlChecks = await getReferenceChecks(page, region);
    assertChecksClose(assert, rlChecks, 8);
    assert.ok(lrChecks.some((check) => check.uv.valid
      && rgbDistance(check.actual, rlChecks[lrChecks.indexOf(check)].actual) > 60),
    'LR and RL left-eye views should read different eye halves');

    // Back to defaults, then test out-of-hemisphere and the VR180 boundary switch.
    await setDrawerSelect(page, 'layoutSelect', 'sbs-lr');
    await setEye(page, 'left');
    await setDrawerRanges(page, { yawRange: 0, pitchRange: 0, rollRange: 0, hfovRange: 90 });
    assert.equal((await stateOf(page)).vr180Limit, false);
    await setDrawerRanges(page, { yawRange: 120 });
    assert.equal(Math.round((await stateOf(page)).yaw), 120);
    checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assert.equal(checks[0].uv.valid, false);
    assert.ok(rgbDistance(checks[0].actual, [5, 8, 14]) <= 1, 'outside VR180 must be background, not the other eye');

    await setDrawerSwitch(page, 'vr180LimitToggle', true);
    state = await stateOf(page);
    assert.ok(Math.abs(state.yaw - 45) < 1e-6);
    checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assert.equal(checks[0].uv.valid, true);
    assertChecksClose(assert, checks, 8);
    await setDrawerSwitch(page, 'vr180LimitToggle', false);
    await setDrawerRanges(page, { yawRange: 89, pitchRange: 0, rollRange: 0 });
    const nearBoundary = await getReferenceChecks(page, [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.4, 0.3]]);
    assertChecksClose(assert, nearBoundary, 8);
  });
});

test('Projection modes genuinely differ: rectilinear, cylindrical low-distortion, raw, VR360 seam, fisheye', { timeout: 150000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('flat-16x9.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    let state = await stateOf(page);
    assert.deepEqual([state.projection, state.layout], ['flat', 'mono']);
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    await setDrawerRanges(page, { yawRange: 25, pitchRange: 10, rollRange: 0 });
    // Keep the original detail probes and add a regular grid: after the
    // cylindrical vertical scale was corrected (no tan(hFov/2) stretch),
    // five isolated points can coincide on the same uniform background in
    // two modes. The grid keeps the "genuinely different pixels" assertion
    // meaningful instead of relying on one lucky sample.
    const detailPoints = [[0.4, 0.4], [0.46, 0.53], [0.56, 0.48], [0.6, 0.62], [0.38, 0.6]];
    const points = [...detailPoints];
    for (let iy = 0; iy < 8; iy += 1) {
      for (let ix = 0; ix < 8; ix += 1) points.push([0.15 + ix * 0.1, 0.15 + iy * 0.1]);
    }
    const rect = await getReferenceChecks(page, points);
    assertChecksClose(assert, rect, 8);
    assert.ok(rect.slice(0, detailPoints.length).every((check) => check.uv.valid));

    await setDrawerSelect(page, 'viewModeSelect', 'cylindrical');
    const cylindrical = await getReferenceChecks(page, points);
    assertChecksClose(assert, cylindrical, 8);
    await setDrawerSelect(page, 'viewModeSelect', 'raw');
    const raw = await getReferenceChecks(page, points);
    assertChecksClose(assert, raw, 8);
    const gridDifference = (a, b) => a.reduce((sum, check, index) => sum + rgbDistance(check.actual, b[index].actual), 0);
    assert.ok(gridDifference(rect, cylindrical) > 100, 'rectilinear and cylindrical must produce visibly different pixels');
    assert.ok(gridDifference(cylindrical, raw) > 100, 'cylindrical and raw must differ');
    assert.ok(gridDifference(rect, raw) > 100, 'rectilinear and raw must differ');

    // VR360 mono: yaw 45 maps center to u=0.625; seam at yaw 180 remains finite/visible.
    await switchFixture(page, fixturePath('vr360-mono.mp4'));
    await waitForPlayback(page);
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    state = await stateOf(page);
    assert.deepEqual([state.projection, state.layout], ['vr360', 'mono']);
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await setDrawerRanges(page, { yawRange: 45, pitchRange: 0, rollRange: 0 });
    let checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(Math.abs(checks[0].uv.eyeU - 0.625) < 1e-3);
    assert.ok(Math.abs(checks[0].uv.u - 0.625) < 1e-3);
    await setDrawerRanges(page, { yawRange: 180 });
    checks = await getReferenceChecks(page, [[0.5, 0.5], [0.45, 0.5], [0.55, 0.5], [0.5, 0.15], [0.5, 0.85]]);
    assertChecksClose(assert, checks, 8);
    for (const check of checks) {
      assert.equal(check.uv.valid, true);
      assert.ok(check.uv.u >= 0 && check.uv.u <= 1);
      assert.ok(Number.isFinite(check.actual[0]));
      assert.ok(rgbDistance(check.actual, [5, 8, 14]) > 20);
    }

    // High-contrast seam: first/last columns must be bilinearly blended across U
    // (periodic inside VR360), not independently clamped to a hard edge.
    await switchFixture(page, fixturePath('vr360-seam.mp4'));
    await waitForPlayback(page);
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    state = await stateOf(page);
    assert.deepEqual([state.projection, state.layout], ['vr360', 'mono']);
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await setDrawerRanges(page, { yawRange: 180, pitchRange: 0, rollRange: 0 });
    const seamPoints = [[0.5, 0.5], [0.4992, 0.5], [0.5008, 0.5], [0.4996, 0.2], [0.5004, 0.8]];
    const seamChecks = await getReferenceChecks(page, seamPoints);
    assertChecksClose(assert, seamChecks, 8);
    assert.ok(seamChecks.every((check) => check.uv.valid));
    const seamCenter = seamChecks[0].actual;
    assert.ok(seamCenter[0] > 90 && seamCenter[2] > 90,
      `VR360 seam must mix first/last red/blue columns, got ${seamCenter}`);

    // Fisheye 180: center, custom FOV, center/radius, outside circle.
    await switchFixture(page, fixturePath('fisheye180.mp4'));
    await waitForPlayback(page);
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    state = await stateOf(page);
    assert.deepEqual([state.projection, state.layout], ['fisheye', 'mono']);
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    checks = await getReferenceChecks(page, [[0.5, 0.5], [0.2, 0.2], [0.8, 0.8]]);
    assertChecksClose(assert, checks, 8);
    assert.ok(Math.abs(checks[0].uv.eyeU - 0.5) < 1e-3 && Math.abs(checks[0].uv.eyeV - 0.5) < 1e-3);
    assert.ok(checks[0].actual.every((value) => value >= 220), 'fisheye center marker should be visible');

    await setDrawerRanges(page, { lensFovRange: 60, yawRange: 45, pitchRange: 0, rollRange: 0 });
    checks = await getReferenceChecks(page, [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75]]);
    assert.equal(checks[0].uv.valid, false);
    assert.ok(rgbDistance(checks[0].actual, [5, 8, 14]) <= 1);
    assertChecksClose(assert, checks, 8);
    assert.ok(checks.slice(1).some((check) => check.uv.valid && rgbDistance(check.actual, [5, 8, 14]) > 20));

    await setDrawerRanges(page, {
      lensFovRange: 180, lensCenterXRange: 0.38, lensCenterYRange: 0.42,
      lensRadiusRange: 0.7, yawRange: 0, pitchRange: 0, rollRange: 0,
    });
    let calibrated = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, calibrated, 8);
    assert.ok(Math.abs(calibrated[0].uv.eyeU - 0.38) < 1e-3);
    assert.ok(Math.abs(calibrated[0].uv.eyeV - 0.42) < 1e-3);
    assert.ok(Math.abs(calibrated[0].uv.u - 0.38) < 1e-3);
    assert.ok(Math.abs(calibrated[0].uv.v - 0.42) < 1e-3);
    await setDrawerRanges(page, { yawRange: 25, pitchRange: -8, rollRange: 0 });
    calibrated = await getReferenceChecks(page, [[0.5, 0.5], [0.1, 0.1], [0.85, 0.65]]);
    assertChecksClose(assert, calibrated, 8);

    // Lens centre (0, 0) is legal and must not be treated as an unset 0.5.
    await setDrawerRanges(page, {
      lensCenterXRange: 0, lensCenterYRange: 0, lensRadiusRange: 1, lensFovRange: 180,
      yawRange: 0, pitchRange: 0, rollRange: 0,
    });
    const zeroCenter = await getReferenceChecks(page, [[0.5, 0.5], [0.52, 0.52]]);
    assert.equal(zeroCenter[0].uv.valid, true);
    assert.ok(zeroCenter[0].uv.eyeU < 0.01 && zeroCenter[0].uv.eyeV < 0.01);
    assertChecksClose(assert, zeroCenter, 8);
  });
});

test('Aspect presets change the display rectangle without stretching; simulated safe insets distinguish adaptive and fill', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    await openSettings(page);
    const landscapeDrawer = await page.locator('#settingsDrawer').boundingBox();
    assert.ok(landscapeDrawer.x > 500 && landscapeDrawer.width <= 400.5
      && Math.abs(landscapeDrawer.height - 720) <= 1,
    `landscape settings should be a side drawer: ${JSON.stringify(landscapeDrawer)}`);
    const points = [[0.5, 0.5], [0.32, 0.28], [0.7, 0.7]];
    const modes = [
      ['16:9', 16 / 9], ['21:9', 21 / 9], ['4:3', 4 / 3],
      ['1:1', 1], ['9:16', 9 / 16],
    ];
    for (const [mode, ratio] of modes) {
      await page.selectOption('#aspectSelect', mode);
      await page.waitForTimeout(110);
      const state = await stateOf(page);
      assert.equal(state.aspectMode, mode);
      assert.ok(Math.abs(state.viewport.width / state.viewport.height - ratio) < 0.02,
        `${mode} should use the requested viewport ratio, got ${state.viewport.width}x${state.viewport.height}`);
      const checks = await getReferenceChecks(page, points);
      assertChecksClose(assert, checks, 32);
      assert.ok(checks.every((check) => check.uv.valid), `${mode} should keep the sampled rays valid`);
    }

    // Simulate notch/navigation insets to verify adaptive respects safe area while fill ignores it.
    await page.selectOption('#aspectSelect', 'adaptive');
    await page.waitForTimeout(80);
    await page.evaluate(() => {
      document.querySelector('#safeBox').style.inset = '59px 0px 34px 0px';
      window.__vrflowTest.redraw();
    });
    let state = await stateOf(page);
    assert.deepEqual([state.viewport.width, state.viewport.height], [1280, 720 - 59 - 34]);
    let viewportBox = await page.locator('#viewport').boundingBox();
    assert.ok(Math.abs(viewportBox.y - 59) <= 1, `adaptive viewport should start below the top safe inset: ${JSON.stringify(viewportBox)}`);
    assert.ok(Math.abs(viewportBox.y + viewportBox.height - (720 - 34)) <= 1,
      `adaptive viewport should end above the bottom safe inset: ${JSON.stringify(viewportBox)}`);
    await page.selectOption('#aspectSelect', 'fill');
    await page.waitForTimeout(90);
    state = await stateOf(page);
    assert.deepEqual([state.viewport.width, state.viewport.height], [1280, 720]);
    viewportBox = await page.locator('#viewport').boundingBox();
    assert.ok(Math.abs(viewportBox.y) <= 1 && Math.abs(viewportBox.y + viewportBox.height - 720) <= 1,
      `fill viewport should ignore safe insets: ${JSON.stringify(viewportBox)}`);
    await page.selectOption('#aspectSelect', 'adaptive');
    await page.waitForTimeout(80);
    await page.evaluate(() => {
      document.querySelector('#safeBox').style.inset = '';
      window.__vrflowTest.redraw();
    });
    await closeSettings(page);
    assert.equal((await stateOf(page)).viewport.width, 1280);
    assert.equal((await stateOf(page)).viewport.height, 720);
  });
});

test('Shader parity for calibration offsets/rotation and Mono, TB, BT eye layouts', { timeout: 120000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    const points = [[0.5, 0.5], [0.35, 0.3], [0.65, 0.7]];
    await setDrawerRanges(page, {
      offsetXRange: 0.08, offsetYRange: -0.04, imageRotationRange: 18,
      hfovRange: 82, yawRange: -12, pitchRange: 8, rollRange: 0,
    });
    const calibrated = await getReferenceChecks(page, points);
    assert.ok(calibrated.every((check) => check.uv.valid));
    assertChecksClose(assert, calibrated, 32);

    await setDrawerRanges(page, {
      offsetXRange: 0, offsetYRange: 0, imageRotationRange: 0,
      hfovRange: 90, yawRange: 0, pitchRange: 0, rollRange: 0,
    });
    for (const layout of ['mono', 'tb', 'bt']) {
      await setDrawerSelect(page, 'layoutSelect', layout);
      for (const eye of ['left', 'right']) {
        await setEye(page, eye);
        const state = await stateOf(page);
        assert.equal(state.layout, layout);
        assert.equal(state.eye, eye);
        const checks = await getReferenceChecks(page, points);
        assert.ok(checks.every((check) => check.uv.valid), `${layout}/${eye} should stay in bounds`);
        assertChecksClose(assert, checks, 32);
      }
    }
  });
});

test('Desktop drag-and-drop on the home page opens the dropped video', { timeout: 60000 }, async () => {
  await withPage({}, async ({ page }) => {
    const base64 = fixtureBuffer('vr180-sbs.mp4').toString('base64');
    const result = await page.evaluate(async (encoded) => {
      const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      const file = new File([bytes], 'VR180_SBS_drop.mp4', {
        type: 'video/mp4', lastModified: 1700000000123,
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      window.dispatchEvent(new DragEvent('dragenter', {
        bubbles: true, cancelable: true, dataTransfer: transfer,
      }));
      const overlayShown = document.querySelector('#homeView').classList.contains('is-dragging');
      window.dispatchEvent(new DragEvent('dragover', {
        bubbles: true, cancelable: true, dataTransfer: transfer,
      }));
      window.dispatchEvent(new DragEvent('drop', {
        bubbles: true, cancelable: true, dataTransfer: transfer,
      }));
      return { overlayShown };
    }, base64);
    assert.equal(result.overlayShown, true);
    await waitForPlayback(page);
    const state = await stateOf(page);
    assert.equal(state.playerActive, true);
    assert.deepEqual([state.projection, state.layout], ['vr180', 'sbs-lr']);
    assert.equal(state.detection.confidence, 'strong');
    assert.equal(await page.locator('#fileName').textContent(), 'VR180_SBS_drop.mp4');
    assert.equal(await page.locator('#homeView').evaluate((element) => element.classList.contains('is-dragging')), false);
  });
});

test('Paused seek immediately redraws with the new decoded frame (time-coded pixels)', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-timecode.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekViaUi(page, 0.1);
    await waitForTime(page, 0.1, 0.12);
    await page.waitForTimeout(80);
    const centers = [];
    for (const target of [0.6, 1.6, 2.6, 3.6]) {
      const before = (await stateOf(page)).metrics.frameUploads;
      await seekViaUi(page, target);
      await waitForTime(page, target, 0.12);
      await page.waitForFunction((previous) => window.__vrflowTest.getState().metrics.frameUploads > previous, before, { timeout: 4000 });
      const checks = await getReferenceChecks(page, [[0.5, 0.5]]);
      assertChecksClose(assert, checks, 8);
      centers.push(checks[0].actual);
    }
    for (let i = 0; i < centers.length; i += 1) {
      for (let j = i + 1; j < centers.length; j += 1) {
        assert.ok(rgbDistance(centers[i], centers[j]) > 120,
          `time-coded centers at ${i} and ${j} should differ: ${centers[i]} vs ${centers[j]}`);
      }
    }
  });
});

test('Transport controls: ±10s, speeds, mute, single loop and A-B loop', { timeout: 120000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await pausePlayback(page);
    await seekToPaused(page, 5);
    assert.ok(Math.abs((await stateOf(page)).video.currentTime - 5) < 0.2);

    await page.locator('#forwardBtn').click();
    await waitForTime(page, 15, 0.25);
    await page.locator('#forwardBtn').click();
    await waitForTime(page, 25, 0.25);
    await page.locator('#rewindBtn').click();
    await waitForTime(page, 15, 0.25);
    assert.equal((await stateOf(page)).video.paused, true);

    const rateValues = await page.locator('#speedSelect option').evaluateAll((options) => options.map((option) => option.value));
    assert.deepEqual(rateValues, ['0.5', '0.75', '1', '1.25', '1.5', '2']);
    for (const rate of ['0.5', '0.75', '1.25', '1.5', '2', '1']) {
      await page.locator('#speedSelect').selectOption(rate);
      const current = await stateOf(page);
      assert.equal(current.video.playbackRate, Number(rate));
      assert.equal(current.playbackRate, Number(rate));
    }

    await page.locator('#muteBtn').click();
    let state = await stateOf(page);
    assert.equal(state.video.muted, true);
    assert.equal(state.muted, true);
    assert.equal(await page.locator('#muteBtn').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#muteIcon').isHidden(), false);
    assert.equal(await page.locator('#volumeIcon').isHidden(), true);
    await page.locator('#muteBtn').click();
    state = await stateOf(page);
    assert.equal(state.video.muted, false);
    assert.equal(state.muted, false);

    // Single-item loop.
    await setDrawerSwitch(page, 'loopToggle', true, { keepOpen: false });
    await seekViaUi(page, 29.4);
    await waitForTime(page, 29.4, 0.2);
    await playPlayback(page);
    await page.waitForFunction(() => {
      const value = window.__vrflowTest.getState();
      return value.video.currentTime < 2 && !value.video.paused;
    }, null, { timeout: 7000 });
    await pausePlayback(page);
    await setDrawerSwitch(page, 'loopToggle', false, { keepOpen: false });

    // A-B loop: A=3.0, B=4.0 on a 30s clip.
    await seekViaUi(page, 3);
    await waitForTime(page, 3, 0.2);
    await openSettings(page);
    await page.locator('#setABtn').click();
    await page.waitForFunction(() => Math.abs(window.__vrflowTest.getState().abA - 3) < 0.2);
    await seekViaUi(page, 4);
    await waitForTime(page, 4, 0.2);
    await page.locator('#setBBtn').click();
    await page.waitForFunction(() => {
      const value = window.__vrflowTest.getState();
      return value.abEnabled && Math.abs(value.abB - 4) < 0.2;
    });
    state = await stateOf(page);
    assert.equal(state.abEnabled, true);
    assert.equal(await page.locator('#abMarkerA').isHidden(), false);
    assert.equal(await page.locator('#abMarkerB').isHidden(), false);
    assert.match(await page.locator('#abStatus').textContent(), /循环中/);
    await closeSettings(page);
    await playPlayback(page);
    await page.waitForTimeout(1500);
    state = await stateOf(page);
    assert.equal(state.video.paused, false);
    assert.ok(state.video.currentTime > 2.8 && state.video.currentTime < 4.25,
      `AB loop should wrap back before B, currentTime=${state.video.currentTime}`);
    await pausePlayback(page);
    await openSettings(page);
    await page.locator('#clearABBtn').click();
    await page.waitForFunction(() => {
      const value = window.__vrflowTest.getState();
      return value.abA === null && value.abB === null && value.abEnabled === false;
    });
    assert.equal(await page.locator('#abMarkerA').isHidden(), true);
    assert.equal(await page.locator('#abMarkerB').isHidden(), true);
    assert.equal(await page.locator('#abLoopToggle').isDisabled(), true);
  });
});

test('Mouse drag, wheel, arrow keys, double-click reset, view lock and anti-touch lock', { timeout: 120000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 5);
    const box = await page.locator('#viewport').boundingBox();
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;

    let before = await stateOf(page);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 80, cy + 40, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(220);
    let state = await stateOf(page);
    assert.ok(state.yaw < before.yaw - 2, `drag right should look left: ${before.yaw} -> ${state.yaw}`);
    assert.ok(state.pitch > before.pitch + 1, `drag down should raise the view: ${before.pitch} -> ${state.pitch}`);
    let checks = await getReferenceChecks(page, [[0.5, 0.5], [0.35, 0.3]]);
    assertChecksClose(assert, checks, 32);

    before = await stateOf(page);
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(220);
    state = await stateOf(page);
    assert.ok(state.hfov < before.hfov - 3, `wheel up should zoom in: ${before.hfov} -> ${state.hfov}`);
    assert.ok(state.hfov >= 40);
    checks = await getReferenceChecks(page, [[0.25, 0.25], [0.75, 0.7]]);
    assertChecksClose(assert, checks, 32);
    await page.mouse.wheel(0, 1000);
    await page.waitForTimeout(200);
    state = await stateOf(page);
    assert.ok(state.hfov <= 130 && state.hfov > 100, `wheel down should zoom out but stay <=130: ${state.hfov}`);
    assert.ok(Math.abs(state.hfov - 130) < 0.01 || state.hfov <= 130);

    await page.evaluate(() => document.querySelector('#viewport').focus());
    before = await stateOf(page);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(120);
    state = await stateOf(page);
    assert.ok(Math.abs(state.yaw - (before.yaw + 3)) < 0.05, `ArrowRight should add 3deg yaw: ${before.yaw} -> ${state.yaw}`);
    before = state;
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(120);
    state = await stateOf(page);
    assert.ok(Math.abs(state.pitch - (before.pitch + 3)) < 0.05, `ArrowUp should add 3deg pitch: ${before.pitch} -> ${state.pitch}`);
    before = state;
    await page.keyboard.press('+');
    await page.waitForTimeout(120);
    state = await stateOf(page);
    assert.ok(Math.abs(state.hfov - (before.hfov - 5)) < 0.05, `plus key should reduce hfov by 5: ${before.hfov} -> ${state.hfov}`);
    checks = await getReferenceChecks(page, [[0.4, 0.4], [0.7, 0.65]]);
    assertChecksClose(assert, checks, 32);

    // Two rapid taps/clicks reset yaw, pitch, roll and FOV.
    await page.mouse.dblclick(cx, cy);
    await page.waitForTimeout(220);
    state = await stateOf(page);
    assert.deepEqual([Math.round(state.yaw), Math.round(state.pitch), Math.round(state.roll), Math.round(state.hfov)], [0, 0, 0, 90]);

    // View lock ignores drag/wheel/arrow but the explicit reset button still works.
    await setDrawerSwitch(page, 'viewLockedToggle', true, { keepOpen: false });
    state = await stateOf(page);
    assert.equal(state.viewLocked, true);
    const lockBase = state;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 70, cy + 30, { steps: 5 });
    await page.mouse.up();
    await page.mouse.wheel(0, -260);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(220);
    state = await stateOf(page);
    assert.deepEqual([state.yaw, state.pitch, state.hfov], [lockBase.yaw, lockBase.pitch, lockBase.hfov]);
    await setDrawerRanges(page, { yawRange: 35 });
    assert.equal(Math.round((await stateOf(page)).yaw), 35);
    await ensureControls(page);
    await page.locator('#resetBtn').click();
    assert.equal((await stateOf(page)).yaw, 0);
    await setDrawerSwitch(page, 'viewLockedToggle', false, { keepOpen: false });

    // Anti-touch lock hides chrome, blocks gestures/keys and unlocks explicitly.
    await ensureControls(page);
    await page.locator('#lockBtn').click();
    await page.waitForFunction(() => window.__vrflowTest.getState().touchLocked);
    state = await stateOf(page);
    assert.equal(state.controlsHidden, true);
    assert.equal(await page.locator('#lockBadge').isVisible(), true);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 25, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(200);
    const locked = await stateOf(page);
    assert.deepEqual([locked.yaw, locked.pitch, locked.hfov], [state.yaw, state.pitch, state.hfov]);
    await page.locator('#unlockBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().touchLocked);
    assert.equal(await page.locator('#lockBadge').isHidden(), true);
    await page.waitForFunction(() => !document.querySelector('#stage').classList.contains('controls-hidden'));
  });
});

test('Controls auto-hide after 3s of playback, reveal on tap, and stay visible while settings is open', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await waitForPlayback(page);
    await page.waitForFunction(() => window.__vrflowTest.getState().controlsHidden, null, { timeout: 6000 });
    const box = await page.locator('#viewport').boundingBox();
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.waitForFunction(() => !window.__vrflowTest.getState().controlsHidden);
    await openSettings(page);
    assert.equal((await stateOf(page)).drawerOpen, true);
    await page.waitForTimeout(3400);
    let state = await stateOf(page);
    assert.equal(state.drawerOpen, true);
    assert.equal(state.controlsHidden, false);
    assert.equal(await page.locator('#settingsDrawer').evaluate((el) => el.classList.contains('is-open')), true);
    await closeSettings(page);
    await page.waitForFunction(() => window.__vrflowTest.getState().controlsHidden, null, { timeout: 6000 });
    await pausePlayback(page);
    assert.equal((await stateOf(page)).controlsHidden, false);
  });
});

test('Fullscreen: probing fails cleanly and CSS viewport fallback keeps the WebGL canvas and controls', { timeout: 90000 }, async () => {
  const initScripts = [
    `Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, value: undefined });
     Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', { configurable: true, value: undefined });`,
  ];
  await withPage({ initScripts }, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await ensureControls(page);
    await page.locator('#fullscreenBtn').click();
    await page.waitForFunction(() => window.__vrflowTest.getState().pseudoFullscreen);
    let state = await stateOf(page);
    assert.equal(state.fullscreen, true);
    assert.equal(await page.locator('#fullscreenBtn').getAttribute('aria-pressed'), 'true');
    const layout = await page.evaluate(() => {
      const stage = document.querySelector('#stage').getBoundingClientRect();
      const canvas = document.querySelector('#glCanvas').getBoundingClientRect();
      const video = document.querySelector('#video').getBoundingClientRect();
      return {
        stage: [stage.x, stage.y, stage.width, stage.height],
        canvas: [canvas.width, canvas.height],
        video: [video.width, video.height],
        inner: [innerWidth, innerHeight],
        fullscreenElement: document.fullscreenElement,
        stageClass: document.querySelector('#stage').classList.contains('pseudo-fullscreen'),
      };
    });
    assert.ok(Math.abs(layout.stage[2] - layout.inner[0]) <= 1 && Math.abs(layout.stage[3] - layout.inner[1]) <= 1);
    assert.ok(layout.canvas[0] > 100 && layout.canvas[1] > 100);
    assert.ok(layout.video[0] <= 2 && layout.video[1] <= 2, 'native hidden video must never become the large player');
    assert.equal(layout.fullscreenElement, null);
    assert.equal(layout.stageClass, true);
    let checks = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, checks, 8);
    await ensureControls(page);
    await page.locator('#fullscreenBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().pseudoFullscreen);
    state = await stateOf(page);
    assert.equal(state.fullscreen, false);
    assert.equal(await page.locator('#stage').evaluate((el) => el.classList.contains('pseudo-fullscreen')), false);
    assert.equal(await page.locator('#glCanvas').isVisible(), true);
  });
});

test('Native container fullscreen keeps the stage canvas and controls, never promoting the raw video', { timeout: 90000 }, async (t) => {
  await withPage({}, async ({ page }) => {
    const supported = await page.evaluate(() => typeof document.querySelector('#stage').requestFullscreen === 'function'
      && document.fullscreenEnabled !== false);
    if (!supported) {
      t.skip('当前无头浏览器未暴露元素全屏 API；CSS 回退由上一用例覆盖。');
      return;
    }
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await ensureControls(page);
    await page.locator('#fullscreenBtn').click();
    await page.waitForFunction(() => window.__vrflowTest.getState().fullscreen
      && document.fullscreenElement === document.querySelector('#stage'), null, { timeout: 8000 });
    await page.waitForTimeout(200);
    const info = await page.evaluate(() => {
      const stage = document.querySelector('#stage').getBoundingClientRect();
      const canvas = document.querySelector('#glCanvas').getBoundingClientRect();
      const video = document.querySelector('#video').getBoundingClientRect();
      const header = document.querySelector('#playerHeader').getBoundingClientRect();
      return {
        stage: [stage.width, stage.height],
        viewport: [innerWidth, innerHeight],
        canvas: [canvas.width, canvas.height],
        video: [video.width, video.height],
        header: [header.width, header.height],
        fullscreenId: document.fullscreenElement?.id || null,
      };
    });
    assert.equal(info.fullscreenId, 'stage');
    assert.ok(Math.abs(info.stage[0] - info.viewport[0]) <= 1 && Math.abs(info.stage[1] - info.viewport[1]) <= 1);
    assert.ok(info.canvas[0] > 100 && info.canvas[1] > 100);
    assert.ok(info.video[0] <= 2 && info.video[1] <= 2);
    assert.ok(info.header[0] > 100, 'the player chrome must remain inside the fullscreen stage');
    const checks = await getReferenceChecks(page, [[0.5, 0.5], [0.35, 0.3]]);
    assertChecksClose(assert, checks, 32);
    await ensureControls(page);
    await page.locator('#fullscreenBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().fullscreen && document.fullscreenElement === null);
    assert.equal(await page.locator('#glCanvas').isVisible(), true);
    assert.equal(await page.locator('#playerView').isVisible(), true);
  });
});

test('Debug panel is hidden by default and shows measured texture/frame metrics with honest CPU vs GPU timing', { timeout: 60000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await page.waitForFunction(() => Boolean(window.__vrflowTest.getState().probe?.codec));
    let state = await stateOf(page);
    assert.equal(state.debugVisible, false);
    assert.equal(await page.locator('#debugPanel').isHidden(), true);
    await setDrawerSwitch(page, 'debugToggle', true, { keepOpen: true });
    await closeSettings(page);
    await page.locator('#debugPanel').waitFor({ state: 'visible' });
    const debugText = await page.locator('#debugMetrics').textContent();
    assert.match(debugText, /源尺寸.*1024×512/s);
    assert.match(debugText, /编码（容器探测）.*H\.264 \/ AVC/s);
    assert.match(debugText, /源帧率（容器）.*30\.000 fps/s);
    assert.match(debugText, /WebGL 2\.0/);
    assert.match(debugText, /纹理上限/);
    assert.match(debugText, /texImage2D 1 次 \/ texSubImage2D \d+ 次/);
    assert.match(debugText, /上传（CPU 提交）/);
    assert.match(debugText, /着色器（CPU 提交）/);
    assert.match(debugText, /GPU 耗时.*不可用（本项目未接入 GPU 计时）/);
    assert.match(debugText, /requestVideoFrameCallback/);
    state = await stateOf(page);
    assert.equal(state.metrics.texImage2DCalls, 1);
    assert.ok(state.metrics.texSubImage2DCalls >= 1);
    assert.equal(state.metrics.texImage2DCalls, state.metrics.texturesCreated);
    assert.equal(state.metrics.liveTextures, 1);
    await page.locator('#closeDebugBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().debugVisible);
    assert.equal(await page.locator('#debugPanel').isHidden(), true);
  });
});

test('Phone portrait UI, DPR-bounded quality modes, real two-finger pinch and one-finger touch drag', { timeout: 120000 }, async () => {
  await withPage({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  }, async ({ page, context }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    let state = await stateOf(page);
    assert.ok(state.output.targetDpr <= 2, `auto hd profile caps DPR: ${state.output.targetDpr}`);
    assert.ok(state.output.height <= 1440);
    assert.ok(state.canvas.width <= 786 + 1);
    assert.equal(await page.locator('#openVideoHome').isHidden(), true);

    await openSettings(page);
    const drawerBox = await page.locator('#settingsDrawer').boundingBox();
    assert.ok(Math.abs(drawerBox.x) <= 1 && Math.abs(drawerBox.width - 393) <= 1,
      `portrait drawer should be a bottom sheet: ${JSON.stringify(drawerBox)}`);
    assert.ok(Math.abs((drawerBox.y + drawerBox.height) - 852) <= 1,
      `portrait drawer should touch the bottom: ${JSON.stringify(drawerBox)}`);
    for (const mode of ['smooth', 'standard', 'ultra']) {
      await page.locator('#qualitySelect').selectOption(mode);
      await page.waitForTimeout(80);
      state = await stateOf(page);
      if (mode === 'smooth') assert.ok(state.canvas.height <= 720 && state.output.targetDpr <= 1);
      if (mode === 'standard') assert.ok(state.canvas.height <= 1080 && state.output.targetDpr <= 1.25);
      if (mode === 'ultra') assert.ok(state.canvas.height <= 2160 && state.output.targetDpr <= 3);
    }
    await page.locator('#qualitySelect').selectOption('auto');
    await page.waitForTimeout(80);
    await page.selectOption('#aspectSelect', '16:9');
    await page.waitForTimeout(100);
    state = await stateOf(page);
    assert.ok(Math.abs(state.viewport.width / state.viewport.height - 16 / 9) < 0.02);
    await page.selectOption('#aspectSelect', 'adaptive');
    await page.waitForTimeout(100);
    await closeSettings(page);

    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 5);
    const box = await page.locator('#viewport').boundingBox();
    const cy = box.y + box.height * 0.48;
    const client = await context.newCDPSession(page);
    const beforePinch = await stateOf(page);
    const startPoints = [{ x: 140, y: cy, id: 1 }, { x: 253, y: cy, id: 2 }];
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: startPoints });
    for (let step = 1; step <= 5; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: 140 - step * 10, y: cy, id: 1 },
          { x: 253 + step * 10, y: cy, id: 2 },
        ],
      });
      await page.waitForTimeout(25);
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(280);
    state = await stateOf(page);
    assert.ok(state.hfov < beforePinch.hfov - 15, `pinch out should reduce hfov: ${beforePinch.hfov} -> ${state.hfov}`);
    assert.ok(state.hfov >= 40);
    let checks = await getReferenceChecks(page, [[0.25, 0.25], [0.75, 0.7]]);
    assertChecksClose(assert, checks, 8);

    const beforeDrag = state;
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: 196, y: cy, id: 5 }],
    });
    for (let step = 1; step <= 4; step += 1) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: 196 + step * 10, y: cy + step * 5, id: 5 }],
      });
      await page.waitForTimeout(20);
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(250);
    state = await stateOf(page);
    assert.ok(state.yaw < beforeDrag.yaw - 1, `touch drag right should look left: ${beforeDrag.yaw} -> ${state.yaw}`);
    assert.ok(state.pitch > beforeDrag.pitch + 1, `touch drag down should pitch up: ${beforeDrag.pitch} -> ${state.pitch}`);
    checks = await getReferenceChecks(page, [[0.35, 0.35], [0.65, 0.65]]);
    assertChecksClose(assert, checks, 8);
  });
});

test('Orientation changes resize the WebGL canvas and switch between bottom and side drawers', { timeout: 90000 }, async () => {
  await withPage({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  }, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    let state = await stateOf(page);
    assert.deepEqual([state.viewport.width, state.viewport.height], [393, 852]);

    await page.setViewportSize({ width: 852, height: 393 });
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return Math.abs(current.viewport.width - 852) <= 1 && Math.abs(current.viewport.height - 393) <= 1;
    }, null, { timeout: 5000 });
    state = await stateOf(page);
    assert.ok(Math.abs(state.canvas.width / state.canvas.height - 852 / 393) < 0.02);
    let checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 32);
    await openSettings(page);
    const side = await page.locator('#settingsDrawer').boundingBox();
    assert.ok(side.x > 400 && side.x + side.width <= 853 && side.width <= 400.5
      && Math.abs(side.height - 393) <= 1,
    `landscape drawer should dock to the right: ${JSON.stringify(side)}`);
    await closeSettings(page);

    await page.setViewportSize({ width: 393, height: 852 });
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return Math.abs(current.viewport.width - 393) <= 1 && Math.abs(current.viewport.height - 852) <= 1;
    }, null, { timeout: 5000 });
    state = await stateOf(page);
    assert.ok(Math.abs(state.canvas.width / state.canvas.height - 393 / 852) < 0.02);
    checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 32);
    await openSettings(page);
    const bottom = await page.locator('#settingsDrawer').boundingBox();
    assert.ok(Math.abs(bottom.x) <= 1 && Math.abs(bottom.width - 393) <= 1
      && Math.abs(bottom.y + bottom.height - 852) <= 1,
    `portrait drawer should return to the bottom: ${JSON.stringify(bottom)}`);
    await closeSettings(page);
  });
});

test('Switching files 10 times revokes old blob URLs and keeps one live texture without stale callbacks', { timeout: 150000 }, async () => {
  const initScripts = [`
    (() => {
      const create = URL.createObjectURL.bind(URL);
      const revoke = URL.revokeObjectURL.bind(URL);
      window.__blobCreated = [];
      window.__blobRevoked = [];
      URL.createObjectURL = (value) => { const url = create(value); window.__blobCreated.push(url); return url; };
      URL.revokeObjectURL = (url) => { window.__blobRevoked.push(url); return revoke(url); };
    })();
  `];
  await withPage({ initScripts }, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    for (let index = 0; index < 10; index += 1) {
      const fixture = index % 2 === 0 ? 'flat-16x9.mp4' : 'vr180-sbs.mp4';
      await switchFixture(page, fixturePath(fixture));
    }
    await page.waitForTimeout(250);
    const urls = await page.evaluate(() => ({
      created: [...window.__blobCreated],
      revoked: [...window.__blobRevoked],
      current: document.querySelector('#video').currentSrc,
    }));
    assert.equal(urls.created.length, 11);
    assert.equal(urls.revoked.length, 10);
    assert.equal(new Set(urls.created).size, 11);
    for (const oldUrl of urls.created.slice(0, -1)) assert.ok(urls.revoked.includes(oldUrl), `old blob URL was not revoked: ${oldUrl}`);
    assert.equal(urls.current, urls.created[10]);
    assert.equal(urls.revoked.includes(urls.current), false);
    const state = await stateOf(page);
    assert.equal(state.pipelineActive, true);
    assert.equal(state.errorActive, false);
    assert.equal(state.metrics.liveTextures, 1);
    assert.ok(state.metrics.texturesCreated >= 11);
    assert.ok(state.metrics.texturesDeleted >= 10);
    assert.equal(state.metrics.texImage2DCalls, state.metrics.texturesCreated);
    assert.ok(state.metrics.texSubImage2DCalls >= 11);
    const t1 = state.video.currentTime;
    await page.waitForTimeout(400);
    const t2 = (await stateOf(page)).video.currentTime;
    assert.ok(t2 > t1, `the newest source should still advance: ${t1} -> ${t2}`);
  });
});

test('WebGL context loss/restore and simulated hidden/visible lifecycle keep one texture and resume frames', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    const before = await stateOf(page);
    const lost = await page.evaluate(() => {
      const gl = document.querySelector('#glCanvas').getContext('webgl2');
      const extension = gl.getExtension('WEBGL_lose_context');
      if (!extension) return false;
      window.__loseContextExtension = extension;
      extension.loseContext();
      return true;
    });
    assert.equal(lost, true, 'WEBGL_lose_context extension is required for this test');
    await page.waitForFunction(() => {
      const overlay = document.querySelector('#bufferingOverlay');
      return !overlay.hidden && document.querySelector('#bufferingText').textContent.includes('图形上下文恢复');
    });
    await page.evaluate(() => window.__loseContextExtension.restoreContext());
    await page.waitForFunction((previous) => {
      const current = window.__vrflowTest.getState();
      return current.pipelineActive && current.metrics.texturesCreated > previous
        && document.querySelector('#bufferingOverlay').hidden;
    }, before.metrics.texturesCreated, { timeout: 12000 });
    let state = await stateOf(page);
    assert.equal(state.metrics.liveTextures, 1);
    let checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 8);

    await page.evaluate(() => {
      window.__simulatedHidden = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__simulatedHidden });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => !window.__vrflowTest.getState().pipelineActive);
    const framesHidden = (await stateOf(page)).metrics.framesRendered;
    await page.waitForTimeout(700);
    const framesStillHidden = (await stateOf(page)).metrics.framesRendered;
    assert.ok(framesStillHidden <= framesHidden + 1, `hidden page kept rendering: ${framesHidden} -> ${framesStillHidden}`);
    await page.evaluate(() => {
      window.__simulatedHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__vrflowTest.getState().pipelineActive, null, { timeout: 6000 });
    await page.waitForTimeout(350);
    state = await stateOf(page);
    assert.equal(state.metrics.liveTextures, 1);
    assert.ok(state.metrics.framesRendered > framesStillHidden, 'visible page should render again');
    checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 8);
  });
});

test('Switching files while WebGL context is lost waits for restore instead of reporting a bogus texture limit', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    const lost = await page.evaluate(() => {
      const gl = document.querySelector('#glCanvas').getContext('webgl2');
      const extension = gl.getExtension('WEBGL_lose_context');
      if (!extension) return false;
      window.__loseContextExtension = extension;
      extension.loseContext();
      return true;
    });
    assert.equal(lost, true);
    await page.waitForFunction(() => {
      const overlay = document.querySelector('#bufferingOverlay');
      return !overlay.hidden && document.querySelector('#bufferingText').textContent.includes('图形上下文恢复');
    });
    await switchFixture(page, fixturePath('flat-16x9.mp4'), { wait: false });
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return current.pipelineReady && !current.errorActive && current.loading === false
        && document.querySelector('#fileName').textContent === 'flat-16x9.mp4'
        && !document.querySelector('#bufferingOverlay').hidden
        && document.querySelector('#bufferingText').textContent.includes('图形上下文恢复');
    }, null, { timeout: 12000 });
    let state = await stateOf(page);
    assert.equal(state.errorActive, false);
    assert.equal(state.textureLimitError, false);
    assert.equal(state.errorKind, null);
    await page.evaluate(() => window.__loseContextExtension.restoreContext());
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return current.pipelineActive && !current.errorActive
        && document.querySelector('#bufferingOverlay').hidden;
    }, null, { timeout: 12000 });
    state = await stateOf(page);
    assert.equal(state.errorActive, false);
    assert.equal(state.pipelineActive, true);
    assert.equal(state.metrics.liveTextures, 1);
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    const checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 32);
  });
});

test('requestAnimationFrame fallback uploads only on new frames and still supports paused seek redraw', { timeout: 90000 }, async () => {
  const initScripts = [`
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', { configurable: true, value: undefined });
    Object.defineProperty(HTMLVideoElement.prototype, 'cancelVideoFrameCallback', { configurable: true, value: undefined });
  `];
  await withPage({ initScripts }, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    let state = await stateOf(page);
    assert.equal(state.hasRVFC, false);
    await page.waitForTimeout(350);
    state = await stateOf(page);
    assert.ok(state.metrics.frameUploads >= 3);
    assert.equal(state.metrics.texImage2DCalls, state.metrics.texturesCreated);
    assert.equal(state.metrics.liveTextures, 1);
    await pausePlayback(page);
    const before = state.metrics.frameUploads;
    await seekViaUi(page, 2.5);
    await waitForTime(page, 2.5, 0.2);
    await page.waitForFunction((previous) => window.__vrflowTest.getState().metrics.frameUploads > previous, before, { timeout: 3000 });
    const checks = await getReferenceChecks(page, [[0.5, 0.5], [0.2, 0.65]]);
    assertChecksClose(assert, checks, 8);
    state = await stateOf(page);
    assert.equal(state.hasRVFC, false);
    assert.equal(state.metrics.liveTextures, 1);
  });
});

test('Audio-only video with zero video dimensions shows a clear no-video-track error, not a texture-limit error', { timeout: 60000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('audio-only.mp4'), { wait: false });
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return current.errorActive && current.errorKind === 'novideo' && !current.loading;
    }, null, { timeout: 12000 });
    const state = await stateOf(page);
    assert.equal(state.textureLimitError, false);
    assert.equal(state.errorKind, 'novideo');
    assert.match(await page.locator('#errorTitle').textContent(), /没有可显示的视频画面/);
    assert.match(await page.locator('#errorMessage').textContent(), /视频轨|音频/);
    assert.equal(await page.locator('#errorOverlay').isVisible(), true);
    await page.locator('#errorHomeBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().playerActive);
    await page.locator('#openVideoHome').waitFor({ state: 'visible' });
  });
});

test('play() rejection shows a gesture prompt; bad media shows an error; simulated texture limit is explicit', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    await page.evaluate(() => {
      const original = HTMLMediaElement.prototype.play;
      let rejectOnce = true;
      HTMLMediaElement.prototype.play = function patchedPlay(...args) {
        if (rejectOnce) {
          rejectOnce = false;
          return Promise.reject(new DOMException('需要用户手势', 'NotAllowedError'));
        }
        return original.apply(this, args);
      };
    });
    await openFixture(page, fixturePath('vr180-sbs.mp4'), { wait: false });
    await page.waitForFunction(() => {
      const state = window.__vrflowTest.getState();
      return state.pipelineReady && state.pipelineActive && !state.loading && !state.errorActive;
    });
    await page.locator('#playPrompt').waitFor({ state: 'visible' });
    let state = await stateOf(page);
    assert.equal(state.video.paused, true);
    assert.equal(state.errorActive, false);
    await page.locator('#playPrompt').click();
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return !current.video.paused && current.metrics.frameUploads > 0 && !current.errorActive
        && document.querySelector('#playPrompt').hidden;
    });
    assert.equal(await page.locator('#playPrompt').isHidden(), true);

    await openFixture(page, {
      name: 'broken.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('this is not a video at all'),
    }, { trigger: '#switchBtn', wait: false });
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return current.errorActive && current.errorKind === 'media' && !current.loading;
    }, null, { timeout: 12000 });
    await page.locator('#errorOverlay').waitFor({ state: 'visible' });
    assert.match(await page.locator('#errorTitle').textContent(), /无法播放此视频/);
    assert.match(await page.locator('#errorMessage').textContent(), /浏览器|视频|编码|文件/);
    state = await stateOf(page);
    assert.equal(state.video.paused, true);
    await page.locator('#errorHomeBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().playerActive);
    await page.locator('#openVideoHome').waitFor({ state: 'visible' });

    // Simulate a GPU texture-size limit to test the explicit UX branch (not a real 8K GPU result).
    await page.evaluate(() => {
      Object.defineProperty(window.__vrflowApp.renderer, 'maxTextureSize', { configurable: true, get: () => 512 });
    });
    await openFixture(page, fixturePath('vr180-sbs.mp4'), { wait: false });
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return current.errorActive && current.errorKind === 'texture-limit';
    }, null, { timeout: 15000 });
    state = await stateOf(page);
    assert.equal(state.textureLimitError, true);
    assert.equal(state.video.paused, true);
    assert.match(await page.locator('#errorTitle').textContent(), /源视频超过纹理上限/);
    assert.match(await page.locator('#errorMessage').textContent(), /降低 Canvas 输出画质不会解决/);
    assert.match(await page.locator('#errorMessage').textContent(), /1024×512.*512/);
  }, { allowConsoleErrors: true });
});

test('WebGL OUT_OF_MEMORY stops playback and the retry button recovers after memory is available', { timeout: 60000 }, async () => {
  await withPage({}, async ({ page }) => {
    await page.evaluate(async () => {
      const app = window.__vrflowApp;
      await app.renderer.readyPromise;
      const gl = app.renderer.gl;
      const realTexImage2D = gl.texImage2D.bind(gl);
      const realGetError = gl.getError.bind(gl);
      let failNextAllocation = true;
      window.__oomAllocations = 0;
      window.__restoreGL = () => {
        gl.texImage2D = realTexImage2D;
        gl.getError = realGetError;
      };
      gl.texImage2D = () => { failNextAllocation = true; window.__oomAllocations += 1; };
      gl.getError = () => {
        if (failNextAllocation) {
          failNextAllocation = false;
          return gl.OUT_OF_MEMORY;
        }
        return realGetError();
      };
    });
    await openFixture(page, fixturePath('vr180-sbs.mp4'), { wait: false });
    await page.waitForFunction(() => {
      const state = window.__vrflowTest.getState();
      return state.errorActive && state.errorKind === 'renderer-oom';
    });
    const stopped = await stateOf(page);
    assert.equal(stopped.video.paused, true);
    assert.equal(stopped.pipelineActive, false);
    assert.ok(stopped.metrics.liveTextures === 0, 'OOM must release the source texture');
    assert.ok(await page.evaluate(() => window.__oomAllocations) <= 5, 'must not retry allocation forever');
    assert.match(await page.locator('#errorTitle').textContent(), /显存不足/);
    assert.match(await page.locator('#errorMessage').textContent(), /较低分辨率|重试渲染/);
    assert.equal(await page.locator('#errorRetryBtn').isVisible(), true);
    await page.evaluate(() => window.__restoreGL());
    await page.locator('#errorRetryBtn').click();
    await page.waitForFunction(() => {
      const state = window.__vrflowTest.getState();
      return !state.errorActive && state.pipelineActive && !state.video.paused
        && state.metrics.frameUploads > 0 && document.querySelector('#errorOverlay').hidden;
    });
    const recovered = await stateOf(page);
    assert.equal(recovered.errorKind, null);
    assert.equal(recovered.video.muted, false);
    assert.equal(await page.locator('#errorOverlay').isHidden(), true);
  }, { allowConsoleErrors: true });
});

test('Per-file records restore config/progress after reload, per-file priority, and clear-all', { timeout: 150000 }, async () => {
  await withPage({}, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'standard', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 6);

    await openSettings(page);
    await page.selectOption('#projectionSelect', 'fisheye');
    await page.selectOption('#layoutSelect', 'sbs-rl');
    await page.locator('input[name="eye"][value="right"]').evaluate((element) => { if (!element.checked) element.click(); });
    await page.selectOption('#viewModeSelect', 'cylindrical');
    await page.selectOption('#aspectSelect', '16:9');
    await page.selectOption('#qualitySelect', 'standard');
    for (const [id, value] of Object.entries({
      hfovRange: 100, yawRange: 20, pitchRange: 10, rollRange: 5,
      lensFovRange: 200, lensCenterXRange: 0.45, lensCenterYRange: 0.48, lensRadiusRange: 0.8,
      offsetXRange: 0.02, offsetYRange: -0.01, imageRotationRange: 7, sensitivityRange: 1.2,
    })) {
      await page.locator(`#${id}`).evaluate((element, next) => {
        element.value = String(next);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
    }
    await closeSettings(page);
    await page.locator('#speedSelect').selectOption('1.25');
    await ensureControls(page);
    await page.locator('#muteBtn').click();
    let state = await stateOf(page);
    assert.equal(state.muted, true);
    assert.equal(state.playbackRate, 1.25);

    const record = await waitForRecord(page, (item) => item.config.projection === 'fisheye'
      && item.config.layout === 'sbs-rl' && item.config.eye === 'right' && item.config.hfov === 100
      && item.config.lensFov === 200 && item.position > 5.5
      && item.config.muted === true && item.config.playbackRate === 1.25);
    assert.equal(record.name, 'vr180-sbs-long.mp4');
    assert.equal(record.manual, true);
    assert.ok(record.config.aspectMode === '16:9' && record.config.quality === 'standard');
    assert.ok(record.config.imageRotation === 7 && record.config.sensitivity === 1.2);
    assert.ok(Math.abs(record.duration - 30) < 0.2);
    assert.equal('blob' in record, false);
    assert.equal('url' in record, false);
    assert.ok(JSON.stringify(record).length < 6000);
    const savedPosition = record.position;

    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__vrflowTest));
    await page.locator('#resumeCard').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#resumeName').textContent(), 'vr180-sbs-long.mp4');
    assert.match(await page.locator('#resumeMeta').textContent(), /00:0[6-9]|00:1[0-9]/);
    assert.equal(await page.locator('#clearAllHome').isVisible(), true);

    await openFixture(page, fixturePath('vr180-sbs-long.mp4'), { trigger: '#resumeBtn' });
    state = await stateOf(page);
    assert.equal(state.projection, 'fisheye');
    assert.equal(state.layout, 'sbs-rl');
    assert.equal(state.eye, 'right');
    assert.equal(state.viewMode, 'cylindrical');
    assert.equal(state.aspectMode, '16:9');
    assert.equal(state.quality, 'standard');
    assert.equal(state.hfov, 100);
    assert.equal(state.yaw, 20);
    assert.equal(state.pitch, 10);
    assert.equal(state.roll, 5);
    assert.equal(state.lensFov, 200);
    assert.equal(state.lensCenterX, 0.45);
    assert.equal(state.lensCenterY, 0.48);
    assert.equal(state.lensRadius, 0.8);
    assert.equal(state.offsetX, 0.02);
    assert.equal(state.offsetY, -0.01);
    assert.equal(state.imageRotation, 7);
    assert.equal(state.sensitivity, 1.2);
    assert.equal(state.muted, true);
    assert.equal(state.playbackRate, 1.25);
    assert.ok(state.video.currentTime >= savedPosition - 0.4 && state.video.currentTime < savedPosition + 8,
      `resume position ${savedPosition} -> ${state.video.currentTime}`);
    const badge = await page.locator('#formatBadge').textContent();
    assert.match(badge, /手动/);

    // Restored settings are reflected by real form controls, not only internal state.
    await openSettings(page);
    assert.equal(await page.locator('#projectionSelect').inputValue(), 'fisheye');
    assert.equal(await page.locator('#layoutSelect').inputValue(), 'sbs-rl');
    assert.equal(await page.locator('input[name="eye"][value="right"]').isChecked(), true);
    assert.equal(await page.locator('#hfovRange').inputValue(), '100');
    assert.equal(await page.locator('#lensFovRange').inputValue(), '200');
    assert.equal(await page.locator('#detectionConfidence').textContent(), '手动覆盖');
    assert.equal(await page.locator('#applySuggestionBtn').isVisible(), true);
    await closeSettings(page);

    // A different new file must not inherit the previous per-file config.
    await switchFixture(page, fixturePath('flat-16x9.mp4'));
    state = await stateOf(page);
    assert.deepEqual([state.projection, state.layout, state.eye], ['flat', 'mono', 'left']);
    assert.equal(state.viewMode, 'rectilinear');
    assert.equal(state.hfov, 90);
    assert.equal(state.yaw, 0);
    assert.equal(state.quality, 'auto');
    assert.equal(state.aspectMode, 'adaptive');
    assert.equal(state.playbackRate, 1);
    assert.equal(state.muted, false);

    await ensureControls(page);
    await page.locator('#backBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().playerActive);
    await page.locator('#clearAllHome').waitFor({ state: 'visible' });
    await page.locator('#clearAllHome').click();
    await page.locator('#confirmDialog').waitFor({ state: 'visible' });
    await page.locator('#confirmCancelBtn').click();
    await page.waitForFunction(() => !document.querySelector('#confirmDialog').open);
    assert.equal(await page.locator('#resumeCard').isVisible(), true);
    await page.locator('#clearAllHome').click();
    await page.locator('#confirmAcceptBtn').click();
    await page.waitForFunction(() => !window.__vrflowTest.getState().hasAnyRecords);
    await page.waitForFunction(() => document.querySelector('#resumeCard').hidden);
    assert.equal(await page.locator('#clearAllHome').isHidden(), true);
    assert.equal((await page.evaluate(() => window.__vrflowTest.listRecords())).length, 0);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__vrflowTest));
    await page.locator('#resumeCard').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#clearAllHome').isHidden(), true);
  });
});

test('Uncertain 2:1 detection is visible, manual override wins, and adopting the suggestion restores auto', { timeout: 90000 }, async () => {
  await withPage({}, async ({ page }) => {
    const customFile = {
      name: 'holiday_8K.mp4',
      mimeType: 'video/mp4',
      buffer: fixtureBuffer('vr180-sbs.mp4'),
    };
    await openFixture(page, customFile);
    await pausePlayback(page);
    let state = await stateOf(page);
    assert.equal(state.detection.confidence, 'uncertain');
    assert.match(await page.locator('#formatBadge').textContent(), /不确定/);
    await ensureControls(page);
    await page.locator('#formatBadge').click();
    await page.waitForFunction(() => window.__vrflowTest.getState().drawerOpen);
    await page.waitForTimeout(100);
    assert.match(await page.locator('#detectionConfidence').textContent(), /不确定/);
    assert.match(await page.locator('#detectionReasons').textContent(), /VR360/);
    assert.equal(await page.locator('#applySuggestionBtn').isHidden(), true);
    await page.selectOption('#projectionSelect', 'vr360');
    await page.selectOption('#layoutSelect', 'mono');
    await closeSettings(page);
    state = await stateOf(page);
    assert.deepEqual([state.projection, state.layout, state.viewMode], ['vr360', 'mono', 'rectilinear']);
    assert.match(await page.locator('#formatBadge').textContent(), /手动/);
    await ensureControls(page);
    await page.locator('#formatBadge').click();
    await page.waitForFunction(() => window.__vrflowTest.getState().drawerOpen);
    await page.locator('#applySuggestionBtn').waitFor({ state: 'visible' });
    await page.locator('#applySuggestionBtn').click();
    await page.waitForFunction(() => {
      const current = window.__vrflowTest.getState();
      return current.projection === 'vr180' && current.layout === 'sbs-lr';
    });
    assert.equal(await page.locator('#applySuggestionBtn').isHidden(), true);
    await page.selectOption('#projectionSelect', 'vr360');
    await page.selectOption('#layoutSelect', 'mono');
    await closeSettings(page);
    const record = await waitForRecord(page, (item) => item.config.projection === 'vr360'
      && item.config.layout === 'mono');
    assert.equal(record.manual, true);
  });
});

test('IndexedDB unavailable: local recording is reported unavailable while playback and projection still work', { timeout: 90000 }, async () => {
  const initScripts = [
    `Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined });`,
  ];
  await withPage({ initScripts }, async ({ page }) => {
    await page.waitForFunction(() => window.__vrflowTest.getState().pipelineReady === false);
    assert.match(await page.locator('#homeStorageNote').textContent(), /不可用/);
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await setDrawerSelect(page, 'qualitySelect', 'hd', { keepOpen: false });
    await pausePlayback(page);
    await seekToPaused(page, 0.5);
    await page.evaluate(() => window.__vrflowTest.captureNow());
    const checks = await getReferenceChecks(page, [[0.5, 0.5], [0.3, 0.3]]);
    assertChecksClose(assert, checks, 8);
    await setDrawerRanges(page, { yawRange: 20 });
    await page.waitForFunction(() => window.__vrflowApp.storageFailureReported === true, null, { timeout: 5000 });
    const state = await stateOf(page);
    assert.equal(state.storeAvailable, false);
    await ensureControls(page);
    await page.locator('#settingsBtn').click();
    await page.waitForFunction(() => window.__vrflowTest.getState().drawerOpen);
    assert.match(await page.locator('#storageState').textContent(), /不可用/);
    await closeSettings(page);
    // The in-memory view still functions with no storage at all.
    const after = await getReferenceChecks(page, [[0.5, 0.5]]);
    assertChecksClose(assert, after, 8);
  });
});
